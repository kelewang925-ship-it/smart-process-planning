"""Run a local OCR baseline on the annotation images from step_pmi_projection."""

import argparse
import json
import os
import re
from hashlib import file_digest
from importlib import import_module
from pathlib import Path
from tempfile import gettempdir
from time import perf_counter
from unittest.mock import patch

from step_pmi_rules import RuleSet


_MODELS = {'detection': 'PP-OCRv5_mobile_det', 'recognition': 'PP-OCRv5_mobile_rec'}


def load_paddle():
    # Paddle checks the profile, then writes to a cache subdirectory that may be restricted.
    profile = os.path.expanduser('~')
    original_access = os.access

    def cache_access(path, mode, *args, **kwargs):
        if path == profile and mode == os.W_OK:
            return False
        return original_access(path, mode, *args, **kwargs)

    # Use Paddle's temporary-directory fallback during this import only.
    with patch('os.access', new=cache_access):
        return import_module('paddle')


def model_manifest(root):
    manifest = {}
    for role, model_name in _MODELS.items():
        folder = root / f'{model_name}_infer'
        hashes = {}
        for name in ('inference.json', 'inference.pdiparams', 'inference.yml'):
            with (folder / name).open('rb') as stream:
                hashes[name] = file_digest(stream, 'sha256').hexdigest()
        manifest[role] = {'name': model_name, 'sha256': hashes}
    return manifest


def original_polygon(polygon, turns, width, height):
    if turns == 1:
        return [[width - 1 - y, x] for x, y in polygon]
    if turns == 2:
        return [[width - 1 - x, height - 1 - y] for x, y in polygon]
    if turns == 3:
        return [[y, height - 1 - x] for x, y in polygon]
    return [list(point) for point in polygon]


def roughness_text_view(image, cv2, np):
    """Isolate and fill the outlined glyphs of a detached roughness label."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    _, labels, stats, _ = cv2.connectedComponentsWithStats((gray < 160).astype('uint8'), 8)
    if not 4 <= len(stats) <= 40:
        return None
    components = sorted(range(1, len(stats)), key=lambda i: int(stats[i, 2]) * int(stats[i, 3]), reverse=True)
    symbol, *glyphs = components
    sx, sy, sw, sh, _ = stats[symbol]
    if sw < gray.shape[1] * 0.7 or sh < gray.shape[0] * 0.7:
        return None

    glyph_mask = np.uint8((labels > 0) & (labels != symbol))
    x, y, width, height = cv2.boundingRect(glyph_mask)
    if min(width, height) < 12:
        return None
    contours = []
    for component in glyphs:
        outer, _ = cv2.findContours(np.uint8(labels == component), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contours.append(max(outer, key=cv2.contourArea))
    solid = np.zeros_like(gray)
    for index, contour in enumerate(contours):
        point = tuple(map(float, contour[0, 0]))
        nesting = sum(cv2.pointPolygonTest(parent, point, False) > 0 for parent in contours[:index])
        cv2.drawContours(solid, [contour], -1, 255 if nesting % 2 == 0 else 0, cv2.FILLED)
    crop = cv2.copyMakeBorder(solid[y:y + height, x:x + width], 25, 25, 25, 25, cv2.BORDER_CONSTANT, value=0)
    view = cv2.cvtColor(255 - crop, cv2.COLOR_GRAY2BGR)
    # Start with the roughness symbol below the baseline. The reverse is checked too.
    if height > width:
        clockwise = sx + sw / 2 > x + width / 2
        view = cv2.rotate(view, cv2.ROTATE_90_CLOCKWISE if clockwise else cv2.ROTATE_90_COUNTERCLOCKWISE)
        degrees = 270 if clockwise else 90
    else:
        inverted = sy + sh / 2 < y + height / 2
        view = cv2.rotate(view, cv2.ROTATE_180) if inverted else view
        degrees = 180 if inverted else 0
    return view, degrees, [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]


def read_auxiliary_symbol(presentation, category, library, predict, np):
    from step_pmi_frame import parse_cell, render_cell, symbol_record
    from step_pmi_glyphs import datum_box, surface_texture_geometry
    from step_pmi_projection import project

    projection, paths = project(presentation, .01)
    if projection['status'] != 'available' or len(paths) > 64:
        return None
    ids = presentation['curveEntityIds']
    if len(ids) != len(paths):
        return None
    strokes = [(key, path[:, :2]) for key, path in zip(ids, paths)]
    if category == 'surface roughness':
        recognized = [symbol_record(library, glyph, 'surface_texture', refs)
                      for glyph, refs in surface_texture_geometry(strokes)]
        matches = [item for item in recognized if item]
        if matches:
            return {'kind': 'surface_roughness', 'symbols': matches, 'normalizedValue': {},
                    'issues': ['SURFACE_TEXTURE_INTERPRETATION_UNCONFIRMED'], 'projection': projection}
    elif category == 'datum' and (frame := datum_box(strokes)):
        boundary, glyphs = frame
        symbol = symbol_record(library, 'datum_frame', 'datum', [boundary])
        if not symbol:
            return None
        ids, paths = zip(*glyphs)
        region = {'sourceStrokeIds': list(ids), 'paths': [path.tolist() for path in paths]}
        rendered = render_cell(region, [], 64)
        reads = []
        if rendered:
            image, transform = rendered
            views = [np.ascontiguousarray(np.rot90(image, turns)) for turns in range(4)]
            for turns, row in enumerate(predict(views)):
                text, score = row['rec_text'], float(row['rec_score'])
                fields = parse_cell(text, 'datum') if score >= .90 and re.fullmatch(r'[A-Z]', text) else None
                reads.append({'text': text, 'score': score, 'fields': fields, 'rotationCcwDegrees': turns * 90,
                              'transform': transform})
        labels = {read['fields']['label'] for read in reads if read['fields']}
        issues = ['DATUM_REFERENCE_UNRESOLVED']
        if len(labels) > 1:
            issues.append('DATUM_LABEL_CONFLICT')
        elif not labels:
            issues.append('DATUM_LABEL_UNRESOLVED')
        return {'kind': 'datum', 'symbols': [symbol], 'labelStrokeIds': list(ids), 'readings': reads,
                'normalizedValue': {'label': next(iter(labels))} if len(labels) == 1 else {},
                'issues': issues, 'projection': projection}
    return None


def run_ocr(evidence_dir, weights_dir, annotation_ids=(), rules_path=None, symbols_path=None):
    models = model_manifest(weights_dir)
    rules = RuleSet.load(rules_path)
    summary = json.loads((evidence_dir / 'summary.json').read_text(encoding='utf-8'))
    rows = [row for row in summary['annotations'] if not annotation_ids or row['annotationId'] in annotation_ids]
    if set(annotation_ids) - {row['annotationId'] for row in rows}:
        raise ValueError('Requested OCR annotation is missing from the evidence summary')
    for row in rows:
        if not re.fullmatch(r'[0-9]+', row['directory']) or row['annotationId'] != f"PMI:#{row['directory']}":
            raise ValueError('Invalid annotation directory')
    os.environ['PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK'] = 'True'
    os.environ['DISABLE_MODEL_SOURCE_CHECK'] = 'True'
    os.environ.setdefault('PADDLE_PDX_CACHE_HOME', str(Path(gettempdir()) / 'smart-process-pmi-paddlex'))

    import cv2
    import numpy as np

    paddle = load_paddle()
    import paddleocr
    from step_pmi_frame import FRAME_CATEGORIES, find_frame, fuse_frame, load_symbols, read_frame
    from step_pmi_projection import project

    symbols = load_symbols(symbols_path)
    text_reader = None

    def predict_cell(image):
        nonlocal text_reader
        if text_reader is None:
            text_reader = paddleocr.TextRecognition(
                model_name=_MODELS['recognition'], model_dir=str(weights_dir / f"{_MODELS['recognition']}_infer"),
                device='cpu', enable_mkldnn=False, cpu_threads=2,
            )
        return text_reader.predict(image)

    start = perf_counter()
    reader = paddleocr.PaddleOCR(
        device='cpu', enable_mkldnn=False, cpu_threads=2,
        text_detection_model_name=_MODELS['detection'],
        text_detection_model_dir=str(weights_dir / f"{_MODELS['detection']}_infer"),
        text_recognition_model_name=_MODELS['recognition'],
        text_recognition_model_dir=str(weights_dir / f"{_MODELS['recognition']}_infer"),
        use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=False,
    )
    report = {'stepSha256': summary['stepSha256'], 'device': 'cpu', 'models': models,
              'paddleocrVersion': paddleocr.__version__, 'paddleVersion': paddle.__version__,
              'opencvVersion': cv2.__version__, 'symbolRevision': symbols['revision'],
              'startupSeconds': perf_counter() - start, 'annotations': []}
    rotations = (None, cv2.ROTATE_90_COUNTERCLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_CLOCKWISE)
    for row in rows:
        item = {'annotationId': row['annotationId'], 'channel': 'ocr', 'confirmationStatus': 'pending', 'attempts': []}
        report['annotations'].append(item)
        if row['status'] != 'available':
            item.update(status='needs_review', issue=row['issue'])
            continue
        folder = evidence_dir / row['directory']
        source = json.loads((folder / 'source-reference.json').read_text(encoding='utf-8'))
        if source['annotationId'] != row['annotationId'] or source['stepSha256'] != summary['stepSha256']:
            raise ValueError('Annotation evidence does not match the source summary')
        category = source['presentation']['sourceCategory']
        if category in ('datum', 'surface roughness'):
            try:
                auxiliary = read_auxiliary_symbol(source['presentation'], category, symbols, predict_cell, np)
                if auxiliary:
                    item['symbolRecognition'] = {**auxiliary, 'symbolRevision': symbols['revision'], 'adoptable': False}
                if auxiliary and category == 'datum':
                    item['status'] = 'needs_review'
                    continue
            except (ArithmeticError, KeyError, OSError, RuntimeError, ValueError) as error:
                item['symbolIssue'] = type(error).__name__
        if category in FRAME_CATEGORIES:
            try:
                start = perf_counter()
                presentation = source['presentation']
                projection, paths = project(presentation, .01)
                layout = find_frame(paths, presentation['curveEntityIds']) if projection['status'] == 'available' else None
                if layout:
                    read_frame(layout, symbols, predict_cell)
                    for cell in (cell for row in layout['rows'] for cell in row):
                        cell.pop('paths')
                    item['frameRecognition'] = {**fuse_frame(layout, category), 'layout': layout,
                                                'projection': projection, 'symbolRevision': symbols['revision'],
                                                'elapsedSeconds': perf_counter() - start}
                    item['status'] = 'needs_review'
                    continue
                item['frameIssue'] = projection.get('issue') or 'FRAME_BOUNDARIES_UNRESOLVED'
            except (ArithmeticError, KeyError, OSError, RuntimeError, ValueError) as error:
                item['frameIssue'] = type(error).__name__
        image_path = folder / 'ocr-input.png'
        image_bytes = image_path.read_bytes() if image_path.is_file() else b''
        image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR) if image_bytes else None
        if image is None:
            item.update(status='needs_review', issue='IMAGE_UNREADABLE')
            continue
        if category == 'surface roughness':
            roughness_view = roughness_text_view(image, cv2, np)
            if roughness_view:
                start = perf_counter()
                view, degrees, polygon = roughness_view
                attempts = [{'rotationCcwDegrees': angle, 'textBoxes': [], 'method': 'roughness_glyphs'}
                            for angle in (degrees, (degrees + 180) % 360)]
                try:
                    views = [view, cv2.rotate(view, cv2.ROTATE_180)]
                    for attempt, result in zip(attempts, predict_cell(views), strict=True):
                        text, score = result['rec_text'], float(result['rec_score'])
                        if score >= 0.9 and re.fullmatch(r'\d+[.,]\d+', text):
                            candidates = rules.match(text, category)
                            if candidates:
                                attempt['textBoxes'].append({'text': text, 'score': score, 'polygonPx': polygon,
                                                             'semanticCandidates': candidates})
                except (RuntimeError, OSError, KeyError, ValueError) as error:
                    for attempt in attempts:
                        attempt['issue'] = type(error).__name__
                elapsed = perf_counter() - start
                for attempt in attempts:
                    attempt['elapsedSeconds'] = elapsed / len(attempts)
                item['attempts'].extend(attempts)
                if any(attempt['textBoxes'] for attempt in attempts):
                    item['status'] = 'needs_review'
                    continue
        height, width = image.shape[:2]
        for turns, rotation in enumerate(rotations):
            start = perf_counter()
            view = image if rotation is None else cv2.rotate(image, rotation)
            attempt = {'rotationCcwDegrees': turns * 90, 'textBoxes': []}
            try:
                for result in reader.predict(view, text_rec_score_thresh=0):
                    for text, score, poly in zip(result['rec_texts'], result['rec_scores'], result['rec_polys'], strict=True):
                        attempt['textBoxes'].append({'text': text, 'score': float(score),
                                                     'polygonPx': original_polygon(poly.tolist(), turns, width, height),
                                                     'semanticCandidates': rules.match(text, category)})
            except (RuntimeError, OSError, KeyError, ValueError) as error:
                attempt['issue'] = type(error).__name__
            attempt['elapsedSeconds'] = perf_counter() - start
            item['attempts'].append(attempt)
        item['status'] = 'needs_review'
        if not any(box['text'].strip() for attempt in item['attempts'] for box in attempt['textBoxes']):
            item['issue'] = 'NO_TEXT_RESULT'
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence_dir', type=Path)
    parser.add_argument('weights_dir', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--annotation', action='append', default=[])
    parser.add_argument('--rules', type=Path)
    parser.add_argument('--symbols', type=Path)
    args = parser.parse_args()
    result = run_ocr(args.evidence_dir, args.weights_dir, args.annotation, args.rules, args.symbols)
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, ensure_ascii=False, allow_nan=False, indent=2)
