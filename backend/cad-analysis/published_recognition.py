"""Load the immutable, server-staged feature plan for a new analysis job."""
import json
import os

from feature_engine import ContainerWorker, LIMIT_INPUT, run_plan, sha256


def published_recognition(directory):
    with (directory / "published-feature-plan.json").open("rb") as stream:
        raw = stream.read(LIMIT_INPUT + 1)
    if len(raw) > LIMIT_INPUT:
        raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
    definitions = json.loads(raw)
    if not isinstance(definitions, list) or any(not isinstance(row, dict) or row.get("status") != "PUBLISHED"
                                                for row in definitions):
        raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
    docker = os.environ.get("CAD_FEATURE_DOCKER")
    image = os.environ.get("CAD_FEATURE_IMAGE")
    try:
        worker = ContainerWorker(docker, image) if docker and image else None
    except ValueError:
        worker = None

    def run(context, model_hash, legacy):
        provenance = {"modelHash": model_hash, "definitionSnapshotHash": sha256(raw)}
        if worker is None or any(row.get("runtimeId") != image for row in definitions):
            return {**provenance, "features": [], "reviewRequired": True,
                    "executions": [{"code": row.get("code"), "status": "ENGINE_UNAVAILABLE"} for row in definitions]}
        plan = run_plan(context, definitions, worker, first_feature_number=legacy.primitive_count + len(legacy.matches) + 1,
                        legacy_results=legacy.results_by_code, protect_legacy_claims=True)
        return {**plan, **provenance}

    return run
