"""S4.0 安全门禁反例测试（先复现，后修复）。

每一条用例对应审查意见里点名的一个缺陷。断言写的是**修复后应有的行为**，
因此在修复前运行必然失败——这是本文件存在的意义：证明缺陷真实存在，
而不是事后声称"已经修好了"。

覆盖：
1. 1:1 映射缺少矛盾证据否决（面积/形心/周长一致，但半径冲突仍被 VERIFIED）
2. 1:N 在坐标系未验证时用位置证据确认绑定
3. 1:N 多个等价组合直接选第一个
4. 1:N 不校验支撑曲面（半径不一致的"拼接"也算覆盖）
5. N:1 把 CANDIDATE 写进已确认几何字段，且无映射组与面积守恒
6. 尺寸类型用尚未确认的候选面产生 CONFIRMED_BY_GEOMETRY
7. 公差"读不到"与"未标注"混为一谈；比例推断被当成事实
8. PMI 层 confirmedGeometryIds 与 candidateGeometryIds 混用
9. 人工确认接口不校验几何身份/作用域/审核依据/冲突状态
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.fusion import geometry_mapping as gm  # noqa: E402
from app.fusion import pmi_association as pa  # noqa: E402
from app.semantics import builder as sb  # noqa: E402
from app.semantics import rules as sr  # noqa: E402


# ---------------------------------------------------------------------------
# 夹具
# ---------------------------------------------------------------------------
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
        face["axis"] = {"dir": list(axis), "pointsMm": [list(centroid)] * 3}
        face["axisPointMm"] = list(centroid)
    return face


def record(gid, kind, *, area, centroid, perimeter=None, radius=None, normal=None,
           axis_dir=None, axis_point=None, neighbours=None):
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
    if axis_point is not None:
        item["axisPoint"] = list(axis_point)
    return item


def anchors(kinds="plane"):
    """四个面积互不相同的锚定面：足以把坐标系判成 SAME_FRAME。"""
    faces, records = [], []
    for index, (area, point) in enumerate(
            [(10.0, (0.0, 0.0, 0.0)), (20.0, (0.0, 20.0, 0.0)),
             (30.0, (0.0, 40.0, 0.0)), (40.0, (0.0, 60.0, 0.0))], start=1):
        faces.append(native(f"NF-A{index}", area=area, centroid=point, perimeter=40.0,
                            normal=[0.0, 1.0, 0.0]))
        records.append(record(f"S001-F{index:06d}", "plane", area=area, centroid=point,
                              perimeter=40.0, normal=[0.0, 1.0, 0.0]))
    return faces, records


def map_payload(faces, records):
    return gm.map_geometry({"faces": faces}, {"faces": records})


def mapping_row(payload, native_id):
    for row in payload["mappings"]:
        if row["nativeFaceId"] == native_id:
            return row
    raise AssertionError(f"没有 {native_id} 的映射行")


# ---------------------------------------------------------------------------
# 1. 1:1 缺少矛盾证据否决
# ---------------------------------------------------------------------------
def test_one_to_one_is_vetoed_by_conflicting_radius():
    """面积/形心/周长都对，但半径 5 vs 6 —— 不能判 VERIFIED。

    这类"多数几何量凑巧一致、单一几何量明确冲突"的情形，正是审查意见点名的
    "面积、形心及某项几何量一致不代表其他参数的冲突可以忽略"。
    """
    faces, records = anchors()
    faces.append(native("NF-C1", "CylindricalFace", area=100.0, centroid=(100.0, 0.0, 0.0),
                        perimeter=40.0, radius=5.0, axis=[0.0, 0.0, 1.0]))
    records.append(record("S001-F000100", "cylinder", area=100.0, centroid=(100.0, 0.0, 0.0),
                          perimeter=40.0, radius=6.0, axis_dir=[0.0, 0.0, 1.0]))
    payload = map_payload(faces, records)
    row = mapping_row(payload, "NF-C1")
    assert row["status"] != gm.STATUS_VERIFIED, "半径冲突仍被判 VERIFIED"
    assert not row["geometryIds"], "存在矛盾证据时不得绑定"
    assert any(item.get("type") == "RADIUS" and item.get("agree") is False
               for candidate in row["candidates"] for item in candidate["evidence"]), \
        "矛盾证据必须记录在案，不能静默忽略"


def test_one_to_one_is_vetoed_by_conflicting_axis_direction():
    """轴线方向正交（dot≈0）时，面积+位置一致也不足以确认。"""
    faces, records = anchors()
    faces.append(native("NF-C2", "CylindricalFace", area=100.0, centroid=(100.0, 0.0, 0.0),
                        perimeter=40.0, radius=5.0, axis=[0.0, 0.0, 1.0]))
    records.append(record("S001-F000100", "cylinder", area=100.0, centroid=(100.0, 0.0, 0.0),
                          perimeter=40.0, radius=5.0, axis_dir=[1.0, 0.0, 0.0]))
    row = mapping_row(map_payload(faces, records), "NF-C2")
    assert row["status"] != gm.STATUS_VERIFIED
    assert not row["geometryIds"]


def test_equivalent_candidates_are_retained_for_review():
    faces, records = anchors()
    faces.append(native("NF-AMB", area=100.0, centroid=(0.0, 0.0, 100.0),
                        perimeter=40.0, normal=(0.0, 0.0, 1.0)))
    alternatives = [record(f"S001-F{index:06d}", "plane", area=100.0,
                           centroid=(0.0, 0.0, 100.0), perimeter=40.0,
                           normal=(0.0, 0.0, 1.0)) for index in range(100, 110)]
    row = mapping_row(map_payload(faces, records + alternatives), "NF-AMB")
    assert row["status"] == gm.STATUS_AMBIGUOUS
    assert not row["geometryIds"]
    assert set(row["candidateGeometryIds"]) == {item["geometryId"] for item in alternatives}
    assert {item["geometryId"] for item in alternatives} <= {item["geometryId"] for item in row["candidates"]}


def test_one_to_one_vetoes_parallel_but_offset_axes():
    faces, records = anchors()
    faces.append(native("NF-AXIS", "CylindricalFace", area=100.0, centroid=(0.0, 0.0, 100.0),
                        perimeter=40.0, radius=5.0, axis=(0.0, 0.0, 1.0)))
    records.append(record("S001-F000100", "cylinder", area=100.0, centroid=(0.0, 0.0, 100.0),
                          perimeter=40.0, radius=5.0, axis_dir=(0.0, 0.0, 1.0), axis_point=(3.0, 0.0, 100.0)))
    row = mapping_row(map_payload(faces, records), "NF-AXIS")
    assert row["status"] != gm.STATUS_VERIFIED
    assert not row["geometryIds"]
    assert any(item["type"] == "AXIS_OFFSET" for item in row["contradictions"])


# ---------------------------------------------------------------------------
# 2/3/4. 1:N 补强
# ---------------------------------------------------------------------------
def split_fixture(*, native_radius=5.0, member_radius=5.0, member_axis=(0.0, 0.0, 1.0)):
    """坐标系未验证的拆分场景：无锚定面 → frame UNVERIFIED。"""
    faces = [native("NF-S1", "CylindricalFace", area=200.0, centroid=(0.0, 0.0, 0.0),
                    perimeter=80.0, radius=native_radius, axis=[0.0, 0.0, 1.0])]
    records = [
        record("S001-F000201", "cylinder", area=100.0, centroid=(-2.0, 0.0, 0.0),
               perimeter=40.0, radius=member_radius, axis_dir=list(member_axis),
               axis_point=(0.0, 0.0, 0.0), neighbours=["S001-F000202"]),
        record("S001-F000202", "cylinder", area=100.0, centroid=(2.0, 0.0, 0.0),
               perimeter=40.0, radius=member_radius, axis_dir=list(member_axis),
               axis_point=(0.0, 0.0, 0.0), neighbours=["S001-F000201"]),
    ]
    return faces, records


def test_one_to_many_without_verified_frame_must_not_bind():
    """坐标系未验证时，位置证据不得用于确认拆分绑定。"""
    faces, records = split_fixture()
    payload = map_payload(faces, records)
    assert payload["coordinateFrame"]["positionEvidenceAllowed"] is False
    row = mapping_row(payload, "NF-S1")
    assert not row["geometryIds"], "坐标系未验证却用位置证据完成了绑定"
    assert row.get("candidateGeometryIds"), "应保留候选，供人工核对"
    assert row["status"] in (gm.STATUS_CANDIDATE, gm.STATUS_AMBIGUOUS,
                             gm.STATUS_HIGH), row["status"]


def test_one_to_many_requires_surface_consistency():
    """拼接面的半径与原生面不一致 → 不是同一个支撑曲面，不得绑定。"""
    faces, records = split_fixture(member_radius=6.0)
    payload = map_payload(faces, records)
    row = mapping_row(payload, "NF-S1")
    assert not row["geometryIds"], "半径冲突的两片被当成同一个整周曲面的拆分"


def test_one_to_many_multiple_equal_combinations_are_ambiguous():
    """两组拆分都能解释同一原生面 → AMBIGUOUS，不得选第一个。"""
    faces, records = anchors()  # 先用锚定面把坐标系判成 SAME_FRAME
    faces.append(native("NF-M1", "CylindricalFace", area=200.0, centroid=(0.0, 0.0, 50.0),
                        perimeter=80.0, radius=5.0, axis=[0.0, 0.0, 1.0]))
    ids = [f"S001-F000{index}" for index in (301, 302, 303, 304)]
    points = {301: (-2.0, -2.0, 50.0), 302: (2.0, 2.0, 50.0),
              303: (-2.0, 2.0, 50.0), 304: (2.0, -2.0, 50.0)}
    for index in (301, 302, 303, 304):
        records.append(record(f"S001-F000{index}", "cylinder", area=100.0,
                              centroid=points[index], perimeter=40.0, radius=5.0,
                              axis_dir=[0.0, 0.0, 1.0], axis_point=(0.0, 0.0, 50.0),
                              neighbours=[other for other in ids if other != f"S001-F000{index}"]))
    payload = map_payload(faces, records)
    row = mapping_row(payload, "NF-M1")
    assert row["status"] in (gm.STATUS_AMBIGUOUS, gm.STATUS_CANDIDATE), \
        f"等价组合被判成 {row['status']}（等于选了第一个）"
    assert not row["geometryIds"]


# ---------------------------------------------------------------------------
# 5. N:1 契约与映射组
# ---------------------------------------------------------------------------
def many_to_one_fixture():
    faces = [
        native("NF-N1", "PlanarFace", area=60.0, centroid=(0.0, 0.0, 0.0), perimeter=30.0,
               normal=[0.0, 0.0, 1.0], chain=["Pocket.1"]),
        native("NF-N2", "PlanarFace", area=40.0, centroid=(6.0, 0.0, 0.0), perimeter=26.0,
               normal=[0.0, 0.0, 1.0], chain=["Pocket.1"]),
    ]
    records = [record("S001-F000401", "plane", area=100.0, centroid=(2.4, 0.0, 0.0),
                      perimeter=56.0, normal=[0.0, 0.0, 1.0], neighbours=[])]
    return faces, records


def test_many_to_one_candidate_does_not_write_confirmed_geometry():
    faces, records = many_to_one_fixture()
    payload = map_payload(faces, records)
    row1 = mapping_row(payload, "NF-N1")
    assert not row1["geometryIds"], "CANDIDATE 级别的 N:1 写入了已确认几何字段"
    assert "S001-F000401" in (row1.get("candidateGeometryIds") or [])


def test_mapping_groups_carry_area_conservation():
    faces, records = many_to_one_fixture()
    payload = map_payload(faces, records)
    groups = payload.get("groups") or []
    assert groups, "缺少映射组结构，无法按组验证面积守恒与认领关系"
    group = next(item for item in groups if item["relation"] == "MANY_TO_ONE")
    assert group["nativeFaceIds"] == ["NF-N1", "NF-N2"]
    assert group["confirmedGeometryIds"] == []
    assert group["candidateGeometryIds"] == ["S001-F000401"]
    assert group["areaCheck"]["nativeTotal"] == pytest.approx(100.0)
    assert group["areaCheck"]["ok"] is True


def test_conflict_rows_are_not_consumable_as_located():
    """冲突行不得继续以已定位数据被下游消费。"""
    faces, records = anchors()
    for index, nid in enumerate(("NF-X1", "NF-X2"), start=500):
        faces.append(native(nid, area=100.0, centroid=(100.0, 0.0, 0.0), perimeter=40.0,
                            normal=[0.0, 1.0, 0.0]))
    records.append(record("S001-F000500", "plane", area=100.0, centroid=(100.0, 0.0, 0.0),
                          perimeter=40.0, normal=[0.0, 1.0, 0.0]))
    payload = map_payload(faces, records)
    for nid in ("NF-X1", "NF-X2"):
        row = mapping_row(payload, nid)
        assert row["status"] == gm.STATUS_CONFLICT
        assert not row["geometryIds"]
        assert row.get("consumable") is False, "冲突行没有显式标记为不可消费"


# ---------------------------------------------------------------------------
# 6. 尺寸类型不得用候选面确认
# ---------------------------------------------------------------------------
def dimension_payload(status, *, nominal=40.0):
    annotation = {
        "id": "PMI:#1", "name": "尺寸.1", "type": "FTA_NonSemanticDimension",
        "fields": {"dimension_limit": {"nominalValue": nominal, "lower": None,
                                       "upper": None, "limitsSpecified": False},
                   "text": {"text": "40"}},
        "geometryRefs": [{"feature": "凹槽.2", "body": "零件几何体"}],
    }
    pmi = {"annotations": [annotation],
           "interfaces": {"dimension_limit": {"succeeded": 1, "failed": 0, "firstError": None}}}
    associations = {"byNativeId": {"PMI:#1": {
        "nativeId": "PMI:#1", "status": status, "scope": {"specificity": "SPECIFIC"},
        "confirmedGeometryIds": [],
        "candidateGeometryIds": ["S001-F000001"],
        "candidates": [{"assumption": "DIAMETER", "geometryIds": [],
                        "confirmedGeometryIds": [],
                        "candidateGeometryIds": ["S001-F000001"],
                        "nativeValues": [{"nativeFaceId": "NF-1", "radiusMm": 20.0,
                                          "diameterMm": 40.0, "areaMm2": 1.0}],
                        "faceCount": 1, "mappingStatus": "CANDIDATE"}]}}}
    return pmi, associations


@pytest.mark.parametrize("status", ["CANDIDATE", "AMBIGUOUS", "UNRESOLVED", "CONFLICT"])
def test_dimension_type_is_not_confirmed_from_candidate_faces(status):
    pmi, associations = dimension_payload(status)
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]},
                               associations=associations)
    entity = model["entities"][0]
    assert entity["dimensionTypeStatus"] != sr.TYPE_CONFIRMED, \
        f"关联状态 {status} 的候选面被用来确认尺寸类型"
    assert entity["dimensionTypeEvidence"], "降级后必须保留证据与假设来源"


def test_dimension_type_confirmed_by_native_text_only():
    """原生文本带 ⌀ 才是可靠的原生证据，可确认（且来源标 NATIVE_TEXT）。"""
    pmi, associations = dimension_payload("CANDIDATE")
    pmi["annotations"][0]["fields"]["text"]["text"] = "⌀40"
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]},
                               associations=associations)
    entity = model["entities"][0]
    assert entity["dimensionType"] == "DIAMETER"
    assert entity["dimensionTypeStatus"] == sr.TYPE_CONFIRMED
    assert entity["dimensionTypeEvidenceStatus"] == "NATIVE_TEXT"


# ---------------------------------------------------------------------------
# 7. 公差五态
# ---------------------------------------------------------------------------
def test_tolerance_unreadable_is_not_confused_with_not_specified():
    annotation = {"id": "PMI:#2", "type": "FTA_NonSemanticDimension",
                  "fields": {"dimension_limit": {"nominalValue": 4.0, "limitsSpecified": False}}}
    pmi = {"annotations": [annotation],
           "interfaces": {"dimension_limit": {"succeeded": 0, "failed": 3,
                                              "firstError": "E_FAIL"}}}
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]})
    assert model["entities"][0]["tolerance"]["status"] == "UNREADABLE", \
        "'接口读不到'被当成'标注未注公差'"


def test_tolerance_not_specified_when_interface_succeeded_without_limits():
    annotation = {"id": "PMI:#3", "type": "FTA_NonSemanticDimension",
                  "fields": {"dimension_limit": {"nominalValue": 4.0, "limitsSpecified": False}}}
    pmi = {"annotations": [annotation],
           "interfaces": {"dimension_limit": {"succeeded": 5, "failed": 0,
                                              "firstError": None}}}
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]})
    assert model["entities"][0]["tolerance"]["status"] == "NOT_SPECIFIED"


def test_tolerance_read_limitation_is_flagged_when_others_read_ok():
    """同批有行读到上下限、本行没读到 → 读取能力限制，不能判"未注"。"""
    read_ok = {"id": "PMI:#4", "type": "FTA_NonSemanticDimension",
               "fields": {"dimension_limit": {"nominalValue": 4.0, "lower": 0.0,
                                              "upper": 0.15, "limitsSpecified": True}}}
    unread = {"id": "PMI:#5", "type": "FTA_NonSemanticDimension",
              "fields": {"dimension_limit": {"nominalValue": 15.0, "limitsSpecified": False}}}
    pmi = {"annotations": [read_ok, unread],
           "interfaces": {"dimension_limit": {"succeeded": 2, "failed": 1, "firstError": None}}}
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]})
    tolerance = model["entities"][1]["tolerance"]
    assert tolerance["status"] == "UNREADABLE"
    assert "读取能力限制" in (tolerance.get("note") or "")
    assert model["entities"][0]["tolerance"]["status"] == "SPECIFIED"


def test_ratio_based_deviation_is_only_a_hypothesis():
    """公称 42.5、上限 0.25：比例上像偏差，但没有接口/原始标注佐证，只能算假设。"""
    payload = sr.normalize_tolerance(nominal=42.5, lower=0.0, upper=0.25, specified=True,
                                     symmetric=None, limit_type=None,
                                     raw={"limitsSpecified": True})
    assert payload["representation"] == sr.DEVIATION
    assert payload["representationStatus"] == "HYPOTHESIS", \
        "比例推断被当成事实，下游会据此算错公差带"
    assert payload["representationBasis"] == "VALUE_RATIO"


def test_interface_declared_deviation_is_confirmed_representation():
    payload = sr.normalize_tolerance(nominal=42.5, lower=0.0, upper=0.25, specified=True,
                                     symmetric=None, limit_type="DEVIATION", raw={})
    assert payload["representationStatus"] == "CONFIRMED_BY_INTERFACE"


# ---------------------------------------------------------------------------
# 8. PMI confirmed/candidate 分离
# ---------------------------------------------------------------------------
def test_pmi_confirmed_and_candidate_geometry_are_separated():
    pmi, associations = dimension_payload("CANDIDATE")
    model = sb.build_semantics(pmi, part_parameters={"parameters": [{"unit": "mm"}]},
                               associations=associations)
    entity = model["entities"][0]
    assert entity["geometryFaces"] == [], "候选面被当成已确认几何面"
    assert entity["candidateGeometryFaces"] == ["S001-F000001"]


def test_pmi_association_row_exposes_both_id_sets():
    native_faces = [native("NF-1", area=100.0, centroid=(0.0, 0.0, 0.0), perimeter=40.0,
                           normal=[0.0, 1.0, 0.0])]
    mapping = {"mappings": [{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}]}
    annotation = {"id": "PMI:#9", "type": "FTA_DatumSimple",
                  "geometryRefs": [{"feature": "凹槽.2"}]}
    row = pa.associate(annotation, native_faces, mapping)
    assert row["confirmedGeometryIds"] == []
    assert row["candidateGeometryIds"] == ["S001-F000001"]


# ---------------------------------------------------------------------------
# 9. 人工确认输入校验
# ---------------------------------------------------------------------------
def test_manual_confirm_rejects_unknown_geometry():
    payload = {"mappings": [{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}],
               "audit": {"checks": {}}}
    with pytest.raises(ValueError):
        gm.apply_manual(payload, "NF-1", ["S001-F999999"], reviewer="张三",
                        reason="人工核对图纸", known_geometry={"S001-F000001"})


def test_manual_confirm_requires_reviewer_and_reason():
    payload = {"mappings": [{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}]}
    with pytest.raises(ValueError):
        gm.apply_manual(payload, "NF-1", ["S001-F000001"], reviewer="", reason="",
                        known_geometry={"S001-F000001"})


def test_manual_confirm_on_conflict_requires_explicit_acknowledgement():
    payload = {"mappings": [{"nativeFaceId": "NF-1", "status": "CONFLICT",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}]}
    with pytest.raises(ValueError):
        gm.apply_manual(payload, "NF-1", ["S001-F000001"], reviewer="张三",
                        reason="人工核对", known_geometry={"S001-F000001"})


def test_manual_confirm_records_algorithm_verdict_and_inputs():
    payload = {"mappings": [{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}]}
    gm.apply_manual(payload, "NF-1", ["S001-F000001"], reviewer="张三",
                    reason="人工核对图纸 页 3", known_geometry={"S001-F000001"})
    row = payload["mappings"][0]
    assert row["status"] == gm.STATUS_MANUAL
    assert row["algorithmVerdict"]["status"] == "CANDIDATE"
    assert row["manual"]["reviewer"] == "张三"
    assert row["manual"]["reason"] == "人工核对图纸 页 3"


def test_manual_confirm_requires_permission_when_provided():
    """接了鉴权就把能力判定接上：只有查看权限的人不能确认几何绑定。"""
    payload = {"mappings": [{"nativeFaceId": "NF-1", "status": "CANDIDATE",
                             "relation": "NONE", "geometryIds": [],
                             "candidateGeometryIds": ["S001-F000001"]}]}
    with pytest.raises(ValueError):
        gm.apply_manual(payload, "NF-1", ["S001-F000001"], reviewer="张三",
                        reason="人工核对", known_geometry={"S001-F000001"},
                        permissions={"cad.geometry.view"})
    gm.apply_manual(payload, "NF-1", ["S001-F000001"], reviewer="张三",
                    reason="人工核对", known_geometry={"S001-F000001"},
                    permissions={gm.REQUIRED_CONFIRM_PERMISSION})
    assert payload["mappings"][0]["status"] == gm.STATUS_MANUAL


def test_pmi_confirm_rejects_face_outside_candidates():
    payload = {"rows": [], "byNativeId": {"PMI:#1": {
        "nativeId": "PMI:#1", "status": "CANDIDATE",
        "candidates": [{"nativeFaceIds": ["NF-1"], "geometryIds": []}]}}}
    with pytest.raises(ValueError):
        pa.confirm(payload, "PMI:#1", ["NF-OTHER"], reviewer="张三", reason="核对")
