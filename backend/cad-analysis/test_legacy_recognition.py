import json
import os
from pathlib import Path
import subprocess
import sys
import textwrap

from legacy_recognition import LegacyRecognition


def test_freeform_numbering_is_stable_across_hash_seeds():
    script = textwrap.dedent("""
        from functools import partial
        import json
        from types import SimpleNamespace

        from legacy_recognition import LegacyRecognition
        from shaft_outer_profiles import freeform_regions, outer_profiles
        from step_pmi import link_features

        # Two disconnected components and one edge within the first component.
        neighbors = {"F1": {"F2"}, "F2": {"F1"}, "F3": set()}
        geometry = SimpleNamespace(
            faces={
                face_id: SimpleNamespace(geomType=lambda: "BSPLINE", Vertices=list, Area=lambda: 1.0)
                for face_id in neighbors
            },
            adjacent=lambda ids: neighbors[ids[0]],
        )
        code = "SHAFT_FREEFORM_REGION"
        recognition = LegacyRecognition({code: {"code": code, "name": code}}, primitive_count=3)
        regions = list(freeform_regions(geometry))
        recognition.recognize(code, partial(outer_profiles, regions, "freeform_region"))
        pmi = {"annotations": [{"references": [{"mappingStatus": "exact", "faceIds": ["F3"]}]}]}
        link_features(pmi, recognition.matches)
        print(json.dumps({"rows": recognition.matches, "pmi": pmi}, sort_keys=True))
    """)
    outputs = [
        subprocess.check_output(
            [sys.executable, "-B", "-c", script],
            cwd=Path(__file__).resolve().parent,
            env={**os.environ, "PYTHONHASHSEED": seed},
            text=True,
        )
        for seed in ("1", "2", "7", "17")
    ]
    assert outputs == [outputs[0]] * len(outputs)
    result = json.loads(outputs[0])
    assert [(row["id"], row["faceIds"], row["parameters"]["areaMm2"]) for row in result["rows"]] == [
        ("F004", ["F1", "F2"], 2.0),
        ("F005", ["F3"], 1.0),
    ]
    assert result["pmi"]["annotations"][0]["featureLinks"] == [
        {"featureId": "F005", "faceIds": ["F3"], "status": "candidate"},
    ]


def test_other_recognizers_keep_their_order_and_numbering():
    code = "OTHER"
    recognition = LegacyRecognition({code: {"code": code, "name": code}}, primitive_count=3)
    recognition.recognize(code, lambda definition, *, skipped: [
        {"definition": definition.copy(), "faceIds": ["F3"]},
        {"definition": definition.copy(), "faceIds": ["F1"]},
    ])
    assert [(row["id"], row["faceIds"]) for row in recognition.matches] == [
        ("F004", ["F3"]),
        ("F005", ["F1"]),
    ]
