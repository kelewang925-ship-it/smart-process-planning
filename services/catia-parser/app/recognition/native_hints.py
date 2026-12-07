"""Build configurable native-design hints for the machining feature recognizer.

The CATIA design tree describes intent; OCCT describes geometry. A design feature is
never promoted to a machining feature by name alone. This module only produces
candidate hints plus face evidence it can actually trace through the unified package.
Anything unproven stays in the review queue.
"""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import Any

DEFAULT_RULES_PATH = Path(__file__).resolve().parents[2] / "config" / "native-feature-hints.json"


def _sha256(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False).encode("utf-8")).hexdigest()


def load_rules(path: str | Path | None = None) -> dict[str, Any]:
    """Load and minimally validate the configurable rule file."""
    rules_path = Path(path) if path else DEFAULT_RULES_PATH
    data = json.loads(rules_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("rules"), dict):
        raise ValueError("INVALID_NATIVE_HINT_RULES")
    return data


def _face_index(package: dict[str, Any]) -> dict[str, str]:
    """Unified geometry id -> OCCT face id, only when the mapping was verified."""
    result: dict[str, str] = {}
    for row in package.get("geometryFeatures") or []:
        geometry_id = row.get("geometryId")
        engines = row.get("engines") or {}
        occt = engines.get("OCCT_STEP") or {}
        if geometry_id and occt.get("status") == "LINKED" and occt.get("faceId"):
            result[geometry_id] = occt["faceId"]
    return result


def _pmi_index(package: dict[str, Any], face_by_geometry: dict[str, str]) -> tuple[dict[str, list[dict]], dict[str, list[str]]]:
    """Index PMI evidence by the native feature names it references.

    Two strengths are kept apart: an explicit ``feature``/``nativeFeature`` reference
    can contribute face ids, while a raw free-text mention only contributes a pmi id.
    This prevents a path string from being read as proof of face ownership.
    """
    explicit: dict[str, list[dict]] = defaultdict(list)
    weak: dict[str, list[str]] = defaultdict(list)
    for pmi in package.get("pmiAnnotations") or []:
        pmi_id = pmi.get("id")
        geometry_ids = [gid for gid in (pmi.get("geometryIds") or []) if gid]
        face_ids = [face_by_geometry[gid] for gid in geometry_ids if gid in face_by_geometry]
        factories = pmi.get("manufacturingFeatureIds") or []
        for ref in pmi.get("geometryRefs") or []:
            for key in ("feature", "nativeFeature", "nativeName"):
                name = ref.get(key) if isinstance(ref, dict) else None
                if isinstance(name, str) and name.strip():
                    explicit[name.strip()].append({
                        "pmiId": pmi_id,
                        "geometryIds": geometry_ids,
                        "faceIds": sorted(set(face_ids)),
                        "manufacturingFeatureIds": factories,
                    })
            raw = ref.get("raw") if isinstance(ref, dict) else None
            if isinstance(raw, str) and raw.strip():
                weak[raw.strip()].append(pmi_id)
    return explicit, weak


def _identity_hash(package: dict[str, Any]) -> str:
    """Hash only the facts the hints depend on, not volatile summary fields."""
    return _sha256({
        "nativeDesignFeatures": package.get("nativeDesignFeatures") or [],
        "pmiAnnotations": [
            {"id": pmi.get("id"), "geometryIds": pmi.get("geometryIds"),
             "manufacturingFeatureIds": pmi.get("manufacturingFeatureIds"),
             "geometryRefs": pmi.get("geometryRefs")}
            for pmi in package.get("pmiAnnotations") or []
        ],
        "geometryFeatures": [
            {"geometryId": row.get("geometryId"), "engines": row.get("engines")}
            for row in package.get("geometryFeatures") or []
        ],
    })


def build_native_hints(package: dict[str, Any], rules: dict[str, Any] | None = None,
                       *, rules_path: str | Path | None = None) -> dict[str, Any]:
    """Build traceable hints from a unified manufacturing package.

    Every hint carries candidate machining codes from the configurable rules and only
    the face evidence that can be traced from CATIA native references to OCCT face ids.
    Features without that evidence go to the review queue with empty face ids.
    """
    if not isinstance(package, dict):
        raise ValueError("INVALID_UNIFIED_PACKAGE")
    rules = rules if rules is not None else load_rules(rules_path)
    mapping = rules.get("rules") or {}
    policy = rules.get("policy") or {}
    face_by_geometry = _face_index(package)
    explicit, weak = _pmi_index(package, face_by_geometry)
    hints: list[dict[str, Any]] = []
    review: list[dict[str, str]] = []
    native_features = package.get("nativeDesignFeatures") or []

    for index, feature in enumerate(native_features, start=1):
        native_id = str(feature.get("id") or f"native-{index}")
        kind = str(feature.get("kind") or "unclassified")
        rule = mapping.get(kind) or {}
        candidates = list(rule.get("candidateCodes") or [])
        evidence = explicit.get(native_id) or []
        pmi_ids: list[str] = []
        geometry_ids: list[str] = []
        face_ids: list[str] = []
        feature_ids: list[str] = []
        reasons: list[str] = []
        for item in evidence:
            if item.get("pmiId"):
                pmi_ids.append(item["pmiId"])
            geometry_ids.extend(item.get("geometryIds") or [])
            face_ids.extend(item.get("faceIds") or [])
            feature_ids.extend(item.get("manufacturingFeatureIds") or [])
        if not evidence:
            for raw, ids in weak.items():
                if native_id in raw:
                    pmi_ids.extend(ids)
                    reasons.append("PMI 文本提及但该引用未明确标注特征名，未采信为面证据")
                    break
        pmi_ids = sorted(set(pmi_ids))
        geometry_ids = sorted(set(geometry_ids))
        face_ids = sorted(set(face_ids))
        feature_ids = sorted(set(feature_ids))
        if face_ids:
            status = "EVIDENCE_LINKED"
            reasons.append("PMI 原生引用 → 统一面 ID → OCCT 面 ID 全链路可追溯")
        elif evidence:
            status = "PMI_REFERENCED_NO_FACE"
            reasons.append("有 PMI 原生引用，但统一面 ID 未映射到已验证的 OCCT 面")
        else:
            status = "CATEGORY_ONLY"
            reasons.append("CATIA 原生特征存在，未找到可追溯的 PMI 面引用")
        hint = {
            "id": f"NH_{index:03}",
            "nativeFeatureId": native_id,
            "nativeKind": kind,
            "label": rule.get("label") or kind,
            "sketch": feature.get("sketch"),
            "candidateCodes": candidates,
            "confidence": rule.get("confidence", 0.0),
            "requiresGeometryConfirmation": bool(rule.get("requiresGeometryConfirmation", True)),
            "status": status,
            "evidence": {
                "sources": ["CATIA_NATIVE_SHAPE"] + (["PMI_GEOMETRY_REF"] if evidence else []),
                "pmiIds": pmi_ids,
                "geometryIds": geometry_ids,
                "faceIds": face_ids,
                "manufacturingFeatureIds": feature_ids,
                "reasons": reasons,
            },
            "note": rule.get("note") or "规则库未定义该类别，仅记录原生事实。",
            "source": {"engine": "CATIA_COM", "method": "UNIFIED_PACKAGE_HINT"},
        }
        hints.append(hint)
        if status != "EVIDENCE_LINKED" or not candidates:
            review.append({
                "hintId": hint["id"],
                "nativeFeatureId": native_id,
                "status": status,
                "reason": "；".join(reasons),
                "route": "解析助手/工艺员",
            })

    by_kind: dict[str, dict[str, Any]] = defaultdict(lambda: {"count": 0, "linked": 0, "candidateCodes": set()})
    for hint in hints:
        row = by_kind[hint["nativeKind"]]
        row["count"] += 1
        row["linked"] += 1 if hint["status"] == "EVIDENCE_LINKED" else 0
        row["candidateCodes"].update(hint["candidateCodes"])
    summary = {
        "nativeFeatureCount": len(hints),
        "linked": sum(1 for h in hints if h["status"] == "EVIDENCE_LINKED"),
        "pmiReferencedNoFace": sum(1 for h in hints if h["status"] == "PMI_REFERENCED_NO_FACE"),
        "categoryOnly": sum(1 for h in hints if h["status"] == "CATEGORY_ONLY"),
        "reviewCount": len(review),
        "byKind": {
            kind: {**value, "candidateCodes": sorted(value["candidateCodes"])}
            for kind, value in sorted(by_kind.items())
        },
    }
    return {
        "schemaVersion": "1.0",
        "source": {
            "engine": "CATIA_COM",
            "method": "NATIVE_DESIGN_HINTS",
            "unifiedPackageHash": _identity_hash(package),
            "rulesHash": _sha256(rules),
        },
        "policy": {
            "designFeatureIsEvidenceOnly": bool(policy.get("designFeatureIsEvidenceOnly", True)),
            "geometryConfirmationRequired": bool(policy.get("geometryConfirmationRequired", True)),
            "unresolvedPolicy": policy.get("unresolvedPolicy") or "REVIEW",
        },
        "hints": hints,
        "summary": summary,
        "reviewQueue": review,
    }


def hints_for_snapshot(hints: dict[str, Any]) -> dict[str, Any]:
    """Compact projection injected into the recognizer geometry snapshot."""
    return {
        "schemaVersion": hints.get("schemaVersion"),
        "policy": hints.get("policy") or {},
        "source": hints.get("source") or {},
        "summary": hints.get("summary") or {},
        "hints": [
            {
                "id": item.get("id"),
                "nativeFeatureId": item.get("nativeFeatureId"),
                "nativeKind": item.get("nativeKind"),
                "candidateCodes": item.get("candidateCodes") or [],
                "confidence": item.get("confidence"),
                "status": item.get("status"),
                "requiresGeometryConfirmation": item.get("requiresGeometryConfirmation"),
                "faceIds": (item.get("evidence") or {}).get("faceIds") or [],
                "geometryIds": (item.get("evidence") or {}).get("geometryIds") or [],
                "pmiIds": (item.get("evidence") or {}).get("pmiIds") or [],
            }
            for item in hints.get("hints") or []
        ],
    }
