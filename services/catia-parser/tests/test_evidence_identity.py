"""S3.5 数据身份、双 Hash 与证据完整性测试。

要点：
1. 完整性 Hash 与语义 Hash 必须**各自独立**有效，不能互相替代；
2. 语义 Hash 对集合字段规范化、对有序语义（基准顺序/上下偏差）保序；
3. 零件作用域必须能区分同名不同版本；
4. 复制/重解析的完整性校验只允许 MATCH / MISMATCH / UNKNOWN，不允许"看起来对"。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.fusion import identity  # noqa: E402
from app.semantics import builder, rules  # noqa: E402

PMI = {
    "annotationSets": [{"name": "标注集.1", "standard": "ISO"}],
    "interfaces": {"reference_frame": {"succeeded": 1, "failed": 0, "firstError": None}},
    "annotations": [
        {"id": "S/尺寸.1", "nativeKey": "S/尺寸.1", "name": "尺寸.1", "type": "FTA_NonSemanticDimension",
         "representation": "nonSemantic", "identityStability": "STABLE",
         "fields": {"dimension_limit": {"nominalValue": 15.0}},
         "geometryRefs": [{"feature": "旋转体.1", "body": "零件几何体", "element": "面"}]},
        {"id": "S/粗糙度.1", "nativeKey": "S/粗糙度.1", "name": "粗糙度.1", "type": "FTA_Roughness",
         "representation": "semantic", "identityStability": "STABLE",
         "fields": {"roughness": {"fields": ["1.6"], "applicability": 2, "obtention": 1}},
         "geometryRefs": [{"feature": "旋转体.1", "body": "零件几何体", "element": "面"}]},
    ],
}


def model(**overrides):
    base = {"source": {"path": "C:/p/A.CATPart", "sha256": "abc123"},
            "environment": {"catiaRelease": 20},
            "features": {"name": "A"},
            "designData": {"parameters": {"parameters": [{"unit": "mm"}]}},
            "pmi": PMI}
    base.update(overrides)
    return base


def semantic_of(pmi=None):
    return builder.build_semantics(pmi or PMI,
                                   part_parameters={"parameters": [{"unit": "mm"}]},
                                   standard="ISO")


def test_scope_distinguishes_part_versions():
    first = identity.scope_of(model())
    second = identity.scope_of(model(source={"path": "C:/p/A.CATPart", "sha256": "def456"}))
    assert first["scopeKey"] != second["scopeKey"]
    assert first["part"] == second["part"]


def test_integrity_digest_tracks_order_semantic_digest_does_not():
    """重新解析会改引用串顺序/字段顺序：完整性 Hash 变，语义 Hash 不变。"""
    forward = identity.integrity_digest(model())
    reversed_pmi = dict(PMI, annotations=list(reversed(PMI["annotations"])))
    backward = identity.integrity_digest(model(pmi=reversed_pmi))
    assert forward["parts"]["pmi"] != backward["parts"]["pmi"]
    assert forward["combined"] != backward["combined"]

    sem_forward = identity.semantic_digest(semantic_of())
    sem_backward = identity.semantic_digest(semantic_of(reversed_pmi))
    assert sem_forward["digest"] == sem_backward["digest"]


def test_integrity_digest_detects_raw_slot_change():
    tampered = dict(PMI, annotations=[
        dict(PMI["annotations"][0]),
        dict(PMI["annotations"][1], fields={"roughness": {"fields": ["1.60"]}}),
    ])
    assert identity.integrity_digest(model())["parts"]["pmi"] != \
           identity.integrity_digest(model(pmi=tampered))["parts"]["pmi"]


def test_semantic_digest_normalizes_geometry_set_order():
    payload = semantic_of()
    payload["entities"][0]["geometryFaces"] = ["S001-F000002", "S001-F000001"]
    first = identity.semantic_digest(payload)["digest"]
    payload["entities"][0]["geometryFaces"] = ["S001-F000001", "S001-F000002"]
    assert identity.semantic_digest(payload)["digest"] == first


def test_semantic_digest_keeps_datum_order():
    payload = semantic_of()
    payload["entities"][0]["datums"] = ["A", "B"]
    first = identity.semantic_digest(payload)["digest"]
    payload["entities"][0]["datums"] = ["B", "A"]
    assert identity.semantic_digest(payload)["digest"] != first


def test_semantic_digest_keeps_deviation_order_and_values():
    payload = semantic_of()
    payload["entities"][0]["tolerance"] = {"status": "SPECIFIED", "representation": "DEVIATION",
                                           "lowerDeviation": 0.0, "upperDeviation": 0.14}
    first = identity.semantic_digest(payload)["digest"]
    payload["entities"][0]["tolerance"]["upperDeviation"] = 0.15
    assert identity.semantic_digest(payload)["digest"] != first


def test_semantic_digest_changes_with_rules_version():
    payload = semantic_of()
    first = identity.semantic_digest(payload, rules_version="s3.3-r1")["digest"]
    second = identity.semantic_digest(payload, rules_version="s3.3-r2")["digest"]
    assert first != second


def test_duplicate_annotation_names_are_reported_not_merged():
    duplicated = dict(PMI, annotations=[
        PMI["annotations"][0],
        dict(PMI["annotations"][0], id="S/尺寸.1#2"),
    ])
    audit = identity.identity_audit(duplicated)
    assert audit["duplicateCount"] == 1
    assert audit["ok"] is False
    assert identity.duplicate_name_report(duplicated)[0]["name"] == "S/尺寸.1"


def test_unstable_identity_is_flagged():
    unstable = dict(PMI, annotations=[
        dict(PMI["annotations"][0], nativeKey=None, identityStability="ORDINAL")])
    audit = identity.identity_audit(unstable)
    assert audit["unstableIdentity"] == ["S/尺寸.1"]
    assert audit["ok"] is False


def test_missing_pmi_is_a_valid_state():
    """完全没有 PMI 时语义模型为空，但不报错、不伪造。"""
    payload = builder.build_semantics({"annotations": []},
                                      part_parameters={"parameters": [{"unit": "mm"}]})
    assert payload["summary"]["entities"] == 0
    assert identity.semantic_digest(payload)["entities"] == 0


def test_verify_sources_reports_unknown_instead_of_assuming_ok(tmp_path):
    part = tmp_path / "A.CATPart"
    part.write_bytes(b"part-bytes")
    result = identity.verify_sources(native_path=part, native_model={"source": {}})
    check = result["checks"][0]
    assert check["status"] == "UNKNOWN", "没有记录指纹时不能当成校验通过"
    assert result["passed"] is True, "UNKNOWN 不算不一致，但必须显式列出"
    assert result["unknown"] == ["PART"]

    mismatched = identity.verify_sources(native_path=part, native_model=model())
    assert mismatched["checks"][0]["status"] == "MISMATCH"
    assert mismatched["passed"] is False


def test_verify_sources_detects_copy_corruption(tmp_path):
    part = tmp_path / "A.CATPart"
    part.write_bytes(b"part-bytes")
    good = identity.file_digest(part)
    result = identity.verify_sources(
        native_path=part, native_model=model(source={"path": str(part), "sha256": good}))
    assert result["checks"][0]["status"] == "MATCH"

    part.write_bytes(b"part-bytez")
    broken = identity.verify_sources(
        native_path=part, native_model=model(source={"path": str(part), "sha256": good}))
    assert broken["checks"][0]["status"] == "MISMATCH"
    assert broken["passed"] is False


def test_audit_bundle_contains_both_hashes():
    payload = identity.audit_bundle(model(), semantic_of())
    assert payload["integrity"]["combined"]
    assert payload["semantic"]["digest"]
    assert payload["integrity"]["combined"] != payload["semantic"]["digest"]


def test_association_conflict_surfaces_in_semantic_status():
    association = {"candidates": [{"assumption": "DIAMETER", "nativeFaceIds": ["NF-1"],
                                   "geometryIds": ["S001-F000001"],
                                   "nativeValues": [{"diameterMm": 15.0}],
                                   "faceCount": 1, "mappingStatus": "VERIFIED"}],
                   "status": "CANDIDATE", "conflict": True}
    payload = builder.build_entities(PMI, associations={"byNativeId": {"S/尺寸.1": association}})
    entity = payload[0]
    assert "ASSOCIATION_CONFLICT" in entity["issues"]
    assert entity["semanticStatus"] == rules.STATUS_CONFLICT


def test_entities_carry_geometry_and_native_face_ids():
    association = {"candidates": [{"assumption": "DIAMETER", "nativeFaceIds": ["NF-1"],
                                   "geometryIds": ["S001-F000001"],
                                   "nativeValues": [{"diameterMm": 15.0}],
                                   "faceCount": 1, "mappingStatus": "VERIFIED"}],
                   "status": "VERIFIED"}
    payload = builder.build_entities(PMI, associations={"byNativeId": {"S/尺寸.1": association}})
    entity = payload[0]
    assert entity["geometryFaces"] == ["S001-F000001"]
    assert entity["nativeFaceIds"] == ["NF-1"]
    assert entity["dimensionType"] == rules.DIAMETER
    assert entity["dimensionTypeStatus"] == rules.TYPE_CONFIRMED
