import unittest

from cadquery import Solid, Vector

import test_shaft_catalog


def end_pocket(shaft, width, length, depth, top):
    """Mill a rectangular pocket into the top end face of a shaft."""
    return shaft.cut(Solid.makeBox(width, length, depth * 2,
                                   Vector(-width / 2, -length / 2, top - depth)))


class ShaftPocketTests(unittest.TestCase):
    def recognize(self, solid, *kinds):
        return test_shaft_catalog.ShaftCatalogTests.recognize(self, solid, *kinds)

    def test_recognizes_rectangular_pocket_in_end_face(self):
        shaft = Solid.makeCylinder(15, 90)
        solid = end_pocket(shaft, 12, 8, 10, 90)
        rows = self.recognize(solid, "rectangular_pocket")
        self.assertEqual(len(rows), 1)
        parameters = rows[0]["parameters"]
        self.assertAlmostEqual(parameters["widthMm"], 8, places=3)
        self.assertAlmostEqual(parameters["lengthMm"], 12, places=3)
        self.assertAlmostEqual(parameters["depthMm"], 10, places=3)
        self.assertEqual(parameters["wallCount"], 4)
        self.assertEqual(parameters["wallShape"], "rectangular")
        self.assertEqual(len(rows[0]["faceRoles"]["walls"]), 4)
        self.assertEqual(len(rows[0]["faceRoles"]["floor"]), 1)

    def test_rectangular_pocket_owns_its_five_faces(self):
        shaft = Solid.makeCylinder(15, 90)
        solid = end_pocket(shaft, 12, 8, 10, 90)
        pockets = self.recognize(solid, "rectangular_pocket")
        self.assertEqual(len(pockets[0]["faceIds"]), 5)
        # 单端开口即型腔，不满足槽要求的两个开口端。
        self.assertEqual(self.recognize(solid, "axial_open_slot"), [])

    def test_deep_round_cavity_stays_a_blind_hole(self):
        shaft = Solid.makeCylinder(15, 90)
        solid = shaft.cut(Solid.makeCylinder(6, 20, Vector(0, 0, 80), Vector(0, 0, 1)))
        self.assertEqual(self.recognize(solid, "circular_pocket"), [])

    def test_shallow_round_cavity_becomes_circular_pocket(self):
        shaft = Solid.makeCylinder(15, 90)
        solid = shaft.cut(Solid.makeCylinder(10, 4, Vector(0, 0, 86), Vector(0, 0, 1)))
        rows = self.recognize(solid, "circular_pocket")
        self.assertEqual([row["type"] for row in rows], ["circular_pocket"])
        self.assertAlmostEqual(rows[0]["parameters"]["diameterMm"], 20, places=3)
        self.assertAlmostEqual(rows[0]["parameters"]["depthMm"], 4, places=3)


if __name__ == "__main__":
    unittest.main()
