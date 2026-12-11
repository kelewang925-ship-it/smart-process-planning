"""Read STEP PMI and its references from the same OCCT transfer as the solid."""

from collections import Counter
from hashlib import file_digest
from math import isfinite

import OCP

from step_tolerance_values import recover_tolerance_values


def labels(read):
    from OCP.TDF import TDF_LabelSequence

    sequence = TDF_LabelSequence()
    read(sequence)
    return [sequence.Value(i) for i in range(1, sequence.Length() + 1)]


def label_id(label):
    from OCP.TCollection import TCollection_AsciiString
    from OCP.TDF import TDF_Tool

    entry = TCollection_AsciiString()
    TDF_Tool.Entry_s(label, entry)
    return entry.ToCString()


def text(value):
    return (value.ToCString() or None) if value is not None else None


def enum(value):
    return value.name.split('_', 2)[-1]


def number(value):
    return value if isfinite(value) else None


def modifiers(values):
    return [enum(values.Value(i)) for i in range(1, values.Length() + 1)]


def annotation_object(label, attribute_type):
    from OCP.TDF import TDF_AttributeIterator

    # FindAttribute has an output handle which OCP does not rebind in Python.
    iterator = TDF_AttributeIterator(label)
    while iterator.More():
        attribute = iterator.Value()
        if isinstance(attribute, attribute_type):
            return attribute.GetObject()
        iterator.Next()
    return None


def dimension_fields(obj, kind):
    values = obj.GetValues()
    unit = 'deg' if kind.endswith('_Angular') else 'mm'
    fields = {'type': kind, 'unit': unit, 'nominalValue': None,
              'modifiers': modifiers(obj.GetModifiers())}
    if values is not None and values.Length():
        if obj.IsDimWithRange():
            fields['lowerLimit'] = number(obj.GetLowerBound())
            fields['upperLimit'] = number(obj.GetUpperBound())
        else:
            fields['nominalValue'] = number(obj.GetValue())
        if obj.IsDimWithPlusMinusTolerance():
            # XDE stores the downward tolerance as a magnitude.
            lower = obj.GetLowerTolValue()
            fields['lowerDeviation'] = number(-lower if lower else 0.0)
            fields['upperDeviation'] = number(obj.GetUpperTolValue())
    if obj.HasQualifier():
        fields['qualifier'] = enum(obj.GetQualifier())
    if obj.HasAngularQualifier():
        fields['angularQualifier'] = enum(obj.GetAngularQualifier())
    return fields


def datum_fields(obj):
    fields = {'label': text(obj.GetName()), 'order': obj.GetPosition(),
              'modifiers': modifiers(obj.GetModifiers())}
    if obj.IsDatumTarget():
        fields['target'] = {'type': enum(obj.GetDatumTargetType()), 'number': obj.GetDatumTargetNumber()}
        if obj.HasDatumTargetParams():
            fields['target'].update(lengthMm=number(obj.GetDatumTargetLength()),
                                    widthMm=number(obj.GetDatumTargetWidth()))
    return fields


def tolerance_fields(label, obj):
    from OCP.XCAFDoc import XCAFDoc_Datum, XCAFDoc_DimTolTool

    datum_system = []
    for datum_label in labels(lambda seq: XCAFDoc_DimTolTool.GetDatumWithObjectOfTolerLabels_s(label, seq)):
        datum = annotation_object(datum_label, XCAFDoc_Datum)
        if datum is not None:
            fields = datum_fields(datum)
            datum_system.append({**fields, 'datumAnnotationId': f'PMI:{label_id(datum_label)}'})
    datum_system.sort(key=lambda datum: datum['order'])
    zone_modifier = enum(obj.GetZoneModifier())
    zone_unit = {'Projected': 'mm', 'Runout': 'deg'}.get(zone_modifier)
    kind = enum(obj.GetType())
    value = number(obj.GetValue()) if kind != 'None' and obj.GetValue() != 0 else None
    return {'type': kind, 'value': value, 'unit': 'mm',
            'valueSource': 'xde' if value is not None else None,
            'zoneShape': enum(obj.GetTypeOfValue()), 'zoneModifier': zone_modifier,
            'zoneModifierValue': number(obj.GetValueOfZoneModifier()) if zone_unit else None,
            'zoneModifierUnit': zone_unit,
            'materialRequirement': enum(obj.GetMaterialRequirementModifier()),
            'modifiers': modifiers(obj.GetModifiers()), 'datumSystem': datum_system}


def references(label, face_index):
    from OCP.TDF import TDF_LabelSequence
    from OCP.XCAFDoc import XCAFDoc_DimTolTool, XCAFDoc_ShapeTool

    first, second = TDF_LabelSequence(), TDF_LabelSequence()
    XCAFDoc_DimTolTool.GetRefShapeLabel_s(label, first, second)
    result = []
    for group, sequence in enumerate((first, second), 1):
        for i in range(1, sequence.Length() + 1):
            target = sequence.Value(i)
            shape = XCAFDoc_ShapeTool.GetShape_s(target)
            face_ids = []
            kind = 'unknown'
            if not shape.IsNull():
                kind = shape.ShapeType().name.removeprefix('TopAbs_').lower()
                if kind == 'face':
                    face_ids = [face_id for face, face_id in face_index.get(hash(shape), ()) if face.IsSame(shape)]
            result.append({'group': group, 'sourceRef': {'kind': 'xde_label', 'id': label_id(target)},
                           'geometryType': kind, 'faceIds': face_ids,
                           'mappingStatus': 'exact' if len(face_ids) == 1 else 'ambiguous' if face_ids else 'unlinked'})
    return result


def annotations(doc, faces):
    from OCP.XCAFDoc import XCAFDoc_Datum, XCAFDoc_Dimension, XCAFDoc_DocumentTool, XCAFDoc_GeomTolerance

    face_index = {}
    for index, face in enumerate(faces, 1):
        face_index.setdefault(hash(face.wrapped), []).append((face.wrapped, f'S001-F{index:06}'))
    tool = XCAFDoc_DocumentTool.DimTolTool_s(doc.Main())
    rows = []
    for category, read, attribute_type in (
        ('dimension', tool.GetDimensionLabels, XCAFDoc_Dimension),
        ('geometric_tolerance', tool.GetGeomToleranceLabels, XCAFDoc_GeomTolerance),
        ('datum', tool.GetDatumLabels, XCAFDoc_Datum),
    ):
        for label in labels(read):
            entry = label_id(label)
            try:
                rows.append(read_annotation(label, entry, category, attribute_type, face_index))
            except Exception as error:
                rows.append({'annotationId': f'PMI:{entry}', 'annotationType': category,
                             'source': {'format': 'STEP', 'adapterId': 'step-xde', 'sourceAnnotationId': entry},
                             'parseStatus': 'failed', 'issue': type(error).__name__, 'mappingStatus': 'unlinked',
                             'confirmationStatus': 'pending', 'representationTypes': [], 'references': []})
    return rows


def read_annotation(label, entry, category, attribute_type, face_index):
    obj = annotation_object(label, attribute_type)
    if obj is None:
        raise ValueError('Missing XDE annotation object')
    refs = references(label, face_index)
    graphical = not obj.GetPresentation().IsNull()
    row = {'annotationId': f'PMI:{entry}', 'annotationType': category,
           'source': {'format': 'STEP', 'adapterId': 'step-xde', 'sourceAnnotationId': entry},
           'semanticName': text(obj.GetSemanticName()),
           'presentation': {'status': 'not_exported' if graphical else 'unavailable',
                            'name': text(obj.GetPresentationName())},
           'references': refs, 'confirmationStatus': 'pending',
           'mappingStatus': ('exact' if refs and all(ref['mappingStatus'] == 'exact' for ref in refs)
                             else 'partial' if any(ref['faceIds'] for ref in refs) else 'unlinked'),
           'parseStatus': 'parsed'}
    if category == 'dimension':
        kind = enum(obj.GetType())
        if kind in {'CommonLabel', 'DimensionPresentation'}:
            row.update(annotationType='graphic', parseStatus='graphic_only')
        else:
            row['dimension'] = dimension_fields(obj, kind)
            if all(row['dimension'].get(key) is None for key in ('nominalValue', 'lowerLimit', 'upperLimit')):
                row['parseStatus'] = 'partial'
            if obj.IsDimWithClassOfTolerance():
                row['dimension']['hasFitDesignation'] = True
                row['parseStatus'] = 'partial'
    elif category == 'geometric_tolerance':
        row['geometricTolerance'] = tolerance_fields(label, obj)
    else:
        row['datum'] = datum_fields(obj)
    row['representationTypes'] = ([] if row['annotationType'] == 'graphic' else ['semantic']) + (['graphic'] if graphical else [])
    return row


def report(source, rows, evidence=None, issue=None, schemas=None):
    with source.open('rb') as stream:
        sha256 = file_digest(stream, 'sha256').hexdigest()
    counts = Counter(row['annotationType'] for row in rows)
    counts['failed'] = sum(row['parseStatus'] == 'failed' for row in rows)
    if issue:
        status = 'failed'
    elif counts['graphic'] and counts['graphic'] == len(rows):
        status = 'graphic_only'
    elif rows:
        status = 'partial' if any(row['parseStatus'] != 'parsed' or 'graphic' in row['representationTypes']
                                  for row in rows) else 'parsed'
    else:
        status = 'unsupported' if evidence else 'unknown'
    return {'status': status, 'sourcePresence': 'present' if rows or evidence else 'unknown',
            'stepSha256': sha256, 'parserVersion': OCP.__version__, 'annotations': rows,
            'sourceEntityCounts': evidence, 'stepSchemas': schemas or [],
            'counts': {kind: counts[kind] if not issue else None
                       for kind in ('dimension', 'geometric_tolerance', 'datum', 'graphic', 'failed')},
            'issue': issue}


def read_step(source, validate_solid, *, on_transfer=None):
    from cadquery import Shape
    from OCP.APIHeaderSection import APIHeaderSection_MakeHeader
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.Interface import Interface_Static
    from OCP.STEPCAFControl import STEPCAFControl_Reader
    from OCP.STEPConstruct import STEPConstruct_ExternRefs
    from OCP.StepData import StepData_UndefinedEntity
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_DocumentTool

    reader = STEPCAFControl_Reader()
    reader.SetGDTMode(True)
    Interface_Static.SetCVal_s('xstep.cascade.unit', 'MM')
    if reader.ReadFile(str(source)) != IFSelect_RetDone:
        raise ValueError('INVALID_STEP')
    base = reader.Reader()
    model = base.StepModel()
    header = APIHeaderSection_MakeHeader(model)
    schemas = [text(header.SchemaIdentifiersValue(i)) for i in range(1, header.NbSchemaIdentifiers() + 1)]
    markers = ('DimensionalSize', 'DimensionalLocation', 'PlusMinusTolerance', 'GeometricTolerance',
               'Datum', 'AnnotationOccurrence', 'DraughtingCallout', 'SurfaceTexture')
    evidence = Counter()
    for i in range(1, model.NbEntities() + 1):
        entity = model.Value(i)
        kind = entity.DynamicType().Name()
        if isinstance(entity, StepData_UndefinedEntity) and entity.StepType() == 'ANNOTATION_OCCURRENCE':
            evidence['ANNOTATION_OCCURRENCE'] += 1
        elif any(marker in kind for marker in markers):
            evidence[kind] += 1
    external = STEPConstruct_ExternRefs(base.WS())
    external.LoadExternRefs()
    # XDE follows external product references during Transfer; uploads are standalone.
    if external.NbExternRefs():
        return None, report(source, [], evidence, 'PMI_EXTERNAL_REFERENCES', schemas)
    doc = TDocStd_Document(TCollection_ExtendedString('MDTV-XCAF'))
    XCAFDoc_DocumentTool.SetLengthUnit_s(doc, 0.001)
    if not reader.Transfer(doc):
        return None, report(source, [], evidence, 'PMI_TRANSFER_FAILED', schemas)
    base = reader.Reader()
    roots = [Shape.cast(base.Shape(i)) for i in range(1, base.NbShapes() + 1)]
    solid = validate_solid(roots)
    faces = solid.Faces()
    if len(faces) > 1500:
        raise ValueError('MODEL_LIMIT')
    if on_transfer is not None:
        on_transfer(base, faces)
    try:
        rows = annotations(doc, faces)
    except Exception:
        return solid, report(source, [], evidence, 'PMI_READ_FAILED', schemas)
    legacy_issue = None
    if evidence['ANNOTATION_OCCURRENCE']:
        if any('graphic' in row['representationTypes'] for row in rows):
            legacy_issue = 'PMI_MIXED_GRAPHICS_UNVERIFIED'
        else:
            try:
                from step_graphic_pmi import link_legacy_geometry, read_legacy_graphics

                legacy_rows = read_legacy_graphics(source)
                rows.extend(legacy_rows)
                link_legacy_geometry(source, base, faces, legacy_rows)
            except Exception:
                legacy_issue = 'PMI_LEGACY_GRAPHIC_READ_FAILED'
    verify_tolerance_values(source, rows)
    pmi = report(source, rows, evidence, schemas=schemas)
    if legacy_issue:
        pmi.update(status='partial', issue=legacy_issue)
    return solid, pmi


def verify_tolerance_values(source, rows):
    tolerances = [row for row in rows if 'geometricTolerance' in row]
    names = Counter(row['semanticName'] for row in tolerances)
    requested = {row['semanticName']: row['geometricTolerance']['type'] for row in tolerances
                 if row['geometricTolerance']['value'] is None and row['semanticName'] and names[row['semanticName']] == 1}
    recovered = recover_tolerance_values(source, requested) if requested else {}
    for row in tolerances:
        fields = row['geometricTolerance']
        if fields['value'] is not None:
            continue
        evidence = recovered.get(row['semanticName']) if row['semanticName'] in requested else None
        if evidence:
            fields.update(evidence, valueSource='step_measure')
        else:
            row['parseStatus'] = 'partial'
            row['issue'] = 'PMI_TOLERANCE_VALUE_UNVERIFIED'


def link_features(pmi, features):
    by_face = {}
    for feature in features:
        for face_id in feature['faceIds']:
            by_face.setdefault(face_id, []).append(feature['id'])
    for annotation in pmi['annotations']:
        linked = {}
        for reference in annotation['references']:
            if reference['mappingStatus'] != 'exact':
                continue
            for face_id in reference['faceIds']:
                for feature_id in by_face.get(face_id, []):
                    linked.setdefault(feature_id, set()).add(face_id)
        annotation['featureLinks'] = [{'featureId': feature_id, 'faceIds': sorted(face_ids), 'status': 'candidate'}
                                      for feature_id, face_ids in linked.items()]
