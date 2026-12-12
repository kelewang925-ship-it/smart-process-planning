"""Prepare job-local shadow evidence without changing manufacturing matches."""

from collections import Counter, defaultdict
import json
import math
import os
from pathlib import Path
import subprocess
from time import perf_counter

from geometry_registry import geometry_id, index_by_id, within


# Multiple codes describe possible manufacturing interpretations of a shape.
# A unique mapping still requires sufficient evidence in classify().
FAMILIES = {
    'annular_grooves': ('SHAFT_RING_GROOVE', 'SHAFT_INTERNAL_ANNULAR_GROOVE',
                       'SHAFT_ROUND_BOTTOM_ANNULAR_GROOVE'),
    'turned_bodies': ('SHAFT_STEPPED_SHAFT', 'SHAFT_EXTERNAL_CYLINDER'),
    'turned_steps': ('SHAFT_EXTERNAL_CYLINDER',),
    'slots': ('SHAFT_KEYWAY_CANDIDATE', 'SHAFT_AXIAL_OPEN_SLOT', 'SHAFT_TRANSVERSE_SLOT'),
    'rectangular_blind_slots': ('SHAFT_KEYWAY_CANDIDATE', 'SHAFT_TRANSVERSE_SLOT'),
    'pockets': ('SHAFT_RECTANGULAR_POCKET', 'SHAFT_CIRCULAR_POCKET'),
    'prismatic_pockets': ('SHAFT_RECTANGULAR_POCKET',),
    'fillets': ('SHAFT_EDGE_FILLET',),
    'chamfers': ('SHAFT_EDGE_CHAMFER', 'SHAFT_CHAMFER'),
    'hole_patterns': ('SHAFT_HOLE_PATTERN',),
    'freeform_surfaces': ('SHAFT_FREEFORM_REGION',),
    'face_grooves': (),
}
HOLE_CODES = {('axial', 'through'): 'SHAFT_AXIAL_THROUGH_HOLE',
              ('axial', 'flat'): 'SHAFT_AXIAL_BLIND_HOLE',
              ('axial', 'drill_point'): 'SHAFT_AXIAL_CONICAL_BLIND_HOLE',
              ('radial', 'through'): 'SHAFT_RADIAL_HOLE',
              ('radial', 'flat'): 'SHAFT_RADIAL_BLIND_HOLE'}
DIMENSIONS = {'radius': 'radiusMm', 'diameter': 'diameterMm', 'depth': 'depthMm', 'width': 'widthMm'}
DIRECT_FAMILIES = {'fillets', 'freeform_surfaces', 'turned_steps'}
REFUSAL_TYPES = frozenset({
    'SectionRecessRefusal', 'SectionRecessSourceRefusal', 'ModelledThreadRefusal', 'InteriorVoidRefusal',
    'PadRefusal', 'PocketRefusal', 'PrismaticPocketRefusal', 'SectionPassageRefusal', 'OrientedSlotRefusal',
    'ReconciliationRefusal', 'PolygonalBossRefusal', 'UnmeasuredFaceRefusal', 'IntegrationBudgetRefusal',
})
AXIS_VECTORS = {'x': [1, 0, 0], 'y': [0, 1, 0], 'z': [0, 0, 1]}


def occt_step_faces(source, reader, faces):
    from step_graphic_pmi import transfer_topology_records

    transfer, model = reader.WS().TransferReader(), reader.StepModel()
    source_faces, _ = transfer_topology_records(source, model)
    entities = defaultdict(list)
    for index, face in enumerate(faces, 1):
        entity = transfer.EntityFromShapeResult(face.wrapped, 1)
        if entity in source_faces:
            entities[int(source_faces[entity].lstrip('#'))].append(geometry_id(index))
    return dict(entities)


def map_step_faces(external, canonical):
    """A STEP entity can prove identity only for a unique reciprocal binding."""
    claims = Counter(entity for group in external.values() for entity in set(group))
    reverse = Counter(face for group in canonical.values() for face in set(group))
    mappings = {}
    for index, entities in external.items():
        candidates = sorted({face for entity in entities for face in canonical.get(entity, ())})
        if any(claims[entity] > 1 for entity in entities) or any(reverse[face] > 1 for face in candidates):
            status = 'CONFLICT'
        elif len(candidates) > 1 or len(entities) > 1:
            status = 'AMBIGUOUS'
        else:
            status = 'EXACT' if candidates else 'UNRESOLVED'
        mappings[index] = {'status': status, 'candidateGeometryIds': candidates,
                           'geometryIds': candidates if status == 'EXACT' else []}
        unresolved = sorted(set(entities) - canonical.keys())
        if unresolved:
            mappings[index]['unresolvedStepEntities'] = unresolved
    describe_candidate_relations(mappings)
    return mappings


def describe_candidate_relations(mappings):
    """Describe connected candidate groups without transferring bindings across faces."""
    by_face = defaultdict(set)
    for index, row in mappings.items():
        if row['status'] != 'EXACT':
            for face in row['candidateGeometryIds']:
                by_face[face].add(index)
    visited = set()
    for index, row in sorted(mappings.items()):
        if index in visited or row['status'] == 'EXACT' or not row['candidateGeometryIds']:
            continue
        frontier = [index]
        indices, faces = {index}, set()
        visited.add(index)
        while frontier:
            for face in mappings[frontier.pop()]['candidateGeometryIds']:
                if face in faces:
                    continue
                faces.add(face)
                linked = by_face[face] - visited
                indices.update(linked)
                visited.update(linked)
                frontier.extend(linked)
        if len(indices) == len(faces) == 1:
            continue
        relation = {(False, True): 'ONE_TO_MANY', (True, False): 'MANY_TO_ONE',
                     (True, True): 'MANY_TO_MANY'}[len(indices) > 1, len(faces) > 1]
        for related in indices:
            mappings[related].update(relation=relation, relationRootExternalIndex=index)
        row.update(relatedExternalIndices=sorted(indices), relatedGeometryIds=sorted(faces))


def feature_code(row):
    return row.get('code') or row.get('definition', {}).get('code')


def native_candidates(hints, features):
    """Category-only design evidence prioritizes independently recognized candidates."""
    by_code = defaultdict(list)
    for feature in features:
        if feature.get('faceIds'):
            by_code[feature_code(feature)].append(feature)
    rows = []
    for hint in (hints or {}).get('hints', []):
        if not hint.get('id'):
            continue
        linked = (set(hint.get('evidence', {}).get('geometryIds', []))
                  if hint.get('status') == 'EVIDENCE_LINKED' else set())
        for code in hint.get('candidateCodes', []):
            for feature in by_code[code]:
                if linked and not linked.intersection(feature['faceIds']):
                    continue
                rows.append({'hintId': hint['id'], 'featureId': feature['id'], 'code': code,
                             'status': 'GEOMETRY_CORROBORATED' if linked else 'SEARCH_PRIORITY'})
    return rows


def native_round_search(hints, rounds, features):
    """Search for unowned analytic rounds when CATIA reports a fillet operation."""
    fillet_hints = [hint for hint in (hints or {}).get('hints', [])
                    if hint.get('nativeKind') == 'fillet' and hint.get('id')
                    and 'SHAFT_EDGE_FILLET' in hint.get('candidateCodes', [])]
    if not fillet_hints:
        return []
    claimed = {face for row in features if row.get('scope') not in {'derived', 'combination'}
               for face in row.get('faceIds', [])}
    candidates = []
    for row in rounds:
        radius = row.get('radiusMm')
        if (claimed.intersection(row['faceIds']) or row.get('ownerFeatureIds')
                or radius is None or radius <= 0 or len(row.get('supportFaceIds', [])) < 2):
            continue
        linked = [hint['id'] for hint in fillet_hints
                  if hint.get('status') == 'EVIDENCE_LINKED'
                  and set(hint.get('evidence', {}).get('geometryIds', [])).intersection(row['faceIds'])]
        unlocated = [hint['id'] for hint in fillet_hints if hint.get('status') != 'EVIDENCE_LINKED']
        if linked or unlocated:
            candidates.append({'candidateId': row['id'], 'code': 'SHAFT_EDGE_FILLET',
                               'geometryCandidateIds': row['faceIds'], 'radiusMm': row['radiusMm'],
                               'supportFaceIds': row['supportFaceIds'], 'confirmedHintIds': linked,
                               'searchHintIds': unlocated, 'reviewStatus': 'pending'})
    return candidates


def orientation(axis, main_axis):
    if isinstance(axis, str):
        axis = AXIS_VECTORS.get(axis)
    if not axis or not main_axis or len(axis) != 3 or len(main_axis) != 3:
        return None
    norms = math.hypot(*axis) * math.hypot(*main_axis)
    if not norms:
        return None
    cosine = abs(sum(a * b for a, b in zip(axis, main_axis))) / norms
    return 'axial' if cosine >= 1 - 1e-6 else 'radial' if cosine <= 1e-6 else None


def axis_cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def shaft_axis_distance(axis, point, profile, aligned):
    origin, main = profile.get('originMm'), profile.get('axis')
    axis = AXIS_VECTORS.get(axis) if isinstance(axis, str) else axis
    if not all(vector and len(vector) == 3 for vector in (axis, point, origin, main)):
        return None
    delta = [a - b for a, b in zip(point, origin)]
    if aligned == 'axial':
        return math.hypot(*axis_cross(delta, main)) / math.hypot(*main)
    cross = axis_cross(axis, main)
    length = math.hypot(*cross)
    return abs(sum(a * b for a, b in zip(delta, cross))) / length if length else None


def close_vector(a, b, tolerance):
    return a and b and len(a) == len(b) == 3 and math.dist(a, b) <= tolerance


def matching_face_facts(external, local):
    kind = local['kind']
    if external.get('surface') != kind or not within(external.get('area'), local.get('areaMm2'), rel=0.002, absolute=0.01):
        return False
    if not close_vector(external.get('centroid'), local.get('centroidMm'), 0.05):
        return False
    axis = external.get('axis')
    support = external.get('support')
    parameters = external.get('parameters', {})
    if kind == 'plane':
        normal = local.get('normal')
        direction = axis or external.get('normal')
        return orientation(direction, normal) == 'axial' and sum(a * b for a, b in zip(direction, normal)) > 0
    if kind == 'sphere':
        return (within(parameters.get('radius'), local.get('radiusMm'), rel=1e-5, absolute=0.001)
                and close_vector(support, local.get('centerMm'), 0.005))
    if kind == 'cone':
        angle = local.get('semiAngleDeg')
        return (angle is not None
                and within(parameters.get('semi_angle'), abs(angle), rel=1e-5, absolute=0.001)
                and orientation(axis, local.get('axisDir')) == 'axial'
                and close_vector(support, local.get('apexMm'), 0.005))
    if kind == 'torus':
        return (within(parameters.get('major_radius'), local.get('radiusMm'), rel=1e-5, absolute=0.001)
                and within(parameters.get('minor_radius'), local.get('minorRadiusMm'), rel=1e-5, absolute=0.001)
                and orientation(axis, local.get('axisDir')) == 'axial'
                and close_vector(support, local.get('axisPoint'), 0.005))
    if kind == 'cylinder':
        radius = parameters.get('radius')
        direction, point = local.get('axisDir'), local.get('axisPoint')
        if not (within(radius, local.get('radiusMm'), rel=1e-5, absolute=0.001)
                and orientation(axis, direction) == 'axial' and point and support):
            return False
        delta = [a - b for a, b in zip(support, point)]
        length = math.hypot(*direction)
        offset = sum(a * b for a, b in zip(direction, delta)) / (length * length)
        return math.hypot(*(a - offset * b for a, b in zip(delta, direction))) <= 0.005
    return True


def check_geometry_mappings(mappings, fingerprints, registry):
    faces = index_by_id(registry)
    by_index = {row['index']: row for row in fingerprints}
    exact = {index: row['geometryIds'][0] for index, row in mappings.items() if row['status'] == 'EXACT'}
    exact_ids = set(exact.values())
    invalid = set()
    for index, geometry in exact.items():
        fact, canonical = by_index.get(index), faces[geometry]
        if not fact or not matching_face_facts(fact, canonical):
            invalid.add(index)
            continue
        external_neighbors = {exact[item[0]] for item in fact.get('neighbours', []) if item[0] in exact}
        if external_neighbors != set(canonical['neighbourGeometryIds']).intersection(exact_ids):
            invalid.add(index)
    for index in invalid:
        mappings[index].update(status='CONFLICT', geometryIds=[])
    for index, row in mappings.items():
        if row['status'] == 'UNRESOLVED' and index in by_index:
            candidates = [face_id for face_id, face in faces.items() if matching_face_facts(by_index[index], face)]
            if candidates:
                row.update(status='SIGNATURE_CANDIDATE' if len(candidates) == 1 else 'AMBIGUOUS',
                           candidateGeometryIds=sorted(candidates))
    return mappings


def classify(record, profile):
    family, params = record['family'], record['parameters']
    if family == 'holes':
        along = orientation(params.get('axis'), profile.get('axis'))
        offset = shaft_axis_distance(params.get('axis'), params.get('location'), profile, along)
        candidates = tuple(HOLE_CODES.values()) + ('SHAFT_OFFSET_TRANSVERSE_HOLE', 'SHAFT_INCLINED_HOLE')
        if any(params.get(key) for key in ('csink', 'spotface', 'outer_steps', 'far_steps')):
            return candidates + ('SHAFT_COUNTERBORED_HOLE', 'SHAFT_STEPPED_AXIAL_BORE'), None
        if params.get('cbore'):
            return ('SHAFT_COUNTERBORED_HOLE',), 'SHAFT_COUNTERBORED_HOLE' if along == 'axial' and offset is not None and offset <= 0.05 else None
        code = HOLE_CODES.get((along, params.get('bottom')))
        if code and offset is not None and offset <= 0.05:
            return (code,), code
        if along == 'radial' and offset is not None and offset > 0.05:
            return ('SHAFT_OFFSET_TRANSVERSE_HOLE',), None
        return candidates, None
    candidates = FAMILIES.get(family, ())
    if family == 'turned_steps':
        axis = params.get('axis')
        if orientation(axis, profile.get('axis')) != 'axial':
            return candidates, None
        offset = shaft_axis_distance(axis, (params.get('profile') or {}).get('axis_origin'), profile, 'axial')
        if offset is None or offset > 0.05:
            return candidates, None
    if family in DIRECT_FAMILIES:
        return candidates, candidates[0]
    return candidates, None


def bore_role_agreement(record, local, mapping):
    if record['family'] != 'holes':
        return True
    indices = record['parameters'].get('bore_faces', [])
    local_bore = local.get('faceRoles', {}).get('bore', [])
    if not indices or not local_bore or any(mapping.get(i, {}).get('status') != 'EXACT' for i in indices):
        return None
    external_bore = {face for index in indices for face in mapping[index]['geometryIds']}
    return external_bore == set(local_bore)


def compare_features(features, records, mapping, profile=None, *, incomplete=False):
    local = [row for row in features if feature_code(row) and row.get('faceIds')]
    faces_by_id = {row['id']: set(row['faceIds']) for row in local}
    local_by_face = defaultdict(list)
    for row in local:
        for face in row['faceIds']:
            local_by_face[face].append(row['id'])
    prepared = []
    for record in records:
        choices, code = classify(record, profile or {})
        refs = record.get('faces', [])
        ids = sorted({face for index in refs for face in mapping.get(index, {}).get('geometryIds', [])})
        complete = bool(refs) and all(mapping.get(index, {}).get('status') == 'EXACT' for index in refs)
        overlap = {item for face in ids for item in local_by_face[face]}
        prepared.append((record, choices, code, ids, complete, overlap))
    exact_claims = Counter((code, tuple(ids)) for record, _, code, ids, complete, _ in prepared
                           if complete and code and record.get('evidence_status') == 'verified')
    compared, differences = set(), []
    comparable_codes, uncertain_codes = set(), set()
    for record, choices, code, ids, complete, overlap in prepared:
        same_code = [row for row in local if row['id'] in overlap and feature_code(row) in choices]
        exact = [row for row in same_code if faces_by_id[row['id']] == set(ids)]
        comparable = complete and code and record.get('evidence_status') == 'verified'
        if comparable:
            comparable_codes.add(code)
        conflicts = []
        refusal = record.get('record_type') in REFUSAL_TYPES
        if not comparable:
            uncertain_codes.update(choices)
        if refusal:
            category = 'ENGINE_REFUSAL'
        elif not choices:
            category = 'UNMAPPED'
        elif not comparable or exact_claims[code, tuple(ids)] > 1:
            category = 'NOT_COMPARABLE'
        elif len(exact) > 1:
            category = 'OWNERSHIP_CONFLICT'
        elif exact:
            params = exact[0].get('parameters', {})
            for source, target in DIMENSIONS.items():
                a, b = record['parameters'].get(source), params.get(target)
                if type(a) in (int, float) and type(b) in (int, float) and not math.isclose(a, b, abs_tol=0.02, rel_tol=0.001):
                    conflicts.append({'parameter': target, 'existing': b, 'external': a, 'unit': 'mm'})
            role_agreement = bore_role_agreement(record, exact[0], mapping)
            if role_agreement is False:
                category = 'OWNERSHIP_CONFLICT'
            elif conflicts:
                category = 'PARAMETER_CONFLICT'
            else:
                category = 'AGREEMENT' if role_agreement else 'NOT_COMPARABLE'
        elif same_code:
            # Recognition/6 does not promise that defining hole faces cover every local role.
            if record['family'] == 'holes':
                proven_bore_conflict = len(same_code) == 1 and bore_role_agreement(record, same_code[0], mapping) is False
                category = 'OWNERSHIP_CONFLICT' if proven_bore_conflict else 'NOT_COMPARABLE'
            else:
                category = 'OWNERSHIP_CONFLICT'
        elif any(faces_by_id[item] == set(ids) for item in overlap):
            category = 'TYPE_CONFLICT'
        else:
            category = 'EXTERNAL_ONLY'
        if category == 'TYPE_CONFLICT':
            relevant = sorted(item for item in overlap if faces_by_id[item] == set(ids))
        elif category in {'AGREEMENT', 'PARAMETER_CONFLICT', 'OWNERSHIP_CONFLICT'}:
            relevant = sorted(row['id'] for row in (exact or same_code))
        else:
            relevant = []
        compared.update(relevant)
        candidates = sorted({face for index in record.get('faces', [])
                             for face in mapping.get(index, {}).get('candidateGeometryIds', [])})
        differences.append({'category': category, 'externalId': record['id'], 'family': record['family'],
                            'candidateCodes': list(choices), 'existingIds': relevant,
                            'candidateGeometryIds': candidates, 'entityMappedGeometryIds': ids,
                            'classifiedCode': code if comparable and not refusal else None,
                            **({'reason': record['parameters'].get('reason')} if refusal else {}),
                            'scope': 'face_set' if complete else 'part', 'parameterConflicts': conflicts,
                            'reviewStatus': 'pending'})
    for row in local:
        if row['id'] not in compared:
            code = feature_code(row)
            differences.append({'category': 'EXISTING_ONLY' if not incomplete and code in comparable_codes - uncertain_codes else 'NOT_COMPARABLE',
                                'existingIds': [row['id']], 'candidateCodes': [code],
                                'candidateGeometryIds': row['faceIds'], 'scope': 'part', 'reviewStatus': 'pending'})
    return differences


def shadow_report(python, source, step_hash, canonical, registry, features, profile, *, measurement=False):
    adapter = Path(__file__).resolve().parents[2] / 'services' / 'quiddity-adapter' / 'recognize.py'
    started = perf_counter()
    try:
        if not Path(python).is_absolute():
            raise OSError('Adapter interpreter must be absolute')
        completed = subprocess.run([python, '-I', str(adapter), str(source), step_hash],
                                   capture_output=True, timeout=60 if measurement else 25, check=True)
        raw = json.loads(completed.stdout)
        if raw.get('status') != 'SUCCESS':
            differences = [{'category': 'ENGINE_REFUSAL', 'reason': raw.get('reason')}] if raw.get('status') == 'REFUSED' else []
            return {'status': raw['status'], 'raw': raw, 'differences': differences,
                    'elapsedMs': round((perf_counter() - started) * 1000)}
        document = raw['recognition']['document']
        evidence = raw['faceEvidence'] or {}
        roster = evidence.get('face_sources', [])
        if (document['source_sha256'] != step_hash or document['schema_version'] != 'quiddity-rust/recognition/6'):
            return {'status': 'INVALID_EVIDENCE'}
        count = document['face_count']
        if evidence.get('schema_version') != 'quiddity-rust/evidence/1' or len(roster) != count:
            roster = []
        instances = {row['instance'] for row in roster if row}
        refs = {index: [row['entity']] if row and row['entity'] > 0 else [] for index, row in enumerate(roster)}
        if not refs and 0 < count <= 4500:
            refs = dict.fromkeys(range(count), ())
        fingerprints = raw['recognition'].get('fingerprints', {}).get('faces', [])
        mapping = map_step_faces(refs, canonical if instances == {0} else {})
        mapping = check_geometry_mappings(mapping, fingerprints, registry)
        incomplete = document.get('complete') is False or bool(document.get('failures')) or not roster
        differences = compare_features(features, document['records'], mapping, profile, incomplete=incomplete)
        unexplained = [index for index, row in enumerate(document['face_accounting']) if row['group'] == 'unexplained']
        return {'status': 'PARTIAL' if incomplete else 'SUCCESS', 'stepSha256': step_hash, 'raw': raw, 'mappings': mapping,
                'differences': differences, 'externalUnexplainedIndices': unexplained,
                'elapsedMs': round((perf_counter() - started) * 1000)}
    except subprocess.TimeoutExpired as error:
        return {'status': 'TIMEOUT', 'timeoutSeconds': error.timeout,
                'elapsedMs': round((perf_counter() - started) * 1000)}
    except OSError:
        return {'status': 'UNAVAILABLE'}
    except (subprocess.CalledProcessError, ValueError, KeyError, TypeError, AttributeError):
        return {'status': 'ERROR'}


def configured_python():
    return os.environ.get('CAD_QUIDDITY_PYTHON') or None
