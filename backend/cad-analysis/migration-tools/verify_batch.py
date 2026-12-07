"""Verify the composed cutover batch against the repository baseline on real samples.

Every sample runs once without a published plan (all recognizers are the repository ones) and
once with the batch plan. The two feature sets must match by code and face ownership; a batch
that only works for one code at a time shows up here as a missing or extra feature.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HERE = ROOT / "backend" / "cad-analysis"
JOBS = ROOT / "backend" / "target" / "migration-accept"
sys.path.insert(0, str(HERE))

from feature_shadow import comparison  # noqa: E402

DOCKER = Path(r"C:\Users\kele\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe")
IMAGE = "sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404"
SAMPLES = ("P01", "P05", "P06")


def keyed(rows):
    return [row for row in rows if isinstance(row.get("definition"), dict) and row["definition"].get("code")]


def analyse(job, plan):
    if plan is not None:
        (job / "published-feature-plan.json").write_text(json.dumps(plan), encoding="utf-8")
    env = {**os.environ, "PYTHONUTF8": "1", "CAD_FEATURE_DOCKER": str(DOCKER), "CAD_FEATURE_IMAGE": IMAGE}
    done = subprocess.run([sys.executable, "-B", str(HERE / "analyze.py"), str(job), "STEP"],
                          cwd=str(HERE), env=env, capture_output=True, timeout=900)
    if done.returncode:
        raise SystemExit(f"analyze failed: {done.stderr.decode('utf-8', 'replace')[-400:]}")
    return json.loads((job / "result.json").read_text(encoding="utf-8"))


def main():
    base = JOBS
    plan = json.loads((base / "batch-1-plan.json").read_text(encoding="utf-8"))
    report = {}
    for sample in SAMPLES:
        scratch = Path(tempfile.mkdtemp(prefix=f"batch-{sample}-"))
        try:
            baseline_job, batch_job = scratch / "baseline", scratch / "batch"
            # All samples share one settings file so a code enabled by the batch is enabled for
            # the baseline too; otherwise a batch-only feature would look like a regression.
            for job in (baseline_job, batch_job):
                job.mkdir()
                shutil.copyfile(base / sample / "input.step", job / "input.step")
                shutil.copyfile(base / "P05" / "feature-definitions.json", job / "feature-definitions.json")
            baseline = analyse(baseline_job, None)
            batched = analyse(batch_job, plan)
            diff = comparison(keyed(baseline["features"]), keyed(batched["features"]),
                              keyed(baseline["features"]), keyed(batched["features"]))
            executions = batched["manufacturingPlan"]["dynamic"]["executions"]
            bad = [row for row in executions if row["status"] not in ("SUCCESS", "NO_MATCH")]
            report[sample] = {"differences": {key: len(rows) for key, rows in diff.items()},
                              "detail": {key: rows[:12] for key, rows in diff.items()},
                              "reviewRequired": batched["manufacturingPlan"]["dynamic"]["reviewRequired"],
                              "failedExecutions": bad, "cutover": batched["manufacturingPlan"]["dynamic"]["cutover"]}
        finally:
            shutil.rmtree(scratch, ignore_errors=True)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    ok = all(not row["differences"].get("missing") and not row["differences"].get("extra")
             and not row["differences"].get("different") and not row["reviewRequired"]
             and not row["failedExecutions"] for row in report.values())
    return 0 if ok else 2


if __name__ == "__main__":
    raise SystemExit(main())
