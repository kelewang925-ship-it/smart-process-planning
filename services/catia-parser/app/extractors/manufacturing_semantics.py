"""原生 PMI 制造语义层（阶段四）。

`extractors/pmi.py` 负责"CATIA 里有什么"（原始字段），本模块负责"这些字段在
制造上意味着什么"（统一语义实体）。两者刻意分开：

- 原始层允许出现 CATIA 私有枚举、中文 zone form、接口失败噪声；
- 语义层只输出下游工艺推理能直接消费的稳定结构：
  type / subType / value / unit / tolerance / datums / geometryRefs / source / validation。

原则：不靠 OCR、不靠 AI 猜。凡是 COM 没给出的语义（例如非语义尺寸的公差等级、
粗糙度上下限、形位公差的基准）都明确记为 UNRESOLVED 或 null，避免"看起来有值
但其实是编的"。可判定的部分（直径/轴向长度/圆角半径约束）交给面级配对证据。
"""

from __future__ import annotations

from typing import Any

SCHEMA_VERSION = "langworld.pmi-semantics/v1"
UNIT_MM = "mm"
UNIT_MICRON = "um"

# CATIA FTA 标注类型 → (统一 type, 统一 subType)
# subType 保留标准工程术语（GB/T 1182 与 ISO 1101 通用），不直接暴露中文枚举。
TYPE_MAP: dict[str, tuple[str, str]] = {
    "FTA_NonSemanticDimension": ("DIMENSION", "LINEAR_DIMENSION"),
    "FTA_Roughness": ("SURFACE_ROUGHNESS", "RA"),
    "FTA_Concentricity": ("GEOMETRIC_TOLERANCE", "CONCENTRICITY"),
    "CircularRunOut": ("GEOMETRIC_TOLERANCE", "CIRCULAR_RUNOUT"),
    "FTA_CircularRunOut": ("GEOMETRIC_TOLERANCE", "CIRCULAR_RUNOUT"),
    "FTA_Circularity": ("GEOMETRIC_TOLERANCE", "CIRCULARITY"),
    "FTA_Straightness": ("GEOMETRIC_TOLERANCE", "STRAIGHTNESS"),
    "FTA_Flatness": ("GEOMETRIC_TOLERANCE", "FLATNESS"),
    "FTA_Cylindricity": ("GEOMETRIC_TOLERANCE", "CYLINDRICITY"),
    "FTA_Parallelism": ("GEOMETRIC_TOLERANCE", "PARALLELISM"),
    "FTA_Perpendicularity": ("GEOMETRIC_TOLERANCE", "PERPENDICULARITY"),
    "FTA_Angularity": ("GEOMETRIC_TOLERANCE", "ANGULARITY"),
    "FTA_Position": ("GEOMETRIC_TOLERANCE", "POSITION"),
    "FTA_Symmetry": ("GEOMETRIC_TOLERANCE", "SYMMETRY"),
    "FTA_TotalRunOut": ("GEOMETRIC_TOLERANCE", "TOTAL_RUNOUT"),
    "FTA_ProfileOfLine": ("GEOMETRIC_TOLERANCE", "PROFILE_OF_LINE"),
    "FTA_ProfileOfSurface": ("GEOMETRIC_TOLERANCE", "PROFILE_OF_SURFACE"),
    "FTA_ReferenceFrame": ("DATUM_SYSTEM", "DATUM_REFERENCE_FRAME"),
    "FTA_DatumSimple": ("DATUM", "DATUM_FEATURE"),
    "FTA_DatumTarget": ("DATUM", "DATUM_TARGET"),
    "FTA_Text": ("TEXT_NOTE", "FREE_TEXT"),
    "FTA_FlagNote": ("TEXT_NOTE", "FLAG_NOTE"),
}

# CATIA 中文公差带 form → 标准 zone 描述。保留原文，便于追溯。
ZONE_FORM_MAP: dict[str, str] = {
    "圆柱定义包络体": "CYLINDRICAL_ZONE",
    "圆环面定义曲面": "TOROIDAL_SURFACE_ZONE",
    "直平面带定义曲面": "TWO_PARALLEL_PLANES_ZONE",
    "两平行直线定义平面": "TWO_PARALLEL_LINES_ZONE",
    "圆定义区域": "CIRCULAR_ZONE",
    "球定义区域": "SPHERICAL_ZONE",
}

# CATIA 材料条件修饰符（中文/英文） → 标准符号。
MATERIAL_CONDITION_MAP: dict[str, str] = {
    "无修改器": "RFS",
    "无修饰符": "RFS",
    "最大实体要求": "MMC",
    "最小实体要求": "LMC",
    "最大实体要求(回收)": "MMC_RFS",
    "最小实体要求(回收)": "LMC_RFS",
    "不受限制": "RFS",
    "无": "RFS",
}

# CATIA Roughness 三个文本槽的语义：槽 1 通常是主要粗糙度参数值。
# R20 未提供参数名枚举，所以这里只标参数值为"unspecified"之外的最小假设。
ROUGHNESS_PRIMARY_SLOT = 0


def _number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _round(value: float | None, digits: int = 6) -> float | None:
    return round(value, digits) if value is not None else None


def _classification(annotation_type: str) -> tuple[str, str]:
    """未知 CATIA 类型不猜测，落 UNSPECIFIED，交给后续人工/智能体处理。"""
    return TYPE_MAP.get(annotation_type, ("UNSPECIFIED", "UNSPECIFIED"))


def _native_geometry_refs(annotation: dict[str, Any]) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    for ref in annotation.get("geometryRefs") or []:
        if not isinstance(ref, dict):
            continue
        refs.append({
            "raw": ref.get("raw"),
            "feature": ref.get("feature"),
            "element": ref.get("element"),
            "body": ref.get("body"),
            "part": ref.get("part"),
        })
    return refs


def _dimension(row: dict[str, Any], fields: dict[str, Any]) -> dict[str, Any]:
    limit = fields.get("dimension_limit") or {}
    nominal = _number(limit.get("nominalValue"))
    lower = _number(limit.get("lower"))
    upper = _number(limit.get("upper"))
    specified = bool(limit.get("limitsSpecified"))

    tolerance: dict[str, Any] = {
        "nominal": _round(nominal),
        "lowerDeviation": _round(lower) if specified else None,
        "upperDeviation": _round(upper) if specified else None,
        "limitsSpecified": specified,
        "limitType": limit.get("limitType") or None,
        "modifier": limit.get("modifier") or None,
        "symmetric": limit.get("symmetric"),
        "status": "SPECIFIED" if specified else "NOT_SPECIFIED",
    }
    if specified and lower is not None and upper is not None:
        tolerance["toleranceWidth"] = _round(upper - lower)
        tolerance["minLimit"] = _round((nominal or 0.0) + lower)
        tolerance["maxLimit"] = _round((nominal or 0.0) + upper)
    else:
        # 未给上下偏差的非语义尺寸可能走 GB/T 1804 一般公差，也可能只是标注缺失。
        # 不推断等级（h6/js7 等），避免把缺失伪装成已解析。
        tolerance["toleranceGrade"] = None
        tolerance["generalToleranceNote"] = "CATIA 未给出上下偏差；可能适用一般公差，待工艺确认"

    return {
        "value": _round(nominal),
        "unit": UNIT_MM,
        "tolerance": tolerance,
    }


def _geometric_tolerance(fields: dict[str, Any]) -> dict[str, Any]:
    zone = fields.get("tolerance_zone") or {}
    raw_form = str(zone.get("form") or "")
    value = _number(zone.get("value"))
    material = fields.get("material_condition") or {}
    raw_modifier = str(material.get("modifier") or "")

    return {
        "value": _round(value),
        "unit": UNIT_MM,
        "tolerance": {
            "zoneFormNative": raw_form or None,
            "zoneForm": ZONE_FORM_MAP.get(raw_form) or (raw_form or None),
            "materialConditionNative": raw_modifier or None,
            "materialCondition": MATERIAL_CONDITION_MAP.get(raw_modifier)
            or (raw_modifier or None),
            "status": "SPECIFIED" if (value is not None and raw_form) else "NOT_SPECIFIED",
        },
    }


def _roughness(fields: dict[str, Any]) -> dict[str, Any]:
    rough = fields.get("roughness") or {}
    values = rough.get("fields") or []
    primary = values[ROUGHNESS_PRIMARY_SLOT] if values else None
    value = _number(primary)
    return {
        "value": _round(value),
        "unit": UNIT_MICRON,
        "tolerance": {
            "parameter": "UNSPECIFIED",
            "parameterNative": primary or None,
            "applicabilityNative": rough.get("applicability"),
            "obtentionNative": rough.get("obtention"),
            "additionalFields": [str(item) for item in values[1:] if item],
            "status": "SPECIFIED" if value is not None else "NOT_SPECIFIED",
            "note": "R20 只暴露文本槽位，未开放参数名/采样长度枚举；按主槽位记录，参数名待确认",
        },
    }


def _datum_system(fields: dict[str, Any]) -> dict[str, Any]:
    reference = fields.get("reference_frame") or {}
    datums = [str(item) for item in (reference.get("datums") or []) if item]
    return {
        "value": None,
        "unit": None,
        "datums": datums,
        "tolerance": {"status": "SPECIFIED" if datums else "NOT_SPECIFIED"},
    }


def _datum(row: dict[str, Any], fields: dict[str, Any]) -> dict[str, Any]:
    simple = fields.get("datum_simple") or {}
    label = simple.get("label")
    if not label:
        label = row.get("name")
    return {
        "value": None,
        "unit": None,
        "datumLabel": label or None,
        "tolerance": {"status": "SPECIFIED" if label else "NOT_SPECIFIED"},
    }


def _text(row: dict[str, Any], fields: dict[str, Any]) -> dict[str, Any]:
    text = fields.get("text") or {}
    flag = fields.get("flag_note") or {}
    content = text.get("text") or flag.get("flagNoteText") or flag.get("text")
    return {
        "value": None,
        "unit": None,
        "text": str(content) if content else None,
        "tolerance": {"status": "NOT_APPLICABLE"},
    }


def _entity(row: dict[str, Any], index: int) -> dict[str, Any]:
    annotation_type = str(row.get("type") or "")
    semantic_type, sub_type = _classification(annotation_type)
    fields = row.get("fields") or {}
    representation = row.get("representation") or "semantic"

    if semantic_type == "DIMENSION":
        payload = _dimension(row, fields)
    elif semantic_type == "GEOMETRIC_TOLERANCE":
        payload = _geometric_tolerance(fields)
    elif semantic_type == "SURFACE_ROUGHNESS":
        payload = _roughness(fields)
    elif semantic_type == "DATUM_SYSTEM":
        payload = _datum_system(fields)
    elif semantic_type == "DATUM":
        payload = _datum(row, fields)
    elif semantic_type == "TEXT_NOTE":
        payload = _text(row, fields)
    else:
        payload = {"value": None, "unit": None,
                   "tolerance": {"status": "NOT_SPECIFIED", "note": "CATIA 类型未映射到语义"}}

    method = "NATIVE_NON_SEMANTIC" if representation == "nonSemantic" else "NATIVE_SEMANTIC"
    entity: dict[str, Any] = {
        "id": f"PMI_{index:03d}",
        "nativeId": row.get("id"),
        "nativeName": row.get("name"),
        "type": semantic_type,
        "subType": sub_type,
        "nativeType": annotation_type,
        "representation": representation,
        "value": payload.get("value"),
        "unit": payload.get("unit"),
        "tolerance": payload.get("tolerance", {}),
        "datums": payload.get("datums", []),
        "geometryRefs": _native_geometry_refs(row),
        "geometryFaces": [],
        "source": {
            "engine": "CATIA_COM",
            "method": method,
            "nativeReference": row.get("name"),
        },
        "validation": {
            "crossChecked": False,
            "status": "PENDING_CROSS_CHECK",
            "semanticStatus": payload.get("tolerance", {}).get("status", "NOT_SPECIFIED"),
        },
    }
    for key in ("datumLabel", "text"):
        if payload.get(key) is not None:
            entity[key] = payload[key]
    return entity


def build_semantics(
    pmi_payload: dict[str, Any],
    *,
    source: dict[str, Any] | None = None,
    match_report: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """原始 PMI → 统一制造语义实体。可选择性合并面级配对报告。"""
    rows = pmi_payload.get("annotations") or []
    entities = [_entity(row, index) for index, row in enumerate(rows, start=1)]
    if match_report:
        entities = apply_face_matches(entities, match_report)

    by_type: dict[str, int] = {}
    by_sub_type: dict[str, int] = {}
    validation_counts: dict[str, int] = {}
    for entity in entities:
        by_type[entity["type"]] = by_type.get(entity["type"], 0) + 1
        by_sub_type[entity["subType"]] = by_sub_type.get(entity["subType"], 0) + 1
        status = str(entity["validation"]["status"])
        validation_counts[status] = validation_counts.get(status, 0) + 1

    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": source or {},
        "summary": {
            "entities": len(entities),
            "byType": by_type,
            "bySubType": by_sub_type,
            "withValue": sum(1 for entity in entities if entity["value"] is not None),
            "withSpecifiedTolerance": sum(
                1 for entity in entities
                if entity["tolerance"].get("status") == "SPECIFIED"
            ),
            "withDatums": sum(1 for entity in entities if entity.get("datums")),
            "withGeometryFaces": sum(1 for entity in entities if entity["geometryFaces"]),
            "validation": validation_counts,
        },
        "entities": entities,
        "limitations": [
            "非语义尺寸未给出上下偏差时不推断公差等级（h6/js7 等），记为 NOT_SPECIFIED。",
            "粗糙度只暴露文本槽位，参数名（Ra/Rz）与采样长度未开放，unit=um 为 CATIA 默认长度换算。",
            "形位公差未给出基准引用时不自动继承参考框架，避免错误绑定。",
            "图形化 PMI 折线与 OCR 不在本层；语义缺口保留给 STEP 校验/智能体/工艺员。",
        ],
    }


def apply_face_matches(
    entities: list[dict[str, Any]], match_report: dict[str, Any]
) -> list[dict[str, Any]]:
    """把面级配对结果并入语义实体。只合并，不改配对判定。"""
    index = {row.get("id"): row for row in match_report.get("rows", [])}
    for entity in entities:
        match = index.get(entity.get("nativeId"))
        if match is None:
            continue
        status = str(match.get("status") or "noCandidate")
        candidates = match.get("candidates") or []
        face_ids: list[int] = []
        if status == "resolved":
            if match.get("faces"):
                face_ids = list(match["faces"])
            elif candidates:
                # 配对器把唯一命中的面组写在首条候选里（见 fusion/matcher.py）。
                face_ids = list(candidates[0].get("faces") or [])
        entity["geometryFaces"] = face_ids
        entity["geometryMatch"] = {
            "status": status,
            "evidence": list(match.get("evidence") or []),
            "features": list(match.get("features") or []),
            "candidateFaces": [candidate.get("faces") for candidate in candidates],
            "candidateGroups": len(candidates),
        }
        entity["validation"] = {
            "crossChecked": True,
            "status": {
                "resolved": "VERIFIED",
                "ambiguous": "AMBIGUOUS",
                "noCandidate": "UNRESOLVED",
            }.get(status, "UNRESOLVED"),
            "semanticStatus": entity["validation"].get("semanticStatus", "NOT_SPECIFIED"),
        }
    return entities
