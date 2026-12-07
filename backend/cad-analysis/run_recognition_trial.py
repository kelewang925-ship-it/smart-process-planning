"""Run an operator-controlled JS trial on a real STEP job; write a separate report."""
import argparse
import json
from pathlib import Path

from analyze import analyze
from feature_engine import ContainerSessionWorker, LIMIT_INPUT, json_data, run_plan, sha256
from feature_shadow import comparison, load_shadow_plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path, help="scratch job directory containing input.step")
    parser.add_argument("definitions", type=Path, nargs="?", help="JSON array of trial definitions")
    parser.add_argument("--shadow", action="store_true", help="compare the repository's representative migration plan")
    parser.add_argument("--codes", nargs="+", help="shadow feature codes to compare, including their JS dependencies")
    parser.add_argument("--release-test", action="store_true", help="use the same legacy claim checks as published profiles")
    parser.add_argument("--docker", type=Path, required=True, help="trusted Docker executable")
    parser.add_argument("--image", required=True, help="immutable local worker image ID (sha256:...)")
    args = parser.parse_args()
    if not args.docker.is_absolute() or not args.docker.is_file():
        parser.error("--docker must point to an installed executable with an absolute path")
    if any((args.job / name).exists() for name in ("model.glb", "result.json", "recognition-trial.json")):
        parser.error("Use a new scratch job directory to preserve existing analysis output")
    if (args.definitions is None) == (not args.shadow):
        parser.error("Choose a definitions file or --shadow")
    if args.codes:
        if not args.shadow:
            parser.error("--codes requires --shadow")
        try:
            load_shadow_plan(codes=args.codes)
        except ValueError as error:
            parser.error(str(error))
    definitions = None
    if args.definitions:
        with args.definitions.open("rb") as stream:
            content = stream.read(LIMIT_INPUT + 1)
        if len(content) > LIMIT_INPUT:
            parser.error("trial definitions exceed maximum size")
        definitions = json.loads(content)
    try:
        worker = ContainerSessionWorker(args.docker, args.image)
    except ValueError as error:
        parser.error(str(error))
    report = {}

    def collect(geometry, model_hash, legacy):
        plan = load_shadow_plan(legacy.definitions, codes=args.codes) if args.shadow else definitions
        report.update(run_plan(geometry, plan, worker, trial=True, legacy_results=legacy.results_by_code,
                               first_feature_number=legacy.primitive_count + len(legacy.matches) + 1,
                               protect_legacy_claims=args.release_test),
                      modelHash=model_hash)
        report["legacyElapsedMs"] = {row["code"]: round(legacy.elapsed_ms[row["code"]], 3)
                                     for row in plan if row["code"] in legacy.elapsed_ms}
        if args.shadow:
            enabled = {row["code"] for row in plan}
            report["disabledRequestedCodes"] = sorted(set(args.codes or ()) - enabled)
            report["legacySettingsHash"] = sha256(json_data(legacy.definitions))
            report["baselineCandidateCounts"] = {
                row["code"]: len(legacy.results_by_code.get(row["code"], ())) for row in plan
            }
            baseline = [row for definition in plan for row in legacy.results_by_code.get(definition["code"], [])]
            report["comparison"] = comparison(baseline, report["features"], legacy.matches)

    temporary = args.job / "recognition-trial.json.tmp"
    try:
        stream = temporary.open("x", encoding="utf-8")
    except FileExistsError:
        parser.error("This scratch job directory already has a trial in progress or interrupted")
    with stream:
        analyze(args.job, "STEP", recognition_trial=collect)
        json.dump(report, stream, ensure_ascii=False, allow_nan=False, indent=2)
    temporary.replace(args.job / "recognition-trial.json")
    return 2 if (report["reviewRequired"] or report.get("disabledRequestedCodes")
                 or any(report.get("comparison", {}).values())) else 0


if __name__ == "__main__":
    raise SystemExit(main())
