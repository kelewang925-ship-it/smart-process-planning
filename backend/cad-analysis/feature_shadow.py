"""Build and compare the repository's representative migration shadow plan."""
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path


CATALOG = Path(__file__).with_name("shadow-algorithms")


def load_shadow_plan(legacy_settings=None, *, codes=None):
    rows = json.loads((CATALOG / "manifest.json").read_text(encoding="utf-8"))
    if codes is not None:
        by_code = {row["code"]: row for row in rows}
        selected = set(codes)
        if unknown := selected - by_code.keys():
            raise ValueError(f"Unknown shadow algorithm: {', '.join(sorted(unknown))}")
        pending = list(selected)
        while pending:
            row = by_code[pending.pop()]
            for dependency in row.get("execution", {}).get("dependencies", ()):
                code = dependency["code"]
                if dependency.get("implementation") != "legacy" and code in by_code and code not in selected:
                    selected.add(code)
                    pending.append(code)
        rows = [row for row in rows if row["code"] in selected]
    plan = []
    for row in rows:
        code = row["code"]
        if legacy_settings is not None and not legacy_settings.get(code):
            continue
        old = (legacy_settings or {}).get(code, {})
        config = {**row.get("config", {}), **{field["key"]: field["value"] for field in old.get("basicInfo", [])}}
        config.update({key: old[key] for key in config if key in old})
        source = (CATALOG / row.pop("file")).read_text(encoding="utf-8")
        plan.append({**row, "config": config, "version": 1, "enabled": True, "status": "SHADOW",
                     "recognitionMode": "AUTO", "algorithm": {"language": "javascript", "entry": "recognize",
                     "geometryApiVersion": "1.0", "source": source,
                     "sourceHash": hashlib.sha256(source.encode("utf-8")).hexdigest()}})
    return plan


def same_value(a, b):
    if type(a) in (int, float) and type(b) in (int, float):
        return math.isclose(a, b, rel_tol=1e-8, abs_tol=1e-5)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(same_value(x, y) for x, y in zip(a, b))
    return a == b


def comparison(baseline, shadow, legacy_context=(), shadow_context=()):
    """Compare two recognition result sets.

    ``shadow_context`` carries the remaining plan results so a composite feature can resolve the
    identifiers of children that were produced by a JavaScript dependency rather than by the
    matching legacy recognizer.
    """
    def indexed(rows):
        grouped = defaultdict(list)
        for row in rows:
            grouped[(row["definition"]["code"], tuple(sorted(row["faceIds"])))].append(row)
        return grouped

    old_groups, new_groups = indexed(baseline), indexed(shadow)
    def child_identity(rows):
        return {row["id"]: (row["definition"]["code"], tuple(sorted(row["faceIds"])))
                for row in rows if "id" in row}

    old_children = child_identity([*legacy_context, *baseline])
    new_children = {**child_identity(legacy_context), **child_identity(shadow_context), **child_identity(shadow)}
    differences = {"missing": [], "extra": [], "different": []}
    for key in sorted(old_groups.keys() | new_groups.keys()):
        old, new = old_groups[key], new_groups[key]
        identity = {"code": key[0], "faceIds": key[1]}
        differences["missing"].extend([identity] * max(0, len(old) - len(new)))
        differences["extra"].extend([identity] * max(0, len(new) - len(old)))
        for expected, actual in zip(old, new):
            fields = []
            if expected.get("type") != actual.get("type"):
                fields.append("type")
            normalize = lambda row: {role: sorted(ids) for role, ids in row["faceRoles"].items() if ids}
            if normalize(expected) != normalize(actual):
                fields.append("faceRoles")
            if sorted(expected.get("supportFaceIds", [])) != sorted(actual.get("supportFaceIds", [])):
                fields.append("supportFaceIds")
            for name in sorted(expected["parameters"].keys() | actual["parameters"].keys()):
                left, right = expected["parameters"], actual["parameters"]
                if name == "childFeatureIds" and name in left and name in right:
                    if (all(child in old_children for child in left[name])
                            and all(child in new_children for child in right[name])
                            and sorted(old_children[child] for child in left[name])
                            == sorted(new_children[child] for child in right[name])):
                        continue
                if name not in left or name not in right or not same_value(left[name], right[name]):
                    fields.append(f"parameters.{name}")
            if fields:
                differences["different"].append({**identity, "fields": fields})
    return differences
