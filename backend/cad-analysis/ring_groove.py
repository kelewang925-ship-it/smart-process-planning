import math
from typing import NamedTuple
from shaft_edges import coaxial_arc


class WallRim(NamedTuple):
    station: float
    radius: float
    walls: set[str]
    transitions: set[str]


def ring_grooves(faces, profile, definition, *, skipped=None):
    """Recognize closed external grooves with two radial walls."""
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    if not profile or not definition:
        return []

    tolerance = 1e-5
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
    maximum_bottom_length = definition.get("maximumBottomLengthMm")
    grooves = []
    rule = {key: definition[key] for key in ("code", "name")}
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
        roles = {"bottom": bottom["faceIds"]}
        if len(left_matches) == 1:
            roles["leftWall"] = sorted(left.walls)
        if len(right_matches) == 1:
            roles["rightWall"] = sorted(right.walls)
        parameters = {"widthMm": width, "bottomLengthMm": bottom_length, "bottomDiameterMm": radius * 2,
                      "startMm": start, "endMm": end}
        if len(left_matches) != 1 or len(right_matches) != 1:
            if skipped is not None and left_neighbors and right_neighbors and len(roles) > 1:
                skipped.append({"decision": "missing_roles", "faceRoles": roles, "definition": rule,
                                "parameters": parameters})
            continue
        left_shoulder, left_rim = left_matches[0]
        right_shoulder, right_rim = right_matches[0]
        left_depth = left_shoulder["radius_mm"] - radius
        right_depth = right_shoulder["radius_mm"] - radius
        parameters.update(leftDepthMm=left_depth, rightDepthMm=right_depth)
        failed = []
        if width + tolerance < definition["minimumWidthMm"]:
            failed.append("width")
        if min(left_depth, right_depth) + tolerance < definition["minimumDepthMm"]:
            failed.append("depth")
        if maximum_bottom_length is not None and bottom_length > maximum_bottom_length + tolerance:
            failed.append("bottomLength")
        transitions = left.transitions | right.transitions | left_rim.transitions | right_rim.transitions
        role_faces = {face_id for group in roles.values() for face_id in group}
        if failed:
            if skipped is not None:
                skipped.append({"decision": "threshold", "failed": failed, "faceRoles": {**roles, "transition": sorted(transitions)},
                                "definition": rule, "parameters": parameters})
            continue
        if transitions:
            roles["transition"] = sorted(transitions)
        grooves.append({
            "type": "ring_groove", "faceIds": sorted(role_faces | transitions),
            "faceRoles": roles, "source": "geometry", "status": "pending",
            "definition": rule, "parameters": parameters,
            "requirements": {"tolerance": None, "roughness": None},
            "note": "槽底和较高外圆通过完整同轴圆边连接径向槽壁，允许中间有相切圆角。",
        })
    return grooves
