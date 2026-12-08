"""跨引擎几何映射（S3.2）。

**这里不是"按序号对齐"的改写，而是换了一套身份模型：**

- 原生侧身份 `nativeFaceId = NF-<BRep 引用名摘要>`，来自 CATIA 的 B-Rep 名字，
  与顺序无关；引用名缺失才退回 `NF-#0042` 并标 `ORDINAL`。
- 规范侧身份 `geometryId = S001-F000123`，来自 OCCT 单次遍历注册表
  （`geometry-context.json`），全作业唯一。
- 两者之间只有**证据关系**，没有"第 N 个面对第 N 个面"的假设。

证据分级（弱→强）：类型 → 面积 → 周长/半径 → 形心距离 → 法向/轴向。
判定规则写死在 `classify()` 里，任何"只有面积相同"或"唯一候选"都不足以
升到 VERIFIED——这是 AUD-02/AUD-04 的直接门禁。

坐标系：CATIA 与 STEP 通常同属零件坐标系，但**必须验证**。`frame_check()`
先用面积配对样本估计形心偏移；偏移不成立时禁用位置证据（而不是忽略差异），
并把原因写进映射表，避免"看起来验过了"。
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any, Iterable

SCHEMA_VERSION = "langworld.geometry-mapping/v1"

# 面积/周长：相对 + 绝对双阈值。STEP 往返会有微小数值差，但不会差 0.1% 以上。
AREA_REL_TOL = 1e-3
AREA_ABS_TOL = 1e-3
PERIMETER_REL_TOL = 2e-3
PERIMETER_ABS_TOL = 5e-3
RADIUS_REL_TOL = 1e-3
RADIUS_ABS_TOL = 1e-3

# 位置：同坐标系下应当几乎重合；跨坐标系时整体偏移会明显更大。
POSITION_TOL_MM = 0.05
FRAME_TOL_MM = 0.5
DIRECTION_DOT_TOL = 0.999

# CATIA 选中元素类型 → 规范曲面类型（可多选，因为 CATIA 的 "Face" 是泛称）
KIND_BY_CATIA_TYPE: dict[str, tuple[str, ...]] = {
    "PlanarFace": ("plane",),
    "CylindricalFace": ("cylinder",),
    "ConicalFace": ("cone",),
    "ToroidalFace": ("torus",),
    "SphericalFace": ("sphere",),
    "Face": ("bspline", "other", "cylinder", "cone", "torus", "sphere", "plane"),
}

STATUS_EXACT = "EXACT"
STATUS_VERIFIED = "VERIFIED"
STATUS_HIGH = "HIGH_CONFIDENCE"
STATUS_CANDIDATE = "CANDIDATE"
STATUS_AMBIGUOUS = "AMBIGUOUS"
STATUS_UNRESOLVED = "UNRESOLVED"
STATUS_CONFLICT = "CONFLICT"
STATUS_MANUAL = "MANUALLY_CONFIRMED"


def _close(measured: Any, expected: Any, *, rel: float, absolute: float) -> bool:
    try:
        left, right = float(measured), float(expected)
    except (TypeError, ValueError):
        return False
    return abs(left - right) <= max(absolute, abs(right) * rel)


def _distance(left: Iterable[float] | None, right: Iterable[float] | None) -> float | None:
    if not left or not right:
        return None
    try:
        return math.sqrt(sum((float(a) - float(b)) ** 2 for a, b in zip(list(left)[:3], list(right)[:3])))
    except (TypeError, ValueError):
        return None


def _dot(left: Iterable[float] | None, right: Iterable[float] | None) -> float | None:
    if not left or not right:
        return None
    try:
        pairs = list(zip(list(left)[:3], list(right)[:3]))
        return abs(sum(float(a) * float(b) for a, b in pairs))
    except (TypeError, ValueError):
        return None


def native_kind(face: dict[str, Any]) -> tuple[str, ...]:
    catia_type = str(face.get("catiaType") or "")
    candidates = KIND_BY_CATIA_TYPE.get(catia_type)
    if candidates:
        return candidates
    # 类型未识别：允许任何规范类型，但证据强度天然更低
    return ("plane", "cylinder", "cone", "torus", "sphere", "bspline", "other")


def _face_axis_dir(native: dict[str, Any]) -> list[float] | None:
    axis = native.get("axis") or {}
    return axis.get("dir")


def _registry_axis_dir(record: dict[str, Any]) -> list[float] | None:
    return record.get("axisDir")


def frame_check(native_faces: list[dict[str, Any]], records: list[dict[str, Any]]) -> dict[str, Any]:
    """用"面积唯一配对"的样本估计两引擎的坐标系一致性。

    只有明确同坐标系才允许把形心距离当证据；不一致时必须显式禁用，
    不能"当没看见"——AUD-02 明确禁止忽略位置差异。
    """
    pairs: list[dict[str, Any]] = []
    for face in native_faces:
        area = face.get("areaMm2")
        if area is None:
            continue
        kinds = native_kind(face)
        matches = [record for record in records
                   if record.get("kind") in kinds
                   and _close(area, record.get("areaMm2"), rel=AREA_REL_TOL, absolute=AREA_ABS_TOL)]
        if len(matches) != 1:
            continue
        distance = _distance(face.get("centroidMm"), matches[0].get("centroidMm"))
        if distance is None:
            continue
        pairs.append({"nativeFaceId": face.get("nativeFaceId"),
                      "geometryId": matches[0].get("geometryId"), "distance": distance})
    distances = sorted(pair["distance"] for pair in pairs)
    if not distances:
        return {"frame": "UNVERIFIED", "positionEvidenceAllowed": False, "samples": 0,
                "reason": "没有同时具备面积与形心的配对样本，无法验证坐标系"}
    median = distances[len(distances) // 2]
    within = sum(1 for value in distances if value <= FRAME_TOL_MM)
    consistent = within >= max(3, int(len(distances) * 0.6)) and median <= FRAME_TOL_MM
    return {
        "frame": "SAME_FRAME" if consistent else "FRAME_MISMATCH",
        "positionEvidenceAllowed": consistent,
        "samples": len(distances),
        "medianDistanceMm": round(median, 4),
        "maxDistanceMm": round(distances[-1], 4),
        "withinTolerance": within,
        "reason": ("面积唯一配对样本的形心偏移在容差内" if consistent
                   else "配对样本形心系统性偏移：坐标系不同或存在变换，位置证据禁用"),
        "sample": pairs[:5],
    }


def build_candidates(face: dict[str, Any], records: list[dict[str, Any]],
                     *, position_allowed: bool) -> list[dict[str, Any]]:
    """单个原生面的候选集与逐项证据。候选不受面积阈值排除，只按证据强弱排序。"""
    kinds = native_kind(face)
    candidates: list[dict[str, Any]] = []
    for record in records:
        if record.get("kind") not in kinds:
            continue
        evidence: list[dict[str, Any]] = []
        area_ok = _close(face.get("areaMm2"), record.get("areaMm2"),
                         rel=AREA_REL_TOL, absolute=AREA_ABS_TOL)
        evidence.append({"type": "KIND", "agree": True,
                         "detail": f"{face.get('catiaType')}→{record.get('kind')}"})
        area_ratio = None
        if face.get("areaMm2") and record.get("areaMm2"):
            area_ratio = round(float(record["areaMm2"]) / float(face["areaMm2"]), 6)
        evidence.append({"type": "AREA", "agree": area_ok, "ratio": area_ratio,
                         "native": face.get("areaMm2"), "geometry": record.get("areaMm2")})

        perimeter_ok = _close(face.get("perimeterMm"), record.get("perimeterMm"),
                              rel=PERIMETER_REL_TOL, absolute=PERIMETER_ABS_TOL)
        if face.get("perimeterMm") is not None and record.get("perimeterMm") is not None:
            evidence.append({"type": "PERIMETER", "agree": perimeter_ok,
                             "native": face.get("perimeterMm"), "geometry": record.get("perimeterMm")})

        radius_ok = _close(face.get("radiusMm"), record.get("radiusMm"),
                           rel=RADIUS_REL_TOL, absolute=RADIUS_ABS_TOL)
        if face.get("radiusMm") is not None and record.get("radiusMm") is not None:
            evidence.append({"type": "RADIUS", "agree": radius_ok,
                             "native": face.get("radiusMm"), "geometry": record.get("radiusMm")})

        distance = _distance(face.get("centroidMm"), record.get("centroidMm"))
        if distance is not None:
            evidence.append({"type": "POSITION", "agree": distance <= POSITION_TOL_MM,
                             "distanceMm": round(distance, 4),
                             "usable": position_allowed,
                             "note": "" if position_allowed else "坐标系未验证，位置证据不参与判定"})

        native_normal = (face.get("plane") or {}).get("normal")
        geometry_normal = record.get("normal") or _normal_from_axis(record)
        dot = _dot(native_normal, geometry_normal)
        if dot is not None:
            evidence.append({"type": "DIRECTION", "agree": dot >= DIRECTION_DOT_TOL,
                             "dot": round(dot, 6)})

        native_dir = _face_axis_dir(face)
        axis_dot = _dot(native_dir, _registry_axis_dir(record))
        if axis_dot is not None and native_normal is None:
            evidence.append({"type": "AXIS_DIRECTION", "agree": axis_dot >= DIRECTION_DOT_TOL,
                             "dot": round(axis_dot, 6)})

        score = _score(evidence, position_allowed)
        candidates.append({"geometryId": record.get("geometryId"), "kind": record.get("kind"),
                           "evidence": evidence, "score": score,
                           "areaAgree": area_ok})
    candidates.sort(key=lambda item: (-item["score"], item["geometryId"]))
    return candidates


def _normal_from_axis(record: dict[str, Any]) -> list[float] | None:
    return None


def _score(evidence: list[dict[str, Any]], position_allowed: bool) -> float:
    weights = {"KIND": 0.0, "AREA": 0.35, "PERIMETER": 0.15, "RADIUS": 0.2,
               "POSITION": 0.2, "DIRECTION": 0.05, "AXIS_DIRECTION": 0.05}
    total = 0.0
    for item in evidence:
        if item["type"] == "POSITION" and not position_allowed:
            continue
        if item.get("agree"):
            total += weights.get(item["type"], 0.0)
    return round(total, 4)


def classify(face: dict[str, Any], candidates: list[dict[str, Any]],
             *, position_allowed: bool) -> tuple[str, list[str]]:
    """判定状态：面积是必要条件，但**只有面积**永远不够。

    VERIFIED 需要三项独立量同时一致：面积 + 位置 + （周长/半径/法向/轴向）。
    只有面积+位置记 HIGH_CONFIDENCE；只有面积记 CANDIDATE。
    """
    reasons: list[str] = []
    if not candidates:
        return STATUS_UNRESOLVED, ["无同类型候选面"]

    agreeing = [candidate for candidate in candidates if candidate["areaAgree"]]
    if not agreeing:
        return STATUS_UNRESOLVED, ["同类型候选面积全部不符（未用固定阈值排除，全部列出）"]

    def metrics(candidate: dict[str, Any]) -> set[str]:
        return {item["type"] for item in candidate["evidence"]
                if item.get("agree") and item["type"] != "KIND"}

    sized = {"PERIMETER", "RADIUS"}
    directional = {"DIRECTION", "AXIS_DIRECTION"}

    if position_allowed:
        positioned = [candidate for candidate in agreeing
                      if "POSITION" in metrics(candidate)]
        if positioned:
            best_score = max(candidate["score"] for candidate in positioned)
            leaders = [candidate for candidate in positioned if candidate["score"] == best_score]
            if len(leaders) > 1:
                return STATUS_AMBIGUOUS, [f"{len(leaders)} 个候选的形心与几何量同时匹配，无法区分"]
            best = leaders[0]
            items = metrics(best)
            if (sized & items) or (directional & items):
                return STATUS_VERIFIED, ["面积 + 形心位置 + 独立几何量（周长/半径/方向）三项一致"]
            return STATUS_HIGH, ["面积 + 形心位置一致，但缺少第二类独立几何量佐证"]

    if position_allowed:
        # 坐标系已验证、面也有形心，却没有任何候选位置吻合：这是矛盾证据，
        # 不能升级为 HIGH_CONFIDENCE，更不能绑定（曾经因此把三个不同位置的倒角面绑到同一规范面）。
        return STATUS_CANDIDATE, ["面积吻合但形心位置均不一致：坐标系已验证，属矛盾证据，不绑定"]

    if len(agreeing) == 1:
        items = metrics(agreeing[0])
        if (sized & items) or (directional & items):
            return STATUS_HIGH, ["面积 + 周长/半径/方向一致；坐标系未验证，位置不参与判定"]
        return STATUS_CANDIDATE, ["仅面积与类型一致，属弱证据"]
    if not position_allowed:
        return STATUS_AMBIGUOUS, [f"{len(agreeing)} 个候选面积一致且坐标系未验证，无法进一步区分"]
    return STATUS_AMBIGUOUS, [f"{len(agreeing)} 个候选面积一致且位置不可用"]


def _group_signature(group: list[dict[str, Any]]) -> dict[str, Any]:
    kinds = {record.get("kind") for record in group}
    return {
        "kind": kinds.pop() if len(kinds) == 1 else "mixed",
        "areaSum": round(sum(float(record.get("areaMm2") or 0.0) for record in group), 6),
        "count": len(group),
    }


def split_merge_candidates(face: dict[str, Any], records: list[dict[str, Any]],
                           used: set[str]) -> list[dict[str, Any]]:
    """未收敛到 1:1 时，尝试"原生一个面 = 规范多个面"（拆分）的组合覆盖。

    判定用**面积总和对齐 + 类型一致**，并把覆盖率写进证据；
    组合面之间必须邻接（同一组曲面的拆分面共享边），否则不算覆盖。
    """
    kinds = native_kind(face)
    pool = [record for record in records if record.get("kind") in kinds
            and record.get("geometryId") not in used and record.get("areaMm2")]
    target = face.get("areaMm2")
    if not target or len(pool) < 2:
        return []
    target = float(target)
    tolerance = max(AREA_ABS_TOL, target * AREA_REL_TOL)
    hits: list[dict[str, Any]] = []

    # 两两组合已经足够覆盖"整周圆柱被剖成两半"这类实际拆分；三面以上组合代价高且易过拟合。
    for index, first in enumerate(pool):
        first_area = float(first["areaMm2"])
        if first_area > target + tolerance:
            continue
        for second in pool[index + 1:]:
            total = first_area + float(second["areaMm2"])
            if abs(total - target) > tolerance:
                continue
            neighbours = set(first.get("neighbourGeometryIds") or [])
            if second["geometryId"] not in neighbours:
                continue
            hit = {
                "geometryIds": [first["geometryId"], second["geometryId"]],
                "evidence": [{"type": "AREA_COVERAGE",
                              "detail": f"{first_area:.3f}+{float(second['areaMm2']):.3f}≈{target:.3f}"},
                             {"type": "ADJACENCY",
                              "detail": f"{first['geometryId']} 与 {second['geometryId']} 共享边"}],
                "coverage": round(total / target, 6),
                "relation": "ONE_TO_MANY",
            }
            centroid = _weighted_centroid([first, second])
            native_centroid = face.get("centroidMm")
            if centroid is not None and native_centroid:
                distance = _distance(native_centroid, centroid)
                if distance is not None:
                    hit["weightedCentroidMm"] = [round(value, 6) for value in centroid]
                    hit["centroidDistanceMm"] = round(distance, 4)
            hits.append(hit)
    # 面积和只能说明"凑得上"，真正决定是否绑定的是加权形心是否重合，故按形心误差排序。
    hits.sort(key=lambda item: (item.get("centroidDistanceMm") is None,
                                item.get("centroidDistanceMm") or 0.0,
                                abs(item["coverage"] - 1.0)))
    return hits[:40]


def _weighted_centroid(records: list[dict[str, Any]]) -> list[float] | None:
    """按面积加权的组合形心：拆分面面积悬殊时算术平均会明显偏离真实形心。"""
    total = 0.0
    accum = [0.0, 0.0, 0.0]
    for record in records:
        area = record.get("areaMm2")
        centroid = record.get("centroidMm")
        if not area or not centroid:
            return None
        total += float(area)
        for index, value in enumerate(list(centroid)[:3]):
            accum[index] += float(area) * float(value)
    if total <= 0:
        return None
    return [value / total for value in accum]


def _split_position_ok(face: dict[str, Any], split: dict[str, Any],
                       records: list[dict[str, Any]]) -> bool:
    """拆分组合的位置校验：拆分面的**面积加权形心**应落在原生面形心附近。

    注意这里必须是面积加权，不能是算术平均：整周圆柱被剖成两个等面积半柱面时
    两者恰好相同，但被孔/槽切断的圆锥面往往剖成 10.2 / 4.05 这种悬殊两块，
    算术平均会偏出几毫米，从而把正确的拆分误判成"面积凑巧相加"
    （曾经因此漏绑 4 个倒角锥面）。
    """
    native_centroid = face.get("centroidMm")
    if not native_centroid:
        return False
    members = [next((item for item in records if item.get("geometryId") == geometry_id), {})
               for geometry_id in split["geometryIds"]]
    centroid = _weighted_centroid(members)
    if centroid is None:
        return False
    distance = _distance(native_centroid, centroid)
    if distance is None:
        return False
    spread = max((_distance(native_centroid, member.get("centroidMm")) or 0.0) for member in members)
    return distance <= max(POSITION_TOL_MM, spread * 0.02)


def map_geometry(native_payload: dict[str, Any], registry: dict[str, Any], *,
                 allow_split_merge: bool = True) -> dict[str, Any]:
    native_faces = [face for face in native_payload.get("faces") or [] if not face.get("readError")]
    records = [record for record in registry.get("faces") or []]
    frame = frame_check(native_faces, records)
    position_allowed = bool(frame.get("positionEvidenceAllowed"))

    mappings: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    claim: dict[str, list[str]] = {}
    claimed: set[str] = set()

    for face in native_faces:
        candidates = build_candidates(face, records, position_allowed=position_allowed)
        status, reasons = classify(face, candidates, position_allowed=position_allowed)
        record: dict[str, Any] = {
            "nativeFaceId": face.get("nativeFaceId"),
            "nativeOrdinal": face.get("ordinal"),
            "catiaType": face.get("catiaType"),
            "relation": "NONE",
            "geometryIds": [],
            "status": status,
            "reasons": reasons,
            "candidateCount": len(candidates),
            "candidates": candidates[:8],
        }
        leading = [candidate for candidate in candidates if candidate["areaAgree"]]
        if status != STATUS_VERIFIED and leading:
            best_score = max(candidate["score"] for candidate in leading)
            record["candidateGeometryIds"] = [candidate["geometryId"] for candidate in leading
                                              if candidate["score"] == best_score][:3]
        if status == STATUS_VERIFIED:
            chosen = next(candidate for candidate in candidates
                          if candidate["areaAgree"] and candidate["score"] == max(
                              item["score"] for item in candidates if item["areaAgree"]))
            record["relation"] = "ONE_TO_ONE"
            record["geometryIds"] = [chosen["geometryId"]]
            claim.setdefault(chosen["geometryId"], []).append(face.get("nativeFaceId"))
            if chosen["geometryId"] in claimed:
                record["status"] = STATUS_CONFLICT
                record["reasons"] = [f"{chosen['geometryId']} 已被另一个原生面认领：疑似重复面或证据不足"]
                conflicts.append({"code": "DUPLICATE_CLAIM", "geometryId": chosen["geometryId"],
                                  "nativeFaceIds": claim[chosen["geometryId"]],
                                  "resolution": "保留双方证据，标 CONFLICT 等人工确认"})
            else:
                claimed.add(chosen["geometryId"])
        elif status == STATUS_AMBIGUOUS:
            # 未解决的 N:M：候选并列，**不绑定**。给 geometryIds 会让覆盖率把
            # "没定下来"算成"已定位"，正是 S3.2 要杜绝的指标灌水。
            leaders = [candidate for candidate in candidates if candidate["areaAgree"]][:3]
            record["candidateGeometryIds"] = [candidate["geometryId"] for candidate in leaders]
            record["candidateRelation"] = "MANY_TO_MANY"
            record["reasons"] = list(record["reasons"]) + ["N:M 未解决：只保留候选，不绑定"]
        elif status in (STATUS_CANDIDATE, STATUS_UNRESOLVED) and allow_split_merge:
            # 整周圆柱在 OCCT 侧常被剖成两个半柱面（面积比 0.5），此时 1:1 必然对不上，
            # 必须走"原生一个面 = 规范两个相邻面"的组合覆盖判定。
            splits = split_merge_candidates(face, records, used=set(claimed))
            exact = [item for item in splits if abs(item["coverage"] - 1.0) <= AREA_REL_TOL]
            verified = [item for item in exact if _split_position_ok(face, item, records)]
            if exact and not verified:
                record["candidateGeometryIds"] = exact[0]["geometryIds"]
                record["reasons"] = ["面积和与共享边成立，但组合面形心与原生面形心不吻合，不绑定"]
            if verified:
                best = verified[0]
                record["relation"] = "ONE_TO_MANY"
                record["geometryIds"] = best["geometryIds"]
                record["status"] = STATUS_HIGH
                record["reasons"] = [
                    "原生一个面被规范侧拆成两个相邻面：面积和、共享边、组合形心三项同时成立"]
                record["candidates"] = exact[:3]
                claimed.update(best["geometryIds"])
                for geometry_id in best["geometryIds"]:
                    claim.setdefault(geometry_id, []).append(face.get("nativeFaceId"))
        mappings.append(record)

    # 冲突：一个规范面被两个原生面以 VERIFIED 级别同时认领
    for geometry_id, owners in claim.items():
        if len(owners) > 1:
            conflicts.append({"code": "DUPLICATE_CLAIM", "geometryId": geometry_id,
                              "nativeFaceIds": owners,
                              "resolution": "全部降级为 CONFLICT，等待人工确认"})
            for mapping in mappings:
                if mapping.get("nativeFaceId") in owners and mapping["status"] in (
                        STATUS_VERIFIED, STATUS_HIGH):
                    mapping["status"] = STATUS_CONFLICT
                    mapping["reasons"] = [f"{geometry_id} 被 {len(owners)} 个原生面同时认领"]

    if allow_split_merge:
        mappings = _merge_pass(mappings, native_faces, records)

    summary = _summary(mappings, native_payload, registry, frame)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": {
            "nativeDigest": native_payload.get("geometryDigest"),
            "nativeSchema": native_payload.get("schemaVersion"),
            "geometryDigest": registry.get("source", {}).get("digest"),
            "geometrySource": registry.get("source"),
            "nativeFaceCount": len(native_faces),
            "geometryFaceCount": len(records),
        },
        "units": "mm",
        "coordinateFrame": frame,
        "summary": summary,
        "mappings": mappings,
        "conflicts": conflicts,
    }


def _merge_pass(mappings: list[dict[str, Any]], native_faces: list[dict[str, Any]],
                records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """多对一：多个原生面被 OCCT 合成一个面。只给候选，不确认（N:1 属推断）。"""
    claimed = {geometry_id for mapping in mappings for geometry_id in mapping["geometryIds"]}
    unresolved = [mapping for mapping in mappings if mapping["status"] == STATUS_UNRESOLVED
                  and mapping.get("nativeFaceId")]
    face_by_id = {face.get("nativeFaceId"): face for face in native_faces}
    for record in records:
        geometry_id = record.get("geometryId")
        if geometry_id in claimed or not record.get("areaMm2"):
            continue
        pool = [mapping for mapping in unresolved if mapping.get("status") == STATUS_UNRESOLVED]
        for index, first in enumerate(pool):
            first_face = face_by_id.get(first["nativeFaceId"]) or {}
            for second in pool[index + 1:]:
                second_face = face_by_id.get(second["nativeFaceId"]) or {}
                if first_face.get("catiaType") != second_face.get("catiaType"):
                    continue
                chain_a = set(first_face.get("featureChain") or [])
                chain_b = set(second_face.get("featureChain") or [])
                if not chain_a & chain_b:
                    continue
                total = (first_face.get("areaMm2") or 0.0) + (second_face.get("areaMm2") or 0.0)
                if abs(total - float(record["areaMm2"])) > max(AREA_ABS_TOL,
                                                              float(record["areaMm2"]) * AREA_REL_TOL):
                    continue
                for mapping in (first, second):
                    mapping["relation"] = "MANY_TO_ONE"
                    mapping["geometryIds"] = [geometry_id]
                    mapping["status"] = STATUS_CANDIDATE
                    mapping["reasons"] = [
                        "两个同特征链原生面的面积和等于一个规范面：可能是 OCCT 侧合面，属推断候选"]
                claimed.add(geometry_id)
                break
            if geometry_id in claimed:
                break
    return mappings


def _summary(mappings: list[dict[str, Any]], native_payload: dict[str, Any],
             registry: dict[str, Any], frame: dict[str, Any]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    for mapping in mappings:
        counts[mapping["status"]] = counts.get(mapping["status"], 0) + 1
    total = len(mappings)
    linked = sum(1 for mapping in mappings if mapping["relation"] != "NONE")
    geometry_ids = {geometry_id for mapping in mappings for geometry_id in mapping["geometryIds"]}
    return {
        "nativeFaces": total,
        "geometryFaces": len(registry.get("faces") or []),
        "oneToOne": sum(1 for mapping in mappings if mapping["relation"] == "ONE_TO_ONE"),
        "oneToMany": sum(1 for mapping in mappings if mapping["relation"] == "ONE_TO_MANY"),
        "manyToMany": sum(1 for mapping in mappings
                          if mapping.get("candidateRelation") == "MANY_TO_MANY"),
        "manyToOne": sum(1 for mapping in mappings if mapping["relation"] == "MANY_TO_ONE"),
        "verified": counts.get(STATUS_VERIFIED, 0),
        "highConfidence": counts.get(STATUS_HIGH, 0),
        "candidate": counts.get(STATUS_CANDIDATE, 0),
        "ambiguous": counts.get(STATUS_AMBIGUOUS, 0),
        "unresolved": counts.get(STATUS_UNRESOLVED, 0),
        "conflict": counts.get(STATUS_CONFLICT, 0),
        "manuallyConfirmed": counts.get(STATUS_MANUAL, 0),
        "linkedNativeFaces": linked,
        "boundNativeFaces": linked,
        "withCandidates": sum(1 for mapping in mappings
                              if mapping["relation"] != "NONE" or mapping.get("candidateGeometryIds")),
        "coverage": round(linked / total, 4) if total else None,
        "verifiedRate": round(counts.get(STATUS_VERIFIED, 0) / total, 4) if total else None,
        "distinctGeometryIds": len(geometry_ids),
        "geometryFacesClaimed": len(geometry_ids),
        "unclaimedGeometryFaces": len(registry.get("faces") or []) - len(geometry_ids),
        "candidateCoverage": round(
            sum(1 for mapping in mappings
                if mapping["relation"] != "NONE" or mapping.get("candidateGeometryIds")) / total, 4
        ) if total else None,
        "coordinateFrame": frame.get("frame"),
        "positionEvidenceAllowed": bool(frame.get("positionEvidenceAllowed")),
        "statusCounts": counts,
        "note": ("coverage/verifiedRate 是覆盖与收敛指标，**不是准确率**；"
                 "准确率必须在人工真值集上单独统计"),
    }


def apply_manual(mapping_payload: dict[str, Any], native_face_id: str,
                 geometry_ids: list[str], *, reviewer: str, reason: str) -> dict[str, Any]:
    """人工确认入口：只改这一条映射的状态，并保留原始算法判定。"""
    for mapping in mapping_payload.get("mappings") or []:
        if mapping.get("nativeFaceId") != native_face_id:
            continue
        mapping["algorithmVerdict"] = {"status": mapping["status"],
                                        "reasons": list(mapping.get("reasons") or [])}
        mapping["status"] = STATUS_MANUAL
        mapping["relation"] = ({0: "NONE", 1: "ONE_TO_ONE"}.get(len(geometry_ids), "ONE_TO_MANY"))
        mapping["geometryIds"] = list(geometry_ids)
        mapping["manual"] = {"reviewer": reviewer, "reason": reason}
        break
    return mapping_payload


def audit(payload: dict[str, Any], native_payload: dict[str, Any],
          registry: dict[str, Any]) -> dict[str, Any]:
    """对映射结果做**独立复核**，防止"覆盖率高"其实是凑出来的。

    复核项与生成映射的代码路径分开：只读产物、只重算守恒量，不复用打分逻辑。

    1. `AREA_LEDGER`：两引擎面积总账必须守恒，否则一定有面被漏算或重复算。
    2. `COVERAGE`：每行已绑定规范面的面积和要等于原生面面积（拆分行按和，1:1 行按单值）。
    3. `POSITION`：每行按面积加权的组合形心必须落在原生面形心容差内。
    4. `UNIQUE_CLAIM`：任何一个规范面不允许被两行同时绑定。
    5. `SPLIT_ADJACENCY`：拆分组合的面必须真的共享边。
    """
    faces = {face.get("nativeFaceId"): face
             for face in native_payload.get("faces") or [] if not face.get("readError")}
    records = {record.get("geometryId"): record for record in registry.get("faces") or []}
    issues: list[dict[str, Any]] = []

    native_total = sum(float(face.get("areaMm2") or 0.0) for face in faces.values())
    claimed: list[str] = []
    for row in payload.get("mappings") or []:
        claimed.extend(row.get("geometryIds") or [])
    claimed = [item for item in claimed if item in records]
    geometry_total = sum(float(records[item].get("areaMm2") or 0.0) for item in set(claimed))
    ledger_delta = geometry_total - native_total
    ledger_ok = abs(ledger_delta) <= max(AREA_ABS_TOL, native_total * AREA_REL_TOL)

    duplicates = sorted({item for item in claimed if claimed.count(item) > 1})
    orphan_native: list[str] = []
    coverage_fail: list[str] = []
    position_fail: list[str] = []
    adjacency_fail: list[str] = []

    for row in payload.get("mappings") or []:
        native_id = row.get("nativeFaceId")
        face = faces.get(native_id)
        geometry_ids = [item for item in row.get("geometryIds") or [] if item in records]
        if not face or not geometry_ids:
            orphan_native.append(native_id)
            continue
        native_area = float(face.get("areaMm2") or 0.0)
        members = [records[item] for item in geometry_ids]
        bound_area = sum(float(member.get("areaMm2") or 0.0) for member in members)
        if abs(bound_area - native_area) > max(AREA_ABS_TOL, native_area * AREA_REL_TOL):
            coverage_fail.append(
                f"{native_id}: 原生 {native_area:.6f} vs 已绑定 {bound_area:.6f}")
        centroid = _weighted_centroid(members)
        native_centroid = face.get("centroidMm")
        if centroid is not None and native_centroid:
            distance = _distance(native_centroid, centroid)
            spread = max((_distance(native_centroid, member.get("centroidMm")) or 0.0)
                         for member in members)
            if distance is None or distance > max(POSITION_TOL_MM, spread * 0.02):
                position_fail.append(f"{native_id}: 加权形心偏差 {distance}mm")
        if len(geometry_ids) > 1:
            neighbours = set(members[0].get("neighbourGeometryIds") or [])
            shared = [item for item in geometry_ids[1:] if item in neighbours]
            if not shared:
                adjacency_fail.append(f"{native_id}: {geometry_ids} 之间不共享边")

    for name, rows in (("COVERAGE", coverage_fail), ("POSITION", position_fail),
                       ("SPLIT_ADJACENCY", adjacency_fail), ("NOT_BOUND", orphan_native)):
        for detail in rows[:12]:
            issues.append({"check": name, "detail": detail, "count": len(rows)})
    if not ledger_ok:
        issues.append({"check": "AREA_LEDGER",
                       "detail": f"面积总账差 {ledger_delta:.6f}mm²（原生 {native_total:.3f}）",
                       "count": 1})
    if duplicates:
        issues.append({"check": "UNIQUE_CLAIM", "detail": f"重复绑定 {duplicates[:12]}",
                       "count": len(duplicates)})

    return {
        "passed": not issues,
        "checks": {
            "AREA_LEDGER": {"ok": ledger_ok, "nativeTotal": round(native_total, 6),
                            "geometryTotal": round(geometry_total, 6),
                            "delta": round(ledger_delta, 6)},
            "COVERAGE": {"ok": not coverage_fail, "failed": len(coverage_fail)},
            "POSITION": {"ok": not position_fail, "failed": len(position_fail)},
            "UNIQUE_CLAIM": {"ok": not duplicates, "duplicates": duplicates},
            "SPLIT_ADJACENCY": {"ok": not adjacency_fail, "failed": len(adjacency_fail)},
            "NOT_BOUND": {"ok": not orphan_native, "failed": len(orphan_native)},
        },
        "issues": issues,
        "note": "复核只验证守恒与唯一性，不评价绑定是否语义正确；正确性需人工真值集统计",
    }


def load(path: Any) -> dict[str, Any]:
    from pathlib import Path

    return json.loads(Path(path).read_text(encoding="utf-8"))


def mapping_digest(payload: dict[str, Any]) -> str:
    """映射摘要：无序集合规范化后求 hash，便于跨作业比较映射是否稳定。"""
    core = {
        "frame": payload.get("coordinateFrame", {}).get("frame"),
        "rows": sorted(
            ({"nativeFaceId": row.get("nativeFaceId"), "status": row.get("status"),
              "relation": row.get("relation"), "geometryIds": sorted(row.get("geometryIds") or [])}
             for row in payload.get("mappings") or []),
            key=lambda row: row["nativeFaceId"] or ""),
    }
    return hashlib.sha256(json.dumps(core, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def main(argv: list[str] | None = None) -> int:
    """CLI：原生几何 ↔ 规范几何，输出 geometry-mappings.json。"""
    import argparse
    from pathlib import Path

    parser = argparse.ArgumentParser(description="跨引擎几何映射")
    parser.add_argument("--native", required=True)
    parser.add_argument("--geometry", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)

    native = load(Path(args.native))
    registry = load(Path(args.geometry))
    payload = map_geometry(native, registry)
    payload["audit"] = audit(payload, native, registry)
    payload["digest"] = mapping_digest(payload)
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"summary": payload["summary"], "audit": payload["audit"]},
                     ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
