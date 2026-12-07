"""Shared geometric facts for closed external grooves.

The ring groove recognizer used to be the only place that knew which cylinder face is a groove
floor and which radial planes are its walls. External cylinders, shoulder faces and the stepped
shaft excluded those faces only when the groove result happened to be present, so retiring the
legacy recognizer silently changed their output.

This module derives the same ownership from geometry alone. Both the repository recognizer and
the geometry snapshot consume it, so one shared fact keeps every recognizer stable across a
per-code cutover.
"""
import math
from typing import NamedTuple

from shaft_edges import coaxial_arc

TOLERANCE = 1e-5


class WallRim(NamedTuple):
    station: float
    radius: float
    walls: set
    transitions: set


def groove_candidates(faces, profile, tolerance=TOLERANCE):
    """Closed external grooves derived from the measured boundary alone.

    Each candidate is a plain geometry fact: the floor faces, the two radial wall groups and
    the measured widths. Thresholds are applied later by :func:`accepted_grooves` so ownership
    and the recognizer can never disagree.
    """
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    if not profile:
        return []
    origin = Vector(*profile["originMm"])
    axis = Vector(*profile["axis"])
    face_ids = {id(face): f"S001-F{index:06}" for index, face in enumerate(faces, 1)}
    faces_by_id = {face_ids[id(face)]: face for face in faces}
    cylinders = [row for row in profile["segments"] if row["type"] == "外圆段"]
    wall_ids = set()
    tori = {}
    neighbors = {}
    for face in faces:
        face_id = face_ids[id(face)]
        kind = face.geomType()
        if kind == "TORUS":
            torus = BRepAdaptor_Surface(face.wrapped).Torus()
            if abs(Vector(*torus.Axis().Direction().Coord()).dot(axis)) < 1 - 1e-8:
                continue
            tori[face_id] = torus
        elif kind == "PLANE" and abs(face.normalAt().dot(axis)) >= 1 - 1e-8:
            wall_ids.add(face_id)
        else:
            continue
        for edge in face.Edges():
            if edge.geomType() in ("CIRCLE", "BSPLINE"):
                neighbors.setdefault(edge.hashCode(), []).append((edge, face_id))

    def near(a, b):
        return abs(a - b) <= tolerance

    def axial(point):
        offset = Vector(*point.Coord()) - origin
        station = offset.dot(axis)
        return station if (offset - axis * station).Length <= tolerance else None

    def ring_curve(edge):
        return coaxial_arc(edge, origin, axis, tolerance)

    def linked_faces(edge):
        return [face_id for other, face_id in neighbors.get(edge.hashCode(), ()) if edge.isSame(other)]

    def add_arc(arcs, edge, angle):
        matches = arcs.setdefault(edge.hashCode(), [])
        if not any(edge.isSame(other) for other, _ in matches):
            matches.append((edge, angle))

    def complete(arcs):
        span = sum(angle for edges in arcs.values() for _, angle in edges)
        return near(span, math.tau)

    def wall_connections(edge, station, radius, direction, rise):
        for neighbor in linked_faces(edge):
            if neighbor in wall_ids:
                yield neighbor, None, edge, station, radius
                continue
            torus = tori[neighbor]
            minor = torus.MinorRadius()
            center = axial(torus.Location())
            major = torus.MajorRadius()
            # A tangent quarter-round meets the cylinder at the torus center's station
            # and the radial wall one minor radius beyond that station.
            if center is None or not near(center, station) or not near(major, radius + rise * minor):
                continue
            for exit_edge in faces_by_id[neighbor].Edges():
                ring = ring_curve(exit_edge)
                if ring and near(ring[0], station + direction * minor) and near(ring[1], major):
                    for wall in linked_faces(exit_edge):
                        if wall in wall_ids:
                            yield wall, neighbor, exit_edge, ring[0], ring[1]

    def shared_rim(segment, station, direction, rise):
        walls, transitions = set(), set()
        entry_arcs, exit_arcs = {}, {}
        wall_ring = None
        radius = segment["radius_mm"]
        for face_id in segment["faceIds"]:
            for edge in faces_by_id[face_id].Edges():
                ring = ring_curve(edge)
                if not ring or not near(ring[0], station) or not near(ring[1], radius):
                    continue
                for wall, transition, exit_edge, exit_station, exit_radius in wall_connections(
                        edge, station, radius, direction, rise):
                    if wall_ring and not (near(wall_ring[0], exit_station) and near(wall_ring[1], exit_radius)):
                        return None
                    wall_ring = (exit_station, exit_radius)
                    walls.add(wall)
                    if transition:
                        transitions.add(transition)
                    add_arc(entry_arcs, edge, ring[2])
                    add_arc(exit_arcs, exit_edge, ring_curve(exit_edge)[2])
        if wall_ring and complete(entry_arcs) and complete(exit_arcs):
            return WallRim(*wall_ring, walls, transitions)
        return None

    def rims_for(segment, rise):
        return (shared_rim(segment, segment["from_mm"], -1, rise),
                shared_rim(segment, segment["to_mm"], 1, rise))

    def match_wall(bottom_rim, shoulder_rim):
        return (bottom_rim and shoulder_rim and near(bottom_rim.station, shoulder_rim.station)
                and bottom_rim.radius + tolerance < shoulder_rim.radius
                and bottom_rim.walls == shoulder_rim.walls)

    shoulder_rims = [rims_for(segment, -1) for segment in cylinders]
    candidates = []
    for bottom in cylinders:
        start, end = bottom["from_mm"], bottom["to_mm"]
        bottom_length = end - start
        radius = bottom["radius_mm"]
        bottom_area = sum(faces_by_id[face_id].Area() for face_id in bottom["faceIds"])
        if not math.isclose(bottom_area, math.tau * radius * bottom_length, rel_tol=1e-5, abs_tol=tolerance):
            continue
        left, right = rims_for(bottom, 1)
        if (not left and not right) or (left and right and left.walls & right.walls):
            continue
        if left:
            start = left.station
        if right:
            end = right.station
        width = end - start
        shoulders = [(segment, ends) for segment, ends in zip(cylinders, shoulder_rims)
                     if segment["radius_mm"] > radius + tolerance]
        left_neighbors = [(segment, rim) for segment, (_, rim) in shoulders
                          if near(rim.station if rim else segment["to_mm"], start)]
        right_neighbors = [(segment, rim) for segment, (rim, _) in shoulders
                           if near(rim.station if rim else segment["from_mm"], end)]
        left_matches = [(segment, rim) for segment, rim in left_neighbors if match_wall(left, rim)]
        right_matches = [(segment, rim) for segment, rim in right_neighbors if match_wall(right, rim)]
        candidate = {"floor": list(bottom["faceIds"]), "startMm": start, "endMm": end, "widthMm": width,
                     "bottomLengthMm": bottom_length, "bottomDiameterMm": radius * 2,
                     "leftLinked": left is not None, "rightLinked": right is not None,
                     "leftNear": bool(left_neighbors), "rightNear": bool(right_neighbors),
                     "leftWall": [], "rightWall": [], "transition": [],
                     "leftDepthMm": None, "rightDepthMm": None}
        if len(left_matches) == 1:
            candidate["leftWall"] = sorted(left.walls)
        if len(right_matches) == 1:
            candidate["rightWall"] = sorted(right.walls)
        if len(left_matches) == 1 and len(right_matches) == 1:
            candidate["leftDepthMm"] = left_matches[0][0]["radius_mm"] - radius
            candidate["rightDepthMm"] = right_matches[0][0]["radius_mm"] - radius
            candidate["transition"] = sorted(left.transitions | right.transitions
                                             | left_matches[0][1].transitions | right_matches[0][1].transitions)
        candidates.append(candidate)
    return candidates


def accepted_grooves(candidates, definition, tolerance=TOLERANCE):
    """Apply the definition thresholds and return accepted rows plus rejected diagnostics."""
    accepted = []
    rejected = []
    rule = {key: definition[key] for key in ("code", "name")}
    maximum_bottom_length = definition.get("maximumBottomLengthMm")
    for row in candidates:
        roles = {"bottom": row["floor"]}
        if row["leftWall"]:
            roles["leftWall"] = row["leftWall"]
        if row["rightWall"]:
            roles["rightWall"] = row["rightWall"]
        parameters = {"widthMm": row["widthMm"], "bottomLengthMm": row["bottomLengthMm"],
                      "bottomDiameterMm": row["bottomDiameterMm"], "startMm": row["startMm"],
                      "endMm": row["endMm"]}
        if row["leftDepthMm"] is None or row["rightDepthMm"] is None:
            if row["leftNear"] and row["rightNear"] and len(roles) > 1:
                rejected.append({"decision": "missing_roles", "faceRoles": roles, "definition": rule,
                                 "parameters": parameters})
            continue
        parameters["leftDepthMm"] = row["leftDepthMm"]
        parameters["rightDepthMm"] = row["rightDepthMm"]
        failed = []
        if row["widthMm"] + tolerance < definition["minimumWidthMm"]:
            failed.append("width")
        if min(row["leftDepthMm"], row["rightDepthMm"]) + tolerance < definition["minimumDepthMm"]:
            failed.append("depth")
        if maximum_bottom_length is not None and row["bottomLengthMm"] > maximum_bottom_length + tolerance:
            failed.append("bottomLength")
        if failed:
            rejected.append({"decision": "threshold", "failed": failed,
                             "faceRoles": {**roles, "transition": row["transition"]},
                             "definition": rule, "parameters": parameters})
            continue
        if row["transition"]:
            roles["transition"] = row["transition"]
        accepted.append({"faceRoles": roles, "parameters": parameters,
                         "faceIds": sorted({face for group in roles.values() for face in group})})
    return accepted, rejected


def groove_ownership(faces, profile, definition, tolerance=TOLERANCE):
    """Floor and wall faces owned by accepted grooves, independent of the recognizer result."""
    if not profile or not definition:
        return {"floors": [], "walls": []}
    accepted, _ = accepted_grooves(groove_candidates(faces, profile, tolerance), definition, tolerance)
    floors, walls = set(), set()
    for row in accepted:
        floors.update(row["faceRoles"]["bottom"])
        walls.update(row["faceRoles"].get("leftWall", ()))
        walls.update(row["faceRoles"].get("rightWall", ()))
    return {"floors": sorted(floors), "walls": sorted(walls)}
