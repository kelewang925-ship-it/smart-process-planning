import json
import math
import os
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
import unittest

import cadquery as cq

from analyze import analyze, describe_faces, load_shape, shaft_profile
from feature_engine import GeometryContext, JavaScriptWorker, run_plan
from feature_shadow import comparison, load_shadow_plan
from ring_groove import ring_grooves
from sample_features import ShaftGeometry
from shaft_bore import rounded_terminal_faces
from shaft_edges import edge_owners
from topology import SharedEdges


class FeatureShadowTest(unittest.TestCase):
    def test_configurable_plan_declares_separate_javascript_algorithms(self):
        plan = load_shadow_plan()
        self.assertEqual({row["code"] for row in plan}, {
            "SHAFT_EXTERNAL_CYLINDER", "SHAFT_FACE", "SHAFT_RADIAL_HOLE", "SHAFT_RING_GROOVE",
            "SHAFT_ROUND_KEYWAY", "SHAFT_KEYED_SHAFT", "SHAFT_HOLE_PATTERN", "SHAFT_SHAFT_WITH_FLATS",
            "SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE", "SHAFT_CHAMFER", "SHAFT_AXIAL_BLIND_HOLE",
            "SHAFT_CENTER_HOLE_CANDIDATE", "SHAFT_INTERNAL_SHOULDER_OR_FLOOR", "SHAFT_COMPOUND_SHAFT",
            "SHAFT_EXTERNAL_CONE", "SHAFT_ECCENTRIC_JOURNAL",
            "SHAFT_INTERNAL_ANNULAR_GROOVE", "SHAFT_COUNTERBORED_HOLE",
            "SHAFT_KEYWAY_CANDIDATE", "SHAFT_AXIAL_OPEN_SLOT",
        })
        bore_variants = [row for row in plan if "variant" in row["config"]]
        self.assertEqual({row["config"]["variant"] for row in bore_variants}, {"annularGroove", "counterbore"})
        # one source serves the two bore variants and one serves the two flat slot entries
        self.assertEqual(len({row["algorithm"]["sourceHash"] for row in plan}), len(plan) - 2)
        key = next(row for row in plan if row["code"] == "SHAFT_KEYED_SHAFT")
        self.assertEqual({item["code"] for item in key["execution"]["dependencies"] if not item.get("optional")},
                         {"SHAFT_EXTERNAL_CYLINDER", "SHAFT_ROUND_KEYWAY"})

    def test_comparison_reports_parameter_and_role_differences_per_face_group(self):
        physical = {"definition": {"code": "MEASURED"}, "faceIds": ["one", "two"],
                    "faceRoles": {"left": ["one"], "right": ["two"]}, "parameters": {"area": math.pi}}
        near = {**physical, "faceIds": ["two", "one"], "parameters": {"area": math.pi + 1e-9}}
        changed = {**physical, "faceRoles": {"left": ["two"], "right": ["one"]}, "parameters": {"area": 12.}}
        self.assertFalse(comparison([physical], [near])["different"])
        self.assertEqual(comparison([physical], [changed])["different"][0]["fields"], ["faceRoles", "parameters.area"])
        self.assertEqual(len(comparison([physical], [])["missing"]), 1)
        self.assertEqual(len(comparison([], [physical])["extra"]), 1)

    def test_explicit_legacy_snapshot_controls_selection_and_overrides(self):
        plan = load_shadow_plan({"SHAFT_RING_GROOVE": {"minimumWidthMm": 2,
                                                      "basicInfo": [{"key": "minimumWidthMm", "value": 1}]}})
        self.assertEqual([row["code"] for row in plan], ["SHAFT_RING_GROOVE"])
        self.assertEqual(plan[0]["config"]["minimumWidthMm"], 2)
        self.assertEqual(load_shadow_plan({}), [])

    def test_tuple_vector_matches_json_array_without_relaxing_direction(self):
        feature = {"definition": {"code": "VECTOR"}, "faceIds": ["one"], "faceRoles": {"surface": ["one"]}}
        baseline = {**feature, "parameters": {"axis": (0, 0, 1)}}
        self.assertFalse(comparison([baseline], [{**feature, "parameters": {"axis": [0, 0, 1]}}])["different"])
        self.assertTrue(comparison([baseline], [{**feature, "parameters": {"axis": [0, 0, -1]}}])["different"])

    def test_batch_pulls_in_required_javascript_dependencies(self):
        plan = load_shadow_plan(codes=["SHAFT_KEYED_SHAFT", "SHAFT_HOLE_PATTERN"])
        # External cylinders and end faces read the shared groove ownership instead of the ring
        # groove result, so the ring groove is no longer a JavaScript dependency of either.
        self.assertEqual({row["code"] for row in plan}, {
            "SHAFT_KEYED_SHAFT", "SHAFT_HOLE_PATTERN", "SHAFT_EXTERNAL_CYLINDER", "SHAFT_ROUND_KEYWAY",
            "SHAFT_KEYWAY_CANDIDATE",
        })
        with self.assertRaisesRegex(ValueError, "UNKNOWN"):
            load_shadow_plan(codes=["UNKNOWN"])


@unittest.skipUnless(os.environ.get("CAD_FEATURE_TEST_NODE"), "Set a trusted local Node executable for geometry variants")
class FeatureVariantTest(unittest.TestCase):
    def compare_batch(self, code, solid, expected_count, *, protect_legacy_claims=True):
        plan = load_shadow_plan(codes=[code])
        definition = next(row for row in plan if row["code"] == code)
        codes = [code, *(row["code"] for row in definition["execution"].get("dependencies", ()))]
        definitions = {key: {"code": key, "name": key} for key in codes}
        definitions.get("SHAFT_RADIAL_HOLE", {}).update(maximumAngleDeviationDeg=5)
        worker = JavaScriptWorker(os.environ["CAD_FEATURE_TEST_NODE"], wall_seconds=10, cpu_milliseconds=700)
        result = {}

        def compare(geometry, _, legacy):
            baseline = legacy.results_by_code.get(code, [])
            # The plan replaces the legacy recognizer of every code it contains, so those rows must not
            # keep claiming faces while the plan is compared to them.
            actual = run_plan(geometry, plan, worker, trial=True, legacy_results=legacy.results_by_code,
                              first_feature_number=legacy.primitive_count + len(legacy.matches) + 1,
                              protect_legacy_claims=protect_legacy_claims,
                              retired_codes=tuple(row["code"] for row in plan))
            self.assertEqual(len(baseline), expected_count)
            self.assertFalse(actual["reviewRequired"], actual["executions"])
            rows = [row for row in actual["features"] if row["definition"]["code"] == code]
            self.assertEqual(len(rows), expected_count)
            self.assertFalse(any(comparison(baseline, rows, legacy.matches, actual["features"]).values()))
            result.update(actual)

        with TemporaryDirectory() as folder:
            directory = Path(folder)
            if isinstance(solid, Path):
                copyfile(solid, directory / "input.step")
            else:
                solid.exportStep(str(directory / "input.step"))
            (directory / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}), encoding="utf-8")
            analyze(directory, "STEP", recognition_trial=compare)
        return [row for row in result["features"] if row["definition"]["code"] == code]

    def test_equal_spacing_and_off_pitch_radial_holes(self):
        for stations, expected in [((20, 45, 70), 1), ((20, 45, 73), 0), ((20, 45), 0)]:
            with self.subTest(stations=stations):
                shaft = cq.Solid.makeCylinder(15, 100)
                for station in stations:
                    shaft = shaft.cut(cq.Solid.makeCylinder(2, 40, cq.Vector(-20, 0, station), cq.Vector(1, 0, 0)))
                rows = self.compare_batch("SHAFT_HOLE_PATTERN", shaft, expected)
                if rows:
                    self.assertAlmostEqual(rows[0]["parameters"]["spacingMm"], 25)
                    self.assertEqual(len(rows[0]["subFeatureIds"]), 3)

    def test_opposed_flats_preferred_over_duplicate_single_flats(self):
        shaft = cq.Solid.makeCylinder(15, 100)
        flats = shaft.cut(cq.Solid.makeBox(10, 40, 30, cq.Vector(12, -20, 25)),
                          cq.Solid.makeBox(10, 40, 30, cq.Vector(-22, -20, 25)))
        rows = self.compare_batch("SHAFT_SHAFT_WITH_FLATS", flats, 1)
        self.assertEqual(rows[0]["parameters"]["flatCount"], 2)
        self.assertEqual(rows[0]["parameters"]["acrossFlatsMm"], 24)
        self.compare_batch("SHAFT_SHAFT_WITH_FLATS", shaft, 0)

    def test_cross_passage_excludes_parent_floor_and_keeps_function_unverified(self):
        source = Path(__file__).resolve().parents[2] / "piston_rod_samples/P05_compound/model.step"
        rows = self.compare_batch("SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE", source, 1)
        self.assertEqual(set(rows[0]["faceIds"]), {*rows[0]["faceRoles"]["axialBore"], *rows[0]["faceRoles"]["crossBores"]})
        self.assertEqual(rows[0]["parameters"]["functionEvidence"], "unverified")
        self.compare_batch("SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE", cq.Solid.makeCylinder(15, 100), 0)

    def test_terminal_chamfer_uses_cone_geometry_and_excludes_internal_shoulder(self):
        shaft = cq.Solid.makeCylinder(15, 60)
        chamfered = shaft.fuse(cq.Solid.makeCone(15, 14, 1, cq.Vector(0, 0, 60)))
        rows = self.compare_batch("SHAFT_CHAMFER", chamfered, 1, protect_legacy_claims=False)
        self.assertAlmostEqual(rows[0]["parameters"]["radialWidthMm"], 1)
        stepped = chamfered.fuse(cq.Solid.makeCylinder(14, 20, cq.Vector(0, 0, 61)))
        self.compare_batch("SHAFT_CHAMFER", stepped, 0, protect_legacy_claims=False)

    def test_axial_blind_hole_reuses_measured_floor_and_rejects_offset_tool(self):
        shaft = cq.Solid.makeCylinder(15, 100)
        centered = shaft.cut(cq.Solid.makeCylinder(4, 35, cq.Vector(0, 0, -5)))
        turned = centered.rotate(cq.Vector(), cq.Vector(0, 1, 0), 35).translate(cq.Vector(2, 3, 8))
        rows = self.compare_batch("SHAFT_AXIAL_BLIND_HOLE", turned, 1, protect_legacy_claims=False)
        self.assertAlmostEqual(rows[0]["parameters"]["depthMm"], 30)
        self.assertAlmostEqual(rows[0]["parameters"]["diameterMm"], 8)
        displaced = shaft.cut(cq.Solid.makeCylinder(4, 35, cq.Vector(2, 0, -5)))
        self.compare_batch("SHAFT_AXIAL_BLIND_HOLE", displaced, 0, protect_legacy_claims=False)

    def test_center_hole_keeps_geometric_evidence_and_unverified_purpose(self):
        shaft = cq.Solid.makeCylinder(15, 100)
        bore = cq.Solid.makeCylinder(2, 20, cq.Vector(0, 0, 76))
        tip = cq.Solid.makeCone(0, 2, 2, cq.Vector(0, 0, 74))
        for end_radius, expected in [(2 + 4 * math.tan(math.pi / 6), 1), (6, 0)]:
            with self.subTest(end_radius=end_radius):
                seat = cq.Solid.makeCone(2, end_radius, 4, cq.Vector(0, 0, 96))
                rows = self.compare_batch("SHAFT_CENTER_HOLE_CANDIDATE", shaft.cut(bore.fuse(tip, seat)), expected)
                if rows:
                    self.assertAlmostEqual(rows[0]["parameters"]["angleDeg"], 60)
                    self.assertEqual(rows[0]["parameters"]["candidateType"], "unverified")

    def test_floor_projection_uses_exact_area_and_preserves_owning_bore(self):
        stock = cq.Solid.makeCylinder(15, 100)
        bore = cq.Solid.makeCylinder(4, 30, cq.Vector(0, 0, 70))
        flat, = self.compare_batch("SHAFT_INTERNAL_SHOULDER_OR_FLOOR", stock.cut(bore), 1)
        self.assertAlmostEqual(flat["parameters"]["areaMm2"], math.pi * 16, places=10)
        self.assertEqual(flat["parameters"]["parentFeatureId"], flat["subFeatureIds"][0])
        tip = cq.Solid.makeCone(0, 4, 2, cq.Vector(0, 0, 68))
        conical, = self.compare_batch("SHAFT_INTERNAL_SHOULDER_OR_FLOOR", stock.cut(bore.fuse(tip)), 1)
        self.assertEqual(conical["parameters"]["floorType"], "cone")
        self.assertTrue(conical["faceRoles"]["conicalFloor"])

    def test_flat_bottom_keyway_distinguishes_closed_open_and_round_ended_slots(self):
        shaft = cq.Solid.makeCylinder(15, 100)
        closed = shaft.cut(cq.Solid.makeBox(8, 7, 40, cq.Vector(-4, 9, 30)))
        row, = self.compare_batch("SHAFT_KEYWAY_CANDIDATE", closed, 1, protect_legacy_claims=False)
        self.assertEqual(row["parameters"]["endTypes"], ["flat", "flat"])
        self.assertEqual((row["parameters"]["widthMm"], row["parameters"]["depthMm"],
                          row["parameters"]["lengthMm"]), (8, 6, 40))
        self.assertEqual((row["parameters"]["startMm"], row["parameters"]["endMm"]), (30, 70))
        self.assertEqual(len(row["faceRoles"]["walls"]), 2)
        self.assertEqual(len(row["faceRoles"]["ends"]), 2)

        single = shaft.cut(cq.Solid.makeBox(8, 7, 80, cq.Vector(-4, 9, 30)))
        row, = self.compare_batch("SHAFT_KEYWAY_CANDIDATE", single, 1, protect_legacy_claims=False)
        self.assertEqual(row["parameters"]["endTypes"], ["flat", "open"])
        self.assertEqual((row["parameters"]["openings"], row["parameters"]["lengthMm"]), (1, 70))

        capsule = cq.Solid.makeBox(8, 7, 32, cq.Vector(-4, 9, 34)).fuse(
            cq.Solid.makeCylinder(4, 7, cq.Vector(0, 9, 34), cq.Vector(0, 1, 0)),
            cq.Solid.makeCylinder(4, 7, cq.Vector(0, 9, 66), cq.Vector(0, 1, 0)))
        row, = self.compare_batch("SHAFT_KEYWAY_CANDIDATE", shaft.cut(capsule), 1, protect_legacy_claims=False)
        self.assertEqual(row["parameters"]["endTypes"], ["round", "round"])
        self.assertAlmostEqual(row["parameters"]["lengthMm"], 40)

    def test_flat_keyway_rejects_plain_and_through_slots_and_keeps_open_slots(self):
        shaft = cq.Solid.makeCylinder(15, 100)
        self.compare_batch("SHAFT_KEYWAY_CANDIDATE", shaft, 0)
        through = shaft.cut(cq.Solid.makeBox(8, 7, 120, cq.Vector(-4, 9, -10)))
        self.compare_batch("SHAFT_KEYWAY_CANDIDATE", through, 0)
        row, = self.compare_batch("SHAFT_AXIAL_OPEN_SLOT", through, 1, protect_legacy_claims=False)
        self.assertEqual(row["parameters"]["endTypes"], ["open", "open"])
        self.assertEqual((row["parameters"]["openings"], row["parameters"]["lengthMm"]), (2, 100))

    def test_cylindrical_floor_recesses_stay_axial_open_slots(self):
        outer = cq.Solid.makeCylinder(29, 80)
        tooth = cq.Solid.makeBox(12, 10, 80, cq.Vector(23, -5, 0)).intersect(outer)
        spline = cq.Solid.makeCylinder(26, 80).fuse(*(tooth.rotate(cq.Vector(), cq.Vector(0, 0, 1), angle)
                                                     for angle in range(0, 360, 45))).clean()
        rows = self.compare_batch("SHAFT_AXIAL_OPEN_SLOT", spline, 8, protect_legacy_claims=False)
        self.assertTrue(all(row["parameters"]["floorKind"] == "cylinder" for row in rows))
        self.assertEqual({round(row["parameters"]["mouthWidthMm"], 6) for row in rows}, {12.624455})
        self.compare_batch("SHAFT_KEYWAY_CANDIDATE", spline, 0)

    def test_compound_shaft_requires_multiple_categories_and_preserves_body_references(self):
        samples = Path(__file__).resolve().parents[2] / "piston_rod_samples"
        row, = self.compare_batch("SHAFT_COMPOUND_SHAFT", samples / "P05_compound/model.step", 1)
        self.assertEqual(row["parameters"]["categories"], ["孔", "扁位", "槽"])
        self.assertGreater(len(row["subFeatureIds"]), len(row["parameters"]["childFeatureIds"]))
        shaft = cq.Solid.makeCylinder(15, 100)
        holes = shaft.cut(cq.Solid.makeCylinder(2, 40, cq.Vector(-20, 0, 25), cq.Vector(1, 0, 0)))
        self.compare_batch("SHAFT_COMPOUND_SHAFT", holes, 0)

    def test_exterior_cone_requires_both_rings_and_supports_split_fillets(self):
        stock = cq.Solid.makeCylinder(15, 60)
        cone = cq.Solid.makeCone(15, 8, 20, cq.Vector(0, 0, 60))
        tip = cq.Solid.makeCylinder(8, 15, cq.Vector(0, 0, 80))
        row, = self.compare_batch("SHAFT_EXTERNAL_CONE", stock.fuse(cone, tip), 1, protect_legacy_claims=False)
        self.assertEqual(row["parameters"]["diametersMm"], [30, 16])
        self.compare_batch("SHAFT_EXTERNAL_CONE", stock.fuse(cone), 0, protect_legacy_claims=False)
        catia = Path(__file__).resolve().parents[2] / "零件解析文件/A092-0003.catia-recognition/viewable.derived.stp"
        split, = self.compare_batch("SHAFT_EXTERNAL_CONE", catia, 1, protect_legacy_claims=False)
        self.assertEqual(len(split["faceIds"]), 2)
        self.assertAlmostEqual(split["parameters"]["halfAngleDeg"], 30)

    def test_eccentric_journal_rejects_transverse_boss_and_coaxial_sections(self):
        stock = cq.Solid.makeCylinder(15, 75)
        journal = cq.Solid.makeCylinder(6, 20, cq.Vector(4, 0, 75))
        solid = stock.fuse(journal).rotate(cq.Vector(), cq.Vector(0, 1, 0), 35).translate(cq.Vector(1, 2, 3))
        row, = self.compare_batch("SHAFT_ECCENTRIC_JOURNAL", solid, 1, protect_legacy_claims=False)
        self.assertAlmostEqual(row["parameters"]["offsetMm"], 4)
        self.assertAlmostEqual(row["parameters"]["lengthMm"], 20)
        coaxial = cq.Solid.makeCylinder(6, 20, cq.Vector(0, 0, 75))
        boss = cq.Solid.makeCylinder(6, 20, cq.Vector(0, 0, 40), cq.Vector(1, 0, 0))
        for addition in (coaxial, boss):
            self.compare_batch("SHAFT_ECCENTRIC_JOURNAL", stock.fuse(addition), 0, protect_legacy_claims=False)

    def test_annular_groove_and_entry_counterbore_are_distinguished_by_shared_ring_topology(self):
        stock = cq.Solid.makeCylinder(15, 100)
        bore = cq.Solid.makeCylinder(4, 110, cq.Vector(0, 0, -5))
        groove = stock.cut(bore.fuse(cq.Solid.makeCylinder(6, 5, cq.Vector(0, 0, 40))))
        counterbore = stock.cut(bore.fuse(cq.Solid.makeCylinder(6, 15, cq.Vector(0, 0, -5))))
        internal = "SHAFT_INTERNAL_ANNULAR_GROOVE"
        entry = "SHAFT_COUNTERBORED_HOLE"
        row, = self.compare_batch(internal, groove, 1, protect_legacy_claims=False)
        self.assertAlmostEqual(row["parameters"]["depthMm"], 2)
        self.compare_batch(entry, groove, 0, protect_legacy_claims=False)
        row, = self.compare_batch(entry, counterbore, 1, protect_legacy_claims=False)
        self.assertAlmostEqual(row["parameters"]["counterboreDepthMm"], 10)
        self.compare_batch(internal, counterbore, 0, protect_legacy_claims=False)

    def compare_terminal_faces(self, solid):
        faces = solid.Faces()
        owners = edge_owners(faces)
        topology = SharedEdges(faces, owners)
        rows, primitives = describe_faces(faces, solid, owners)
        profile = shaft_profile(faces, primitives, owners, topology=topology)
        old_context = ShaftGeometry(faces, primitives, owners, profile, topology=topology)
        reference = rounded_terminal_faces(old_context, faces, [], {"code": "SHAFT_FACE", "name": "端面"}, skipped=[])
        geometry = GeometryContext(rows, primitives, topology, profile, {}, [], [])
        plan = [definition for definition in load_shadow_plan() if definition["code"] == "SHAFT_FACE"]
        worker = JavaScriptWorker(os.environ["CAD_FEATURE_TEST_NODE"], wall_seconds=8, cpu_milliseconds=700)
        dynamic = run_plan(geometry, plan, worker, trial=True)
        self.assertEqual(dynamic["executions"][0]["status"], "SUCCESS")
        self.assertEqual(comparison(reference, dynamic["features"]), {"missing": [], "extra": [], "different": []})
        return dynamic["features"]

    def test_rounded_terminal_retains_its_transition_face(self):
        shaft = cq.Solid.makeCylinder(10, 60)
        upper = [edge for edge in shaft.Edges() if edge.geomType() == "CIRCLE" and edge.Center().z > 59]
        rows = self.compare_terminal_faces(shaft.fillet(2, upper))
        self.assertEqual(len(rows), 2)
        self.assertEqual(sum(bool(row["faceRoles"]["rounds"]) for row in rows), 1)

    def test_radial_slots_divide_the_terminal_without_new_instances(self):
        sleeve = cq.Workplane("XY").circle(10).circle(7).extrude(30)
        cutter = cq.Workplane("XY").box(7, 2, 3).translate((9, 0, 29.5))
        for count in (0, 1, 2, 5):
            with self.subTest(slots=count):
                part = sleeve
                for index in range(count):
                    part = part.cut(cutter.rotate((0, 0, 0), (0, 0, 1), 360 * index / count))
                rows = self.compare_terminal_faces(part.val())
                self.assertEqual(len(rows), 2)
                terminal = max(rows, key=lambda row: row["parameters"]["stationMm"])
                self.assertEqual(len(terminal["faceRoles"]["surface"]), max(count, 1))

    def test_catia_derived_step_preserves_groove_and_terminal_rounds(self):
        root = Path(__file__).resolve().parents[2]
        solid = load_shape(root / "零件解析文件/A066Z-107.catia-recognition/viewable.derived.stp")
        faces = solid.Faces()
        owners = edge_owners(faces)
        topology = SharedEdges(faces, owners)
        rows, primitives = describe_faces(faces, solid, owners)
        profile = shaft_profile(faces, primitives, owners, topology=topology)
        old_context = ShaftGeometry(faces, primitives, owners, profile, topology=topology)
        geometry = GeometryContext(rows, primitives, topology, profile, {}, [], [])
        codes = {"SHAFT_RING_GROOVE", "SHAFT_FACE"}
        plan = [definition for definition in load_shadow_plan() if definition["code"] in codes]
        old_grooves = ring_grooves(faces, profile, {**plan[0]["config"], **plan[0]})
        old_ends = rounded_terminal_faces(old_context, faces, old_grooves, plan[1], skipped=[])
        worker = JavaScriptWorker(os.environ["CAD_FEATURE_TEST_NODE"], wall_seconds=8, cpu_milliseconds=700)
        dynamic = run_plan(geometry, plan, worker, trial=True)
        self.assertEqual([row["status"] for row in dynamic["executions"]], ["SUCCESS", "SUCCESS"])
        self.assertEqual(comparison(old_grooves + old_ends, dynamic["features"]),
                         {"missing": [], "extra": [], "different": []})

    def test_double_open_axial_recesses_do_not_become_external_cylinders(self):
        outer = cq.Solid.makeCylinder(29, 80)
        tooth = cq.Solid.makeBox(12, 10, 80, cq.Vector(23, -5, 0)).intersect(outer)
        shaft = cq.Solid.makeCylinder(26, 80).fuse(*(tooth.rotate(cq.Vector(), cq.Vector(0, 0, 1), angle)
                                                     for angle in range(0, 360, 45))).clean()
        faces = shaft.Faces()
        owners = edge_owners(faces)
        topology = SharedEdges(faces, owners)
        rows, primitives = describe_faces(faces, shaft, owners)
        profile = shaft_profile(faces, primitives, owners, topology=topology)
        geometry = GeometryContext(rows, primitives, topology, profile, {}, [], [])
        plan = [row for row in load_shadow_plan() if row["code"] in {"SHAFT_EXTERNAL_CYLINDER", "SHAFT_FACE"}]
        worker = JavaScriptWorker(os.environ["CAD_FEATURE_TEST_NODE"], wall_seconds=8, cpu_milliseconds=700)
        result = run_plan(geometry, plan, worker, trial=True)
        self.assertFalse(result["reviewRequired"])
        outer_rows = [row for row in result["features"] if row["type"] == "shaft_external_surface"]
        ends = [row for row in result["features"] if row["type"] == "shaft_end_face"]
        self.assertEqual([round(row["parameters"]["diameterMm"], 6) for row in outer_rows], [58])
        self.assertEqual(len(ends), 2)
        self.assertTrue(all(row["parameters"]["outline"] == "非圆闭合轮廓" for row in ends))
