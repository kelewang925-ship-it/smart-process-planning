"""S3.3 规则包单测：语义规范化不允许"默认值冒充事实"。

覆盖的 6 类历史缺陷（AUD-08）：
1. 非语义尺寸不许默认 LINEAR_DIMENSION / mm；
2. 粗糙度不许默认 Ra / µm，只记录原始槽位；
3. 形状公差无基准不许判 MISSING_DATUM；
4. 上下偏差与绝对极限严格分开，0 与 null 不混；
5. 多类几何量同时吻合时不许挑一个当结论；
6. 基准"读不到 / 确实没标 / 无法确认"三态分开。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.semantics import rules  # noqa: E402


def test_form_tolerance_never_missing_datum():
    """圆度/直线度/平面度属形状公差：不需要基准，不许报 MISSING_DATUM。"""
    for sub_type in ("CIRCULARITY", "STRAIGHTNESS", "FLATNESS", "CYLINDRICITY"):
        payload = rules.normalize_geometric_tolerance(
            zone_form_raw="圆环面定义曲面", zone_value=0.03, zone_form="TOROIDAL_SURFACE_ZONE",
            material_condition="RFS", material_condition_raw="无修改器", sub_type=sub_type,
            datums=[], datums_read_state=rules.DATUM_READ_OK)
        assert payload["datum"]["status"] == "NOT_APPLICABLE", sub_type
        assert "MISSING_DATUM" not in payload["issues"], sub_type


def test_location_tolerance_missing_datum_only_when_read_verified():
    """同心度需要基准：只有"接口读成功且确实空"才是 MISSING_DATUM。"""
    gone = rules.normalize_geometric_tolerance(
        zone_form_raw="圆柱定义包络体", zone_value=0.05, zone_form="CYLINDRICAL_ZONE",
        material_condition="RFS", material_condition_raw="无修改器",
        sub_type="CONCENTRICITY", datums=[], datums_read_state=rules.DATUM_READ_OK)
    assert gone["datum"]["status"] == "MISSING_DATUM"
    assert gone["datum"]["blocking"] is True

    failed = rules.normalize_geometric_tolerance(
        zone_form_raw="圆柱定义包络体", zone_value=0.05, zone_form="CYLINDRICAL_ZONE",
        material_condition="RFS", material_condition_raw="无修改器",
        sub_type="CONCENTRICITY", datums=[], datums_read_state=rules.DATUM_READ_FAILED,
        datums_read_error="reference_frame 接口失败 40 次")
    assert failed["datum"]["status"] == "UNREADABLE"
    assert failed["datum"]["blocking"] is False
    assert "MISSING_DATUM" not in failed["issues"]

    unknown = rules.normalize_geometric_tolerance(
        zone_form_raw="圆柱定义包络体", zone_value=0.05, zone_form="CYLINDRICAL_ZONE",
        material_condition="RFS", material_condition_raw="无修改器",
        sub_type="CONCENTRICITY", datums=[], datums_read_state=rules.DATUM_READ_UNKNOWN)
    assert unknown["datum"]["status"] == "UNVERIFIED"
    assert unknown["datum"]["blocking"] is False
    assert "DATUM_REFERENCE_UNVERIFIED" in unknown["issues"]


def test_datum_satisfied_when_present():
    payload = rules.evaluate_datum("CONCENTRICITY", ["A", "B"],
                                   read_state=rules.DATUM_READ_OK)
    assert payload["status"] == "SATISFIED"
    assert payload["datums"] == ["A", "B"]


def test_profile_tolerance_datum_is_optional():
    absent = rules.evaluate_datum("PROFILE_OF_SURFACE", [], read_state=rules.DATUM_READ_OK)
    assert absent["status"] == "OPTIONAL_ABSENT"
    assert absent["blocking"] is False


def test_unknown_gt_type_is_not_guessed():
    payload = rules.evaluate_datum("SOMETHING_NEW", [], read_state=rules.DATUM_READ_OK)
    assert payload["requirement"] == rules.DATUM_UNKNOWN
    assert payload["status"] == "UNKNOWN"


def test_deviation_vs_absolute_limit():
    deviation = rules.normalize_tolerance(nominal=1.7, lower=0.0, upper=0.14, specified=True)
    assert deviation["representation"] == rules.DEVIATION
    assert deviation["upperDeviation"] == 0.14
    assert deviation["upperLimit"] is None
    assert deviation["maxLimit"] == pytest.approx(1.84)

    absolute = rules.normalize_tolerance(nominal=60.0, lower=59.9, upper=60.1, specified=True)
    assert absolute["representation"] == rules.ABSOLUTE_LIMIT
    assert absolute["lowerLimit"] == 59.9
    assert absolute["upperDeviation"] is None


def test_zero_deviation_is_not_null():
    payload = rules.normalize_tolerance(nominal=4.0, lower=0.0, upper=0.15, specified=True)
    assert payload["lowerDeviation"] == 0.0
    assert payload["lowerDeviation"] is not None
    assert payload["minLimit"] == pytest.approx(4.0)


def test_unspecified_tolerance_is_not_filled():
    payload = rules.normalize_tolerance(nominal=15.0, lower=None, upper=None, specified=False)
    assert payload["status"] == "NOT_SPECIFIED"
    assert payload["toleranceWidth"] is None
    assert "一般公差" in payload["note"]


def test_roughness_never_defaults_to_ra():
    payload = rules.normalize_roughness(slots=["1.6"], applicability=2, obtention=1)
    assert payload["value"] == pytest.approx(1.6)
    assert payload["parameter"] == "UNKNOWN"
    assert payload["parameterStatus"] == "UNREADABLE"
    assert payload["unit"] is None
    assert payload["unitStatus"] == rules.UNIT_UNKNOWN


def test_roughness_unreadable_value():
    payload = rules.normalize_roughness(slots=["Rz"], applicability=None, obtention=None)
    assert payload["value"] is None
    assert payload["status"] == "NOT_SPECIFIED"


def test_dimension_type_unknown_without_evidence():
    payload = rules.classify_dimension(nominal=15.0, targets=[])
    assert payload["type"] == rules.UNKNOWN
    assert payload["status"] == rules.TYPE_UNKNOWN
    assert payload["unit"] is None and payload["unitStatus"] == rules.UNIT_UNKNOWN
    assert {item["type"] for item in payload["hypotheses"]} == {rules.DIAMETER, rules.RADIUS, rules.LENGTH}


def test_dimension_type_confirmed_by_single_kind_of_evidence():
    """单一类型 + **已验证几何**证据 → 确认。

    S4.0 起证据必须带 `evidence` 级别：无标记的目标一律按候选推断处理
    （见 `test_unlabelled_target_is_treated_as_candidate_inference`），
    这条用例相应补上 VERIFIED_GEOMETRY，语义没有放宽。
    """
    payload = rules.classify_dimension(
        nominal=44.5,
        targets=[{"diameterMm": 44.5, "geometryId": "S001-F000027",
                  "evidence": rules.EVIDENCE_VERIFIED_GEOMETRY}])
    assert payload["type"] == rules.DIAMETER
    assert payload["status"] == rules.TYPE_CONFIRMED
    assert payload["evidenceStatus"] == rules.EVIDENCE_VERIFIED_GEOMETRY


def test_unlabelled_target_is_treated_as_candidate_inference():
    """没有证据级别标注的几何目标 = 候选推断，不得确认（S4.0 安全默认）。"""
    payload = rules.classify_dimension(nominal=44.5,
                                       targets=[{"diameterMm": 44.5, "geometryId": "S001-F000027"}])
    assert payload["type"] == rules.UNKNOWN
    assert payload["status"] == rules.TYPE_HYPOTHESIS
    assert payload["evidenceStatus"] == rules.EVIDENCE_CANDIDATE


def test_dimension_type_ambiguous_evidence_is_not_confirmed():
    """长度 4.0 既可能是直径也可能是两平面间距：不许按优先级挑一个。"""
    payload = rules.classify_dimension(
        nominal=4.0,
        targets=[{"diameterMm": 4.0, "geometryId": "S001-F000001"},
                 {"gapMm": 4.0, "geometryIds": ["S001-F000071", "S001-F000076"]}])
    assert payload["type"] == rules.UNKNOWN
    assert payload["status"] == rules.TYPE_HYPOTHESIS
    assert {item["type"] for item in payload["hypotheses"]} == {rules.DIAMETER, rules.LENGTH}


def test_dimension_unit_inferred_not_confirmed():
    payload = rules.classify_dimension(
        nominal=44.5, targets=[{"diameterMm": 44.5}], unit="mm",
        unit_source="零件设计参数长度单位", unit_status=rules.UNIT_INFERRED)
    assert payload["unit"] == "mm"
    assert payload["unitStatus"] == rules.UNIT_INFERRED


def test_semantic_status_levels():
    assert rules.semantic_status([], has_value=True) == rules.STATUS_COMPLETE
    assert rules.semantic_status(["UNIT_UNKNOWN"], has_value=True) == rules.STATUS_PARTIAL
    assert rules.semantic_status([], has_value=False) == rules.STATUS_UNKNOWN
    assert rules.semantic_status([], has_value=True, conflict=True) == rules.STATUS_CONFLICT


def test_enterprise_rule_can_override_default():
    enterprise = {"datumRules": {"CIRCULARITY": rules.DATUM_REQUIRED}}
    payload = rules.evaluate_datum("CIRCULARITY", [], enterprise=enterprise,
                                   read_state=rules.DATUM_READ_OK)
    assert payload["requirement"] == rules.DATUM_REQUIRED
    assert payload["status"] == "MISSING_DATUM"
    assert payload["rule"].startswith("ENTERPRISE:")
