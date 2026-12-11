"""Score only explicitly reviewed and fully annotated feature families."""

from collections import Counter, defaultdict
import math

from feature_fusion import DIMENSIONS, feature_code


def score_instances(labels, guesses):
    key = lambda row: (row['code'], frozenset(row['faceIds']))
    expected = Counter(map(key, labels))
    returned = Counter(map(key, guesses))
    exact = sum((expected & returned).values())
    errors = defaultdict(list)
    ious = []
    remaining = set(range(len(guesses)))
    for label in labels:
        code, faces = key(label)
        overlap = []
        for index in remaining:
            guess_code, guess_faces = key(guesses[index])
            if code == guess_code and faces & guess_faces:
                overlap.append((len(faces & guess_faces) / len(faces | guess_faces), index))
        overlap.sort(reverse=True)
        if not overlap or (len(overlap) > 1 and overlap[0][0] == overlap[1][0]):
            ious.append(0)
            continue
        score, index = overlap[0]
        ious.append(score)
        remaining.remove(index)
        if score == 1:
            for name, truth in label.get('parametersMm', {}).items():
                got = guesses[index].get('parametersMm', {}).get(name)
                if type(got) in {int, float} and math.isfinite(got):
                    errors[name].append(abs(truth - got))
    return {
        'labels': len(labels), 'predictions': len(guesses), 'exactInstances': exact,
        'precision': exact / len(guesses) if guesses else None,
        'recall': exact / len(labels) if labels else None,
        'f1': 2 * exact / (len(labels) + len(guesses)) if labels or guesses else None,
        'meanMatchedFaceIoU': sum(ious) / len(ious) if ious else None,
        'parameterMeanAbsoluteErrorMm': {name: sum(values) / len(values) for name, values in errors.items()},
        'untrueAutoConfirmedCount': sum(row.get('autoConfirmed', False) and key(row) not in expected for row in guesses),
    }


def score_reviewed_truth(truth, result):
    if not truth:
        return None
    if truth.get('stepSha256') != result['pmi']['stepSha256'] or not truth.get('reviewedBy', '').strip():
        raise ValueError('INVALID_TRUTH_IDENTITY')
    labeled_codes = set(truth.get('fullyAnnotatedCodes', []))
    faces = {row['id'] for row in result['geometry']}
    labels = truth.get('instances', [])
    if not labeled_codes or any(
            label.get('code') not in labeled_codes or not label.get('faceIds')
            or not set(label['faceIds']) <= faces or any(
                type(value) not in {int, float} or not math.isfinite(value)
                for value in label.get('parametersMm', {}).values())
            for label in labels):
        raise ValueError('INVALID_TRUTH_LABELS')
    existing = [{'code': feature_code(row), 'faceIds': row['faceIds'], 'parametersMm': row.get('parameters', {}),
                 'autoConfirmed': row.get('status') == 'confirmed'}
                for row in result['features'] if feature_code(row) in labeled_codes and row.get('faceIds')]
    report = result.get('featureFusion', {}).get('quiddity', {})
    document = report.get('raw', {}).get('recognition', {}).get('document', {})
    records = {row['id']: row for row in document.get('records', [])}
    external = []
    for diff in report.get('differences', []):
        if diff.get('classifiedCode') not in labeled_codes or not diff.get('entityMappedGeometryIds'):
            continue
        params = records[diff['externalId']].get('parameters', {})
        external.append({'code': diff['classifiedCode'], 'faceIds': diff['entityMappedGeometryIds'],
                         'parametersMm': {target: params.get(source) for source, target in DIMENSIONS.items()}})
    return {
        'scopeCodes': sorted(labeled_codes),
        'existing': score_instances(labels, existing),
        'external': score_instances(labels, external) if report.get('status') == 'SUCCESS' else None,
    }
