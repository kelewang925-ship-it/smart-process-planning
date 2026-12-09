"""S3.2 跨引擎映射场景测试（S3.5 要求的 10 类真值场景中的几何部分）。

这些用例是**脚本化的人工核对**：每个场景都在夹具里写清"正确答案为什么是它"，
断言的是"不绑定的理由"和"绑定所需的独立证据"，而不是"匹配率高"。
禁止用"选了第一个面"或"批量确认"作为通过条件。
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.fusion import geometry_mapping as gm  # noqa: E402


def native(nid, catia_type="PlanarFace", *, area, centroid, perimeter=None, radius=None,
           normal=None, axis=None, chain=None):
    face = {"nativeFaceId": nid, "catiaType": catia_type, "areaMm2": area,
            "centroidMm": list(centroid), "featureChain": list(chain or [])}
    if perimeter is not None:
        face["perimeterMm"] = perimeter
    if radius is not None:
        face["radiusMm"] = radius
    if normal is not None:
        face["plane"] = {"normal": list(normal), "originMm": list(centroid),
                         "uDir": [1.0, 0.0, 0.0], "vDir": [0.0, 1.0, 0.0]}
    if axis is not None:
        face["axis"] = {"dir": list(axis)}
    return face


def record(gid, kind, *, area, centroid, perimeter=None, radius=None, normal=None,
           axis_dir=None, neighbours=None):
    item = {"geometryId": gid, "kind": kind, "areaMm2": area, "centroidMm": list(centroid),
            "neighbourGeometryIds": list(neighbours or [])}
    if perimeter is not None:
        item["perimeterMm"] = perimeter
    if radius is not None:
        item["radiusMm"] = radius
        item["diameterMm"] = radius * 2
    if normal is not None:
        item["normal"] = list(normal)
    if axis_dir is not None:
        item["axisDir"] = list(axis_dir)
    return item


def anchors():
    """四个面积互不相同、两侧位置的锚定面：用于把坐标系判成 SAME_FRAME。"""
    faces, records = [], []
    for index, (area, point) in enumerate(
            [(100.0, (0.0, 0.0, 0.0)), (200.0, (0.0, 20.0, 0.0)),
             (300.0, (0.0, 40.0, 0.0)), (400.0, (0.0, 60.0, 0.0))], start=1):
        faces.append(native(f"NF-A{index}", area=area, centroid=point, perimeter=40.0,
                            normal=[0.0, 1.0, 0.0]))
        records.append(record(f"S001-F{index:06d}", "plane", area=area, centroid=point,
                              perimeter=40.0, normal=[0.0, 1.0, 0.0]))
    return faces, records


def run(faces, records):
    return gm.map_geometry({"faces": faces}, {"faces": records})


def row(payload, native_id):
    return next(item for item in payload["mappings"] if item["nativeFaceId"] == native_id)


def test_frame_check_requires_real_position_agreement():
    faces, records = anchors()
    frame = gm.frame_check(faces, records)
    assert frame["frame"] == "SAME_FRAME"
    assert frame["positionEvidenceAllowed"] is True

    shifted = [dict(item, centroidMm=[item["centroidMm"][0] + 30.0, item["centroidMm"][1],
                                      item["centroidMm"][2]]) for item in records]
    broken = gm.frame_check(faces, shifted)
    assert broken["frame"] == "FRAME_MISMATCH"
    assert broken["positionEvidenceAllowed"] is False


def test_scenario_same_area_different_position_is_not_bound():
    """场景 1：面积完全一致但位置相反 —— 坐标系已验证，属矛盾证据，只能给候选。"""
    faces, records = anchors()
    faces.append(native("NF-B1", area=50.0, centroid=(0.0, 100.0, 0.0), perimeter=30.0,
                        normal=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000100", "plane", area=50.0, centroid=(0.0, 180.0, 0.0),
                          perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    item = row(payload, "NF-B1")
    assert item["status"] == gm.STATUS_CANDIDATE
    assert item["geometryIds"] == []
    assert any("矛盾证据" in reason for reason in item["reasons"])


def test_scenario_same_diameter_different_axis_segment():
    """场景 2：同径不同轴段 —— 直径相同不足以绑定，必须靠位置分开。"""
    faces, records = anchors()
    faces.append(native("NF-C1", "CylindricalFace", area=471.24, centroid=(0.0, 10.0, 0.0),
                        perimeter=94.25, radius=7.5, axis=[0.0, 1.0, 0.0]))
    faces.append(native("NF-C2", "CylindricalFace", area=471.24, centroid=(0.0, 90.0, 0.0),
                        perimeter=94.25, radius=7.5, axis=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000110", "cylinder", area=471.24, centroid=(0.0, 10.0, 0.0),
                          perimeter=94.25, radius=7.5, axis_dir=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000111", "cylinder", area=471.24, centroid=(0.0, 90.0, 0.0),
                          perimeter=94.25, radius=7.5, axis_dir=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    first, second = row(payload, "NF-C1"), row(payload, "NF-C2")
    assert first["geometryIds"] == ["S001-F000110"], first["reasons"]
    assert second["geometryIds"] == ["S001-F000111"], second["reasons"]
    assert first["status"] == second["status"] == gm.STATUS_VERIFIED


def test_scenario_periodic_face_split_into_equal_halves():
    """场景 3a：整周圆柱被剖成两个等面积半柱面 —— 面积和 + 共享边 + 加权形心。"""
    faces, records = anchors()
    faces.append(native("NF-D1", "CylindricalFace", area=628.32, centroid=(0.0, 50.0, 0.0),
                        perimeter=219.91, radius=10.0, axis=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000120", "cylinder", area=314.16, centroid=(0.0, 50.0, -20 / math.pi),
                          perimeter=110.0, radius=10.0, axis_dir=[0.0, 1.0, 0.0],
                          neighbours=["S001-F000121"]))
    records.append(record("S001-F000121", "cylinder", area=314.16, centroid=(0.0, 50.0, 20 / math.pi),
                          perimeter=109.91, radius=10.0, axis_dir=[0.0, 1.0, 0.0],
                          neighbours=["S001-F000120"]))
    half_period = 10 * math.pi
    period = 2 * half_period
    for face, bounds in zip((faces[-1], *records[-2:]),
                            ((0, 0, period, 10), (0, 0, half_period, 10), (half_period, 0, period, 10))):
        face["trimRegion"] = {"kind": "RECTANGULAR_MM", "chartKey": "cyl-axis-y-unwrapped",
                              "frame": {"originMm": [0, 45, 0], "uDir": [1, 0, 0], "vDir": [0, 1, 0]},
                              "bounds": bounds}
    faces[-1]["axisPointMm"] = [0, 0, 0]
    for piece in records[-2:]:
        piece["axisPoint"] = [0, 0, 0]
    payload = run(faces, records)
    item = row(payload, "NF-D1")
    assert item["relation"] == "ONE_TO_MANY"
    assert set(item["geometryIds"]) == {"S001-F000120", "S001-F000121"}
    assert item["status"] == gm.STATUS_HIGH


def test_scenario_periodic_face_split_into_unequal_pieces():
    """场景 3b：被孔切断的锥面剖成 10.21 + 4.05 两块。

    算术平均会偏出数毫米（→误判"面积凑巧相加"），必须按面积加权。
    """
    faces, records = anchors()
    faces.append(native("NF-E1", "Face", area=14.2538, centroid=(-12.28, 0.25, -12.28),
                        perimeter=50.55))
    records.append(record("S001-F000093", "bspline", area=10.2055, centroid=(-14.887, 0.251, -10.139),
                          perimeter=44.0, neighbours=["S001-F000162"]))
    records.append(record("S001-F000162", "bspline", area=4.0483, centroid=(-5.716, 0.251, -17.692),
                          perimeter=6.5, neighbours=["S001-F000093"]))
    weighted = [(10.2055 * -14.887 + 4.0483 * -5.716) / 14.2538,
                (10.2055 * 0.251 + 4.0483 * 0.251) / 14.2538,
                (10.2055 * -10.139 + 4.0483 * -17.692) / 14.2538]
    unweighted = [(-14.887 + -5.716) / 2, 0.251, (-10.139 + -17.692) / 2]
    assert max(abs(a - b) for a, b in zip(weighted, (-12.28, 0.25, -12.28))) < 0.01
    assert max(abs(a - b) for a, b in zip(unweighted, (-12.28, 0.25, -12.28))) > 1.5

    payload = run(faces, records)
    item = row(payload, "NF-E1")
    assert not item["geometryIds"], item["reasons"]
    assert set(item["candidateGeometryIds"]) == {"S001-F000093", "S001-F000162"}
    assert item["splitCandidates"][0]["positionOk"] is True
    assert item["splitCandidates"][0]["trimCoverage"]["status"] == "UNVERIFIED"


def test_split_shared_edge_area_and_centroid_do_not_exclude_overlap_or_outside():
    faces, records = anchors()
    faces.append(native("NF-TRIM", area=50, centroid=(0, 100, 0), normal=(0, 1, 0)))
    pieces = ["S001-F000128", "S001-F000129"]
    records.extend(record(part, "plane", area=25, centroid=(0, 100, 0), normal=(0, 1, 0),
                          neighbours=[other]) for part, other in (pieces, pieces[::-1]))
    for face, bounds in zip((faces[-1], *records[-2:]), ((0, 0, 10, 5), (0, 0, 5, 5), (4, 0, 9, 5))):
        face["trimRegion"] = {"kind": "RECTANGULAR_MM", "chartKey": "plane-y100", "bounds": bounds,
                              "frame": {"originMm": [-5, 100, -2.5], "uDir": [1, 0, 0], "vDir": [0, 0, 1]}}
    overlap = row(run(faces, records), "NF-TRIM")
    assert not overlap["geometryIds"]
    assert overlap["splitCandidates"][0]["trimCoverage"]["status"] == "CONFLICT"
    records[-1]["trimRegion"]["bounds"] = (6, 0, 11, 5)
    outside = row(run(faces, records), "NF-TRIM")
    assert not outside["geometryIds"]
    assert outside["splitCandidates"][0]["trimCoverage"]["status"] == "CONFLICT"
    claimed = {"mappings": [{**outside, "status": gm.STATUS_HIGH, "geometryIds": pieces}]}
    assert not gm.audit(claimed, {"faces": faces}, {"faces": records})["checks"]["SPLIT_TRIM_COVERAGE"]["ok"]
    records[-1]["trimRegion"]["bounds"] = (5, 0, 10, 5)
    false_disjoint = row(run(faces, records), "NF-TRIM")
    assert not false_disjoint["geometryIds"]
    assert false_disjoint["splitCandidates"][0]["trimCoverage"]["reason"] == "TRIM_CENTROID_MISMATCH"
    records[-2]["centroidMm"] = [-2.5, 100, 0]
    records[-1]["centroidMm"] = [2.5, 100, 0]
    real_disjoint = row(run(faces, records), "NF-TRIM")
    assert set(real_disjoint["geometryIds"]) == set(pieces)


def test_scenario_axial_hole_versus_radial_hole():
    """场景 4：径向孔与轴向孔同径同面积 —— 只能用轴向区分。"""
    faces, records = anchors()
    faces.append(native("NF-F1", "CylindricalFace", area=94.25, centroid=(0.0, 30.0, 0.0),
                        perimeter=75.4, radius=3.0, axis=[1.0, 0.0, 0.0]))
    faces.append(native("NF-F2", "CylindricalFace", area=94.25, centroid=(0.0, 30.0, 0.0),
                        perimeter=75.4, radius=3.0, axis=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000130", "cylinder", area=94.25, centroid=(0.0, 30.0, 0.0),
                          perimeter=75.4, radius=3.0, axis_dir=[1.0, 0.0, 0.0]))
    records.append(record("S001-F000131", "cylinder", area=94.25, centroid=(0.0, 30.0, 0.0),
                          perimeter=75.4, radius=3.0, axis_dir=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    radial, axial = row(payload, "NF-F1"), row(payload, "NF-F2")
    assert radial["geometryIds"] == ["S001-F000130"]
    assert axial["geometryIds"] == ["S001-F000131"]


def test_scenario_identical_faces_are_ambiguous_not_verified():
    """两个候选在所有量上都一致（重复面/镜像面）时必须是 AMBIGUOUS。"""
    faces, records = anchors()
    faces.append(native("NF-G1", "CylindricalFace", area=94.25, centroid=(0.0, 30.0, 0.0),
                        perimeter=75.4, radius=3.0, axis=[0.0, 1.0, 0.0]))
    for gid in ("S001-F000140", "S001-F000141"):
        records.append(record(gid, "cylinder", area=94.25, centroid=(0.0, 30.0, 0.0),
                              perimeter=75.4, radius=3.0, axis_dir=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    item = row(payload, "NF-G1")
    assert item["status"] == gm.STATUS_AMBIGUOUS
    assert item["geometryIds"] == []


def test_scenario_face_order_change_keeps_identity():
    """场景 6：规范侧面顺序整体打乱，映射结论与摘要必须完全不变。"""
    faces, records = anchors()
    faces.append(native("NF-H1", "CylindricalFace", area=471.24, centroid=(0.0, 10.0, 0.0),
                        perimeter=94.25, radius=7.5, axis=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000150", "cylinder", area=471.24, centroid=(0.0, 10.0, 0.0),
                          perimeter=94.25, radius=7.5, axis_dir=[0.0, 1.0, 0.0]))
    straight = run(faces, records)
    shuffled = run(faces, list(reversed(records)))
    assert gm.mapping_digest(straight) == gm.mapping_digest(shuffled)
    assert row(straight, "NF-H1")["geometryIds"] == row(shuffled, "NF-H1")["geometryIds"]


def test_scenario_tiny_face_is_not_excluded_by_area_threshold():
    """场景 7：0.02 mm² 的倒角面不能被"固定面积阈值"排除。"""
    faces, records = anchors()
    faces.append(native("NF-I1", "Face", area=0.019602, centroid=(-15.95, 3.84, 1.95),
                        perimeter=1.0215))
    records.append(record("S001-F000160", "bspline", area=0.019594,
                          centroid=(-15.951, 3.839, 1.945), perimeter=1.0215))
    payload = run(faces, records)
    item = row(payload, "NF-I1")
    assert item["candidateCount"] >= 1
    assert item["geometryIds"] == ["S001-F000160"]


def test_scenario_duplicate_claim_becomes_conflict():
    """场景 10a：两个原生面认领同一规范面（重复面）必须降级为 CONFLICT。"""
    faces, records = anchors()
    for nid in ("NF-J1", "NF-J2"):
        faces.append(native(nid, area=50.0, centroid=(0.0, 100.0, 0.0), perimeter=30.0,
                            normal=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000170", "plane", area=50.0, centroid=(0.0, 100.0, 0.0),
                          perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    assert payload["summary"]["conflict"] == 2
    assert payload["conflicts"][0]["code"] == "DUPLICATE_CLAIM"
    assert not [item for item in payload["mappings"] if item["status"] == gm.STATUS_VERIFIED
                and item["geometryIds"] == ["S001-F000170"]]


def test_scenario_missing_counterpart_is_unresolved_without_forced_match():
    """场景 10b：规范侧根本没有对应面时不能强行绑定。"""
    faces, records = anchors()
    faces.append(native("NF-K1", "PlanarFace", area=12.3456, centroid=(0.0, 0.0, 55.0),
                        perimeter=14.2, normal=[0.0, 0.0, 1.0]))
    payload = run(faces, records)
    item = row(payload, "NF-K1")
    assert item["status"] == gm.STATUS_UNRESOLVED
    assert item["geometryIds"] == []
    assert "面积" in item["reasons"][0]


def test_verified_requires_three_independent_quantities():
    """面积 + 位置 + 第二类独立量：缺第二类只能 HIGH，不许 VERIFIED。"""
    faces, records = anchors()
    faces.append(native("NF-L1", "Face", area=8.0, centroid=(1.0, 2.0, 3.0)))
    records.append(record("S001-F000180", "other", area=8.0, centroid=(1.0, 2.0, 3.0)))
    payload = run(faces, records)
    item = row(payload, "NF-L1")
    assert item["status"] == gm.STATUS_HIGH
    assert item["geometryIds"] == []


def test_audit_detects_area_ledger_mismatch():
    """复核必须能发现"面积总账不平"，否则覆盖率就是自说自话。"""
    faces, records = anchors()
    faces.append(native("NF-M1", "PlanarFace", area=50.0, centroid=(0.0, 100.0, 0.0),
                        perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000190", "plane", area=50.0, centroid=(0.0, 100.0, 0.0),
                          perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    payload["audit"] = gm.audit(payload, {"faces": faces}, {"faces": records})
    assert payload["audit"]["passed"] is True

    payload["mappings"][0]["geometryIds"] = []
    payload["audit"] = gm.audit(payload, {"faces": faces}, {"faces": records})
    assert payload["audit"]["passed"] is False
    codes = {issue["check"] for issue in payload["audit"]["issues"]}
    assert "NOT_BOUND" in codes
    assert "AREA_LEDGER" in codes


def test_manual_confirmation_keeps_algorithm_verdict():
    faces, records = anchors()
    faces.append(native("NF-N1", "PlanarFace", area=50.0, centroid=(0.0, 100.0, 0.0),
                        perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000200", "plane", area=50.0, centroid=(0.0, 100.0, 0.0),
                          perimeter=30.0, normal=[0.0, 1.0, 0.0]))
    payload = run(faces, records)
    gm.apply_manual(payload, "NF-N1", ["S001-F000200"], reviewer="engineer", reason="图纸核对")
    item = row(payload, "NF-N1")
    assert item["status"] == gm.STATUS_MANUAL
    assert item["manual"]["reviewer"] == "engineer"
    assert item["algorithmVerdict"]["status"] in (gm.STATUS_VERIFIED, gm.STATUS_HIGH,
                                                  gm.STATUS_CANDIDATE)


@pytest.mark.parametrize("catia_type,kinds", [
    ("PlanarFace", ("plane",)),
    ("CylindricalFace", ("cylinder",)),
    ("ConicalFace", ("cone",)),
    ("SphericalFace", ("sphere",)),
    ("ToroidalFace", ("torus",)),
])
def test_native_kind_mapping(catia_type, kinds):
    assert gm.native_kind({"catiaType": catia_type}) == kinds
