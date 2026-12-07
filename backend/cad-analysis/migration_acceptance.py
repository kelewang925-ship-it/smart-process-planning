"""Cutover acceptance: prove a JavaScript takeover keeps every other feature unchanged.

The check runs the same STEP job twice against an isolated copy of the feature settings:

* baseline - repository recognizers stay enabled, the candidate script runs as a trial, so the
  candidate result can be compared with the legacy result on identical geometry.
* cutover  - the candidate script is published inside the plan and its legacy recognizer is
  retired, so the reported features are exactly what production would produce.

Acceptance fails when the candidate differs from its legacy implementation, when any other
feature code changes, or when the cutover run still requires review.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

from feature_engine import LIMIT_INPUT, sha256
from feature_shadow import comparison

HERE = Path(__file__).resolve().parent
TIMEOUT_SECONDS = 900


def read_plan(path):
    with path.open("rb") as stream:
        raw = stream.read(LIMIT_INPUT + 1)
    if len(raw) > LIMIT_INPUT:
        raise ValueError("PLAN_TOO_LARGE")
    plan = json.loads(raw)
    if not isinstance(plan, list) or not plan:
        raise ValueError("INVALID_PLAN")
    return plan, sha256(raw)


def candidate_of(plan, code):
    matches = [row for row in plan if isinstance(row, dict) and row.get("code") == code]
    if len(matches) != 1:
        raise ValueError("CANDIDATE_NOT_UNIQUE")
    row = matches[0]
    if row.get("status") != "PUBLISHED" or row.get("enabled") is not True or row.get("recognitionMode") != "AUTO":
        raise ValueError("CANDIDATE_NOT_PUBLISHED")
    migration = row.get("migration")
    if not isinstance(migration, dict) or migration.get("cutover") is not True:
        raise ValueError("CUTOVER_NOT_DECLARED")
    return row


def prepare(source, target):
    target.mkdir(parents=True, exist_ok=True)
    for name in ("input.step", "feature-definitions.json"):
        shutil.copyfile(source / name, target / name)


def run(command, cwd, docker, image):
    # analyze.py resolves its worker from the environment, so the acceptance run must bind the
    # same immutable image the plan recorded or the cutover reports ENGINE_UNAVAILABLE.
    env = {**os.environ, "PYTHONUTF8": "1", "CAD_FEATURE_DOCKER": str(docker), "CAD_FEATURE_IMAGE": image}
    env.pop("PYTHONPATH", None)
    done = subprocess.run(command, cwd=str(cwd), env=env, stdout=subprocess.DEVNULL,
                          stderr=subprocess.PIPE, timeout=TIMEOUT_SECONDS)
    if done.returncode not in (0, 2):
        detail = done.stderr.decode("utf-8", "replace").strip().splitlines()[-1:] or ["NO_DIAGNOSTIC"]
        raise RuntimeError(f"RUN_FAILED:{done.returncode}:{detail[0]}")
    return done.returncode


def features_of(result, code):
    return [row for row in result["features"] if row.get("definition", {}).get("code") == code]


def keyed(rows):
    """Derived rows (round transitions, profile segments) carry no definition and are not part
    of the feature catalogue, so they never participate in the comparison."""
    return [row for row in rows if isinstance(row.get("definition"), dict) and row["definition"].get("code")]


def changed_codes(baseline, shadow, code, baseline_context=(), shadow_context=()):
    report = comparison([row for row in keyed(baseline) if row["definition"]["code"] != code],
                        [row for row in keyed(shadow) if row["definition"]["code"] != code],
                        baseline_context, shadow_context)
    grouped = {}
    for kind, rows in report.items():
        for row in rows:
            grouped.setdefault(row["code"], set()).add(kind)
    return {item: sorted(kinds) for item, kinds in sorted(grouped.items())}, report


class AcceptanceParser(argparse.ArgumentParser):
    """Exit 2 is reserved for "acceptance ran and failed"; argument errors must not look like it."""

    def error(self, message):
        raise SystemExit(f"INVALID_ACCEPTANCE_ARGUMENTS: {message}")


def main():
    parser = AcceptanceParser(description=__doc__)
    parser.add_argument("job", type=Path, help="job directory containing input.step and feature-definitions.json")
    parser.add_argument("plan", type=Path, help="published plan containing the cutover candidate")
    parser.add_argument("--code", required=True, help="feature code whose legacy recognizer is retired")
    parser.add_argument("--docker", type=Path, required=True, help="trusted Docker executable")
    parser.add_argument("--image", required=True, help="immutable worker image id (sha256:...)")
    parser.add_argument("--report", type=Path, help="where to write the acceptance report")
    args = parser.parse_args()
    if not args.docker.is_absolute() or not args.docker.is_file():
        parser.error("--docker must point to an installed executable with an absolute path")
    for name in ("input.step", "feature-definitions.json"):
        if not (args.job / name).is_file():
            parser.error(f"{name} is missing from the job directory")
    plan, plan_hash = read_plan(args.plan)
    candidate = candidate_of(plan, args.code)
    image = args.image
    if candidate.get("runtimeId") != image:
        parser.error("candidate runtimeId does not match --image")

    # The comparison must isolate the candidate, so both runs carry every algorithm that is
    # already published: the baseline is today's production plan, the cutover run is that plan
    # plus the candidate with its cutover declared. Dropping the other published rows would let a
    # candidate that reads their output (for example a flat slot excluding round-keyway floors)
    # behave differently here than it does in production.
    others = [row for row in plan if row.get("code") != args.code]
    # The trial run needs the candidate present but not cut over: the published pass produces the
    # JavaScript rows while the Python recognizer still emits its own, so both sides exist.
    baseline_plan = others + [{**candidate, "migration": {**candidate["migration"], "cutover": False}}]
    cutover_plan = others + [candidate]
    report_path = args.report or args.job / "migration-acceptance.json"
    # The scratch job is a copy of the caller's job, so it lives outside the workspace: deleting
    # a generated tree in place would trip the workspace bulk-delete guard on long acceptance runs.
    scratch = Path(tempfile.mkdtemp(prefix=f"accept-{args.code}-"))
    try:
        baseline_dir = scratch / "baseline"
        cutover_dir = scratch / "cutover"
        prepare(args.job, baseline_dir)
        prepare(args.job, cutover_dir)
        trial_plan = scratch / "baseline-plan.json"
        trial_plan.write_text(json.dumps(baseline_plan), encoding="utf-8")
        (cutover_dir / "published-feature-plan.json").write_text(json.dumps(cutover_plan), encoding="utf-8")

        run([sys.executable, "-B", str(HERE / "run_recognition_trial.py"), str(baseline_dir),
             str(trial_plan), "--docker", str(args.docker), "--image", image], HERE, args.docker, image)
        run([sys.executable, "-B", str(HERE / "analyze.py"), str(cutover_dir), "STEP"], HERE, args.docker, image)
        trial = json.loads((baseline_dir / "recognition-trial.json").read_text(encoding="utf-8"))
        baseline_result = json.loads((baseline_dir / "result.json").read_text(encoding="utf-8"))
        cutover_result = json.loads((cutover_dir / "result.json").read_text(encoding="utf-8"))

        legacy_rows = features_of(baseline_result, args.code)
        js_rows = [row for row in trial.get("features", []) if row.get("definition", {}).get("code") == args.code]
        # The baseline job also materialises the trial features into its own result. They are not
        # part of the repository baseline, so both the candidate comparison and the untouched-code
        # comparison must read the job without them.
        trial_ids = {row.get("id") for row in trial.get("features", [])}
        legacy_rows = [row for row in legacy_rows if row.get("id") not in trial_ids]
        baseline_features = [row for row in baseline_result["features"] if row.get("id") not in trial_ids]
        taken_rows = features_of(cutover_result, args.code)
        execution = next((row for row in trial.get("executions", []) if row.get("code") == args.code), None)
        cutover_execution = next((row for row in cutover_result.get("manufacturingPlan", {}).get("dynamic", {})
                                  .get("executions", []) if row.get("code") == args.code), None)
        candidate_diff = comparison(legacy_rows, js_rows, keyed(baseline_features))
        # The cutover run renumbers features once the retired recognizer stops emitting, so its
        # identity is checked by face ownership while exact parameters are covered above.
        taken_diff = {"faceIds": [row["id"] for row, baseline in zip(taken_rows, legacy_rows)
                                  if sorted(row["faceIds"]) != sorted(baseline["faceIds"])]}
        changed, changed_report = changed_codes(baseline_features, cutover_result["features"], args.code,
                                                keyed(baseline_features), keyed(cutover_result["features"]))
        checks = {
            "candidateMatchesLegacy": not any(candidate_diff.values()),
            "candidatePresentAfterCutover": len(taken_rows) == len(legacy_rows) and not taken_diff["faceIds"],
            "otherCodesUnchanged": not changed,
            "noReviewRequired": not cutover_result.get("manufacturingPlan", {}).get("dynamic", {}).get("reviewRequired"),
        }
        report = {
            "code": args.code,
            "acceptanceId": candidate["migration"].get("acceptanceId"),
            "planHash": plan_hash,
            "sourceHash": candidate["algorithm"]["sourceHash"],
            "version": candidate.get("version"),
            "runtimeId": image,
            "modelHash": trial.get("modelHash"),
            "settingsHash": sha256((args.job / "feature-definitions.json").read_bytes()),
            "legacyCandidateCount": len(legacy_rows),
            "cutoverCandidateCount": len(taken_rows),
            "trials": {"legacyExecution": execution, "cutoverExecution": cutover_execution},
            "candidateDifference": candidate_diff,
            "otherCodeChanges": changed,
            "otherCodeDifference": changed_report,
            "checks": checks,
            "performance": {"legacyElapsedMs": trial.get("legacyElapsedMs", {}),
                            "cutoverElapsedMs": (cutover_execution or {}).get("elapsedMs")},
            "passed": all(checks.values()),
            "checkedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
    print(json.dumps({"passed": report["passed"], "report": str(report_path)}, ensure_ascii=False))
    return 0 if report["passed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
