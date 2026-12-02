"""Run a local OCR baseline on the annotation images from step_pmi_projection."""

import argparse
import json
import os
import re
from hashlib import file_digest
from pathlib import Path
from time import perf_counter

from step_pmi_rules import RuleSet


_MODELS = {'detection': 'PP-OCRv5_mobile_det', 'recognition': 'PP-OCRv5_mobile_rec'}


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


def run_ocr(evidence_dir, weights_dir, annotation_ids=(), rules_path=None):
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

    import cv2
    import numpy as np
    import paddle
    import paddleocr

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
              'opencvVersion': cv2.__version__, 'startupSeconds': perf_counter() - start, 'annotations': []}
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
        image_path = folder / 'ocr-input.png'
        image_bytes = image_path.read_bytes() if image_path.is_file() else b''
        image = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR) if image_bytes else None
        if image is None:
            item.update(status='needs_review', issue='IMAGE_UNREADABLE')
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
    args = parser.parse_args()
    result = run_ocr(args.evidence_dir, args.weights_dir, args.annotation, args.rules)
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(result, stream, ensure_ascii=False, allow_nan=False, indent=2)
