"""Load the immutable, server-staged feature plan for a new analysis job."""
import json
import os

from feature_engine import COMPLETE_STATES, ContainerSessionWorker, ContainerWorker, LIMIT_INPUT, run_plan, sha256
from feature_engine import PUBLISHED_WASM_IMAGE, PublishedWasmWorker

MIGRATION_FIELDS = {"legacyCode", "cutover", "acceptanceId", "acceptedAt"}
LIMIT_ACCEPTANCE_ID = 80


def merge_prefetch(plan, executions, *, cleanup_failed=False):
    """Replace the placeholder records with the real prefetch run and keep the review gate honest.

    The published pass reuses precomputed rows and records them as successful, so a timeout or
    engine error inside the prefetch run would otherwise vanish from ``reviewRequired`` while the
    retired code has no result at all. That state must block archiving, not pass silently.
    """
    merged = {row["code"]: row for row in plan["executions"]}
    for code, execution in executions.items():
        if code in merged:
            merged[code] = {**execution, "prefetched": True}
    plan["executions"] = list(merged.values())
    if cleanup_failed:
        plan["cleanupFailed"] = True
        plan["reviewRequired"] = True
    if not plan.get("reviewRequired"):
        plan["reviewRequired"] = any(row["status"] not in COMPLETE_STATES for row in merged.values())
    return plan


def cutover_codes(definitions):
    """Return the codes whose accepted cutover retires the repository recognizer.

    A cutover is only honoured when it carries a non-empty acceptance id, so an unreviewed
    plan cannot silently drop the Python implementation of an existing feature code.
    """
    retired = {}
    for row in definitions:
        migration = row.get("migration")
        if migration is None:
            continue
        code = row.get("code")
        if not isinstance(migration, dict) or not set(migration) <= MIGRATION_FIELDS:
            raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
        if type(migration.get("cutover", False)) is not bool:
            raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
        if not migration.get("cutover"):
            continue
        acceptance = migration.get("acceptanceId")
        if not isinstance(acceptance, str) or not 0 < len(acceptance) <= LIMIT_ACCEPTANCE_ID:
            raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
        if migration.get("legacyCode", code) != code:
            raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
        retired[code] = migration
    return retired


def published_recognition(directory):
    with (directory / "published-feature-plan.json").open("rb") as stream:
        raw = stream.read(LIMIT_INPUT + 1)
    if len(raw) > LIMIT_INPUT:
        raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
    definitions = json.loads(raw)
    if not isinstance(definitions, list) or any(not isinstance(row, dict) or row.get("status") != "PUBLISHED"
                                                for row in definitions):
        raise ValueError("INVALID_PUBLISHED_FEATURE_PLAN")
    cutover = cutover_codes(definitions)
    docker = os.environ.get("CAD_FEATURE_DOCKER")
    image = os.environ.get("CAD_FEATURE_IMAGE")
    try:
        # A published plan runs many algorithms, so one container serves the whole plan. Setting
        # CAD_FEATURE_SESSION=0 restores the per-algorithm container as a rollback path.
        isolated = os.environ.get("CAD_FEATURE_SESSION") == "0"
        cold = os.environ.get("CAD_FEATURE_SESSION") == "cold" and image == PUBLISHED_WASM_IMAGE
        worker_type = PublishedWasmWorker if cold else ContainerSessionWorker
        worker = (ContainerWorker if isolated else worker_type)(docker, image) if docker and image else None
    except ValueError:
        worker = None
    # 引擎不可用时不能退役 Python 识别器，否则正式结果会直接缺特征。保留兼容实现作为回滚路径。
    engine_ready = worker is not None and all(row.get("runtimeId") == image for row in definitions)
    retired = frozenset(cutover) if engine_ready else frozenset()
    by_code = {row.get("code"): row for row in definitions if isinstance(row, dict)}
    # A cutover retires the Python recognizer, but downstream repository recognizers still
    # aggregate the child rows it used to emit. Algorithms that do not themselves require a
    # legacy result can run before the repository pass, so their rows are injected into the
    # adapter and reused by the published pass under the same identifiers.
    prefetchable = frozenset(
        code for code in retired if code in by_code and not any(
            item.get("implementation") == "legacy" and not item.get("optional")
            for item in by_code[code].get("execution", {}).get("dependencies", [])))
    prefetched = {}
    prefetch_executions = {}
    prefetch_cleanup_failed = False
    prefetch_snapshot_id = None
    provenance = {"definitionSnapshotHash": sha256(raw), "engineReady": engine_ready,
                  "cutover": sorted(cutover), "retiredLegacy": sorted(retired),
                  "prefetched": sorted(prefetchable)}

    def prefetch(context, legacy):
        nonlocal prefetch_cleanup_failed, prefetch_snapshot_id
        if not prefetchable:
            return {}
        plan = [row for row in definitions if row.get("code") in prefetchable]
        try:
            built = run_plan(context, plan, worker, first_feature_number=legacy.primitive_count + 1,
                             legacy_results={}, protect_legacy_claims=False)
        except ValueError:
            return {}
        prefetch_cleanup_failed |= built.get("cleanupFailed", False)
        prefetch_snapshot_id = built["snapshotId"]
        for row in built["features"]:
            prefetched.setdefault(row["definition"]["code"], []).append(row)
        for execution in built["executions"]:
            prefetch_executions[execution["code"]] = execution
        for code, rows in prefetched.items():
            legacy.matches.extend(rows)
            legacy.results_by_code.setdefault(code, []).extend(rows)
        # Once all JavaScript inputs are fixed by the prefetch, a retry can't add evidence.
        # Legacy dependencies may become available between passes, so leave those to run.
        for code, execution in prefetch_executions.items():
            if "elapsedMs" not in execution:
                continue
            dependencies = by_code[code].get("execution", {}).get("dependencies", [])
            if all(
                item.get("implementation") != "legacy" and item["code"] in prefetched for item in dependencies
            ):
                prefetched.setdefault(code, [])
        return prefetched

    def run(context, model_hash, legacy):
        if engine_ready:
            plan = run_plan(context, definitions, worker,
                            first_feature_number=legacy.primitive_count + len(legacy.matches) + 1,
                            legacy_results=legacy.results_by_code, protect_legacy_claims=True,
                            retired_codes=retired, precomputed=prefetched,
                            precomputed_executions=prefetch_executions, precomputed_snapshot_id=prefetch_snapshot_id)
            # Keep the real execution record (elapsed time, source hash) of the prefetched
            # algorithms instead of the placeholder created by the published pass.
            plan = merge_prefetch(plan, prefetch_executions, cleanup_failed=prefetch_cleanup_failed)
        else:
            plan = {"features": [], "reviewRequired": True,
                    "executions": [{"code": row.get("code"), "status": "ENGINE_UNAVAILABLE"}
                                   for row in definitions]}
        return {**plan, **provenance, "modelHash": model_hash, "definitionSnapshotHash": sha256(raw)}

    run.retired_codes = retired
    run.cutover = cutover
    run.engine_ready = engine_ready
    run.prefetch = prefetch
    return run
