import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cadquery import Solid, Vector

from analyze import analyze
from shaft_threads import parse_thread_label, thread_candidates


def thread_annotation(number, label, face_id, *, mapping="exact"):
    return {"annotationId": f"PMI:{number}", "annotationType": "graphic", "semanticName": label,
            "mappingStatus": mapping, "references": [{"mappingStatus": mapping, "faceIds": [face_id]}]}


class ShaftThreadTests(unittest.TestCase):
    def test_reads_thread_designation_with_real_step_face_reference(self):
        with TemporaryDirectory() as path:
            directory = Path(path)
            source = directory / "input.step"
            Solid.makeCylinder(6, 30).exportStep(str(source))
            text = source.read_text(encoding="ascii")
            pds = re.search(r"(#\d+)\s*=\s*PRODUCT_DEFINITION_SHAPE\(", text)[1]
            shape, context = re.search(r"(#\d+)\s*=\s*ADVANCED_BREP_SHAPE_REPRESENTATION\([^;]+,(#\d+)\);", text).groups()
            cylinder = re.search(r"(#\d+)\s*=\s*CYLINDRICAL_SURFACE\(", text)[1]
            face = re.search(rf"(#\d+)\s*=\s*ADVANCED_FACE\([^;]+,{cylinder},", text)[1]
            self.assertLess(max(map(int, re.findall(r"#(\d+)\s*=", text))), 1001)
            pmi_records = f"""#1001=SHAPE_ASPECT('','GDT',{pds},.F.);
#1002=GEOMETRIC_ITEM_SPECIFIC_USAGE('','GDT',#1001,{shape},{face});
#1003=CARTESIAN_POINT('',(0.,0.,0.));
#1004=CARTESIAN_POINT('',(1.,0.,0.));
#1005=POLYLINE('',(#1003,#1004));
#1006=GEOMETRIC_CURVE_SET('general dimension',(#1005));
#1007=DRAUGHTING_PRE_DEFINED_CURVE_FONT('continuous');
#1008=DRAUGHTING_PRE_DEFINED_COLOUR('black');
#1009=CURVE_STYLE(' ',#1007,POSITIVE_LENGTH_MEASURE(0.25),#1008);
#1010=PRESENTATION_STYLE_ASSIGNMENT((#1009));
#1011=(ANNOTATION_OCCURRENCE()CHARACTERIZED_OBJECT('','')REPRESENTATION_ITEM('M12x1.5-6g')STYLED_ITEM((#1010),#1006));
#1012=DRAUGHTING_MODEL('',(#1011),{context});
#1013=DRAUGHTING_MODEL_ITEM_ASSOCIATION('','',#1001,#1012,#1011);
"""
            source.write_text(text.replace("ENDSEC;\nEND-ISO-10303-21;",
                                           pmi_records + "ENDSEC;\nEND-ISO-10303-21;"), encoding="ascii")
            code = "SHAFT_METRIC_EXTERNAL_THREAD"
            (directory / "feature-definitions.json").write_text(
                json.dumps({"definitions": {code: {"code": code, "name": "M"}}}), encoding="utf-8")
            analyze(directory, "STEP")
            result = json.loads((directory / "result.json").read_text(encoding="utf-8"))

        annotation, = result["pmi"]["annotations"]
        feature, = [row for row in result["features"] if row["type"] == "metric_external_thread"]
        self.assertEqual(annotation["mappingStatus"], "exact")
        self.assertEqual(feature["faceIds"], annotation["references"][0]["faceIds"])
        self.assertEqual(feature["parameters"]["pitchMm"], 1.5)
        self.assertEqual(feature["parameters"]["pmiAnnotationIds"], ["PMI:#1011"])

    def test_distinguishes_pipe_and_trapezoidal_callouts_without_assuming_dimensions(self):
        cases = {"G 1/2": "g", "Rp 1/2": "rp", "Rc 1/2": "rc", "外螺纹 R 1/2": "r",
                 "1/2-14 NPT": "npt", "NPTF 1/2": "nptf", "Tr24×10(P5)-LH": "trapezoidal"}
        for label, key in cases.items():
            with self.subTest(label=label):
                series, _, _, parameters = parse_thread_label(label)
                self.assertEqual(series, key)
                if key != "trapezoidal":
                    self.assertNotIn("nominalDiameterMm", parameters)
        parameters = parse_thread_label("Tr24×10(P5)-LH 有效长度 30 mm")[3]
        self.assertEqual((parameters["leadMm"], parameters["pitchMm"], parameters["starts"]), (10, 5, 2))
        self.assertEqual(parameters["lengthMm"], 30)
        self.assertIsNone(parse_thread_label("R 1/2"))
        self.assertIsNone(parse_thread_label("R 3"))
        self.assertIsNone(parse_thread_label("Tr24×11(P5)"))
        self.assertNotIn("pitchMm", parse_thread_label("M12")[3])

    def test_deduplicates_repeated_designations_and_rejects_conflicting_sizes(self):
        faces = Solid.makeCylinder(6, 30).Faces()
        wall = next(f"S001-F{i:06}" for i, face in enumerate(faces, 1) if face.geomType() == "CYLINDER")
        annotations = [thread_annotation(1, "M12x1.5-6g", wall), thread_annotation(2, "M12×1.5-6g", wall)]
        candidate, = thread_candidates(faces, annotations)
        self.assertEqual(candidate[2]["pmiAnnotationIds"], ["PMI:1", "PMI:2"])
        self.assertEqual(thread_candidates(faces, annotations + [thread_annotation(3, "M12x1-6g", wall)]), [])
        self.assertEqual(thread_candidates(faces, [thread_annotation(4, "M2x0.4-6g", wall)]), [])

    def test_uses_more_specific_presentation_label_when_consistent_with_semantic_name(self):
        faces = Solid.makeCylinder(6, 30).Faces()
        wall = next(f"S001-F{i:06}" for i, face in enumerate(faces, 1) if face.geomType() == "CYLINDER")
        annotated = {**thread_annotation(1, "M12", wall), "presentation": {"name": "M12x1.5-6g"}}
        candidate, = thread_candidates(faces, [annotated])
        self.assertEqual(candidate[2]["designation"], "M12x1.5-6g")
        self.assertEqual(candidate[2]["pitchMm"], 1.5)
        self.assertEqual(thread_candidates(faces, [{**annotated, "semanticName": "M10"}]), [])

    def test_explicit_thread_pmi_generates_separate_internal_and_external_types(self):
        solid = Solid.makeCylinder(12.7, 70).cut(Solid.makeCylinder(5, 72, Vector(0, 0, -1)))
        walls = {round(face.Area()): f"S001-F{index:06}"
                 for index, face in enumerate(solid.Faces(), 1) if face.geomType() == "CYLINDER"}
        inside = walls[min(walls)]
        outside = walls[max(walls)]
        annotations = [thread_annotation(1, "M12×1.25-6H", inside),
                       thread_annotation(2, "1-20 UNEF-2A-LH", outside),
                       thread_annotation(3, "M30×2", outside, mapping="ambiguous"),
                       thread_annotation(4, "Ø30", outside)]
        definitions = {f"SHAFT_{kind.upper()}": {"code": f"SHAFT_{kind.upper()}", "name": kind}
                       for kind in ("metric_internal_thread", "unef_external_thread")}
        with TemporaryDirectory() as path:
            directory = Path(path)
            solid.exportStep(str(directory / "input.step"))
            (directory / "feature-definitions.json").write_text(
                json.dumps({"definitions": definitions}), encoding="utf-8")
            with patch("step_pmi.read_step", return_value=(solid, {"annotations": annotations})):
                analyze(directory, "STEP")
            result = json.loads((directory / "result.json").read_text(encoding="utf-8"))
        rows = {row["type"]: row for row in result["features"] if row["type"].endswith("_thread")}
        self.assertEqual(set(rows), {"metric_internal_thread", "unef_external_thread"})
        internal = rows["metric_internal_thread"]
        self.assertEqual(internal["faceRoles"]["thread"], [inside])
        self.assertEqual(internal["parameters"]["pitchMm"], 1.25)
        self.assertEqual(internal["parameters"]["grade"], "6H")
        external = rows["unef_external_thread"]
        self.assertEqual(external["faceRoles"]["thread"], [outside])
        self.assertEqual(external["parameters"]["handedness"], "left")
        self.assertAlmostEqual(external["parameters"]["pitchMm"], 1.27)
        self.assertNotIn("lengthMm", external["parameters"])
        self.assertIn(external["id"], [link["featureId"] for link in annotations[1]["featureLinks"]])

