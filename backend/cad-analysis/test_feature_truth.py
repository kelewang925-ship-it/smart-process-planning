import pytest

from feature_truth import score_instances, score_reviewed_truth


def instance(*faces, **values):
    return {'code': 'SHAFT_FACE', 'faceIds': list(faces), **values}


def test_partial_overlap_cannot_consume_a_later_exact_match():
    labels = [instance('A', 'B'), instance('A', parametersMm={'widthMm': 2})]
    guesses = [instance('A', parametersMm={'widthMm': 3})]
    scores = score_instances(labels, guesses)
    assert scores == score_instances(labels[::-1], guesses)
    assert scores['meanMatchedFaceIoU'] == 0.5
    assert scores['parameterMeanAbsoluteErrorMm'] == {'widthMm': 1}


def test_partial_face_assignment_maximizes_total_overlap_independently_of_input_order():
    labels = [instance('A', 'B'), instance('A', 'C')]
    guesses = [instance('A'), instance('B')]
    for ordered in (guesses, guesses[::-1]):
        metrics = score_instances(labels, ordered)
        assert metrics['meanMatchedFaceIoU'] == 0.5
        assert metrics['exactInstances'] == 0


def test_repeated_confirmations_exceeding_the_true_count_are_counted_as_errors():
    labels = [instance('A', parametersMm={'widthMm': 2})]
    guesses = [instance('A', autoConfirmed=True, parametersMm={'widthMm': n}) for n in (2, 5)]
    scores = score_instances(labels, guesses)
    assert scores['untrueAutoConfirmedCount'] == 1
    assert scores['meanMatchedFaceIoU'] == 1
    assert scores['parameterMeanAbsoluteErrorMm'] == {}


result = {'pmi': {'stepSha256': 'fixture'}, 'geometry': [{'id': 'A'}, {'id': 'B'}], 'features': [instance('A')]}
review = {'stepSha256': 'fixture', 'reviewedBy': 'reviewer', 'fullyAnnotatedCodes': ['SHAFT_FACE']}


@pytest.mark.parametrize('bad', [
    {}, {'instances': [instance('A', 'A')]}, {'instances': [instance('A', 'B'), instance('B', 'A')]},
    {'instances': [], 'fullyAnnotatedCodes': 'SHAFT_FACE'}, {'instances': [], 'fullyAnnotatedCodes': ['']},
    {'instances': [instance('C')]}, {'instances': [instance('A', parametersMm={'widthMm': float('nan')})]},
])
def test_rejects_malformed_or_missing_labels(bad):
    with pytest.raises(ValueError, match='INVALID_TRUTH_LABELS'):
        score_reviewed_truth({**review, **bad}, result)


def test_explicit_empty_family_is_valid_negative_evidence():
    scores = score_reviewed_truth({**review, 'instances': []}, result)
    assert scores['existing']['precision'] == 0
    assert scores['existing']['recall'] is None


def test_cross_model_shadow_evidence_cannot_score_against_matching_face_numbers():
    shadow = {'status': 'SUCCESS', 'stepSha256': 'other',
              'raw': {'recognition': {'document': {'source_sha256': 'other', 'records': [{'id': 'R1'}]}}},
              'differences': [{'classifiedCode': 'SHAFT_FACE', 'externalId': 'R1', 'entityMappedGeometryIds': ['A']}]}
    sample = {**result, 'featureFusion': {'stepSha256': 'fixture', 'quiddity': shadow}}
    scores = score_reviewed_truth({**review, 'instances': [instance('A')]}, sample)
    assert scores['existing']['exactInstances'] == 1
    assert scores['external'] is None
    shadow['stepSha256'] = 'fixture'
    assert score_reviewed_truth({**review, 'instances': [instance('A')]}, sample)['external'] is None
    shadow['raw']['recognition']['document']['source_sha256'] = 'fixture'
    assert score_reviewed_truth({**review, 'instances': [instance('A')]}, sample)['external']['exactInstances'] == 1
