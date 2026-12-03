"""Recognize prismatic cavities: rectangular pockets, windows and non-circular holes.

The three specification entries share one geometric signature: a closed loop of
side walls that is bounded by one (blind) or two (through) planar openings.  The
difference is only whether the opening is enclosed on both sides and which wall
shapes close the loop, so a single detector feeds all three kinds.
"""

import math
from itertools import combinations

from cadquery import Vector
from OCP.BRepAdaptor import BRepAdaptor_Surface

from shaft_slots import coplanar_floor
from shaft_turning import TOLERANCE, manufacture


POCKET_KINDS = ("rectangular_pocket", "through_pocket_or_window", "non_circular_hole")

DIRECTION_PRECISION = 6


def _key(vector):
    return tuple(round(value, DIRECTION_PRECISION) + 0.0 for value in vector.toTuple())


def _offset(g, face_id):
    """Signed distance of a plane from the shaft origin along its own normal."""
    return (g.faces[face_id].Center() - g.origin).dot(g.normal(face_id))


def _closed_loop(g, walls):
    """Walls must form exactly one ring: every wall touches two others, all connected."""
    walls = sorted(walls)
    if len(walls) < 3:
        return False
    link = {wall: g.adjacent([wall]).intersection(walls) for wall in walls}
    if any(len(link[wall]) != 2 for wall in walls):
        return False
    seen = {walls[0]}
    pending = [walls[0]]
    while pending:
        for neighbor in link[pending.pop()] - seen:
            seen.add(neighbor)
            pending.append(neighbor)
    return len(seen) == len(walls)


def _plane_basis(normal):
    helper = normal.cross(Vector(0, 0, 1) if abs(normal.z) < 0.9 else Vector(1, 0, 0))
    return helper.normalized(), normal.cross(helper.normalized()).normalized()


def _absolute(vector):
    return Vector(*[abs(value) for value in vector.toTuple()])


def _extent(g, face_ids, normal):
    """Bounding size of the opening/floor footprint measured inside its own plane."""
    first, second = _plane_basis(normal)
    points = [vertex.Center() for face_id in face_ids for vertex in g.faces[face_id].Vertices()]
    u = [point.dot(first) for point in points]
    v = [point.dot(second) for point in points]
    return max(u) - min(u), max(v) - min(v)


def _cylinder_wall(g, face_id, normal):
    surface = BRepAdaptor_Surface(g.faces[face_id].wrapped)
    if surface.GetType() != 1:
        return False
    cylinder = surface.Cylinder()
    return g.parallel(g.Vector(*cylinder.Axis().Direction().Coord()), normal)


def _wall_shape(g, walls, normal):
    planar = [wall for wall in walls if g.faces[wall].geomType() == "PLANE"]
    rounded = [wall for wall in walls if _cylinder_wall(g, wall, normal)]
    if len(planar) == len(walls):
        directions = {_key(_absolute(g.normal(wall))) for wall in planar}
        return "rectangular" if len(directions) == 2 else "polygonal"
    if len(planar) == 2 and len(rounded) == 2 and len(walls) == 4:
        if abs(g.normal(planar[0]).dot(g.normal(planar[1])) + 1) <= 1e-8:
            return "obround"
    return None


def exterior_faces(g):
    """Faces reachable from outside: the turned surfaces plus every plane that borders them."""
    exterior = set(g.outer_faces)
    for face in g.planes:
        if g.adjacent([face]).intersection(g.outer_faces):
            exterior.add(face)
    return exterior


def pocket_cavities(g, excluded=()):
    """Yield ``(kind, roles, parameters)`` for every prismatic cavity found."""
    planar_ids = set(g.planes)
    outer = exterior_faces(g)
    visited = set()
    for floor_id in g.planes:
        if floor_id in visited:
            continue
        floor_ids = coplanar_floor(g, floor_id, planar_ids)
        visited.update(floor_ids)
        if floor_ids.intersection(excluded):
            continue
        # A pocket floor never borders the turned outer surface; an end face does.
        if g.adjacent(floor_ids).intersection(outer):
            continue
        normal = g.normal(floor_id)
        if _offset(g, floor_id) <= TOLERANCE:
            continue
        walls = g.adjacent(floor_ids, "LINE") & planar_ids
        if len(walls) < 3:
            continue
        shared = set(planar_ids)
        for wall in walls:
            shared &= g.adjacent([wall])
        openings = sorted(shared - floor_ids - set(walls))
        if not openings or len(openings) > 2:
            continue
        if any(g.faces[face].geomType() != "PLANE" for face in openings):
            continue
        if any(not g.parallel(g.normal(face), normal) for face in openings):
            continue
        if len(openings) == 1 and _offset(g, openings[0]) <= _offset(g, floor_id) + TOLERANCE:
            continue
        if not _closed_loop(g, walls):
            continue
        shape = _wall_shape(g, walls, normal)
        if shape is None:
            continue
        through = len(openings) == 2
        if through:
            # A window is only claimed when both mouths really lie on the outer
            # surface; a cavity that stays inside the blank is not a window.
            if not all(face in outer for face in openings):
                continue
            kind = "through_pocket_or_window"
        else:
            if openings[0] not in outer:
                continue
            kind = "rectangular_pocket" if shape == "rectangular" else "non_circular_hole"
        first, second = _extent(g, floor_ids, normal)
        if min(first, second) <= TOLERANCE:
            continue
        mouths = [g.faces[face].Center() for face in openings]
        depth = abs((mouths[0] - g.faces[floor_id].Center()).dot(normal))
        if through:
            depth = abs((mouths[1] - mouths[0]).dot(normal))
        if depth <= TOLERANCE:
            continue
        corner = [wall for wall in walls
                  if g.faces[wall].geomType() == "CYLINDER" and _cylinder_wall(g, wall, normal)]
        roles = {"floor": sorted(floor_ids), "walls": sorted(walls)}
        if corner:
            roles["corners"] = sorted(corner)
        parameters = {"lengthMm": round(max(first, second), 3), "widthMm": round(min(first, second), 3),
                      "depthMm": round(depth, 3), "wallCount": len(walls), "wallShape": shape,
                      "openings": 2 if through else 1, "openingDirection": _key(normal)}
        if corner:
            parameters["cornerCount"] = len(corner)
        if through:
            parameters["sizeMm"] = round(math.hypot(first, second), 3)
            parameters["profile"] = f"{parameters['widthMm']}x{parameters['lengthMm']}"
            parameters["direction"] = _key(normal)
        if kind == "rectangular_pocket":
            parameters["cornerRadiusMm"] = None
        yield kind, roles, parameters


def pockets(candidates, kind, definition, *, skipped):
    note = {
        "rectangular_pocket": "侧壁构成闭合矩环形、腔底与开口均为平面，开口位于外表面。",
        "through_pocket_or_window": "侧壁闭合且两端开口均在外表面，无封闭腔底。",
        "non_circular_hole": "侧壁为闭合非圆轮廓，含腔底或两端贯通。",
    }[kind]
    results = []
    for candidate, roles, parameters in candidates:
        if candidate != kind:
            continue
        minimum = definition.get("minimumDepthMm")
        failed = ["minimumDepthMm"] if minimum is not None and parameters["depthMm"] < minimum else []
        row = manufacture(kind, definition, roles, parameters, note, skipped, failed)
        if row:
            results.append(row)
    return results


def circular_pockets(g, definition, *, skipped):
    """M09 stays a candidate of the drilled cavity: same geometry as a blind bore.

    The specification itself notes that a circular pocket cannot be separated
    from a blind hole by geometry alone, so the row is emitted as a composite of
    the already recognized cavity instead of inventing a second detector.
    """
    results = []
    for item in g.cavities:
        if item["type"] != "blind_hole":
            continue
        diameter = item["parameters"].get("diameterMm")
        depth = item["parameters"].get("axialSpanMm") or item["parameters"].get("depthMm")
        if not diameter or not depth:
            continue
        if diameter <= TOLERANCE or depth / diameter > 0.6:
            continue
        roles = {"wall": list(item["faceIds"]),
                 "floor": [face for face in g.adjacent(item["faceIds"])
                           if g.faces[face].geomType() == "PLANE"]}
        if not roles["floor"]:
            continue
        parameters = {"diameterMm": diameter, "depthMm": round(depth, 3), "floorType": "平底",
                      "openingDirection": _key(g.Vector(*item["parameters"]["axis"])),
                      "childFeatureId": item["id"]}
        row = manufacture("circular_pocket", definition, roles, parameters,
                          "与已识别盲孔同形，按径深比不大于 0.6 归入圆形型腔候选。", skipped)
        if row:
            results.append(row)
    return results
