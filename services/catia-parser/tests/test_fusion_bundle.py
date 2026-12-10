import hashlib
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.fusion.bundle import build_bundle, load_bundle  # noqa: E402


def write(root, name, value):
    data = value if isinstance(value, bytes) else json.dumps(value).encode()
    (root / name).write_bytes(data)
    return hashlib.sha256(data).hexdigest()


@pytest.fixture
def inputs(tmp_path):
    source = write(tmp_path, "source.CATPart", b"catpart")
    step = write(tmp_path, "input.step", b"step")
    model = write(tmp_path, "native-model.json", {"schemaVersion": "langworld.catia-native-model/v1",
                                                "source": {"sha256": source}, "pmi": {"annotations": []}})
    native = write(tmp_path, "native-geometry.json", {"schemaVersion": "langworld.native-geometry/v1",
                                                      "source": {"sha256": source}, "faces": []})
    registry = write(tmp_path, "geometry-context.json", {"schemaVersion": "langworld.geometry-context/v1",
                                                        "source": {"job": "job-1", "stepSha256": step}, "faces": []})
    scope = {"jobId": "job-1", "attemptId": "actual-attempt", "sourceSha256": source}
    manifest = {"schemaVersion": "langworld.fusion-inputs/v1", **scope, "artifacts": {
        "source.CATPart": {"sha256": source, "parents": {}},
        "input.step": {"sha256": step, "parents": {"source.CATPart": source}},
        "native-model.json": {"sha256": model, "parents": {"source.CATPart": source}},
        "native-geometry.json": {"sha256": native, "parents": {"source.CATPart": source}},
        "geometry-context.json": {"sha256": registry, "parents": {"input.step": step}},
    }}
    return tmp_path, scope, manifest


def build(root, scope, manifest):
    pin = write(root, "fusion-inputs.json", manifest)
    output = root / "fusion"
    published = build_bundle(root, output, scope=scope, input_manifest_sha256=pin)
    return output, pin, published


def test_round_trip_validates_job_attempt_source_and_actual_parent_bytes(inputs):
    root, scope, manifest = inputs
    output, pin, published = build(root, scope, manifest)
    result = load_bundle(root, output, scope=scope, input_manifest_sha256=pin,
                         output_manifest_sha256=published)
    assert set(result) == {"geometry-mappings.json", "pmi-associations.json", "semantic-model.json"}
    association = result["pmi-associations.json"]["provenance"]
    assert association["attemptId"] == scope["attemptId"]
    assert association["parents"]["geometry-mappings.json"] == hashlib.sha256(
        (output / "geometry-mappings.json").read_bytes()).hexdigest()


@pytest.mark.parametrize("field", ["jobId", "attemptId", "sourceSha256"])
def test_foreign_registration_is_rejected_even_when_its_bytes_are_pinned(inputs, field):
    root, scope, manifest = inputs
    manifest[field] = "foreign"
    with pytest.raises(ValueError, match=field):
        build(root, scope, manifest)
    assert not (root / "fusion").exists()


def test_changed_source_or_mixed_registry_is_rejected_before_build(inputs):
    root, scope, manifest = inputs
    write(root, "source.CATPart", b"other-catpart")
    with pytest.raises(ValueError, match="source.CATPart"):
        build(root, scope, manifest)
    write(root, "source.CATPart", b"catpart")
    registry = {"schemaVersion": "langworld.geometry-context/v1",
                "source": {"job": "job-1", "stepSha256": "a" * 64}, "faces": []}
    manifest["artifacts"]["geometry-context.json"]["sha256"] = write(root, "geometry-context.json", registry)
    with pytest.raises(ValueError, match="stepSha256"):
        build(root, scope, manifest)


def test_input_parent_must_be_the_registered_source_hash(inputs):
    root, scope, manifest = inputs
    manifest["artifacts"]["input.step"]["parents"]["source.CATPart"] = "a" * 64
    with pytest.raises(ValueError, match="input.step: registered parent"):
        build(root, scope, manifest)


def test_changed_derived_bytes_and_rehashed_wrong_parent_are_rejected(inputs):
    root, scope, manifest = inputs
    output, pin, published = build(root, scope, manifest)
    association = json.loads((output / "pmi-associations.json").read_bytes())
    association["provenance"]["parents"]["geometry-mappings.json"] = "b" * 64
    new_hash = write(output, "pmi-associations.json", association)
    with pytest.raises(ValueError, match="pmi-associations.json"):
        load_bundle(root, output, scope=scope, input_manifest_sha256=pin, output_manifest_sha256=published)
    forged = json.loads((output / "fusion-manifest.json").read_bytes())
    forged["artifacts"]["pmi-associations.json"]["sha256"] = new_hash
    repinned = write(output, "fusion-manifest.json", forged)
    with pytest.raises(ValueError, match="parent"):
        load_bundle(root, output, scope=scope, input_manifest_sha256=pin, output_manifest_sha256=repinned)


@pytest.mark.parametrize('tamper', [None, 'job', 'source', 'parent', 'geometry'])
def test_pre_recognition_registers_acquisitions_and_only_exposes_category_hints(inputs, tamper):
    from app.fusion.pre_recognition import fuse_native_evidence

    root, scope, manifest = inputs
    job = root / scope['jobId']
    job.mkdir()
    for path in root.glob('*.*'):
        path.rename(job / path.name)
    model = json.loads((job / 'native-model.json').read_bytes())
    model['designData'] = {'featureTree': {'bodies': [{'shapes': [{'name': 'Pocket.1', 'kind': 'pocket'}]}]}}
    manifest['artifacts']['native-model.json']['sha256'] = write(job, 'native-model.json', model)

    def receipt(job_id, *names):
        return {'schemaVersion': 'langworld.catia-acquisition/v1', 'jobId': job_id, 'attemptId': 1,
                'sourceSha256': scope['sourceSha256'], 'artifacts': {name: manifest['artifacts'][name] for name in names}}

    acquisition = {'jobId': job.name, 'parse': receipt('catia-parse', 'input.step', 'native-model.json'),
                   'geometry': receipt('catia-geometry', 'native-geometry.json')}
    registry = json.loads((job / 'geometry-context.json').read_bytes())
    if tamper == 'job':
        acquisition['jobId'] = 'foreign'
    elif tamper == 'source':
        acquisition['geometry']['sourceSha256'] = 'a' * 64
    elif tamper == 'parent':
        acquisition['geometry']['artifacts']['native-geometry.json']['parents']['source.CATPart'] = 'b' * 64
    elif tamper == 'geometry':
        (job / 'native-geometry.json').write_bytes(b'{}')
    if tamper:
        with pytest.raises(ValueError, match='NATIVE_FUSION_INVALID'):
            fuse_native_evidence(job, registry, acquisition=acquisition)
        assert not (job / 'fusion' / 'native-design-hints.json').exists()
        return

    hints, metadata = fuse_native_evidence(job, registry, acquisition=acquisition)
    assert hints['summary']['categoryOnly'] == 1
    assert hints['hints'][0]['faceIds'] == []
    assert hints['hints'][0]['geometryIds'] == []
    assert hints['source']['fusionManifestSha256'] == metadata['manifestSha256']
    pin = hashlib.sha256((job / 'fusion' / 'native-design-hints.json').read_bytes()).hexdigest()
    assert metadata['nativeHintsSha256'] == pin
    identity_bytes = (job / 'fusion' / 'evidence-identity.json').read_bytes()
    identity = json.loads(identity_bytes)
    assert metadata['evidenceIdentitySha256'] == hashlib.sha256(identity_bytes).hexdigest()
    assert identity['provenance']['jobId'] == job.name
    assert identity['provenance']['attemptId'] == 'catia-parse:1/catia-geometry:1'
    assert identity['provenance']['parents']['fusion-manifest.json'] == metadata['manifestSha256']
    assert identity['semantic']['digest'] != identity['integrity']['combined']


def test_existing_catia_document_cannot_issue_an_acquisition_receipt(tmp_path):
    from types import SimpleNamespace
    from unittest.mock import Mock

    from app.core.errors import ExtractionFailedError
    from app.handlers import _with_work_copy

    document = SimpleNamespace(owned=False)
    sessions = Mock()
    sessions.open_work_copy.return_value = document
    sessions.close_document.return_value = False
    sessions.verify_original_untouched.return_value = {"untouched": True}
    job = Mock(kind="parse", source=tmp_path / "input.CATPart", out_dir=tmp_path, id="test")
    action = Mock()
    with pytest.raises(ExtractionFailedError, match="已打开"):
        _with_work_copy(job, sessions, action)
    action.assert_not_called()
