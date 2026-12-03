"""Build bounded text evidence for the CAD job's graphical PMI candidates."""

import json
import os
import re
import sys
from pathlib import Path

from step_pmi_rules import RuleSet


def recognize(folder, output, weights, annotation_ids):
    pmi = json.loads((folder / 'result.json').read_text(encoding='utf-8'))['pmi']
    selected = set(annotation_ids)
    annotations = [row for row in pmi['annotations'] if row['annotationId'] in selected]
    rules = RuleSet.load()
    rows = []
    for row in annotations:
        presentation = row.get('presentation') or {}
        category = (presentation.get('sourceCategory') or '').strip().lower()
        item = {'annotationId': row['annotationId'], 'category': category, 'texts': []}
        rows.append(item)

        def add(text, source, **trace):
            if not isinstance(text, str) or not text.strip() or len(text) > 120 or text.strip().lower() == category:
                return
            if source == 'source_text' and re.fullmatch(r'(?:[^\W\d_]| )+\.\d+|PMI#?\d+', text.strip(), re.IGNORECASE):
                return
            if any(entry['text'] == text.strip() and entry['source'] == source for entry in item['texts']):
                return
            item['texts'].append({'id': f"E{len(item['texts']) + 1}", 'text': text.strip(), 'source': source,
                                  **trace, 'matches': rules.match(text, category)})

        add(presentation.get('name'), 'source_text')
        add(row.get('semanticName'), 'source_text')

    report = {'stepSha256': pmi['stepSha256'], 'rows': rows, 'ocrStatus': 'not_configured'}
    legacy = [row['annotationId'] for row in annotations
              if (row.get('source') or {}).get('adapterId') == 'step-legacy-graphic']
    # Persist the source-text evidence before starting the optional CPU OCR pass.
    output.write_text(json.dumps(report, ensure_ascii=False), encoding='utf-8')
    if not legacy:
        return
    try:
        from step_pmi_projection import export_step_graphics

        projection = output.parent / 'projection'
        projected = export_step_graphics(folder / 'input.step', projection, legacy)
        summary = json.loads((projection / 'summary.json').read_text(encoding='utf-8'))
        if summary['stepSha256'] != pmi['stepSha256']:
            raise ValueError('STEP evidence changed')
        by_id = {item['annotationId']: item for item in projected}
        for row in rows:
            item = by_id.get(row['annotationId'])
            if item:
                details = json.loads((projection / item['directory'] / 'projection.json').read_text(encoding='utf-8'))
                row['projection'] = {**item, 'image': details.get('image')}
        write_report(output, report)
        if weights:
            add_ocr(report, projection, weights, legacy, rules)
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        report['ocrStatus'] = 'unavailable'
        report['ocrIssue'] = type(error).__name__
    write_report(output, report)


def add_ocr(report, projection, weights, legacy, rules):
    from step_pmi_ocr import run_ocr

    ocr = run_ocr(projection, Path(weights), legacy)
    if ocr['stepSha256'] != report['stepSha256']:
        raise ValueError('STEP evidence changed')
    report['ocrStatus'] = 'completed'
    report['ocrModels'] = ocr['models']
    by_id = {row['annotationId']: row for row in ocr['annotations']}
    for row in report['rows']:
        ocr_row = by_id.get(row['annotationId'])
        if not ocr_row:
            continue
        row['ocrIssue'] = ocr_row.get('issue')
        texts = row['texts']
        for attempt in ocr_row['attempts']:
            boxes = [box for box in attempt['textBoxes'][:8] if 0 < len(box['text'].strip()) <= 120]
            for start in range(len(boxes)):
                for end in range(start + 1, min(len(boxes), start + 3) + 1):
                    span = boxes[start:end]
                    text = ' '.join(box['text'].strip() for box in span)
                    if len(text) > 120 or any(entry['text'] == text and entry['source'] == 'ocr' for entry in texts):
                        continue
                    matches = rules.match(text, row['category'])
                    if end == start + 1 or matches:
                        texts.append({'id': f'E{len(texts) + 1}', 'text': text, 'source': 'ocr', 'matches': matches,
                                      'rotation': attempt['rotationCcwDegrees'],
                                      'boxes': [{key: box[key] for key in ('text', 'score', 'polygonPx')} for box in span]})


def write_report(output, report):
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, allow_nan=False), encoding='utf-8')
    temporary.replace(output)


def worker_path(value):
    path = Path(value).absolute()
    if os.name != 'nt' or str(path).startswith('\\\\?\\'):
        return path
    if str(path).startswith('\\\\'):
        return Path('\\\\?\\UNC\\' + str(path)[2:])
    return Path('\\\\?\\' + str(path))


if __name__ == '__main__':
    recognize(worker_path(sys.argv[1]), worker_path(sys.argv[2]), worker_path(sys.argv[3]) if sys.argv[3] else None, sys.argv[4:])
