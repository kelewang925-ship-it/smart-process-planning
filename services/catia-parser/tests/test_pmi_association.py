"""S3.4 PMI 关联单测：候选集合必须"可解释、不越权确认"。

对应硬约束：
1. 特征级 label ≠ 制造归属；
2. 未知尺寸类型并列候选，不自动定类；
3. 基体级作用域（旋转体.1）永远不许升到 VERIFIED / HIGH_CONFIDENCE；
4. 中文本地化特征名与英文构造链必须能互相解析，否则作用域会筛成空。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.fusion import pmi_association as pa  # noqa: E402

MAPPED = {"nativeFaceId": "NF-1", "status": "VERIFIED", "relation": "ONE_TO_ONE",
          "geometryIds": ["S001-F000001"]}


def face(nid, *, chain, radius=None, plane=None, plane_origin=None, catia_type="Face"):
    item = {"nativeFaceId": nid, "catiaType": catia_type, "featureChain": list(chain),
            "areaMm2": 10.0}
    if radius is not None:
        item["radiusMm"] = radius
    if plane:
        item["plane"] = {"normal": plane, "originMm": plane_origin or [0.0, 0.0, 0.0]}
    return item


def annotation(nid, native_type, *, refs, fields=None):
    return {"id": nid, "type": native_type, "name": nid,
            "geometryRefs": [{"feature": feature, "body": "零件几何体", "element": "面"}
                             for feature in refs],
            "fields": fields or {}}


def mapping(rows):
    return {"mappings": rows, "digest": "x"}


def test_canonical_feature_translates_localized_names():
    assert pa.canonical_feature("圆形阵列.2")["key"] == "CircPattern.2"
    assert pa.canonical_feature("凹槽.2")["key"] == "Pocket.2"
    assert pa.canonical_feature("倒圆角.9")["key"] == "EdgeFillet.9"
    assert pa.canonical_feature("旋转体.1")["key"] == "Shaft.1"
    assert pa.canonical_feature("CircPattern.2_ResultOUT")["key"] == "CircPattern.2"
    assert pa.canonical_feature("EdgeFillet.22_ResultOUT;0-1")["key"] == "EdgeFillet.22"
    assert pa.canonical_feature("Chamfer.4_ResultOUT")["key"] == "Chamfer.4"


def test_scope_marks_base_feature_as_broad():
    scope = pa.scope_features(annotation("A", "FTA_Roughness", refs=["旋转体.1"]))
    assert scope["specificity"] == "BROAD"
    assert scope["canonicalFeatures"] == ["Shaft.1"]
    assert scope["specific"] == []


def test_scope_marks_pattern_feature_as_specific():
    scope = pa.scope_features(annotation("A", "FTA_NonSemanticDimension", refs=["圆形阵列.2"]))
    assert scope["specificity"] == "SPECIFIC"
    assert scope["specific"] == ["CircPattern.2"]


def test_scoped_faces_uses_union_of_referenced_features():
    """尺寸常同时引用 圆形阵列.2 与 旋转体.1，丢掉基体侧会得出"没有吻合几何"的假结论。"""
    faces = [face("NF-1", chain=["Shaft.1", "Sketch.1"]),
             face("NF-2", chain=["CircPattern.2_ResultOUT", "Pocket.2"]),
             face("NF-3", chain=["EdgeFillet.3_ResultOUT"])]
    scope = pa.scope_features(annotation("A", "FTA_NonSemanticDimension",
                                         refs=["圆形阵列.2", "旋转体.1"]))
    selected = pa.scoped_faces(faces, scope)
    assert {item["nativeFaceId"] for item in selected} == {"NF-1", "NF-2"}


def test_broad_scope_never_confirms_attachment():
    """基体级作用域即使"唯一候选"也只能是 CANDIDATE。"""
    faces = [face("NF-1", chain=["Shaft.1"], radius=22.25, catia_type="CylindricalFace")]
    rows = pa.associate(
        annotation("A", "FTA_NonSemanticDimension", refs=["旋转体.1"],
                   fields={"dimension_limit": {"nominalValue": 44.5}}),
        faces, mapping([MAPPED]))
    assert rows["candidates"], "应该有候选"
    assert rows["status"] == pa.STATUS_CANDIDATE
    assert rows["candidateSetUsable"] is False
    assert any("基体级" in reason for reason in rows["reasons"])


def test_specific_scope_single_face_can_verify():
    faces = [face("NF-1", chain=["EdgeFillet.9_ResultOUT"], catia_type="Face")]
    rows = pa.associate(
        annotation("A", "FTA_Roughness", refs=["倒圆角.9"]),
        faces, mapping([MAPPED]))
    assert rows["status"] == pa.STATUS_VERIFIED
    assert rows["candidateSetUsable"] is True


def test_unknown_dimension_type_keeps_all_hypotheses():
    """公称 4.0 既是孔直径又是两平面间距时必须并列，且不确认。"""
    faces = [
        face("NF-1", chain=["Shaft.1"], radius=2.0, catia_type="CylindricalFace"),
        face("NF-2", chain=["Shaft.1"], plane=[0.0, 1.0, 0.0], plane_origin=[0.0, 0.0, 0.0],
             catia_type="PlanarFace"),
        face("NF-3", chain=["Shaft.1"], plane=[0.0, 1.0, 0.0], plane_origin=[0.0, 4.0, 0.0],
             catia_type="PlanarFace"),
    ]
    rows = pa.associate(
        annotation("A", "FTA_NonSemanticDimension", refs=["旋转体.1"],
                   fields={"dimension_limit": {"nominalValue": 4.0}}),
        faces, mapping([MAPPED]))
    assert rows["typeAmbiguity"] is True
    assert rows["status"] == pa.STATUS_CANDIDATE
    assert {item["assumption"] for item in rows["candidates"]} == {pa.DIAMETER, pa.LENGTH}


def test_text_annotation_has_no_geometry_target():
    rows = pa.associate(annotation("A", "FTA_Text", refs=["旋转体.1"],
                                   fields={"text": {"text": "热处理"}}),
                        [face("NF-1", chain=["Shaft.1"])], None)
    assert rows["status"] == pa.STATUS_UNRESOLVED
    assert rows["candidates"] == []


def test_geometric_tolerance_filters_by_kind():
    faces = [face("NF-1", chain=["Shaft.1"], radius=10.0, catia_type="CylindricalFace"),
             face("NF-2", chain=["Shaft.1"], plane=[0.0, 0.0, 1.0], catia_type="PlanarFace")]
    rows = pa.associate(
        annotation("A", "FTA_Circularity", refs=["旋转体.1"],
                   fields={"tolerance_zone": {"form": "圆环面定义曲面", "value": 0.03}}),
        faces, mapping([MAPPED]))
    chosen = {item for candidate in rows["candidates"] for item in candidate["nativeFaceIds"]}
    assert chosen == {"NF-1"}, "圆度只应落在回转面上"


def test_hole_radius_zero_is_not_treated_as_match():
    faces = [face("NF-1", chain=["Shaft.1"], catia_type="CylindricalFace")]
    rows = pa.associate(
        annotation("A", "FTA_NonSemanticDimension", refs=["旋转体.1"],
                   fields={"dimension_limit": {"nominalValue": 0.0}}),
        faces, mapping([MAPPED]))
    assert rows["candidates"] == [], "缺失半径不能被当成半径 0"


def test_candidate_does_not_bind_geometry_when_mapping_unverified():
    faces = [face("NF-1", chain=["Shaft.1"], radius=22.25, catia_type="CylindricalFace")]
    unverified = mapping([{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                           "relation": "NONE", "geometryIds": []}])
    rows = pa.associate(
        annotation("A", "FTA_NonSemanticDimension", refs=["旋转体.1"],
                   fields={"dimension_limit": {"nominalValue": 44.5}}),
        faces, unverified)
    assert rows["candidates"][0]["geometryIds"] == []
    assert rows["status"] == pa.STATUS_CANDIDATE


def test_association_digest_is_order_independent():
    rows = [
        {"nativeId": "A", "status": "CANDIDATE",
         "candidates": [{"nativeFaceIds": ["NF-1", "NF-2"]}]},
        {"nativeId": "B", "status": "UNRESOLVED", "candidates": []},
    ]
    forward = pa.association_digest({"rows": rows})
    backward = pa.association_digest({"rows": list(reversed(rows))})
    assert forward == backward


def test_manual_confirmation_keeps_algorithm_verdict():
    rows = pa.associate(annotation("A", "FTA_Roughness", refs=["倒圆角.9"]),
                        [face("NF-1", chain=["EdgeFillet.9_ResultOUT"])],
                        mapping([MAPPED]))
    payload = {"byNativeId": {"A": rows}, "rows": [rows]}
    pa.confirm(payload, "A", ["NF-1"], reviewer="engineer", reason="图纸核对")
    assert rows["status"] == pa.STATUS_MANUAL
    assert rows["algorithmVerdict"]["status"] == pa.STATUS_VERIFIED
    assert rows["manual"]["nativeFaceIds"] == ["NF-1"]


@pytest.mark.parametrize("native_type,expected", [
    ("FTA_Concentricity", "CONCENTRICITY"),
    ("FTA_CircularRunOut", "CIRCULAR_RUNOUT"),
    ("FTA_TotalRunOut", "TOTAL_RUNOUT"),
    ("FTA_ProfileOfSurface", "PROFILE_OF_SURFACE"),
    ("FTA_UnknownFutureType", "UNKNOWN"),
])
def test_sub_type_mapping(native_type, expected):
    assert pa._sub_type(native_type) == expected
