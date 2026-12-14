import json
import os
import subprocess
from pathlib import Path
from shutil import copyfile

from analyze import analyze
from feature_fusion import check_geometry_mappings, compare_features, map_step_faces, native_candidates, native_round_search
from feature_truth import score_reviewed_truth


def test_geometry_registry_tracks_two_shared_meridians_of_split_cylinder():
    import cadquery as cq
    from geometry_registry import build_registry

    body = (cq.Workplane("XY").moveTo(1, 0).threePointArc((0, 1), (-1, 0))
            .threePointArc((0, -1), (1, 0)).close().extrude(3, clean=False))
    records = build_registry(body.faces().vals())["faces"]
    first, second = [r["halfBand"] for r in records if "halfBand" in r]
    assert first["seams"] == second["seams"] and len(set(first["seams"])) == 2
    assert sorted(r["center"][2] for r in first["rings"]) == [0, 3]
    assert first["rings"][0]["mid"][1] == -second["rings"][0]["mid"][1]


def test_shadow_timeout_preserves_budget_and_elapsed_time(monkeypatch):
    from feature_fusion import shadow_report

    def timeout(command, **kwargs):
        raise subprocess.TimeoutExpired(command, kwargs['timeout'])

    monkeypatch.setattr(subprocess, 'run', timeout)
    inputs = (str(Path(__file__).resolve()), 'input.step', 'digest', {}, {}, [], {})
    for options, expected in [({}, 90), ({'measurement': True}, 90)]:
        report = shadow_report(*inputs, **options)
        assert report['status'] == 'TIMEOUT'
        assert report['timeoutSeconds'] == expected
        assert report['elapsedMs'] >= 0


def test_entity_mapping_never_uses_face_order_or_ambiguous_entities():
    report = map_step_faces({0: [21], 1: [11], 2: [31], 3: [41, 42], 4: [41], 5: [99]},
                            {11: ['F1'], 21: ['F2'], 31: ['F3', 'F4'], 41: ['F5'], 42: ['F6']})
    assert report[0] == {'status': 'EXACT', 'geometryIds': ['F2'], 'candidateGeometryIds': ['F2']}
    assert report[1]['geometryIds'] == ['F1']
    assert report[2]['status'] == 'AMBIGUOUS'
    assert report[2]['geometryIds'] == []
    assert report[3]['status'] == report[4]['status'] == 'CONFLICT'
    assert report[5]['status'] == 'UNRESOLVED'


def test_split_merge_and_many_to_many_evidence_never_confirms_geometry():
    external = {0: [10], 1: [20], 2: [20], 3: [30], 4: [31], 5: [40, 99]}
    canonical = {10: ['F1', 'F2'], 20: ['F3'], 30: ['F4'], 31: ['F4', 'F5'], 40: ['F6']}
    report = map_step_faces(external, canonical)
    assert report[0]['relation'] == 'ONE_TO_MANY'
    assert report[1]['relation'] == report[2]['relation'] == 'MANY_TO_ONE'
    assert report[3]['relation'] == report[4]['relation'] == 'MANY_TO_MANY'
    assert report[3]['relatedExternalIndices'] == [3, 4]
    assert report[3]['relatedGeometryIds'] == ['F4', 'F5']
    assert report[3]['candidateGeometryIds'] == ['F4']
    assert report[5]['unresolvedStepEntities'] == [99]
    assert all(row['geometryIds'] == [] for row in report.values())


def test_exact_entity_mapping_requires_matching_analytic_surface_support():
    cases = [
        ('plane', {'normal': [0, 0, 1]}, {'axis': [0, 0, 1]}, {'axis': [0, 0, -1]}),
        ('sphere', {'radiusMm': 4, 'centerMm': [0, 0, 0]},
         {'parameters': {'radius': 4}, 'support': [0, 0, 0]}, {'support': [0, 0, 0.1]}),
        ('cone', {'semiAngleDeg': 30, 'axisDir': [0, 0, 1], 'apexMm': [0, 0, 0]},
         {'parameters': {'semi_angle': 30}, 'support': [0, 0, 0], 'axis': [0, 0, -1]},
         {'support': [0, 0, 0.1]}),
        ('torus', {'radiusMm': 8, 'minorRadiusMm': 1, 'axisDir': [0, 0, 1], 'axisPoint': [0, 0, 0]},
         {'parameters': {'major_radius': 8, 'minor_radius': 1}, 'support': [0, 0, 0], 'axis': [0, 0, -1]},
         {'parameters': {'major_radius': 8, 'minor_radius': 2}}),
    ]
    for kind, local, remote, mismatch in cases:
        registry = {'faces': [{'kind': kind, 'geometryId': 'F1', 'areaMm2': 32, 'centroidMm': [0, 0, 0],
                               'neighbourGeometryIds': [], **local}]}
        fact = {'index': 0, 'surface': kind, 'area': 32, 'centroid': [0, 0, 0], **remote}
        assert check_geometry_mappings(map_step_faces({0: [11]}, {11: ['F1']}), [fact], registry)[0]['status'] == 'EXACT'
        rejected = check_geometry_mappings(map_step_faces({0: [11]}, {11: ['F1']}), [{**fact, **mismatch}], registry)
        assert rejected[0]['status'] == 'CONFLICT'
        assert rejected[0]['geometryIds'] == []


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
