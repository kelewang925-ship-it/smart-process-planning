import unittest

from cadquery import Solid, Vector

import test_shaft_catalog


class ShaftCombinationTests(unittest.TestCase):
    def test_keyed_shaft_groups_keyway_with_journals(self):
        shaft = Solid.makeCylinder(15, 90)
        cut = shaft.cut(Solid.makeBox(6, 8, 24, Vector(-3, 12, 20)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(
            self, cut, "keyed_shaft", "keyway_candidate", "shaft_external_surface")
        self.assertEqual([row["type"] for row in rows].count("keyed_shaft"), 1)
        keyed = next(row for row in rows if row["type"] == "keyed_shaft")
        self.assertEqual(keyed["parameters"]["count"], 1)
        self.assertEqual(len(keyed["parameters"]["childFeatureIds"]), 2)

    def test_inclined_slot_keeps_oblique_direction(self):
        # 20 mm 长的斜向槽整体落在 Ø30 外圆内，两端封闭，方向与主轴成 35°。
        shaft = Solid.makeCylinder(15, 90)
        tool = (Solid.makeBox(6, 10, 20, Vector(-3, 0, -10))
                .rotate(Vector(), Vector(0, 1, 0), 35).translate(Vector(0, 11, 45)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, shaft.cut(tool), "inclined_slot")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["angleDeg"], 35, places=3)
        self.assertEqual(rows[0]["parameters"]["endTypes"], ["flat", "flat"])

    def test_three_equally_spaced_cross_holes_form_a_pattern(self):
        shaft = Solid.makeCylinder(15, 90)
        for station in (20, 40, 60):
            shaft = shaft.cut(Solid.makeCylinder(2, 40, Vector(-20, 0, station), Vector(1, 0, 0)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(
            self, shaft, "radial_through_hole", "hole_pattern")
        pattern = [row for row in rows if row["type"] == "hole_pattern"]
        self.assertEqual(len(pattern), 1)
        self.assertEqual(pattern[0]["parameters"]["count"], 3)
        self.assertAlmostEqual(pattern[0]["parameters"]["spacingMm"], 20, places=3)

    def test_flat_and_cross_hole_make_a_compound_shaft(self):
        shaft = Solid.makeCylinder(15, 90)
        shaft = shaft.cut(Solid.makeBox(6, 8, 24, Vector(-3, 12, 20)))
        shaft = shaft.cut(Solid.makeCylinder(2, 40, Vector(-20, 0, 60), Vector(1, 0, 0)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(
            self, shaft, "compound_shaft", "keyway_candidate", "radial_through_hole",
            "shaft_external_surface")
        compound = [row for row in rows if row["type"] == "compound_shaft"]
        self.assertEqual(len(compound), 1)
        self.assertEqual(compound[0]["parameters"]["categories"], ["孔", "槽"])


if __name__ == "__main__":
    unittest.main()
