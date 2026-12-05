import contextlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from analyze import analyze, describe_faces, load_shape, shaft_profile
from workpiece import generate


class WorkpieceTest(unittest.TestCase):
    def test_turns_a_real_step_sample_and_exports_geometry_and_drawing(self):
        root = Path(__file__).resolve().parents[2]
        source = root / "piston_rod_samples" / "P02_radial_holes" / "model.step"
        solid = load_shape(source)
        # The published sample contains a nominal 40 mm outer cylinder on a 160 mm shaft.
        faces = solid.Faces()
        _, features = describe_faces(faces, solid)
        profile = shaft_profile(faces, features)
        self.assertIsNotNone(profile)
        cylinder = next(row for row in profile["segments"] if row["type"] == "外圆段")
        start, end = cylinder["from_mm"], cylinder["to_mm"]
        diameter = 2 * cylinder["radius_mm"]
        manifest = {"profile": profile, "blank": {"dimensionsMm": [48, 170]}, "operation": "10 · 粗车",
                    "method": "TURN", "features": [{"id": "F1", "code": "SHAFT_EXTERNAL_CYLINDER",
                    "parameters": {"startMm": start, "endMm": end, "diameterMm": diameter},
                    "target": {"diameterMm": diameter + 2}}]}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            outcome = generate(source, None, path, manifest)
            self.assertGreater(outcome["removedVolumeMm3"], 0)
            self.assertLess(outcome["afterVolumeMm3"], outcome["beforeVolumeMm3"])
            self.assertTrue(load_shape(path / "after.step").isValid())
            self.assertEqual((path / "after.glb").read_bytes()[:4], b"glTF")
            self.assertIn("Φ", (path / "drawing.svg").read_text(encoding="utf-8"))
            self.assertEqual(outcome["annotations"][0]["featureId"], "F1")
            self.assertTrue(any("F1" in row.get("featureIds", []) for row in outcome["models"]["after"]["faceMap"]))

    def test_three_published_sample_shape_chains_reach_the_final_geometry(self):
        root = Path(__file__).resolve().parents[2]
        definitions = json.loads((root / "frontend/src/api/data/feature-library.json").read_text(encoding="utf-8-sig"))
        method_codes = {
            "FACE": {"SHAFT_FACE"}, "TURN": {"SHAFT_EXTERNAL_CYLINDER", "SHAFT_SHOULDER_FACE"},
            "MILL": {"SHAFT_FLAT", "SHAFT_ROUND_KEYWAY"}, "DRILL": {"SHAFT_RADIAL_HOLE", "SHAFT_RADIAL_BLIND_HOLE",
                                                                      "SHAFT_AXIAL_BLIND_HOLE", "SHAFT_INTERSECTING_OIL_HOLES"},
            "GROOVE": {"SHAFT_RING_GROOVE"}, "CHAMFER": {"SHAFT_CHAMFER"}, "INSPECT": set(),
        }
        for sample in ("P01_wrench_flats", "P02_radial_holes", "P05_compound"):
            with self.subTest(sample=sample), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                source = path / "input.step"
                shutil.copyfile(root / "piston_rod_samples" / sample / "model.step", source)
                (path / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}), encoding="utf-8")
                with contextlib.redirect_stdout(io.StringIO()):
                    analyze(path, "STEP")
                analyzed = json.loads((path / "result.json").read_text(encoding="utf-8"))
                found = [{**row, "code": row["definition"]["code"], "target": row["parameters"]}
                         for row in analyzed["features"] if row.get("definition")]
                previous = None
                for method, codes in method_codes.items():
                    features = [feature for feature in found if feature["code"] in codes]
                    if not features and method != "INSPECT":
                        continue
                    output = path / method
                    output.mkdir()
                    outcome = generate(source, previous, output, {"profile": analyzed["shaftProfile"],
                        "blank": {"dimensionsMm": [50, 200]}, "operation": method, "method": method, "features": features})
                    previous = output / "after.step"
                self.assertAlmostEqual(outcome["afterVolumeMm3"], load_shape(source).Volume(), places=2)


if __name__ == "__main__":
    unittest.main()
