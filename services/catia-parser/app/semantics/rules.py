"""PMI 制造语义规范化（S3.3）。

与 `extractors/manufacturing_semantics.py` 的关系：那个模块是"阶段四"的实现，
存在 AUD-08 点名的缺陷——非语义尺寸一律 `LINEAR_DIMENSION` + `mm`、粗糙度一律
`RA`、所有形位公差无基准都判 `MISSING_DATUM`、上下偏差和绝对极限不区分。
本包用**带来源的分类规则**替换这些默认值，并保留旧模块作为兼容外壳。

四条硬规则（对应用户要求）：

1. 未知尺寸类型 → `UNKNOWN` + 并列假设，不默认线性；单位没有来源就是 `null`。
2. 上下偏差与绝对极限分开表达：`Limits(b,u)` 实测返回的是**偏差**
   （样本：公称 1.7 / 42.5 的 lower 均为 0.0，upper 0.14 / 0.25，不可能是绝对极限），
   但字段含义仍按 `representation` 显式标注，不允许下游猜。
3. 粗糙度参数名没有接口 → `parameter=UNKNOWN`，不冒充 Ra。
4. GD&T 基准按公差类型 + 标准/版本/企业规则判定适用性：形状公差不需要基准，
   不能因为"没读到基准"就判 MISSING_DATUM。
"""

from __future__ import annotations

import math
from typing import Any, Iterable

SCHEMA_VERSION = "langworld.pmi-semantics/v2.1"

# ---------------------------------------------------------------------------
# 公差类型 → 基准需求（ISO 1101 / GB/T 1182 通用工程规则）
# ---------------------------------------------------------------------------
DATUM_REQUIRED = "REQUIRED"
DATUM_NOT_REQUIRED = "NOT_REQUIRED"
DATUM_OPTIONAL = "OPTIONAL"
DATUM_UNKNOWN = "UNKNOWN"

DEFAULT_RULES: dict[str, dict[str, Any]] = {
    "STRAIGHTNESS": {"datum": DATUM_NOT_REQUIRED, "family": "FORM"},
    "FLATNESS": {"datum": DATUM_NOT_REQUIRED, "family": "FORM"},
    "CIRCULARITY": {"datum": DATUM_NOT_REQUIRED, "family": "FORM"},
    "CYLINDRICITY": {"datum": DATUM_NOT_REQUIRED, "family": "FORM"},
    "PARALLELISM": {"datum": DATUM_REQUIRED, "family": "ORIENTATION"},
    "PERPENDICULARITY": {"datum": DATUM_REQUIRED, "family": "ORIENTATION"},
    "ANGULARITY": {"datum": DATUM_REQUIRED, "family": "ORIENTATION"},
    "POSITION": {"datum": DATUM_REQUIRED, "family": "LOCATION"},
    "CONCENTRICITY": {"datum": DATUM_REQUIRED, "family": "LOCATION"},
    "COAXIALITY": {"datum": DATUM_REQUIRED, "family": "LOCATION"},
    "SYMMETRY": {"datum": DATUM_REQUIRED, "family": "LOCATION"},
    "CIRCULAR_RUNOUT": {"datum": DATUM_REQUIRED, "family": "RUNOUT"},
    "TOTAL_RUNOUT": {"datum": DATUM_REQUIRED, "family": "RUNOUT"},
    # 轮廓度：无基准时是"形状/轮廓"控制，有基准时是"方向/位置"控制，两种写法都合法
    "PROFILE_OF_LINE": {"datum": DATUM_OPTIONAL, "family": "PROFILE"},
    "PROFILE_OF_SURFACE": {"datum": DATUM_OPTIONAL, "family": "PROFILE"},
}

STANDARD_RULES: dict[str, dict[str, Any]] = {
    "ISO 1101": {"version": "2017", "overrides": {}},
    "GB/T 1182": {"version": "2018", "overrides": {}},
}

# ---------------------------------------------------------------------------
# 尺寸类型
# ---------------------------------------------------------------------------
DIAMETER = "DIAMETER"
RADIUS = "RADIUS"
LENGTH = "LENGTH"
ANGLE = "ANGLE"
UNKNOWN = "UNKNOWN"

TYPE_CONFIRMED = "CONFIRMED_BY_GEOMETRY"
TYPE_HYPOTHESIS = "HYPOTHESIS"
TYPE_UNKNOWN = "UNKNOWN"

# 尺寸类型的证据来源分级（S4.0 问题 4）：只有前三种可以产生 CONFIRMED。
# 候选面推断（CANDIDATE_INFERENCE）无论吻合得多好，都只能算假设——
# 它建立在"尚未确认的 PMI↔面关联"之上，用它确认类型等于把两级不确定性叠加当事实。
EVIDENCE_NATIVE_TEXT = "NATIVE_TEXT"
EVIDENCE_VERIFIED_GEOMETRY = "VERIFIED_GEOMETRY"
EVIDENCE_MANUAL = "MANUAL_CONFIRMATION"
EVIDENCE_CANDIDATE = "CANDIDATE_INFERENCE"
EVIDENCE_NONE = "NONE"
CONFIRMABLE_EVIDENCE = (EVIDENCE_NATIVE_TEXT, EVIDENCE_VERIFIED_GEOMETRY, EVIDENCE_MANUAL)

# 公差状态五态（S4.0 问题 5）：读不到 ≠ 没标注 ≠ 表达方式不明 ≠ 冲突。
TOL_SPECIFIED = "SPECIFIED"
TOL_NOT_SPECIFIED = "NOT_SPECIFIED"
TOL_UNREADABLE = "UNREADABLE"
TOL_REPRESENTATION_UNKNOWN = "REPRESENTATION_UNKNOWN"
TOL_CONFLICT = "CONFLICT"

REP_CONFIRMED = "CONFIRMED_BY_INTERFACE"
REP_HYPOTHESIS = "HYPOTHESIS"

UNIT_CONFIRMED = "CONFIRMED_BY_SOURCE"
UNIT_INFERRED = "INFERRED_BY_PART_PARAMETERS"
UNIT_UNKNOWN = "UNKNOWN"

DEVIATION = "DEVIATION"
ABSOLUTE_LIMIT = "ABSOLUTE_LIMIT"
UNSPECIFIED = "UNSPECIFIED"

STATUS_COMPLETE = "COMPLETE"
STATUS_PARTIAL = "PARTIAL"
STATUS_UNKNOWN = "UNKNOWN"
STATUS_CONFLICT = "CONFLICT"


def _number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(number) else number


def _round(value: float | None, digits: int = 6) -> float | None:
    return round(value, digits) if value is not None else None


def datum_requirement(sub_type: str, *, standard: str = "ISO 1101",
                      enterprise: dict[str, Any] | None = None) -> dict[str, Any]:
    """按标准 + 企业规则返回基准需求。企业规则只能覆盖，不改变默认语义。"""
    rules = dict(DEFAULT_RULES)
    key = str(sub_type or "").upper()
    base = rules.get(key)
    if base is None:
        return {"requirement": DATUM_UNKNOWN, "family": "UNKNOWN",
                "rule": f"{standard}:UNKNOWN_TYPE", "verified": False}
    config = enterprise or {}
    override = (config.get("datumRules") or {}).get(key)
    if override in (DATUM_REQUIRED, DATUM_NOT_REQUIRED, DATUM_OPTIONAL):
        return {"requirement": override, "family": base["family"],
                "rule": f"ENTERPRISE:{key}={override}", "verified": True,
                "default": base["datum"]}
    return {"requirement": base["datum"], "family": base["family"],
            "rule": f"{standard}:{key}", "verified": True}


DATUM_READ_OK = "OK"
DATUM_READ_FAILED = "FAILED"
DATUM_READ_UNKNOWN = "UNKNOWN"


def evaluate_datum(sub_type: str, datums: Iterable[str], *, standard: str = "ISO 1101",
                   enterprise: dict[str, Any] | None = None,
                   read_error: str | None = None,
                   read_state: str = DATUM_READ_OK) -> dict[str, Any]:
    """基准状态：区分"不适用 / 未标 / 读不到 / 无法确认 / 已满足 / 冲突"。

    `read_state` 三态是这里的关键：只有**接口确实调用成功且返回空**才能判
    `MISSING_DATUM`（标注真的没引用基准）；接口调用失败是 `UNREADABLE`；
    连"有没有调用过"都不知道（旧产物没记接口统计）时只能是 `UNVERIFIED`，
    不能把不确定当成"缺基准"——AUD-08 的原始缺陷就是这么来的。
    """
    rule = datum_requirement(sub_type, standard=standard, enterprise=enterprise)
    labels = [str(item) for item in datums if item]
    state = read_state if read_state in (DATUM_READ_OK, DATUM_READ_FAILED,
                                         DATUM_READ_UNKNOWN) else DATUM_READ_UNKNOWN
    if read_error and state == DATUM_READ_OK:
        state = DATUM_READ_FAILED
    status: str
    blocking = False
    if rule["requirement"] == DATUM_NOT_REQUIRED:
        # 形状公差根本不需要基准，此时"基准读不到"不是缺陷，不能报成问题，
        # 否则 7 条形位公差里有 2 条会被无关的接口限制拖成 PARTIAL。
        status = "NOT_APPLICABLE" if not labels else "NOT_REQUIRED_BUT_PRESENT"
    elif state == DATUM_READ_FAILED:
        status = "UNREADABLE"
    elif state == DATUM_READ_UNKNOWN and not labels:
        status = "UNVERIFIED"
    elif labels:
        status = "SATISFIED"
    elif rule["requirement"] == DATUM_OPTIONAL:
        status = "OPTIONAL_ABSENT"
    elif rule["requirement"] == DATUM_REQUIRED:
        status = "MISSING_DATUM"
        blocking = True
    else:
        status = "UNKNOWN"
    return {"status": status, "requirement": rule["requirement"], "family": rule["family"],
            "rule": rule["rule"], "standard": standard, "datums": labels,
            "blocking": blocking, "readError": read_error, "readState": state}


def classify_dimension(*, nominal: float | None, targets: list[dict[str, Any]] | None = None,
                       text: str | None = None, unit: str | None = None,
                       unit_source: str | None = None,
                       unit_status: str | None = None) -> dict[str, Any]:
    """尺寸类型与单位分类。

    `targets` 是 PMI 关联阶段给出的几何候选，每项可含：
    `diameterMm`、`radiusMm`、`kind`、`gapMm`（两平行面间距），
    以及 **`evidence`**：`VERIFIED_GEOMETRY` / `CANDIDATE_INFERENCE` / `MANUAL_CONFIRMATION`。

    S4.0 修正（审查意见问题 4）：S3 把所有候选面都当同等级证据，于是
    "关联只到 CANDIDATE"的标注照样产出 `CONFIRMED_BY_GEOMETRY`。
    现在只有原生文本、已验证几何、人工确认三类证据可以确认；候选推断降级为假设，
    并在 `evidenceStatus` 里写明依据。
    """
    value = _number(nominal)
    evidence: list[dict[str, Any]] = []

    if value is None:
        return {"type": UNKNOWN, "status": TYPE_UNKNOWN, "hypotheses": [], "evidence": [],
                "evidenceStatus": EVIDENCE_NONE,
                "unit": unit, "unitStatus": UNIT_CONFIRMED if unit else UNIT_UNKNOWN}

    tolerance = max(0.05, abs(value) * 1e-3)
    matched: dict[str, list[dict[str, Any]]] = {}
    for target in targets or []:
        level = target.get("evidence") or EVIDENCE_CANDIDATE
        diameter = _number(target.get("diameterMm"))
        radius = _number(target.get("radiusMm"))
        gap = _number(target.get("gapMm"))
        if diameter is not None and abs(abs(value) - diameter) <= tolerance:
            matched.setdefault(DIAMETER, []).append(
                {"type": "DIAMETER", "geometryId": target.get("geometryId"),
                 "value": diameter, "evidence": level,
                 "detail": f"公称 {value} ≈ 直径 {diameter}"})
        elif radius is not None and abs(abs(value) - radius) <= tolerance:
            matched.setdefault(RADIUS, []).append(
                {"type": "RADIUS", "geometryId": target.get("geometryId"),
                 "value": radius, "evidence": level,
                 "detail": f"公称 {value} ≈ 半径 {radius}"})
        if gap is not None and abs(abs(value) - gap) <= tolerance:
            matched.setdefault(LENGTH, []).append(
                {"type": "GAP", "geometryIds": target.get("geometryIds"),
                 "value": gap, "evidence": level,
                 "detail": f"公称 {value} ≈ 两面间距 {gap}"})
    for items in matched.values():
        evidence.extend(items)

    text_value = str(text or "")
    text_type: str | None = None
    if "°" in text_value or "deg" in text_value.lower():
        text_type = ANGLE
        evidence.append({"type": "TEXT", "detail": "标注文本含角度符号",
                         "evidence": EVIDENCE_NATIVE_TEXT})
    if text_value.strip().upper().startswith("R"):
        text_type = RADIUS
        evidence.append({"type": "TEXT", "detail": "标注文本以 R 开头",
                         "evidence": EVIDENCE_NATIVE_TEXT})
    if text_value.strip().upper().startswith(("Ø", "⌀", "PHI", "DIA")):
        text_type = DIAMETER
        evidence.append({"type": "TEXT", "detail": "标注文本含直径符号",
                         "evidence": EVIDENCE_NATIVE_TEXT})
    if text_type:
        matched.setdefault(text_type, []).append(
            {"type": "TEXT", "detail": "标注文本", "evidence": EVIDENCE_NATIVE_TEXT})

    def levels(items: list[dict[str, Any]]) -> set[str]:
        return {item.get("evidence") or EVIDENCE_CANDIDATE for item in items}

    def strongest(items: list[dict[str, Any]]) -> str:
        present = levels(items)
        for candidate in CONFIRMABLE_EVIDENCE:
            if candidate in present:
                return candidate
        return EVIDENCE_CANDIDATE

    unit_status_value = unit_status or (UNIT_CONFIRMED if unit else UNIT_UNKNOWN)

    if len(matched) == 1:
        confirmed_type = next(iter(matched))
        items = matched[confirmed_type]
        level = strongest(items)
        if level in CONFIRMABLE_EVIDENCE:
            return {"type": confirmed_type, "status": TYPE_CONFIRMED,
                    "evidenceStatus": level,
                    "hypotheses": [{"type": confirmed_type, "basis": level,
                                    "confidence": "HIGH", "support": len(items)}],
                    "evidence": evidence, "unit": unit,
                    "unitStatus": unit_status_value, "unitSource": unit_source}
        # 候选面推断：保留类型作为假设，但**不确认**
        return {"type": UNKNOWN, "status": TYPE_HYPOTHESIS, "evidence": evidence,
                "evidenceStatus": EVIDENCE_CANDIDATE,
                "hypotheses": [{"type": confirmed_type, "basis": EVIDENCE_CANDIDATE,
                                "confidence": "MEDIUM", "support": len(items),
                                "why": "候选面未确认，同值几何只能作推断证据"}],
                "unit": unit, "unitStatus": unit_status_value, "unitSource": unit_source,
                "note": "几何吻合来自尚未确认的候选面，尺寸类型降级为假设"}

    if len(matched) > 1:
        # 多个类型各自都能找到吻合几何：这正是"不得据此定类"的情形，
        # 不能按 DIAMETER > RADIUS > LENGTH 的顺序挑一个当结论。
        return {"type": UNKNOWN, "status": TYPE_HYPOTHESIS, "evidence": evidence,
                "evidenceStatus": "MIXED",
                "hypotheses": [{"type": key, "basis": strongest(items),
                                "confidence": "MEDIUM", "support": len(items)}
                               for key, items in matched.items()],
                "unit": unit, "unitStatus": unit_status_value, "unitSource": unit_source,
                "note": "多类几何量同时吻合，尺寸类型不唯一，需人工或更多证据"}

    # 没有证据：并列给出假设，但都不确认
    hypotheses = [
        {"type": DIAMETER, "basis": "ASSUMPTION", "confidence": "LOW",
         "why": "存在同值圆柱候选时可成立"},
        {"type": RADIUS, "basis": "ASSUMPTION", "confidence": "LOW"},
        {"type": LENGTH, "basis": "ASSUMPTION", "confidence": "LOW"},
    ]
    return {"type": UNKNOWN, "status": TYPE_UNKNOWN, "hypotheses": hypotheses,
            "evidence": evidence, "evidenceStatus": EVIDENCE_NONE,
            "unit": unit, "unitStatus": unit_status_value, "unitSource": unit_source,
            "note": "R20 无 DimensionType/Unit 接口，且没有同值几何佐证；不默认线性尺寸或 mm"}



def normalize_tolerance(*, nominal: float | None, lower: float | None, upper: float | None,
                        specified: bool, symmetric: bool | None = None,
                        limit_type: str | None = None, raw: dict[str, Any] | None = None,
                        read_state: str = "OK",
                        conflict: bool = False) -> dict[str, Any]:
    """上下偏差 / 绝对极限 / 未标 / 读不到 / 表达方式不明 / 冲突 —— 严格分开。

    S4.0 修正（审查意见问题 5）：S3 只区分 `SPECIFIED` 与 `NOT_SPECIFIED`，
    把"接口失败读不到"和"标注确实没写公差"合成一类；并且把"数值比例像偏差"
    直接写成 `representation=DEVIATION`（事实级声明），下游据此算公差带。

    现在的三分：
    - `status`：SPECIFIED / NOT_SPECIFIED / UNREADABLE / REPRESENTATION_UNKNOWN / CONFLICT
    - `representation`：DEVIATION / ABSOLUTE_LIMIT / UNSPECIFIED
    - `representationStatus`：CONFIRMED_BY_INTERFACE（接口明说）或 HYPOTHESIS（比例推断）

    实测依据：`DimensionLimit.Limits(b,u)` 在 4 条可读样本里返回
    (0.0, 0.14)、(0.05, 0.15)、(0.0, 0.15)、(0.0, 0.25)，公称分别是 1.7 / 4 / 4 / 42.5。
    若按"绝对极限"读，公差带会落在 0~0.25 这种物理上不可能的位置，因此**大概率是偏差**——
    但"大概率"只能写进假设，不能写进事实。
    """
    base = _number(nominal)
    raw_payload = raw or {}
    payload: dict[str, Any] = {"nominal": _round(base), "symmetric": symmetric,
                               "rawLimitType": limit_type, "raw": raw_payload,
                               "readState": read_state}
    if conflict:
        payload.update({"representation": UNSPECIFIED, "status": TOL_CONFLICT,
                        "representationStatus": "CONFLICT", "representationBasis": "CONFLICT",
                        "lowerDeviation": None, "upperDeviation": None,
                        "lowerLimit": None, "upperLimit": None, "toleranceWidth": None,
                        "note": "同一标注存在互相矛盾的上下限来源"})
        return payload

    has_values = lower is not None or upper is not None
    if not specified or not has_values:
        if read_state == "FAILED":
            status, note = TOL_UNREADABLE, "上下限接口调用失败：读不到，不等于未标注"
        elif read_state == "PARTIAL_FAILED":
            status, note = (TOL_UNREADABLE,
                            "同批标注中只有部分行读到上下限，本行未读到：属读取能力限制，"
                            "不能判定为未注公差")
        elif read_state == "UNKNOWN":
            status, note = TOL_UNREADABLE, "缺少上下限接口尝试统计，无法区分“读不到”与“未标注”"
        else:
            status, note = TOL_NOT_SPECIFIED, "接口成功返回但标注未给出上下限；不得用一般公差自动填补"
        payload.update({"representation": UNSPECIFIED, "status": status,
                        "representationStatus": "UNSPECIFIED", "representationBasis": "NONE",
                        "lowerDeviation": None, "upperDeviation": None,
                        "lowerLimit": None, "upperLimit": None, "toleranceWidth": None,
                        "note": note})
        return payload

    low = _number(lower)
    high = _number(upper)
    if low is None and high is None:
        payload.update({"representation": UNSPECIFIED, "status": TOL_UNREADABLE,
                        "representationStatus": "UNSPECIFIED", "representationBasis": "NONE",
                        "lowerDeviation": None, "upperDeviation": None,
                        "lowerLimit": None, "upperLimit": None, "toleranceWidth": None,
                        "note": "标注声称有上下限，但数值无法解析"})
        return payload

    declared = (limit_type or "").upper()
    looks_like_deviation = (
        base is not None and base != 0
        and low is not None and high is not None
        and abs(low) <= abs(base) * 0.5 and abs(high) <= abs(base) * 0.5
    )
    if declared in ("DEVIATION", "LIMIT"):
        representation, rep_status, rep_basis = DEVIATION, REP_CONFIRMED, "INTERFACE_LIMIT_TYPE"
    elif symmetric is not None:
        representation, rep_status, rep_basis = DEVIATION, REP_CONFIRMED, "INTERFACE_SYMMETRIC"
    elif looks_like_deviation:
        representation, rep_status, rep_basis = DEVIATION, REP_HYPOTHESIS, "VALUE_RATIO"
    else:
        representation, rep_status, rep_basis = ABSOLUTE_LIMIT, REP_HYPOTHESIS, "NO_INTERFACE_EVIDENCE"

    payload.update({"status": TOL_SPECIFIED, "representation": representation,
                    "representationStatus": rep_status, "representationBasis": rep_basis})
    if representation == DEVIATION:
        payload.update({
            "lowerDeviation": _round(low), "upperDeviation": _round(high),
            "lowerLimit": None, "upperLimit": None,
            "toleranceWidth": _round(high - low) if low is not None and high is not None else None,
        })
        if base is not None and low is not None and high is not None:
            payload["minLimit"] = _round(base + low)
            payload["maxLimit"] = _round(base + high)
        if rep_status == REP_HYPOTHESIS:
            payload["note"] = ("上下限数值按偏差解读（比例上远小于公称），但缺少接口/原始标注依据，"
                               "属假设；下游不得据此直接判定合格区间")
    else:
        payload.update({
            "lowerDeviation": None, "upperDeviation": None,
            "lowerLimit": _round(low), "upperLimit": _round(high),
            "toleranceWidth": _round(high - low) if low is not None and high is not None else None,
        })
        payload.setdefault("note", "按绝对极限解读，但缺少接口依据，属假设")
    return payload



def normalize_roughness(*, slots: list[str] | None, applicability: Any = None,
                        obtention: Any = None) -> dict[str, Any]:
    """粗糙度：只记录文本槽位的**原始值**；参数名与单位没有接口，不冒充 Ra / µm。"""
    texts = [str(item) for item in (slots or []) if str(item or "").strip()]
    value = None
    for text in texts:
        try:
            value = float(text.replace(",", "."))
            break
        except ValueError:
            continue
    return {
        "value": _round(value),
        "rawSlots": texts,
        "parameter": "UNKNOWN",
        "parameterStatus": "UNREADABLE",
        "unit": None,
        "unitStatus": UNIT_UNKNOWN,
        "applicabilityNative": applicability,
        "obtentionNative": obtention,
        "status": "SPECIFIED" if value is not None else "NOT_SPECIFIED",
        "note": "R20 只暴露文本槽位（实测 10/10 有值），参数名与单位无接口；不得默认 Ra 或 µm",
    }


def normalize_geometric_tolerance(*, zone_form_raw: str | None, zone_value: Any,
                                  zone_form: str | None, material_condition: str | None,
                                  material_condition_raw: str | None,
                                  sub_type: str, datums: list[str], standard: str = "ISO 1101",
                                  enterprise: dict[str, Any] | None = None,
                                  datums_read_error: str | None = None,
                                  datums_read_state: str = DATUM_READ_OK) -> dict[str, Any]:
    value = _number(zone_value)
    datum = evaluate_datum(sub_type, datums, standard=standard, enterprise=enterprise,
                           read_error=datums_read_error, read_state=datums_read_state)
    issues: list[str] = []
    if value is None:
        issues.append("TOLERANCE_VALUE_UNREADABLE")
    if not zone_form_raw:
        issues.append("ZONE_FORM_UNREADABLE")
    if datum["status"] == "MISSING_DATUM":
        issues.append("MISSING_DATUM")
    if datum["status"] == "UNREADABLE":
        issues.append("DATUM_UNREADABLE")
    if datum["status"] == "UNVERIFIED":
        issues.append("DATUM_REFERENCE_UNVERIFIED")
    return {
        "value": _round(value),
        "unit": None,
        "unitStatus": UNIT_UNKNOWN,
        "zoneFormNative": zone_form_raw or None,
        "zoneForm": zone_form or zone_form_raw or None,
        "materialCondition": material_condition,
        "materialConditionNative": material_condition_raw,
        "datum": datum,
        "status": "SPECIFIED" if value is not None else "NOT_SPECIFIED",
        "issues": issues,
    }


def semantic_status(issues: list[str], *, has_value: bool, conflict: bool = False) -> str:
    """语义完整度：CONFLICT > UNKNOWN > PARTIAL > COMPLETE。"""
    if conflict:
        return STATUS_CONFLICT
    if not has_value:
        return STATUS_UNKNOWN
    if any(code in issues for code in ("MISSING_DATUM", "DATUM_UNREADABLE",
                                       "DATUM_REFERENCE_UNVERIFIED",
                                       "TOLERANCE_VALUE_UNREADABLE", "UNIT_UNKNOWN",
                                       "TOLERANCE_UNREADABLE", "TOLERANCE_CONFLICT",
                                       "DIMENSION_TYPE_HYPOTHESIS",
                                       "DIMENSION_TYPE_UNKNOWN")):
        return STATUS_PARTIAL
    return STATUS_COMPLETE
