"""Local process protocol. The interpreter and input path come from the CAD server."""

import argparse
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path

VERSION = '0.7.2'
MAX_STEP_BYTES = 64 * 1024 * 1024
MAX_REPORT_BYTES = 32 * 1024 * 1024


def recognize(quiddity, source, expected):
    with source.open('rb') as stream:
        data = stream.read(MAX_STEP_BYTES + 1)
    digest = sha256(data).hexdigest()
    if len(data) > MAX_STEP_BYTES or digest != expected:
        return {'status': 'INPUT_MISMATCH'}
    try:
        combined = quiddity.recognise_with_evidence(data)
    except quiddity.QuiddityError as error:
        return {'status': 'REFUSED', 'reason': str(error)[:2000]}
    result = combined['recognition']
    document = result['document']
    if (document['schema_version'] != 'quiddity-rust/recognition/6'
            or document['source_sha256'] != digest or document['coordinate_space'] != 'file'):
        return {'status': 'INVALID_EVIDENCE'}
    return {'status': 'SUCCESS', 'recognition': result, 'faceEvidence': combined['evidence'],
            'faceEvidenceError': combined['evidence_error']}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--health', action='store_true')
    parser.add_argument('step', type=Path, nargs='?')
    parser.add_argument('sha256', nargs='?')
    args = parser.parse_args()
    try:
        import quiddity

        if version('quiddity') != VERSION:
            payload = {'status': 'VERSION_MISMATCH'}
        elif args.health:
            payload = {'status': 'AVAILABLE'}
        elif args.step and args.sha256:
            payload = recognize(quiddity, args.step, args.sha256)
        else:
            parser.error('step and sha256 are required')
    except (ImportError, OSError):
        payload = {'status': 'UNAVAILABLE'}
    payload.update(engine='quiddity', version=VERSION)
    output = json.dumps(payload, allow_nan=False)
    if len(output) > MAX_REPORT_BYTES:
        output = json.dumps({'engine': 'quiddity', 'version': VERSION, 'status': 'REPORT_LIMIT'})
    print(output)


if __name__ == '__main__':
    main()
