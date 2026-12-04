import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cadquery import Solid, Vector

from analyze import analyze, load_shape
from shaft_rounds import find_rounds
from topology import SharedEdges


class ShaftRoundTests(unittest.TestCase):
    def analyze(self, solid, *codes):
        with TemporaryDirectory() as work:
            directory = Path(work)
            solid.exportStep(str(directory / "input.step"))
            definitions = {code: {"code": code, "name": code} for code in codes}
            (directory / "feature-definitions.json").write_text(json.dumps({"definitions": definitions}))
            analyze(directory, "STEP")
            return json.loads((directory / "result.json").read_text(encoding="utf-8"))

    def test_recognizes_cylindrical_rounds_and_spherical_junctions(self):
        bar = Solid.makeBox(20, 18, 55)
        result = self.analyze(bar.fillet(2, bar.Edges()), "SHAFT_EDGE_FILLET", "SHAFT_EXTERNAL_CYLINDER")
        rounds = result["roundTransitions"]
        self.assertEqual(sum(row["kind"] == "cylinder" for row in rounds), 12)
        self.assertEqual(sum(row["kind"] == "sphere" for row in rounds), 8)
        self.assertTrue(all(row["radiusMm"] == 2 and len(row["ownerFeatureIds"]) == 1 for row in rounds))
        self.assertEqual(len({id for row in rounds for id in row["faceIds"]}), 20)
        self.assertEqual(len([row for row in result["features"] if row["type"] == "shaft_edge_fillet"]), 20)
        self.assertIsNone(result["shaftProfile"])

    def test_plain_cylinder_is_not_a_round(self):
        result = self.analyze(Solid.makeCylinder(10, 60), "SHAFT_EDGE_FILLET")
        self.assertEqual(result["roundTransitions"], [])

    def test_rounding_a_longitudinal_slot_does_not_classify_the_main_outer_cylinder(self):
        shaft = Solid.makeCylinder(15, 60).cut(Solid.makeBox(6, 8, 70, Vector(-3, 12, -5)))
        edges = [edge for edge in shaft.Edges() if edge.geomType() == "LINE"
                 and abs(edge.tangentAt(0.5).z) > 0.99
                 and abs(abs(edge.Center().x) - 3) < 1e-5 and edge.Center().y > 14]
        self.assertEqual(len(edges), 2)
        result = self.analyze(shaft.fillet(0.3, edges), "SHAFT_EDGE_FILLET")
        self.assertEqual([round(row["radiusMm"], 6) for row in result["roundTransitions"]], [0.3, 0.3])

    def test_rounded_carriers_are_distinguished_from_adjacent_rounds_in_production_samples(self):
        root = Path(__file__).resolve().parents[2] / "零件解析文件"
        examples = (
            ("A095-0007", ["S001-F000187", "S001-F000202"], "S001-F000081", 0.3),
            ("E008-4211-121", ["S001-F000238"], "S001-F000241", 5),
        )
        for part, carriers, round_face, radius in examples:
            with self.subTest(part=part):
                shape = load_shape(root / f"{part}.catia-recognition" / "viewable.derived.stp")
                topology = SharedEdges(shape.Faces())
                rounds = {id: row["radiusMm"] for row in find_rounds(topology, ()) if row["kind"] == "cylinder"
                          for id in row["faceIds"]}
                self.assertFalse(set(carriers).intersection(rounds))
                self.assertAlmostEqual(rounds[round_face], radius)

    def test_terminal_round_has_one_owner_and_an_axial_arc(self):
        shaft = Solid.makeCylinder(10, 60)
        upper = [edge for edge in shaft.Edges() if edge.geomType() == "CIRCLE" and edge.Center().z > 59]
        result = self.analyze(shaft.fillet(2, upper), "SHAFT_FACE", "SHAFT_EDGE_FILLET")
        circle, = result["roundTransitions"]
        arc, = result["shaftProfile"]["arcs"]
        self.assertEqual(circle["kind"], "torus")
        self.assertEqual(arc["faceIds"], circle["faceIds"])
        self.assertAlmostEqual(arc["radius_mm"], 2)
        self.assertAlmostEqual(arc["from_mm"], 58)
        self.assertAlmostEqual(arc["to_mm"], 60)
        self.assertEqual(len(circle["ownerFeatureIds"]), 1)
        owner = next(row for row in result["features"] if row["id"] == circle["ownerFeatureIds"][0])
        self.assertEqual(owner["type"], "shaft_end_face")
        self.assertEqual(owner["faceRoles"]["rounds"], circle["faceIds"])
