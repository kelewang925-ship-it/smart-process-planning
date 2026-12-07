"""Build a single-code cutover plan for a sample migration-acceptance job.

Only the requested code is published. JavaScript dependencies stay out of the plan on purpose:
the acceptance run must show that the target algorithm does not need another shadow result to
reproduce the repository output.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend" / "cad-analysis"))

from feature_shadow import load_shadow_plan  # noqa: E402

IMAGE = "sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("definitions", type=Path)
    parser.add_argument("--code", required=True)
    parser.add_argument("--acceptance", required=True)
    parser.add_argument("--accepted-at", default="2026-12-07T00:00:00Z")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    settings = json.loads(args.definitions.read_text(encoding="utf-8"))["definitions"]
    plan = [row for row in load_shadow_plan(settings, codes=[args.code]) if row["code"] == args.code]
    if not plan:
        raise SystemExit(f"{args.code} has no representative shadow algorithm")
    for row in plan:
        row.update(status="PUBLISHED", runtimeId=IMAGE,
                   migration={"cutover": True, "legacyCode": row["code"],
                              "acceptanceId": args.acceptance, "acceptedAt": args.accepted_at})
    args.output.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"code": plan[0]["code"], "output": str(args.output),
                      "sourceHash": plan[0]["algorithm"]["sourceHash"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
