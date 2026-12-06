"""Run the real STEP parser and export a repeatable feature comparison baseline."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


def measure(source, definitions):
    with tempfile.TemporaryDirectory() as folder:
        job = Path(folder)
        shutil.copyfile(source, job / "input.step")
        shutil.copyfile(definitions, job / "feature-definitions.json")
        started = time.perf_counter()
        subprocess.run([sys.executable, str(Path(__file__).with_name("analyze.py")), str(job), "STEP"],
                       check=True, stdout=sys.stderr, timeout=180)
        elapsed = time.perf_counter() - started
        result = json.loads((job / "result.json").read_text(encoding="utf-8"))
    return {
        "sample": source.parent.name if source.stem == "model" else source.name,
        "stepSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "elapsedSeconds": round(elapsed, 3),
        "faceCount": len(result["geometry"]),
        "features": [row for row in result["features"] if "definition" in row],
        "skipped": result["manufacturingPlan"]["skipped"],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("definitions", type=Path, help="existing job feature-definitions.json snapshot")
    parser.add_argument("samples", type=Path, nargs="+")
    args = parser.parse_args()
    print(json.dumps({
        "definitionsSha256": hashlib.sha256(args.definitions.read_bytes()).hexdigest(),
        "samples": [measure(sample, args.definitions) for sample in args.samples],
    }, ensure_ascii=True, indent=2))
