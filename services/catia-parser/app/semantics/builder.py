"""原始 PMI → 规范化制造语义实体（S3.3 组装层）。

输入是 `extractors/pmi.py` 的原始标注（含接口失败信息），输出是下游可消费、
且**每个字段都带来源与状态**的实体。刻意不做的事：

- 不把 `FTA_NonSemanticDimension` 直接当线性尺寸；
- 不给尺寸补 `mm`；
- 不把 `FTA_Roughness` 当 Ra；
- 不把"没读到基准"当"缺基准"。
"""

from __future__ import annotations

import json
from typing import Any

from . import rules

SCHEMA_VERSION = rules.SCHEMA_VERSION

TYPE_MAP: dict[str, tuple[str, str]] = {
    "FTA_NonSemanticDimension": ("DIMENSION", "UNSPECIFIED_DIMENSION"),
    "FTA_Dimension": ("DIMENSION", "UNSPECIFIED_DIMENSION"),
    "FTA_Roughness": ("SURFACE_ROUGHNESS", "UNSPECIFIED"),
    "FTA_Concentricity": ("GEOMETRIC_TOLERANCE", "CONCENTRICITY"),
    "FTA_CircularRunOut": ("GEOMETRIC_TOLERANCE", "CIRCULAR_RUNOUT"),
    "CircularRunOut": ("GEOMETRIC_TOLERANCE", "CIRCULAR_RUNOUT"),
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

ZONE_FORM_MAP: dict[str, str] = {
    "圆柱定义包络体": "CYLINDRICAL_ZONE",
    "圆环面定义曲面": "TOROIDAL_SURFACE_ZONE",
    "直平面带定义曲面": "TWO_PARALLEL_PLANES_ZONE",
    "两平行直线定义平面": "TWO_PARALLEL_LINES_ZONE",
    "圆定义区域": "CIRCULAR_ZONE",
    "球定义区域": "SPHERICAL_ZONE",
}

MATERIAL_CONDITION_MAP: dict[str, str] = {
    "无修改器": "RFS", "无修饰符": "RFS", "不受限制": "RFS", "无": "RFS",
    "最大实体要求": "MMC", "最小实体要求": "LMC",
    "最大实体要求(回收)": "MMC_RFS", "最小实体要求(回收)": "LMC_RFS",
}


def _classification(native_type: str) -> tuple[str, str]:
    return TYPE_MAP.get(native_type, ("UNSPECIFIED", "UNSPECIFIED"))


def _refs(row: dict[str, Any]) -> list[dict[str, Any]]:
    return [{"raw": ref.get("raw"), "feature": ref.get("feature"), "body": ref.get("body"),
             "element": ref.get("element")}
            for ref in (row.get("geometryRefs") or []) if isinstance(ref, dict)]


def _associated_geometry(association: dict[str, Any] | None, key: str) -> list[str]:
    """标注级几何身份：候选集合的并集，去重后按字符串排序（无序集合稳定化）。

    候选可能有多组假设，这里**不挑一组**——挑就等于提前替人工做了归属判断。
    """
    values: set[str] = set()
    for candidate in (association or {}).get("candidates") or []:
        for item in candidate.get(key) or []:
            if item:
                values.add(str(item))
    return sorted(values)


def confirmed_geometry(association: dict[str, Any] | None) -> list[str]:
    """**已确认**几何面：只认关联阶段写入 `confirmedGeometryIds` 的那部分。

    S4.0 问题 6：S3 直接把"候选集合并集"塞进 `geometryFaces`，于是
    `withGeometryFaces` 看起来很高，实际一条都没确认。
    """
    row = association or {}
    if row.get("confirmedGeometryIds") is not None:
        return sorted({str(item) for item in row.get("confirmedGeometryIds") or [] if item})
    # 兼容旧产物：没有新字段时，只有 VERIFIED/HIGH/MANUALLY_CONFIRMED 才算确认
    if row.get("status") not in (CONFIRMED_ASSOCIATION_STATUSES):
        return []
    return _associated_geometry(row, "geometryIds")


def candidate_geometry(association: dict[str, Any] | None) -> list[str]:
    row = association or {}
    confirmed = set(confirmed_geometry(row))
    values = {str(item) for item in row.get("candidateGeometryIds") or [] if item}
    if not values:
        values = set(_associated_geometry(row, "candidateGeometryIds"))
    if not values:
        values = set(_associated_geometry(row, "geometryIds"))
    return sorted(values - confirmed)


CONFIRMED_ASSOCIATION_STATUSES = ("VERIFIED", "HIGH_CONFIDENCE", "MANUALLY_CONFIRMED")


def tolerance_read_state(pmi_payload: dict[str, Any], row: dict[str, Any],
                         *, sibling_limits_observed: bool = False) -> str:
    """上下限是"读不到"还是"标注没写"。

    与 `datum_read_state` 同一逻辑，但多一层现实约束：R20 的
    `DimensionLimit.Limits(b,u)` **只在 4/17 行读到值**（S2 实测），说明这是
    调用能力限制而不是模型缺陷。所以：

    - 本行有数值 → `OK`；
    - 本行没有，但**同批其它标注读到了** → `PARTIAL_FAILED`（读不到，不能判未注）；
    - 接口整体失败 → `FAILED`；
    - 接口成功且同批没有任何一行读到 → `OK`（这时才允许判未标注）；
    - 没有接口统计 → `UNKNOWN`。
    """
    limit = (row.get("fields") or {}).get("dimension_limit") or {}
    if limit.get("limitsSpecified") and (limit.get("lower") is not None
                                        or limit.get("upper") is not None):
        return "OK"
    attempts = pmi_payload.get("interfaces")
    if not isinstance(attempts, dict) or "dimension_limit" not in attempts:
        return "UNKNOWN"
    succeeded, failed, _error = _attempt(attempts.get("dimension_limit"))
    if failed and not succeeded:
        return "FAILED"
    if sibling_limits_observed:
        return "PARTIAL_FAILED"
    if failed:
        return "FAILED"
    return "OK" if succeeded else "UNKNOWN"


def _has_limits(row: dict[str, Any]) -> bool:
    limit = (row.get("fields") or {}).get("dimension_limit") or {}
    return bool(limit.get("limitsSpecified")) and (limit.get("lower") is not None
                                                   or limit.get("upper") is not None)



LENGTH_UNITS = ("mm", "cm", "m", "in", "ft")


def unit_context(counts: dict[str, int] | None) -> dict[str, Any]:
    """标注单位：R20 没有"标注单位"接口，只能从零件设计参数反推，并标明来源等级。

    - 零件参数里长度单位**唯一**：`INFERRED_BY_PART_PARAMETERS`（不是 CONFIRMED）；
    - 出现多个长度单位：`UNKNOWN`，不猜；
    - 一个长度参数都没有：`UNKNOWN`。
    绝不默认 `mm` —— 那是 AUD-08 的原始缺陷之一。
    """
    present = {unit: int(count) for unit, count in (counts or {}).items() if unit in LENGTH_UNITS}
    if len(present) == 1:
        unit, count = next(iter(present.items()))
        return {"unit": unit, "status": rules.UNIT_INFERRED,
                "source": f"零件设计参数长度单位（{count} 个参数为 {unit}），非标注自带单位"}
    if len(present) > 1:
        return {"unit": None, "status": rules.UNIT_UNKNOWN,
                "source": f"零件参数存在多个长度单位 {present}，无法确定标注单位"}
    return {"unit": None, "status": rules.UNIT_UNKNOWN, "source": "没有可参考的长度参数"}


def parameter_units(parameters: dict[str, Any] | None) -> dict[str, int]:
    counts: dict[str, int] = {}
    for parameter in (parameters or {}).get("parameters") or []:
        unit = (parameter or {}).get("unit")
        if not unit:
            continue
        counts[str(unit)] = counts.get(str(unit), 0) + 1
    return counts


def _dimension_entity(row: dict[str, Any], fields: dict[str, Any],
                      association: dict[str, Any] | None,
                      units: dict[str, Any], *, read_state: str = "OK") -> dict[str, Any]:
    limit = fields.get("dimension_limit") or {}
    nominal = limit.get("nominalValue")
    tolerance = rules.normalize_tolerance(
        nominal=nominal, lower=limit.get("lower"), upper=limit.get("upper"),
        specified=bool(limit.get("limitsSpecified")), symmetric=limit.get("symmetric"),
        limit_type=limit.get("limitType"), raw=limit, read_state=read_state)

    # S4.0 问题 4：**只有已确认的关联几何**才能升级为"已验证几何证据"。
    # 候选面推断一律标 CANDIDATE_INFERENCE，由 `classify_dimension` 降级为假设。
    association_status = str((association or {}).get("status") or "UNRESOLVED")
    if association_status == "MANUALLY_CONFIRMED":
        level = rules.EVIDENCE_MANUAL
    elif association_status == "VERIFIED":
        level = rules.EVIDENCE_VERIFIED_GEOMETRY
    else:
        level = rules.EVIDENCE_CANDIDATE

    targets: list[dict[str, Any]] = []
    for candidate in (association or {}).get("candidates") or []:
        mapping_status = str(candidate.get("mappingStatus") or "UNRESOLVED")
        if level != rules.EVIDENCE_MANUAL and mapping_status not in (
                "VERIFIED", "HIGH_CONFIDENCE", "MANUALLY_CONFIRMED"):
            candidate_level = rules.EVIDENCE_CANDIDATE
        else:
            candidate_level = level
        for value in candidate.get("nativeValues") or []:
            targets.append({"geometryId": candidate.get("geometryIds") or [None],
                            "geometryIds": candidate.get("geometryIds") or [],
                            "diameterMm": value.get("diameterMm"),
                            "radiusMm": value.get("radiusMm"),
                            "assumption": candidate.get("assumption"),
                            "evidence": candidate_level})
        if candidate.get("gapMm") is not None:
            targets.append({"geometryIds": candidate.get("geometryIds"),
                            "gapMm": candidate.get("gapMm"),
                            "assumption": candidate.get("assumption"),
                            "evidence": candidate_level})
    unit, unit_source, unit_status = units.get("unit"), units.get("source"), units.get("status")
    classification = rules.classify_dimension(
        nominal=nominal, targets=targets, text=(fields.get("text") or {}).get("text"),
        unit=unit, unit_source=unit_source, unit_status=unit_status)

    issues: list[str] = []
    if classification["status"] == rules.TYPE_UNKNOWN:
        issues.append("DIMENSION_TYPE_UNKNOWN")
    if classification["status"] == rules.TYPE_HYPOTHESIS:
        issues.append("DIMENSION_TYPE_HYPOTHESIS")
    if classification["unitStatus"] == rules.UNIT_UNKNOWN:
        issues.append("UNIT_UNKNOWN")
    if tolerance["status"] == rules.TOL_UNREADABLE:
        issues.append("TOLERANCE_UNREADABLE")
    elif tolerance["status"] == rules.TOL_CONFLICT:
        issues.append("TOLERANCE_CONFLICT")
    elif tolerance["status"] != rules.TOL_SPECIFIED:
        issues.append("TOLERANCE_NOT_SPECIFIED")
    if (tolerance.get("representationStatus") == rules.REP_HYPOTHESIS):
        issues.append("TOLERANCE_REPRESENTATION_HYPOTHESIS")

    return {
        "value": rules._round(rules._number(nominal)),
        "unit": classification["unit"],
        "unitStatus": classification["unitStatus"],
        "dimensionType": classification["type"],
        "dimensionTypeStatus": classification["status"],
        "dimensionTypeEvidenceStatus": classification.get("evidenceStatus"),
        "dimensionHypotheses": classification["hypotheses"],
        "dimensionTypeEvidence": classification["evidence"],
        "tolerance": tolerance,
        "issues": issues,
    }


def _attempt(value: Any) -> tuple[int, int, str | None]:
    """接口尝试统计兼容三种落盘形态：namedtuple 序列化为数组 / 字典 / 缺失。"""
    if isinstance(value, dict):
        return (int(value.get("succeeded") or 0), int(value.get("failed") or 0),
                value.get("firstError") or value.get("first_error"))
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return int(value[0] or 0), int(value[1] or 0), (value[2] if len(value) > 2 else None)
    return 0, 0, None


def datum_read_state(pmi_payload: dict[str, Any], row: dict[str, Any]) -> tuple[str, str | None]:
    """判定"基准框是读不到，还是标注真的没引用"。

    这是 AUD-08 的关键分歧点：旧实现一律按"缺基准"处理，把接口不可用当成
    模型缺陷。这里只有同时满足下面两个条件才允许判 `MISSING_DATUM`：

    1. 产物里存在 `reference_frame` 的接口尝试统计，且**没有失败**；
    2. 本行确实没有 `reference_frame` 字段（说明接口返回空，而不是没调用）。

    缺少统计（旧产物）就只能是 `UNVERIFIED`，向上报告"无法确认"。
    """
    attempts = pmi_payload.get("interfaces")
    if not isinstance(attempts, dict) or "reference_frame" not in attempts:
        return (rules.DATUM_READ_UNKNOWN,
                "本次产物缺少 reference_frame 接口尝试统计，无法区分“接口读不到”与“标注未引用基准”")
    succeeded, failed, error = _attempt(attempts.get("reference_frame"))
    has_field = "reference_frame" in (row.get("fields") or {})
    if has_field or (failed == 0 and succeeded):
        return rules.DATUM_READ_OK, None
    if failed:
        # 实测：R20 的 `CATIAAnnotation.ReferenceFrame` 只对 `FTA_ReferenceFrame`
        # 生效（2/2 成功），对形位公差标注一律抛 E_FAIL（38/38 失败）。
        # 也就是说"形位公差有没有引用基准"在这个版本上**观察不到**，
        # 只能记 UNREADABLE；判 MISSING_DATUM 等于把接口限制当成模型缺陷（AUD-08）。
        return (rules.DATUM_READ_FAILED,
                f"reference_frame 接口失败 {failed} 次 / 成功 {succeeded} 次："
                f"该标注类型不暴露基准引用，无法判定是否引用基准")
    return (rules.DATUM_READ_UNKNOWN,
            f"reference_frame 接口成功 {succeeded} 次 / 失败 {failed} 次，本行无基准字段，无法确认")


def _gdt_entity(row: dict[str, Any], fields: dict[str, Any], sub_type: str,
                *, standard: str, enterprise: dict[str, Any] | None,
                read_state: str = rules.DATUM_READ_OK,
                read_error: str | None = None,
                units: dict[str, Any] | None = None) -> dict[str, Any]:
    zone = fields.get("tolerance_zone") or {}
    material = fields.get("material_condition") or {}
    reference = fields.get("reference_frame") or {}
    datums = [str(item) for item in (reference.get("datums") or []) if item]
    tolerance = rules.normalize_geometric_tolerance(
        zone_form_raw=zone.get("form"), zone_value=zone.get("value"),
        zone_form=ZONE_FORM_MAP.get(str(zone.get("form") or "")),
        material_condition=MATERIAL_CONDITION_MAP.get(str(material.get("modifier") or "")),
        material_condition_raw=material.get("modifier"), sub_type=sub_type,
        datums=datums, standard=standard, enterprise=enterprise,
        datums_read_error=read_error,
        datums_read_state=read_state if not datums else rules.DATUM_READ_OK)
    return {
        "value": tolerance["value"],
        "unit": (units or {}).get("unit"),
        "unitStatus": (units or {}).get("status"),
        "unitSource": (units or {}).get("source"),
        "tolerance": tolerance,
        "datums": datums,
        "issues": list(tolerance["issues"]),
    }


def _roughness_entity(fields: dict[str, Any]) -> dict[str, Any]:
    rough = fields.get("roughness") or {}
    payload = rules.normalize_roughness(slots=rough.get("fields"),
                                        applicability=rough.get("applicability"),
                                        obtention=rough.get("obtention"))
    issues = ["ROUGHNESS_PARAMETER_UNKNOWN"]
    if payload["value"] is None:
        issues.append("ROUGHNESS_VALUE_UNREADABLE")
    return {"value": payload["value"], "unit": payload["unit"], "unitStatus": payload["unitStatus"],
            "roughness": payload, "tolerance": {"status": payload["status"]}, "issues": issues}


def build_entities(pmi_payload: dict[str, Any], *, source: dict[str, Any] | None = None,
                   associations: dict[str, Any] | None = None,
                   standard: str = "ISO 1101",
                   enterprise: dict[str, Any] | None = None,
                   units: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    by_native = (associations or {}).get("byNativeId") or {}
    units = units or {"unit": None, "status": rules.UNIT_UNKNOWN, "source": "未提供单位上下文"}
    # 同批是否有标注真的读到了上下限：这是"读不到"与"未注"的判别前提。
    sibling_limits = any(_has_limits(row) for row in pmi_payload.get("annotations") or [])
    entities: list[dict[str, Any]] = []
    for index, row in enumerate(pmi_payload.get("annotations") or [], start=1):
        native_type = str(row.get("type") or "")
        semantic_type, sub_type = _classification(native_type)
        fields = row.get("fields") or {}
        association = by_native.get(row.get("id"))
        representation = row.get("representation") or "semantic"

        if semantic_type == "DIMENSION":
            payload = _dimension_entity(row, fields, association, units,
                                        read_state=tolerance_read_state(
                                            pmi_payload, row,
                                            sibling_limits_observed=sibling_limits))
        elif semantic_type == "GEOMETRIC_TOLERANCE":
            read_state, read_error = datum_read_state(pmi_payload, row)
            payload = _gdt_entity(row, fields, sub_type, standard=standard, enterprise=enterprise,
                                  read_state=read_state, read_error=read_error, units=units)
        elif semantic_type == "SURFACE_ROUGHNESS":
            payload = _roughness_entity(fields)
        elif semantic_type == "DATUM_SYSTEM":
            datums = [str(item) for item in ((fields.get("reference_frame") or {}).get("datums") or []) if item]
            payload = {"value": None, "unit": None, "datums": datums,
                       "tolerance": {"status": "SPECIFIED" if datums else "NOT_SPECIFIED"},
                       "issues": [] if datums else ["DATUM_SYSTEM_UNREADABLE"]}
        elif semantic_type == "DATUM":
            label = (fields.get("datum_simple") or {}).get("label") or row.get("name")
            payload = {"value": None, "unit": None, "datumLabel": label,
                       "tolerance": {"status": "SPECIFIED" if label else "NOT_SPECIFIED"},
                       "issues": [] if label else ["DATUM_LABEL_UNREADABLE"]}
        elif semantic_type == "TEXT_NOTE":
            text = (fields.get("text") or {}).get("text") or (fields.get("flag_note") or {}).get("flagNoteText")
            payload = {"value": None, "unit": None, "text": str(text) if text else None,
                       "tolerance": {"status": "NOT_APPLICABLE"}, "issues": []}
        else:
            payload = {"value": None, "unit": None, "tolerance": {"status": "NOT_SPECIFIED"},
                       "issues": ["UNMAPPED_NATIVE_TYPE"]}

        issues = list(payload.get("issues") or [])
        conflict = bool((association or {}).get("conflict"))
        if conflict:
            issues.append("ASSOCIATION_CONFLICT")
        # 文本注释/基准/基准框本来就没有数值，不能因为 value 为 None 就判 UNKNOWN：
        # "有没有内容"和"有没有数值"是两件事。
        has_content = (payload.get("value") is not None
                       or bool(payload.get("text"))
                       or bool(payload.get("datums"))
                       or bool(payload.get("datumLabel")))
        status = rules.semantic_status(issues, has_value=has_content, conflict=conflict)
        entity: dict[str, Any] = {
            "id": f"PMI_{index:03d}",
            "nativeId": row.get("id"),
            "nativeKey": row.get("nativeKey"),
            "identityStability": row.get("identityStability"),
            "nativeName": row.get("name"),
            "type": semantic_type,
            "subType": sub_type,
            "nativeType": native_type,
            "representation": representation,
            "value": payload.get("value"),
            "unit": payload.get("unit"),
            "unitStatus": payload.get("unitStatus"),
            "unitSource": payload.get("unitSource"),
            "dimensionType": payload.get("dimensionType"),
            "dimensionTypeStatus": payload.get("dimensionTypeStatus"),
            "dimensionTypeEvidenceStatus": payload.get("dimensionTypeEvidenceStatus"),
            "dimensionHypotheses": payload.get("dimensionHypotheses", []),
            "dimensionTypeEvidence": payload.get("dimensionTypeEvidence", []),
            "tolerance": payload.get("tolerance", {}),
            "datums": payload.get("datums", []),
            "geometryRefs": _refs(row),
            # 规范几何身份一律用 `S001-F######`，不再出现"OCCT 第 N 个面"这种序号：
            # 序号跨作业不稳定，S3.5 明确禁止把它当身份。
            # S4.0 起两者分开：geometryFaces 只放已确认，候选另立字段，
            # 下游不会再把"候选并集"当已定位几何用。
            "geometryFaces": confirmed_geometry(association),
            "candidateGeometryFaces": candidate_geometry(association),
            "nativeFaceIds": _associated_geometry(association, "nativeFaceIds"),
            "associationStatus": (association or {}).get("status"),
            "issues": issues,
            "semanticStatus": status,
            "source": {"engine": "CATIA_COM",
                       "method": "NATIVE_NON_SEMANTIC" if representation == "nonSemantic" else "NATIVE_SEMANTIC",
                       "nativeReference": row.get("name")},
        }
        for key in ("datumLabel", "text", "roughness"):
            if payload.get(key) is not None:
                entity[key] = payload[key]
        entities.append(entity)
    return entities


def summarize(entities: list[dict[str, Any]], *, source: dict[str, Any] | None = None,
              units: dict[str, Any] | None = None,
              standard: str = "ISO 1101") -> dict[str, Any]:
    by_type: dict[str, int] = {}
    by_sub_type: dict[str, int] = {}
    by_status: dict[str, int] = {}
    issue_counts: dict[str, int] = {}
    for entity in entities:
        by_type[entity["type"]] = by_type.get(entity["type"], 0) + 1
        by_sub_type[entity["subType"]] = by_sub_type.get(entity["subType"], 0) + 1
        by_status[entity["semanticStatus"]] = by_status.get(entity["semanticStatus"], 0) + 1
        for issue in entity.get("issues") or []:
            issue_counts[issue] = issue_counts.get(issue, 0) + 1
    datum_states: dict[str, int] = {}
    for entity in entities:
        datum = (entity.get("tolerance") or {}).get("datum") or {}
        state = datum.get("status")
        if state:
            datum_states[state] = datum_states.get(state, 0) + 1
    tolerance_states: dict[str, int] = {}
    representation_states: dict[str, int] = {}
    evidence_states: dict[str, int] = {}
    for entity in entities:
        tolerance = entity.get("tolerance") or {}
        status = tolerance.get("status")
        if status:
            tolerance_states[status] = tolerance_states.get(status, 0) + 1
        representation = tolerance.get("representationStatus")
        if representation:
            representation_states[representation] = representation_states.get(representation, 0) + 1
        evidence = entity.get("dimensionTypeEvidenceStatus")
        if evidence:
            evidence_states[evidence] = evidence_states.get(evidence, 0) + 1
    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": source or {},
        "summary": {
            "entities": len(entities),
            "byType": by_type,
            "bySubType": by_sub_type,
            "bySemanticStatus": by_status,
            "issues": issue_counts,
            "withValue": sum(1 for entity in entities if entity["value"] is not None),
            "withUnit": sum(1 for entity in entities if entity["unit"]),
            "withSpecifiedTolerance": sum(
                1 for entity in entities
                if (entity.get("tolerance") or {}).get("status") == "SPECIFIED"),
            "withDatums": sum(1 for entity in entities if entity.get("datums")),
            "withGeometryFaces": sum(1 for entity in entities if entity.get("geometryFaces")),
            "withCandidateGeometryFaces": sum(
                1 for entity in entities if entity.get("candidateGeometryFaces")),
            "confirmedGeometryLinks": sum(len(entity.get("geometryFaces") or [])
                                          for entity in entities),
            "candidateGeometryLinks": sum(len(entity.get("candidateGeometryFaces") or [])
                                          for entity in entities),
            "toleranceStates": tolerance_states,
            "representationStates": representation_states,
            "dimensionTypeEvidence": evidence_states,
            "dimensionTypeConfirmed": sum(
                1 for entity in entities
                if entity.get("dimensionTypeStatus") == rules.TYPE_CONFIRMED),
            "dimensionTypeHypothesis": sum(
                1 for entity in entities
                if entity.get("dimensionTypeStatus") == rules.TYPE_HYPOTHESIS),
            "dimensionTypeUnknown": sum(
                1 for entity in entities
                if entity.get("dimensionTypeStatus") == rules.TYPE_UNKNOWN),
            "missingDatum": issue_counts.get("MISSING_DATUM", 0),
            "datumUnreadable": issue_counts.get("DATUM_UNREADABLE", 0),
            "datumUnverified": issue_counts.get("DATUM_REFERENCE_UNVERIFIED", 0),
            "datumStates": datum_states,
            "units": units or {},
            # 旧阶段四的 `validation.PENDING_CROSS_CHECK` 字段保留，避免下游读取中断；
            # 语义内涵已改为"等待人工/真值集交叉核验"，不再表示"已完成"。
            "validation": {"PENDING_CROSS_CHECK": len(entities)},
        },
        "entities": entities,
        "rules": {"standard": standard, "datumMatrix": rules.DEFAULT_RULES},
    }


def build_semantics(pmi_payload: dict[str, Any], *,
                    part_parameters: dict[str, Any] | None = None,
                    standard: str = "ISO 1101",
                    source: dict[str, Any] | None = None,
                    associations: dict[str, Any] | None = None,
                    enterprise: dict[str, Any] | None = None) -> dict[str, Any]:
    """一步产出完整语义模型：实体 + 摘要 + 所用规则。"""
    units = unit_context(parameter_units(part_parameters))
    entities = build_entities(pmi_payload, source=source, associations=associations,
                              standard=standard, enterprise=enterprise, units=units)
    return summarize(entities, source=source, units=units, standard=standard)


def main(argv: list[str] | None = None) -> int:
    """CLI：native-model.json → semantic-model.json（可接入 PMI 关联结果）。"""
    import argparse
    from pathlib import Path

    parser = argparse.ArgumentParser(description="PMI 制造语义规范化")
    parser.add_argument("--model", required=True, help="native-model.json")
    parser.add_argument("--associations", help="pmi-associations.json（可选）")
    parser.add_argument("--out", required=True)
    parser.add_argument("--standard", default=None, help="缺省取标注集声明的标准")
    args = parser.parse_args(argv)

    model = json.loads(Path(args.model).read_text(encoding="utf-8"))
    pmi_payload = model.get("pmi") or model
    standard = args.standard
    if not standard:
        standard = next((str(item.get("standard")) for item in pmi_payload.get("annotationSets") or []
                         if (item or {}).get("standard")), "ISO 1101")
    associations = (json.loads(Path(args.associations).read_text(encoding="utf-8"))
                    if args.associations else None)
    payload = build_semantics(
        pmi_payload,
        part_parameters=(model.get("designData") or {}).get("parameters"),
        standard=standard,
        source={"nativeModel": args.model, "associations": args.associations,
                "engine": "CATIA_COM"},
        associations=associations)
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(payload["summary"], ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
