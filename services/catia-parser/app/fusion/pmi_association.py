"""PMI 标注 ↔ 几何的关联（S3.4）。

**这是第二个独立过程，不是面映射的副产品。**

- 过程一（`fusion/geometry_mapping.py`）：CATIA 原生面 ↔ OCCT 规范面；
- 过程二（本模块）：PMI 标注 ↔ 原生面 → 规范面。

R20 上 PMI 只有**特征级**引用（`零件/几何体/旋转体.1/面`），所以关联必然产生
候选集合，不可能"一步定位"。因此这里输出的是：

- 每个标注 → 若干候选组（组内是原生面 + 已映射的规范面）；
- 每组候选的形成依据（特征作用域、尺寸假设、几何量吻合、映射状态）；
- 状态：EXACT / VERIFIED / HIGH_CONFIDENCE / CANDIDATE / AMBIGUOUS / UNRESOLVED /
  CONFLICT / MANUALLY_CONFIRMED。

硬约束：
- 特征级 label ≠ 制造归属，不能凭名字确认；
- 未知尺寸类型并列生成"直径/半径/长度"三类候选，但**都不自动确认**；
- 只有"特征作用域具体 + 唯一候选 + 几何量独立吻合 + 面映射已验证"才允许 VERIFIED。
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

SCHEMA_VERSION = "langworld.pmi-association/v1"

DIAMETER = "DIAMETER"
RADIUS = "RADIUS"
LENGTH = "LENGTH"
UNKNOWN_TYPE = "UNKNOWN"

STATUS_EXACT = "EXACT"
STATUS_VERIFIED = "VERIFIED"
STATUS_HIGH = "HIGH_CONFIDENCE"
STATUS_CANDIDATE = "CANDIDATE"
STATUS_AMBIGUOUS = "AMBIGUOUS"
STATUS_UNRESOLVED = "UNRESOLVED"
STATUS_CONFLICT = "CONFLICT"
STATUS_MANUAL = "MANUALLY_CONFIRMED"

VALUE_TOL_MM = 0.05

# 这些特征是"毛坯/基体"级，作用域几乎等于整个零件，不能算作具体归属
BROAD_FEATURES = ("Shaft", "PartBody", "Body", "零件几何体")

# CATIA 界面语言（中文）与 B-Rep 构造特征链（英文）之间的别名表。
# 标注的 `geometryRefs` 给的是界面语言名（`圆形阵列.2`、`凹槽.2`），
# 而 `brepReference` 里的构造链永远是英文（`CircPattern.2_ResultOUT`、`Pocket.2`），
# 不建别名就只能靠字符串直接比较 —— 结果是"作用域筛出 0 个面"，
# 5 条标注被迫判 UNRESOLVED，其余全部退化成基体级作用域。
FEATURE_ALIAS: dict[str, str] = {
    "旋转体": "Shaft", "凸台": "Pad", "凹槽": "Pocket", "旋转槽": "Groove",
    "孔": "Hole", "螺纹": "Thread", "螺孔": "Tap", "倒圆角": "EdgeFillet",
    "倒角": "Chamfer", "圆形阵列": "CircPattern", "矩形阵列": "RectPattern",
    "用户阵列": "UserPattern", "镜像": "Mirror", "草图": "Sketch",
    "扫掠": "Sweep", "放样": "Loft", "加厚": "ThickSurface", "抽壳": "Shell",
    "拔模": "Draft", "旋转": "Revolution", "拉伸": "Extrude", "分割": "Split",
    "修剪": "Trim", "接合": "Join", "提取": "Extract", "偏置": "Offset",
    "零件几何体": "PartBody", "几何体": "Body",
}


def canonical_feature(name: Any) -> dict[str, Any]:
    """把特征名规范成 `Family.Index`，跨语言可比。

    - `圆形阵列.2` → `CircPattern.2`
    - `CircPattern.2_ResultOUT` → `CircPattern.2`
    - `EdgeFillet.22_ResultOUT` 里的实例标记 `;0-1` 一并剥离
    """
    raw = str(name or "").strip()
    if not raw:
        return {"raw": raw, "family": None, "index": None, "key": None}
    text = raw.split(";")[0].split(":")[0]
    for suffix in ("_ResultOUT", "_ResultIN", "_Result"):
        if text.endswith(suffix):
            text = text[: -len(suffix)]
    family, _, index = text.partition(".")
    family = FEATURE_ALIAS.get(family, family)
    key = f"{family}.{index}" if index else family
    return {"raw": raw, "family": family, "index": int(index) if index.isdigit() else None,
            "key": key}


# 公差类型 → 可接受的曲面类型（用于把候选缩到合理范围）
KINDS_BY_SUBTYPE: dict[str, tuple[str, ...]] = {
    "CONCENTRICITY": ("cylinder",),
    "COAXIALITY": ("cylinder",),
    "CIRCULAR_RUNOUT": ("cylinder", "torus"),
    "TOTAL_RUNOUT": ("cylinder", "torus"),
    "CIRCULARITY": ("cylinder", "cone", "torus"),
    "CYLINDRICITY": ("cylinder",),
    "STRAIGHTNESS": ("plane", "cylinder"),
    "FLATNESS": ("plane",),
    "PARALLELISM": ("plane", "cylinder"),
    "PERPENDICULARITY": ("plane", "cylinder"),
    "ANGULARITY": ("plane", "cylinder"),
    "POSITION": ("plane", "cylinder", "cone", "torus", "sphere", "bspline"),
    "SYMMETRY": ("plane",),
    "PROFILE_OF_LINE": ("bspline", "other", "cylinder", "cone"),
    "PROFILE_OF_SURFACE": ("bspline", "other", "cylinder", "cone", "plane"),
}


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _enough(left: float | None, right: float | None, tolerance: float = VALUE_TOL_MM) -> bool:
    if left is None or right is None:
        return False
    return abs(abs(left) - abs(right)) <= max(tolerance, abs(right) * 1e-3)


def scope_features(annotation: dict[str, Any]) -> dict[str, Any]:
    """从特征级引用里取作用域，并判断它是否"足够具体"。"""
    features: list[str] = []
    bodies: list[str] = []
    canonical: list[dict[str, Any]] = []
    for ref in annotation.get("geometryRefs") or []:
        if not isinstance(ref, dict):
            continue
        feature = ref.get("feature")
        body = ref.get("body")
        if feature and str(feature) not in features:
            features.append(str(feature))
            item = canonical_feature(feature)
            if item["key"] and item["key"] not in {entry["key"] for entry in canonical}:
                canonical.append(item)
        if body and str(body) not in bodies:
            bodies.append(str(body))
    specific = [item for item in canonical if item["family"] not in BROAD_FEATURES]
    return {"features": features, "bodies": bodies,
            "canonicalFeatures": [item["key"] for item in canonical],
            "specific": [item["key"] for item in specific],
            "specificity": "SPECIFIC" if specific else ("BROAD" if canonical else "NONE")}


def _face_feature_keys(face: dict[str, Any]) -> set[str]:
    return {canonical_feature(token)["key"] for token in face.get("featureChain") or []}


def scoped_faces(native_faces: list[dict[str, Any]], scope: dict[str, Any]) -> list[dict[str, Any]]:
    """按特征作用域筛原生面。

    作用域取**全部被引用特征的并集**（具体特征 + 基体特征），不能只留具体特征：
    标注常常同时引用 `圆形阵列.2` 和 `旋转体.1`（尺寸跨两者），只取具体特征
    会把基体侧的面丢掉，导致"作用域内没有吻合几何"的假结论。
    """
    wanted = {item["key"] for item in
              (canonical_feature(name) for name in scope.get("features") or []) if item["key"]}
    if wanted:
        matched = [face for face in native_faces if wanted & _face_feature_keys(face)]
        if matched:
            return matched
    return list(native_faces)


def _mapping_index(mapping: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    return {row.get("nativeFaceId"): row for row in (mapping or {}).get("mappings") or []}


def _candidate(assumption: str, faces: list[dict[str, Any]], mapping_index: dict[str, dict[str, Any]],
               basis: list[str]) -> dict[str, Any]:
    confirmed_ids: list[str] = []
    candidate_ids: list[str] = []
    mapping_status: set[str] = set()
    for face in faces:
        row = mapping_index.get(face.get("nativeFaceId")) or {}
        status = row.get("status") or STATUS_UNRESOLVED
        mapping_status.add(status)
        # S4.0 问题 6：**已确认**与**候选**分开收集。S3 把两者都塞进 geometryIds，
        # 下游（语义层）于是把候选并集当已定位几何用。
        confirmed_ids.extend(row.get("geometryIds") or [])
        candidate_ids.extend(row.get("candidateGeometryIds") or [])
    confirmed = sorted(set(confirmed_ids))
    candidates = sorted(set(candidate_ids) - set(confirmed))
    return {
        "assumption": assumption,
        "nativeFaceIds": [face.get("nativeFaceId") for face in faces],
        "confirmedGeometryIds": confirmed,
        "candidateGeometryIds": candidates,
        # 兼容旧消费方：geometryIds 只放已确认，候选走 candidateGeometryIds
        "geometryIds": confirmed,
        "geometry": [
            {"geometryId": geometry_id, "confirmed": geometry_id in confirmed}
            for geometry_id in sorted(set(confirmed) | set(candidates))
        ],
        # 几何量随候选一起带出：下游做尺寸类型判定时只认"候选自带的实测值"，
        # 不允许再回头去猜，否则 CONFIRMED_BY_GEOMETRY 就成了空口白话。
        "nativeValues": [
            {"nativeFaceId": face.get("nativeFaceId"), "catiaType": face.get("catiaType"),
             "radiusMm": face.get("radiusMm"),
             "diameterMm": (round(float(face["radiusMm"]) * 2, 6)
                            if face.get("radiusMm") is not None else None),
             "areaMm2": face.get("areaMm2")}
            for face in faces
        ],
        "faceCount": len(faces),
        "basis": basis,
        "mappingStatus": (sorted(mapping_status)[0] if len(mapping_status) == 1
                          else "MIXED" if mapping_status else STATUS_UNRESOLVED),
    }


def _diameter_candidates(faces: list[dict[str, Any]], nominal: float | None,
                         mapping_index: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    if nominal is None:
        return []
    hits = [face for face in faces
            if _enough(_number(face.get("radiusMm")) * 2 if face.get("radiusMm") else None, nominal)]
    if not hits:
        return []
    return [_candidate(DIAMETER, hits, mapping_index,
                       [f"圆柱直径 ≈ 公称 {nominal}", "特征作用域内唯一几何量吻合"])]


def _radius_candidates(faces: list[dict[str, Any]], nominal: float | None,
                       mapping_index: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    if nominal is None:
        return []
    hits = [face for face in faces if _enough(_number(face.get("radiusMm")), nominal)]
    if not hits:
        return []
    return [_candidate(RADIUS, hits, mapping_index, [f"半径 ≈ 公称 {nominal}"])]


def _plane_distance(first: dict[str, Any], second: dict[str, Any]) -> float | None:
    plane_a, plane_b = first.get("plane") or {}, second.get("plane") or {}
    normal = plane_a.get("normal")
    origin_a, origin_b = plane_a.get("originMm"), plane_b.get("originMm")
    if not normal or not origin_a or not origin_b:
        return None
    normal_b = plane_b.get("normal")
    if normal_b:
        dot = abs(sum(normal[i] * normal_b[i] for i in range(3)))
        if dot < 0.999:
            return None  # 不平行，不能当间距
    return abs(sum((origin_b[i] - origin_a[i]) * normal[i] for i in range(3)))


def _length_candidates(faces: list[dict[str, Any]], nominal: float | None,
                       mapping_index: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    if nominal is None:
        return []
    planes = [face for face in faces if (face.get("plane") or {}).get("normal")]
    pairs: list[tuple[dict[str, Any], dict[str, Any], float]] = []
    for index, first in enumerate(planes):
        for second in planes[index + 1:]:
            gap = _plane_distance(first, second)
            if gap is None or not _enough(gap, nominal):
                continue
            pairs.append((first, second, gap))
    if not pairs:
        return []
    candidates: list[dict[str, Any]] = []
    for first, second, gap in pairs[:12]:
        candidate = _candidate(LENGTH, [first, second], mapping_index,
                               [f"两面间距 {gap:.3f} ≈ 公称 {nominal}"])
        candidate["gapMm"] = round(gap, 6)
        candidate["geometry"] = [{"geometryId": geometry_id, "gapMm": round(gap, 6)}
                                 for geometry_id in candidate["geometryIds"]]
        candidates.append(candidate)
    return candidates


def associate(annotation: dict[str, Any], native_faces: list[dict[str, Any]],
              mapping: dict[str, Any] | None) -> dict[str, Any]:
    native_type = str(annotation.get("type") or "")
    fields = annotation.get("fields") or {}
    scope = scope_features(annotation)
    faces = scoped_faces(native_faces, scope)
    mapping_index = _mapping_index(mapping)
    row: dict[str, Any] = {
        "nativeId": annotation.get("id"), "nativeName": annotation.get("name"),
        "nativeType": native_type, "scope": scope, "scopedFaceCount": len(faces),
        "nominal": None, "candidates": [], "status": STATUS_UNRESOLVED,
        "reasons": [], "typeAmbiguity": False,
    }

    if "Dimension" in native_type:
        nominal = _number((fields.get("dimension_limit") or {}).get("nominalValue"))
        row["nominal"] = nominal
        groups = {
            DIAMETER: _diameter_candidates(faces, nominal, mapping_index),
            RADIUS: _radius_candidates(faces, nominal, mapping_index),
            LENGTH: _length_candidates(faces, nominal, mapping_index),
        }
        non_empty = {name: value for name, value in groups.items() if value}
        row["hypotheses"] = {name: len(value) for name, value in groups.items()}
        row["candidates"] = [item for value in groups.values() for item in value]
        if len(non_empty) > 1:
            row["typeAmbiguity"] = True
            row["reasons"].append(
                "尺寸类型无原生判据：直径/半径/长度假设各自都能找到吻合几何，不自动定类")
        if not non_empty:
            row["status"] = STATUS_UNRESOLVED
            row["reasons"].append("作用域内没有与公称值吻合的几何")
            return _finalize(row, scope)
    elif "Roughness" in native_type:
        row["candidates"] = [_candidate("SURFACE", faces, mapping_index,
                                        ["特征作用域内的面；粗糙度参数与单位不可读"])] if faces else []
    elif native_type.startswith("FTA_") and ("Datum" in native_type or "ReferenceFrame" in native_type):
        row["candidates"] = [_candidate("DATUM_FEATURE", faces, mapping_index,
                                        ["基准特征对应的作用域面"])] if faces else []
    elif native_type in ("FTA_Text", "FTA_FlagNote"):
        row["status"] = STATUS_UNRESOLVED
        row["reasons"].append("文本类标注没有几何目标")
        return _finalize(row, scope)
    else:
        sub_type = _sub_type(native_type)
        kinds = KINDS_BY_SUBTYPE.get(sub_type)
        filtered = [face for face in faces if _kinds(face) & set(kinds)] if kinds else faces
        basis = [f"形位公差 {sub_type} 的可接受曲面类型"]
        row["candidates"] = [_candidate("TOLERANCE_TARGET", filtered, mapping_index, basis)] if filtered else []

    row["status"], row["reasons"] = _verdict(row, scope)
    return _finalize(row, scope)


def _finalize(row: dict[str, Any], scope: dict[str, Any]) -> dict[str, Any]:
    """统一补上"候选组是否可用于确认"，并把确认/候选几何身份分开。"""
    total = sum(int(candidate.get("faceCount") or 0) for candidate in row.get("candidates") or [])
    row["candidateSetUsable"] = bool(scope["specificity"] == "SPECIFIC" and total == 1)
    row["candidateFaceTotal"] = total
    confirmed = {geometry_id for candidate in row.get("candidates") or []
                 for geometry_id in candidate.get("confirmedGeometryIds") or []}
    candidates = {geometry_id for candidate in row.get("candidates") or []
                  for geometry_id in candidate.get("candidateGeometryIds") or []}
    located = (row.get("status") in (STATUS_VERIFIED, STATUS_HIGH, STATUS_MANUAL)
               and scope["specificity"] == "SPECIFIC")
    row["confirmedGeometryIds"] = sorted(confirmed) if located else []
    row["candidateGeometryIds"] = sorted(candidates | (confirmed - set(row["confirmedGeometryIds"])))
    return row


def _kinds(face: dict[str, Any]) -> set[str]:
    """CATIA 选中元素类型 → 规范曲面类型集合。

    必须走 `geometry_mapping.native_kind`：CATIA 的 `PlanarFace/CylindricalFace`
    去掉 `Face` 后缀会变成 `planar/cylindrical`，与规范侧的 `plane/cylinder`
    对不上，类型筛选会永远筛空（曾经导致所有形位公差标注都判"无候选面"）。
    """
    from .geometry_mapping import native_kind

    return set(native_kind(face))


def _sub_type(native_type: str) -> str:
    name = native_type.replace("FTA_", "")
    table = {"Concentricity": "CONCENTRICITY", "CircularRunOut": "CIRCULAR_RUNOUT",
             "Circularity": "CIRCULARITY", "Straightness": "STRAIGHTNESS",
             "Flatness": "FLATNESS", "Cylindricity": "CYLINDRICITY",
             "Parallelism": "PARALLELISM", "Perpendicularity": "PERPENDICULARITY",
             "Angularity": "ANGULARITY", "Position": "POSITION", "Symmetry": "SYMMETRY",
             "TotalRunOut": "TOTAL_RUNOUT", "ProfileOfLine": "PROFILE_OF_LINE",
             "ProfileOfSurface": "PROFILE_OF_SURFACE"}
    return table.get(name, "UNKNOWN")


def _verdict(row: dict[str, Any], scope: dict[str, Any]) -> tuple[str, list[str]]:
    candidates = row["candidates"]
    if not candidates:
        return STATUS_UNRESOLVED, ["无候选面"]
    mapping_statuses = {candidate.get("mappingStatus") for candidate in candidates}
    mapped = all(status in (STATUS_VERIFIED, STATUS_HIGH, STATUS_MANUAL) for status in mapping_statuses)
    face_total = sum(candidate.get("faceCount") or 0 for candidate in candidates)
    if row.get("typeAmbiguity"):
        return STATUS_CANDIDATE, row["reasons"] + ["类型未定，候选保留但不确认"]

    # 作用域只到基体级（旋转体.1/零件几何体）时，候选组就是"该特征生成的一大片面"，
    # 这些面之间的差别恰恰是标注要指定的东西。此时任何"唯一/少面"都只是碰上运气，
    # 不允许升到 HIGH_CONSIDENCE，更不允许确认归属。
    if scope["specificity"] != "SPECIFIC":
        return STATUS_CANDIDATE, [
            "标注只引用了基体级特征，候选组覆盖该特征的大量面，无法据此确认制造归属"]

    if len(candidates) == 1 and face_total == 1 and mapped:
        return STATUS_VERIFIED, ["具体特征作用域 + 唯一候选面 + 面映射已验证"]
    if len(candidates) == 1 and face_total <= 2 and mapped:
        return STATUS_HIGH, ["具体特征作用域 + 极少候选面 + 面映射已验证"]
    if len(candidates) == 1:
        return STATUS_CANDIDATE, [f"具体特征作用域但候选含 {face_total} 个面或面映射未全部验证"]
    if all(candidate.get("faceCount") == 1 for candidate in candidates):
        return STATUS_AMBIGUOUS, [f"{len(candidates)} 个候选都能解释该标注，且无区分证据"]
    return STATUS_CANDIDATE, [f"保留 {len(candidates)} 组候选，等人工核对"]


def run(pmi_payload: dict[str, Any], native_payload: dict[str, Any],
        mapping: dict[str, Any] | None = None) -> dict[str, Any]:
    native_faces = [face for face in native_payload.get("faces") or [] if not face.get("readError")]
    rows = [associate(annotation, native_faces, mapping)
            for annotation in pmi_payload.get("annotations") or []]
    by_native = {row["nativeId"]: row for row in rows}
    counts: dict[str, int] = {}
    for row in rows:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
    usable = [row for row in rows if row["candidates"]]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": {"nativeDigest": native_payload.get("geometryDigest"),
                   "pmiAnnotations": len(rows), "mappingDigest": mapping.get("digest") if mapping else None},
        "summary": {
            "annotations": len(rows),
            "withCandidates": len(usable),
            "candidateCoverage": round(len(usable) / len(rows), 4) if rows else None,
            "statusCounts": counts,
            "verified": counts.get(STATUS_VERIFIED, 0),
            "highConfidence": counts.get(STATUS_HIGH, 0),
            "candidate": counts.get(STATUS_CANDIDATE, 0),
            "ambiguous": counts.get(STATUS_AMBIGUOUS, 0),
            "unresolved": counts.get(STATUS_UNRESOLVED, 0),
            "typeAmbiguity": sum(1 for row in rows if row.get("typeAmbiguity")),
            "note": "候选覆盖率 ≠ 准确率；准确率需人工真值集",
        },
        "byNativeId": by_native,
        "rows": rows,
    }


def association_digest(payload: dict[str, Any]) -> str:
    core = sorted(
        ({"nativeId": row.get("nativeId"), "status": row.get("status"),
          "nativeFaceIds": sorted({fid for candidate in row.get("candidates") or []
                                   for fid in candidate.get("nativeFaceIds") or []})}
         for row in payload.get("rows") or []),
        key=lambda item: item["nativeId"] or "")
    return hashlib.sha256(json.dumps(core, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def confirm(payload: dict[str, Any], native_id: str, face_ids: list[str], *,
            reviewer: str, reason: str,
            acknowledge_conflict: bool = False,
            known_faces: set[str] | None = None,
            scope_key: str | None = None) -> dict[str, Any]:
    """人工确认：校验入参 → 只改这一条标注 → 保留算法判定。

    S4.0 问题 7：S3 的 `confirm` 对空审核人、空依据、候选集外的面一律照收，
    等于"人工确认"这块最需要留痕的地方没有门禁。
    """
    row = (payload.get("byNativeId") or {}).get(native_id)
    if row is None:
        raise ValueError(f"本作业不存在该标注：{native_id}")
    errors: list[str] = []
    if not str(reviewer or "").strip():
        errors.append("缺少审核人：人工确认必须留痕")
    if not str(reason or "").strip():
        errors.append("缺少审核依据：不得无依据确认")
    if not face_ids:
        errors.append("必须指定至少一个原生面")
    allowed = {fid for candidate in row.get("candidates") or []
               for fid in candidate.get("nativeFaceIds") or []}
    invalid = [fid for fid in face_ids if fid not in allowed]
    if invalid:
        errors.append(f"面不在该标注的候选集合内：{invalid}")
    if known_faces is not None:
        unknown = [fid for fid in face_ids if fid not in known_faces]
        if unknown:
            errors.append(f"面不属于本作业原生几何：{unknown}")
    if row.get("status") == STATUS_CONFLICT and not acknowledge_conflict:
        errors.append("该标注处于 CONFLICT：必须显式承认冲突结论后才能人工确认")
    payload_scope = (payload.get("source") or {}).get("scopeKey")
    if scope_key and payload_scope and scope_key != payload_scope:
        errors.append(f"作业作用域不匹配：请求 {scope_key} / 产物 {payload_scope}")
    if errors:
        raise ValueError("；".join(errors))
    row["algorithmVerdict"] = {"status": row["status"], "reasons": row.get("reasons"),
                               "candidateGeometryIds": list(row.get("candidateGeometryIds") or [])}
    row["status"] = STATUS_MANUAL
    row["manual"] = {"reviewer": reviewer, "reason": reason,
                     "nativeFaceIds": list(face_ids),
                     "acknowledgedConflict": bool(acknowledge_conflict),
                     "scopeKey": scope_key}
    return payload


def main(argv: list[str] | None = None) -> int:
    """CLI：PMI 标注 ↔ 原生/规范几何，输出 pmi-associations.json。"""
    import argparse
    from pathlib import Path

    parser = argparse.ArgumentParser(description="PMI 几何关联")
    parser.add_argument("--model", required=True, help="native-model.json（含 pmi.annotations）")
    parser.add_argument("--native", required=True, help="native-geometry.json")
    parser.add_argument("--mapping", help="geometry-mappings.json，缺省则只到原生面")
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)

    def load(path: str) -> dict[str, Any]:
        return json.loads(Path(path).read_text(encoding="utf-8"))

    model = load(args.model)
    pmi_payload = model.get("pmi") or model
    payload = run(pmi_payload, load(args.native), load(args.mapping) if args.mapping else None)
    payload["digest"] = association_digest(payload)
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(payload["summary"], ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
