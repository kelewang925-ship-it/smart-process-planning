"""S3.0：原生测量与面引用能力的补充验证（只读工作副本）。

S2 的结论里有一处**方法学缺陷**必须纠正：`GetCenter` / `GetAxis` / `GetPlane` /
`GetDirection` 都是 CATIA 的 **out 参数**接口（SAFEARRAY 由被调方填充），S2 用
`getattr(m, name)()` 无参调用，必然报"方法 X 失败"。这只证明"这样调用不行"，
不能证明"R20 没有该能力"。

本脚本对每个方法给出四路对照，把"接口不存在"和"调用方式错"分开：

1. `typeinfo`：COM 类型库里**有没有**这个方法（没有 → 接口不存在）；
2. `bare-noarg`：无参调用（复现 S2 的错误调用，作为对照基线）；
3. `bare-out`：预分配 list 作出参调用（pywin32 对 VARIANT* 出参支持 list 回填）；
4. `vba`：`SystemService.Evaluate` 走 CATScript/VBScript（CATIA 官方宏语言），
   用 `Dim a(2): oMeas.GetCenter a` 的形式，这是 CATIA 帮助文档的标准写法。

几何类型分别验证（Planar / Cylindrical / Conical / Toroidal / Spherical /
Other），因为 CATIA 对不同曲面类型暴露的测量项不同。

面引用重建 `CreateReferenceFromBRepName` 也重测：S2 只用了 `Part` 作为
in-context，本次补真实建模特征（body / shape / sketch / main body）与 `Nothing`，
并尝试把引用名里的 bare 段与 feature 段分别作为参数。

用法：
    python -m app.s3_probe --part <工作副本.CATPart> --out <目录>
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pythoncom
import win32com.client

from pycatia import CatScriptLanguage

from .s2_probe import EDGE_SEARCHES, FACE_SEARCHES, Probe, _err, _members, connect, select

VBA_LANGUAGE = CatScriptLanguage.CATVBScriptLanguage

# ---------------------------------------------------------------------------
# VBA / CATScript 包装：CATIA 帮助文档里的标准出参写法
# ---------------------------------------------------------------------------

# 关键发现（2026-12-08 实测）：CATIA 的出参必须是**强类型** `Dim a(n) As Double`，
# 且宽度必须精确，否则报 E_FAIL(0x80004005) 或 DISP_E_BADINDEX(0x8002000B)：
#   GetCOG(3) / GetCenter(3) / GetAxis(3) / GetDirection(3)        → 点或方向
#   GetPlane(9)         → 面原点(3) + 面内两轴(3+3)
#   GetPointsOnAxis(9)  → 轴线上 3 个点，可反推轴线方向与轴向跨度
# 用 Variant 数组（`Dim a(2)` 不带 As Double）只有 GetCOG 能回填，
# 这就是 S2 用无参调用、第一版脚本用 ReDim 都读不到的原因。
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

# 方法的精确出参宽度；未列出的方法按 3 试。
CALL_WIDTH = {
    "GetCOG": 3,
    "GetCenter": 3,
    "GetAxis": 3,
    "GetDirection": 3,
    "GetPlane": 9,
    "GetPointsOnAxis": 9,
    "GetAxisSystem": 12,
}


def typed_script(method: str, width: int) -> str:
    return TYPED_TEMPLATE.format(n=width - 1, method=method)


def typed_call(application: Any, measurable: Any, method: str, width: int) -> dict[str, Any]:
    try:
        raw = str(application.system_service.evaluate(
            typed_script(method, width), VBA_LANGUAGE, "ProbeTyped", [measurable]) or "")
    except Exception as error:  # noqa: BLE001
        return {"width": width, "error": _err(error)}
    parts = raw.split("\t")
    if parts and parts[0] == "ERR":
        return {"width": width, "error": "VBA " + " / ".join(part for part in parts[1:] if part)}
    return {"width": width, "values": _numbers(parts[1:]), "raw": raw}


CURVE_SCRIPT = """
Public Function ProbeCurve(oMeas)
    Dim a(5)
    Dim out
    Dim i
    On Error Resume Next
    oMeas.GetPointsOnCurve a
    If Err.Number <> 0 Then
        ProbeCurve = "ERR" & Chr(9) & "GetPointsOnCurve" & Chr(9) & Err.Description
        Exit Function
    End If
    out = "POINTS_ON_CURVE"
    For i = 0 To 5
        out = out & Chr(9) & CStr(a(i))
    Next
    ProbeCurve = out
End Function
"""

# 出参宽度按方法语义预分配：3=点/方向，6=轴线(点+方向)/平面(原点+法向)/两点
OUT_ARITY = {
    "GetCenter": 3,
    "GetCOG": 3,
    "GetDirection": 3,
    "GetAxis": 6,
    "GetPlane": 6,
    "GetPointsOnAxis": 6,
    "GetPointsOnCurve": 6,
}

GEOMETRY_METHODS = tuple(OUT_ARITY)
FACE_KINDS = ("PlanarFace", "CylindricalFace", "ConicalFace", "ToroidalFace",
              "SphericalFace", "Other")


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat()


def _json_default(value: Any) -> str:
    try:
        return str(value)
    except Exception:  # noqa: BLE001
        return f"<{type(value).__name__}>"



def _sub(left: list[float], right: list[float]) -> list[float]:
    return [left[i] - right[i] for i in range(3)]


def _cross(left: list[float], right: list[float]) -> list[float]:
    return [left[1] * right[2] - left[2] * right[1],
            left[2] * right[0] - left[0] * right[2],
            left[0] * right[1] - left[1] * right[0]]


def _norm(vector: list[float]) -> list[float] | None:
    length = sum(component * component for component in vector) ** 0.5
    if length < 1e-9:
        return None
    return [round(component / length, 6) for component in vector]


def derive_geometry(row: dict[str, Any]) -> dict[str, Any]:
    """把实测出参翻译成可直接参与映射的几何事实。只翻译读到的，不补默认值。"""
    derived: dict[str, Any] = {}

    def values_of(method: str) -> list[float] | None:
        block = row.get(method) or {}
        vba = block.get("vba") if isinstance(block, dict) else None
        return (vba or {}).get("values")

    cog = values_of("GetCOG")
    if cog and len(cog) >= 3:
        derived["centroidMm"] = cog[:3]

    plane = values_of("GetPlane")
    if plane and len(plane) >= 9:
        u, v = plane[3:6], plane[6:9]
        derived["plane"] = {"originMm": plane[0:3], "uDir": u, "vDir": v,
                            "normal": _norm(_cross(u, v))}

    points = values_of("GetPointsOnAxis")
    if points and len(points) >= 9:
        trio = [points[0:3], points[3:6], points[6:9]]
        direction = _norm(_sub(trio[1], trio[0])) or _norm(_sub(trio[2], trio[0]))
        span = None
        if direction:
            projections = [sum((point[i] - trio[0][i]) * direction[i] for i in range(3))
                           for point in trio]
            span = round(max(projections) - min(projections), 6)
        derived["axis"] = {"pointsMm": trio, "dir": direction, "spanMm": span}

    for method, key in (("GetAxis", "axisPointByGetAxis"), ("GetDirection", "directionByGetDirection")):
        values = values_of(method)
        if values and len(values) >= 3:
            derived[key] = values[:3]

    return derived


def _numbers(values: Any) -> list[float] | None:
    try:
        return [round(float(item), 6) for item in values]
    except Exception:  # noqa: BLE001
        return None


def _measure_of(application: Any, document: Any, index: int) -> Any:
    """按选中序号取 CATIAMeasurable；引用从 Selection 取，避免回建引用（S2 已证不可用）。"""
    raw = document.com_object
    spa = raw.GetWorkbench("SPAWorkbench")
    reference = raw.Selection.Item2(index).Reference
    return spa.GetMeasurable(reference)


def call_with_mask(probe: Probe, *, application: Any, key: str, target: str, index: int,
                   method: str, measurable: Any) -> dict[str, Any]:
    """同一方法四路对照。返回每路结果，供上层判断"不存在"还是"调用方式错"。"""
    mask: dict[str, Any] = {"index": index, "method": method}

    # 路 0：类型库成员——决定"接口是否存在"
    members = _members(measurable)
    mask["typeinfoHasMethod"] = method in members if members else None
    mask["typeinfoMembersSample"] = [name for name in members if name.startswith("Get")][:12]

    # 路 1：无参调用（S2 的做法，作为对照）
    mask["bareNoArg"] = probe.call(
        key=f"{key}.{method}.noarg", method="COM(raw)", target=f"Measurable.{method}",
        params={"faceIndex": index}, fn=lambda m=method: list(getattr(measurable, m)()))

    # 路 2：预分配 list 作出参
    arity = OUT_ARITY[method]
    box = [0.0] * arity

    def out_param_call() -> Any:
        getattr(measurable, method)(box)
        return {"box": list(box), "changed": any(value != 0.0 for value in box)}

    mask["bareOutParam"] = probe.call(
        key=f"{key}.{method}.outparam", method="COM(raw)", target=f"Measurable.{method}(out)",
        params={"faceIndex": index, "arity": arity},
        fn=out_param_call, note="pywin32 对 VARIANT* 出参支持 list 回填")

    # 路 2b：显式 VARIANT byref（pywin32 对 CATIA 的 SAFEARRAY 出参有时需要显式类型）
    def variant_call() -> Any:
        holder = win32com.client.VARIANT(
            pythoncom.VT_BYREF | pythoncom.VT_ARRAY | pythoncom.VT_VARIANT, [0.0] * arity)
        getattr(measurable, method)(holder)
        return {"box": list(holder.value), "changed": any(float(v) != 0.0 for v in holder.value)}

    mask["bareOutVariant"] = probe.call(
        key=f"{key}.{method}.outvariant", method="COM(raw)", target=f"Measurable.{method}(byref)",
        params={"faceIndex": index, "arity": arity}, fn=variant_call,
        note="VT_BYREF|VT_ARRAY|VT_VARIANT 出参")

    # 路 3：VBA/CATScript，强类型数组 + 精确宽度（实测唯一可用的形状）
    width = CALL_WIDTH.get(method, 3)
    mask["vbaWidth"] = width
    primary = typed_call(application, measurable, method, width)
    mask["vba"] = primary
    probe.record(key=f"{key}.{method}.vba", method="VBA/CATScript",
                 target=f"Measurable.{method}", params={"faceIndex": index, "width": width},
                 result=primary if "values" in primary else None,
                 error=primary.get("error"))

    # 宽度扫描：证明"不是接口不存在，而是出参形状不对"
    sweep = {}
    for candidate in (3, 6, 9, 12):
        if candidate == width:
            continue
        outcome = typed_call(application, measurable, method, candidate)
        sweep[str(candidate)] = outcome.get("error") or "OK"
        probe.record(key=f"{key}.{method}.vba[{candidate}]", method="VBA/CATScript",
                     target=f"Measurable.{method}", params={"faceIndex": index, "width": candidate},
                     result=outcome.get("values"), error=outcome.get("error"))
    mask["vbaSweep"] = sweep
    return mask


def face_samples(document: Any, per_kind: int = 3) -> list[dict[str, Any]]:
    """按曲面类型各取样，避免只用平面/圆柱就下结论。"""
    selection = document.selection
    total = int(selection.count or 0)
    picked: dict[str, list[int]] = {}
    for index in range(1, total + 1):
        try:
            element = selection.item2(index)
            kind = str(element.type)
        except Exception:  # noqa: BLE001
            continue
        bucket = picked.setdefault(kind, [])
        if len(bucket) < per_kind:
            bucket.append(index)
    rows: list[dict[str, Any]] = []
    for kind, indexes in picked.items():
        for index in indexes:
            rows.append({"kind": kind, "index": index})
    return rows


def geometry_capability(probe: Probe, application: Any, document: Any) -> dict[str, Any]:
    samples = face_samples(document)
    rows: list[dict[str, Any]] = []
    summary: dict[str, dict[str, Any]] = {}
    for sample in samples:
        index, kind = sample["index"], sample["kind"]
        try:
            measurable = _measure_of(application, document, index)
        except Exception as error:  # noqa: BLE001
            probe.record(key=f"geo.{index}.measurable", method="COM(raw)",
                         target="SPAWorkbench.GetMeasurable", params={"faceIndex": index},
                         error=_err(error))
            rows.append({**sample, "measurableError": _err(error)})
            continue
        row: dict[str, Any] = dict(sample)
        row["members"] = _members(measurable)
        row["geometryName"] = probe.call(
            key=f"geo.{index}.geometryName", method="COM(raw)", target="Measurable.GeometryName",
            params={"faceIndex": index}, fn=lambda m=measurable: int(m.GeometryName))
        row["areaMm2"] = probe.call(
            key=f"geo.{index}.area", method="COM(raw)", target="Measurable.Area",
            params={"faceIndex": index}, fn=lambda m=measurable: float(m.Area) * 1_000_000)
        for method in GEOMETRY_METHODS:
            row[method] = call_with_mask(
                probe, application=application, key=f"geo.{index}", target="Measurable",
                index=index, method=method, measurable=measurable)
        row["derived"] = derive_geometry(row)
        rows.append(row)
        for method in GEOMETRY_METHODS:
            bucket = summary.setdefault(method, {"attempted": 0, "typeinfo": 0, "vba": 0, "outParam": 0,
                                                 "outVariant": 0, "noArg": 0, "usable": 0, "kinds": {}})
            mask = row[method]
            bucket["attempted"] += 1
            if mask.get("typeinfoHasMethod"):
                bucket["typeinfo"] += 1
            if isinstance(mask.get("vba"), dict) and mask["vba"].get("values") is not None:
                bucket["vba"] += 1
            if isinstance(mask.get("bareOutParam"), dict) and mask["bareOutParam"].get("changed"):
                bucket["outParam"] += 1
            if isinstance(mask.get("bareOutVariant"), dict) and mask["bareOutVariant"].get("changed"):
                bucket["outVariant"] += 1
            if isinstance(mask.get("bareNoArg"), list):
                bucket["noArg"] += 1
            if mask.get("vba", {}).get("values"):
                bucket["usable"] = bucket.get("usable", 0) + 1
            kinds = bucket["kinds"]
            kinds[kind] = kinds.get(kind, 0) + 1
    probe.record(key="geo.summary", method="COM", target="Measurable.{GetCenter,...}",
                 params={"samples": len(rows)}, result=summary)
    return {"samples": len(rows), "rows": rows, "summary": summary}


def edge_curve_probe(probe: Probe, application: Any, document: Any, limit: int = 3) -> dict[str, Any]:
    """边线：GetPointsOnCurve / Length / 端点，用于建立边级签名。"""
    count = select(document, EDGE_SEARCHES[0])
    rows: list[dict[str, Any]] = []
    for index in range(1, min(count, limit) + 1):
        try:
            raw = document.com_object
            spa = raw.GetWorkbench("SPAWorkbench")
            measurable = spa.GetMeasurable(raw.Selection.Item2(index).Reference)
        except Exception as error:  # noqa: BLE001
            probe.record(key=f"edge.{index}.measurable", method="COM(raw)",
                         target="SPAWorkbench.GetMeasurable", params={"edgeIndex": index},
                         error=_err(error))
            continue
        row: dict[str, Any] = {"index": index}
        row["reference"] = probe.call(
            key=f"edge.{index}.reference", method="pycatia", target="SelectedElement.Reference",
            params={"edgeIndex": index}, fn=lambda: str(document.selection.item2(index).reference.name))
        row["length"] = probe.call(
            key=f"edge.{index}.length", method="COM(raw)", target="Measurable.Length",
            params={"edgeIndex": index}, fn=lambda m=measurable: float(m.Length))
        row["curveType"] = probe.call(
            key=f"edge.{index}.geometryName", method="COM(raw)", target="Measurable.GeometryName",
            params={"edgeIndex": index}, fn=lambda m=measurable: int(m.GeometryName))
        try:
            text = str(application.system_service.evaluate(
                CURVE_SCRIPT, VBA_LANGUAGE, "ProbeCurve", [measurable]) or "")
            parts = text.split("\t")
            row["pointsOnCurve"] = {"tag": parts[0], "values": _numbers(parts[1:])}
            probe.record(key=f"edge.{index}.vba.points", method="VBA/CATScript",
                         target="Measurable.GetPointsOnCurve", params={"edgeIndex": index},
                         result=row["pointsOnCurve"])
        except Exception as error:  # noqa: BLE001
            row["pointsOnCurve"] = {"error": _err(error)}
        rows.append(row)
    # 面检索会被上面的边线检索清空，恢复面选择，供后续步骤使用
    select(document, FACE_SEARCHES[0])
    return {"count": count, "rows": rows}


def _contexts(document: Any) -> list[tuple[str, Any]]:
    """in-context 候选：Part / MainBody / Body / Shape / Sketch / Nothing。"""
    raw = document.com_object
    part = raw.Part
    items: list[tuple[str, Any]] = [("part", part)]
    try:
        items.append(("mainBody", part.MainBody))
    except Exception:  # noqa: BLE001
        pass
    try:
        body = part.Bodies.Item(1)
        items.append(("body", body))
        try:
            items.append(("bodyShape", body.Shapes.Item(1)))
        except Exception:  # noqa: BLE001
            pass
        try:
            items.append(("bodySketch", body.Sketches.Item(1)))
        except Exception:  # noqa: BLE001
            pass
    except Exception:  # noqa: BLE001
        pass
    items.append(("nothing", None))
    return items


def brep_context_probe(probe: Probe, document: Any, reference_name: str) -> dict[str, Any]:
    raw = document.com_object
    part = raw.Part
    bare = reference_name.split(":", 1)[1] if reference_name.startswith("Selection_RSur:") else reference_name
    forms = {
        "selectionForm": reference_name,
        "bareForm": bare,
        "bareWithParens": f"({bare})" if not bare.startswith("(") else bare,
    }
    out: dict[str, Any] = {"referenceNameLength": len(reference_name), "forms": list(forms),
                           "attempts": []}
    for form_name, value in forms.items():
        for context_name, context in _contexts(document):
            try:
                created = part.CreateReferenceFromBRepName(value, context)
                name = str(created.Name)
                row = {"form": form_name, "context": context_name, "ok": True,
                       "createdNameLength": len(name), "createdPrefix": name[:60]}
                probe.record(key=f"brep.{form_name}.{context_name}", method="COM(raw)",
                             target="Part.CreateReferenceFromBRepName",
                             params={"form": form_name, "context": context_name}, result=row)
            except Exception as error:  # noqa: BLE001
                row = {"form": form_name, "context": context_name, "ok": False, "error": _err(error)}
                probe.record(key=f"brep.{form_name}.{context_name}", method="COM(raw)",
                             target="Part.CreateReferenceFromBRepName",
                             params={"form": form_name, "context": context_name},
                             error=_err(error))
            out["attempts"].append(row)
    out["successCount"] = sum(1 for row in out["attempts"] if row["ok"])
    return out


def macro_recording_probe(probe: Probe, application: Any) -> dict[str, Any]:
    """CATIA 的宏录制是界面功能；这里只核对自动化入口是否存在，不点界面按钮。"""
    members = _members(application)
    record_like = [name for name in members if re.search("record|macro", name, re.I)]
    result = {"applicationMembers": len(members), "recordLikeMembers": record_like,
              "automationEntry": bool(record_like),
              "note": "宏录制无公开自动化入口时，用 SystemService.Evaluate 的 CATScript 路径作为宏语言对照"}
    probe.record(key="macro.recording", method="COM-typeinfo", target="Application",
                 params={}, result=result)
    return result


def solids_and_bodies(probe: Probe, document: Any) -> dict[str, Any]:
    """区分最终实体 / 辅助几何：先看 body 与 hybrid body 结构，再由引用名反查。"""
    part = document.com_object.Part
    out: dict[str, Any] = {}
    for key, getter in (("bodies", lambda: part.Bodies), ("hybridBodies", lambda: part.HybridBodies)):
        try:
            collection = getter()
            count = int(collection.Count)
            names = []
            for index in range(1, min(count, 20) + 1):
                try:
                    names.append(str(collection.Item(index).Name))
                except Exception:  # noqa: BLE001
                    names.append(None)
            out[key] = {"count": count, "names": names}
        except Exception as error:  # noqa: BLE001
            out[key] = {"error": _err(error)}
    try:
        out["mainBody"] = str(part.MainBody.Name)
    except Exception as error:  # noqa: BLE001
        out["mainBody"] = {"error": _err(error)}
    probe.record(key="part.bodies", method="COM(raw)", target="Part.Bodies/HybridBodies",
                 params={}, result=out)
    return out


def selection_scope(probe: Probe, document: Any, face_count: int) -> dict[str, Any]:
    """核对 Search 的结果是否都属于最终实体：用引用名里的 body 段与 hybrid body 名比对。"""
    selection = document.selection
    selection.clear()
    selection.search(FACE_SEARCHES[0])
    total = int(selection.count or 0)
    body_names: list[str] = []
    sample_names: list[str] = []
    for index in range(1, total + 1):
        try:
            name = str(selection.item2(index).reference.name)
        except Exception:  # noqa: BLE001
            continue
        if len(sample_names) < 5:
            sample_names.append(name[:120])
        match = re.search(r"Brp:\(([A-Za-z0-9_.]+);", name)
        if match and match.group(1) not in body_names:
            body_names.append(match.group(1))
    result = {"searchCount": total, "firstFeatureTokens": body_names[:20],
              "sampleReferences": sample_names, "faceCountReported": face_count,
              "note": "特征 token 与 Part.Bodies/HybridBodies 名称比对，判断是否含辅助曲面"}
    probe.record(key="selection.scope", method="COM", target="Selection.Search(FACE)",
                 params={"query": FACE_SEARCHES[0]}, result=result)
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--part", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--per-kind", type=int, default=3)
    args = parser.parse_args()

    part_path = Path(args.part).resolve()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    probe = Probe(out_dir)
    payload: dict[str, Any] = {
        "schemaVersion": "langworld.catia-s3-geometry-probe/v1",
        "generatedAt": _now(), "partPath": str(part_path),
        "partBytes": part_path.stat().st_size,
        "partSha256": hashlib.sha256(part_path.read_bytes()).hexdigest(),
        "method": {"mask": ["typeinfo", "bare-noarg", "bare-outparam", "vba"],
                   "outArity": OUT_ARITY},
    }
    pythoncom.CoInitialize()
    document = None
    was_open = False
    try:
        application = connect()
        documents = application.documents
        before = documents.count
        document = documents.open(part_path)
        was_open = documents.count == before
        document.activate()
        payload["environment"] = {
            "release": int(application.system_configuration.release),
            "documentsBefore": before, "documentsAfter": int(documents.count),
        }
        payload["bodies"] = solids_and_bodies(probe, document)
        select(document, FACE_SEARCHES[0])
        face_count = int(document.selection.count or 0)
        payload["selectionScope"] = selection_scope(probe, document, face_count)
        payload["geometry"] = geometry_capability(probe, application, document)
        payload["edges"] = edge_curve_probe(probe, application, document)
        if payload["geometry"]["rows"]:
            first = payload["geometry"]["rows"][0]
            select(document, FACE_SEARCHES[0])
            reference = str(document.selection.item2(first["index"]).reference.name)
            payload["brepContext"] = brep_context_probe(probe, document, reference)
        payload["macro"] = macro_recording_probe(probe, application)
        if not was_open:
            document.close()
            document = None
            payload["closed"] = True
    except Exception as error:  # noqa: BLE001
        payload["fatal"] = _err(error)
        payload["traceback"] = traceback.format_exc()
    finally:
        if document is not None and not was_open:
            try:
                document.close()
                payload["closed"] = True
            except Exception as error:  # noqa: BLE001
                payload["closeError"] = _err(error)
        pythoncom.CoUninitialize()

    payload["rows"] = probe.rows
    target = out_dir / "s3-geometry-probe.json"
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=_json_default),
                      encoding="utf-8")
    ok = sum(1 for row in probe.rows if row["ok"])
    print(json.dumps({"ok": ok, "failed": len(probe.rows) - ok, "out": str(target),
                      "fatal": payload.get("fatal")}, ensure_ascii=False))
    return 0 if payload.get("fatal") is None else 1


if __name__ == "__main__":
    raise SystemExit(main())
