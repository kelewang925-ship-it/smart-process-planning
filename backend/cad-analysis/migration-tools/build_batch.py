"""Compose the first cutover batch from the accepted per-code plans.

The batch keeps the acceptance ids recorded by each single-code run, so the published plan can
be traced back to the report that approved it.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
JOBS = ROOT / "backend" / "target" / "migration-accept"
sys.path.insert(0, str(ROOT / "backend" / "cad-analysis"))

from feature_shadow import load_shadow_plan  # noqa: E402

IMAGE = "sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404"
BATCH = [
    ("SHAFT_KEYWAY_CANDIDATE", "ACC-P06-KEYWAY-001"),
    ("SHAFT_RING_GROOVE", "ACC-P01-RING-001"),
    ("SHAFT_ROUND_KEYWAY", "ACC-P05-KEYWAY-001"),
    ("SHAFT_EXTERNAL_CYLINDER", "ACC-P01-CYLINDER-001"),
    ("SHAFT_FACE", "ACC-P05-FACE-001"),
    ("SHAFT_RADIAL_HOLE", "ACC-P02-RADIAL-001"),
]


def main():
    settings = json.loads((JOBS / "P05" / "feature-definitions.json").read_text(encoding="utf-8"))["definitions"]
    plan = []
    for code, acceptance in BATCH:
        rows = [row for row in load_shadow_plan(settings, codes=[code]) if row["code"] == code]
        if len(rows) != 1:
            raise SystemExit(f"{code} is not a unique representative algorithm")
        plan.append({**rows[0], "status": "PUBLISHED", "runtimeId": IMAGE,
                     "migration": {"cutover": True, "legacyCode": code, "acceptanceId": acceptance,
                                   "acceptedAt": "2026-12-07T00:00:00Z"}})
    output = JOBS / "batch-1-plan.json"
    output.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"codes": [row["code"] for row in plan], "output": str(output)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
