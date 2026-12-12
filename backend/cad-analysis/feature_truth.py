"""Score only explicitly reviewed and fully annotated feature families."""

from collections import Counter, defaultdict
import math

from feature_fusion import DIMENSIONS, feature_code


def instance_key(row):
    return row['code'], frozenset(row['faceIds'])


def partial_overlap(expected, returned):
    """Maximize the total IoU of unmatched instances within each feature type."""
    if not expected or not returned:
        return 0
    from scipy.optimize import linear_sum_assignment

    truth_by_code = defaultdict(list)
    guesses_by_code = defaultdict(list)
    for code, faces in expected.elements():
        truth_by_code[code].append(faces)
    for code, faces in returned.elements():
        guesses_by_code[code].append(faces)
    scores = []
    for code, labels in truth_by_code.items():
        predictions = guesses_by_code.get(code)
        if not predictions:
            continue
        weights = [[len(label & guess) / len(label | guess) for guess in predictions] for label in labels]
        rows, columns = linear_sum_assignment(weights, maximize=True)
        scores.extend(weights[i][j] for i, j in zip(rows, columns))
    return math.fsum(scores)


def score_instances(labels, guesses):
    expected = Counter(map(instance_key, labels))
    returned = Counter(map(instance_key, guesses))
    confirmed = Counter(instance_key(row) for row in guesses if row.get('autoConfirmed'))
    exact = sum((expected & returned).values())
    overlap = exact + partial_overlap(expected - returned, returned - expected)
    unique = {instance_key(row): row for row in guesses if returned[instance_key(row)] == 1}
    errors = defaultdict(list)
    for label in labels:
        guess = unique.get(instance_key(label))
        if not guess:
            continue
        for name, truth in label.get('parametersMm', {}).items():
            got = guess.get('parametersMm', {}).get(name)
            if type(got) in {int, float} and math.isfinite(got):
                errors[name].append(abs(truth - got))
    return {
        'labels': len(labels), 'predictions': len(guesses), 'exactInstances': exact,
        'precision': exact / len(guesses) if guesses else None,
        'recall': exact / len(labels) if labels else None,
        'f1': 2 * exact / (len(labels) + len(guesses)) if labels or guesses else None,
        'meanMatchedFaceIoU': overlap / len(labels) if labels else None,
        'parameterMeanAbsoluteErrorMm': {name: math.fsum(values) / len(values) for name, values in errors.items()},
        'untrueAutoConfirmedCount': sum((confirmed - expected).values()),
    }


def score_reviewed_truth(truth, result):
    if not truth:
        return None
    digest = result['pmi']['stepSha256']
    if (not isinstance(truth, dict) or not digest or truth.get('stepSha256') != digest
            or not isinstance(truth.get('reviewedBy'), str) or not truth['reviewedBy'].strip()):
        raise ValueError('INVALID_TRUTH_IDENTITY')
    codes = truth.get('fullyAnnotatedCodes')
    labels = truth.get('instances')
    if (not isinstance(codes, list) or not codes or not isinstance(labels, list)
            or any(not isinstance(code, str) or not code.strip() for code in codes)):
        raise ValueError('INVALID_TRUTH_LABELS')
    labeled_codes = set(codes)
    faces = {row['id'] for row in result['geometry']}
    seen = set()
    for label in labels:
        if not isinstance(label, dict) or not isinstance(label.get('code'), str) or label['code'] not in labeled_codes:
            raise ValueError('INVALID_TRUTH_LABELS')
        ids = label.get('faceIds')
        parameters = label.get('parametersMm', {})
        if (not isinstance(ids, list) or not ids or any(not isinstance(face, str) or face not in faces for face in ids)
                or len(ids) != len(set(ids)) or instance_key(label) in seen or not isinstance(parameters, dict)
                or any(type(value) not in {int, float} or not math.isfinite(value) for value in parameters.values())):
            raise ValueError('INVALID_TRUTH_LABELS')
        seen.add(instance_key(label))
    existing = [{'code': feature_code(row), 'faceIds': row['faceIds'], 'parametersMm': row.get('parameters', {}),
                 'autoConfirmed': row.get('status') == 'confirmed'}
                for row in result['features'] if feature_code(row) in labeled_codes and row.get('faceIds')]
    scores = {'scopeCodes': sorted(labeled_codes), 'existing': score_instances(labels, existing), 'external': None}
    fusion = result.get('featureFusion', {})
    report = fusion.get('quiddity', {})
    document = report.get('raw', {}).get('recognition', {}).get('document', {})
    if (report.get('status') != 'SUCCESS' or fusion.get('stepSha256') != digest
            or report.get('stepSha256') != digest or document.get('source_sha256') != digest):
        return scores
    records = {row['id']: row for row in document.get('records', [])}
    external = []
    for diff in report.get('differences', []):
        if diff.get('classifiedCode') not in labeled_codes or not diff.get('entityMappedGeometryIds'):
            continue
        params = records[diff['externalId']].get('parameters', {})
        external.append({'code': diff['classifiedCode'], 'faceIds': diff['entityMappedGeometryIds'],
                         'parametersMm': {target: params.get(source) for source, target in DIMENSIONS.items()}})
    scores['external'] = score_instances(labels, external)
    return scores
