"""Inspect PMI source evidence without treating presentation names as manufacturing values."""

import argparse
import json
import re
from collections import Counter, defaultdict, deque
from hashlib import sha256
from pathlib import Path

from step_tolerance_values import entity_components, part21_statements, part21_tokens


_LITERALS = {b'TEXT_LITERAL', b'TEXT_LITERAL_WITH_ASSOCIATED_CURVES'}
_OCCURRENCES = {b'ANNOTATION_OCCURRENCE', b'ANNOTATION_TEXT_OCCURRENCE'}
_ENTITY_NAME = (
    rb'DIMENSIONAL_(?:SIZE|LOCATION)\w*|PLUS_MINUS_TOLERANCE|\w*GEOMETRIC_TOLERANCE\w*|'
    rb'\w+_TOLERANCE|DATUM\w*|DRAUGHTING_CALLOUT\w*|DRAUGHTING_MODEL\w*|'
    rb'TEXT_LITERAL\w*|ANNOTATION_\w*|TESSELLATED_ANNOTATION_OCCURRENCE|'
    rb'GEOMETRIC_ITEM_SPECIFIC_USAGE|GEOMETRIC_CURVE_SET|POLYLINE|SURFACE_TEXTURE\w*|'
    rb'GLOBAL_UNIT_ASSIGNED_CONTEXT|(?:LENGTH|PLANE_ANGLE)_UNIT|CAMERA_MODEL\w*'
)
_NAME = re.compile(rb'(?:' + _ENTITY_NAME + rb')\Z')
_RELEVANT = re.compile(rb'\b(?:' + _ENTITY_NAME + rb')\s*\(')
_ID = re.compile(rb'#\d+\Z')
_ESCAPE = re.compile(rb"\\\\|''|\\X([24])\\([0-9a-fA-F]+)\\X0\\|\\X\\([0-9a-fA-F]{2})|\\")


def step_string(token):
    raw = token[1:-1]
    parts = []
    start = 0
    try:
        for match in _ESCAPE.finditer(raw):
            parts.append(raw[start:match.start()].decode('utf-8'))
            if match[1]:
                encoding = 'utf-16-be' if match[1] == b'2' else 'utf-32-be'
                parts.append(bytes.fromhex(match[2].decode('ascii')).decode(encoding))
            elif match[3]:
                parts.append(chr(int(match[3], 16)))
            elif match[0] == b'\\':
                raise ValueError('Unsupported STEP escape')
            else:
                parts.append(match[0][:1].decode('ascii'))
            start = match.end()
        parts.append(raw[start:].decode('utf-8'))
        decoded = ''.join(parts)
    except (UnicodeError, ValueError):
        decoded = None
    return {'raw': token.decode('latin-1'), 'decoded': decoded}


def references(args):
    return [token.decode('ascii') for group in args for token in group if _ID.fullmatch(token)]


def file_schemas(data):
    for statement in part21_statements(data):
        tokens = part21_tokens(statement)
        if tokens[:1] == [b'DATA']:
            break
        if tokens[:2] == [b'FILE_SCHEMA', b'(']:
            return [step_string(token) for token in tokens[2:] if token.startswith(b"'")]
    return []


def text_paths(records):
    parents = defaultdict(list)
    roots = set()
    for entity, parts in records.items():
        if b'DRAUGHTING_CALLOUT' in parts:
            roots.add(entity)
            for child in references(parts[b'DRAUGHTING_CALLOUT'][1:2]):
                parents[child].append(entity)
        if parts.keys() & _OCCURRENCES:
            explicit = b'ANNOTATION_TEXT_OCCURRENCE' in parts
            args = parts.get(b'STYLED_ITEM', parts.get(b'ANNOTATION_TEXT_OCCURRENCE', []))
            target = references(args[-1:])
            if target and records.get(target[0], {}).keys() & _LITERALS:
                parents[target[0]].append(entity)
                if explicit:
                    roots.add(entity)
    for entity, parts in records.items():
        for kind in sorted(parts.keys() & _LITERALS):
            # Complex instances keep the inherited name in REPRESENTATION_ITEM.
            index = 0 if b'REPRESENTATION_ITEM' in parts else 1
            literal = parts[kind][index:index + 1]
            if not literal or len(literal[0]) != 1 or not literal[0][0].startswith(b"'"):
                continue
            paths = {}
            queue = deque([(entity, [entity])])
            while queue:
                current, path = queue.popleft()
                if current in paths:
                    continue
                paths[current] = path
                queue.extend((parent, [parent, *path]) for parent in parents[current] if parent not in paths)
            linked = (paths.keys() & roots) - {entity}
            # A callout gives the enclosing annotation; retain standalone occurrences too.
            linked -= {path[-2] for root in linked if len(path := paths[root]) > 2}
            yield {'sourceEntityId': entity, 'entityType': kind.decode('ascii'), 'source': 'step_text_literal',
                   'text': step_string(literal[0][0]), 'referenceIds': references(parts[kind]),
                   'referencePaths': [paths[root] for root in sorted(linked)]}


def audit_step(data, selected_ids=()):
    records, selected, counts = {}, {}, Counter()
    ids = {entity.encode('ascii') for entity in selected_ids}
    tracked = _LITERALS | _OCCURRENCES | {b'DRAUGHTING_CALLOUT'}
    for raw_id, parts in entity_components(data, _RELEVANT, ids):
        entity = raw_id.decode('ascii')
        counts.update(kind.decode('ascii') for kind in parts if _NAME.fullmatch(kind))
        if raw_id in ids:
            selected[entity] = {kind.decode('ascii'): {
                'referenceIds': references(args),
                'argumentTokens': [[token.decode('latin-1') for token in group] for group in args],
                'strings': [step_string(token) for group in args for token in group if token.startswith(b"'")]}
                for kind, args in parts.items()}
        if parts.keys() & tracked:
            # Repeated IDs do not establish valid evidence paths.
            records[entity] = parts if entity not in records else {}
    return {'stepSha256': sha256(data).hexdigest(), 'stepSchemas': file_schemas(data),
            'entityCounts': dict(sorted(counts.items())),
            'selectedEntities': selected, 'textEvidence': list(text_paths(records))}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--entity', action='append', default=[])
    args = parser.parse_args()
    print(json.dumps(audit_step(args.source.read_bytes(), args.entity), indent=2))
