"""原生 PMI 提取。

流程：Part.annotation_sets → Annotations → Annotation
     → 逐个尝试 FTA 接口（粗糙度 / 尺寸 / 形位公差 / 基准 / 文本 / 旗注）
     → 通过 VBA 桥取关联几何引用

所有读取都带保护：单个标注、单个接口失败只记账，不中断整次解析。
只有实测成功过的接口才标记为可用。
"""

from __future__ import annotations

from typing import Any, Callable

from ..core.capability import Observed
from ..core.vba import dimension_limits, surface_labels

MAX_ANNOTATIONS = 800


def _safe(getter: Callable[[], Any], default: Any = None) -> Any:
    try:
        return getter()
    except Exception:  # noqa: BLE001
        return default


def _read_roughness(obj: Any) -> dict[str, Any]:
    fields = _safe(lambda: [str(obj.field(i)) for i in range(1, 4)], [])
    return {
        "fields": [value for value in fields if value],
        "applicability": _safe(lambda: int(obj.applicability)),
        "obtention": _safe(lambda: int(obj.obtention)),
    }


def _read_dimension_3d(obj: Any) -> dict[str, Any]:
    return {
        "hasDimensionLimit": _safe(lambda: bool(obj.has_dimension_limit())),
        "isDimensionPattern": _safe(lambda: bool(obj.is_a_dimension_pattern())),
        "isContinuousFeatureApplied": _safe(lambda: bool(obj.is_a_continuous_feature_applied())),
    }


def _read_dimension_limit(obj: Any) -> dict[str, Any]:
    return {
        "nominalValue": _safe(lambda: float(obj.nominal_value)),
        "symmetric": _safe(lambda: bool(obj.symetric_value)),
        "limitType": _safe(lambda: str(obj.dimension_limit_type)),
        "modifier": _safe(lambda: str(obj.modifier)),
    }


def _read_tolerance_zone(obj: Any) -> dict[str, Any]:
    """形位公差的公差带。

    注意：不要去找 `annotation.semantic_gdt()`——pycatia 里没有这个方法（上一版
    探测因此 40/40 全失败）。真实入口是 `annotation.tolerance_zone()`，
    它能给 form（公差类型）与 value（公差值）。
    """
    return {
        "form": _safe(lambda: str(obj.form)),
        "value": _safe(lambda: float(obj.value)),
    }


def _read_material_condition(obj: Any) -> dict[str, Any]:
    return {"modifier": _safe(lambda: str(obj.modifier))}


def _read_reference_frame(obj: Any) -> dict[str, Any]:
    """基准框。

    坑：`all_datums_simple` 里的元素是裸 `CATIADatumSimple` COM 对象，但 pycatia
    按 `Annotation` 包装，`type` / `datum_simple()` 全都失败，`.name` 只给
    `CATIADatumSimple0` 这种泛名。真实基准字母要从裸 COM 的 `Label` 取。
    """
    datums = _safe(lambda: obj.all_datums_simple)
    labels: list[str] = []
    if datums is not None:
        count = _safe(lambda: datums.count, 0) or 0
        for index in range(1, count + 1):
            item = _safe(lambda i=index: datums.item(i))
            if item is None:
                continue
            label = _safe(lambda it=item: str(it.com_object.Label))
            if not label or label.startswith("CATIA"):
                label = _safe(lambda it=item: str(it.name))
            if label and not label.startswith("CATIA"):
                labels.append(label)
    return {"datums": labels}


def _read_datum_simple(obj: Any) -> dict[str, Any]:
    return {"label": _safe(lambda: str(obj.label))}


def _read_datum_target(obj: Any) -> dict[str, Any]:
    return {"label": _safe(lambda: str(obj.label))}


def _read_text(obj: Any) -> dict[str, Any]:
    return {"text": _safe(lambda: str(obj.text))}


def _read_flag_note(obj: Any) -> dict[str, Any]:
    return {
        "flagNoteText": _safe(lambda: str(obj.flag_note_text)),
        "text": _safe(lambda: str(obj.text)),
    }


INTERFACES: list[tuple[str, Callable[[Any], Any], Callable[[Any], dict[str, Any]]]] = [
    ("roughness", lambda annotation: annotation.roughness(), _read_roughness),
    ("dimension_3d", lambda annotation: annotation.dimension_3d(), _read_dimension_3d),
    ("dimension_limit", lambda annotation: annotation.dimension_limit(), _read_dimension_limit),
    ("tolerance_zone", lambda annotation: annotation.tolerance_zone(), _read_tolerance_zone),
    ("material_condition", lambda annotation: annotation.material_condition(), _read_material_condition),
    ("reference_frame", lambda annotation: annotation.reference_frame(), _read_reference_frame),
    ("datum_simple", lambda annotation: annotation.datum_simple(), _read_datum_simple),
    ("datum_target", lambda annotation: annotation.datum_target(), _read_datum_target),
    ("text", lambda annotation: annotation.text(), _read_text),
    ("flag_note", lambda annotation: annotation.flag_note(), _read_flag_note),
]


def _compact(mapping: dict[str, Any]) -> dict[str, Any]:
    """去掉 None / 空值，避免报告里塞满噪声。"""
    result: dict[str, Any] = {}
    for key, value in mapping.items():
        if value is None or value == "" or value == []:
            continue
        if isinstance(value, dict) and not any(item is not None for item in value.values()):
            continue
        result[key] = value
    return result


def extract_pmi(
    application: Any,
    part: Any,
    *,
    max_annotations: int = MAX_ANNOTATIONS,
) -> dict[str, Any]:
    issues: list[dict[str, str]] = []
    attempts: dict[str, Observed] = {name: Observed(0, 0) for name, _, _ in INTERFACES}
    attempts["dimension_limits"] = Observed(0, 0)
    sets_out: list[dict[str, Any]] = []
    rows: list[dict[str, Any]] = []

    annotation_sets = _safe(lambda: part.annotation_sets)
    if annotation_sets is None:
        issues.append({"code": "ANNOTATION_SETS_UNAVAILABLE", "message": "无法访问 Part.annotation_sets"})
        return _result(sets_out, rows, attempts, issues)

    set_count = _safe(lambda: annotation_sets.count, 0) or 0
    for set_index in range(1, set_count + 1):
        annotation_set = _safe(lambda i=set_index: annotation_sets.item(i))
        if annotation_set is None:
            issues.append({"code": "ANNOTATION_SET_UNREADABLE", "message": f"第 {set_index} 个 AnnotationSet 读取失败"})
            continue

        set_row = {
            "index": set_index,
            "name": _safe(lambda s=annotation_set: s.name),
            "kindOfSet": _safe(lambda s=annotation_set: s.kind_of_set),
            "standard": _safe(lambda s=annotation_set: s.standard),
            "annotationCount": 0,
        }

        annotations = _safe(lambda s=annotation_set: s.annotations)
        if annotations is None:
            issues.append({"code": "ANNOTATIONS_UNAVAILABLE", "message": f"{set_row['name']} 下无法枚举标注"})
            sets_out.append(set_row)
            continue

        count = _safe(lambda a=annotations: a.count, 0) or 0
        set_row["annotationCount"] = count
        for index in range(1, min(count, max_annotations) + 1):
            annotation = _safe(lambda i=index, a=annotations: a.item(i))
            if annotation is None:
                continue
            rows.append(_annotation_row(application, annotation, set_row, index, attempts, issues))
        sets_out.append(set_row)

    return _result(sets_out, rows, attempts, issues)


def _annotation_row(
    application: Any,
    annotation: Any,
    set_row: dict[str, Any],
    index: int,
    attempts: dict[str, Observed],
    issues: list[dict[str, str]],
) -> dict[str, Any]:
    annotation_type = _safe(lambda: str(annotation.type))
    super_type = _safe(lambda: str(annotation.super_type))
    name = _safe(lambda: annotation.name)
    set_name = set_row.get("name") or "SET"
    # 业务身份用"标注集/标注名"，不用枚举序号：序号会随标注增删整体平移，
    # 一旦拿它当键，重新解析后人工审核结果会错挂到别的标注上。
    # 名称为空时退回序号，并标记为不稳定身份，交给上层决定是否允许继承审核。
    stable = bool(name)
    row: dict[str, Any] = {
        "id": f"{set_name}/{name}" if stable else f"{set_name}/#{index}",
        "nativeKey": f"{set_name}/{name}" if stable else None,
        "identityStability": "STABLE" if stable else "ORDINAL",
        "annotationSet": set_name,
        "index": index,
        "type": annotation_type,
        "superType": super_type,
        "tpsStatus": _safe(lambda: str(annotation.tps_status)),
        "name": name,
        "representation": "nonSemantic" if str(annotation_type).startswith("FTA_NonSemantic") else "semantic",
        "fields": {},
    }

    for key, cast, read in INTERFACES:
        current = attempts[key]
        try:
            wrapper = cast(annotation)
        except Exception as error:  # noqa: BLE001 - 类型不匹配属预期
            attempts[key] = Observed(current.succeeded, current.failed + 1,
                                     current.first_error or f"{type(error).__name__}: {error}")
            continue
        attempts[key] = Observed(current.succeeded + 1, current.failed, current.first_error)
        values = _safe(lambda w=wrapper, r=read: r(w), {}) or {}
        compacted = _compact(values)
        if compacted:
            row["fields"][key] = compacted

    refs, ref_issue = surface_labels(application, annotation)
    if ref_issue:
        row["geometryRefs"] = None
        row["geometryRefsIssue"] = ref_issue
        issues.append({"code": "GEOMETRY_REFS_FAILED", "message": f"{row['id']}: {ref_issue}"})
    else:
        row["geometryRefs"] = refs or []

    # 上下偏差只有 out 参数接口，单独走 VBA 桥；只对带尺寸的标注尝试。
    if row["fields"].get("dimension_limit"):
        limits, limit_issue = dimension_limits(application, annotation)
        current = attempts["dimension_limits"]
        if limits:
            row["fields"]["dimension_limit"].update(limits)
            row["fields"]["dimension_limit"]["limitsSpecified"] = True
            attempts["dimension_limits"] = Observed(current.succeeded + 1, current.failed, current.first_error)
        elif limit_issue and limit_issue.startswith("VBA:Limits"):
            # 未标注上下偏差的尺寸，CATIA 直接抛「方法 Limits 失败」。这是常态，
            # 不是缺陷：这类尺寸在图纸上走 GB/T 1804 之类的一般公差。
            row["fields"]["dimension_limit"]["limitsSpecified"] = False
            attempts["dimension_limits"] = Observed(
                current.succeeded, current.failed + 1, current.first_error or limit_issue
            )
        else:
            attempts["dimension_limits"] = Observed(
                current.succeeded, current.failed + 1, current.first_error or limit_issue
            )
            issues.append({"code": "DIMENSION_LIMITS_FAILED", "message": f"{row['id']}: {limit_issue}"})

    return row


def _result(
    sets_out: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    attempts: dict[str, Observed],
    issues: list[dict[str, str]],
) -> dict[str, Any]:
    with_refs = [row for row in rows if row.get("geometryRefs")]
    refs_total = sum(len(row["geometryRefs"]) for row in with_refs)
    types: dict[str, int] = {}
    for row in rows:
        key = row.get("type") or "UNKNOWN"
        types[key] = types.get(key, 0) + 1
    return {
        "counts": {
            "annotationSets": len(sets_out),
            "annotations": len(rows),
            "semantic": sum(1 for row in rows if row["representation"] == "semantic"),
            "nonSemantic": sum(1 for row in rows if row["representation"] == "nonSemantic"),
            "annotationsWithGeometryRefs": len(with_refs),
            "geometryRefs": refs_total,
        },
        "byType": types,
        "annotationSets": sets_out,
        "annotations": rows,
        # 接口尝试统计必须落成纯数据：它决定"接口不可用"还是"调用方式错误"，
        # 之前因为 `Observed` 不是 JSON 可序列化对象，整段落盘时被丢弃，
        # 导致下游只能猜（S2 的"R20 读不到位置/轴线"就是猜错的结果）。
        "interfaces": {
            name: {"succeeded": item.succeeded, "failed": item.failed,
                   "firstError": item.first_error}
            for name, item in attempts.items()
        },
        "issues": issues,
    }
