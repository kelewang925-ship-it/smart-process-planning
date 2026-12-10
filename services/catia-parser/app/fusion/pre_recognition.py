"""Build and consume pinned CATIA/OCCT evidence for the development recognizer."""

import json
from collections import Counter
from pathlib import Path

from .bundle import (INPUT_MANIFEST, INPUT_PARENTS, INPUT_SCHEMA, _encode, _load_inputs,
                     _sha256, build_bundle, load_bundle)
from .identity import audit_bundle
from .unified_package import collect_catia_feature_rows
from ..recognition.native_hints import build_native_hints, hints_for_snapshot


def fuse_native_evidence(directory: Path, registry: dict, *, acquisition: dict) -> tuple[dict, dict]:
    """Bind fresh registry bytes to the CATIA responses supplied by the job runner."""
    try:
        return _fuse(directory, registry, acquisition)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise ValueError('NATIVE_FUSION_INVALID') from error


def _fuse(directory: Path, registry: dict, acquisition: dict) -> tuple[dict, dict]:
    parse, geometry = acquisition['parse'], acquisition['geometry']
    source = parse['sourceSha256']
    if acquisition['jobId'] != directory.name or parse['jobId'] == geometry['jobId']:
        raise ValueError('Acquisition scope mismatch')
    hashes = {'source.CATPart': source}
    for receipt, names in ((parse, {'input.step', 'native-model.json'}),
                           (geometry, {'native-geometry.json'})):
        if (receipt['schemaVersion'] != 'langworld.catia-acquisition/v1'
                or receipt['sourceSha256'] != source or not receipt['jobId']
                or type(receipt['attemptId']) is not int or receipt['attemptId'] < 1
                or receipt['artifacts'].keys() != names):
            raise ValueError('Acquisition receipt mismatch')
        for name, entry in receipt['artifacts'].items():
            if entry['parents'] != {'source.CATPart': source}:
                raise ValueError('Acquisition parent mismatch')
            hashes[name] = entry['sha256']
    scope = {'jobId': directory.name, 'sourceSha256': source,
             'attemptId': f"{parse['jobId']}:{parse['attemptId']}/{geometry['jobId']}:{geometry['attemptId']}"}
    registry_bytes = (directory / 'geometry-context.json').read_bytes()
    if json.loads(registry_bytes) != registry:
        raise ValueError('Geometry context differs from the in-memory registry')
    hashes['geometry-context.json'] = _sha256(registry_bytes)
    manifest = _encode({'schemaVersion': INPUT_SCHEMA, **scope, 'acquisitions': acquisition,
                        'artifacts': {name: {'sha256': hashes[name],
                                             'parents': {parent: hashes[parent] for parent in parents}}
                                      for name, parents in INPUT_PARENTS.items()}})
    with (directory / INPUT_MANIFEST).open('xb') as file:
        file.write(manifest)
    input_pin = _sha256(manifest)
    inputs, _ = _load_inputs(directory, scope, input_pin)
    output = directory / 'fusion'
    output_pin = build_bundle(directory, output, scope=scope, input_manifest_sha256=input_pin)
    fused = load_bundle(directory, output, scope=scope, input_manifest_sha256=input_pin,
                        output_manifest_sha256=output_pin)
    native_model = inputs['native-model.json']
    mappings = fused['geometry-mappings.json']
    associations = fused['pmi-associations.json']
    identity = audit_bundle(native_model, fused['semantic-model.json'], mappings)
    identity['provenance'] = {
        **scope, 'inputManifestSha256': input_pin,
        'parents': {
            'native-model.json': hashes['native-model.json'],
            'geometry-mappings.json': _sha256(_encode(mappings)),
            'semantic-model.json': _sha256(_encode(fused['semantic-model.json'])),
            'fusion-manifest.json': output_pin,
        },
    }
    identity_bytes = _encode(identity)
    (output / 'evidence-identity.json').write_bytes(identity_bytes)
    features, _ = collect_catia_feature_rows(native_model)
    # Feature-scope PMI references are insufficient to assert design-feature ownership of a face.
    # Only unique feature names carry PMI references, with no face IDs at this stage.
    names = Counter(row['id'] for row in features if row['id'])
    pmi = [{'id': row['nativeId'], 'geometryRefs': [{'feature': name} for name in row['scope']['features']
                                                   if names[name] == 1]} for row in associations['rows']]
    hints = build_native_hints({'nativeDesignFeatures': features, 'pmiAnnotations': pmi})
    hints['source']['fusionManifestSha256'] = output_pin
    hints_bytes = _encode(hints)
    (output / 'native-design-hints.json').write_bytes(hints_bytes)
    return hints_for_snapshot(hints), {
        'status': 'VERIFIED', 'inputManifestSha256': input_pin, 'manifestSha256': output_pin,
        'nativeHintsSha256': _sha256(hints_bytes), 'hintSummary': hints['summary'],
        'evidenceIdentitySha256': _sha256(identity_bytes), 'mappingSummary': mappings['summary'],
        'associationSummary': associations['summary'],
    }
