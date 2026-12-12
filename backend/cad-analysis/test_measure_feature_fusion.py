from hashlib import sha256
import json
from pathlib import Path
import sys

import cadquery as cq

from measure_feature_fusion import measure


def test_batch_replays_published_plan_and_reports_unavailable_runtime(tmp_path, monkeypatch):
    monkeypatch.delenv('CAD_FEATURE_DOCKER', raising=False)
    monkeypatch.delenv('CAD_FEATURE_IMAGE', raising=False)
    step = tmp_path / 'cylinder.step'
    cq.Solid.makeCylinder(5, 30).exportStep(str(step))
    plan = tmp_path / 'frozen-plan.json'
    plan.write_text(json.dumps([{'code': 'CYLINDER', 'status': 'PUBLISHED'}]), encoding='utf-8')

    output = tmp_path / 'results'
    measure([{'id': 'cylinder', 'step': str(step), 'provenance': 'synthetic'}],
            output, Path(sys.executable), None, published_plan=plan)

    result, = json.loads((output / 'summary.json').read_bytes())
    published = result['publishedRecognition']
    assert published['definitionSnapshotHash'] == sha256(plan.read_bytes()).hexdigest()
    assert published['executions'] == {'ENGINE_UNAVAILABLE': 1}
    assert published['engineReady'] is False
    assert published['reviewRequired'] is True
    assert result['canonicalFaces'] == 3
