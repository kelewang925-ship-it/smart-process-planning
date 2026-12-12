"""Run shadow and existing recognition on an explicit local sample manifest."""

import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
from shutil import copyfile
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter

from feature_truth import score_reviewed_truth


def measure(manifest, output, interpreter, definitions, *, published_plan=None):
    if not interpreter.is_absolute() or not interpreter.is_file():
        raise ValueError('Quiddity interpreter must be an existing absolute path')
    if len(manifest) > 1000 or len({row['id'] for row in manifest}) != len(manifest):
        raise ValueError('Expected at most 1000 samples with unique ids')
    environment = {**os.environ, 'CAD_QUIDDITY_PYTHON': str(interpreter)}
    plan_bytes = published_plan.read_bytes() if published_plan is not None else None
    plan_digest = sha256(plan_bytes).hexdigest() if plan_bytes is not None else None
    worker = Path(__file__).with_name('analyze.py')
    output.mkdir(parents=True, exist_ok=True)
    summary = []
    seen = set()
    for index, sample in enumerate(manifest):
        started = perf_counter()
        row = {'sampleId': sample['id'], 'partType': sample.get('partType'), 'provenance': sample['provenance']}
        summary.append(row)
        if sample['provenance'] not in {'factory', 'historical', 'public', 'synthetic'}:
            raise ValueError('Invalid sample provenance')
        source = Path(sample['step'])
        with TemporaryDirectory(prefix='job-', dir=output) as temporary:
            job = Path(temporary)
            result = job / 'result.json'
            try:
                if source.stat().st_size > 64 * 1024 * 1024:
                    raise ValueError('MODEL_LIMIT')
                copyfile(source, job / 'input.step')
                digest = sha256((job / 'input.step').read_bytes()).hexdigest()
                row['stepSha256'] = digest
                if sample.get('sha256', digest) != digest:
                    raise ValueError('INPUT_MISMATCH')
                if digest in seen:
                    raise ValueError('DUPLICATE_INPUT')
                seen.add(digest)
                if definitions:
                    copyfile(definitions, job / 'feature-definitions.json')
                if plan_bytes is not None:
                    (job / 'published-feature-plan.json').write_bytes(plan_bytes)
                with (output / f'{index:03}.log').open('wb') as log:
                    subprocess.run([sys.executable, '-B', str(worker), str(job), 'STEP', '--measure-features'], env=environment,
                                   stdout=log, stderr=subprocess.STDOUT, timeout=185, check=True)
                parsed = json.loads(result.read_bytes())
                fusion = parsed.get('featureFusion', {})
                shadow = fusion.get('quiddity', {})
                if plan_digest is not None:
                    dynamic = parsed.get('manufacturingPlan', {}).get('dynamic', {})
                    if dynamic.get('definitionSnapshotHash') != plan_digest:
                        raise ValueError('PUBLISHED_PLAN_RESULT_MISMATCH')
                    row['publishedRecognition'] = {
                        'definitionSnapshotHash': plan_digest,
                        'engineReady': dynamic['engineReady'],
                        'worker': dynamic.get('worker'),
                        'executions': dict(Counter(item['status'] for item in dynamic['executions'])),
                        'reviewRequired': dynamic['reviewRequired'],
                        'cleanupFailed': dynamic.get('cleanupFailed', False),
                    }
                row.update(status=shadow.get('status'), protocols=parsed['pmi'].get('stepSchemas'),
                           existingFeatures=sum(bool(feature.get('definition', {}).get('code') or feature.get('code'))
                                                for feature in parsed['features']),
                           canonicalFaces=len(parsed['geometry']),
                           externalRecords=len(shadow.get('raw', {}).get('recognition', {}).get('document', {}).get('records', [])),
                           candidateCodes=sorted({code for diff in shadow.get('differences', []) for code in diff.get('candidateCodes', [])}),
                           categories=dict(Counter(diff['category'] for diff in shadow.get('differences', []))),
                           mappings=dict(Counter(item['status'] for item in shadow.get('mappings', {}).values())),
                           uncoveredFaces=len(fusion.get('uncoveredGeometryIds', [])),
                           shadowMs=shadow.get('elapsedMs'))
                if shadow.get('status') == 'TIMEOUT':
                    row.update(timeoutStage='QUIDDITY', timeoutSeconds=shadow['timeoutSeconds'])
                copyfile(result, output / f'{index:03}.json')
                try:
                    truth_metrics = score_reviewed_truth(sample.get('groundTruth'), parsed)
                except (ValueError, KeyError, TypeError, AttributeError) as error:
                    row['truthStatus'] = str(error) if isinstance(error, ValueError) else 'INVALID_TRUTH_LABELS'
                else:
                    if truth_metrics is not None:
                        row['truthMetrics'] = truth_metrics
            except subprocess.CalledProcessError:
                row.update(status='EXISTING_FAILED', reason='See local job log')
            except subprocess.TimeoutExpired as error:
                row.update(status='TIMEOUT', timeoutStage='ANALYSIS', timeoutSeconds=error.timeout)
            except (OSError, ValueError) as error:
                row.update(status='FAILED', reason=type(error).__name__ if isinstance(error, OSError) else str(error))
        row['elapsedMs'] = round((perf_counter() - started) * 1000)
        (output / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path, help='JSON rows with id, provenance, step, optional partType and sha256')
    parser.add_argument('output', type=Path, help='Private local directory for reports and logs')
    parser.add_argument('--quiddity-python', type=Path, required=True)
    parser.add_argument('--definitions', type=Path, required=True)
    parser.add_argument('--published-plan', type=Path, help='Frozen published plan to replay for every local sample')
    args = parser.parse_args()
    measure(json.loads(args.manifest.read_text(encoding='utf-8-sig')), args.output, args.quiddity_python,
            args.definitions, published_plan=args.published_plan)
