"""Reconstruct bounded GD&T frame candidates from STEP vector strokes and cell readings."""

import json
import math
import re
from itertools import combinations
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw

from step_pmi_glyphs import (angular_glyph, closed_gdt_geometry, double_arrow_glyph, radius_letter_glyph, ring_glyphs,
                             single_stroke_geometry)
from step_pmi_vector import component_ids, fit_circle, line_segments, normalize, stroke_evidence


EPSILON = .00025
IMPLEMENTED = {'nested_rings', 'single_arrow', 'slashed_ring', 'perpendicular_lines', 'parallel_lines', 'three_parallel_lines',
               'parallelogram', 'ring_cross', 'arc_with_baseline', 'datum_frame', 'texture_check', 'texture_bar',
               'line', 'arc', 'single_ring', 'ring_with_parallel_lines', 'angular_lines', 'double_arrow',
               'radius_letter', 'circled_letter', 'texture_circle'}
TYPE_CONTEXT = 'tolerance_type_cell'
VALUE_CONTEXT = 'tolerance_value_cell'
ANNOTATION_CONTEXTS = {'datum', 'surface_texture'}
DECIMAL_OCR_TRANSLATION = str.maketrans('０１２３４５６７８９，．', '0123456789,.')
# Defaults for jobs created before the symbol snapshot recorded numerical limits.
LEGACY_PARAMETERS = {
    'nested_rings': {'minInnerRadiusRatio': .25, 'maxInnerRadiusRatio': .8, 'maxCenterOffsetRatio': .1},
    'single_arrow': {'minShaftCellRatio': .48, 'maxTipGapRatio': .025, 'minWingShaftRatio': .22, 'maxWingShaftRatio': .65},
    'slashed_ring': {'minSlashRadiusRatio': 1.9, 'maxSlashRadiusRatio': 3.5, 'maxSlashCenterOffsetRatio': .18},
}
SOURCE_TYPES = {'concentricity': 'Concentricity', 'coaxiality': 'Coaxiality', 'circular runout': 'CircularRunout',
                'circular_runout': 'CircularRunout', 'total runout': 'TotalRunout', 'flatness': 'Flatness',
                'circularity': 'Circularity', 'position': 'Position', 'perpendicularity': 'Perpendicularity',
                'parallelism': 'Parallelism', 'symmetry': 'Symmetry', 'surface profile': 'ProfileOfSurface',
                'straightness': 'Straightness', 'cylindricity': 'Cylindricity', 'line profile': 'ProfileOfLine',
                'angularity': 'Angularity'}
FRAME_CATEGORIES = set(SOURCE_TYPES) | {'general tolerance'}


def load_symbols(path=None):
    document = json.loads((path or Path(__file__).with_name('step_pmi_symbols.json')).read_text(encoding='utf-8'))
    if document['schemaVersion'] != 1 or not document['revision']:
        raise ValueError('INVALID_SYMBOL_LIBRARY')
    ids = set()
    for symbol in document['symbols']:
        key = symbol['symbolId']
        if (key in ids or not re.fullmatch(r'[A-Z][A-Z_0-9]+', key)
                or type(symbol['enabled']) is not bool or symbol['status'] not in ('draft', 'sample_calibrated')):
            raise ValueError('INVALID_SYMBOL_DEFINITION')
        if symbol['enabled'] and (symbol['status'] != 'sample_calibrated' or symbol['geometry'] not in IMPLEMENTED
                or not symbol['semanticCandidates'] or not symbol['positiveSampleRefs'] or not symbol['negativeSampleRefs']
                or not set(symbol['contexts']) <= ({TYPE_CONTEXT, VALUE_CONTEXT} | ANNOTATION_CONTEXTS) or not symbol['contexts']):
            raise ValueError('UNCALIBRATED_SYMBOL')
        if 'recognitionParameters' in symbol:
            params = symbol['recognitionParameters']
            defaults = LEGACY_PARAMETERS.get(symbol['geometry'], {})
            if (not defaults or not isinstance(params, dict) or params.keys() != defaults.keys()
                    or any(type(value) not in (float, int) or not 0 < value <= (5 if key.endswith('SlashRadiusRatio') else 1)
                           for key, value in params.items())
                    or any(value >= params[key.replace('min', 'max', 1)] for key, value in params.items()
                           if key.startswith('min') and key.replace('min', 'max', 1) in params)):
                raise ValueError('INVALID_SYMBOL_PARAMETERS')
        ids.add(key)
    return document


def axis_runs(lines, axis, eps):
    grouped = []
    for key, start, end in lines:
        if abs(start[1 - axis] - end[1 - axis]) > eps or abs(start[axis] - end[axis]) < 4 * eps:
            continue
        coord = float((start[1 - axis] + end[1 - axis]) / 2)
        low, high = sorted((float(start[axis]), float(end[axis])))
        grouped.append((coord, low, high, {key}))
    merged = []
    # Nearby parallel but disjoint runs retain their own boundaries and evidence.
    bands = []
    for coord, low, high, ids in sorted(grouped, key=lambda item: item[:3]):
        if not bands or coord - bands[-1][0] > eps:
            bands.append((coord, []))
        bands[-1][1].append((low, high, ids))
    for coord, spans in bands:
        for low, high, ids in sorted(spans, key=lambda item: item[:2]):
            if merged and coord == merged[-1][0] and low <= merged[-1][2] + eps:
                _, start, finish, previous = merged[-1]
                merged[-1] = (coord, start, max(finish, high), ids | previous)
            else:
                merged.append((coord, low, high, ids))
    return merged


def grids(lines, eps):
    h = axis_runs(lines, 0, eps)
    v = axis_runs(lines, 1, eps)
    if len(h) > 64 or len(v) > 64:
        return []
    frames = []
    for bottom, top in combinations(h, 2):
        y0, y1 = bottom[0], top[0]
        height = y1 - y0
        if height < eps * 8:
            continue
        walls = [wall for wall in v if wall[1] <= y0 + eps and wall[2] >= y1 - eps
                 and max(bottom[1], top[1]) - eps <= wall[0] <= min(bottom[2], top[2]) + eps]
        if len(walls) < 3:
            continue
        left, right = walls[0][0], walls[-1][0]
        if not 1.5 <= (right - left) / height <= 25:
            continue
        if any(line[0] > y0 + eps and line[0] < y1 - eps and line[1] <= left + eps and line[2] >= right - eps
               for line in h):
            continue
        ids = bottom[3] | top[3] | set().union(*(wall[3] for wall in walls))
        frames.append((left, right, y0, y1, walls, ids))
    return frames


def find_frame(paths, ids):
    strokes, origin, scale = normalize(paths, ids)
    eps = EPSILON
    source_lines = line_segments(strokes, eps)
    angles = {}
    for _, first, last in source_lines:
        delta = last - first
        if np.linalg.norm(delta) > .03:
            angle = round(float(math.atan2(delta[1], delta[0]) % (math.pi / 2)), 4)
            angle = 0.0 if abs(angle - math.pi / 2) < .001 else angle
            angles[angle] = angles.get(angle, 0) + 1
    layouts = []
    for angle in sorted(angles, key=angles.get, reverse=True)[:4]:
        for theta in (angle, angle + math.pi / 2):
            rotation = np.array([[math.cos(theta), -math.sin(theta)], [math.sin(theta), math.cos(theta)]])
            projected = [(key, points @ rotation) for key, points in strokes]
            lines = [(key, first @ rotation, last @ rotation) for key, first, last in source_lines]
            frames = grids(lines, eps)
            if frames:
                score = sum((right - left) * (y1 - y0) for left, right, y0, y1, *_ in frames)
                layouts.append((score, theta, projected, frames))
    if not layouts:
        return None
    _, angle, strokes, frames = max(layouts, key=lambda value: value[0])
    boundary = set().union(*(frame[-1] for frame in frames))
    outside = {key for key, _ in strokes} - boundary
    rows = []
    for _, _, y0, y1, walls, _ in sorted(frames, key=lambda frame: (-frame[3], frame[0])):
        cells = []
        for start, end in zip(walls, walls[1:]):
            x0, x1 = start[0], end[0]
            contained = [(key, points) for key, points in strokes if key not in boundary
                         and np.all(points.min(axis=0) >= [x0 - eps, y0 - eps])
                         and np.all(points.max(axis=0) <= [x1 + eps, y1 + eps])]
            source_ids = [key for key, _ in contained]
            outside.difference_update(source_ids)
            cells.append({'cellId': f'r{len(rows)}c{len(cells)}', 'rowIndex': len(rows),
                          'columnIndex': len(cells), 'bounds': [x0, y0, x1, y1],
                          'sourceStrokeIds': source_ids, 'components': component_ids(contained, eps),
                          'paths': [points.tolist() for _, points in contained]})
        rows.append(cells)
    return {'rows': rows, 'boundaryStrokeIds': sorted(boundary), 'outsideStrokeIds': sorted(outside),
            'projectionToFrame': {'originPlane': origin.tolist(), 'scalePlane': scale, 'angleRadians': angle},
            'strokes': stroke_evidence(strokes, eps), 'issues': []}


def orientation_geometry(lines, bounds):
    """Classify the measured two- and three-stroke glyphs in frame coordinates."""
    if len(lines) not in (2, 3):
        return None
    x0, y0, x1, y1 = bounds
    height = y1 - y0
    if height <= EPSILON or x1 - x0 <= EPSILON:
        return None
    endpoints = np.array([(start, end) for _, start, end in lines]) / height
    vectors = endpoints[:, 1] - endpoints[:, 0]
    lengths = np.linalg.norm(vectors, axis=1)
    if min(lengths) < .23:
        return None
    directions = vectors / lengths[:, None]
    centers = endpoints.mean(axis=1)
    horizontal = abs(directions[:, 1]) < .08
    vertical = abs(directions[:, 0]) < .08
    if len(lines) == 2:
        if horizontal.any() and vertical.any():
            bar, stem = int(np.argmax(horizontal)), int(np.argmax(vertical))
            junction = np.array([centers[stem, 0], centers[bar, 1]])
            joins_endpoint = np.linalg.norm(endpoints[stem] - junction, axis=1).min() <= .045
            if joins_endpoint and abs(centers[bar, 0] - junction[0]) <= .1 * lengths[bar] and min(lengths) >= .48:
                return 'perpendicular_lines'
        diagonal = (abs(directions[:, 0]) >= .22) & (abs(directions[:, 1]) >= .65)
        displacement = np.abs(centers[0] - centers[1])
        if (diagonal.all() and abs(np.dot(*directions)) >= .99 and min(lengths) >= .52
                and min(lengths) / max(lengths) >= .82 and displacement[1] <= .09
                and .15 <= displacement[0] <= .55):
            return 'parallel_lines'
    elif horizontal.all():
        order = np.argsort(centers[:, 1])
        low, middle, high = order
        gaps = np.diff(centers[order, 1])
        if (np.ptp(centers[:, 0]) <= .07 and min(gaps) >= .10 and max(gaps) <= .32
                and min(gaps) / max(gaps) >= .70 and lengths[middle] >= .5
                and .35 <= lengths[low] / lengths[middle] <= .78
                and .35 <= lengths[high] / lengths[middle] <= .78
                and abs(lengths[low] - lengths[high]) <= .08):
            return 'three_parallel_lines'
    return None


def match_symbol(cell, context, library):
    if context == VALUE_CONTEXT:
        return next(value_symbols(cell, library), None)
    strokes = [(key, np.asarray(path)) for key, path in zip(cell['sourceStrokeIds'], cell['paths'])]
    circles = [(key, fit) for key, points in strokes if (fit := fit_circle(points, EPSILON)) and fit['closed']]
    x0, y0, x1, y1 = cell['bounds']
    cell_size = min(x1 - x0, y1 - y0)
    tolerance = max(EPSILON, cell_size * .012)
    # The same exported near-collinear shaft must merge at any frame scale.
    lines = line_segments(strokes, tolerance)
    if context == TYPE_CONTEXT and len(lines) == len(strokes) and not circles:
        geometry = orientation_geometry(lines, cell['bounds'])
        if not geometry and angular_glyph(lines, cell['bounds'], tolerance):
            geometry = 'angular_lines'
        if geometry:
            return symbol_record(library, geometry, context, cell['sourceStrokeIds'])
    if context == TYPE_CONTEXT and len(strokes) == 1:
        geometry = single_stroke_geometry(strokes, cell['bounds'], tolerance)
        if geometry:
            return symbol_record(library, geometry, context, cell['sourceStrokeIds'])
    if context == TYPE_CONTEXT and len(strokes) == len(circles) == 2:
        (key_a, outer), (key_b, inner) = sorted(circles, key=lambda pair: -pair[1]['radius'])
        gap = np.linalg.norm(np.subtract(outer['center'], inner['center']))
        limits = recognition_parameters(library, 'nested_rings', context)
        ratio = inner['radius'] / outer['radius']
        if (limits['minInnerRadiusRatio'] <= ratio <= limits['maxInnerRadiusRatio']
                and gap + inner['radius'] <= outer['radius']
                and gap <= outer['radius'] * limits['maxCenterOffsetRatio']):
            return symbol_record(library, 'nested_rings', context, [key_a, key_b])
    if context == TYPE_CONTEXT:
        geometry = closed_gdt_geometry(strokes, tolerance)
        if geometry:
            return symbol_record(library, geometry, context, cell['sourceStrokeIds'])
        geometry = ring_glyphs(strokes, cell['bounds'], tolerance)
        if geometry == 'circled_letter':
            # A modifier is never a tolerance type; only the value cell carries it.
            geometry = None
        if geometry:
            return symbol_record(library, geometry, context, cell['sourceStrokeIds'])
    if context == TYPE_CONTEXT and not circles and double_arrow_glyph(lines, cell['bounds']):
        return symbol_record(library, 'double_arrow', context, cell['sourceStrokeIds'])
    if context == TYPE_CONTEXT and 1 <= len(strokes) <= 3 and 3 <= len(lines) <= 5 and not circles:
        limits = recognition_parameters(library, 'single_arrow', context)
        _, first, last = max(lines, key=lambda line: np.linalg.norm(line[2] - line[1]))
        axis = last - first
        length = np.linalg.norm(axis)
        if length < limits['minShaftCellRatio'] * cell_size or abs(axis[0]) < length * .18 or abs(axis[1]) < length * .55:
            return None
        for tip, root in ((first, last), (last, first)):
            direction = (tip - root) / length
            branches = []
            for _, a, b in lines:
                at_tip, tail = (a, b) if np.linalg.norm(a - tip) < np.linalg.norm(b - tip) else (b, a)
                delta = tail - tip
                ratio = np.linalg.norm(delta) / length
                lateral = direction[0] * delta[1] - direction[1] * delta[0]
                if (np.linalg.norm(at_tip - tip) <= length * limits['maxTipGapRatio']
                        and limits['minWingShaftRatio'] < ratio < limits['maxWingShaftRatio'] and np.dot(delta, direction) < 0):
                    branches.append(lateral / length)
            if any(item < -.04 for item in branches) and any(item > .04 for item in branches):
                return symbol_record(library, 'single_arrow', context, cell['sourceStrokeIds'])
    return None


def diameter_strokes(circles, lines, leftmost, limits):
    for circle_id, circle in sorted(circles, key=lambda pair: pair[1]['center'][0]):
        center, radius = np.asarray(circle['center']), circle['radius']
        if center[0] - radius > leftmost + radius * .35:
            continue
        for key, a, b in lines:
            delta = b - a
            length = np.linalg.norm(delta)
            if (key != circle_id and limits['minSlashRadiusRatio'] <= length / radius <= limits['maxSlashRadiusRatio']
                    and abs(delta[0]) > .12 * length):
                foot = np.dot(center - a, delta) / length**2
                if (.25 <= foot <= .75
                        and np.linalg.norm(a + foot * delta - center) <= limits['maxSlashCenterOffsetRatio'] * radius):
                    return [circle_id, key]
    return None


def value_symbols(cell, library):
    strokes = [(key, np.asarray(points)) for key, points in zip(cell['sourceStrokeIds'], cell['paths'])]
    if not strokes:
        return
    x0, y0, x1, y1 = cell['bounds']
    tolerance = max(EPSILON, min(x1 - x0, y1 - y0) * .012)
    ordered = sorted(strokes, key=lambda item: item[1][:, 0].min())
    circles = [(key, fit) for key, points in strokes if (fit := fit_circle(points, EPSILON)) and fit['closed']]
    limits = recognition_parameters(library, 'slashed_ring', VALUE_CONTEXT)
    excluded = set()
    if ids := diameter_strokes(circles, line_segments(strokes, tolerance), ordered[0][1][:, 0].min(), limits):
        if symbol := symbol_record(library, 'slashed_ring', VALUE_CONTEXT, ids):
            yield symbol
            excluded.update(ids)
    if not excluded:
        prefix = []
        right = -math.inf
        for key, points in ordered:
            if prefix and points[:, 0].min() > right + tolerance:
                break
            prefix.append((key, points))
            right = max(right, points[:, 0].max())
        if radius_letter_glyph(prefix, cell['bounds'], tolerance):
            ids = [key for key, _ in prefix]
            if symbol := symbol_record(library, 'radius_letter', VALUE_CONTEXT, ids):
                yield symbol
                excluded.update(ids)
    for key, circle in circles:
        if key in excluded:
            continue
        center, radius = np.asarray(circle['center']), circle['radius']
        ring = [(name, path) for name, path in strokes if name == key or (name not in excluded
                and np.max(np.linalg.norm(path - center, axis=1)) <= radius * .86)]
        if ring_glyphs(ring, cell['bounds'], tolerance) == 'circled_letter':
            ids = [name for name, _ in ring]
            if symbol := symbol_record(library, 'circled_letter', VALUE_CONTEXT, ids):
                yield symbol
                excluded.update(ids)


def enabled_symbol(library, geometry, context):
    for symbol in library['symbols']:
        if symbol['enabled'] and symbol['geometry'] == geometry and context in symbol['contexts']:
            return symbol
    return None


def recognition_parameters(library, geometry, context):
    symbol = enabled_symbol(library, geometry, context)
    return (symbol or {}).get('recognitionParameters', LEGACY_PARAMETERS[geometry])


def symbol_record(library, geometry, context, ids):
    symbol = enabled_symbol(library, geometry, context)
    if symbol:
        return {'symbolId': symbol['symbolId'], 'geometry': geometry, 'types': symbol['semanticCandidates'],
                'sourceStrokeIds': ids}
    return None


def render_cell(cell, excluded, height):
    paths = [np.asarray(p) for key, p in zip(cell['sourceStrokeIds'], cell['paths']) if key not in excluded]
    if not paths:
        return None
    all_points = np.concatenate(paths)
    left, bottom = all_points.min(axis=0)
    right, top = all_points.max(axis=0)
    dimension = max(top - bottom, (right - left) / 8)
    if dimension <= EPSILON:
        return None
    scale = height / dimension
    pad = 8
    resolution = (int(math.ceil((right - left) * scale)) + 2 * pad,
                  int(math.ceil((top - bottom) * scale)) + 2 * pad)
    ink = Image.new('1', resolution)
    for path in paths:
        pixels = [((x - left) * scale + pad, (top - y) * scale + pad) for x, y in path]
        if len(path) > 3 and np.linalg.norm(path[0] - path[-1]) < EPSILON:
            outline = Image.new('1', resolution)
            ImageDraw.Draw(outline).polygon(pixels, fill=1)
            ink = ImageChops.logical_xor(ink, outline)
        else:
            ImageDraw.Draw(ink).line(pixels, fill=1, width=2)
    image = np.repeat(np.where(np.asarray(ink), 0, 255).astype('uint8')[:, :, None], 3, axis=2)
    return image, {'originFrameAtPadding': [float(left), float(top)], 'pixelsPerFrameUnit': float(scale),
                   'paddingPx': pad, 'pixelYAxis': 'down'}


def parse_cell(text, role):
    if role == 'value':
        text = text.translate(DECIMAL_OCR_TRANSLATION)
        match = re.fullmatch(r'\s*(?:([⌀ØøΦφRr])\s*)?([0-9]+(?:[.,][0-9]+)?)\s*(mm|°)?\s*', text)
        if match:
            value = float(match[2].replace(',', '.'))
            if math.isfinite(value):
                prefix = {'zoneShape': 'radius'} if match[1] in ('R', 'r') else {}
                return {'value': value, **prefix,
                        **({'unit': 'deg' if match[3] == '°' else match[3]} if match[3] else {})}
    if role == 'datum' and re.fullmatch(r'[A-Z](?:-[A-Z])*', text.strip()):
        label = text.strip()
        return {'label': label, **({'members': label.split('-')} if '-' in label else {})}
    return None


def read_row(row, type_symbol, reversed_row, library, predict):
    cells = row[::-1] if reversed_row else row
    result = [{**cells[0], 'role': 'type', 'symbol': type_symbol}]
    for index, cell in enumerate(cells[1:], 1):
        role = 'value' if index == 1 else 'datum'
        recognition_cell = cell if not reversed_row else {
            **cell, 'paths': [(-np.asarray(path)).tolist() for path in cell['paths']],
        }
        symbols = list(value_symbols(recognition_cell, library)) if role == 'value' else []
        excluded = {key for symbol in symbols for key in symbol['sourceStrokeIds']}
        readings = []
        for height in (48, 76):
            crop = render_cell(recognition_cell, excluded, height)
            if crop is None:
                continue
            image, transform = crop
            transform['reversedRow'] = reversed_row
            for prediction in predict(image):
                text, score = prediction['rec_text'], float(prediction['rec_score'])
                readings.append({'text': text, 'score': score, 'transform': transform,
                                 'fields': parse_cell(text, role) if score >= .8 else None})
        result.append({**cell, 'role': role, 'symbol': symbols[0] if symbols else None, 'symbols': symbols,
                       'readings': readings})
    return result


def read_frame(layout, library, predict):
    for index, row in enumerate(layout['rows']):
        options = [read_row(row, symbol, reverse, library, predict)
                   for terminal, reverse in ((row[0], False), (row[-1], True))
                   if len(row) >= 2 and (symbol := match_symbol(terminal, TYPE_CONTEXT, library))]
        if len(options) == 2:
            # A numeric character can resemble a type glyph. Look for a unique
            # direction with a consistent numeric reading before deciding the roles.
            options = [option for option in options if len({
                json.dumps(reading['fields'], sort_keys=True)
                for reading in option[1]['readings'] if reading['fields']
            }) == 1]
        if len(options) == 1:
            layout['rows'][index] = options[0]
        else:
            layout['issues'].append('FRAME_DIRECTION_OR_TYPE_UNRESOLVED')
    return layout


def fuse_frame(layout, source_category):
    issues = set(layout.get('issues', ()))
    field_evidence = {}
    value = {}
    labels = []
    if len(layout['rows']) != 1:
        issues.add('COMPOUND_FRAME_REQUIRES_REVIEW')
    else:
        row = layout['rows'][0]
        symbol = row[0].get('symbol')
        if symbol:
            types = symbol['types']
            field_evidence['toleranceType'] = [row[0]['cellId'], *symbol.get('sourceStrokeIds', ())]
            if len(types) == 1:
                value['toleranceType'] = types[0]
            else:
                value['toleranceTypeCandidates'] = types
            source_type = SOURCE_TYPES.get(source_category)
            if source_type and source_type not in types:
                issues.add('SOURCE_SYMBOL_CONFLICT')
        else:
            issues.add('TYPE_SYMBOL_UNRESOLVED')
        for index, cell in enumerate(row[1:], 1):
            fields = [reading['fields'] for reading in cell.get('readings', []) if reading.get('fields')]
            variants = {json.dumps(field, sort_keys=True) for field in fields}
            role = cell.get('role')
            if len(variants) != 1:
                issues.add(f"{(role or 'CELL').upper()}_{'READINGS_CONFLICT' if variants else 'UNRESOLVED'}")
            elif role == 'value':
                value.update(fields[0])
                field_evidence.update({key: [cell['cellId']] for key in fields[0]})
            elif role == 'datum':
                datum = {**fields[0], 'order': index - 1}
                labels.append(datum)
                field_evidence[f"datumReferences[{len(labels) - 1}].label"] = [cell['cellId']]
            symbols = cell.get('symbols', [cell['symbol']] if cell.get('symbol') else [])
            for symbol in symbols if role == 'value' else ():
                evidence = [cell['cellId'], *symbol['sourceStrokeIds']]
                if symbol.get('geometry') == 'radius_letter':
                    value['zoneShape'] = 'radius'
                    field_evidence['zoneShape'] = evidence
                elif symbol.get('geometry') == 'circled_letter':
                    value['modifiers'] = sorted({*(value.get('modifiers') or ()), *symbol['types']})
                    field_evidence['modifiers'] = list(dict.fromkeys([*field_evidence.get('modifiers', ()), *evidence]))
                    issues.add('MODIFIER_LETTER_UNRESOLVED')
                elif symbol.get('geometry', 'slashed_ring') == 'slashed_ring':
                    value['zoneShape'] = 'diametrical'
                    field_evidence['zoneShape'] = evidence
    if labels:
        value['datumReferences'] = labels
        issues.add('DATUM_REFERENCE_UNRESOLVED')
    issues.add('STANDARD_NOT_CONFIRMED')
    issues.add('MODIFIERS_UNVERIFIED')
    if 'unit' not in value:
        issues.add('UNIT_NOT_CONFIRMED')
    unknown_fields = [field for field in ('toleranceType', 'value', 'unit') if field not in value]
    unknown_fields.extend(f'datumReferences[{index}].datumAnnotationId' for index in range(len(labels)))
    # A partial or conflicting frame is evidence for review, never directly adoptable.
    return {'normalizedValue': value, 'issues': sorted(issues), 'fieldEvidence': field_evidence, 'unknownFields': unknown_fields,
            'adoptable': False, 'confirmationStatus': 'pending'}
