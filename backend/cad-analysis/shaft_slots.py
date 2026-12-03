import math
from itertools import combinations

from cadquery import Vector
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface

from shaft_turning import TOLERANCE, cylinder_segments, manufacture


SLOT_KINDS = ("axial_open_slot", "transverse_slot", "keyway_candidate", "inclined_slot")


def cylindrical_slot_candidates(profile, topology):
    """Identify double-open axial recesses with a coaxial cylindrical floor."""
    axis, origin = Vector(*profile["axis"]), Vector(*profile["originMm"])
    faces = topology.faces
    cylinders = cylinder_segments(profile)

    def station(point):
        return (point - origin).dot(axis)

    def shared_edges(face_ids, curve_kind):
        for edge_id, neighbors in topology.boundary(face_ids):
            edge, curve, connection, _ = topology.edges[edge_id]
            if curve == curve_kind and connection == "shared":
                yield edge, next(iter(neighbors))

    def along_slot(edge, start, end):
        first, last = sorted(station(edge.positionAt(t)) for t in (0, 1))
        return (abs(first - start) <= TOLERANCE and abs(last - end) <= TOLERANCE
                and abs(edge.tangentAt(0.5).dot(axis)) >= 1 - 1e-8)

    for floor in cylinders:
        start, end, radius = floor["from_mm"], floor["to_mm"], floor["radius_mm"]
        outer_segments = [row for row in cylinders if row["radius_mm"] > radius + TOLERANCE
                          and row["from_mm"] <= start + TOLERANCE and row["to_mm"] >= end - TOLERANCE]
        if not outer_segments:
            continue
        pending = set(floor["faceIds"])
        while pending:
            seed = min(pending)
            group = {seed}
            queue = [seed]
            pending.remove(seed)
            while queue:
                connected = pending.intersection(topology.adjacent([queue.pop()], "LINE"))
                group.update(connected)
                pending.difference_update(connected)
                queue.extend(connected)

            openings = {}
            for edge, face_id in shared_edges(group, "CIRCLE"):
                face = faces[face_id]
                if face.geomType() != "PLANE":
                    continue
                point = station(edge.positionAt(0.5))
                direction = face.normalAt().dot(axis)
                if direction <= -1 + 1e-8 and abs(point - start) <= TOLERANCE:
                    openings[0] = face_id
                if direction >= 1 - 1e-8 and abs(point - end) <= TOLERANCE:
                    openings[1] = face_id
            if len(openings) != 2:
                continue

            center = sum((faces[face_id].Center() for face_id in sorted(group)), Vector()) / len(group)
            walls = {}
            for edge, face_id in shared_edges(group, "LINE"):
                face = faces[face_id]
                midpoint = edge.positionAt(0.5)
                if (face.geomType() == "PLANE" and along_slot(edge, start, end)
                        and abs(face.normalAt().dot(axis)) <= TOLERANCE
                        and face.normalAt().dot(center - midpoint) > TOLERANCE
                        and set(openings.values()) <= topology.adjacent([face_id], "LINE")):
                    walls[face_id] = midpoint
            if len(walls) != 2:
                continue
            contacts = [{face_id: edge.positionAt(0.5) for edge, face_id in shared_edges([wall], "LINE")
                         if along_slot(edge, start, end)} for wall in sorted(walls)]
            matches = []
            for outer in outer_segments:
                outer_ids = set(outer["faceIds"])
                lips = [[point for face_id, point in edges.items() if face_id in outer_ids] for edges in contacts]
                if all(len(points) == 1 for points in lips):
                    matches.append((outer["radius_mm"], (lips[0][0] - lips[1][0]).Length))
            if len(matches) != 1:
                continue
            outer_radius, mouth_width = matches[0]
            left, right = walls.values()
            parameters = {"floorKind": "cylinder", "bottomDiameterMm": 2 * radius,
                          "referenceDiameterMm": 2 * outer_radius, "bottomWidthMm": (left - right).Length,
                          "mouthWidthMm": mouth_width, "depthMm": outer_radius - radius,
                          "lengthMm": end - start, "startMm": start, "endMm": end,
                          "openings": 2, "endTypes": ["open", "open"], "direction": axis.toTuple()}
            yield "axial_open_slot", {"floor": sorted(group), "walls": sorted(walls)}, parameters


def slot_end(g, face_id, edge, direction, outward, floor_normal, width, walls, exterior):
    face = g.faces[face_id]
    if face_id in exterior:
        return "open"
    if face.geomType() == "PLANE" and set(walls) <= g.adjacent([face_id]):
        alignment = g.normal(face_id).dot(direction) * outward
        if alignment < -1 + 1e-8:
            return "flat"
        if alignment > 1 - 1e-8 and g.adjacent([face_id]).intersection(exterior):
            return "open"
    if face.geomType() == "CYLINDER" and edge.geomType() == "CIRCLE":
        cylinder = BRepAdaptor_Surface(face.wrapped).Cylinder()
        if (g.parallel(g.Vector(*cylinder.Axis().Direction().Coord()), floor_normal)
                and abs(2 * cylinder.Radius() - width) <= TOLERANCE):
            return "round"
    return None


def coplanar_floor(g, face_id, planar_ids):
    origin = g.faces[face_id].Center()
    normal = g.normal(face_id)
    floor = {face_id}
    remaining = [face_id]
    while remaining:
        neighbors = g.adjacent([remaining.pop()]).intersection(planar_ids) - floor
        connected = {neighbor for neighbor in neighbors if g.normal(neighbor).dot(normal) >= 1 - 1e-8
                     and abs((g.faces[neighbor].Center() - origin).dot(normal)) <= TOLERANCE}
        floor.update(connected)
        remaining.extend(connected)
    return floor


def supported_end(g, entries, walls, width):
    kinds = {end for end, _, _ in entries}
    if len(kinds) != 1:
        return False
    kind = next(iter(kinds))
    faces = {face_id for _, face_id, _ in entries}
    if kind != "round":
        return kind == "open" or len(faces) == 1
    if not set(walls) <= g.adjacent(faces):
        return False
    arcs = [edge for _, _, edge in entries]
    centers = [g.Vector(*BRepAdaptor_Curve(edge.wrapped).Circle().Location().Coord()) for edge in arcs]
    return (all((center - centers[0]).Length <= TOLERANCE for center in centers)
            and abs(sum(edge.Length() for edge in arcs) - math.pi * width / 2) <= TOLERANCE)


def flat_slot_candidates(g, excluded_floors):
    planar_ids = set(g.planes)
    visited = set()
    for floor_id in g.planes:
        if floor_id in visited:
            continue
        floor = g.faces[floor_id]
        normal = floor.normalAt()
        if not g.transverse(normal, g.axis):
            continue
        floor_ids = coplanar_floor(g, floor_id, planar_ids)
        visited.update(floor_ids)
        if floor_ids.intersection(excluded_floors):
            continue
        floor_center = sum((g.faces[member].Center() for member in floor_ids), g.Vector()) / len(floor_ids)
        floor_radius = (floor_center - g.origin).dot(normal)
        if floor_radius <= TOLERANCE:
            continue
        walls = [face_id for face_id in sorted(g.adjacent(floor_ids, "LINE").intersection(planar_ids))
                 if g.transverse(g.normal(face_id), normal)]
        floor_candidates = []
        for left, right in combinations(walls, 2):
            wall_normal = g.normal(left)
            if wall_normal.dot(g.normal(right)) > -1 + 1e-8:
                continue
            pair = (left, right)
            side_contacts = [g.adjacent([wall]) for wall in pair]
            supports = [row for row in g.cylinders
                        if all(contacts.intersection(row["faceIds"]) for contacts in side_contacts)]
            if len(supports) != 1:
                continue
            cylinder = supports[0]
            depth = cylinder["radius_mm"] - floor_radius
            width = abs((g.faces[left].Center() - g.faces[right].Center()).dot(wall_normal))
            if min(depth, width) <= TOLERANCE:
                continue
            direction = normal.cross(wall_normal).normalized()
            axial = g.parallel(direction, g.axis)
            transverse = g.transverse(direction, g.axis)
            sign = direction.dot(g.axis) if axial else max(direction.toTuple(), key=abs)
            if sign < 0:
                direction = -direction
            endpoints = [[], []]
            positions = [(vertex.Center() - g.origin).dot(direction)
                         for member in floor_ids for vertex in g.faces[member].Vertices()]
            exterior = set(cylinder["faceIds"])
            unresolved_end = False
            for edge_id, neighbors in g.topology.boundary(floor_ids):
                edge, _, kind, _ = g.topology.edges[edge_id]
                if neighbors.intersection(pair):
                    continue
                if kind != "shared" or len(neighbors) != 1:
                    unresolved_end = True
                    break
                face_id = next(iter(neighbors))
                midpoint = edge.positionAt(0.5)
                outward = 1 if (midpoint - floor_center).dot(direction) > 0 else -1
                end = slot_end(g, face_id, edge, direction, outward, normal, width, pair, exterior)
                if not end:
                    unresolved_end = True
                    break
                endpoints[int(outward > 0)].append((end, face_id, edge))
                positions.append((midpoint - g.origin).dot(direction))
            if unresolved_end or not all(supported_end(g, entries, pair, width) for entries in endpoints):
                continue
            end_types = [entries[0][0] for entries in endpoints]
            openings = end_types.count("open")
            length = max(positions) - min(positions)
            if length <= width + TOLERANCE:
                continue
            if axial:
                kind = "axial_open_slot" if openings == 2 else "keyway_candidate"
            elif transverse:
                kind = "transverse_slot"
            else:
                kind = "inclined_slot"
            end_faces = sorted({face_id for entries in endpoints for end, face_id, _ in entries if end != "open"})
            roles = {"floor": sorted(floor_ids), "walls": list(pair)}
            if end_faces:
                roles["ends"] = end_faces
            parameters = {"widthMm": width, "depthMm": depth, "lengthMm": length,
                          "endTypes": end_types, "openings": openings, "direction": direction.toTuple()}
            if axial:
                parameters.update(startMm=min(positions), endMm=max(positions))
            else:
                parameters["angleDeg"] = (90 if transverse
                                          else math.degrees(math.acos(abs(direction.dot(g.axis)))))
            floor_candidates.append((kind, roles, parameters))
        if len(floor_candidates) == 1:
            yield floor_candidates[0]


def flat_slots(candidates, kind, definition, *, skipped):
    note = "槽底、相对侧壁和两端均有共享边证据。"
    if kind == "keyway_candidate":
        note += "键槽用途待图纸或人工确认。"
    if kind == "inclined_slot":
        note += "槽方向与主轴既不平行也不垂直，按斜向槽候选输出。"
    return [manufacture(kind, definition, roles, parameters, note, skipped)
            for candidate, roles, parameters in candidates if candidate == kind]
