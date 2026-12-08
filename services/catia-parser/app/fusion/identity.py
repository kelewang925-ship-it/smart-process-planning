"""数据身份与证据摘要（S3.5）。

为什么必须有**两套** Hash：

- `integrity_digest`：回答"这份证据有没有被改过"。它必须**保序**、覆盖原始字段
  （B-Rep 引用字符串、粗糙度原始槽位、字段出现顺序），否则"同一零件重新解析"
  和"证据被悄悄替换"就区分不开。
- `semantic_digest`：回答"制造语义有没有变"。集合型字段（几何 ID 列表、候选集合）
  先排序去重再参与，避免面顺序抖动导致语义 Hash 乱跳；但**有序语义**（基准顺序
  A|B|C、上下偏差）保持原序，因为顺序本身就是语义。

两者不能互相替代：完整性 Hash 变了不代表语义变了（重新解析会改引用串），
语义 Hash 相同也不代表证据完整（可能两边都缺同一个字段）。

作用域：所有身份都带"零件 + 原件指纹 + CATIA 版本 + 规则版本"，
避免把不同零件/不同规则下的同名标注混为一谈。
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Iterable

SCHEMA_VERSION = "langworld.evidence-identity/v1"
SEMANTIC_RULES_VERSION = "s3.3-r1"


def _dump(value: Any, *, sort_keys: bool) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=sort_keys,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")


def digest(value: Any, *, sort_keys: bool = False) -> str:
    return hashlib.sha256(_dump(value, sort_keys=sort_keys)).hexdigest()


def file_digest(path: Any, *, chunk: int = 1024 * 1024) -> str | None:
    target = Path(path)
    if not target.is_file():
        return None
    sha = hashlib.sha256()
    with target.open("rb") as stream:
        for block in iter(lambda: stream.read(chunk), b""):
            sha.update(block)
    return sha.hexdigest()


# ---------------------------------------------------------------------------
# 作用域
# ---------------------------------------------------------------------------
def scope_of(native_model: dict[str, Any]) -> dict[str, Any]:
    """零件作用域：同名零件不同版本必须区分开。"""
    source = native_model.get("source") or {}
    environment = native_model.get("environment") or {}
    features = native_model.get("features") or {}
    record = {
        "part": features.get("name") or (source.get("path") or "").split("\\")[-1],
        "partSha256": source.get("sha256"),
        "catiaRelease": environment.get("catiaRelease"),
    }
    record["scopeKey"] = digest(record)
    return record


# ---------------------------------------------------------------------------
# 完整性 Hash（保序、全字段）
# ---------------------------------------------------------------------------
INTEGRITY_PARTS = ("pmi", "designData", "features")


def integrity_digest(native_model: dict[str, Any]) -> dict[str, Any]:
    """原件完整性摘要：逐段给 Hash，便于定位"哪一段变了"。"""
    parts = {}
    for key in INTEGRITY_PARTS:
        if native_model.get(key) is None:
            continue
        parts[key] = digest(native_model[key], sort_keys=False)
    return {"schemaVersion": SCHEMA_VERSION, "scope": scope_of(native_model),
            "parts": parts,
            "combined": digest({"scope": scope_of(native_model), "parts": parts},
                               sort_keys=True),
            "note": "保序、覆盖原始字段；用于判断证据是否被改动，不解释语义"}


# ---------------------------------------------------------------------------
# 制造语义 Hash（集合规范化、有序语义保序）
# ---------------------------------------------------------------------------
SEMANTIC_FIELDS = ("type", "subType", "value", "unit", "unitStatus", "dimensionType",
                   "dimensionTypeStatus", "semanticStatus")


def _tolerance_core(tolerance: dict[str, Any] | None) -> dict[str, Any]:
    data = tolerance or {}
    datum = data.get("datum") or {}
    return {
        "status": data.get("status"),
        "representation": data.get("representation"),
        # 上下偏差是有序语义：下限在前、上限在后，不排序
        "lowerDeviation": data.get("lowerDeviation"),
        "upperDeviation": data.get("upperDeviation"),
        "lowerLimit": data.get("lowerLimit"),
        "upperLimit": data.get("upperLimit"),
        "zoneForm": data.get("zoneForm"),
        "materialCondition": data.get("materialCondition"),
        "datumStatus": datum.get("status"),
        "datumRequirement": datum.get("requirement"),
    }


def semantic_core(entity: dict[str, Any]) -> dict[str, Any]:
    core = {key: entity.get(key) for key in SEMANTIC_FIELDS}
    core["tolerance"] = _tolerance_core(entity.get("tolerance"))
    core["datums"] = [str(item) for item in (entity.get("datums") or [])]  # 基准顺序即语义
    core["geometryFaces"] = sorted({str(item) for item in (entity.get("geometryFaces") or [])})
    core["roughnessParameter"] = (entity.get("roughness") or {}).get("parameter")
    core["datumLabel"] = entity.get("datumLabel")
    core["text"] = entity.get("text")
    core["issues"] = sorted({str(item) for item in (entity.get("issues") or [])})
    return core


def semantic_digest(semantic_payload: dict[str, Any], *, rules_version: str = SEMANTIC_RULES_VERSION) -> dict[str, Any]:
    entities = semantic_payload.get("entities") or []
    rows = sorted(({"nativeId": entity.get("nativeId"), "core": semantic_core(entity)}
                   for entity in entities), key=lambda row: row["nativeId"] or "")
    standard = ((semantic_payload.get("source") or {}).get("standard")
                or (semantic_payload.get("rules") or {}).get("standard"))
    return {"schemaVersion": SCHEMA_VERSION, "rulesVersion": rules_version,
            "standard": standard, "entities": len(rows),
            "digest": digest({"rules": rules_version, "standard": standard, "rows": rows},
                             sort_keys=True),
            "note": "集合字段规范化、基准与偏差保序；同规则同输入应稳定"}


# ---------------------------------------------------------------------------
# 身份审计
# ---------------------------------------------------------------------------
def identity_audit(pmi_payload: dict[str, Any]) -> dict[str, Any]:
    """原生标注身份体检：重复名称、不稳定身份、作用域冲突。"""
    rows = pmi_payload.get("annotations") or []
    seen: dict[str, list[str]] = {}
    unstable: list[str] = []
    missing_refs: list[str] = []
    for row in rows:
        key = row.get("nativeKey") or row.get("nativeName") or row.get("id")
        seen.setdefault(str(key), []).append(str(row.get("id")))
        if row.get("identityStability") != "STABLE":
            unstable.append(str(row.get("id")))
        if not row.get("geometryRefs"):
            missing_refs.append(str(row.get("id")))
    duplicates = {key: ids for key, ids in seen.items() if len(ids) > 1}
    return {
        "annotations": len(rows),
        "duplicateNames": duplicates,
        "duplicateCount": sum(len(ids) - 1 for ids in duplicates.values()),
        "unstableIdentity": unstable,
        "missingGeometryRefs": missing_refs,
        "byType": pmi_payload.get("byType") or {},
        "ok": not duplicates and not unstable,
        "note": "标注身份用 标注集/名称；名称为空才退回序号并标 ORDINAL",
    }


# ---------------------------------------------------------------------------
# 证据完整性复核
# ---------------------------------------------------------------------------
def verify_sources(*, native_path: Any | None = None, step_path: Any | None = None,
                   native_model: dict[str, Any] | None = None,
                   expected: dict[str, Any] | None = None) -> dict[str, Any]:
    """重新解析/复制证据时的完整性校验。

    规则：**能算就算，算不了就是 UNKNOWN**，绝不用"看起来对"代替校验。
    复制证据必须先比对 sha256 再用，不能"复制完直接用"。
    """
    checks: list[dict[str, Any]] = []
    model = native_model or {}
    source = model.get("source") or {}
    if native_path is not None:
        actual = file_digest(native_path)
        recorded = source.get("sha256")
        checks.append({"item": "PART", "path": str(native_path), "recorded": recorded,
                       "actual": actual,
                       "status": ("MATCH" if actual and recorded and actual == recorded
                                  else "MISMATCH" if actual and recorded else "UNKNOWN")})
    if step_path is not None:
        actual = file_digest(step_path)
        recorded = (expected or {}).get("stepSha256")
        checks.append({"item": "STEP", "path": str(step_path), "recorded": recorded,
                       "actual": actual,
                       "status": ("MATCH" if actual and recorded and actual == recorded
                                  else "MISMATCH" if actual and recorded else "UNKNOWN")})
    for item, recorded in (expected or {}).items():
        if item in ("stepSha256",):
            continue
        actual = (model.get(item) or {}).get("digest")
        checks.append({"item": item.upper(), "recorded": recorded, "actual": actual,
                       "status": ("MATCH" if actual and recorded and actual == recorded
                                  else "MISMATCH" if actual and recorded else "UNKNOWN")})
    mismatched = [check["item"] for check in checks if check["status"] == "MISMATCH"]
    return {"checks": checks, "mismatched": mismatched, "passed": not mismatched,
            "unknown": [check["item"] for check in checks if check["status"] == "UNKNOWN"]}


def duplicate_name_report(pmi_payload: dict[str, Any]) -> list[dict[str, Any]]:
    """重复标注名称清单（供人工审核时逐个确认，不做自动合并）。"""
    audit = identity_audit(pmi_payload)
    return [{"name": key, "ids": ids} for key, ids in sorted(audit["duplicateNames"].items())]


def load(path: Any) -> dict[str, Any]:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def audit_bundle(native_model: dict[str, Any], semantic_payload: dict[str, Any] | None = None,
                 mapping_payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """一次性产出"身份 + 两套 Hash"的审计包。"""
    scope = scope_of(native_model)
    integrity = integrity_digest(native_model)
    sem = semantic_digest(semantic_payload) if semantic_payload else None
    identity = identity_audit((native_model.get("pmi") or {}))
    return {
        "schemaVersion": SCHEMA_VERSION,
        "scope": scope,
        "integrity": integrity,
        "semantic": sem,
        "identity": identity,
        "mappingDigest": (mapping_payload or {}).get("digest"),
        "note": "完整性 Hash 保序、语义 Hash 规范化；两者不可互相替代",
    }


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="S3.5 身份与证据摘要审计")
    parser.add_argument("--model", required=True, help="native-model.json")
    parser.add_argument("--semantic", help="semantic-model.json（可选）")
    parser.add_argument("--mapping", help="geometry-mappings.json（可选）")
    parser.add_argument("--out")
    args = parser.parse_args(argv)

    model = load(args.model)
    payload = audit_bundle(model,
                           load(args.semantic) if args.semantic else None,
                           load(args.mapping) if args.mapping else None)
    if args.out:
        target = Path(args.out)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(payload, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
