"""Recover explicitly referenced length measures that XDE could not transfer."""

import re
from collections import Counter
from math import isfinite


_STRING = rb"'(?:[^']|'')*'"
_COMMENT = rb'/\*.*?\*/'
_BOUNDARY = re.compile(rb'%s|%s|;' % (_STRING, _COMMENT), re.DOTALL)
_TOKENS = re.compile(rb'%s|%s|#\d+|[A-Z_][A-Z_0-9]*|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|\.[A-Z_]+\.|[^\s]'
                     % (_STRING, _COMMENT), re.DOTALL)
_RELEVANT = re.compile(rb'(?:_TOLERANCE|LENGTH_MEASURE|LENGTH_UNIT)\s*\(')
_HEAD = re.compile(rb'(?:\s|/\*.*?\*/)*(#\d+)\s*=', re.DOTALL)
_LENGTH_UNITS = {b'$': ('m', 1000), b'.KILO.': ('km', 1e6), b'.DECI.': ('dm', 100), b'.CENTI.': ('cm', 10),
                 b'.MILLI.': ('mm', 1), b'.MICRO.': ('µm', 0.001), b'.NANO.': ('nm', 0.000001)}
_GEOMETRIC_TYPES = {
    b'ANGULARITY_TOLERANCE': 'Angularity', b'CIRCULAR_RUNOUT_TOLERANCE': 'CircularRunout',
    b'COAXIALITY_TOLERANCE': 'Coaxiality', b'CONCENTRICITY_TOLERANCE': 'Concentricity',
    b'CYLINDRICITY_TOLERANCE': 'Cylindricity', b'FLATNESS_TOLERANCE': 'Flatness',
    b'LINE_PROFILE_TOLERANCE': 'ProfileOfLine', b'PARALLELISM_TOLERANCE': 'Parallelism',
    b'PERPENDICULARITY_TOLERANCE': 'Perpendicularity', b'POSITION_TOLERANCE': 'Position',
    b'ROUNDNESS_TOLERANCE': 'Roundness', b'STRAIGHTNESS_TOLERANCE': 'Straightness',
    b'SURFACE_PROFILE_TOLERANCE': 'ProfileOfSurface', b'SYMMETRY_TOLERANCE': 'Symmetry',
    b'TOTAL_RUNOUT_TOLERANCE': 'TotalRunout',
}


def _components(tokens):
    """Yield entity components, keeping nested arguments such as typed measures intact."""
    pos = 1 if tokens[:1] == [b'('] else 0
    while pos + 1 < len(tokens) and tokens[pos + 1] == b'(':
        name = tokens[pos]
        pos += 2
        depth = 1
        args = []
        start = pos
        while pos < len(tokens):
            token = tokens[pos]
            if token == b',' and depth == 1:
                args.append(tokens[start:pos])
                start = pos + 1
            elif token == b'(':
                depth += 1
            elif token == b')':
                depth -= 1
                if depth == 0:
                    if pos > start:
                        args.append(tokens[start:pos])
                    yield name, args
                    pos += 1
                    break
            pos += 1


def part21_statements(data):
    start = 0
    for boundary in _BOUNDARY.finditer(data):
        if boundary.group() != b';':
            continue
        yield data[start:boundary.start()]
        start = boundary.end()


def entity_statements(data):
    for statement in part21_statements(data):
        head = _HEAD.match(statement)
        if head:
            yield head[1], statement[head.end():]


def part21_tokens(statement):
    return [part.group() for part in _TOKENS.finditer(statement) if not part.group().startswith(b'/*')]


def entity_components(data, relevant, selected=()):
    for entity, statement in entity_statements(data):
        if entity in selected or relevant.search(statement):
            yield entity, dict(_components(part21_tokens(statement)))


def recover_tolerance_values(source, requested):
    """Return uniquely named tolerance records with a verifiable, explicit length unit."""
    tolerances, measures, units = {}, {}, {}
    names = Counter()
    seen_ids = Counter()
    for entity, components in entity_components(source.read_bytes(), _RELEVANT):
        seen_ids[entity] += 1
        args = components.get(b'GEOMETRIC_TOLERANCE')
        kinds = [name for name in components if name in _GEOMETRIC_TYPES]
        if args is None and len(components) == 1 and kinds:
            args = components[kinds[0]]
        if args and len(args) >= 4 and len(args[0]) == 1 and args[0][0].startswith(b"'"):
            name = args[0][0][1:-1].replace(b"''", b"'").decode('utf-8', errors='replace')
            if name in requested:
                names[name] += 1
                if (len(kinds) == 1 and _GEOMETRIC_TYPES[kinds[0]] == requested[name]
                        and len(args[2]) == 1 and args[2][0].startswith(b'#')):
                    tolerances[name] = (entity, args[2][0])
        measure = components.get(b'LENGTH_MEASURE_WITH_UNIT') or components.get(b'MEASURE_WITH_UNIT')
        if measure and len(measure) == 2 and len(measure[0]) == 4 and len(measure[1]) == 1:
            measure_type, opening, raw, closing = measure[0]
            if (measure_type, opening, closing) == (b'LENGTH_MEASURE', b'(', b')') and measure[1][0].startswith(b'#'):
                try:
                    value = float(raw)
                except ValueError:
                    continue
                if isfinite(value):
                    measures[entity] = (value, measure[1][0])
        si = components.get(b'SI_UNIT')
        if b'LENGTH_UNIT' in components and si and len(si) == 2 and len(si[0]) == 1 and si[1] == [b'.METRE.']:
            if unit := _LENGTH_UNITS.get(si[0][0]):
                units[entity] = unit
    results = {}
    for name, (entity, measure_id) in tolerances.items():
        if names[name] != 1 or seen_ids[entity] != 1 or seen_ids[measure_id] != 1 or measure_id not in measures:
            continue
        value, unit_id = measures[measure_id]
        if unit_id not in units or seen_ids[unit_id] != 1:
            continue
        symbol, factor = units[unit_id]
        if isfinite(value * factor):
            results[name] = {'value': value * factor, 'sourceEntityId': entity.decode('ascii'),
                             'magnitudeEntityId': measure_id.decode('ascii'), 'sourceValue': value,
                             'sourceUnit': symbol, 'sourceUnitEntityId': unit_id.decode('ascii')}
    return results
