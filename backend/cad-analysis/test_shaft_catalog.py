import json
import math
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
import unittest

from cadquery import Plane, Solid, Vector, Workplane

from analyze import analyze, describe_faces, shaft_profile


class ShaftCatalogTests(unittest.TestCase):
    def recognize(self, solid, *types):
        existing_codes = {"shaft_shoulder_face": "SHAFT_SHOULDER_FACE", "shaft_end_face": "SHAFT_FACE",
                          "shaft_external_surface": "SHAFT_EXTERNAL_CYLINDER", "shaft_milled_flat": "SHAFT_FLAT",
                          "opposed_wrench_flats": "PISTON_ROD_OPPOSED_WRENCH_FLATS",
                          "radial_through_hole": "SHAFT_RADIAL_HOLE",
                          "shaft_edge_chamfer": "SHAFT_EDGE_CHAMFER"}
        codes = [existing_codes.get(kind, f"SHAFT_{kind.upper()}") for kind in types]
        thresholds = {"SHAFT_RADIAL_HOLE": [("maximumAngleDeviationDeg", 5), ("minimumDiameterMm", None),
                                            ("maximumDiameterMm", None)]}
        definitions = {code: {"code": code, "name": kind,
                              "basicInfo": [{"key": key, "value": value}
                                            for key, value in thresholds.get(code, [])]}
                       for code, kind in zip(codes, types)}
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

    def test_local_axial_through_hole_from_end_face_to_shoulder(self):
        shaft = Solid.makeCylinder(15, 10).fuse(Solid.makeCylinder(5, 90, Vector(0, 0, 10)))
        bore = Solid.makeCylinder(2, 12, Vector(9, 0, -1))
        rows = self.recognize(shaft.cut(bore), "axial_through_hole", "hollow_shaft")
        self.assertEqual([row["type"] for row in rows], ["axial_through_hole"])
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 10)
        self.assertAlmostEqual(rows[0]["parameters"]["offsetMm"], 9)
        blind = Solid.makeCylinder(2, 8, Vector(9, 0, -1))
        self.assertEqual(self.recognize(shaft.cut(blind), "axial_through_hole"), [])

    def test_piston_rod_has_one_local_axial_stepped_through_bore(self):
        source = (Path(__file__).resolve().parents[2] / "零件解析文件"
                  / "D002_1-3001B.catia-recognition" / "viewable.derived.stp")
        codes = {"SHAFT_STEPPED_AXIAL_BORE", "SHAFT_AXIAL_THROUGH_HOLE", "SHAFT_EDGE_CHAMFER"}
        with TemporaryDirectory() as path:
            directory = Path(path)
            copyfile(source, directory / "input.step")
            (directory / "feature-definitions.json").write_text(json.dumps({
                "definitions": {code: {"code": code, "name": code} for code in codes}
            }))
            analyze(directory, "STEP")
            rows = json.loads((directory / "result.json").read_text(encoding="utf-8"))["features"]
        wall = {f"S001-F{i:06}" for i in range(38, 42)}
        matches = [row for row in rows if row["type"] in {"stepped_axial_bore", "axial_through_hole"}
                   and wall.intersection(row["faceIds"])]
        self.assertEqual([row["type"] for row in matches], ["stepped_axial_bore"])
        row = matches[0]
        self.assertEqual(set(row["faceRoles"]["bore"]), wall)
        self.assertEqual(row["faceRoles"]["steps"], ["S001-F000001"])
        self.assertEqual(row["faceRoles"]["cones"], ["S001-F000043", "S001-F000044"])
        self.assertEqual(row["parameters"]["diametersMm"], [5.188, 3.0])
        self.assertAlmostEqual(row["parameters"]["offsetMm"], 5.3)
        self.assertAlmostEqual(row["parameters"]["lengthMm"], 7)
        self.assertEqual(row["parameters"]["openings"], 2)
        self.assertFalse(any(other["type"] == "shaft_edge_chamfer"
                             and set(other["faceIds"]).intersection(row["faceRoles"]["cones"])
                             for other in rows))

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

    def test_recognizes_split_external_cone_between_two_rounds(self):
        source = (Path(__file__).resolve().parents[2] / "零件解析文件"
                  / "A092-0003.catia-recognition" / "viewable.derived.stp")
        definition = {"code": "SHAFT_EXTERNAL_CONE", "name": "外圆锥面"}
        with TemporaryDirectory() as path:
            directory = Path(path)
            copyfile(source, directory / "input.step")
            (directory / "feature-definitions.json").write_text(
                json.dumps({"definitions": {"SHAFT_EXTERNAL_CONE": definition}}), encoding="utf-8")
            analyze(directory, "STEP")
            result = json.loads((directory / "result.json").read_text(encoding="utf-8"))

        cone_faces = ["S001-F000117", "S001-F000118"]
        rows = [row for row in result["features"] if row["type"] == "external_cone"]
        self.assertEqual([row["faceRoles"]["surface"] for row in rows], [cone_faces])
        self.assertIn(cone_faces, [row["faceIds"] for row in result["shaftProfile"]["segments"]
                                   if row["type"] == "锥面"])
        self.assertAlmostEqual(rows[0]["parameters"]["halfAngleDeg"], 30)
        self.assertAlmostEqual(rows[0]["parameters"]["lengthMm"], 1.53589838486)

    def test_excludes_inner_cone_connected_to_outer_cylinder_by_a_round(self):
        rim_radius = 12 - 3 * math.sqrt(3) / 2
        bore_end = 101.5 - (rim_radius - 5) * math.sqrt(3)
        solid = (Workplane("XZ").moveTo(5, 0).lineTo(15, 0).lineTo(15, 100)
                 .threePointArc((12, 103), (rim_radius, 101.5)).lineTo(5, bore_end).close()
                 .revolve().val())
        faces = solid.Faces()
        geometry, features = describe_faces(faces, solid)
        self.assertTrue(any(face["kind"] == "cone" for face in geometry))
        self.assertFalse(any(row["type"] == "锥面" for row in shaft_profile(faces, features)["segments"]))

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

    def test_axial_conical_blind_hole_requires_an_open_rim_and_a_closed_cone(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(3.4, 30, Vector(0, 0, 70))
        tip_depth = 3.4 / math.tan(math.radians(59))
        tip = Solid.makeCone(0, 3.4, tip_depth, Vector(0, 0, 70 - tip_depth))
        kind = "axial_conical_blind_hole"
        solid = shaft.cut(bore.fuse(tip))
        rows = self.recognize(solid, kind, "axial_blind_hole")
        self.assertEqual([row["type"] for row in rows], [kind])
        self.assertEqual(set(rows[0]["faceRoles"]), {"bore", "tip"})
        self.assertAlmostEqual(rows[0]["parameters"]["diameterMm"], 6.8)
        self.assertAlmostEqual(rows[0]["parameters"]["cylinderDepthMm"], 30)
        self.assertAlmostEqual(rows[0]["parameters"]["depthMm"], 30 + tip_depth)
        self.assertAlmostEqual(rows[0]["parameters"]["tipAngleDeg"], 118)
        for negative in (shaft.cut(bore), shaft.cut(Solid.makeCylinder(3.4, 100)),
                         solid.cut(Solid.makeCylinder(1, 16, Vector(0, 0, 80), Vector(1, 0, 0)))):
            self.assertEqual(self.recognize(negative, kind), [])

    def test_protruding_axial_rib_is_not_an_opposed_flat(self):
        shaft = Solid.makeCylinder(20, 150)
        rib = Solid.makeBox(10, 7, 70, Vector(-5, 18, 50))
        self.assertEqual(self.recognize(shaft.fuse(rib), "shaft_milled_flat", "opposed_wrench_flats"), [])

    def test_identifies_rectangular_boss_on_the_reference_cylinder(self):
        shaft = Solid.makeCylinder(20, 150)
        rib = Solid.makeBox(10, 7, 70, Vector(-5, 18, 50))
        rows = self.recognize(shaft.fuse(rib), "local_boss")
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]["parameters"]["heightMm"], 5)
        self.assertEqual(rows[0]["parameters"]["sizeMm"], [10, 70])
        self.assertEqual(len(rows[0]["faceRoles"]["walls"]), 4)
        self.assertEqual(self.recognize(shaft.cut(rib), "local_boss"), [])

    def test_recognizes_round_ended_boss_and_rejects_a_matching_recess(self):
        shaft = Solid.makeCylinder(20, 150)
        plane = Plane(origin=(0, 16, 75), xDir=(1, 0, 0), normal=(0, 1, 0))
        tool = Workplane(plane).slot2D(40, 8, 90).extrude(9).val()
        for shape, length, ends in (
                (shaft.fuse(tool), 40, 2),
                (shaft.fuse(tool.translate(Vector(0, 0, -65)).intersect(
                    Solid.makeBox(20, 20, 150, Vector(-10, 10, 0)))).clean(), 30, 1)):
            with self.subTest(ends=ends):
                rows = self.recognize(shape, "local_boss", "irregular_outer_profile")
                boss, = [row for row in rows if row["type"] == "local_boss"]
                self.assertAlmostEqual(boss["parameters"]["heightMm"], 5)
                self.assertAlmostEqual(boss["parameters"]["sizeMm"][0], 8)
                self.assertAlmostEqual(boss["parameters"]["sizeMm"][1], length)
                self.assertAlmostEqual(boss["parameters"]["endRadiusMm"], 4)
                self.assertEqual(len(boss["faceRoles"]["cylindricalEnds"]), ends)
                self.assertEqual(len(boss["faceRoles"]["walls"]), 2)
                self.assertFalse(any(set(boss["faceRoles"]["walls"]) & set(row["faceIds"])
                                     for row in rows if row["type"] == "irregular_outer_profile"))
        self.assertEqual(self.recognize(shaft.cut(tool), "local_boss"), [])

    def test_boss_reference_is_separate_and_its_cylinder_is_not_a_turning_feature(self):
        shaft = Solid.makeCylinder(20, 150)
        rib = Solid.makeBox(10, 7, 70, Vector(-5, 18, 50))
        types = ("shaft_external_surface", "boss_interrupted_cylinder", "local_boss")
        rows = self.recognize(shaft.fuse(rib), *types)
        self.assertEqual({row["type"] for row in rows}, {"boss_interrupted_cylinder", "local_boss"})
        boss = next(row for row in rows if row["type"] == "local_boss")
        cylinder = next(row for row in rows if row["type"] == "boss_interrupted_cylinder")
        self.assertEqual(boss["supportFaceIds"], cylinder["faceIds"])
        self.assertFalse(set(boss["faceIds"]) & set(cylinder["faceIds"]))
        self.assertNotIn("root", boss["faceRoles"])
        self.assertEqual(cylinder["parameters"]["diameterMm"], 40)
        self.assertEqual(self.recognize(shaft.fuse(rib), "shaft_external_surface"), [])
        self.assertEqual([row["type"] for row in self.recognize(shaft, *types)], ["shaft_external_surface"])

    def test_groups_recognized_flats_with_their_shared_shaft_segment(self):
        shaft = Solid.makeCylinder(15, 100).cut(Solid.makeBox(10, 40, 30, Vector(12, -20, 25)),
                                               Solid.makeBox(10, 40, 30, Vector(-22, -20, 25)))
        types = ("shaft_external_surface", "shaft_milled_flat", "opposed_wrench_flats", "shaft_with_flats")
        rows = self.recognize(shaft, *types)
        combo, = [row for row in rows if row['type'] == 'shaft_with_flats']
        self.assertEqual(combo['parameters']['flatCount'], 2)
        self.assertAlmostEqual(combo['parameters']['acrossFlatsMm'], 24)
        children = {row['id']: row['type'] for row in rows if row['id'] in combo['parameters']['childFeatureIds']}
        self.assertEqual(set(children.values()), {'shaft_external_surface', 'opposed_wrench_flats'})
        self.assertEqual(self.recognize(shaft, 'shaft_with_flats'), [])

    def test_extracts_hole_bottoms_and_shoulders_from_recognized_holes(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(4, 30, Vector(0, 0, 70))
        tip = Solid.makeCone(0, 4, 2, Vector(0, 0, 68))
        hole, floor = self.recognize(shaft.cut(bore.fuse(tip)), 'axial_conical_blind_hole', 'internal_shoulder_or_floor')
        self.assertEqual(floor['faceRoles']['conicalFloor'], hole['faceRoles']['tip'])
        self.assertEqual(floor['parameters']['parentFeatureId'], hole['id'])
        self.assertAlmostEqual(floor['parameters']['stationMm'], 68)
        self.assertEqual(floor['parameters']['floorType'], 'cone')
        flat_hole, flat_floor = self.recognize(shaft.cut(bore), 'axial_blind_hole', 'internal_shoulder_or_floor')
        self.assertEqual(flat_floor['faceRoles']['flatFloor'], flat_hole['faceRoles']['floor'])
        self.assertAlmostEqual(flat_floor['parameters']['areaMm2'], math.pi * 16)
        through = Solid.makeCylinder(4, 110, Vector(0, 0, -5))
        counterbore = shaft.cut(through.fuse(Solid.makeCylinder(6, 15, Vector(0, 0, -5))))
        parent, shoulder = self.recognize(counterbore, 'counterbored_hole', 'internal_shoulder_or_floor')
        self.assertEqual(shoulder['faceRoles']['shoulder'], parent['faceRoles']['shoulder'])
        self.assertAlmostEqual(shoulder['parameters']['areaMm2'], math.pi * 20)
        self.assertEqual([row['type'] for row in self.recognize(shaft.cut(through), 'axial_through_hole',
                                                               'internal_shoulder_or_floor')], ['axial_through_hole'])

    def test_flags_sixty_degree_end_seats_as_center_hole_candidates(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(2, 20, Vector(0, 0, 76))
        tip = Solid.makeCone(0, 2, 2, Vector(0, 0, 74))
        kinds = ('axial_conical_blind_hole', 'center_hole_candidate')
        seat = Solid.makeCone(2, 2 + 4 * math.tan(math.pi / 6), 4, Vector(0, 0, 96))
        parent, candidate = self.recognize(shaft.cut(bore.fuse(tip, seat)), *kinds)
        self.assertEqual(candidate['faceRoles']['seat'], parent['faceRoles']['entry'])
        self.assertEqual(candidate['parameters']['parentFeatureId'], parent['id'])
        self.assertAlmostEqual(candidate['parameters']['angleDeg'], 60)
        self.assertEqual(candidate['parameters']['candidateType'], 'unverified')
        other = Solid.makeCone(2, 6, 4, Vector(0, 0, 96))
        self.assertEqual([row['type'] for row in self.recognize(shaft.cut(bore.fuse(tip, other)), *kinds)], [kinds[0]])

    def test_axial_conical_blind_hole_measures_an_expanded_conical_entry(self):
        shaft = Solid.makeCylinder(15, 100)
        bore = Solid.makeCylinder(3.4, 22, Vector(0, 0, 77.375))
        entry = Solid.makeCone(3.4, 4.025, 0.625, Vector(0, 0, 99.375))
        tip_depth = 3.4 / math.tan(math.radians(59))
        tip = Solid.makeCone(0, 3.4, tip_depth, Vector(0, 0, 77.375 - tip_depth))
        kind = "axial_conical_blind_hole"
        solid = shaft.cut(bore.fuse(entry, tip))
        rows = self.recognize(solid, kind, "shaft_edge_chamfer")
        self.assertEqual([row["type"] for row in rows], [kind])
        self.assertEqual(set(rows[0]["faceRoles"]), {"entry", "bore", "tip"})
        params = rows[0]["parameters"]
        self.assertAlmostEqual(params["entryDiameterMm"], 8.05)
        self.assertAlmostEqual(params["entryDepthMm"], 0.625)
        self.assertAlmostEqual(params["entryAngleDeg"], 90)
        self.assertAlmostEqual(params["depthMm"], 22.625 + tip_depth)
        self.assertEqual([row["type"] for row in self.recognize(solid, "shaft_edge_chamfer")], ["shaft_edge_chamfer"])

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
