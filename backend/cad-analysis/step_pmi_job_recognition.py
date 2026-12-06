"""Attach graphical PMI evidence to a CAD job for human review."""

import json
import os
import subprocess
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory


# OCR confidence is used only to limit the pending candidates shown to the reviewer.
MIN_OCR_SCORE = 0.8


def ocr_candidates(report, step_hash, job_id, annotation_ids):
    if report.get('stepSha256') != step_hash:
        return []
    candidates = {}
    for row in report['annotations']:
        annotation_id = row['annotationId']
        if annotation_id not in annotation_ids:
            continue
        frame = row.get('frameRecognition')
        if frame:
            identity = json.dumps([annotation_id, frame['symbolRevision'], frame['normalizedValue']], sort_keys=True)
            candidate_id = 'frame:' + sha256(identity.encode()).hexdigest()[:24]
            candidates[candidate_id] = {
                **frame, 'candidateId': candidate_id, 'annotationId': annotation_id, 'sourceJobId': job_id,
                'stepSha256': step_hash, 'kind': 'geometric_tolerance', 'recognitionMethod': 'VECTOR_MATCH',
                'status': 'pending',
            }
        auxiliary = row.get('symbolRecognition')
        if auxiliary:
            identity = json.dumps([annotation_id, auxiliary['symbolRevision'], auxiliary['symbols']], sort_keys=True)
            candidate_id = 'glyph:' + sha256(identity.encode()).hexdigest()[:24]
            if auxiliary['kind'] == 'surface_roughness':
                # Keep rejected reads visible even when the text generated no numeric candidate.
                auxiliary = {**auxiliary, 'readings': [
                    {'text': box['text'], 'score': box['score'], 'polygonPx': box.get('polygonPx'),
                     'rotationCcwDegrees': attempt.get('rotationCcwDegrees')}
                    for attempt in row['attempts'] for box in attempt['textBoxes'] if box['text'].strip()
                ][:32]}
            candidates[candidate_id] = {
                **auxiliary, 'candidateId': candidate_id, 'annotationId': annotation_id, 'sourceJobId': job_id,
                'stepSha256': step_hash, 'recognitionMethod': 'VECTOR_MATCH', 'status': 'pending',
            }
        for attempt in row['attempts']:
            for box in attempt['textBoxes']:
                score = box['score']
                if not MIN_OCR_SCORE <= score <= 1:
                    continue
                for match in box['semanticCandidates']:
                    value = dict(match['fields'])
                    if match['pmiCode'] == 'PMI11':
                        kind = 'surface_roughness'
                        if value.get('unit'):
                            value['unit'] = 'um'
                    else:
                        kind = 'dimensional_size'
                        value['dimensionType'] = 'diameter' if match['pmiCode'] == 'PMI02' else 'linear'
                    identity = json.dumps([annotation_id, match['ruleId'], value], sort_keys=True)
                    candidate_id = 'ocr:' + sha256(identity.encode()).hexdigest()[:24]
                    if candidate_id in candidates and candidates[candidate_id]['confidence'] >= score:
                        continue
                    candidates[candidate_id] = {
                        'candidateId': candidate_id, 'annotationId': annotation_id, 'sourceJobId': job_id,
                        'stepSha256': step_hash, 'kind': kind, 'normalizedValue': value,
                        'recognitionMethod': 'OCR', 'rawText': box['text'], 'confidence': score,
                        'rotationCcwDegrees': attempt.get('rotationCcwDegrees'), 'polygonPx': box.get('polygonPx'),
                        'ruleVersion': match['ruleVersion'], 'status': 'pending',
                    }
                    if attempt.get('method'):
                        candidates[candidate_id]['preprocessing'] = attempt['method']
    return list(candidates.values())


def recognize_job_graphics(source, pmi, job_id, on_start=None):
    annotation_ids = {row['annotationId'] for row in pmi['annotations'] if row.get('parseStatus') == 'graphic_only'}
    if not annotation_ids:
        return
    weights = os.environ.get('CAD_PMI_OCR_WEIGHTS_DIR')
    if not weights:
        pmi['graphicRecognition'] = {'status': 'not_configured'}
        return
    if on_start:
        on_start()

    try:
        from step_pmi_projection import export_step_graphics

        with TemporaryDirectory(prefix='pmi-', dir=source.parent, ignore_cleanup_errors=True) as working:
            evidence = Path(working) / 'evidence'
            report_path = Path(working) / 'ocr.json'
            projected = export_step_graphics(source, evidence)
            selected = [row['annotationId'] for row in projected
                        if row['annotationId'] in annotation_ids and row['status'] == 'available']
            if not selected:
                pmi['graphicRecognition'] = {'status': 'no_supported_graphics'}
                return
            arguments = [argument for item in selected for argument in ('--annotation', item)]
            symbol_snapshot = source.parent / 'pmi-symbol-library.json'
            if symbol_snapshot.is_file():
                arguments.extend(('--symbols', str(symbol_snapshot)))
            executable = os.environ.get('CAD_PMI_OCR_PYTHON') or sys.executable
            subprocess.run([executable, '-B', str(Path(__file__).with_name('step_pmi_ocr.py')),
                            str(evidence), weights, str(report_path), *arguments],
                           check=True, timeout=240, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            report = json.loads(report_path.read_text(encoding='utf-8'))
            if report['stepSha256'] != pmi['stepSha256']:
                raise ValueError('OCR report belongs to a different STEP')
            candidates = ocr_candidates(report, pmi['stepSha256'], job_id, annotation_ids)
            pmi['manufacturingCandidates'] = candidates
            pmi['graphicRecognition'] = {'status': 'completed', 'processedCount': len(selected),
                                         'candidateCount': len(candidates), 'models': report['models'],
                                         'symbolRevision': report.get('symbolRevision'),
                                         'frameIssues': {row['annotationId']: row['frameIssue'] for row in report['annotations']
                                                         if row.get('frameIssue')}}
    except (OSError, ValueError, KeyError, RuntimeError, ImportError, subprocess.SubprocessError) as error:
        pmi['graphicRecognition'] = {'status': 'unavailable', 'issue': type(error).__name__}
