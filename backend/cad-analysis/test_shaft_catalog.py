import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cadquery import Solid, Vector

from analyze import analyze


class ShaftCatalogTests(unittest.TestCase):
    def recognize(self, solid, *types):
        existing_codes = {"shaft_shoulder_face": "SHAFT_SHOULDER_FACE", "shaft_end_face": "SHAFT_FACE",
                          "shaft_external_surface": "SHAFT_EXTERNAL_CYLINDER"}
        codes = [existing_codes.get(kind, f"SHAFT_{kind.upper()}") for kind in types]
        definitions = {code: {"code": code, "name": kind} for code, kind in zip(codes, types)}
        with TemporaryDirectory() as path:
            directory = Path(path)
            solid.exportStep(str(directory / "input.step"))
            (directory / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}))
            analyze(directory, "STEP")
            return [row for row in json.loads((directory / "result.json").read_text())["features"]
                    if row["type"] in types]

    def test_classifies_axial_offset_and_inclined_holes_without_relabeling_radial_hole(self):
        shaft = Solid.makeCylinder(15, 100)
        for origin, direction, length in [
            (Vector(7, 0, -5), Vector(0, 0, 1), 110),
            (Vector(-20, -6, 25), Vector(1, 0, 0), 40),
            (Vector(-20, 0, 45), Vector(1, 0, 0.5), 45),
            (Vector(-20, 0, 80), Vector(1, 0, 0), 40),
        ]:
            shaft = shaft.cut(Solid.makeCylinder(1.5, length, origin, direction))
        # Isolate the axial bore so a deliberate cross-bore does not invalidate through status.
        axial = Solid.makeCylinder(15, 100).cut(Solid.makeCylinder(2, 110, Vector(7, 0, -5)))
        rows = self.recognize(axial, "axial_through_hole", "offset_transverse_hole", "inclined_hole")
        self.assertEqual([row["type"] for row in rows], ["axial_through_hole"])
        self.assertAlmostEqual(rows[0]["parameters"]["offsetMm"], 7)
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 100)
        self.assertEqual(rows[0]["parameters"]["openings"], 2)
        rows = self.recognize(shaft, "offset_transverse_hole", "inclined_hole")
        self.assertEqual([row["type"] for row in rows], ["offset_transverse_hole"])
        self.assertAlmostEqual(rows[0]["parameters"]["offsetMm"], 6)
        oblique = Solid.makeCylinder(15, 100).cut(
            Solid.makeCylinder(2, 50, Vector(-20, 0, 35), Vector(1, 0, 0.5)))
        rows = self.recognize(oblique, "inclined_hole", "offset_transverse_hole")
        self.assertEqual([row["type"] for row in rows], ["inclined_hole"])
        self.assertAlmostEqual(rows[0]["parameters"]["axisAngleDeg"], math.degrees(math.atan(2)))
        self.assertEqual(rows[0]["parameters"]["termination"], "through")

    def test_recognizes_rotated_offset_blind_hole_with_floor_binding(self):
        shaft = Solid.makeCylinder(15, 100)
        tool = Solid.makeCylinder(2, 16, Vector(-20, 5, 40), Vector(1, 0, 0))
        rotated = shaft.cut(tool).rotate(Vector(), Vector(0, 1, 0), 35).translate(Vector(2, 3, 8))
        rows = self.recognize(rotated, "offset_transverse_hole", "inclined_hole")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["type"], "offset_transverse_hole")
        self.assertAlmostEqual(rows[0]["parameters"]["offsetMm"], 5)
        self.assertEqual(rows[0]["parameters"]["openings"], 1)
        self.assertTrue(rows[0]["faceRoles"]["floor"])

    def test_distinguishes_long_external_taper_from_end_chamfer_and_inner_cone(self):
        shaft = Solid.makeCylinder(15, 60)
        shaft = shaft.fuse(Solid.makeCone(15, 8, 20, Vector(0, 0, 60)))
        shaft = shaft.fuse(Solid.makeCylinder(8, 15, Vector(0, 0, 80)))
        shaft = shaft.fuse(Solid.makeCone(8, 7, 1, Vector(0, 0, 95)))
        shaft = shaft.cut(Solid.makeCone(4, 2, 10, Vector(0, 0, 0)))
        rows = self.recognize(shaft, "external_cone")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["parameters"]["diametersMm"], [30, 16])
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 20)
        self.assertAlmostEqual(rows[0]["parameters"]["taper"], 0.7)

    def test_hollow_shaft_requires_through_bore_and_reports_eccentric_wall(self):
        solid = Solid.makeCylinder(15, 100)
        shaft = solid.cut(Solid.makeCylinder(4, 110, Vector(3, 0, -5)))
        rows = self.recognize(shaft, "shaft_external_surface", "axial_through_hole", "hollow_shaft")
        self.assertEqual({row["type"] for row in rows}, {"shaft_external_surface", "axial_through_hole", "hollow_shaft"})
        composite = next(row for row in rows if row["type"] == "hollow_shaft")
        self.assertEqual(set(composite["parameters"]["childFeatureIds"]), {row["id"] for row in rows if row is not composite})
        self.assertEqual(composite["parameters"]["wallThicknessRangeMm"], [8, 14])
        blind = solid.cut(Solid.makeCylinder(4, 50, Vector(0, 0, -5)))
        self.assertEqual(self.recognize(blind, "axial_through_hole", "hollow_shaft"), [])

    def test_internal_annular_groove_requires_two_smaller_bore_segments(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(4, 110, Vector(0, 0, -5))
        grooved = shaft.cut(bore.fuse(Solid.makeCylinder(6, 5, Vector(0, 0, 40))))
        rows = self.recognize(grooved, "internal_annular_groove")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["parameters"], {
            "bottomDiameterMm": 12, "widthMm": 5, "depthMm": 2, "stationMm": 42.5,
        })
        counterbored = shaft.cut(bore.fuse(Solid.makeCylinder(6, 10, Vector())))
        self.assertEqual(self.recognize(counterbored, "internal_annular_groove"), [])

    def test_recognizes_terminal_ball_and_rejects_internal_spherical_floor(self):
        shaft = Solid.makeCylinder(10, 80)
        ball = Solid.makeSphere(15, Vector(0, 0, 91.18033988749895), Vector(0, 0, 1), -90, 90)
        rows = self.recognize(shaft.fuse(ball), "ball_end")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["radiusMm"], 15)
        self.assertAlmostEqual(rows[0]["parameters"]["neckDiameterMm"], 20)
        tip = Solid.makeSphere(5, Vector(0, 0, 70), Vector(0, 0, 1), -90, 90)
        bore = Solid.makeCylinder(5, 15, Vector(0, 0, 70))
        self.assertEqual(self.recognize(shaft.cut(bore.fuse(tip)), "ball_end"), [])

    def test_recognizes_eccentric_axial_journal_and_rejects_transverse_boss(self):
        shaft = Solid.makeCylinder(15, 75)
        journal = Solid.makeCylinder(6, 20, Vector(4, 0, 75))
        rows = self.recognize(shaft.fuse(journal), "eccentric_journal")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["offsetMm"], 4)
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 20)
        self.assertAlmostEqual(rows[0]["parameters"]["diameterMm"], 12)
        transverse = Solid.makeCylinder(6, 20, Vector(0, 0, 40), Vector(1, 0, 0))
        self.assertEqual(self.recognize(shaft.fuse(transverse), "eccentric_journal"), [])

    def test_counterbore_requires_external_entry_and_one_internal_shoulder(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(4, 110, Vector(0, 0, -5))
        counterbored = shaft.cut(bore.fuse(Solid.makeCylinder(6, 15, Vector(0, 0, -5))))
        rows = self.recognize(counterbored, "counterbored_hole")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["parameters"], {
            "diameterMm": 8, "counterboreDiameterMm": 12,
            "counterboreDepthMm": 10, "shoulderStationMm": 10,
        })
        groove = shaft.cut(bore.fuse(Solid.makeCylinder(6, 5, Vector(0, 0, 40))))
        self.assertEqual(self.recognize(groove, "counterbored_hole"), [])

    def test_round_bottom_groove_needs_both_outer_shoulders(self):
        shaft = Solid.makeCylinder(15, 100)
        grooved = shaft.cut(Solid.makeTorus(15, 2, Vector(0, 0, 40)))
        rows = self.recognize(grooved, "round_bottom_annular_groove")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["widthMm"], 4)
        self.assertAlmostEqual(rows[0]["parameters"]["maximumDepthMm"], 2)
        self.assertAlmostEqual(rows[0]["parameters"]["radiusMm"], 2)
        self.assertEqual(self.recognize(shaft.cut(Solid.makeTorus(15, 2, Vector(0, 0, 0))),
                                       "round_bottom_annular_groove"), [])

    def test_stepped_shaft_links_recognized_surfaces_and_ends(self):
        shaft = Solid.makeCylinder(15, 75)
        stepped = shaft.fuse(Solid.makeCylinder(10, 30, Vector(0, 0, 75)))
        kinds = ("stepped_shaft", "shaft_external_surface", "shaft_shoulder_face", "shaft_end_face")
        rows = self.recognize(stepped, *kinds)
        composite, = [row for row in rows if row["type"] == "stepped_shaft"]
        self.assertEqual(set(composite["parameters"]["childFeatureIds"]),
                         {row["id"] for row in rows if row is not composite})
        self.assertEqual([segment["diameterMm"] for segment in composite["parameters"]["axialProfile"]], [30, 20])
        self.assertFalse(any(row["type"] == "stepped_shaft" for row in self.recognize(shaft, *kinds)))
