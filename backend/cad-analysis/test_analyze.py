import unittest
import json
import shutil
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from analyze import describe_faces, load_shape


class StepFeatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sample = (Path(__file__).resolve().parents[2] / "零件解析文件"
                  / "A095-0007.catia-recognition" / "viewable.derived.stp")
        solid = load_shape(sample)
        cls.solid = solid
        cls.faces = solid.Faces()
        geometry, cls.features = describe_faces(cls.faces, solid)
        cls.face_kinds = {face["id"]: face["kind"] for face in geometry}

    def test_recognizes_circular_chamfers(self):
        self.check_candidates("chamfer", "cone", "angleDeg", 45)

    def test_recognizes_toroidal_fillets(self):
        self.check_candidates("fillet", "torus", "radiusMm", 0.3)

    def test_split_fillet_faces_share_one_feature(self):
        fillets = [feature for feature in self.features if feature["type"] == "fillet"]
        self.assertTrue(any(len(feature["faceIds"]) > 1 for feature in fillets))
        self.assertGreater(len(fillets), 1)

    def test_step_shaft_profile_uses_original_faces(self):
        from analyze import shaft_profile

        profile = shaft_profile(self.faces, self.features)
        self.assertIsNotNone(profile)
        segments = profile["segments"]
        self.assertTrue({"外圆段", "端面", "锥面"} <= {segment["type"] for segment in segments})
        self.assertTrue(any(segment["type"] == "外圆段" and len(segment["faceIds"]) > 1 for segment in segments))
        for segment in segments:
            self.assertTrue(segment["faceIds"])
            self.assertTrue(set(segment["faceIds"]) <= self.face_kinds.keys())

    def check_candidates(self, feature_type, face_kind, dimension, expected):
        candidates = [feature for feature in self.features if feature["type"] == feature_type]
        self.assertTrue(any(abs(feature["parameters"][dimension] - expected) < 1e-5
                            for feature in candidates))
        for feature in candidates:
            self.assertEqual(feature["status"], "pending")
            self.assertTrue(feature["faceIds"])
            self.assertTrue(all(self.face_kinds[face_id] == face_kind for face_id in feature["faceIds"]))


class RingGrooveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sample = (Path(__file__).resolve().parents[2] / "零件解析文件"
                  / "D002_1-3001B.catia-recognition" / "viewable.derived.stp")
        solid = load_shape(sample)
        cls.faces = solid.Faces()
        _, cls.features = describe_faces(cls.faces, solid)

    def test_combines_only_complete_grooves_and_respects_definition(self):
        from analyze import shaft_profile
        from ring_groove import ring_grooves

        profile = shaft_profile(self.faces, self.features)
        definition = {"code": "SHAFT_RING_GROOVE", "name": "外圆环槽",
                      "minimumDepthMm": 0.1, "minimumWidthMm": 0.2}
        grooves = ring_grooves(self.faces, profile, definition)
        self.assertEqual(len(grooves), 3)
        for feature in grooves:
            self.assertEqual(set(feature["faceRoles"]), {"bottom", "leftWall", "rightWall"})
            self.assertEqual(feature["definition"], {"code": definition["code"], "name": definition["name"]})
            self.assertAlmostEqual(feature["parameters"]["widthMm"], 0.5)
            self.assertAlmostEqual(feature["parameters"]["leftDepthMm"], 0.25)
        skipped = []
        self.assertEqual(ring_grooves(self.faces, profile, {**definition, "minimumDepthMm": 0.3}, skipped=skipped), [])
        self.assertEqual(len(skipped), 3)
        # 槽底 + 两侧壁是必要角色；带圆角过渡的槽会额外登记 transition。
        self.assertTrue(all(row["decision"] == "threshold"
                            and {"bottom", "leftWall", "rightWall"} <= set(row["faceRoles"])
                            for row in skipped))

    def test_crosses_split_rounds_in_a092_and_measures_between_walls(self):
        from analyze import shaft_profile
        from ring_groove import ring_grooves

        step = (Path(__file__).resolve().parents[2] / "零件解析文件"
                / "A092-0003.catia-recognition" / "viewable.derived.stp")
        solid = load_shape(step)
        faces = solid.Faces()
        geometry, features = describe_faces(faces, solid)
        profile = shaft_profile(faces, features)
        definition = {"code": "SHAFT_RING_GROOVE", "name": "外圆环槽",
                      "minimumDepthMm": 0.1, "minimumWidthMm": 0.2}
        grooves = ring_grooves(faces, profile, definition)
        self.assertEqual([round(row["parameters"]["widthMm"], 4) for row in grooves], [15.0, 4.2, 15.0])
        self.assertEqual([round(row["parameters"]["bottomLengthMm"], 4) for row in grooves], [14.4, 3.6, 14.4])
        kinds = {face["id"]: face["kind"] for face in geometry}
        for groove in grooves:
            roles = groove["faceRoles"]
            self.assertEqual({kinds[face] for face in roles["leftWall"] + roles["rightWall"]}, {"plane"})
            transition_ids = set(roles["transition"])
            self.assertEqual(len(transition_ids), 8)
            self.assertEqual({kinds[face] for face in transition_ids}, {"torus"})
        filtered = ring_grooves(faces, profile, {**definition, "minimumWidthMm": 4})
        self.assertEqual(len(filtered), 3)
        skipped = []
        limited = ring_grooves(faces, profile, {**definition, "maximumBottomLengthMm": 3.6}, skipped=skipped)
        self.assertEqual([round(row["parameters"]["widthMm"], 4) for row in limited], [4.2])
        rejected = [row for row in skipped if row["decision"] == "threshold"]
        self.assertEqual([row["failed"] for row in rejected], [["bottomLength"], ["bottomLength"]])

    def test_p02_manufacturing_features_cover_all_faces(self):
        from analyze import edge_owners, shaft_profile
        from radial_hole import radial_blind_holes, radial_holes
        from shaft_turning import axial_blind_holes, shaft_external_surfaces, shaft_planar_faces

        sample = Path(__file__).resolve().parents[2] / "piston_rod_samples" / "P02_radial_holes" / "model.step"
        solid = load_shape(sample)
        faces = solid.Faces()
        geometry, features = describe_faces(faces, solid)
        self.assertEqual(sum(row["type"] == "blind_hole" for row in features), 2)
        profile = shaft_profile(faces, features)
        definition = {"code": "SHAFT_RADIAL_HOLE", "name": "径向通孔", "maximumAngleDeviationDeg": 5}
        holes = radial_holes(features, profile, definition, skipped=[])
        self.assertEqual(len(holes), 1)
        self.assertAlmostEqual(holes[0]["parameters"]["diameterMm"], 8)
        self.assertAlmostEqual(holes[0]["parameters"]["axisAngleDeg"], 90)
        kinds = {face["id"]: face["kind"] for face in geometry}
        self.assertEqual({kinds[face] for face in holes[0]["faceRoles"]["bore"]}, {"cylinder"})
        skipped = []
        self.assertEqual(radial_holes(features, profile, {**definition, "minimumDiameterMm": 9}, skipped=skipped), [])
        self.assertEqual([row["failed"] for row in skipped], [["minimumDiameter"]])
        owners = edge_owners(faces)
        blind_definition = {**definition, "code": "SHAFT_RADIAL_BLIND_HOLE", "name": "径向盲孔"}
        blind = radial_blind_holes(features, faces, owners, profile, blind_definition, skipped=[])
        self.assertEqual(len(blind), 1)
        self.assertAlmostEqual(blind[0]["parameters"]["diameterMm"], 6)
        self.assertAlmostEqual(blind[0]["parameters"]["depthMm"], 12)
        self.assertAlmostEqual(blind[0]["parameters"]["axisAngleDeg"], 90)
        roles = blind[0]["faceRoles"]
        self.assertEqual(set(roles), {"bore", "floor"})
        self.assertEqual({kinds[face] for face in roles["bore"]}, {"cylinder"})
        self.assertEqual({kinds[face] for face in roles["floor"]}, {"plane"})
        skipped = []
        limited = {**blind_definition, "maximumDepthMm": 10}
        self.assertEqual(radial_blind_holes(features, faces, owners, profile, limited, skipped=skipped), [])
        self.assertEqual([row["failed"] for row in skipped], [["maximumHoleDepth"]])
        outside = shaft_external_surfaces([], profile, {"code": "SHAFT_EXTERNAL_CYLINDER", "name": "外圆"}, skipped=[])
        self.assertEqual([(row["parameters"]["diameterMm"], row["parameters"]["lengthMm"]) for row in outside],
                         [(40, 125), (32, 35)])
        ends = shaft_planar_faces(faces, owners, [], "shaft_end_face", profile,
                                 {"code": "SHAFT_FACE", "name": "端面"}, skipped=[])
        self.assertEqual([row["parameters"]["stationMm"] for row in ends], [0, 160])
        shoulders = shaft_planar_faces(faces, owners, [], "shaft_shoulder_face", profile,
                                      {"code": "SHAFT_SHOULDER_FACE", "name": "台阶肩面"}, skipped=[])
        self.assertEqual([(row["parameters"]["stationMm"], row["parameters"]["radialWidthMm"]) for row in shoulders],
                         [(125, 4)])
        axial = axial_blind_holes(features, faces, owners, profile,
                                 {"code": "SHAFT_AXIAL_BLIND_HOLE", "name": "轴向盲孔"}, skipped=[])
        self.assertEqual([(row["parameters"]["diameterMm"], row["parameters"]["depthMm"],
                           row["parameters"]["entryStationMm"], row["parameters"]["floorStationMm"]) for row in axial],
                         [(10, 40, 160, 120)])
        covered = {face for row in holes + blind + outside + ends + shoulders + axial for face in row["faceIds"]}
        self.assertEqual(covered, set(kinds))


class SampleCoverageTests(unittest.TestCase):
    def test_terminal_face_combines_annular_fragments_without_a_fixed_slot_count(self):
        import cadquery as cq
        from analyze import edge_owners, shaft_profile
        from sample_features import ShaftGeometry
        from shaft_bore import rounded_terminal_faces

        definition = {"code": "SHAFT_FACE", "name": "端面"}
        sleeve = cq.Workplane("XY").circle(10).circle(7).extrude(30)
        cutter = cq.Workplane("XY").box(7, 2, 3).translate((9, 0, 29.5))
        for count in (0, 1, 2, 5):
            with self.subTest(slots=count):
                part = sleeve
                for index in range(count):
                    part = part.cut(cutter.rotate((0, 0, 0), (0, 0, 1), 360 * index / count))
                solid = part.val()
                faces = solid.Faces()
                _, raw = describe_faces(faces, solid)
                g = ShaftGeometry(faces, raw, edge_owners(faces), shaft_profile(faces, raw))
                results = rounded_terminal_faces(g, faces, [], definition, skipped=[])
                self.assertEqual(len(results), 2)
                end = max(results, key=lambda row: row["parameters"]["stationMm"])
                self.assertEqual(len(end["faceRoles"]["surface"]), max(count, 1))
                self.assertAlmostEqual(end["parameters"]["stationMm"], 30)
                self.assertAlmostEqual(end["parameters"]["diameterMm"], 20)

    def test_remaining_catia_samples_keep_transition_faces_with_their_parent_feature(self):
        from analyze import edge_owners, shaft_profile
        from ring_groove import ring_grooves
        from sample_features import ShaftGeometry
        from shaft_bore import recessed_radial_windows, rounded_radial_slots, rounded_terminal_faces, stepped_bores, transverse_bore_pairs

        root = Path(__file__).resolve().parents[2] / "零件解析文件"
        def context(part):
            solid = load_shape(root / f"{part}.catia-recognition" / "viewable.derived.stp")
            faces = solid.Faces()
            _, raw = describe_faces(faces, solid)
            return solid, faces, ShaftGeometry(faces, raw, edge_owners(faces), shaft_profile(faces, raw))

        _, faces, g = context("A066Z-107")
        ring_rule = {"code": "SHAFT_RING_GROOVE", "name": "外圆环槽", "minimumWidthMm": 0.2, "minimumDepthMm": 0.1}
        grooves = ring_grooves(faces, g.profile, ring_rule)
        self.assertEqual(sorted(round(row["parameters"]["widthMm"], 3) for row in grooves), [3.5, 5.3])
        terminals = rounded_terminal_faces(g, faces, grooves, {"code": "SHAFT_FACE", "name": "端面"}, skipped=[])
        self.assertEqual(len(terminals), 2)
        self.assertTrue(all(row["faceRoles"]["rounds"] for row in terminals))
        self.assertEqual(sum("cones" in row["faceRoles"] for row in terminals), 1)

        solid, _, g = context("A119Z-0009")
        slots = rounded_radial_slots(g, {"code": "SHAFT_ROUNDED_RADIAL_SLOT", "name": "径向圆角开口槽"}, skipped=[])
        self.assertEqual(Counter((round(row["parameters"]["widthMm"]), row["parameters"]["radiusMm"]) for row in slots),
                         {(6, 1): 6, (15, 3): 4})
        window_rule = {"code": "SHAFT_RECESSED_RADIAL_WINDOW", "name": "带径向贯通窗口的复合凹槽"}
        windows = recessed_radial_windows(g, solid, window_rule, skipped=[])
        self.assertEqual(len(windows), 6)
        self.assertEqual(len({face for row in windows for face in row["faceIds"]}), 120)
        screenshot_faces = {f"S001-F{i:06}" for i in (110, 111, 112, 113, 114, 115, 116, 162)}
        self.assertEqual(sum(screenshot_faces <= set(row["faceIds"]) for row in windows), 1)
        for row in windows:
            params = row["parameters"]
            self.assertAlmostEqual(params["widthMm"], 12)
            self.assertAlmostEqual(params["heightMm"], 6)
            self.assertEqual(params["patternCount"], 6)
            self.assertAlmostEqual(params["patternSpacingDeg"], 60)

        solid, _, g = context("E008-4211-121")
        self.assertEqual(recessed_radial_windows(g, solid, window_rule, skipped=[]), [])
        bore = stepped_bores(g, {"code": "SHAFT_STEPPED_AXIAL_BORE", "name": "轴向多段内孔"}, skipped=[])
        self.assertEqual([row["parameters"]["segmentCount"] for row in bore], [11])
        pairs = transverse_bore_pairs(g, [], {"code": "SHAFT_TRANSVERSE_BORE_PAIR", "name": "横向同轴孔组"}, skipped=[])
        self.assertEqual([(row["parameters"]["diameterMm"], round(row["parameters"]["gapMm"])) for row in pairs], [(30, 47)])
        self.assertEqual(len(pairs[0]["faceRoles"]["chamfers"]), 8)

    def test_a092_and_a095_use_shared_topology_for_bores_and_rounded_shoulders(self):
        from analyze import analyze

        root = Path(__file__).resolve().parents[2] / "零件解析文件"
        codes = ("SHAFT_RING_GROOVE", "SHAFT_EXTERNAL_CYLINDER", "SHAFT_FACE", "SHAFT_SHOULDER_FACE", "SHAFT_STEPPED_AXIAL_BORE",
                 "SHAFT_CONICAL_BORE_WITH_PORT", "SHAFT_ROUNDED_FLATS_BAND", "SHAFT_RADIAL_HOLE", "SHAFT_ROUNDED_RADIAL_SLOT")
        definitions = {code: {"code": code, "name": code, "minimumWidthMm": 0.2, "minimumDepthMm": 0.1,
                              "maximumBottomLengthMm": 10, "maximumAngleDeviationDeg": 5} for code in codes}
        for name in ("A092-0003", "A095-0007"):
            with self.subTest(part=name), TemporaryDirectory() as directory:
                job = Path(directory)
                shutil.copyfile(root / f"{name}.catia-recognition" / "viewable.derived.stp", job / "input.step")
                (job / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}), encoding="utf-8")
                analyze(job, "STEP")
                result = json.loads((job / "result.json").read_text(encoding="utf-8"))
                rows = [row for row in result["features"] if "definition" in row]
                self.assertFalse(any(row["type"] == "radial_through_hole" for row in rows))
                bore = next(row for row in rows if row["type"] == "stepped_axial_bore")
                kinds = {face["id"]: face["kind"] for face in result["geometry"]}
                self.assertTrue(all(kinds[face] == "cylinder" for face in bore["faceRoles"]["bore"]))
                shoulders = [row for row in rows if row["type"] == "shaft_shoulder_face"]
                self.assertTrue(all(row["faceRoles"]["rounds"] for row in shoulders))
                slots = [row for row in rows if row["type"] == "rounded_radial_slot"]
                if name.startswith("A092"):
                    self.assertEqual(bore["parameters"]["segmentCount"], 6)
                    self.assertAlmostEqual(bore["parameters"]["minimumDiameterMm"], 31.539)
                    self.assertEqual(len(shoulders), 1)
                    self.assertAlmostEqual(shoulders[0]["parameters"]["stationMm"], 1250)
                    skipped = [row for row in result["manufacturingPlan"]["skipped"] if row["failed"] == ["bottomLength"]]
                    self.assertEqual(len(skipped), 2)
                    self.assertEqual(sorted(row["faceRoles"]["floor"][0] for row in slots),
                                     [f"S001-F{index:06}" for index in (104, 122, 154, 157)])
                    slot_width = 4
                else:
                    end = next(row for row in rows if row["type"] == "shaft_end_face" and row["parameters"]["stationMm"] > 119)
                    self.assertEqual(end["faceRoles"]["surface"], [f"S001-F{i:06}" for i in (108, 122, 136, 138)])
                    self.assertAlmostEqual(end["parameters"]["areaMm2"], 31.30335, places=4)
                    self.assertEqual(sorted(row["faceRoles"]["floor"][0] for row in slots),
                                     [f"S001-F{index:06}" for index in (88, 103, 119, 133)])
                    slot_width = 3
                    self.assertEqual(bore["parameters"]["segmentCount"], 2)
                    self.assertEqual(len(shoulders), 2)
                    port = next(row for row in rows if row["type"] == "conical_bore_with_port")
                    self.assertAlmostEqual(port["parameters"]["diameterMm"], 4.134)
                    self.assertAlmostEqual(port["parameters"]["portDiameterMm"], 2.459)
                    self.assertAlmostEqual(port["parameters"]["depthMm"], 31.193383, places=5)
                    self.assertEqual(set(port["faceRoles"]), {"bore", "port", "tip", "entry", "portEntry"})
                    band = next(row for row in rows if row["type"] == "rounded_opposed_flats_band")
                    self.assertAlmostEqual(band["parameters"]["acrossFlatsMm"], 16)
                    self.assertAlmostEqual(band["parameters"]["lengthMm"], 3)
                    self.assertAlmostEqual(band["parameters"]["radiusMm"], 0.1)
                for slot in slots:
                    self.assertAlmostEqual(slot["parameters"]["widthMm"], slot_width)
                    self.assertAlmostEqual(slot["parameters"]["radiusMm"], 0.3)
                    self.assertEqual(len(slot["faceRoles"]["walls"]), 2)
                    self.assertEqual(len(slot["faceRoles"]["rounds"]), 2)
                    self.assertEqual([kinds[face] for face in slot["faceRoles"]["rimRounds"]], ["torus", "torus"])

    def test_all_four_samples_cover_their_imported_faces(self):
        from analyze import analyze

        samples = Path(__file__).resolve().parents[2] / "piston_rod_samples"
        definitions = {code: {"code": code, "name": code, "minimumWidthMm": 0.2, "minimumDepthMm": 0.1,
                              "maximumAngleDeviationDeg": 5}
                       for code in (
                           "SHAFT_RING_GROOVE", "SHAFT_RADIAL_HOLE", "SHAFT_RADIAL_BLIND_HOLE",
                           "SHAFT_EXTERNAL_CYLINDER", "SHAFT_FACE", "SHAFT_SHOULDER_FACE", "SHAFT_AXIAL_BLIND_HOLE",
                           "SHAFT_FLAT", "SHAFT_CHAMFER", "SHAFT_ROUND_KEYWAY", "SHAFT_INTERSECTING_OIL_HOLES",
                           "SHAFT_INTEGRAL_EYE", "SHAFT_EYE_HOLE", "SHAFT_FORK_EARS", "SHAFT_FORK_SLOT", "SHAFT_FORK_HOLES",
                           "PISTON_ROD_OPPOSED_WRENCH_FLATS", "PISTON_ROD_SINGLE_EYE_END", "PISTON_ROD_CLEVIS_END")}
        cases = {
            "P01_wrench_flats": (16, {"ring_groove": 1, "shaft_external_surface": 3, "shaft_end_face": 2,
                                     "shaft_shoulder_face": 1, "shaft_milled_flat": 2, "shaft_end_chamfer": 1,
                                     "opposed_wrench_flats": 1}),
            "P03_integral_eye": (12, {"shaft_external_surface": 1, "shaft_end_face": 1, "integral_eye": 1,
                                     "eye_through_hole": 1, "single_eye_end": 1}),
            "P04_integral_clevis": (15, {"shaft_external_surface": 1, "shaft_end_face": 1, "fork_ears": 1,
                                        "fork_slot": 1, "fork_coaxial_holes": 1, "clevis_end": 1}),
            "P05_compound": (27, {"ring_groove": 1, "radial_through_hole": 1, "shaft_external_surface": 4,
                                  "shaft_end_face": 2, "shaft_shoulder_face": 2, "shaft_milled_flat": 2,
                                  "shaft_end_chamfer": 1, "round_ended_keyway": 1, "intersecting_oil_holes": 1,
                                  "opposed_wrench_flats": 1}),
        }
        for name, (face_count, expected) in cases.items():
            with self.subTest(sample=name), TemporaryDirectory() as directory:
                job = Path(directory)
                shutil.copyfile(samples / name / "model.step", job / "input.step")
                (job / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}), encoding="utf-8")
                analyze(job, "STEP")
                result = json.loads((job / "result.json").read_text(encoding="utf-8"))
                rows = [row for row in result["features"] if "definition" in row]
                self.assertEqual(Counter(row["type"] for row in rows), expected)
                actual_faces = {face["id"] for face in result["geometry"]}
                self.assertEqual(len(actual_faces), face_count)
                self.assertEqual({face for row in rows for face in row["faceIds"]}, actual_faces)
                self.assertEqual(result["manufacturingPlan"]["skipped"], [])
                by_kind = {row["type"]: row for row in rows}
                if name.startswith(("P01", "P05")):
                    flats = by_kind["opposed_wrench_flats"]
                    self.assertAlmostEqual(flats["parameters"]["acrossFlatsMm"], 24)
                    self.assertAlmostEqual(flats["parameters"]["lengthMm"], 25 if name.startswith("P01") else 15)
                    self.assertEqual(len(flats["faceRoles"]["flats"]), 2)
                    self.assertEqual(set(flats["faceIds"]), {
                        face for row in rows if row["type"] == "shaft_milled_flat" for face in row["faceIds"]})
                if name.startswith("P03"):
                    eye = by_kind["single_eye_end"]
                    self.assertAlmostEqual(eye["parameters"]["boreDiameterMm"], 16)
                    self.assertAlmostEqual(eye["parameters"]["thicknessMm"], 20)
                    self.assertEqual(set(eye["faceIds"]), set(by_kind["integral_eye"]["faceIds"] + by_kind["eye_through_hole"]["faceIds"]))
                if name.startswith("P04"):
                    self.assertAlmostEqual(by_kind["fork_slot"]["parameters"]["widthMm"], 14)
                    self.assertEqual(len(by_kind["fork_coaxial_holes"]["faceRoles"]), 2)
                    clevis = by_kind["clevis_end"]
                    for key, value in {"overallWidthMm": 36, "slotWidthMm": 14, "boreDiameterMm": 14}.items():
                        self.assertAlmostEqual(clevis["parameters"][key], value)
                    self.assertEqual(set(clevis["faceIds"]), {face for kind in ("fork_ears", "fork_slot", "fork_coaxial_holes")
                                                             for face in by_kind[kind]["faceIds"]})
                if name.startswith("P05"):
                    keyway = by_kind["round_ended_keyway"]["parameters"]
                    self.assertEqual((keyway["widthMm"], keyway["lengthMm"], keyway["depthMm"]), (8, 28, 5))
                    connected = by_kind["intersecting_oil_holes"]["parameters"]
                    self.assertEqual((connected["portDiameterMm"], connected["diameterMm"], connected["depthMm"]), (5, 10, 85))


if __name__ == "__main__":
    unittest.main()
