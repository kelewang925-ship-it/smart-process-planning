"""S2：CATIA 原生接口能力实测（只读工作副本，不关闭用户文档）。

记录口径：
- 每条探测都落 "调用对象 / 参数 / 返回 / 错误原文"，失败也是结论，不补数据；
- 接口是否存在用 COM 类型库（ITypeInfo）核对；late-bound 对象取不到类型信息时如实记空，
  不能因为取不到就断言接口不存在；
- 同一能力尽量 pycatia / 裸 COM / VBA-CATScript 三路对照，差异单独记录；
- 只打开传入副本，结束关闭自己打开的文档；绝不 Save/SaveAs。

用法：
    python -m app.s2_probe --part <工作副本.CATPart> --out <输出目录>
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
from pycatia.in_interfaces.application import Application
from pycatia.space_analyses_interfaces.spa_workbench import SPAWorkbench

# 类型名必须用本机 CATIA 的本地化名称：英文 Type=Face 在本会话直接报"搜索失败"。
# 两种写法都试并分别记录，避免把"英文名不认"误判成"不支持按类型检索"。
FACE_SEARCHES = ("Type=面,All", "Type=Face,All")
EDGE_SEARCHES = ("Type=边线,All", "Type=Edge,All")

SURFACE_SCRIPT = """
Public Function ProbeSurfaces(oAnnot)
    Dim n
    Dim arr() As Variant
    Dim i
    Dim m
    Dim out
    Dim t
    out = ""
    On Error Resume Next
    n = oAnnot.GetSurfacesCount
    If Err.Number <> 0 Then
        ProbeSurfaces = "ERR" & Chr(9) & "GetSurfacesCount" & Chr(9) & Err.Description
        Exit Function
    End If
    out = "COUNT" & Chr(9) & CStr(n)
    If n <= 0 Then
        ProbeSurfaces = out
        Exit Function
    End If
    ReDim arr(n - 1)
    oAnnot.GetSurfaces arr
    If Err.Number <> 0 Then
        ProbeSurfaces = out & Chr(10) & "ERR" & Chr(9) & "GetSurfaces" & Chr(9) & Err.Description
        Exit Function
    End If
    m = n - 1
    For i = 0 To m
        t = TypeName(arr(i))
        If t = "String" Then
            out = out & Chr(10) & "label" & Chr(9) & arr(i)
        Else
            out = out & Chr(10) & "object" & Chr(9) & t
        End If
    Next
    ProbeSurfaces = out
End Function
"""

# 实测：`Dim dl: Set dl = oAnnot.DimensionLimit: dl.Limits b, u` 会报"方法 Limits 失败"，
# 必须写成 `Call oAnnot.DimensionLimit.Limits(b, u)`。这条坑不写下来下次还会踩。
LIMITS_SCRIPT = """
Public Function ProbeLimits(oAnnot)
    Dim b
    Dim u
    On Error Resume Next
    ProbeLimits = "NOMINAL" & Chr(9) & CStr(oAnnot.DimensionLimit.NominalValue)
    If Err.Number <> 0 Then
        ProbeLimits = "ERR" & Chr(9) & "NominalValue" & Chr(9) & Err.Description
        Exit Function
    End If
    Call oAnnot.DimensionLimit.Limits(b, u)
    If Err.Number <> 0 Then
        ProbeLimits = ProbeLimits & Chr(10) & "ERR" & Chr(9) & "Limits" & Chr(9) & Err.Description
        Exit Function
    End If
    ProbeLimits = ProbeLimits & Chr(10) & "LIMITS" & Chr(9) & CStr(b) & Chr(9) & CStr(u)
End Function
"""


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat()


def _json_default(value: Any) -> str:
    try:
        return str(value)
    except Exception:  # noqa: BLE001
        return f"<{type(value).__name__}>"


def _err(error: BaseException) -> str:
    if isinstance(error, pythoncom.com_error):
        info = error.excepinfo or ()
        detail = "/".join(str(item) for item in info[1:3] if item)
        return f"COMError hr=0x{error.hresult & 0xFFFFFFFF:08x} {error.strerror} {detail}".strip()
    return f"{type(error).__name__}: {error}"


def _members(obj: Any) -> list[str]:
    try:
        type_info = obj._oleobj_.GetTypeInfo()
        attr = type_info.GetTypeAttr()
        names: list[str] = []
        for index in range(attr.cFuncs):
            func = type_info.GetFuncDesc(index)
            names.extend(type_info.GetNames(func.memid))
        return sorted({name for name in names if name})
    except Exception:  # noqa: BLE001 - late-bound 对象无类型信息
        return []


class Probe:
    def __init__(self, out: Path) -> None:
        self.out = out
        self.rows: list[dict[str, Any]] = []

    def record(self, *, key: str, method: str, target: str, params: Any = None,
               result: Any = None, error: str | None = None, note: str = "") -> dict[str, Any]:
        row = {"key": key, "method": method, "target": target, "params": params,
               "ok": error is None, "result": result, "error": error, "note": note}
        self.rows.append(row)
        return row

    def call(self, *, key: str, method: str, target: str, params: Any, fn, note: str = "") -> Any:
        try:
            value = fn()
        except Exception as error:  # noqa: BLE001
            self.record(key=key, method=method, target=target, params=params, error=_err(error), note=note)
            return None
        self.record(key=key, method=method, target=target, params=params, result=value, note=note)
        return value


def connect() -> Application:
    raw = win32com.client.GetActiveObject("CATIA.Application")
    return Application(raw)


def environment(probe: Probe, application: Application) -> dict[str, Any]:
    facts: dict[str, Any] = {"pid": os.getpid(), "platform": os.name, "at": _now()}
    facts["release"] = probe.call(key="env.release", method="pycatia", target="SystemConfiguration.Release",
                                  params={}, fn=lambda: int(application.system_configuration.release))
    for key, name in (("version", "CATIA_VERSION"), ("level", "CATIA_LEVEL"), ("licenses", "CATLICENSES")):
        facts[key] = probe.call(key=f"env.{key}", method="COM", target=f"SystemService.Environ({name})",
                                params={"name": name}, fn=lambda n=name: str(application.system_service.environ(n)))
    facts["documents"] = probe.call(key="env.documents", method="COM", target="Documents.Count",
                                    params={}, fn=lambda: int(application.documents.count))
    return facts


def open_copy(probe: Probe, application: Application, part_path: Path) -> tuple[Any, bool]:
    documents = application.documents
    before = documents.count
    document = probe.call(key="doc.open", method="pycatia", target="Documents.Open",
                          params={"path": str(part_path)}, fn=lambda: documents.open(part_path))
    was_open = documents.count == before
    probe.record(key="doc.was_open", method="COM", target="Documents.Count", params={"before": before},
                 result={"wasOpen": was_open, "countAfter": documents.count},
                 note="wasOpen=True 表示该文档本来就在会话里，结束时不关闭")
    return document, was_open


def search_by_type(probe: Probe, document: Any, searches=FACE_SEARCHES) -> dict[str, Any]:
    selection = document.selection
    attempts: list[dict[str, Any]] = []
    for query in searches:
        selection.clear()
        returned = probe.call(key=f"selection.search[{query}]", method="pycatia", target="Selection.Search",
                              params={"search": query}, fn=lambda q=query: int(selection.search(q) or 0))
        attempts.append({"query": query, "returned": returned, "selectionCount": int(selection.count or 0)})
    working = next((row for row in attempts if row["selectionCount"]), None)
    return {"attempts": attempts, "workingQuery": working["query"] if working else None,
            "count": working["selectionCount"] if working else 0}


def face_rows(probe: Probe, document: Any, limit: int = 8) -> list[dict[str, Any]]:
    selection = document.selection
    total = int(selection.count or 0)
    rows: list[dict[str, Any]] = []
    for index in range(1, min(total, limit) + 1):
        element = probe.call(key=f"face.{index}.item2", method="pycatia", target="Selection.Item2",
                             params={"index": index}, fn=lambda i=index: selection.item2(i))
        if element is None:
            continue
        row: dict[str, Any] = {"index": index}
        row["type"] = probe.call(key=f"face.{index}.type", method="pycatia", target="SelectedElement.Type",
                                 params={"index": index}, fn=lambda e=element: str(e.type))
        row["valueType"] = probe.call(key=f"face.{index}.valueType", method="pycatia", target="SelectedElement.Value",
                                      params={"index": index}, fn=lambda e=element: type(e.value).__name__)
        row["reference"] = probe.call(key=f"face.{index}.reference", method="pycatia",
                                      target="SelectedElement.Reference", params={"index": index},
                                      fn=lambda e=element: str(e.reference.name))
        rows.append(row)
    return rows


def design_features(reference_name: Any) -> list[str]:
    if not isinstance(reference_name, str):
        return []
    return sorted(set(re.findall(r"Brp:\(([A-Za-z0-9_.]+);", reference_name)))


def measure(probe: Probe, document: Any, index: int) -> dict[str, Any]:
    raw = document.com_object
    spa = raw.GetWorkbench("SPAWorkbench")
    reference = raw.Selection.Item2(index).Reference
    measurable = spa.GetMeasurable(reference)
    out: dict[str, Any] = {}
    for key, attr in (("areaRaw", "Area"), ("perimeter", "Perimeter"), ("radius", "Radius"),
                      ("length", "Length"), ("volume", "Volume"), ("geometryName", "GeometryName")):
        out[key] = probe.call(key=f"measure.{index}.{attr}", method="COM(raw)", target=f"Measurable.{attr}",
                              params={"faceIndex": index}, fn=lambda a=attr: getattr(measurable, a))
    for key, method in (("center", "GetCenter"), ("axis", "GetAxis"), ("plane", "GetPlane"),
                        ("direction", "GetDirection")):
        out[key] = probe.call(key=f"measure.{index}.{method}", method="COM(raw)", target=f"Measurable.{method}",
                              params={"faceIndex": index}, fn=lambda m=method: list(getattr(measurable, m)()))
    out["context"] = probe.call(key=f"measure.{index}.context", method="pycatia",
                                target="SPAWorkbench.GetMeasurableInContext", params={"faceIndex": index},
                                fn=lambda: SPAWorkbench(spa, document).get_measurable_in_context(reference))
    # 面积单位实测：SPA 面积按 m² 返回、长度按 mm 返回，原始值先留档，由上层换算。
    if isinstance(out.get("areaRaw"), (int, float)):
        out["areaMm2"] = out["areaRaw"] * 1_000_000
        out["areaUnitObserved"] = "m2"
    return out


def brep_roundtrip(probe: Probe, document: Any, index: int, reference_name: str) -> dict[str, Any]:
    raw = document.com_object
    part = raw.Part
    bare = reference_name.split(":", 1)[1] if reference_name.startswith("Selection_RSur:") else reference_name
    out: dict[str, Any] = {"referenceNameLength": len(reference_name)}
    for key, value in (("selectionForm", reference_name), ("bareForm", bare)):
        out[key] = probe.call(key=f"brep.{key}.{index}", method="COM(raw)",
                              target="Part.CreateReferenceFromBRepName",
                              params={"BRepName": f"<{key}>", "InContext": "Part"},
                              fn=lambda v=value: str(part.CreateReferenceFromBRepName(v, part).Name))
    from pycatia.mec_mod_interfaces.part import Part as PyPart
    wrapped = PyPart(part)
    out["pycatia"] = probe.call(key=f"brep.pycatia.{index}", method="pycatia",
                                target="Part.CreateReferenceFromBRepName", params={"BRepName": "<bareForm>"},
                                fn=lambda: str(wrapped.create_reference_from_b_rep_name(bare, wrapped).name))
    return out


def probe_surfaces(probe: Probe, part: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    user_surfaces = probe.call(key="surfaces.user", method="pycatia", target="Part.UserSurfaces", params={},
                               fn=lambda: part.user_surfaces)
    if user_surfaces is None:
        return out
    count = probe.call(key="surfaces.user.count", method="pycatia", target="UserSurfaces.Count", params={},
                       fn=lambda: int(user_surfaces.count))
    out["count"] = count
    names: list[Any] = []
    for index in range(1, min(int(count or 0), 5) + 1):
        names.append(probe.call(key=f"surfaces.user.item.{index}", method="pycatia", target="UserSurfaces.Item",
                                params={"index": index},
                                fn=lambda i=index: str(user_surfaces.item(i).name))
                     )
    out["names"] = names
    out["itemAvailable"] = any(isinstance(name, str) for name in names)
    return out


def annotation_rows(probe: Probe, application: Application, part: Any, per_type: int = 2) -> dict[str, Any]:
    out: dict[str, Any] = {"rows": [], "counts": {}}
    sets = probe.call(key="anno.sets", method="pycatia", target="Part.AnnotationSets", params={},
                      fn=lambda: part.annotation_sets)
    if sets is None:
        return out
    count = probe.call(key="anno.sets.count", method="pycatia", target="AnnotationSets.Count", params={},
                       fn=lambda: int(sets.count))
    total = 0
    seen: dict[str, int] = {}
    for set_index in range(1, min(int(count or 0), 2) + 1):
        annotation_set = probe.call(key=f"anno.set.{set_index}", method="pycatia", target="AnnotationSets.Item",
                                    params={"index": set_index}, fn=lambda i=set_index: sets.item(i))
        if annotation_set is None:
            continue
        items = probe.call(key=f"anno.items.{set_index}", method="pycatia", target="AnnotationSet.Annotations",
                           params={"index": set_index}, fn=lambda s=annotation_set: s.annotations)
        if items is None:
            continue
        size = probe.call(key=f"anno.items.count.{set_index}", method="pycatia", target="Annotations.Count",
                          params={"index": set_index}, fn=lambda a=items: int(a.count))
        total += int(size or 0)
        for index in range(1, min(int(size or 0), 80) + 1):
            annotation = items.item(index) if size else None
            if annotation is None:
                continue
            annotation_type = str(annotation.type)
            if seen.get(annotation_type, 0) >= per_type:
                continue
            seen[annotation_type] = seen.get(annotation_type, 0) + 1
            out["rows"].append(annotation_detail(probe, application, annotation, set_index, index, annotation_type))
    out["counts"] = {"sets": count, "annotations": total, "sampledTypes": seen}
    return out


def annotation_detail(probe: Probe, application: Application, annotation: Any,
                      set_index: int, index: int, annotation_type: str) -> dict[str, Any]:
    prefix = f"anno.{set_index}.{index}"
    info: dict[str, Any] = {"set": set_index, "index": index, "type": annotation_type}
    info["name"] = probe.call(key=f"{prefix}.name", method="COM", target="Annotation.Name", params={},
                              fn=lambda: str(annotation.name))
    try:
        raw = application.system_service.evaluate(SURFACE_SCRIPT, CatScriptLanguage.CATVBScriptLanguage,
                                                  "ProbeSurfaces", [annotation.com_object])
        lines = [line.split("\t") for line in str(raw or "").split("\n") if line.strip()]
        info["surfaces"] = {"count": int(lines[0][1]) if lines and lines[0][0] == "COUNT" else None,
                            "records": lines[1:]}
    except Exception as error:  # noqa: BLE001
        info["surfaces"] = {"error": _err(error)}
    probe.record(key=f"{prefix}.vba.getsurfaces", method="VBA/CATScript", target="Annotation.GetSurfaces",
                 params={"annotation": info.get("name")}, result=info.get("surfaces"))
    probe.record(key=f"{prefix}.members", method="COM-typeinfo", target="Annotation", params={},
                 result=_members(annotation))
    info["hasDimensionLimit"] = probe.call(key=f"{prefix}.haslimit", method="COM",
                                           target="Annotation.HasDimensionLimit", params={},
                                           fn=lambda: bool(annotation.has_dimension_limit()))
    for attr in ("iX", "iY", "iView"):
        info[attr] = probe.call(key=f"{prefix}.{attr}", method="COM", target=f"Annotation.{attr}", params={},
                                fn=lambda a=attr: getattr(annotation, a))
    info["surfacesCountDirect"] = probe.call(key=f"{prefix}.getsurfacescount", method="COM",
                                             target="Annotation.GetSurfacesCount", params={},
                                             fn=lambda: int(annotation.get_surfaces_count()))
    info["pycatiaGetSurfaces"] = probe.call(key=f"{prefix}.pycatia.getsurfaces", method="pycatia",
                                            target="Annotation.get_surfaces", params={},
                                            fn=lambda: annotation.get_surfaces())
    try:
        raw = application.system_service.evaluate(LIMITS_SCRIPT, CatScriptLanguage.CATVBScriptLanguage,
                                                  "ProbeLimits", [annotation.com_object])
        info["dimensionLimit"] = [line.split("\t") for line in str(raw or "").split("\n") if line.strip()]
        probe.record(key=f"{prefix}.vba.limits", method="VBA/CATScript", target="Annotation.DimensionLimit",
                     params={"annotation": info.get("name")}, result=info["dimensionLimit"])
    except Exception as error:  # noqa: BLE001
        info["dimensionLimit"] = {"error": _err(error)}
    return info


def step_export(probe: Probe, document: Any, out_dir: Path) -> dict[str, Any]:
    target = out_dir / "export-probe.stp"
    if target.exists():
        target.unlink()
    probe.call(key="step.export", method="COM", target="Document.ExportData",
               params={"path": str(target), "type": "stp"},
               fn=lambda: document.export_data(str(target), "stp"))
    info: dict[str, Any] = {"path": str(target), "exported": target.exists() and target.stat().st_size > 0,
                            "bytes": target.stat().st_size if target.exists() else 0}
    if not info["exported"]:
        return info
    text = target.read_text(encoding="utf-8", errors="ignore")
    header = text[:3000]
    schema = re.search(r"FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'", header)
    info["schema"] = schema.group(1) if schema else None
    label = re.search(r"'CATIA V5 STEP ([^']*)'", header)
    info["protocolLabel"] = label.group(1) if label else None
    info["pmiEntityCounts"] = {token: text.count(token) for token in (
        "ANNOTATION", "DRAUGHTING", "GEOMETRIC_TOLERANCE", "DIMENSIONAL_SIZE", "DIMENSIONAL_LOCATION",
        "SURFACE_TEXTURE", "GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE")}
    info["geometryEntityCounts"] = {token: text.count(token) for token in (
        "MANIFOLD_SOLID_BREP", "SHAPE_REPRESENTATION", "ADVANCED_FACE")}
    info["ap242Keyword"] = "AP242" in text
    return info


def stability(probe: Probe, application: Application, part_path: Path) -> dict[str, Any]:
    """同一次会话两次搜索、关闭再打开后，面顺序是否一致——决定面键能否跨作业复用。"""
    documents = application.documents
    before = documents.count

    def names(document: Any, limit: int = 10) -> list[str]:
        selection = document.selection
        selection.clear()
        selection.search(FACE_SEARCHES[0])
        return [str(selection.item2(i).reference.name)
                for i in range(1, min(int(selection.count or 0), limit) + 1)]

    document = documents.open(part_path)
    document.activate()
    first = names(document)
    second = names(document)
    document.close()
    document = documents.open(part_path)
    document.activate()
    third = names(document)
    document.close()
    result = {"sameSearchTwice": first == second, "afterReopen": first == third,
              "samples": len(first), "documentsBefore": before, "documentsAfter": documents.count}
    probe.record(key="face.order.stability", method="COM", target="Selection.Search/Item2", params={},
                 result=result)
    return result


def select(document: Any, query: str | None) -> int:
    """按给定检索式重新选中，返回选中数量。检索失败时选择集会被清空，必须重选。"""
    selection = document.selection
    selection.clear()
    if not query:
        return 0
    try:
        selection.search(query)
    except Exception:  # noqa: BLE001
        return 0
    return int(selection.count or 0)


def dimension_limit_scan(probe: Probe, application: Application, part: Any) -> dict[str, Any]:
    """逐个尺寸标注读 NominalValue / Limits，统计真实可读覆盖（不是抽样）。"""
    rows: list[dict[str, Any]] = []
    sets = part.annotation_sets
    for set_index in range(1, int(sets.count or 0) + 1):
        items = sets.item(set_index).annotations
        for index in range(1, int(items.count or 0) + 1):
            annotation = items.item(index)
            annotation_type = str(annotation.type)
            if not annotation_type.startswith("FTA_") or "Dimension" not in annotation_type:
                continue
            row: dict[str, Any] = {"set": set_index, "index": index, "type": annotation_type,
                                   "name": str(annotation.name), "hasDimensionLimit": None,
                                   "nominal": None, "lower": None, "upper": None, "limitsError": None}
            try:
                row["hasDimensionLimit"] = bool(annotation.has_dimension_limit())
            except Exception as error:  # noqa: BLE001
                row["hasDimensionLimit"] = _err(error)
            try:
                raw = application.system_service.evaluate(LIMITS_SCRIPT, CatScriptLanguage.CATVBScriptLanguage,
                                                          "ProbeLimits", [annotation.com_object])
                for line in str(raw or "").split("\n"):
                    fields = line.split("\t")
                    if fields[0] == "NOMINAL" and len(fields) > 1:
                        row["nominal"] = float(fields[1])
                    elif fields[0] == "LIMITS" and len(fields) > 2:
                        row["lower"], row["upper"] = float(fields[1]), float(fields[2])
                    elif fields[0] == "ERR":
                        row["limitsError"] = f"{fields[1]}: {fields[2] if len(fields) > 2 else ''}"
            except Exception as error:  # noqa: BLE001
                row["limitsError"] = _err(error)
            rows.append(row)
    readable = [row for row in rows if row["lower"] is not None and row["upper"] is not None]
    summary = {"dimensionCount": len(rows), "limitsReadable": len(readable),
               "nominalReadable": sum(1 for row in rows if row["nominal"] is not None),
               "limitsErrors": sorted({row["limitsError"] for row in rows if row["limitsError"]}),
               "sample": readable[:3]}
    probe.record(key="annotation.dimensionLimits", method="VBA/CATScript",
                 target="Annotation.DimensionLimit.Limits", params={"scope": "all FTA dimensions"},
                 result=summary)
    return {"summary": summary, "rows": rows}

def dimension_classification(probe: Probe, part: Any) -> dict[str, Any]:
    """尺寸分类/单位/公差带是否有可读接口——决定 S3 能不能靠原生判定直径/半径/角度。"""
    out: dict[str, Any] = {}
    items = part.annotation_sets.item(1).annotations
    annotation = next((items.item(i) for i in range(1, int(items.count or 0) + 1)
                       if "Dimension" in str(items.item(i).type)), None)
    if annotation is None:
        probe.record(key="dim.classification", method="COM", target="Annotation", params={},
                     error="未找到尺寸类标注")
        return out
    out["name"] = str(annotation.name)
    out["hasControlledRadius"] = probe.call(key="dim.hasControlledRadius", method="COM",
                                            target="Annotation.HasAControledRadius", params={},
                                            fn=lambda: bool(annotation.HasAControledRadius()))
    out["controlledRadius"] = probe.call(key="dim.controlledRadius", method="COM",
                                        target="Annotation.ControledRadius", params={},
                                        fn=lambda: str(annotation.ControledRadius()))
    out["toleranceZone"] = probe.call(key="dim.toleranceZone", method="COM", target="Annotation.ToleranceZone",
                                      params={}, fn=lambda: str(annotation.ToleranceZone()))
    dimension3d = probe.call(key="dim.dimension3d", method="COM", target="Annotation.Dimension3D", params={},
                            fn=lambda: annotation.Dimension3D())
    if dimension3d is not None:
        probe.record(key="dim.dimension3d.members", method="COM-typeinfo", target="Dimension3D", params={},
                     result=_members(dimension3d))
        out["dimension3dName"] = probe.call(key="dim.dimension3d.name", method="COM", target="Dimension3D.Name",
                                            params={}, fn=lambda: str(dimension3d.Name))
    for prop in ("Type", "Unit", "DimensionType", "NominalValue"):
        probe.call(key=f"dim.dimension3d.{prop}", method="COM", target=f"Dimension3D.{prop}", params={},
                   fn=lambda p=prop: str(getattr(dimension3d, p)))
    return out

SEMANTIC_READERS = (
    ("roughness", "annotation.roughness()",
     lambda a: {"fields": [_safe_str(lambda f=f: a.roughness().field(f)) for f in (1, 2, 3)],
                "applicability": _safe_int(lambda: a.roughness().applicability),
                "obtention": _safe_int(lambda: a.roughness().obtention)}),
    ("tolerance_zone", "annotation.tolerance_zone()",
     lambda a: {"form": _safe_str(lambda: a.tolerance_zone().form),
                "value": _safe_float(lambda: a.tolerance_zone().value)}),
    ("material_condition", "annotation.material_condition()",
     lambda a: {"modifier": _safe_str(lambda: a.material_condition().modifier)}),
    ("datum_simple", "annotation.datum_simple()",
     lambda a: {"label": _safe_str(lambda: a.datum_simple().label)}),
    ("reference_frame", "annotation.reference_frame().all_datums_simple",
     lambda a: {"datums": _reference_frame_labels(a)}),
    ("dimension_limit", "annotation.dimension_limit()",
     lambda a: {"nominalValue": _safe_float(lambda: a.dimension_limit().nominal_value),
                "limitType": _safe_str(lambda: a.dimension_limit().dimension_limit_type),
                "modifier": _safe_str(lambda: a.dimension_limit().modifier)}),
)


def _safe_str(getter, default: str | None = None):
    try:
        value = str(getter())
    except Exception:  # noqa: BLE001
        return default
    return value if value and not value.startswith("CATIA") else default


def _safe_int(getter, default: int | None = None):
    try:
        return int(getter())
    except Exception:  # noqa: BLE001
        return default


def _safe_float(getter, default: float | None = None):
    try:
        return float(getter())
    except Exception:  # noqa: BLE001
        return default


def _reference_frame_labels(annotation: Any) -> list[str]:
    """基准框里的基准字母：必须取裸 COM 的 Label，pycatia 包装只给泛名。"""
    try:
        datums = annotation.reference_frame().all_datums_simple
    except Exception:  # noqa: BLE001
        return []
    labels: list[str] = []
    try:
        count = int(datums.count or 0)
    except Exception:  # noqa: BLE001
        return labels
    for index in range(1, count + 1):
        try:
            item = datums.item(index)
        except Exception:  # noqa: BLE001
            continue
        label = _safe_str(lambda it=item: str(it.com_object.Label))
        if not label:
            label = _safe_str(lambda it=item: str(it.name))
        if label:
            labels.append(label)
    return labels


def _has_value(value: Any) -> bool:
    """递归判空：`{"fields": [None, None, None]}` 必须算"没读到"，否则矩阵会虚高。"""
    if value is None or value == "":
        return False
    if isinstance(value, dict):
        return any(_has_value(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_has_value(item) for item in value)
    return True


def semantic_interfaces(probe: Probe, part: Any) -> dict[str, Any]:
    """逐个标注直连 pycatia 语义接口，给出"哪类标注能读到哪些字段"的实测矩阵。

    生产提取器走的就是这条路径，这里把同一条路径单独探测并留证，
    避免只靠 VBA 单路结论误判"R20 读不到语义"。
    """
    items = part.annotation_sets.item(1).annotations
    total = int(items.count or 0)
    stats = {name: {"attempted": 0, "ok": 0, "empty": 0, "errors": set()} for name, _, _ in SEMANTIC_READERS}
    samples: list[dict[str, Any]] = []
    for index in range(1, total + 1):
        annotation = items.item(index)
        if annotation is None:
            continue
        annotation_type = str(annotation.type)
        row: dict[str, Any] = {"index": index, "type": annotation_type,
                               "name": _safe_str(lambda a=annotation: a.name)}
        for name, target, reader in SEMANTIC_READERS:
            bucket = stats[name]
            bucket["attempted"] += 1
            try:
                value = reader(annotation)
            except Exception as error:  # noqa: BLE001
                bucket["errors"].add(_err(error)[:60])
                row[name] = {"error": _err(error)[:60]}
                continue
            if not _has_value(value):
                bucket["empty"] += 1
                row[name] = None
                continue
            bucket["ok"] += 1
            row[name] = value
            probe.record(key=f"semantic.{annotation_type}.{name}", method="pycatia", target=target,
                         params={"annotationIndex": index}, result=value)
        samples.append(row)
    summary = {name: {"attempted": value["attempted"], "ok": value["ok"], "empty": value["empty"],
                      "errors": sorted(value["errors"])} for name, value in stats.items()}
    probe.record(key="annotation.semanticInterfaces", method="pycatia",
                 target="Annotation.{roughness,tolerance_zone,material_condition,datum_simple,reference_frame,dimension_limit}",
                 params={"annotations": total}, result=summary)
    return {"summary": summary, "total": total, "rows": samples}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--part", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    part_path = Path(args.part).resolve()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    probe = Probe(out_dir)
    payload: dict[str, Any] = {"schemaVersion": "langworld.catia-s2-probe/v1", "generatedAt": _now(),
                               "partPath": str(part_path), "partBytes": part_path.stat().st_size,
                               "partSha256": hashlib.sha256(part_path.read_bytes()).hexdigest()}
    pythoncom.CoInitialize()
    document = None
    was_open = False
    try:
        application = connect()
        payload["environment"] = environment(probe, application)
        document, was_open = open_copy(probe, application, part_path)
        document.activate()
        payload["document"] = {"name": str(document.name), "activeDocument": str(application.active_document.name)}
        payload["part"] = {"name": str(document.part.name),
                           "members": [name for name in _members(document.part)][:120]}
        payload["faceSearch"] = search_by_type(probe, document)
        payload["edgeSearch"] = search_by_type(probe, document, EDGE_SEARCHES)
        # 上面刚选过边线，这里必须重新选面，否则面枚举拿到的是边线（实测踩过）。
        payload["faceSearchAfterEdge"] = search_by_type(probe, document)
        # 检索失败会清空选择集，枚举前必须按可用检索式重新选中。
        payload["selectedFaces"] = select(document, payload["faceSearchAfterEdge"]["workingQuery"])
        payload["faces"] = face_rows(probe, document)
        for row in payload["faces"]:
            row["designFeatures"] = design_features(row.get("reference"))
        payload["measure"] = {}
        for target_type in ("PlanarFace", "CylindricalFace"):
            row = next((item for item in payload["faces"] if item.get("type") == target_type), None)
            if row and row.get("reference"):
                payload["measure"][target_type] = measure(probe, document, row["index"])
        if payload["faces"] and payload["faces"][0].get("reference"):
            payload["brep"] = brep_roundtrip(probe, document, 1, payload["faces"][0]["reference"])
        payload["surfaces"] = probe_surfaces(probe, document.part)
        payload["annotations"] = annotation_rows(probe, application, document.part)
        payload["dimensionLimits"] = dimension_limit_scan(probe, application, document.part)
        payload["dimensionClassification"] = dimension_classification(probe, document.part)
        payload["semanticInterfaces"] = semantic_interfaces(probe, document.part)
        payload["step"] = step_export(probe, document, out_dir)
        if not was_open:
            document.close()
            document = None
            payload["closed"] = True
        payload["stability"] = stability(probe, application, part_path)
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
    (out_dir / "s2-probe.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, default=_json_default), encoding="utf-8")
    ok = sum(1 for row in probe.rows if row["ok"])
    print(json.dumps({"ok": ok, "failed": len(probe.rows) - ok, "out": str(out_dir / "s2-probe.json"),
                      "fatal": payload.get("fatal")}, ensure_ascii=False))
    return 0 if payload.get("fatal") is None else 1


if __name__ == "__main__":
    raise SystemExit(main())
