import math
import unittest

from cadquery import Solid, Vector

import test_shaft_catalog


class ShaftSlotTests(unittest.TestCase):
    def test_cylindrical_slot_floors_and_walls_are_owned_by_each_axial_slot(self):
        outer = Solid.makeCylinder(29, 80)
        tooth = Solid.makeBox(12, 10, 80, Vector(23, -5, 0)).intersect(outer)
        shaft = Solid.makeCylinder(26, 80).fuse(*(tooth.rotate(Vector(), Vector(0, 0, 1), angle)
                                                   for angle in range(0, 360, 45))).clean()
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(
            self, shaft, "shaft_external_surface", "axial_open_slot", "irregular_outer_profile",
            "shaft_milled_flat", "opposed_wrench_flats", "shaft_end_face")
        outer_rows = [row for row in rows if row["type"] == "shaft_external_surface"]
        slots = [row for row in rows if row["type"] == "axial_open_slot"]
        ends = [row for row in rows if row["type"] == "shaft_end_face"]
        self.assertEqual([round(row["parameters"]["diameterMm"], 6) for row in outer_rows], [58])
        self.assertEqual(len(slots), 8)
        self.assertEqual(len({face for row in slots for face in row["faceIds"]}), 24)
        self.assertTrue(all(len(row["faceRoles"]["walls"]) == 2 for row in slots))
        self.assertTrue(all(row["parameters"]["openings"] == 2 for row in slots))
        self.assertTrue(all(abs(row["parameters"]["depthMm"] - 3) < 1e-5 for row in slots))
        self.assertEqual({row["type"] for row in rows}, {"shaft_external_surface", "axial_open_slot", "shaft_end_face"})
        self.assertEqual(sorted(round(row["parameters"]["stationMm"], 6) for row in ends), [0, 80])
        self.assertTrue(all(len(row["faceRoles"]["surface"]) == 1 for row in ends))
        self.assertTrue(all(abs(row["parameters"]["diameterMm"] - 58) < 1e-5 for row in ends))
        self.assertTrue(all(math.pi * 26**2 < row["parameters"]["areaMm2"] < math.pi * 29**2 for row in ends))
        self.assertEqual(len({face for row in rows for face in row["faceIds"]}), 34)

    def test_square_ended_and_open_keyway_candidates(self):
        shaft = Solid.makeCylinder(15, 90)
        for start, length, ends in ((20, 24, ["flat", "flat"]), (-5, 25, ["open", "flat"])):
            with self.subTest(ends=ends):
                cut = shaft.cut(Solid.makeBox(6, 8, length, Vector(-3, 12, start)))
                rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, cut, "keyway_candidate", "axial_open_slot")
                self.assertEqual([row["type"] for row in rows], ["keyway_candidate"])
                self.assertEqual(rows[0]["parameters"]["endTypes"], ends)
                self.assertAlmostEqual(rows[0]["parameters"]["widthMm"], 6)
                self.assertAlmostEqual(rows[0]["parameters"]["depthMm"], 3)
                if "open" in ends:
                    generic = test_shaft_catalog.ShaftCatalogTests.recognize(self, cut, "axial_open_slot")
                    self.assertEqual([row["parameters"]["endTypes"] for row in generic], [ends])

    def test_transverse_open_slot_and_simple_flat(self):
        shaft = Solid.makeCylinder(15, 90)
        slot = shaft.cut(Solid.makeBox(40, 8, 6, Vector(-20, 12, 30)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, slot, "transverse_slot")
        self.assertEqual([row["type"] for row in rows], ["transverse_slot"])
        self.assertAlmostEqual(rows[0]["parameters"]["widthMm"], 6)
        self.assertAlmostEqual(rows[0]["parameters"]["depthMm"], 3)
        self.assertEqual(rows[0]["parameters"]["openings"], 2)
        closed = shaft.cut(Solid.makeBox(14, 8, 5, Vector(-7, 12, 30)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, closed, "transverse_slot")
        self.assertEqual([row["type"] for row in rows], ["transverse_slot"])
        self.assertEqual(rows[0]["parameters"]["openings"], 0)
        flat = shaft.cut(Solid.makeBox(40, 8, 100, Vector(-20, 12, -5)))
        self.assertEqual(test_shaft_catalog.ShaftCatalogTests.recognize(
            self, flat, "transverse_slot", "axial_open_slot"), [])

    def test_mixed_ends_and_two_open_axial_slot(self):
        shaft = Solid.makeCylinder(15, 90)
        floor_normal = Vector(0, 1, 0)
        box = Solid.makeBox(6, 8, 25, Vector(-3, 12, 20))
        rounded_end = Solid.makeCylinder(3, 8, Vector(0, 12, 45), floor_normal)
        mixed = shaft.cut(box.fuse(rounded_end))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, mixed, "keyway_candidate", "axial_open_slot")
        self.assertEqual(rows[0]["parameters"]["endTypes"], ["flat", "round"])
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 28)
        through = shaft.cut(Solid.makeBox(6, 8, 100, Vector(-3, 12, -5)))
        rows = test_shaft_catalog.ShaftCatalogTests.recognize(self, through, "keyway_candidate", "axial_open_slot")
        self.assertEqual([row["type"] for row in rows], ["axial_open_slot"])
        self.assertEqual(rows[0]["parameters"]["openings"], 2)
