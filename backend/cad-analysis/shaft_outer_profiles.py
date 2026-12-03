"""局部非回转外表面、多边形扳手位与自由曲面区域的识别。

这些规则覆盖旧版只做"回转面 + 孔"时留下的最大一类未归集面：
轴外圆上的局部斜面、台阶平面、绕轴闭合的多边形平面组，
以及无法解析成解析曲面的自由曲面。判定只用共享边和面法向，
不依赖图纸或 PMI。
"""

import math
from itertools import combinations

from shaft_turning import TOLERANCE, manufacture


def _vertices(g, face_id):
    return [vertex.Center() for vertex in g.faces[face_id].Vertices()]


def _offset(g, face_id):
    """平面到主轴的带符号距离。"""
    return (g.faces[face_id].Center() - g.origin).dot(g.normal(face_id))


def _extent(g, points):
    if not points:
        return 0.0
    return max((a - b).Length for a, b in combinations(points, 2))


def _outward_radius(g, face_id):
    """共享边相接的外圆半径，取最大的一圈。"""
    neighbor = g.adjacent([face_id])
    radii = [cylinder["radius_mm"] for cylinder in g.cylinders if neighbor.intersection(cylinder["faceIds"])]
    return max(radii) if radii else None


def _components(g, face_ids):
    remaining = set(face_ids)
    groups = []
    while remaining:
        seed = remaining.pop()
        group = {seed}
        frontier = [seed]
        while frontier:
            for neighbor in g.adjacent([frontier.pop()]):
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    group.add(neighbor)
                    frontier.append(neighbor)
        groups.append(group)
    return groups


def inclined_flats(g, excluded=()):
    """M20：法向既不垂直也不平行主轴的局部平面。"""
    for face_id in g.planes:
        if face_id in excluded:
            continue
        alignment = abs(g.normal(face_id).dot(g.axis))
        if not 0.15 <= alignment <= 0.95:
            continue
        radius = _outward_radius(g, face_id)
        if radius is None:
            continue
        points = _vertices(g, face_id)
        depth = radius - abs(_offset(g, face_id))
        if depth <= TOLERANCE:
            continue
        yield ("local_inclined_flat", {"flat": [face_id]},
               {"angleDeg": math.degrees(math.acos(alignment)), "extentMm": _extent(g, points),
                "depthMm": depth, "referenceDiameterMm": 2 * radius,
                "normal": g.normal(face_id).toTuple(), "stationMm": g.station(g.faces[face_id].Center())})


def stepped_flats(g, excluded=()):
    """M19：法向平行、径向高度不同、由一道连接壁相接的两块平面。"""
    candidates = [face_id for face_id in g.planes
                  if face_id not in excluded and g.transverse(g.normal(face_id), g.axis)
                  and _outward_radius(g, face_id) is not None]
    used = set()
    for left, right in combinations(candidates, 2):
        if left in used or right in used:
            continue
        normal = g.normal(left)
        if normal.dot(g.normal(right)) < 1 - 1e-8:
            continue
        height = _offset(g, left) - _offset(g, right)
        if abs(height) <= TOLERANCE:
            continue
        walls = [face_id for face_id in g.adjacent([left]).intersection(g.adjacent([right]), g.planes)
                 if g.transverse(g.normal(face_id), normal)]
        if len(walls) != 1:
            continue
        wall = walls[0]
        width = _extent(g, _vertices(g, wall))
        if width <= TOLERANCE:
            continue
        used.update((left, right))
        high, low = (left, right) if height > 0 else (right, left)
        yield ("local_stepped_flat", {"levels": [high, low], "wall": [wall]},
               {"heightMm": abs(height), "widthMm": width,
                "lengthMm": _extent(g, _vertices(g, high)), "direction": normal.toTuple(),
                "stationMm": g.station(g.faces[high].Center())})


def polygonal_seats(g, excluded=()):
    """M10：绕轴闭合、等距分布、互相以直边相接的一组外平面。"""
    candidates = [face_id for face_id in g.planes
                  if face_id not in excluded and g.transverse(g.normal(face_id), g.axis)]
    for group in _components(g, candidates):
        if len(group) < 3:
            continue
        if any(len(g.adjacent([face_id]).intersection(group)) != 2 for face_id in group):
            continue
        offsets = [abs(_offset(g, face_id)) for face_id in group]
        if max(offsets) - min(offsets) > TOLERANCE:
            continue
        spans = [g.station_range(face_id) for face_id in group]
        start = min(span[0] for span in spans)
        end = max(span[1] for span in spans)
        if end - start <= TOLERANCE:
            continue
        count = len(group)
        across_flats = 2 * min(offsets)
        if across_flats <= TOLERANCE:
            continue
        yield ("polygonal_wrench_seat", {"flats": sorted(group)},
               {"sideCount": count, "acrossFlatsMm": across_flats,
                "acrossCornersMm": across_flats / math.cos(math.pi / count),
                "lengthMm": end - start, "startMm": start, "endMm": end,
                "orientation": _orientation(g, group)})


def _orientation(g, group):
    """周向方位：按角度排序后的起始面方位，便于图纸比对。"""
    reference = g.axis.cross(g.Vector(0.0, 0.0, 1.0))
    if reference.Length <= TOLERANCE:
        reference = g.axis.cross(g.Vector(1.0, 0.0, 0.0))
    reference = reference.normalized()
    perpendicular = g.axis.cross(reference)
    angles = []
    for face_id in group:
        offset = g.faces[face_id].Center() - g.origin
        angles.append(math.degrees(math.atan2(offset.dot(perpendicular), offset.dot(reference))) % 360)
    return round(min(angles), 3) if angles else 0.0


def freeform_regions(g, excluded=()):
    """M15：连续且未被解析曲面覆盖的自由曲面集合。

    STEP 里被写成拉伸面/回转面的样条也归到这里：它们是"被表示为样条的解析曲面"，
    解析规则无法直接判定功能，但必须被显式认领，不能留在未归类里。
    """
    kinds = {"bspline", "sphere", "other", "extrusion", "revolution"}
    candidates = [face_id for face_id, face in g.faces.items()
                  if face_id not in excluded and face.geomType().lower() in kinds]
    for group in _components(g, candidates):
        points = [point for face_id in group for point in _vertices(g, face_id)]
        yield ("freeform_region", {"surfaces": sorted(group)},
               {"faceIdCount": len(group), "areaMm2": sum(g.faces[face_id].Area() for face_id in group),
                "boundingBoxMm": _extent(g, points), "boundary": "按共享边连通的未归类自由曲面",
                "reviewReason": "自由曲面无法用解析曲面判定功能，需图纸或工艺确认。"})


def irregular_profiles(g, excluded=()):
    """M11：未被任何专门规则认领的纵向平面组，作为非回转外轮廓候选区域。"""
    candidates = [face_id for face_id in g.planes
                  if face_id not in excluded and g.transverse(g.normal(face_id), g.axis)]
    for group in _components(g, candidates):
        points = [point for face_id in group for point in _vertices(g, face_id)]
        area = sum(g.faces[face_id].Area() for face_id in group)
        if area <= TOLERANCE:
            continue
        yield ("irregular_outer_profile", {"surfaces": sorted(group)},
               {"faceIdCount": len(group), "areaMm2": area, "boundingBoxMm": _extent(g, points),
                "direction": "纵向（法向与主轴垂直）", "profile": "未归入扁位、槽或型腔的连续平面组"})


def outer_profiles(candidates, kind, definition, *, skipped):
    notes = {
        "local_inclined_flat": "平面法向与主轴成斜角，且与已识别外圆共享边。",
        "local_stepped_flat": "两块平行平面高度不同，由一道垂直于两者的连接壁相接。",
        "polygonal_wrench_seat": "至少三个绕轴等距外平面以直边首尾相接成闭合环。",
        "freeform_region": "连续自由曲面集合，未拆成解析曲面。",
        "irregular_outer_profile": "未被专门规则认领的纵向平面组，保留为外轮廓候选区域。",
    }
    return [manufacture(kind, definition, roles, parameters, notes[kind], skipped)
            for candidate, roles, parameters in candidates if candidate == kind]
