import json
import os
from pathlib import Path
from shutil import copyfile

from analyze import analyze
from feature_fusion import compare_features, map_step_faces, native_candidates, native_round_search
from feature_truth import score_reviewed_truth


def test_entity_mapping_never_uses_face_order_or_ambiguous_entities():
    report = map_step_faces({0: [21], 1: [11], 2: [31], 3: [41, 42], 4: [41], 5: [99]},
                            {11: ['F1'], 21: ['F2'], 31: ['F3', 'F4'], 41: ['F5'], 42: ['F6']})
    assert report[0] == {'status': 'EXACT', 'geometryIds': ['F2'], 'candidateGeometryIds': ['F2']}
    assert report[1]['geometryIds'] == ['F1']
    assert report[2]['status'] == 'AMBIGUOUS'
    assert report[2]['geometryIds'] == []
    assert report[3]['status'] == report[4]['status'] == 'CONFLICT'
    assert report[5]['status'] == 'UNRESOLVED'


def test_instance_comparison_checks_faces_and_dimensions():
    local = [{'id': 'M1', 'code': 'SHAFT_EDGE_FILLET', 'faceIds': ['F1'],
              'parameters': {'radiusMm': 5}}]
    record = {'id': 'fillets/0', 'family': 'fillets', 'faces': [0],
              'evidence_status': 'verified', 'parameters': {'radius': 6}}
    mapping = map_step_faces({0: [11], 1: [12]}, {11: ['F1'], 12: ['F2']})
    assert compare_features(local, [record], mapping)[0]['category'] == 'PARAMETER_CONFLICT'
    record['parameters']['radius'] = 5
    assert compare_features(local, [record], mapping)[0]['category'] == 'AGREEMENT'
    record['faces'] = [0, 1]
    assert compare_features(local, [record], mapping)[0]['category'] == 'OWNERSHIP_CONFLICT'
    assert compare_features(local, [record], {})[0]['category'] == 'NOT_COMPARABLE'


def test_hints_prioritize_geometry_candidates_without_assigning_faces():
    hints = {'hints': [{'id': 'hole1', 'candidateCodes': ['SHAFT_RADIAL_HOLE'], 'confirmedGeometryIds': []}]}
    features = [{'id': 'M1', 'code': 'SHAFT_RADIAL_HOLE', 'faceIds': ['F1']}]
    assert native_candidates(None, features) == []
    assert native_candidates(hints, features) == [
        {'hintId': 'hole1', 'featureId': 'M1', 'code': 'SHAFT_RADIAL_HOLE', 'status': 'SEARCH_PRIORITY'}]


def test_fillet_hint_nominates_only_unowned_geometric_rounds():
    hints = {'hints': [{'id': 'NH1', 'nativeKind': 'fillet', 'candidateCodes': ['SHAFT_EDGE_FILLET']}]}
    rounds = [{'id': 'R1', 'faceIds': ['F1'], 'radiusMm': 2, 'supportFaceIds': ['F2', 'F3']}]
    assert native_round_search(None, rounds, []) == []
    candidate, = native_round_search(hints, rounds, [])
    assert candidate['confirmedHintIds'] == []
    assert candidate['geometryCandidateIds'] == ['F1']
    assert candidate['reviewStatus'] == 'pending'
    assert native_round_search(hints, rounds, [{'faceIds': ['F1']}]) == []
    assert native_round_search(hints, [{**rounds[0], 'radiusMm': None}], []) == []


def test_matching_hole_face_set_can_still_have_a_bore_ownership_conflict():
    local = [{'id': 'M1', 'code': 'SHAFT_AXIAL_BLIND_HOLE', 'faceIds': ['F1', 'F2'],
              'faceRoles': {'bore': ['F2'], 'floor': ['F1']}}]
    records = [{'id': 'holes/0', 'family': 'holes', 'faces': [0, 1], 'evidence_status': 'verified',
                'parameters': {'axis': [0, 0, -1], 'location': [0, 0, 1], 'bottom': 'flat', 'bore_faces': [0]}}]
    mapping = map_step_faces({0: [11], 1: [12]}, {11: ['F1'], 12: ['F2']})
    profile = {'axis': [0, 0, 1], 'originMm': [0, 0, 0]}
    assert compare_features(local, records, mapping, profile)[0]['category'] == 'OWNERSHIP_CONFLICT'


def test_offset_bore_and_upstream_refusal_are_not_misclassified():
    mapping = map_step_faces({0: [11]}, {11: ['F1']})
    profile = {'axis': [0, 0, 1], 'originMm': [0, 0, 0]}
    bore = {'id': 'holes/0', 'family': 'holes', 'faces': [0], 'evidence_status': 'verified',
            'parameters': {'axis': [1, 0, 0], 'location': [7, 3, 0], 'bottom': 'through'}}
    refusal = {'id': 'pocket_refusals/0', 'family': 'pocket_refusals', 'faces': [0], 'evidence_status': 'unproved',
               'record_type': 'PocketRefusal', 'parameters': {'reason': 'example'}}
    rows = compare_features([], [bore, refusal], mapping, profile)
    assert rows[0]['category'] == 'NOT_COMPARABLE'
    assert rows[0]['candidateCodes'] == ['SHAFT_OFFSET_TRANSVERSE_HOLE']
    assert rows[1]['category'] == 'ENGINE_REFUSAL'
    assert rows[1]['reason'] == 'example'


def test_reviewed_truth_reports_only_the_annotated_scope():
    result = {'pmi': {'stepSha256': 'fixture'}, 'geometry': [{'id': 'F1'}, {'id': 'F2'}],
              'features': [{'code': 'SHAFT_FACE', 'faceIds': ['F1'], 'parameters': {'depthMm': 5}},
                           {'code': 'SHAFT_FACE', 'faceIds': ['F2'], 'status': 'confirmed'},
                           {'code': 'OUT_OF_SCOPE', 'faceIds': ['F2']}]}
    label = {'stepSha256': 'fixture', 'reviewedBy': 'fixture reviewer', 'fullyAnnotatedCodes': ['SHAFT_FACE'],
             'instances': [{'code': 'SHAFT_FACE', 'faceIds': ['F1'], 'parametersMm': {'depthMm': 4}}]}
    assert score_reviewed_truth(None, result) is None
    metrics = score_reviewed_truth(label, result)
    assert metrics['external'] is None
    assert metrics['existing']['precision'] == 0.5
    assert metrics['existing']['recall'] == 1
    assert metrics['existing']['meanMatchedFaceIoU'] == 1
    assert metrics['existing']['untrueAutoConfirmedCount'] == 1
    assert metrics['existing']['parameterMeanAbsoluteErrorMm'] == {'depthMm': 1}


def test_optional_process_leaves_existing_matches_on_success_or_unavailable(tmp_path, monkeypatch):
    repo = Path(__file__).resolve().parents[2]
    copyfile(repo / 'piston_rod_samples/P02_radial_holes/model.step', tmp_path / 'input.step')
    catalog = json.loads((repo / 'frontend/src/api/data/feature-library.json').read_bytes())
    (tmp_path / 'feature-definitions.json').write_text(json.dumps({'definitions': catalog}), encoding='utf-8')
    adapter_python = os.environ.get('CAD_QUIDDITY_TEST_PYTHON')

    def run(interpreter):
        if interpreter:
            monkeypatch.setenv('CAD_QUIDDITY_PYTHON', interpreter)
        else:
            monkeypatch.delenv('CAD_QUIDDITY_PYTHON', raising=False)
        analyze(tmp_path, 'STEP', measure_features_only=True)
        return json.loads((tmp_path / 'result.json').read_bytes())

    baseline = run(None)
    degraded = run(str(tmp_path / 'missing-python'))
    assert 'featureFusion' not in baseline
    assert degraded['featureFusion']['quiddity']['status'] == 'UNAVAILABLE'
    assert degraded['features'] == baseline['features']
    assert degraded['pmi'] == baseline['pmi']
    if adapter_python:
        result = run(adapter_python)
        assert result['features'] == baseline['features']
        report = result['featureFusion']['quiddity']
        assert report['status'] == 'SUCCESS'
        assert len(report['mappings']) == 10
        assert all(row['status'] == 'EXACT' for row in report['mappings'].values())
        assert any(row['category'] == 'AGREEMENT' for row in report['differences'])
