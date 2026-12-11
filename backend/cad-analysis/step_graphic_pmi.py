"""Read legacy CATIA graphic callouts that OCCT retains as undefined entities."""

from collections import defaultdict
from math import isfinite
import re

from step_tolerance_values import entity_components, entity_statements


_RECORDS = re.compile(rb'\b(?:ANNOTATION_OCCURRENCE|ANNOTATION_PLANE|DRAUGHTING_MODEL(?:_ITEM_ASSOCIATION)?|'
                      rb'GEOMETRIC_ITEM_SPECIFIC_USAGE|GEOMETRIC_CURVE_SET|POLYLINE|CARTESIAN_POINT|'
                      rb'ADVANCED_BREP_SHAPE_REPRESENTATION|REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION|'
                      rb'GLOBAL_UNIT_ASSIGNED_CONTEXT|LENGTH_UNIT)\s*\(')
_UTF16 = re.compile(rb'\\X2\\([0-9A-Fa-f]+)\\X0\\')
_TOPOLOGY_RECORD = re.compile(rb'(?:\s|/\*.*?\*/)*(ADVANCED_FACE|EDGE_CURVE)\s*\(', re.DOTALL)


def _name(args):
    if not args or len(args[0]) != 1 or not args[0][0].startswith(b"'"):
        return None
    raw = args[0][0][1:-1].replace(b"''", b"'")
    try:
        raw = _UTF16.sub(lambda part: bytes.fromhex(part[1].decode('ascii')).decode('utf-16-be').encode(), raw)
    except (ValueError, UnicodeError):
        pass
    return raw.decode('utf-8', errors='replace').strip() or None


def _reference(args, index):
    return args[index][0] if len(args) > index and len(args[index]) == 1 and args[index][0].startswith(b'#') else None


def _references(args, index):
    if len(args) <= index:
        return []
    tokens = args[index]
    if len(tokens) < 3 or tokens[0] != b'(' or tokens[-1] != b')':
        return []
    return [token for token in tokens[1:-1] if token.startswith(b'#')]


def _point(args):
    if len(args) != 2:
        return None
    values = args[1]
    if len(values) != 7 or (values[0], values[2], values[4], values[6]) != (b'(', b',', b',', b')'):
        return None
    try:
        point = [float(values[index]) for index in (1, 3, 5)]
    except ValueError:
        return None
    return point if all(isfinite(value) for value in point) else None


def _millimetres(records, draughting_models, geometry_models):
    if not draughting_models or not geometry_models:
        return None
    contexts = {_reference(records.get(entity, {}).get(kind, []), 2)
                for kind, models in [('DRAUGHTING_MODEL', draughting_models),
                                     ('ADVANCED_BREP_SHAPE_REPRESENTATION', geometry_models)]
                for entity in models}
    if len(contexts) != 1 or None in contexts:
        return None
    context = records.get(next(iter(contexts)), {})
    if context.get('GEOMETRIC_REPRESENTATION_CONTEXT') != [[b'3']]:
        return None
    length_units = [records[unit] for unit in _references(context.get('GLOBAL_UNIT_ASSIGNED_CONTEXT', []), 0)
                    if unit in records and 'LENGTH_UNIT' in records[unit]]
    if len(length_units) != 1:
        return None
    si = length_units[0].get('SI_UNIT', [])
    if len(si) != 2 or si[1] != [b'.METRE.'] or len(si[0]) != 1:
        return None
    return {b'.MILLI.': 1., b'.CENTI.': 10., b'$': 1000.}.get(si[0][0])


def read_legacy_graphics(source, include_source=False):
    records = {}
    relevant = (re.compile(_RECORDS.pattern + rb'|\b(?:PLANE|AXIS2_PLACEMENT_3D|DIRECTION)\s*\(')
                if include_source else _RECORDS)
    for entity, components in entity_components(source.read_bytes(), relevant):
        # Duplicate identifiers cannot establish a source reference.
        records[entity] = {name.decode('ascii'): args for name, args in components.items()} if entity not in records else {}

    usages, associations = defaultdict(list), defaultdict(list)
    for entity, parts in records.items():
        if (args := parts.get('GEOMETRIC_ITEM_SPECIFIC_USAGE')) is not None:
            shape_aspect = _reference(args, 2)
            target = _reference(args, 4)
            if shape_aspect and target:
                usages[shape_aspect].append((target, _reference(args, 3)))
        if (args := parts.get('DRAUGHTING_MODEL_ITEM_ASSOCIATION')) is not None:
            occurrence = _reference(args, 4)
            if occurrence:
                associations[occurrence].append((_reference(args, 2), _reference(args, 3)))

    transformed = any('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION' in parts for parts in records.values())
    plane_members = defaultdict(set)
    member_planes = defaultdict(set)
    geometry_by_model = defaultdict(set)
    for entity, parts in records.items():
        for plane in _references(parts.get('DRAUGHTING_MODEL', []), 1):
            for member in _references(records.get(plane, {}).get('ANNOTATION_PLANE', []), 3):
                plane_members[member].add(entity)
                if include_source:
                    member_planes[member].add(plane)
    for links in associations.values():
        for aspect, model in links:
            geometry_by_model[model].update(geometry for _, geometry in usages.get(aspect, []))

    rows = []
    for entity, parts in records.items():
        if 'ANNOTATION_OCCURRENCE' not in parts or 'STYLED_ITEM' not in parts:
            continue
        styled = parts['STYLED_ITEM']
        curve_set_id = _reference(styled, len(styled) - 1) if styled else None
        geometry = records.get(curve_set_id, {})
        curves = geometry.get('GEOMETRIC_CURVE_SET')
        if curves is None:
            continue
        name = _name(parts.get('REPRESENTATION_ITEM', []) or styled)
        source_id = entity.decode('ascii')
        associated = [usage for aspect, _ in associations[entity] for usage in usages.get(aspect, [])]
        targets = dict.fromkeys(target for target, _ in associated)
        references = [{'group': 1, 'sourceRef': {'kind': 'step_entity', 'id': target.decode('ascii')},
                       'geometryType': 'unknown', 'faceIds': [], 'mappingStatus': 'unlinked'} for target in targets]
        draughting_models = {model for _, model in associations[entity]} | plane_members[entity]
        geometry_models = {model for _, model in associated}
        if not geometry_models:
            geometry_models = {geometry for model in draughting_models for geometry in geometry_by_model[model]}
        factor = None if transformed else _millimetres(records, draughting_models, geometry_models)
        paths = []
        curve_ids = _references(curves, 1)
        for curve_id in curve_ids if factor is not None else []:
            point_ids = _references(records.get(curve_id, {}).get('POLYLINE', []), 1)
            points = [_point(records.get(point, {}).get('CARTESIAN_POINT', [])) for point in point_ids]
            if len(points) > 1 and all(point is not None for point in points):
                paths.append([[coordinate * factor for coordinate in point] for point in points])
        status = 'available' if paths and len(paths) == len(curve_ids) else 'partial' if paths else 'unsupported'
        presentation = {'status': status, 'name': name, 'sourceCategory': _name(curves)}
        if status == 'available':
            presentation.update(polylines=paths, coordinateSystem='cad_mm')
        if include_source:
            presentation.update(curveSetId=curve_set_id.decode('ascii'),
                                curveEntityIds=[item.decode('ascii') for item in curve_ids],
                                sourceToMillimetres=factor,
                                draughtingModelIds=sorted(model.decode('ascii') for model in draughting_models if model),
                                sourcePlanes=[source_plane(records, plane, factor) for plane in sorted(member_planes[entity])])
            if status == 'partial':
                presentation['recoveredPolylinesCadMm'] = paths
        rows.append({'annotationId': f'PMI:{source_id}', 'annotationType': 'graphic', 'parseStatus': 'graphic_only',
                     'semanticName': None, 'presentation': presentation, 'references': references,
                     'representationTypes': ['graphic'], 'mappingStatus': 'unlinked', 'confirmationStatus': 'pending',
                     'source': {'format': 'STEP', 'adapterId': 'step-legacy-graphic', 'sourceAnnotationId': source_id}})
    return rows


def source_plane(records, plane_id, factor):
    surface = _reference(records[plane_id]['ANNOTATION_PLANE'], 2)
    placement = _reference(records.get(surface, {}).get('PLANE', []), 1)
    args = records.get(placement, {}).get('AXIS2_PLACEMENT_3D', [])
    point = _point(records.get(_reference(args, 1), {}).get('CARTESIAN_POINT', []))
    normal = _point(records.get(_reference(args, 2), {}).get('DIRECTION', []))
    axis = _point(records.get(_reference(args, 3), {}).get('DIRECTION', []))
    return {'sourceEntityId': plane_id.decode('ascii'),
            'placementEntityId': placement.decode('ascii') if placement else None,
            'originMm': [value * factor for value in point] if point is not None and factor is not None else None,
            'normal': normal, 'xDirection': axis}


def transfer_topology_records(source, model):
    """Return source topology handles only when the complete STEP roster agrees."""
    from OCP.StepShape import StepShape_AdvancedFace, StepShape_EdgeCurve

    # OCCT retains the DATA record ordering even when the binding cannot look up a STEP #id.
    # Check the complete record count and every face/edge record position before using the join.
    source_ids = set()
    source_faces, source_edges = {}, {}
    count = 0
    for count, (source_id, statement) in enumerate(entity_statements(source.read_bytes()), 1):
        if count > model.NbEntities() or source_id in source_ids:
            return {}, {}
        source_ids.add(source_id)
        entity = model.Value(count)
        match = _TOPOLOGY_RECORD.match(statement)
        kind = b'ADVANCED_FACE' if isinstance(entity, StepShape_AdvancedFace) else b'EDGE_CURVE' if isinstance(entity, StepShape_EdgeCurve) else None
        if kind != (match[1] if match else None):
            return {}, {}
        name = source_id.decode('ascii')
        if kind == b'ADVANCED_FACE':
            source_faces[entity] = name
        elif kind == b'EDGE_CURVE':
            source_edges[entity] = name
    if count != model.NbEntities():
        return {}, {}
    return source_faces, source_edges


def link_legacy_geometry(source, reader, faces, rows):
    wanted = {ref['sourceRef']['id'] for row in rows for ref in row['references']}
    if not wanted:
        return
    faces_by_entity, edges_by_entity = transfer_topology_records(source, reader.StepModel())
    source_faces = {entity: label for entity, label in faces_by_entity.items() if label in wanted}
    source_edges = {entity: label for entity, label in edges_by_entity.items() if label in wanted}

    transfer = reader.WS().TransferReader()
    by_source, edge_owners = defaultdict(list), defaultdict(list)
    for index, face in enumerate(faces, 1):
        face_id = f'S001-F{index:06}'
        entity = transfer.EntityFromShapeResult(face.wrapped, 1)
        if entity in source_faces:
            by_source[source_faces[entity]].append(('face', [face_id]))
        if source_edges:
            for edge in face.Edges():
                edge_owners[edge].append(face_id)
    for edge, owners in edge_owners.items():
        entity = transfer.EntityFromShapeResult(edge.wrapped, 1)
        if entity in source_edges:
            by_source[source_edges[entity]].append(('edge', owners))

    for row in rows:
        for ref in row['references']:
            matches = by_source.get(ref['sourceRef']['id'], [])
            if len(matches) == 1:
                kind, adjacent = matches[0]
                ref.update(geometryType=kind, faceIds=adjacent, mappingStatus='exact')
            elif matches:
                ref.update(geometryType=matches[0][0], mappingStatus='ambiguous')
        references = row['references']
        if any(ref['faceIds'] for ref in references):
            row['mappingStatus'] = 'exact' if all(ref['mappingStatus'] == 'exact' for ref in references) else 'partial'
