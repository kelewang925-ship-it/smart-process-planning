"""CATIA 原生几何提取（S3.1 生产模块，不是探测脚本的别名）。

与 `s2_probe.py` / `s3_probe.py` 的分工：

- 探测脚本：证明"能不能读、哪种调用形状能读"，输出能力矩阵，允许大量失败样本；
- 本模块：按**已验证的调用形状**把整颗零件的面/边读全，输出稳定契约
  `native-geometry.json`，供跨引擎映射与 PMI 关联消费。

实测确定的关键事实（2026-12-08，CATIA V5R20 / CNEXT 5.20.0.9268）：

| 接口 | 出参形状 | 结果 |
|---|---|---|
| `Measurable.Area` / `Perimeter` / `Radius` / `GeometryName` | 属性 | 可读（面积是 m²） |
| `GetCOG` | 强类型 Double[3] | 面形心，可读 |
| `GetPlane` | 强类型 Double[9] | 面原点 + 面内两轴，仅平面 |
| `GetPointsOnAxis` | 强类型 Double[9] | 轴线上 3 点，曲面可读 |
| `GetAxis` / `GetDirection` | 强类型 Double[3] | 曲面可读（返回轴上一点） |
| `GetCenter` | 强类型 Double[3] | 仅边线可读（中点），面上一律失败 |
| `GetPointsOnCurve` / `GetAxisSystem` | — | 宽度扫描均失败，标 UNAVAILABLE 而非"不存在" |

注意"必填强类型 + 精确宽度"：Variant 数组只有 GetCOG 能回填，`ReDim` 动态数组
一律回填不了。这一条是 S2 把"调用方式错"误判成"R20 不支持"的根因。
"""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from typing import Any, Callable

from ..core.errors import JobCancelledError, JobTimeoutError
from .geometry_diagnostics import GeometryDiagnostics

SCHEMA_VERSION = "langworld.native-geometry/v1"

try:  # CATScript 枚举；缺失时退回文档化的数值 2（CATVBScriptLanguage）
    from pycatia import CatScriptLanguage

    VBA_LANGUAGE: Any = CatScriptLanguage.CATVBScriptLanguage
except Exception:  # noqa: BLE001 - 纯单测环境可能没有 pycatia
    VBA_LANGUAGE = 2

FACE_QUERIES = ("Type=面,All", "Type=Face,All")
EDGE_QUERIES = ("Type=边线,All", "Type=Edge,All")

# 精确出参宽度（多一个少一个都会失败）
CALL_WIDTH = {"GetCOG": 3, "GetCenter": 3, "GetAxis": 3, "GetDirection": 3,
              "GetPlane": 9, "GetPointsOnAxis": 9}

TYPED_TEMPLATE = """
Public Function ProbeTyped(oMeas)
    Dim a({n}) As Double
    Dim out
    Dim i
    For i = 0 To {n}
        a(i) = -999999
    Next
    On Error Resume Next
    oMeas.{method} a
    If Err.Number <> 0 Then
        ProbeTyped = "ERR" & Chr(9) & Err.Number & Chr(9) & Err.Description
        Exit Function
    End If
    out = "OK"
    For i = 0 To {n}
        out = out & Chr(9) & CStr(a(i))
    Next
    ProbeTyped = out
End Function
"""

# 按 CATIA 选中元素类型决定要读哪些测量项，避免每面十几次必然失败的调用
PLANAR = "PlanarFace"
CYLINDRICAL = "CylindricalFace"
STOP_ERRORS = (JobCancelledError, JobTimeoutError)


def system_service(application: Any) -> Any:
    """pycatia 是 `system_service`，裸 COM 是 `SystemService`，两边都要能用。"""
    for attribute in ("system_service", "SystemService"):
        try:
            service = getattr(application, attribute)
        except Exception:  # noqa: BLE001
            continue
        if service is not None:
            return service
    raise AttributeError("CATIA.Application 上没有 SystemService")


def com(obj: Any) -> Any:
    """同时接受 pycatia 包装与裸 COM：探测脚本传包装对象，生产入口传裸对象。"""
    return getattr(obj, "com_object", obj)


def _safe(getter: Callable[[], Any], default: Any = None) -> Any:
    try:
        return getter()
    except STOP_ERRORS:
        raise
    except Exception:  # noqa: BLE001 - 单项失败只记账
        return default


def _error(error: BaseException) -> str:
    return f"{type(error).__name__}: {error}"[:200]


def _round(value: Any, digits: int = 6) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, digits)


def _tokens(reference: str | None) -> list[str]:
    """BRep 引用名里的构造特征链。只作为"设计特征↔面"的桥，不是制造归属。"""
    if not isinstance(reference, str):
        return []
    return sorted(set(re.findall(r"Brp:\(([A-Za-z0-9_.]+);", reference)))


def _normalise(vector: list[float]) -> list[float] | None:
    length = sum(component * component for component in vector) ** 0.5
    if length < 1e-9:
        return None
    return [round(component / length, 6) for component in vector]


def _sub(left: list[float], right: list[float]) -> list[float]:
    return [left[index] - right[index] for index in range(3)]


def _cross(left: list[float], right: list[float]) -> list[float]:
    return [left[1] * right[2] - left[2] * right[1],
            left[2] * right[0] - left[0] * right[2],
            left[0] * right[1] - left[1] * right[0]]


def native_id(prefix: str, reference: str | None, ordinal: int, duplicates: set[str]) -> tuple[str, str]:
    """业务身份 = 引用名摘要；引用名缺失或重复时退回序号并标 ORDINAL。"""
    if reference:
        digest = hashlib.sha256(reference.encode()).hexdigest()[:12]
        stability = "ORDINAL" if reference in duplicates else "STABLE"
        return f"{prefix}-{digest}", stability
    return f"{prefix}-#{ordinal:04d}", "ORDINAL"


class GeometryReader:
    """在同一工作副本上调用已验证的测量接口，保留各字段的失败状态。"""

    def __init__(self, application: Any, document: Any, *, measure: bool = True,
                 reuse_interfaces: bool = False, diagnostics: GeometryDiagnostics | None = None,
                 checkpoint: Callable[[], None] | None = None) -> None:
        self.application = application
        self.document = document
        self.measure = measure
        self.reuse_interfaces = reuse_interfaces
        self.diagnostics = diagnostics or GeometryDiagnostics()
        self.checkpoint = checkpoint
        self._workbench = None
        self._system_service = None
        self.failures: list[dict[str, str]] = []

    def _call(self, name: str, action: Callable[[], Any], *,
              failed_result: Callable[[Any], bool] | None = None) -> Any:
        if self.checkpoint is not None:
            self.checkpoint()
        return self.diagnostics.call(name, action, failed_result=failed_result)

    def _try_call(self, name: str, action: Callable[[], Any], default: Any = None) -> Any:
        return _safe(lambda: self._call(name, action), default)

    # -- 选择集 ---------------------------------------------------------
    def select(self, queries: tuple[str, ...]) -> tuple[str | None, int]:
        selection = self._call("Document.Selection", lambda: self.document.selection)
        for query in queries:
            self._try_call("Selection.Clear", selection.clear)
            try:
                self._call("Selection.Search", lambda: selection.search(query))
            except STOP_ERRORS:
                raise
            except Exception:  # noqa: BLE001 - 检索失败会清空选择集，换下一个写法
                continue
            count = int(self._try_call("Selection.Count", lambda: selection.count, 0) or 0)
            if count:
                return query, count
        return None, 0

    # -- 单项读取 -------------------------------------------------------
    def measurable(self, index: int) -> Any:
        raw = com(self.document)
        workbench = self._workbench
        if workbench is None:
            workbench = self._call("Document.GetWorkbench", lambda: raw.GetWorkbench("SPAWorkbench"))
            if self.reuse_interfaces:
                self._workbench = workbench
        selection = self._call("Document.Selection", lambda: raw.Selection)
        element = self._call("Selection.Item2", lambda: selection.Item2(index))
        reference = self._call("SelectedElement.Reference", lambda: element.Reference)
        return self._call("SPAWorkbench.GetMeasurable", lambda: workbench.GetMeasurable(reference))

    def typed(self, measurable: Any, method: str) -> dict[str, Any]:
        width = CALL_WIDTH[method]
        try:
            script = TYPED_TEMPLATE.format(n=width - 1, method=method)
            service = self._system_service
            if service is None:
                service = self._call("Application.SystemService", lambda: system_service(self.application))
                if self.reuse_interfaces:
                    self._system_service = service
            raw = self._call(f"Evaluate.{method}",
                             lambda: str(service.evaluate(script, VBA_LANGUAGE, "ProbeTyped", [measurable]) or ""),
                             failed_result=lambda result: not result.startswith("OK\t"))
        except STOP_ERRORS:
            raise
        except Exception as error:  # noqa: BLE001
            return {"status": "ERROR", "error": _error(error)}
        parts = raw.split("\t")
        if parts and parts[0] == "ERR":
            return {"status": "UNAVAILABLE", "error": " / ".join(part for part in parts[1:] if part),
                    "errorCode": parts[1] if len(parts) > 1 else None}
        try:
            values = [float(item) for item in parts[1:]]
        except ValueError:
            return {"status": "ERROR", "error": f"无法解析返回值 {raw[:80]}"}
        return {"status": "OK", "values": [round(value, 6) for value in values]}

    def signature(self, measurable: Any, catia_type: str) -> dict[str, Any]:
        """返回可读几何签名；读不到的字段保留状态与错误原文。"""
        facts: dict[str, Any] = {"measureStatus": {}}

        area = self._try_call("Measurable.Area", lambda: float(measurable.Area))
        if area is None:
            facts["measureStatus"]["area"] = "UNAVAILABLE"
        else:
            # 实测单位 m²，统一换算成 mm²（与 OCCT 侧一致）
            facts["areaMm2"] = _round(area * 1_000_000)
            facts["areaUnitObserved"] = "m2"
            facts["measureStatus"]["area"] = "OK"

        perimeter = self._try_call("Measurable.Perimeter", lambda: float(measurable.Perimeter))
        if perimeter is not None:
            facts["perimeterMm"] = _round(perimeter)
            facts["measureStatus"]["perimeter"] = "OK"

        geometry_name = self._try_call("Measurable.GeometryName", lambda: int(measurable.GeometryName))
        if geometry_name is not None:
            facts["geometryName"] = geometry_name
            facts["measureStatus"]["geometryName"] = "OK"

        if catia_type in (CYLINDRICAL, "ConicalFace", "ToroidalFace", "SphericalFace"):
            radius = self._try_call("Measurable.Radius", lambda: float(measurable.Radius))
            if radius is not None:
                facts["radiusMm"] = _round(radius)
                facts["measureStatus"]["radius"] = "OK"

        if not self.measure:
            facts["measureStatus"]["geometry"] = "NOT_MEASURED"
            return facts

        cog = self.typed(measurable, "GetCOG")
        facts["measureStatus"]["centroid"] = cog["status"]
        if cog["status"] == "OK" and len(cog["values"]) >= 3:
            facts["centroidMm"] = cog["values"][:3]
        elif cog.get("error"):
            facts["centroidIssue"] = cog["error"]

        if catia_type == PLANAR:
            plane = self.typed(measurable, "GetPlane")
            facts["measureStatus"]["plane"] = plane["status"]
            if plane["status"] == "OK" and len(plane["values"]) >= 9:
                values = plane["values"]
                facts["plane"] = {
                    "originMm": values[0:3], "uDir": values[3:6], "vDir": values[6:9],
                    "normal": _normalise(_cross(values[3:6], values[6:9])),
                }
            elif plane.get("error"):
                facts["planeIssue"] = plane["error"]
        else:
            axis = self.typed(measurable, "GetPointsOnAxis")
            facts["measureStatus"]["axisPoints"] = axis["status"]
            if axis["status"] == "OK" and len(axis["values"]) >= 9:
                values = axis["values"]
                trio = [values[0:3], values[3:6], values[6:9]]
                direction = (_normalise(_sub(trio[1], trio[0]))
                             or _normalise(_sub(trio[2], trio[0])))
                projections = ([sum((point[i] - trio[0][i]) * direction[i] for i in range(3))
                                for point in trio] if direction else [])
                facts["axis"] = {
                    "pointsMm": trio, "dir": direction,
                    "spanMm": round(max(projections) - min(projections), 6) if projections else None,
                }
            elif axis.get("error"):
                facts["axisIssue"] = axis["error"]

            point = self.typed(measurable, "GetAxis")
            facts["measureStatus"]["axisPoint"] = point["status"]
            if point["status"] == "OK" and len(point["values"]) >= 3:
                facts["axisPointMm"] = point["values"][:3]

        return facts

    # -- 面 / 边 --------------------------------------------------------
    def faces(self, *, max_faces: int = 3000) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        self.diagnostics.phase("faceEnumeration")
        query, count = self.select(FACE_QUERIES)
        out: dict[str, Any] = {"query": query, "count": count}
        if not query:
            self.failures.append({"code": "FACE_SEARCH_UNAVAILABLE",
                                  "message": f"面检索全部失败：{list(FACE_QUERIES)}"})
            return out, []

        selection = self._call("Document.Selection", lambda: self.document.selection)
        references: Counter[str] = Counter()
        raw_rows: list[dict[str, Any]] = []
        total = min(count, max_faces)
        for index in range(1, total + 1):
            self.diagnostics.progress("枚举面", index, total)
            element = self._try_call("Selection.Item2", lambda: selection.item2(index))
            if element is None:
                raw_rows.append({"ordinal": index, "readError": "Item2 失败"})
                continue
            ref = self._try_call("SelectedElement.Reference", lambda: element.reference)
            reference = self._try_call("Reference.Name", lambda: str(ref.name)) if ref is not None else None
            if reference:
                references[reference] += 1
            else:
                self.failures.append({"code": "FACE_REFERENCE_UNAVAILABLE",
                                      "message": f"第 {index} 个面取不到 BRep 引用名"})
            raw_rows.append({
                "ordinal": index, "reference": reference,
                "catiaType": self._try_call("SelectedElement.Type", lambda: str(element.type)),
                "valueType": self._try_call("SelectedElement.Value", lambda: type(element.value).__name__),
            })

        duplicates = {reference for reference, occurrences in references.items() if occurrences > 1}
        self.diagnostics.phase("faceMeasurement")
        rows: list[dict[str, Any]] = []
        for row in raw_rows:
            ordinal = row["ordinal"]
            self.diagnostics.progress("测量面", ordinal, total)
            face_id, stability = native_id("NF", row.get("reference"), ordinal, duplicates)
            record: dict[str, Any] = {
                "nativeFaceId": face_id,
                "identityStability": stability,
                "ordinal": ordinal,
                "brepReference": row.get("reference"),
                "brepReferenceLength": len(row["reference"]) if row.get("reference") else 0,
                "catiaType": row.get("catiaType"),
                "valueType": row.get("valueType"),
                "featureChain": _tokens(row.get("reference")),
            }
            if row.get("readError"):
                record["readError"] = row["readError"]
            if row.get("reference") in duplicates:
                record["duplicateReference"] = True
            if self.measure and not row.get("readError"):
                try:
                    measurable = self.measurable(ordinal)
                    record.update(self.signature(measurable, str(row.get("catiaType"))))
                except STOP_ERRORS:
                    raise
                except Exception as error:  # noqa: BLE001
                    record["measureError"] = _error(error)
            rows.append(record)
        return out, rows

    def edges(self, *, max_edges: int = 6000) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        self.diagnostics.phase("edgeEnumeration")
        query, count = self.select(EDGE_QUERIES)
        out: dict[str, Any] = {"query": query, "count": count}
        if not query:
            self.failures.append({"code": "EDGE_SEARCH_UNAVAILABLE",
                                  "message": f"边线检索全部失败：{list(EDGE_QUERIES)}"})
            return out, []
        selection = self._call("Document.Selection", lambda: self.document.selection)
        references: Counter[str] = Counter()
        raw_rows: list[dict[str, Any]] = []
        total = min(count, max_edges)
        for index in range(1, total + 1):
            self.diagnostics.progress("枚举边", index, total)
            element = self._try_call("Selection.Item2", lambda: selection.item2(index))
            ref = self._try_call("SelectedElement.Reference", lambda: element.reference) if element else None
            reference = self._try_call("Reference.Name", lambda: str(ref.name)) if ref is not None else None
            if reference:
                references[reference] += 1
            raw_rows.append({"ordinal": index, "reference": reference,
                             "catiaType": self._try_call("SelectedElement.Type", lambda: str(element.type))
                             if element else None})
        duplicates = {reference for reference, occurrences in references.items() if occurrences > 1}
        self.diagnostics.phase("edgeMeasurement")
        rows: list[dict[str, Any]] = []
        for row in raw_rows:
            self.diagnostics.progress("测量边", row["ordinal"], total)
            edge_id, stability = native_id("NE", row.get("reference"), row["ordinal"], duplicates)
            record: dict[str, Any] = {
                "nativeEdgeId": edge_id, "identityStability": stability, "ordinal": row["ordinal"],
                "brepReference": row.get("reference"), "catiaType": row.get("catiaType"),
                "featureChain": _tokens(row.get("reference")),
            }
            if self.measure and row.get("reference"):
                try:
                    measurable = self.measurable(row["ordinal"])
                    length = self._try_call("Measurable.Length", lambda: float(measurable.Length))
                    if length is not None:
                        record["lengthMm"] = _round(length)
                    midpoint = self.typed(measurable, "GetCenter")
                    record["measureStatus"] = {"midpoint": midpoint["status"]}
                    if midpoint["status"] == "OK" and len(midpoint["values"]) >= 3:
                        record["midpointMm"] = midpoint["values"][:3]
                    elif midpoint.get("error"):
                        record["midpointIssue"] = midpoint["error"]
                except STOP_ERRORS:
                    raise
                except Exception as error:  # noqa: BLE001
                    record["measureError"] = _error(error)
            rows.append(record)
        return out, rows


def _inventory(faces: list[dict[str, Any]], edges: list[dict[str, Any]]) -> dict[str, Any]:
    by_type: dict[str, int] = {}
    for face in faces:
        key = face.get("catiaType") or "UNKNOWN"
        by_type[key] = by_type.get(key, 0) + 1
    return {
        "faces": len(faces),
        "edges": len(edges),
        "facesByCatiaType": by_type,
        "facesWithArea": sum(1 for face in faces if face.get("areaMm2") is not None),
        "facesWithCentroid": sum(1 for face in faces if face.get("centroidMm")),
        "facesWithPlane": sum(1 for face in faces if face.get("plane")),
        "facesWithAxis": sum(1 for face in faces if face.get("axis")),
        "edgesWithLength": sum(1 for edge in edges if edge.get("lengthMm") is not None),
        "edgesWithMidpoint": sum(1 for edge in edges if edge.get("midpointMm")),
        "identityStable": sum(1 for face in faces if face.get("identityStability") == "STABLE"),
        "identityOrdinal": sum(1 for face in faces if face.get("identityStability") == "ORDINAL"),
        "duplicateReferences": sum(1 for face in faces if face.get("duplicateReference")),
    }


# `Part.hybrid_bodies` 在 R20 的 pycatia 封装里不存在（取到 None），
# 只用单一属性名会让"辅助几何作用域校验"直接失效（看起来是"没有 hybrid body"）。
BODY_COLLECTIONS = {
    "solidBodies": ("bodies", "Bodies"),
    "hybridBodies": ("hybrid_bodies", "HybridBodies", "hybrid_shapes", "HybridShapes"),
}


def body_collection(part: Any, key: str) -> tuple[Any, str | None]:
    for attr in BODY_COLLECTIONS[key]:
        collection = _safe(lambda a=attr: getattr(part, a))
        if collection is not None:
            return collection, attr
    return None, None


def bodies(part: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    unavailable: list[str] = []
    for key in BODY_COLLECTIONS:
        collection, attr = body_collection(part, key)
        if collection is None:
            out[key] = {"count": None, "names": [], "source": None,
                        "status": "UNAVAILABLE"}
            unavailable.append(key)
            continue
        count = int(_safe(lambda c=collection: c.count, 0) or 0)
        names = []
        for index in range(1, count + 1):
            item = _safe(lambda i=index, c=collection: c.item(i))
            name = _safe(lambda obj=item: obj.name) if item is not None else None
            names.append(name)
        out[key] = {"count": count, "names": names, "source": attr, "status": "OK"}
    out["mainBody"] = _safe(lambda: part.main_body.name)
    out["unavailable"] = unavailable
    return out


def scope_check(bodies_info: dict[str, Any], faces: list[dict[str, Any]],
                known_hybrid: list[str] | None = None) -> dict[str, Any]:
    """核对检索结果是否都属于最终实体：辅助曲面/构造几何会带 hybrid body 名字。

    `known_hybrid` 用于 `Part.hybrid_bodies` 不可用时回填（例如取自
    native-model 的 `features.hybridBodies`）；两路都没有就必须显式写
    `scopeVerified=False`，不能用"没发现辅助面"冒充"已验证"。
    """
    hybrid = {name for name in (bodies_info.get("hybridBodies") or {}).get("names") or [] if name}
    hybrid |= {str(name) for name in (known_hybrid or []) if name}
    scope_verified = bool(hybrid) or (bodies_info.get("hybridBodies") or {}).get("status") == "OK"
    auxiliary = [face["nativeFaceId"] for face in faces
                 if hybrid and hybrid.intersection(face.get("featureChain") or [])]
    feature_tokens: dict[str, int] = {}
    for face in faces:
        for token in face.get("featureChain") or []:
            feature_tokens[token] = feature_tokens.get(token, 0) + 1
    return {
        "hybridBodies": sorted(hybrid),
        "facesFromHybridBodies": len(auxiliary),
        "auxiliaryFaceIds": auxiliary[:20],
        "designFeatureTokens": dict(sorted(feature_tokens.items(), key=lambda item: -item[1])[:40]),
        "allFacesInSolidBody": len(auxiliary) == 0,
        "hybridNamesKnown": sorted(hybrid),
        "scopeVerified": scope_verified,
        "note": ("已用 hybrid body 名单比对检索结果" if scope_verified
                 else "拿不到 hybrid body 名单，无法确认检索结果不含辅助曲面"),
    }


def extract_native_geometry(application: Any, document: Any, part: Any, *,
                            source: dict[str, Any] | None = None,
                            known_hybrid_bodies: list[str] | None = None,
                            measure: bool = True, max_faces: int = 3000,
                            max_edges: int = 6000, reuse_interfaces: bool = False,
                            diagnostics: GeometryDiagnostics | None = None,
                            checkpoint: Callable[[], None] | None = None) -> dict[str, Any]:
    """全量采集原生几何。任何单项失败都进 issues，不中断整体，也不补默认值。"""
    reader = GeometryReader(application, document, measure=measure, reuse_interfaces=reuse_interfaces,
                            diagnostics=diagnostics, checkpoint=checkpoint)
    face_search, faces = reader.faces(max_faces=max_faces)
    edge_search, edges = reader.edges(max_edges=max_edges)
    reader.diagnostics.phase("bodyInventoryAndDigest")
    if checkpoint is not None:
        checkpoint()
    bodies_info = bodies(part)
    inventory = _inventory(faces, edges)
    issues = list(reader.failures)
    if bodies_info.get("unavailable"):
        issues.append({"code": "BODY_COLLECTION_UNAVAILABLE",
                       "message": f"拿不到 {bodies_info['unavailable']} 集合，作用域校验降级"})
    if measure:
        unmeasured = inventory["facesWithArea"] - inventory["facesWithCentroid"]
        if unmeasured:
            issues.append({"code": "FACE_SIGNATURE_PARTIAL",
                           "message": f"{unmeasured} 个面读不到形心，映射时降级为面积/周长/半径证据"})
        if not inventory["facesWithCentroid"] and measure:
            issues.append({"code": "FACE_POSITION_UNAVAILABLE",
                           "message": "全部面读不到形心：跨引擎映射只能靠类型/面积/周长/半径，不能按位置比对"})
    payload = {
        "schemaVersion": SCHEMA_VERSION,
        "source": source or {},
        "acquisition": {
            "faces": "AVAILABLE" if faces else "UNAVAILABLE",
            "edges": "AVAILABLE" if edges else "UNAVAILABLE",
            "measure": "AVAILABLE" if inventory["facesWithCentroid"] else "PARTIAL" if faces else "UNAVAILABLE",
            "faceQuery": face_search.get("query"), "edgeQuery": edge_search.get("query"),
            "callShapes": {"typedArrayWidths": CALL_WIDTH,
                           "note": "Variant 数组只有 GetCOG 能回填；强类型 + 精确宽度才可读其他出参"},
        },
        "bodies": bodies_info,
        "scope": scope_check(bodies_info, faces, known_hybrid_bodies),
        "inventory": inventory,
        "faces": faces,
        "edges": edges,
        "issues": issues,
    }
    payload["geometryDigest"] = geometry_digest(payload)
    return payload


def geometry_digest(payload: dict[str, Any]) -> str:
    """几何语义摘要：只取稳定字段，允许跨作业比较（整文件 hash 会被时间戳破坏）。"""
    import json

    core = {
        "faces": sorted(
            ({key: face.get(key) for key in
              ("nativeFaceId", "catiaType", "areaMm2", "perimeterMm", "radiusMm",
               "centroidMm", "plane", "axis")}
             for face in payload.get("faces") or []),
            key=lambda row: row["nativeFaceId"] or ""),
        "edges": sorted(
            ({key: edge.get(key) for key in ("nativeEdgeId", "lengthMm", "midpointMm")}
             for edge in payload.get("edges") or []),
            key=lambda row: row["nativeEdgeId"] or ""),
    }
    return hashlib.sha256(json.dumps(core, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def main(argv: list[str] | None = None) -> int:
    """独立运行：对工作副本采集原生几何，写成 native-geometry.json。"""
    import argparse
    import json
    import sys
    from pathlib import Path

    import pythoncom
    import win32com.client

    parser = argparse.ArgumentParser(description="CATIA 原生几何全量采集")
    parser.add_argument("--part", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--no-measure", action="store_true")
    parser.add_argument("--hybrid-body", action="append", default=None,
                        help="已知 hybrid body 名（可重复），用于 Part.hybrid_bodies 不可用时的作用域校验")
    args = parser.parse_args(argv)

    part_path = Path(args.part).resolve()
    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    pythoncom.CoInitialize()
    document = None
    try:
        application = win32com.client.GetActiveObject("CATIA.Application")
        documents = application.Documents
        before = int(documents.Count)
        document = documents.Open(str(part_path))
        document.Activate()
        payload = extract_native_geometry(
            application, document, document.Part,
            known_hybrid_bodies=args.hybrid_body,
            source={"part": str(part_path), "partSha256": hashlib.sha256(part_path.read_bytes()).hexdigest(),
                    "openedByTool": int(documents.Count) != before})
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        print(json.dumps({"faces": payload["inventory"]["faces"],
                          "edges": payload["inventory"]["edges"],
                          "centroid": payload["inventory"]["facesWithCentroid"],
                          "axis": payload["inventory"]["facesWithAxis"],
                          "digest": payload["geometryDigest"][:16],
                          "out": str(out_path)}, ensure_ascii=False))
        return 0
    finally:
        if document is not None:
            try:
                document.Close()
            except Exception:  # noqa: BLE001
                pass
        pythoncom.CoUninitialize()


if __name__ == "__main__":
    raise SystemExit(main())
