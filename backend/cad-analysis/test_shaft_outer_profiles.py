import math
import unittest

from cadquery import Solid, Vector, Workplane

import test_shaft_catalog
from shaft_outer_profiles import _extent


def hex_prism(across_flats, length):
    """对边距给定、绕 Z 轴的正六棱柱（polygon 的直径是对角距）。"""
    return Workplane("XY").polygon(6, across_flats / math.cos(math.pi / 6)).extrude(length).val()


class ShaftOuterProfileTests(unittest.TestCase):
    def test_extent_handles_a_single_periodic_seam_vertex(self):
        self.assertEqual(_extent(None, [Vector(0, 0, 0)]), 0.0)

    def test_recognizes_hexagonal_wrench_seat(self):
        shaft = Solid.makeCylinder(12, 60)
        seat = hex_prism(18, 20).translate(Vector(0, 0, 60))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft.fuse(seat), "polygonal_wrench_seat")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["parameters"]["sideCount"], 6)
        self.assertAlmostEqual(rows[0]["parameters"]["acrossFlatsMm"], 18, places=3)
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 20, places=3)

    def test_two_opposed_flats_do_not_become_a_seat(self):
        shaft = Solid.makeCylinder(12, 80)
        for start in (10, -30):
            shaft = shaft.cut(Solid.makeBox(60, 20, 40, Vector(-30, start, 20)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft, "polygonal_wrench_seat")
        self.assertEqual(rows, [])

    def test_recognizes_inclined_local_flat(self):
        # 斜切工具留下与主轴成 70° 的斜面；贴着外圆的斜向端壁不切入材料，不产生额外特征。
        shaft = Solid.makeCylinder(12, 80)
        tool = Solid.makeBox(40, 20, 40, Vector(-20, 9, 20)).rotate(Vector(0, 9, 0), Vector(1, 9, 0), 20)
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft.cut(tool), "local_inclined_flat")
        self.assertEqual([round(row["parameters"]["angleDeg"], 1) for row in rows], [70.0])
        self.assertGreater(rows[0]["parameters"]["depthMm"], 0)
        self.assertEqual(rows[0]["parameters"]["referenceDiameterMm"], 24)

    def test_end_face_survives_open_keyway_notch(self):
        # 端面被开口键槽打断后不再是整圆边，圆弧覆盖率仍应满足端面判定。
        shaft = Solid.makeCylinder(12, 80)
        shaft = shaft.cut(Solid.makeBox(6, 8, 20, Vector(-3, 8, 65)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft, "shaft_end_face")
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(row["parameters"]["diameterMm"] == 24 for row in rows))

    def test_recognizes_stepped_flat_pair(self):
        # 两段轴向相邻、径向高度不同的平面，由一道横向连接壁相接。
        shaft = Solid.makeCylinder(12, 80)
        shaft = shaft.cut(Solid.makeBox(40, 24, 30, Vector(-20, 8, 10)))
        shaft = shaft.cut(Solid.makeBox(40, 24, 30, Vector(-20, 5, 40)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft, "local_stepped_flat")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["heightMm"], 3, places=3)
        self.assertEqual(len(rows[0]["faceRoles"]["levels"]), 2)

    def test_flat_across_two_diameters_falls_back_to_outer_profile(self):
        # 一个平面跨过两段不同直径的外圆，单外圆的扁位规则不成立，应归入轮廓候选区域。
        shaft = Solid.makeCylinder(12, 40).fuse(Solid.makeCylinder(8, 40).translate(Vector(0, 0, 40)))
        tool = Solid.makeBox(60, 20, 60, Vector(-30, 6, 10))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(
            self, shaft.cut(tool), "irregular_outer_profile", "shaft_milled_flat")
        self.assertEqual([row["type"] for row in rows], ["irregular_outer_profile"])
        self.assertEqual(rows[0]["parameters"]["faceIdCount"], 1)

    def test_spherical_face_is_collected_as_freeform_region(self):
        shaft = Solid.makeCylinder(12, 80)
        ball = Solid.makeSphere(12).translate(Vector(0, 0, 80))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft.fuse(ball), "freeform_region")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["parameters"]["faceIdCount"], 1)


if __name__ == "__main__":
    unittest.main()
