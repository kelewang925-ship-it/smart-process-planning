import unittest
from pathlib import Path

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
        self.assertTrue(all(row["decision"] == "threshold" and len(row["faceRoles"]) == 3 for row in skipped))


if __name__ == "__main__":
    unittest.main()
