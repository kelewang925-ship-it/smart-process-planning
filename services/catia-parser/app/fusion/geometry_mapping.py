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

# 硬证据：只要两侧都有值且明确不一致，就必须否决绑定。
# S4.0 补强——S3 的判定只在"吻合项"上累加分数，没有否决项，于是
# "面积+形心+周长吻合但半径 5 vs 6"仍能升到 VERIFIED（审查意见问题 1）。
HARD_EVIDENCE = ("PERIMETER", "RADIUS", "DIRECTION", "AXIS_DIRECTION", "AXIS_OFFSET")
SOFT_EVIDENCE = ("KIND", "AREA")

# 拆分组合最多几片。两片已覆盖"整周圆柱被剖半"这类真实拆分；
# 三片及以上属未实现能力，必须显式标限制，不能静默漏判。
SPLIT_MAX_PIECES = 2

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
            if position_allowed and axis_dot >= DIRECTION_DOT_TOL:
                offset = _point_line_distance(record.get("axisPoint"), face.get("axisPointMm"), native_dir)
                if offset is not None:
                    evidence.append({"type": "AXIS_OFFSET", "agree": offset <= POSITION_TOL_MM,
                                     "distanceMm": round(offset, 4)})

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


def _point_line_distance(point: Iterable[float] | None, line_point: Iterable[float] | None,
                         direction: Iterable[float] | None) -> float | None:
    """点到轴线的垂直距离：轴线上的取点位置任意，只能比垂距不能比点位。"""
    if not point or not line_point or not direction:
        return None
    try:
        px, py, pz = [float(value) for value in list(point)[:3]]
        lx, ly, lz = [float(value) for value in list(line_point)[:3]]
        dx, dy, dz = [float(value) for value in list(direction)[:3]]
    except (TypeError, ValueError):
        return None
    norm = math.sqrt(dx * dx + dy * dy + dz * dz)
    if norm <= 0:
        return None
    vx, vy, vz = px - lx, py - ly, pz - lz
    projection = (vx * dx + vy * dy + vz * dz) / norm
    # 垂距 = |v - (v·û)û|
    wx, wy, wz = vx - projection * dx / norm, vy - projection * dy / norm, vz - projection * dz / norm
    return math.sqrt(wx * wx + wy * wy + wz * wz)


def contradictions(candidate: dict[str, Any], *, position_allowed: bool) -> list[dict[str, Any]]:
    """候选里**明确不一致**的硬证据。

    这是 S4.0 的核心补强：S3 只对"吻合项"加权求和，缺一项不影响判定，
    于是一个半径明显不符的候选仍可凭面积+位置+周长升到 VERIFIED。
    这里把"两侧都有值且判否"的项单独收出来，作为一票否决依据。
    位置证据只在坐标系已验证时才有资格否决（未验证时它本来就不参与判定）。
    """
    out: list[dict[str, Any]] = []
    for item in candidate.get("evidence") or []:
        if item.get("agree") is not False:
            continue
        kind = item.get("type")
        if kind in ("POSITION", "AXIS_OFFSET") and not position_allowed:
            continue
        if kind not in HARD_EVIDENCE and kind != "POSITION":
            continue
        out.append({"type": kind, "native": item.get("native"),
                    "geometry": item.get("geometry"),
                    "distanceMm": item.get("distanceMm"), "dot": item.get("dot"),
                    "ratio": item.get("ratio")})
    return out


def _surface_agree(face: dict[str, Any], member: dict[str, Any],
                   kinds: tuple[str, ...], *, position_allowed: bool) -> tuple[bool, list[dict[str, Any]]]:
    """两片规范面是否**同一个支撑曲面**的拆分（半径 / 轴线 / 法向）。

    只看"面积加起来对"是不够的：一个 Ø20 圆柱面和一个 Ø12 圆柱面也可能面积和
    刚好等于某个原生面。必须证明它们共面同轴。
    """
    checks: list[dict[str, Any]] = []
    if member.get("kind") not in kinds:
        checks.append({"type": "KIND", "agree": False,
                       "detail": f"{member.get('kind')} 不在 {list(kinds)}"})
        return False, checks
    ok = True
    native_radius = face.get("radiusMm")
    member_radius = member.get("radiusMm")
    if native_radius is not None and member_radius is not None:
        agree = _close(member_radius, native_radius, rel=RADIUS_REL_TOL, absolute=RADIUS_ABS_TOL)
        checks.append({"type": "RADIUS", "agree": agree,
                       "native": native_radius, "geometry": member_radius})
        ok = ok and agree
    native_dir = _face_axis_dir(face)
    member_dir = member.get("axisDir")
    if native_dir and member_dir:
        dot = _dot(native_dir, member_dir) or 0.0
        agree = dot >= DIRECTION_DOT_TOL
        checks.append({"type": "AXIS_DIRECTION", "agree": agree, "dot": round(dot, 6)})
        ok = ok and agree
    native_point = face.get("axisPointMm")
    if position_allowed and native_point and member.get("axisPoint") and native_dir:
        distance = _point_line_distance(member["axisPoint"], native_point, native_dir)
        if distance is not None:
            agree = distance <= POSITION_TOL_MM
            checks.append({"type": "AXIS_COLLINEARITY", "agree": agree,
                           "distanceMm": round(distance, 4)})
            ok = ok and agree
    native_normal = (face.get("plane") or {}).get("normal")
    member_normal = member.get("normal")
    if native_normal and member_normal:
        dot = _dot(native_normal, member_normal) or 0.0
        agree = dot >= DIRECTION_DOT_TOL
        checks.append({"type": "NORMAL", "agree": agree, "dot": round(dot, 6)})
        ok = ok and agree
    return ok, checks




def classify(face: dict[str, Any], candidates: list[dict[str, Any]],
             *, position_allowed: bool) -> tuple[str, list[str]]:
    """判定状态：面积是必要条件，但**只有面积**永远不够。

    S4.0 补强：先做**矛盾证据否决**，再谈吻合强度。

    1. 面积一致但存在硬证据冲突（半径/周长/法向/轴向/位置）→ 一票否决，最高 CANDIDATE；
    2. 否决后仍有多组等价候选 → AMBIGUOUS，不挑第一个；
    3. VERIFIED 仍需面积 + 位置 + 第二类独立量三项同时成立。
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

    clean: list[dict[str, Any]] = []
    for candidate in agreeing:
        if contradictions(candidate, position_allowed=position_allowed):
            continue
        clean.append(candidate)
    if not clean:
        conflicting = sorted({item["type"] for candidate in agreeing
                              for item in contradictions(candidate, position_allowed=position_allowed)})
        return STATUS_CANDIDATE, [
            f"面积一致但存在矛盾证据（{'/'.join(conflicting)}），否决绑定；"
            "不得因为其他几何量吻合而忽略明确冲突"]

    if position_allowed:
        positioned = [candidate for candidate in clean if "POSITION" in metrics(candidate)]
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
        # 坐标系已验证、面也有形心，却没有任何候选位置吻合：这是矛盾证据，
        # 不能升级为 HIGH_CONFIDENCE，更不能绑定（曾经因此把三个不同位置的倒角面绑到同一规范面）。
        return STATUS_CANDIDATE, ["面积吻合但形心位置均不一致：坐标系已验证，属矛盾证据，不绑定"]

    strong = [candidate for candidate in clean
              if (sized & metrics(candidate)) or (directional & metrics(candidate))]
    if len(strong) == 1:
        return STATUS_HIGH, ["面积 + 周长/半径/方向一致；坐标系未验证，位置不参与判定"]
    if not strong and len(clean) == 1:
        return STATUS_CANDIDATE, ["仅面积与类型一致，属弱证据"]
    return STATUS_AMBIGUOUS, [
        f"{len(strong) or len(clean)} 个候选面积一致且坐标系未验证，无法进一步区分"]



def _group_signature(group: list[dict[str, Any]]) -> dict[str, Any]:
    kinds = {record.get("kind") for record in group}
    return {
        "kind": kinds.pop() if len(kinds) == 1 else "mixed",
        "areaSum": round(sum(float(record.get("areaMm2") or 0.0) for record in group), 6),
        "count": len(group),
    }


def _split_limitation(pool: list[dict[str, Any]], target: float,
                      tolerance: float) -> dict[str, Any]:
    """检测"要三片以上才能覆盖"的情形。

    两片组合已覆盖真实样件里的全部拆分（44 组等面积半柱面 + 4 组不等面积锥面）。
    三片以上本阶段没有实现，因此**必须显式标限制**，不能让它静默变成 UNRESOLVED
    让人误以为"几何对不上"。
    """
    areas = sorted({round(float(record["areaMm2"]), 6) for record in pool if record.get("areaMm2")})
    for index, first in enumerate(areas):
        for second_index in range(index + 1, len(areas)):
            second = areas[second_index]
            need = target - first - second
            if need <= tolerance:
                continue
            if any(abs(need - candidate) <= tolerance for candidate in areas[second_index + 1:]):
                return {"maxPieces": SPLIT_MAX_PIECES, "exceeded": True,
                        "sampleAreas": [first, second, round(need, 6)]}
    return {"maxPieces": SPLIT_MAX_PIECES, "exceeded": False}


def _trim_frame_matches(face: dict[str, Any], members: list[dict[str, Any]],
                        boxes: list, kind: str, frame: dict[str, Any]) -> str | None:
    origin, u, v = (frame.get(key) for key in ("originMm", "uDir", "vDir"))
    if any(not isinstance(vec, (list, tuple)) or len(vec) != 3
           or any(type(x) not in (int, float) or not math.isfinite(x) for x in vec)
           for vec in (origin, u, v)):
        return "INVALID_TRIM_FRAME"
    if (not math.isclose(_dot(u, u), 1, abs_tol=1e-6) or not math.isclose(_dot(v, v), 1, abs_tol=1e-6)
            or _dot(u, v) > 1e-6):
        return "INVALID_TRIM_FRAME"
    # For a cylinder v is the axial direction and u is the radial seam.
    cross = [v[1]*u[2] - v[2]*u[1], v[2]*u[0] - v[0]*u[2], v[0]*u[1] - v[1]*u[0]]
    if kind == "cylinder":
        radius = float(face["radiusMm"])
        axis = _face_axis_dir(face)
        if radius <= 0 or (_dot(v, axis) or 0) < DIRECTION_DOT_TOL:
            return "INVALID_TRIM_FRAME"
        offset = _point_line_distance(origin, face.get("axisPointMm"), axis)
        if offset is None or offset > POSITION_TOL_MM:
            return "INVALID_TRIM_FRAME"
    else:
        plane = face.get("plane") or {}
        anchor, normal = plane.get("originMm"), plane.get("normal")
        if not anchor or not normal or (_dot(cross, normal) or 0) < DIRECTION_DOT_TOL:
            return "INVALID_TRIM_FRAME"
        if abs(sum((a-b)*n for a, b, n in zip(origin, anchor, normal))) > POSITION_TOL_MM:
            return "INVALID_TRIM_FRAME"

    for item, (u0, v0, u1, v1) in zip((face, *members), boxes):
        height = (v0 + v1) / 2
        if kind == "cylinder":
            start, end = u0 / radius, u1 / radius
            span = end - start
            if span <= 0:
                return "INVALID_TRIM_FRAME"
            radial = radius * (math.sin(end) - math.sin(start)) / span
            tangential = radius * (math.cos(start) - math.cos(end)) / span
        else:
            radial = (u0 + u1) / 2
            tangential = 0
        expected = [o + radial*a + height*b + tangential*c for o, a, b, c in zip(origin, u, v, cross)]
        difference = _distance(expected, item.get("centroidMm"))
        if difference is None or difference > POSITION_TOL_MM:
            return "TRIM_CENTROID_MISMATCH"
    return None


def _boundary_faces(payload):
    """Join only complete CATIA Face subexpressions, never sketch names or ordinals."""
    edges = payload.get("edges") or []
    for face in payload.get("faces") or []:
        if face.get("readError"):
            continue
        ref = face.get("brepReference") or ""
        boundary = []
        if ref.startswith("Selection_RSur:(Face:(") and ref.endswith(")"):
            start = ref.index("Face:(")
            depth = 0
            for index in range(start + 5, len(ref)):
                depth += (ref[index] == "(") - (ref[index] == ")")
                if depth == 0:
                    token = ref[start:index+1]
                    boundary = [edge for edge in edges
                                if (edge.get("brepReference") or "").startswith("Selection_REdge:(Edge:(")
                                and token in edge["brepReference"]]
                    break
        yield {**face, "_boundary": boundary}


def _periodic_partition(face, members):
    """Prove a closed band from two shared meridians and both native rim measurements."""
    edges = face.get("_boundary", [])
    if len(edges) != 2 or len(members) != 2 or not all(m.get("halfBand") for m in members):
        return False
    a, b = members
    kind = a.get("kind")
    if kind not in ("cylinder", "torus", "cone") or b.get("kind") != kind:
        return False
    if kind == "cylinder" and not (face.get("radiusMm") and _face_axis_dir(face) and face.get("axisPointMm")):
        return False
    if kind != "cylinder" and face.get("catiaType") != "Face":
        return False

    def near(x, y):
        return math.isclose(x, y, rel_tol=1e-6, abs_tol=1e-4)

    def same(p, q):
        return len(p) == len(q) == 3 and math.dist(p, q) <= 1e-4

    try:
        left, right = a["halfBand"], b["halfBand"]
        if len(set(left["seams"])) != 2 or left["seams"] != right["seams"]:
            return False
        if len(left["rings"]) != 2 or len(right["rings"]) != 2:
            return False
        if not near(a["areaMm2"], b["areaMm2"]) or not near(a["areaMm2"] + b["areaMm2"], face["areaMm2"]):
            return False
        if not near(sum(e["lengthMm"] for e in edges), face["perimeterMm"]):
            return False
        if not near(_dot(a["axisDir"], b["axisDir"]), 1):
            return False
        if kind == "torus" and not (same(a["axisPoint"], b["axisPoint"])
                and near(a["radiusMm"], b["radiusMm"]) and near(a["minorRadiusMm"], b["minorRadiusMm"])):
            return False
        if kind == "cone" and not (same(a["apexMm"], b["apexMm"])
                and near(abs(a["semiAngleDeg"]), abs(b["semiAngleDeg"]))):
            return False
        remaining, rims = list(edges), list(right["rings"])
        for ring in left["rings"]:
            center, radius = ring["center"], ring["radius"]
            if radius <= 0 or (kind == "cylinder" and not near(radius, face["radiusMm"])):
                return False
            if any(_point_line_distance(center, m["axisPoint"], m["axisDir"]) > 1e-4 for m in members):
                return False
            match, = [e for e in remaining if same(e["midpointMm"], center)
                      and near(e["lengthMm"], 2*math.pi*radius)]
            opposite, = [r for r in rims if same(r["center"], center) and near(r["radius"], radius)]
            if not near(math.dist(ring["mid"], opposite["mid"]), 2*radius):
                return False
            remaining.remove(match)
            rims.remove(opposite)
        return True
    except (KeyError, TypeError, ValueError, OverflowError):
        return False


def trim_coverage(face: dict[str, Any], members: list[dict[str, Any]], *,
                  position_allowed: bool) -> dict[str, Any]:
    """Verify a partition of exact rectangular trims in a common metric surface chart.

    Bounds describe the entire trimmed region (one outer loop, no holes), not a
    bounding box of an arbitrary face. Periodic cylinders require the same
    unwrapped chart and seam on all three faces.
    """
    if not position_allowed:
        return {"status": "UNVERIFIED", "reason": "COORDINATE_FRAME"}
    parent = face.get("trimRegion") or {}
    if not parent and not any(m.get("trimRegion") for m in members) and _periodic_partition(face, members):
        return {"status": "VERIFIED", "method": "NATIVE_RINGS_SHARED_MERIDIANS"}
    chart = parent.get("chartKey")
    frame = parent.get("frame")
    if len(members) != 2 or not isinstance(chart, str) or not chart or not isinstance(frame, dict):
        return {"status": "UNVERIFIED", "reason": "COMMON_TRIM_CHART_MISSING"}
    kind = members[0].get("kind")
    if kind not in ("plane", "cylinder") or any(member.get("kind") != kind for member in members):
        return {"status": "UNVERIFIED", "reason": "UNSUPPORTED_SURFACE"}

    boxes = []
    for item in (face, *members):
        region = item.get("trimRegion") or {}
        bounds = region.get("bounds")
        if region.get("kind") != "RECTANGULAR_MM" or region.get("chartKey") != chart or region.get("frame") != frame:
            return {"status": "UNVERIFIED", "reason": "COMMON_TRIM_CHART_MISSING"}
        if (not isinstance(bounds, (list, tuple)) or len(bounds) != 4
                or any(type(value) not in (float, int) or not math.isfinite(value) for value in bounds)):
            return {"status": "CONFLICT", "reason": "INVALID_TRIM_BOUNDS"}
        u0, v0, u1, v1 = bounds
        area = (u1 - u0) * (v1 - v0)
        if u1 <= u0 or v1 <= v0 or not _close(area, item.get("areaMm2"), rel=AREA_REL_TOL, absolute=AREA_ABS_TOL):
            return {"status": "CONFLICT", "reason": "TRIM_AREA_MISMATCH"}
        boxes.append(bounds)

    for member in members:
        _, checks = _surface_agree(face, member, (kind,), position_allowed=True)
        required = {"RADIUS", "AXIS_DIRECTION", "AXIS_COLLINEARITY"} if kind == "cylinder" else {"NORMAL"}
        if not required <= {check["type"] for check in checks if check["agree"]}:
            return {"status": "UNVERIFIED", "reason": "SUPPORT_PARAMETERS_MISSING"}
        if kind == "plane":
            origin, normal = (face.get("plane") or {}).get("originMm"), (face.get("plane") or {}).get("normal")
            point = member.get("centroidMm")
            if not origin or not point:
                return {"status": "UNVERIFIED", "reason": "PLANE_OFFSET_MISSING"}
            if abs(sum((a - b) * n for a, b, n in zip(point, origin, normal))) > POSITION_TOL_MM:
                return {"status": "CONFLICT", "reason": "PLANES_NOT_COPLANAR"}

    outer, first, second = boxes
    if kind == "cylinder" and outer[2] - outer[0] > math.tau * float(face["radiusMm"]) + 1e-6:
        return {"status": "CONFLICT", "reason": "CYLINDER_TRIM_EXCEEDS_PERIOD"}
    if any(box[0] < outer[0] or box[1] < outer[1] or box[2] > outer[2] or box[3] > outer[3]
           for box in (first, second)):
        return {"status": "CONFLICT", "reason": "OUTSIDE_NATIVE_TRIM"}
    overlap_u = min(first[2], second[2]) - max(first[0], second[0])
    overlap_v = min(first[3], second[3]) - max(first[1], second[1])
    if overlap_u > 0 and overlap_v > 0:
        return {"status": "CONFLICT", "reason": "OVERLAPPING_TRIMS"}
    areas = [(box[2] - box[0]) * (box[3] - box[1]) for box in boxes]
    if not math.isclose(areas[1] + areas[2], areas[0], rel_tol=0, abs_tol=1e-6):
        return {"status": "CONFLICT", "reason": "UNCOVERED_NATIVE_TRIM"}
    reason = _trim_frame_matches(face, members, boxes, kind, frame)
    if reason:
        return {"status": "CONFLICT", "reason": reason}
    return {"status": "VERIFIED", "reason": "RECTANGULAR_PARTITION", "chartKey": chart}


def split_merge_candidates(face: dict[str, Any], records: list[dict[str, Any]],
                           used: set[str], *, position_allowed: bool,
                           ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    """未收敛到 1:1 时，尝试"原生一个面 = 规范多个面"（拆分）的组合覆盖。

    S4.0 补强了三件事（S3 只校验面积和 + 邻接）：

    1. **支撑曲面一致性**：半径、轴线方向、轴线共线、法向必须同一曲面；
    2. **坐标系门禁**：位置证据只在坐标系已验证时才参与（`positionOk=None` 表示未参与）；
    3. **多解保留**：所有成立组合都返回，由调用方判断"多解 → AMBIGUOUS"，
       绝不在这里挑第一个。

    返回 `(候选组合, 被否决的组合, 限制说明)`。被否决的组合保留下来是为了让
    审核人看到"为什么不绑"，而不是只看到"未解决"。
    """
    kinds = native_kind(face)
    pool = [record for record in records if record.get("kind") in kinds
            and record.get("geometryId") not in used and record.get("areaMm2")]
    target = face.get("areaMm2")
    if not target or len(pool) < 2:
        return [], [], _split_limitation(pool, float(target or 0.0), AREA_ABS_TOL)
    target = float(target)
    tolerance = max(AREA_ABS_TOL, target * AREA_REL_TOL)
    hits: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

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
            surface_ok = True
            surface_checks: list[dict[str, Any]] = []
            for member in (first, second):
                ok, checks = _surface_agree(face, member, kinds, position_allowed=position_allowed)
                surface_ok = surface_ok and ok
                surface_checks.append({"geometryId": member["geometryId"], "checks": checks})
            hit = {
                "geometryIds": [first["geometryId"], second["geometryId"]],
                "evidence": [{"type": "AREA_COVERAGE",
                              "detail": f"{first_area:.3f}+{float(second['areaMm2']):.3f}≈{target:.3f}"},
                             {"type": "ADJACENCY",
                              "detail": f"{first['geometryId']} 与 {second['geometryId']} 共享边"},
                             {"type": "SURFACE_CONSISTENCY", "agree": surface_ok,
                              "detail": "半径/轴线/法向一致" if surface_ok else "支撑曲面不一致"}],
                "coverage": round(total / target, 6),
                "surfaceOk": surface_ok,
                "surfaceChecks": surface_checks,
                "trimCoverage": trim_coverage(face, [first, second], position_allowed=position_allowed),
                "relation": "ONE_TO_MANY",
            }
            if not surface_ok:
                rejected.append(hit)
                continue
            if position_allowed:
                centroid = _weighted_centroid([first, second])
                native_centroid = face.get("centroidMm")
                distance = _distance(native_centroid, centroid) if native_centroid else None
                if centroid is not None:
                    hit["weightedCentroidMm"] = [round(value, 6) for value in centroid]
                if distance is not None:
                    hit["centroidDistanceMm"] = round(distance, 4)
                    spread = max((_distance(native_centroid, member.get("centroidMm")) or 0.0)
                                 for member in (first, second))
                    hit["positionOk"] = distance <= max(POSITION_TOL_MM, spread * 0.02)
                else:
                    hit["positionOk"] = False
            else:
                # 坐标系未验证：位置证据不得参与确认（不是"忽略差异"，是"无资格取证"）。
                hit["positionOk"] = None
                hit["positionNote"] = "坐标系未验证，位置证据不参与拆分确认"
            hits.append(hit)

    hits.sort(key=lambda item: (item.get("positionOk") is not True,
                                item.get("centroidDistanceMm") or 0.0,
                                abs(item["coverage"] - 1.0)))
    # 只有"两片凑不出来"时检查三片以上，否则这个标记没有信息量（会大面积误报）。
    limitation = _split_limitation(pool, target, tolerance) if not hits else {
        "maxPieces": SPLIT_MAX_PIECES, "exceeded": False}
    return hits, rejected, limitation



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
    native_faces = list(_boundary_faces(native_payload))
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
            "candidateGeometryIds": [],
            "status": status,
            "reasons": reasons,
            "candidateCount": len(candidates),
            "candidates": candidates,
            "contradictions": [],
            "consumable": False,
            "splitLimit": {"maxPieces": SPLIT_MAX_PIECES, "exceeded": False},
        }
        clean_leading = [candidate for candidate in candidates
                         if candidate["areaAgree"]
                         and not contradictions(candidate, position_allowed=position_allowed)]
        leading = [candidate for candidate in candidates if candidate["areaAgree"]]
        if leading:
            top = max(leading, key=lambda candidate: candidate["score"])
            record["contradictions"] = contradictions(top, position_allowed=position_allowed)
        if status != STATUS_VERIFIED:
            record["candidateGeometryIds"] = [candidate["geometryId"] for candidate in clean_leading]
        if status == STATUS_VERIFIED:
            positioned = [candidate for candidate in clean_leading if any(
                item["type"] == "POSITION" and item["agree"] for item in candidate["evidence"])]
            best_score = max(candidate["score"] for candidate in positioned)
            leaders = [candidate for candidate in positioned if candidate["score"] == best_score]
            if len(leaders) > 1:
                # 等价候选并列：这不是"已验证"，是没区分开。
                record["status"] = STATUS_AMBIGUOUS
                record["reasons"] = [f"{len(leaders)} 个候选证据完全等价，无法区分"]
                record["candidateGeometryIds"] = [item["geometryId"] for item in leaders]
                record["candidateRelation"] = "MANY_TO_MANY"
            else:
                chosen = leaders[0]
                record["relation"] = "ONE_TO_ONE"
                record["geometryIds"] = [chosen["geometryId"]]
                record["consumable"] = True
                claim.setdefault(chosen["geometryId"], []).append(face.get("nativeFaceId"))
                if chosen["geometryId"] in claimed:
                    record["status"] = STATUS_CONFLICT
                    record["geometryIds"] = []
                    record["consumable"] = False
                    record["candidateGeometryIds"] = [chosen["geometryId"]]
                    record["reasons"] = [f"{chosen['geometryId']} 已被另一个原生面认领：疑似重复面或证据不足"]
                    conflicts.append({"code": "DUPLICATE_CLAIM", "geometryId": chosen["geometryId"],
                                      "nativeFaceIds": claim[chosen["geometryId"]],
                                      "resolution": "保留双方证据，标 CONFLICT 等人工确认"})
                else:
                    claimed.add(chosen["geometryId"])
        elif status == STATUS_AMBIGUOUS:
            # 未解决的 N:M：候选并列，**不绑定**。给 geometryIds 会让覆盖率把
            # "没定下来"算成"已定位"，正是 S3.2 要杜绝的指标灌水。
            record["candidateRelation"] = "MANY_TO_MANY"
            record["reasons"] = list(record["reasons"]) + ["N:M 未解决：只保留候选，不绑定"]
        elif status in (STATUS_CANDIDATE, STATUS_UNRESOLVED) and allow_split_merge:
            # 整周圆柱在 OCCT 侧常被剖成两个半柱面（面积比 0.5），此时 1:1 必然对不上，
            # 必须走"原生一个面 = 规范两个相邻面"的组合覆盖判定。
            splits, rejected, limitation = split_merge_candidates(
                face, records, used=set(claimed), position_allowed=position_allowed)
            record["splitLimit"] = limitation
            exact = [item for item in splits if abs(item["coverage"] - 1.0) <= AREA_REL_TOL]
            record["splitCandidates"] = splits
            record["rejectedSplits"] = rejected
            if rejected and not exact:
                record["reasons"] = [
                    "面积和与共享边成立，但支撑曲面不一致（半径/轴线/法向冲突），不绑定"]
            if exact:
                # 位置证据只有坐标系已验证时才参与确认；未验证时一律不绑（S4.0 门禁）。
                verified = [item for item in exact if item.get("positionOk") is True
                            and item["trimCoverage"]["status"] == "VERIFIED"]
                if len(verified) > 1:
                    record["status"] = STATUS_AMBIGUOUS
                    record["candidateRelation"] = "ONE_TO_MANY"
                    record["candidateGeometryIds"] = sorted({geometry_id for item in verified
                                                             for geometry_id in item["geometryIds"]})
                    record["reasons"] = [
                        f"{len(verified)} 组拆分组合证据等价，无法区分；不绑定，等人工确认"]
                elif verified:
                    best = verified[0]
                    record["relation"] = "ONE_TO_MANY"
                    record["geometryIds"] = best["geometryIds"]
                    record["status"] = STATUS_HIGH
                    record["consumable"] = True
                    record["reasons"] = [
                        "原生一个面被规范侧拆成两个相邻面：面积和、共享边、支撑曲面、"
                        "加权形心及无重叠的裁剪覆盖均成立"]
                    claimed.update(best["geometryIds"])
                    for geometry_id in best["geometryIds"]:
                        claim.setdefault(geometry_id, []).append(face.get("nativeFaceId"))
                else:
                    record["candidateGeometryIds"] = sorted({geometry_id for item in exact
                                                             if item["trimCoverage"]["status"] != "CONFLICT"
                                                             for geometry_id in item["geometryIds"]})
                    # 拆分组合成立但拿不到位置确认：这是"候选"，不是"未解决"——
                    # 报 UNRESOLVED 会让审核人以为几何根本对不上。
                    record["status"] = STATUS_CANDIDATE
                    record["candidateRelation"] = "ONE_TO_MANY"
                    if position_allowed:
                        record["reasons"] = ["组合形心或裁剪区域未通过完整覆盖校验，只保留候选"]
                    else:
                        record["reasons"] = ["面积和、共享边、支撑曲面成立，但坐标系未验证、"
                                             "位置证据不得参与确认，只保留候选"]
        mappings.append(record)

    # 冲突：一个规范面被两个原生面同时认领
    for geometry_id, owners in claim.items():
        if len(owners) > 1:
            conflicts.append({"code": "DUPLICATE_CLAIM", "geometryId": geometry_id,
                              "nativeFaceIds": owners,
                              "resolution": "全部降级为 CONFLICT，等待人工确认"})
            for mapping in mappings:
                if mapping.get("nativeFaceId") in owners and mapping["status"] in (
                        STATUS_VERIFIED, STATUS_HIGH):
                    mapping["status"] = STATUS_CONFLICT
                    mapping["candidateGeometryIds"] = sorted(set(mapping["candidateGeometryIds"] + mapping["geometryIds"]))
                    mapping["geometryIds"] = []
                    mapping["consumable"] = False
                    mapping["reasons"] = [f"{geometry_id} 被 {len(owners)} 个原生面同时认领"]

    groups: list[dict[str, Any]] = []
    if allow_split_merge:
        groups = _many_to_one_pass(mappings, native_faces, records)

    groups = _relation_groups(mappings, native_faces, records, groups)
    summary = _summary(mappings, native_payload, registry, frame)
    summary["groups"] = len(groups)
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
        "groups": groups,
        "mappings": mappings,
        "conflicts": conflicts,
    }



def _many_to_one_pass(mappings: list[dict[str, Any]], native_faces: list[dict[str, Any]],
                      records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """多对一：多个原生面被 OCCT 合成一个面。

    S4.0 契约修正（审查意见问题 3）：

    - **一律不写 `geometryIds`**：N:1 是推断，写进已确认字段就等于下游当事实用；
    - 只写 `candidateGeometryIds` + `candidateRelation="MANY_TO_ONE"`；
    - 多组原生面都能解释同一规范面时判 `AMBIGUOUS`，不选第一个。
    """
    bound = {geometry_id for mapping in mappings for geometry_id in mapping["geometryIds"]}
    face_by_id = {face.get("nativeFaceId"): face for face in native_faces}
    unresolved = [mapping for mapping in mappings
                  if mapping["status"] == STATUS_UNRESOLVED and mapping.get("nativeFaceId")]
    proposals: dict[str, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for record in records:
        geometry_id = record.get("geometryId")
        if geometry_id in bound or not record.get("areaMm2"):
            continue
        found: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for index, first in enumerate(unresolved):
            first_face = face_by_id.get(first["nativeFaceId"]) or {}
            for second in unresolved[index + 1:]:
                second_face = face_by_id.get(second["nativeFaceId"]) or {}
                if first_face.get("catiaType") != second_face.get("catiaType"):
                    continue
                chain_a = set(first_face.get("featureChain") or [])
                chain_b = set(second_face.get("featureChain") or [])
                if not chain_a & chain_b:
                    continue
                total = (first_face.get("areaMm2") or 0.0) + (second_face.get("areaMm2") or 0.0)
                if abs(total - float(record["areaMm2"])) > max(
                        AREA_ABS_TOL, float(record["areaMm2"]) * AREA_REL_TOL):
                    continue
                found.append((first, second))
        if found:
            proposals[geometry_id] = found

    for geometry_id, combos in proposals.items():
        for first, second in combos:
            for mapping in (first, second):
                mapping["candidateGeometryIds"] = [geometry_id]
                mapping["candidateRelation"] = "MANY_TO_ONE"
                mapping["splitLimit"] = {"maxPieces": SPLIT_MAX_PIECES, "exceeded": False}
                if len(combos) == 1:
                    mapping["status"] = STATUS_CANDIDATE
                    mapping["reasons"] = [
                        "两个同特征链原生面的面积和等于一个规范面：可能是 OCCT 侧合面，属推断候选，不作确认"]
                else:
                    mapping["status"] = STATUS_AMBIGUOUS
                    mapping["reasons"] = [
                        f"{len(combos)} 组原生面组合都能解释 {geometry_id}：不选第一个，等人工确认"]
    return []


def _relation_groups(mappings: list[dict[str, Any]], native_faces: list[dict[str, Any]],
                     records: list[dict[str, Any]],
                     seed: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """把映射行归并成**映射组**，按组校验面积守恒与认领关系。

    S3 只有"一行一面"的视角，N:1 时两行写同一个 `geometryId`，面积守恒根本没处验。
    组是唯一能同时看到"多个原生面 vs 一个规范面"的结构。
    """
    face_by_id = {face.get("nativeFaceId"): face for face in native_faces}
    record_by_id = {record.get("geometryId"): record for record in records}
    groups: list[dict[str, Any]] = list(seed or [])

    def area_check(native_ids: list[str], geometry_ids: list[str]) -> dict[str, Any]:
        native_total = sum(float((face_by_id.get(native_id) or {}).get("areaMm2") or 0.0)
                           for native_id in native_ids)
        geometry_total = sum(float((record_by_id.get(geometry_id) or {}).get("areaMm2") or 0.0)
                             for geometry_id in geometry_ids)
        delta = geometry_total - native_total
        ok = bool(native_ids) and bool(geometry_ids) and abs(delta) <= max(
            AREA_ABS_TOL, abs(native_total) * AREA_REL_TOL)
        return {"nativeTotal": round(native_total, 6), "geometryTotal": round(geometry_total, 6),
                "delta": round(delta, 6), "ok": ok}

    def claim_check(geometry_ids: list[str]) -> dict[str, Any]:
        duplicates = sorted({item for item in geometry_ids if geometry_ids.count(item) > 1})
        return {"ok": not duplicates, "duplicates": duplicates}

    def add(relation: str, native_ids: list[str], confirmed: list[str],
            candidate: list[str], status: str, consumable: bool) -> None:
        ids = list(confirmed) or list(candidate)
        basis = "CONFIRMED" if confirmed else "CANDIDATE"
        check = area_check(native_ids, ids)
        check["basis"] = basis
        groups.append({
            "groupId": f"G{len(groups) + 1:03d}",
            "relation": relation,
            "nativeFaceIds": list(native_ids),
            "confirmedGeometryIds": list(confirmed),
            "candidateGeometryIds": list(candidate),
            "status": status,
            "consumable": bool(consumable),
            "areaCheck": check,
            "claimCheck": claim_check(confirmed),
        })

    by_candidate: dict[str, list[str]] = {}
    for mapping in mappings:
        if mapping.get("candidateRelation") == "MANY_TO_ONE":
            for geometry_id in mapping.get("candidateGeometryIds") or []:
                by_candidate.setdefault(geometry_id, []).append(mapping["nativeFaceId"])
    for geometry_id, native_ids in sorted(by_candidate.items()):
        native_ids = sorted(set(native_ids))
        statuses = {mapping["status"] for mapping in mappings
                    if mapping["nativeFaceId"] in native_ids}
        status = STATUS_AMBIGUOUS if STATUS_AMBIGUOUS in statuses else STATUS_CANDIDATE
        add("MANY_TO_ONE", native_ids, [], [geometry_id], status, False)

    for mapping in mappings:
        if mapping["relation"] == "ONE_TO_MANY" and mapping["geometryIds"]:
            add("ONE_TO_MANY", [mapping["nativeFaceId"]], list(mapping["geometryIds"]), [],
                mapping["status"], mapping.get("consumable", False))

    many_to_many: dict[tuple[str, ...], list[str]] = {}
    for mapping in mappings:
        if mapping.get("candidateRelation") == "MANY_TO_MANY":
            key = tuple(sorted(set(mapping.get("candidateGeometryIds") or [])))
            if key:
                many_to_many.setdefault(key, []).append(mapping["nativeFaceId"])
    for key, native_ids in sorted(many_to_many.items()):
        add("MANY_TO_MANY", sorted(set(native_ids)), [], list(key), STATUS_AMBIGUOUS, False)
    return groups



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
        "manyToOne": sum(1 for mapping in mappings
                         if mapping.get("candidateRelation") == "MANY_TO_ONE"),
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
        "consumableNativeFaces": sum(1 for mapping in mappings if mapping.get("consumable")),
        "vetoedByContradiction": sum(1 for mapping in mappings if mapping.get("contradictions")),
        "splitLimitExceeded": sum(1 for mapping in mappings
                                  if (mapping.get("splitLimit") or {}).get("exceeded")),
        "statusCounts": counts,
        "note": ("coverage/verifiedRate 是覆盖与收敛指标，**不是准确率**；"
                 "准确率必须在人工真值集上单独统计"),
    }


GEOMETRY_ID_PATTERN = r"^S001-F\d{6}$"
# 人工确认所需能力。本服务没有鉴权层，能力集合由调用方（S4.3 编排/接口层）
# 从会话中解析后传入；不传表示"未接入鉴权"，只做留痕不做授权判定。
REQUIRED_CONFIRM_PERMISSION = "cad.geometry.confirm"


def validate_manual_input(native_face_id: str, geometry_ids: list[str], *,
                          reviewer: str, reason: str,
                          known_geometry: set[str] | None = None,
                          acknowledge_conflict: bool = False,
                          current_status: str | None = None,
                          permissions: set[str] | None = None) -> list[str]:
    """人工确认的输入校验（审查意见问题 7）。

    S3 的 `apply_manual` 接受任何入参：空审核人、空依据、不存在的面、冲突未被承认
    都能写进 MANUALLY_CONFIRMED。这里把"能不能确认"变成可复核的规则集合。
    """
    import re

    errors: list[str] = []
    if not str(reviewer or "").strip():
        errors.append("缺少审核人：人工确认必须留痕")
    if not str(reason or "").strip():
        errors.append("缺少审核依据：不得无依据确认")
    if not native_face_id or not str(native_face_id).strip():
        errors.append("缺少原生面身份")
    if not geometry_ids:
        errors.append("必须给出至少一个规范几何身份")
    seen: set[str] = set()
    for geometry_id in geometry_ids or []:
        if not re.match(GEOMETRY_ID_PATTERN, str(geometry_id)):
            errors.append(f"几何身份格式非法：{geometry_id}（应为 S001-F######）")
        if geometry_id in seen:
            errors.append(f"重复的几何身份：{geometry_id}")
        seen.add(geometry_id)
        if known_geometry is not None and geometry_id not in known_geometry:
            errors.append(f"几何身份不属于本作业注册表：{geometry_id}")
    if current_status == STATUS_CONFLICT and not acknowledge_conflict:
        errors.append("该面处于 CONFLICT：必须显式承认冲突结论后才能人工确认")
    if permissions is not None and REQUIRED_CONFIRM_PERMISSION not in set(permissions):
        errors.append(f"缺少确认权限：需要 {REQUIRED_CONFIRM_PERMISSION}")
    return errors


def apply_manual(mapping_payload: dict[str, Any], native_face_id: str,
                 geometry_ids: list[str], *, reviewer: str, reason: str,
                 known_geometry: set[str] | None = None,
                 acknowledge_conflict: bool = False,
                 scope_key: str | None = None,
                 permissions: set[str] | None = None) -> dict[str, Any]:
    """人工确认入口：校验入参 → 只改这一条映射 → 保留原始算法判定。

    校验不通过一律抛 `ValueError`，不做"尽力而为"的部分确认——
    人工确认是安全动作，静默失败会让下游误以为已确认。
    """
    payloads = mapping_payload.get("mappings") or []
    mapping = next((row for row in payloads if row.get("nativeFaceId") == native_face_id), None)
    if mapping is None:
        raise ValueError(f"本作业不存在该原生面：{native_face_id}")
    errors = validate_manual_input(native_face_id, geometry_ids, reviewer=reviewer,
                                   reason=reason, known_geometry=known_geometry,
                                   acknowledge_conflict=acknowledge_conflict,
                                   current_status=mapping.get("status"),
                                   permissions=permissions)
    payload_scope = (mapping_payload.get("source") or {}).get("scopeKey")
    if scope_key and payload_scope and scope_key != payload_scope:
        errors.append(f"作业作用域不匹配：请求 {scope_key} / 产物 {payload_scope}")
    if errors:
        raise ValueError("；".join(errors))
    mapping["algorithmVerdict"] = {"status": mapping["status"],
                                   "reasons": list(mapping.get("reasons") or []),
                                   "conflicts": list(mapping.get("contradictions") or [])}
    mapping["status"] = STATUS_MANUAL
    mapping["relation"] = ({0: "NONE", 1: "ONE_TO_ONE"}.get(len(geometry_ids), "ONE_TO_MANY"))
    mapping["geometryIds"] = list(geometry_ids)
    mapping["consumable"] = True
    mapping["manual"] = {"reviewer": reviewer, "reason": reason,
                         "acknowledgedConflict": bool(acknowledge_conflict),
                         "scopeKey": scope_key}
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
    faces = {face.get("nativeFaceId"): face for face in _boundary_faces(native_payload)}
    records = {record.get("geometryId"): record for record in registry.get("faces") or []}
    position_allowed = frame_check(list(faces.values()), list(records.values()))["positionEvidenceAllowed"]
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
    invalid_binding: list[str] = []
    coverage_fail: list[str] = []
    position_fail: list[str] = []
    adjacency_fail: list[str] = []
    trim_fail: list[str] = []
    group_fail: list[str] = []

    LOCATED = (STATUS_VERIFIED, STATUS_HIGH, STATUS_MANUAL)
    for row in payload.get("mappings") or []:
        native_id = row.get("nativeFaceId")
        face = faces.get(native_id)
        geometry_ids = [item for item in row.get("geometryIds") or [] if item in records]
        # S4.0：只有"声称已定位"的行才检查绑定；候选行没绑定是正常状态，
        # 不能再算成 NOT_BOUND（否则覆盖率与缺陷判断混在一起）。
        if row.get("status") in LOCATED and not geometry_ids:
            orphan_native.append(f"{native_id}:{row.get('status')}")
            continue
        if geometry_ids and row.get("status") not in LOCATED:
            invalid_binding.append(f"{native_id}:{row.get('status')} 仍写入 {geometry_ids}")
        if not face or not geometry_ids:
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
            if row.get("status") != STATUS_MANUAL:
                trim = trim_coverage(face, members, position_allowed=position_allowed)
                if trim["status"] != "VERIFIED":
                    trim_fail.append(f"{native_id}: {trim['reason']}")

    # 映射组：按组验面积守恒与认领唯一性（N:1 只有组视角才看得出来）。
    for group in payload.get("groups") or []:
        area = group.get("areaCheck") or {}
        has_ids = group.get("confirmedGeometryIds") or group.get("candidateGeometryIds")
        if has_ids and not area.get("ok"):
            group_fail.append(
                f"{group.get('groupId')}({group.get('relation')}/{area.get('basis')}): 面积不守恒 "
                f"{area.get('nativeTotal')} vs {area.get('geometryTotal')}")
        if not (group.get("claimCheck") or {}).get("ok"):
            group_fail.append(f"{group.get('groupId')}: 组内重复认领 "
                              f"{(group.get('claimCheck') or {}).get('duplicates')}")

    for name, rows in (("COVERAGE", coverage_fail), ("POSITION", position_fail),
                       ("SPLIT_TRIM_COVERAGE", trim_fail),
                       ("SPLIT_ADJACENCY", adjacency_fail), ("NOT_BOUND", orphan_native),
                       ("INVALID_BINDING", invalid_binding), ("GROUP_CONSERVATION", group_fail)):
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
            "SPLIT_TRIM_COVERAGE": {"ok": not trim_fail, "failed": len(trim_fail)},
            "NOT_BOUND": {"ok": not orphan_native, "failed": len(orphan_native)},
            "INVALID_BINDING": {"ok": not invalid_binding, "failed": len(invalid_binding)},
            "GROUP_CONSERVATION": {"ok": not group_fail, "failed": len(group_fail)},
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
