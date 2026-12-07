"""Run a real STEP job in a scratch copy and prove the native hints reach the engine.

    python tests/verify_engine_injection.py --job <occt job dir> \
        --hints <native-design-hints.json> --out <scratch dir>

Never writes into the source job directory.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
CAD = HERE.parents[1] / "backend" / "cad-analysis"
sys.path.insert(0, str(CAD))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--job", required=True, type=Path)
    parser.add_argument("--hints", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()

    source = args.job.resolve()
    scratch = args.out.resolve()
    if not (source / "input.step").is_file():
        print(json.dumps({"ok": False, "code": "SOURCE_STEP_MISSING"}, ensure_ascii=False))
        return 3
    scratch.mkdir(parents=True, exist_ok=True)
    for name in ("input.step", "feature-definitions.json", "job.json", "pmi-symbol-library.json"):
        item = source / name
        if item.is_file():
            shutil.copy2(item, scratch / name)
    if (source / "pmi-recognition").is_dir():
        shutil.copytree(source / "pmi-recognition", scratch / "pmi-recognition", dirs_exist_ok=True)

    hints = json.loads(args.hints.read_text(encoding="utf-8"))
    (scratch / "native-design-hints.json").write_text(json.dumps(hints, ensure_ascii=False), encoding="utf-8")

    from analyze import analyze  # noqa: PLC0415

    captured: dict[str, object] = {}

    def collect(geometry, model_hash, legacy):  # noqa: ANN001
        snapshot = geometry.snapshot()
        (scratch / "snapshot-with-hints.json").write_text(
            json.dumps(snapshot, ensure_ascii=False, allow_nan=False), encoding="utf-8")
        captured["snapshotId"] = hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()
        captured["faces"] = len(snapshot["faces"])
        captured["hintCount"] = len((snapshot.get("nativeDesignHints") or {}).get("hints") or [])

    analyze(scratch, "STEP", recognition_trial=collect)
    result = json.loads((scratch / "result.json").read_text(encoding="utf-8"))
    ok = captured["hintCount"] == len(hints["hints"]) and captured["faces"] > 0
    print(json.dumps({
        "ok": ok,
        "captured": captured,
        "features": len(result["features"]),
        "geometryFaces": len(result["geometry"]),
        "sourceUntouched": not (source / "snapshot-with-hints.json").exists(),
        "scratch": str(scratch),
    }, ensure_ascii=False, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
