"""Strict S4.0 fusion entry point. Standalone component CLIs are diagnostic."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from . import geometry_mapping, pmi_association
from ..semantics import builder

INPUT_SCHEMA = "langworld.fusion-inputs/v1"
OUTPUT_SCHEMA = "langworld.fusion-bundle/v1"
INPUT_MANIFEST = "fusion-inputs.json"
OUTPUT_MANIFEST = "fusion-manifest.json"
SCOPE_FIELDS = ("jobId", "attemptId", "sourceSha256")
INPUT_PARENTS = {
    "source.CATPart": (),
    "input.step": ("source.CATPart",),
    "native-model.json": ("source.CATPart",),
    "native-geometry.json": ("source.CATPart",),
    "geometry-context.json": ("input.step",),
}
OUTPUT_PARENTS = {
    "geometry-mappings.json": ("native-geometry.json", "geometry-context.json"),
    "pmi-associations.json": ("native-model.json", "native-geometry.json", "geometry-mappings.json"),
    "semantic-model.json": ("native-model.json", "pmi-associations.json"),
}
ARTIFACT_SCHEMAS = {
    "native-model.json": "langworld.catia-native-model/v1",
    "native-geometry.json": "langworld.native-geometry/v1",
    "geometry-context.json": "langworld.geometry-context/v1",
    "geometry-mappings.json": geometry_mapping.SCHEMA_VERSION,
    "pmi-associations.json": pmi_association.SCHEMA_VERSION,
    "semantic-model.json": builder.SCHEMA_VERSION,
}


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read(folder: Path, name: str, expected: str) -> bytes:
    if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError(f"{name}: missing or invalid registered SHA256")
    data = (folder / name).read_bytes()
    if _sha256(data) != expected:
        raise ValueError(f"{name}: registered SHA256 mismatch")
    return data


def _object(data: bytes, name: str, schema: str) -> dict[str, Any]:
    payload = json.loads(data)
    if not isinstance(payload, dict) or payload.get("schemaVersion") != schema:
        raise ValueError(f"{name}: invalid schemaVersion")
    return payload


def _check_scope(payload: dict[str, Any], scope: dict[str, str], name: str) -> None:
    for key in SCOPE_FIELDS:
        expected = scope.get(key)
        if not isinstance(expected, str) or not expected.strip() or payload.get(key) != expected:
            raise ValueError(f"{name}: {key} mismatch")


def _parents(names: tuple[str, ...], hashes: dict[str, str]) -> dict[str, str]:
    return {name: hashes[name] for name in names}


def _read_artifacts(folder: Path, manifest: dict[str, Any], graph: dict[str, tuple[str, ...]],
                    hashes: dict[str, str]) -> dict[str, dict[str, Any]]:
    entries = manifest.get("artifacts")
    if not isinstance(entries, dict) or entries.keys() != graph.keys():
        raise ValueError("manifest: unexpected or missing artifact names")
    payloads = {}
    for name, dependencies in graph.items():
        entry = entries.get(name)
        if not isinstance(entry, dict) or entry.get("parents") != _parents(dependencies, hashes):
            raise ValueError(f"{name}: registered parent hashes mismatch")
        expected = entry.get("sha256")
        data = _read(folder, name, expected)
        hashes[name] = expected
        if name in ARTIFACT_SCHEMAS:
            payloads[name] = _object(data, name, ARTIFACT_SCHEMAS[name])
    return payloads


def _load_inputs(folder: Path, scope: dict[str, str], pin: str) -> tuple[dict, dict[str, str]]:
    manifest = _object(_read(folder, INPUT_MANIFEST, pin), INPUT_MANIFEST, INPUT_SCHEMA)
    _check_scope(manifest, scope, INPUT_MANIFEST)
    hashes: dict[str, str] = {}
    payloads = _read_artifacts(folder, manifest, INPUT_PARENTS, hashes)
    if hashes["source.CATPart"] != scope["sourceSha256"]:
        raise ValueError("source.CATPart: sourceSha256 mismatch")
    for name in ("native-model.json", "native-geometry.json"):
        source = payloads[name].get("source") or {}
        if source.get("sha256", source.get("partSha256")) != scope["sourceSha256"]:
            raise ValueError(f"{name}: sourceSha256 mismatch")
        if source.get("partSha256", scope["sourceSha256"]) != scope["sourceSha256"]:
            raise ValueError(f"{name}: partSha256 mismatch")
    source = payloads["geometry-context.json"].get("source") or {}
    if source.get("stepSha256") != hashes["input.step"]:
        raise ValueError("geometry-context.json: stepSha256 mismatch")
    if source.get("job") != scope["jobId"]:
        raise ValueError("geometry-context.json: jobId mismatch")
    return payloads, hashes


def _encode(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


def build_bundle(inputs: Path, output: Path, *, scope: dict[str, str], input_manifest_sha256: str) -> str:
    """Produce fusion artifacts from a separately registered, pinned input manifest."""
    scope = {name: scope.get(name) for name in SCOPE_FIELDS}
    payloads, hashes = _load_inputs(inputs, scope, input_manifest_sha256)
    model = payloads["native-model.json"]
    native = payloads["native-geometry.json"]
    registry = payloads["geometry-context.json"]
    pmi = model["pmi"]
    mapping = geometry_mapping.map_geometry(native, registry)
    associations = pmi_association.run(pmi, native, mapping)
    standard = next((row["standard"] for row in pmi.get("annotationSets") or [] if row.get("standard")), "ISO 1101")
    semantic = builder.build_semantics(pmi, associations=associations, standard=standard,
                                       part_parameters=(model.get("designData") or {}).get("parameters"))
    entries = {}
    files = {}
    for (name, dependencies), payload in zip(OUTPUT_PARENTS.items(), (mapping, associations, semantic)):
        parents = _parents(dependencies, hashes)
        payload["provenance"] = {**scope, "inputManifestSha256": input_manifest_sha256, "parents": parents}
        files[name] = _encode(payload)
        hashes[name] = _sha256(files[name])
        entries[name] = {"sha256": hashes[name], "parents": parents}
    manifest = _encode({"schemaVersion": OUTPUT_SCHEMA, **scope,
                        "inputManifestSha256": input_manifest_sha256, "artifacts": entries})
    output.mkdir(exist_ok=False)
    for name, data in files.items():
        (output / name).write_bytes(data)
    # Consumers require the manifest and its independently recorded digest.
    (output / OUTPUT_MANIFEST).write_bytes(manifest)
    return _sha256(manifest)


def load_bundle(inputs: Path, output: Path, *, scope: dict[str, str],
                input_manifest_sha256: str, output_manifest_sha256: str) -> dict[str, dict[str, Any]]:
    """Consume the exact verified bytes, with expected scope and pins supplied by the caller."""
    manifest = _object(_read(output, OUTPUT_MANIFEST, output_manifest_sha256), OUTPUT_MANIFEST, OUTPUT_SCHEMA)
    _check_scope(manifest, scope, OUTPUT_MANIFEST)
    if manifest.get("inputManifestSha256") != input_manifest_sha256:
        raise ValueError("fusion-manifest.json: input manifest parent SHA256 mismatch")
    _, hashes = _load_inputs(inputs, scope, input_manifest_sha256)
    payloads = _read_artifacts(output, manifest, OUTPUT_PARENTS, hashes)
    for name, payload in payloads.items():
        provenance = payload.get("provenance") or {}
        _check_scope(provenance, scope, name)
        if (provenance.get("inputManifestSha256") != input_manifest_sha256
                or provenance.get("parents") != _parents(OUTPUT_PARENTS[name], hashes)):
            raise ValueError(f"{name}: embedded parent hashes mismatch")
    return payloads


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("build", "verify"))
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--job-id", required=True)
    parser.add_argument("--attempt-id", required=True)
    parser.add_argument("--source-sha256", required=True)
    parser.add_argument("--input-manifest-sha256", required=True)
    parser.add_argument("--output-manifest-sha256")
    args = parser.parse_args()
    scope = {"jobId": args.job_id, "attemptId": args.attempt_id, "sourceSha256": args.source_sha256}
    try:
        if args.action == "build":
            print(build_bundle(args.input, args.output, scope=scope, input_manifest_sha256=args.input_manifest_sha256))
        else:
            load_bundle(args.input, args.output, scope=scope, input_manifest_sha256=args.input_manifest_sha256,
                        output_manifest_sha256=args.output_manifest_sha256)
            print("VERIFIED")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
