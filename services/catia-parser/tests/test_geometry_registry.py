"""S3.1 规范几何注册表单测。

注册表是"作业内唯一面身份"的来源，因此这里重点验证：
1. `geometryId` 与既有 `S001-F######` 完全一致（不改动已发布识别算法的输入）；
2. 周长/半径/邻接等签名真的能算出来（曾经 `perimeterMm` 全为 null）；
3. `within()` 缺值一律 False，不用默认值兜底；
4. 摘要对同输入稳定。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "backend" / "cad-analysis"))

cadquery = pytest.importorskip("cadquery")

import geometry_registry as registry_module  # noqa: E402


@pytest.fixture(scope="module")
def box_faces():
    shape = cadquery.Workplane("XY").box(10, 20, 30)
    return shape.faces().vals()


def test_geometry_id_matches_published_format():
    assert registry_module.geometry_id(1) == "S001-F000001"
    assert registry_module.geometry_id(123) == "S001-F000123"


def test_within_requires_both_sides():
    assert registry_module.within(10.0, 10.0005) is True
    assert registry_module.within(10.0, 11.0) is False
    assert registry_module.within(None, 10.0) is False
    assert registry_module.within(10.0, None) is False
    assert registry_module.within("abc", 10.0) is False


def test_perimeter_is_computed_for_every_kind(box_faces):
    """cadquery 2.8 的 Face 没有 Length()，必须走 OCC 线性属性。"""
    for face in box_faces:
        value = registry_module._perimeter(face)
        assert value is not None and value > 0
    # 10x20 面的周长 60，10x30 的 80，20x30 的 100
    perimeters = sorted(registry_module._perimeter(face) for face in box_faces)
    assert perimeters == [60.0, 60.0, 80.0, 80.0, 100.0, 100.0]


def test_build_registry_signature_fields(box_faces):
    payload = registry_module.build_registry(box_faces, source={"digest": "unit"})
    assert payload["inventory"]["faceCount"] == 6
    assert payload["inventory"]["byKind"] == {"plane": 6}
    assert payload["inventory"]["adjacencyPairs"] > 0
    for record in payload["faces"]:
        assert record["geometryId"].startswith("S001-F")
        assert record["kind"] == "plane"
        assert record["areaMm2"] and record["areaMm2"] > 0
        assert record["perimeterMm"] and record["perimeterMm"] > 0
        assert record["centroidMm"] and len(record["centroidMm"]) == 3
        assert record["normal"] and len(record["normal"]) == 3
        assert record["edgeCount"] == 4
        assert record["wireCount"] == 1
        assert record["vertexCount"] == 4
        assert record["neighbourGeometryIds"], "每个面都应至少有一个邻接面"
        assert record["signature"]


def test_adjacency_records_pairs_symmetrically(box_faces):
    payload = registry_module.build_registry(box_faces)
    by_id = {record["geometryId"]: record for record in payload["faces"]}
    for record in payload["faces"]:
        for neighbour in record["neighbourGeometryIds"]:
            assert record["geometryId"] in by_id[neighbour]["neighbourGeometryIds"]


def test_signature_is_stable_for_same_face(box_faces):
    first = registry_module.build_registry(box_faces)
    second = registry_module.build_registry(list(box_faces))
    assert [item["signature"] for item in first["faces"]] == \
           [item["signature"] for item in second["faces"]]


def test_write_context_is_compact_json(tmp_path, box_faces):
    payload = registry_module.build_registry(box_faces)
    target = registry_module.write_context(tmp_path, payload)
    raw = target.read_text(encoding="utf-8")
    assert "\n" not in raw, "落盘应保持紧凑，避免目标目录体积膨胀"
    reloaded = json.loads(raw)
    assert reloaded["inventory"]["faceCount"] == 6


def test_surface_facts_for_cylinder():
    shape = cadquery.Workplane("XY").circle(5).extrude(20)
    faces = shape.faces().vals()
    payload = registry_module.build_registry(faces)
    cylinders = [item for item in payload["faces"] if item["kind"] == "cylinder"]
    assert cylinders, "圆柱面应被识别为 cylinder"
    cylinder = cylinders[0]
    assert cylinder["radiusMm"] == pytest.approx(5.0, abs=1e-6)
    assert cylinder["diameterMm"] == pytest.approx(10.0, abs=1e-6)
    assert cylinder["axisDir"] and len(cylinder["axisDir"]) == 3
    assert cylinder["perimeterMm"] > 0
