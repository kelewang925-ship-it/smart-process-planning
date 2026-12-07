from collections import defaultdict
from itertools import combinations
import math

from shaft_turning import ARC_COVERAGE, TOLERANCE, manufacture, shaft_planar_faces
from shaft_edges import coaxial_arc


def coaxial(g, params):
    direction = params.get("axis")
    center = params.get("centerMm")
    return (direction and center and g.parallel(g.Vector(*direction), g.axis)
            and (g.Vector(*center) - g.origin).cross(g.axis).Length <= TOLERANCE)


def circular_neighbors(g, face_id, candidates):
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    result = set()
    for edge in g.faces[face_id].Edges():
        if edge.geomType() != "CIRCLE":
            continue
        circle = BRepAdaptor_Curve(edge.wrapped).Circle()
        offset = g.Vector(*circle.Location().Coord()) - g.origin
        direction = g.Vector(*circle.Axis().Direction().Coord())
        if not g.parallel(direction, g.axis) or offset.cross(g.axis).Length > TOLERANCE:
            continue
        result.update(g.ids[id(other)] for shared, other in g.owners[edge.hashCode()]
                      if edge.isSame(shared) and g.ids[id(other)] in candidates and g.ids[id(other)] != face_id)
    return result


def connected_components(adjacency):
    unchecked = set(adjacency)
    while unchecked:
        pending = [min(unchecked)]
        found = set()
        while pending:
            node = pending.pop()
            if node in unchecked:
                unchecked.remove(node)
                found.add(node)
                pending.extend(adjacency[node])
        yield found


def stations(g, params):
    center = g.station(g.Vector(*params["centerMm"]))
    half = params["axialSpanMm"] / 2
    return center - half, center + half


def stepped_bores(g, definition, *, skipped):
    bore_rows = []
    for row in g.features:
        params = row["parameters"]
        if row["type"] not in ("through_hole", "hole_candidate") or not coaxial(g, params):
            continue
        start, end = stations(g, params)
        if not any(sleeve["radius_mm"] > params["diameterMm"] / 2 + TOLERANCE
                   and sleeve["from_mm"] < end - TOLERANCE and sleeve["to_mm"] > start + TOLERANCE
                   for sleeve in g.cylinders):
            continue
        match = next((item for item in bore_rows if abs(item["parameters"]["diameterMm"] - params["diameterMm"]) <= TOLERANCE
                      and all(abs(a - b) <= TOLERANCE for a, b in zip(stations(g, item["parameters"]), (start, end)))), None)
        if match is None:
            bore_rows.append({**row, "faceIds": list(row["faceIds"])})
        else:
            match["faceIds"].extend(row["faceIds"])
            if row["type"] == "through_hole":
                match["type"] = row["type"]
    if len(bore_rows) < 2:
        return []
    bore_by_face = {face: index for index, row in enumerate(bore_rows) for face in row["faceIds"]}
    transition_kinds = {"PLANE": "steps", "TORUS": "rounds", "CONE": "cones"}
    transition_faces = {face: transition_kinds[shape.geomType()] for face, shape in g.faces.items()
                        if shape.geomType() in transition_kinds}
    face_candidates = set(transition_faces) | set(bore_by_face)
    contacts = {face: circular_neighbors(g, face, face_candidates) for face in transition_faces}
    transition_graph = {face: neighbors.intersection(transition_faces) for face, neighbors in contacts.items()}
    bore_graph = {index: set() for index in range(len(bore_rows))}
    bounded_transitions = []
    for component in connected_components(transition_graph):
        attached = {bore_by_face[neighbor] for face in component for neighbor in contacts[face] if neighbor in bore_by_face}
        if len(attached) < 2:
            continue
        # A transition must lie within the stations of the bore segments it connects.
        bounds = [stations(g, bore_rows[index]["parameters"]) for index in attached]
        start, end = min(row[0] for row in bounds), max(row[1] for row in bounds)
        if any(g.station_range(face)[0] < start - TOLERANCE or g.station_range(face)[1] > end + TOLERANCE
               for face in component):
            continue
        for index in attached:
            bore_graph[index].update(attached - {index})
        bounded_transitions.append((attached, component))
    result = []
    for indices in connected_components(bore_graph):
        if len(indices) < 2 or not any(bore_rows[index]["type"] == "through_hole" for index in indices):
            continue
        ordered = sorted((bore_rows[index] for index in indices), key=lambda row: stations(g, row["parameters"]))
        roles = {"bore": sorted({face for row in ordered for face in row["faceIds"]})}
        roles_by_kind = defaultdict(set)
        for attached, component in bounded_transitions:
            if attached <= indices:
                for face in component:
                    roles_by_kind[transition_faces[face]].add(face)
        roles.update({kind: sorted(faces) for kind, faces in roles_by_kind.items()})
        params = [row["parameters"] for row in ordered]
        start = min(stations(g, param)[0] for param in params)
        end = max(stations(g, param)[1] for param in params)
        diameters = [param["diameterMm"] for param in params]
        output = {"minimumDiameterMm": min(diameters), "maximumDiameterMm": max(diameters),
                  "segmentCount": len(params), "startMm": start, "endMm": end, "diametersMm": diameters,
                  "axis": g.axis.toTuple()}
        result.append(manufacture("stepped_axial_bore", definition, roles, output,
                                  "同轴内圆段由共享圆边的轴向过渡面连成一组。", skipped))
    return result


def segmented_terminal_faces(g, excluded, definition, *, skipped):
    from radial_hole import hole_diameter_failures

    stations = [g.station(vertex.Center()) for face in g.faces.values() for vertex in face.Vertices()]
    terminals = ((min(stations), -1), (max(stations), 1))
    planes = set(g.planes)
    results = []
    for station, outward in terminals:
        groups = []
        for face_id in g.planes:
            face = g.faces[face_id]
            if (face_id in excluded or abs(g.station(face.Center()) - station) > TOLERANCE
                    or face.normalAt().dot(g.axis) * outward < 1 - 1e-8):
                continue
            edges = face.Edges()
            arcs = defaultdict(float)
            for edge in edges:
                if arc := coaxial_arc(edge, g.origin, g.axis, TOLERANCE):
                    _, radius, sweep = arc
                    key = next((value for value in arcs if abs(value - radius) <= TOLERANCE), radius)
                    arcs[key] += sweep
            if len(arcs) != 2:
                continue
            inner, outer = sorted(arcs)
            lips = set()
            for edge in edges:
                if edge.geomType() != "LINE":
                    continue
                radii = sorted((vertex.Center() - g.origin).cross(g.axis).Length for vertex in edge.Vertices())
                if len(radii) != 2 or abs(radii[0] - inner) > TOLERANCE or radii[1] <= inner + TOLERANCE:
                    continue
                for shared, other in g.owners[edge.hashCode()]:
                    neighbor = g.ids[id(other)]
                    if neighbor == face_id or not edge.isSame(shared):
                        continue
                    if neighbor in planes:
                        candidates = {neighbor}
                    elif other.geomType() == "CYLINDER":
                        candidates = g.adjacent([neighbor], "LINE").intersection(planes)
                    else:
                        continue
                    walls = {wall for wall in candidates if g.transverse(g.normal(wall), g.axis)}
                    if len(walls) == 1:
                        lips.update(walls)
            group = next((row for row in groups if abs(row[0] - inner) <= TOLERANCE
                          and abs(row[1] - outer) <= TOLERANCE), None)
            if group is None:
                group = (inner, outer, [])
                groups.append(group)
            group[2].append((face_id, arcs[outer], len(lips) == 2))
        for _, outer, fragments in groups:
            if (not all(has_two_lips for _, _, has_two_lips in fragments)
                    or sum(sweep for _, sweep, _ in fragments) >= math.tau - TOLERANCE):
                continue
            face_ids = sorted(face_id for face_id, _, _ in fragments)
            diameter = 2 * outer
            params = {"diameterMm": diameter, "stationMm": station, "normal": (g.axis * outward).toTuple(),
                      "areaMm2": sum(g.faces[face_id].Area() for face_id in face_ids)}
            feature = manufacture("shaft_end_face", definition, {"surface": face_ids}, params,
                                  "端部共面环形分片具有相同内外圆边界，每片两侧连接开口槽壁。",
                                  skipped, hole_diameter_failures(definition, diameter))
            if feature:
                results.append(feature)
    return results


def slotted_terminal_faces(g, slots, excluded, definition, *, skipped):
    from radial_hole import hole_diameter_failures

    if not slots:
        return []

    stations = [g.station(vertex.Center()) for face in g.faces.values() for vertex in face.Vertices()]
    results = []
    for station, outward, slot_end in ((min(stations), -1, "startMm"), (max(stations), 1, "endMm")):
        end_slots = [roles for _, roles, params in slots if abs(params[slot_end] - station) <= TOLERANCE]
        floors = {face_id for roles in end_slots for face_id in roles["floor"]}
        walls = {face_id for roles in end_slots for face_id in roles["walls"]}
        if not floors:
            continue
        for face_id in g.planes:
            face = g.faces[face_id]
            if (face_id in excluded or abs(g.station(face.Center()) - station) > TOLERANCE
                    or face.normalAt().dot(g.axis) * outward < 1 - 1e-8
                    or len(face.Wires()) != 1 or not face.outerWire().IsClosed()):
                continue

            contacts = set()
            outer_radii = []
            for edge_id, neighbors in g.topology.boundary([face_id]):
                edge, curve, kind, _ = g.topology.edges[edge_id]
                if kind != "shared" or len(neighbors) != 1:
                    break
                neighbor = next(iter(neighbors))
                if neighbor in walls and curve == "LINE":
                    contacts.add(neighbor)
                    continue
                if neighbor not in floors and neighbor not in g.outer_faces:
                    break
                arc = coaxial_arc(edge, g.origin, g.axis)
                if arc is None:
                    break
                contacts.add(neighbor)
                if neighbor in g.outer_faces:
                    outer_radii.append(arc[1])
            else:
                if not outer_radii or not contacts.intersection(floors):
                    continue
                if any(contacts.intersection(group) and not group <= contacts
                       for group in (set(roles["floor"] + roles["walls"]) for roles in end_slots)):
                    continue
                diameter = 2 * max(outer_radii)
                parameters = {"diameterMm": diameter, "outline": "非圆闭合轮廓",
                              "stationMm": station, "areaMm2": face.Area(),
                              "normal": (g.axis * outward).toTuple()}
                feature = manufacture("shaft_end_face", definition, {"surface": [face_id]}, parameters,
                                      "位于轴向极端，外圆、槽底与槽壁沿共享边围成完整闭合边界。",
                                      skipped, hole_diameter_failures(definition, diameter))
                if feature:
                    results.append(feature)
    return results


def rounded_terminal_faces(g, faces, matches, definition, *, skipped, cylindrical_slots=(), groove_walls=()):
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from radial_hole import hole_diameter_failures

    kind = "shaft_end_face"
    results = shaft_planar_faces(faces, g.owners, matches, kind, g.profile, definition, skipped=skipped,
                                 groove_walls=groove_walls)
    used = {face for row in results for face in row["faceIds"]}
    groups = []
    for face_id, face in g.faces.items():
        shape = face.geomType()
        if shape not in ("TORUS", "CONE"):
            continue
        surface = BRepAdaptor_Surface(face.wrapped)
        surface = surface.Torus() if shape == "TORUS" else surface.Cone()
        if not g.parallel(g.Vector(*surface.Axis().Direction().Coord()), g.axis):
            continue
        location = g.Vector(*(surface.Location() if shape == "TORUS" else surface.Apex()).Coord())
        if (location - g.origin).cross(g.axis).Length > TOLERANCE:
            continue
        size = ((surface.MajorRadius(), surface.MinorRadius()) if shape == "TORUS"
                else (abs(surface.SemiAngle()),))
        signature = (g.station(location), *size, *g.station_range(face_id))
        group = next((row for row in groups if row["type"] == shape and all(
            abs(a - b) <= TOLERANCE for a, b in zip(signature, row["signature"]))), None)
        if group is None:
            groups.append({"type": shape, "signature": signature, "faceIds": [face_id]})
        else:
            group["faceIds"].append(face_id)
    transitions = len(groups)
    groups.extend(g.cylinders)
    group_by_face = {face: index for index, group in enumerate(groups) for face in group["faceIds"]}

    def links(face_ids, origin, inward, excluded):
        contacts = defaultdict(list)
        for face_id in face_ids:
            for edge in g.faces[face_id].Edges():
                arc = coaxial_arc(edge, g.origin, g.axis, TOLERANCE)
                if not arc or (arc[0] - origin) * inward < -TOLERANCE:
                    continue
                for shared, other in g.owners[edge.hashCode()]:
                    index = group_by_face.get(g.ids[id(other)])
                    if index is None or index in excluded or not edge.isSame(shared):
                        continue
                    if not any(edge.isSame(seen) for seen, _ in contacts[index]):
                        contacts[index].append((edge, arc))
        connected = []
        for index, arcs in contacts.items():
            station, radius, _ = arcs[0][1]
            if not all(abs(t - station) <= TOLERANCE and abs(r - radius) <= TOLERANCE for _, (t, r, _) in arcs):
                continue
            if sum(arc[2] for _, arc in arcs) >= math.tau * ARC_COVERAGE - TOLERANCE:
                connected.append((index, station, radius))
        return connected

    for face_id in g.planes:
        if face_id in used or not g.parallel(g.normal(face_id), g.axis):
            continue
        station = g.station(g.faces[face_id].Center())
        inward = 1 if station < g.first - TOLERANCE else -1 if station > g.last + TOLERANCE else 0
        if not inward or g.normal(face_id).dot(g.axis) * inward > -1 + 1e-8:
            continue
        next_links = links([face_id], station, inward, set())
        path = []
        if len(next_links) != 1:
            continue
        diameter = 2 * next_links[0][2]
        while len(next_links) == 1 and next_links[0][0] < transitions:
            index, boundary, _ = next_links[0]
            path.append(index)
            next_links = links(groups[index]["faceIds"], boundary, inward, set(path))
        if not path or len(next_links) != 1 or next_links[0][0] < transitions:
            continue
        sleeve = groups[next_links[0][0]]
        terminal = sleeve["from_mm"] if inward > 0 else sleeve["to_mm"]
        if abs(terminal - (g.first if inward > 0 else g.last)) > TOLERANCE:
            continue
        roles = {"surface": [face_id]}
        for index in path:
            key = "rounds" if groups[index]["type"] == "TORUS" else "cones"
            roles.setdefault(key, []).extend(groups[index]["faceIds"])
        output = {"diameterMm": diameter, "stationMm": station, "areaMm2": g.faces[face_id].Area(),
                  "normal": g.normal(face_id).toTuple()}
        feature = manufacture(kind, definition, roles, output, "经同轴圆角或锥面连接到端部外圆，逐段验证共享圆边。",
                              skipped, hole_diameter_failures(definition, diameter))
        if feature:
            results.append(feature)
    excluded = {face for row in results for face in row["faceRoles"]["surface"]}
    slotted = slotted_terminal_faces(g, cylindrical_slots, excluded, definition, skipped=skipped)
    results.extend(slotted)
    excluded.update(face for row in slotted for face in row["faceRoles"]["surface"])
    results.extend(segmented_terminal_faces(g, excluded, definition, skipped=skipped))
    return results


def conical_bore_port(g, definition, *, skipped):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    results = []
    candidates = [row for row in g.cavities if row["type"] == "hole_candidate"]
    for axial in candidates:
        params = axial["parameters"]
        if not coaxial(g, params):
            continue
        start, end = stations(g, params)
        neighbors = g.adjacent(axial["faceIds"], "CIRCLE")
        caps = {1: [], -1: []}
        entries = {1: [], -1: []}
        for face_id in sorted(neighbors):
            face = g.faces[face_id]
            if face.geomType() != "CONE":
                continue
            cone = BRepAdaptor_Surface(face.wrapped).Cone()
            direction = g.Vector(*cone.Axis().Direction().Coord())
            apex = g.Vector(*cone.Apex().Coord())
            if not g.parallel(direction, g.axis) or (apex - g.origin).cross(g.axis).Length > TOLERANCE:
                continue
            apex_station = g.station(apex)
            low, high = g.station_range(face_id)
            if any((vertex.Center() - apex).Length <= TOLERANCE for vertex in face.Vertices()):
                if apex_station > end + TOLERANCE and abs(low - end) <= TOLERANCE:
                    caps[1].append((face_id, apex_station))
                if apex_station < start - TOLERANCE and abs(high - start) <= TOLERANCE:
                    caps[-1].append((face_id, apex_station))
            elif abs(low - g.first) <= TOLERANCE and abs(high - start) <= TOLERANCE:
                entries[-1].append(face_id)
            elif abs(high - g.last) <= TOLERANCE and abs(low - end) <= TOLERANCE:
                entries[1].append(face_id)

        ends = [direction for direction in (-1, 1) if caps[direction] and entries[-direction]]
        if len(ends) != 1:
            continue
        closing = ends[0]
        opening = g.first if closing > 0 else g.last
        bottom = caps[closing][0][1]
        if any(abs(station - bottom) > TOLERANCE for _, station in caps[closing]):
            continue
        linked = g.adjacent(axial["faceIds"])
        for port in candidates:
            port_params = port["parameters"]
            direction = g.Vector(*port_params["axis"])
            center = g.Vector(*port_params["centerMm"])
            if not g.transverse(direction, g.axis) or abs((center - g.origin).dot(direction.cross(g.axis))) > TOLERANCE:
                continue
            if not linked.intersection(port["faceIds"]):
                continue
            outer_contact = g.adjacent(port["faceIds"])
            rims = sorted(face for face in outer_contact if g.faces[face].geomType() == "BSPLINE"
                          and g.adjacent([face]).intersection(g.outer_faces))
            if not outer_contact.intersection(g.outer_faces) and not rims:
                continue
            roles = {"bore": axial["faceIds"], "port": port["faceIds"],
                     "tip": [face for face, _ in caps[closing]], "entry": entries[-closing]}
            if rims:
                roles["portEntry"] = rims
            output = {"diameterMm": params["diameterMm"], "portDiameterMm": port_params["diameterMm"],
                      "cylinderDepthMm": params["axialSpanMm"], "depthMm": abs(bottom - opening),
                      "entryStationMm": opening, "tipStationMm": bottom, "stationMm": g.station(center),
                      "axis": g.axis.toTuple()}
            results.append(manufacture("conical_bore_with_port", definition, roles, output,
                                       "沿开口倒角、轴向孔壁及锥尖核对孔深，侧孔以共享边确认连通。", skipped))
    return results


def shoulders_with_rounds(g, faces, matches, definition, *, skipped, groove_walls=()):
    from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface

    # Radial groove walls are owned by the shared groove geometry, not by the recognizer row,
    # so a retired groove recognizer cannot turn them into shoulder faces.
    shared_walls = set(groove_walls)
    sharp = shaft_planar_faces(faces, g.owners, matches, "shaft_shoulder_face", g.profile, definition,
                               skipped=skipped, groove_walls=shared_walls)
    blocked = {face for row in matches + sharp + skipped
               if row.get("type") in ("ring_groove", "shaft_shoulder_face")
               or row["definition"]["code"] == "SHAFT_RING_GROOVE"
               for role, ids in row["faceRoles"].items() if role.startswith("surface") or role.endswith("Wall") for face in ids}
    blocked.update(shared_walls)
    sleeve_by_face = {face: index for index, item in enumerate(g.cylinders) for face in item["faceIds"]}
    tori = {}
    for face_id, face in g.faces.items():
        if face.geomType() == "TORUS":
            torus = BRepAdaptor_Surface(face.wrapped).Torus()
            if g.parallel(g.Vector(*torus.Axis().Direction().Coord()), g.axis) and (
                    g.Vector(*torus.Location().Coord()) - g.origin).cross(g.axis).Length <= TOLERANCE:
                tori[face_id] = circular_neighbors(g, face_id, sleeve_by_face)
    for face_id in g.planes:
        if face_id in blocked or not g.parallel(g.normal(face_id), g.axis):
            continue
        station = g.station(g.faces[face_id].Center())
        covered = defaultdict(list)
        for edge in g.faces[face_id].Edges():
            if edge.geomType() != "CIRCLE":
                continue
            arc = BRepAdaptor_Curve(edge.wrapped)
            circle = arc.Circle()
            if (not g.parallel(g.Vector(*circle.Axis().Direction().Coord()), g.axis)
                    or (g.Vector(*circle.Location().Coord()) - g.origin).cross(g.axis).Length > TOLERANCE):
                continue
            for shared, neighbor in g.owners[edge.hashCode()]:
                if not edge.isSame(shared):
                    continue
                neighbor_id = g.ids[id(neighbor)]
                for cylinder in tori.get(neighbor_id, {neighbor_id} if neighbor_id in sleeve_by_face else ()):
                    index = sleeve_by_face[cylinder]
                    if not any(edge.isSame(previous) for previous, _, _ in covered[index]):
                        covered[index].append((edge, abs(arc.LastParameter() - arc.FirstParameter()),
                                               neighbor_id if neighbor_id in tori else None))
        complete = [index for index, arcs in covered.items()
                    if sum(span for _, span, _ in arcs) >= math.tau * ARC_COVERAGE - TOLERANCE]
        left = [index for index in complete if g.cylinders[index]["to_mm"] <= station + TOLERANCE]
        right = [index for index in complete if g.cylinders[index]["from_mm"] >= station - TOLERANCE]
        if len(left) != 1 or len(right) != 1:
            continue
        a, b = left[0], right[0]
        radius_a, radius_b = g.cylinders[a]["radius_mm"], g.cylinders[b]["radius_mm"]
        transitions = sorted({transition for index in (a, b) for _, _, transition in covered[index] if transition})
        width = abs(radius_a - radius_b)
        if not transitions or width <= TOLERANCE:
            continue
        output = {"outerDiameterMm": 2 * max(radius_a, radius_b), "innerDiameterMm": 2 * min(radius_a, radius_b),
                  "radialWidthMm": width, "stationMm": station, "areaMm2": g.faces[face_id].Area(),
                  "normal": g.normal(face_id).toTuple()}
        minimum = definition.get("minimumRadialWidthMm")
        failed = ["minimumRadialWidth"] if minimum is not None and width < minimum - TOLERANCE else []
        feature = manufacture("shaft_shoulder_face", definition, {"surface": [face_id], "rounds": transitions},
                              output, "两侧外圆通过完整同轴圆边直接或跨相切圆角连接肩平面。", skipped, failed)
        if feature:
            sharp.append(feature)
    return sharp


def independent_transitions(g, matches, kind, definition, *, skipped):
    used_faces = {face for row in matches for face in row["faceIds"]}
    results = []
    for candidate in g.features:
        if candidate["type"] != kind or used_faces.intersection(candidate["faceIds"]):
            continue
        roles = {"transition": candidate["faceIds"]}
        results.append(manufacture("shaft_edge_" + kind, definition, roles, candidate["parameters"],
                                   "几何过渡面与相邻支撑面共享拓扑边，留待审核确认用途。", skipped))
    return results


def transverse_bore_pairs(g, matches, definition, *, skipped):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    fork_bores = {face for row in matches if row["type"] in ("fork_coaxial_holes", "eye_through_hole")
                  for face in row["faceIds"]}
    candidates = []
    for hole in g.features:
        if hole["type"] != "through_hole" or fork_bores.intersection(hole["faceIds"]):
            continue
        params = hole["parameters"]
        axis = g.Vector(*params["axis"])
        center = g.Vector(*params["centerMm"])
        if not g.transverse(axis, g.axis):
            continue
        bore_faces = set(hole["faceIds"])
        mouths = {-1: defaultdict(list), 1: defaultdict(list)}
        rounded_faces = set()
        for face_id in sorted(g.adjacent(bore_faces, "CIRCLE")):
            face = g.faces[face_id]
            if face.geomType() != "CONE":
                continue
            cone = BRepAdaptor_Surface(face.wrapped).Cone()
            if not g.parallel(g.Vector(*cone.Axis().Direction().Coord()), axis) or (
                    g.Vector(*cone.Apex().Coord()) - center).cross(axis).Length > TOLERANCE:
                continue
            for edge in face.Edges():
                arc = coaxial_arc(edge, center, axis)
                if not arc or (arc[1] <= params["diameterMm"] / 2 + TOLERANCE):
                    continue
                sign = 1 if arc[0] > 0 else -1
                if abs(arc[0]) <= params["axialSpanMm"] / 2 + TOLERANCE:
                    continue
                for shared, other in g.owners[edge.hashCode()]:
                    if (other.geomType() != "PLANE" or not edge.isSame(shared)
                            or other.normalAt().dot(axis) * sign < 1 - 1e-8):
                        continue
                    plane = g.ids[id(other)]
                    if not any(edge.isSame(prior) for prior, _, _ in mouths[sign][plane]):
                        mouths[sign][plane].append((edge, arc[0], arc[2]))
                    rounded_faces.add(face_id)
        boundaries = []
        for sign in (-1, 1):
            found = [(plane, arcs[0][1]) for plane, arcs in mouths[sign].items()
                     if math.isclose(sum(arc[2] for arc in arcs), math.tau, abs_tol=TOLERANCE)]
            if len(found) == 1:
                boundaries.append(found[0])
        if len(boundaries) == 2:
            candidates.append((hole, rounded_faces, boundaries))
    results = []
    for a, b in combinations(candidates, 2):
        pa, pb = a[0]["parameters"], b[0]["parameters"]
        if abs(pa["diameterMm"] - pb["diameterMm"]) > TOLERANCE or not g.same_axis(pa, pb):
            continue
        axis = g.Vector(*pa["axis"])
        center_a, center_b = (g.Vector(*row["centerMm"]) for row in (pa, pb))
        positions = []
        for slot, params, center in ((a, pa, center_a), (b, pb, center_b)):
            projection = center.dot(axis)
            sign = g.Vector(*params["axis"]).dot(axis)
            positions.append(sorted(projection + value * sign for _, value in slot[2]))
        gap = max(start for start, _ in positions) - min(end for _, end in positions)
        if gap <= TOLERANCE:
            continue
        first, second = (a, b) if center_a.dot(axis) < center_b.dot(axis) else (b, a)
        roles = {"firstBore": first[0]["faceIds"], "secondBore": second[0]["faceIds"],
                 "chamfers": sorted(a[1] | b[1])}
        output = {"diameterMm": pa["diameterMm"], "firstDepthMm": first[0]["parameters"]["axialSpanMm"],
                  "secondDepthMm": second[0]["parameters"]["axialSpanMm"], "gapMm": gap,
                  "stationMm": g.station(center_a), "axis": axis.toTuple()}
        results.append(manufacture("transverse_coaxial_bores", definition, roles, output,
                                   "两段等径横向通孔同轴且分离，四个孔口分别经倒角连接支承平面。", skipped))
    return results


def slot_rim_rounds(g, floor, inner, outer):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    neighbors = g.adjacent([floor], "CIRCLE")
    rims = []
    for face in neighbors:
        if g.faces[face].geomType() != "TORUS":
            continue
        torus = BRepAdaptor_Surface(g.faces[face].wrapped).Torus()
        center = g.Vector(*torus.Location().Coord())
        axis = g.Vector(*torus.Axis().Direction().Coord())
        if (not g.parallel(axis, g.axis) or (center - g.origin).cross(g.axis).Length > TOLERANCE
                or abs(abs(g.station(center) - g.station(g.faces[floor].Center())) - torus.MinorRadius()) > TOLERANCE):
            continue
        rims.append(face)
    inside = circular_neighbors(g, floor, {face for face in rims if circular_neighbors(g, face, inner)})
    outside = circular_neighbors(g, floor, {face for face in rims if circular_neighbors(g, face, outer)})
    if len(inside) == 1 and len(outside) == 1 and inside != outside:
        return sorted(inside | outside)
    return []


def rounded_radial_slots(g, definition, *, skipped):
    inner = {face for item in g.features if item["type"] in ("hole_candidate", "through_hole")
             and coaxial(g, item["parameters"]) for face in item["faceIds"]}
    if not inner or not g.outer_faces:
        return []
    planes = set(g.planes)
    radial_edges = []
    for item in g.cavities:
        if not g.transverse(g.Vector(*item["parameters"]["axis"]), g.axis):
            continue
        neighbors = g.adjacent(item["faceIds"], "LINE").intersection(planes)
        if len(neighbors) >= 2:
            radial_edges.append((item, neighbors))
    results = []
    for (a, neighbors_a), (b, neighbors_b) in combinations(radial_edges, 2):
        pa, pb = a["parameters"], b["parameters"]
        axis = g.Vector(*pa["axis"])
        ca, cb = (g.Vector(*params["centerMm"]) for params in (pa, pb))
        delta = ca - cb
        # STEP trimming can shift the midpoint along either cylinder without moving its axis.
        offset = delta - axis * delta.dot(axis)
        if (abs(pa["diameterMm"] - pb["diameterMm"]) > TOLERANCE
                or not g.parallel(axis, g.Vector(*pb["axis"]))
                or not g.transverse(offset, g.axis) or offset.Length <= TOLERANCE):
            continue
        floors = [face for face in neighbors_a.intersection(neighbors_b) if g.parallel(g.normal(face), g.axis)]
        if len(floors) != 1:
            continue
        lane = offset.normalized()
        walls_a = [face for face in neighbors_a if g.parallel(g.normal(face), lane)]
        walls_b = [face for face in neighbors_b if g.parallel(g.normal(face), lane)]
        if len(walls_a) != 1 or len(walls_b) != 1 or walls_a == walls_b:
            continue
        first, second = walls_a[0], walls_b[0]
        if g.normal(first).dot(g.normal(second)) > -1 + 1e-8:
            continue
        width = abs((g.faces[first].Center() - g.faces[second].Center()).dot(lane))
        if abs(width - offset.Length - pa["diameterMm"]) > TOLERANCE:
            continue
        floor = floors[0]
        radius = pa["diameterMm"] / 2
        floor_station = g.station(g.faces[floor].Center())
        if (abs(abs(g.station(ca) - floor_station) - radius) > TOLERANCE
                or any(abs(abs((center - g.faces[wall].Center()).dot(lane)) - radius) > TOLERANCE
                       for center, wall in ((ca, first), (cb, second)))):
            continue
        roles = {"floor": [floor], "walls": [first, second], "rounds": sorted(a["faceIds"] + b["faceIds"])}
        direct = all(neighbors.intersection(inner) and neighbors.intersection(g.outer_faces)
                     for neighbors in (g.adjacent(a["faceIds"]), g.adjacent(b["faceIds"])))
        if not direct:
            rims = slot_rim_rounds(g, floor, inner, g.outer_faces)
            if not rims:
                continue
            roles["rimRounds"] = rims
        params = {"widthMm": width, "radiusMm": radius, "stationMm": floor_station, "normal": g.normal(floor).toTuple()}
        results.append(manufacture("rounded_radial_slot", definition, roles, params,
                                   "两侧壁经圆柱圆角连接槽底，槽面组直接或经环面圆角接到内外圆。", skipped))
    return results


def through_window_open(solid, point, direction, inner, outer):
    from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
    from OCP.gp import gp_Dir, gp_Lin, gp_Pnt

    margin = 10 * TOLERANCE
    start = inner - margin
    if solid.isInside(point + direction * start, TOLERANCE):
        return False
    ray = IntCurvesFace_ShapeIntersector()
    ray.Load(solid.wrapped, 1e-7)
    ray.Perform(gp_Lin(gp_Pnt(*point.toTuple()), gp_Dir(*direction.toTuple())), start, outer + margin)
    return ray.IsDone() and ray.NbPnt() == 0


def recessed_radial_windows(g, solid, definition, *, skipped):
    radii = {face: row["parameters"]["diameterMm"] / 2 for row in g.features
             if coaxial(g, row["parameters"]) for face in row["faceIds"] if g.faces[face].geomType() == "CYLINDER"}
    eligible = {face for face, shape in g.faces.items() if shape.geomType() in ("PLANE", "CYLINDER") and face not in radii}
    adjacency = {face: g.adjacent([face]) for face in eligible}
    groups = []
    for component in connected_components({face: neighbors & eligible for face, neighbors in adjacency.items()}):
        boundary = set().union(*(adjacency[face] for face in component)) - component
        if not boundary or not boundary <= radii.keys():
            continue
        sizes = sorted({round(radii[face], 5) for face in boundary})
        if len(sizes) != 2:
            continue
        inner, outer = sizes
        inner_faces = {face for face in boundary if abs(radii[face] - inner) <= TOLERANCE}
        outer_faces = boundary - inner_faces
        planes = component.intersection(g.planes)
        recess = {face for face in planes if adjacency[face] & outer_faces}
        window = planes - recess
        rounds = component - planes
        back = sorted(face for face in recess if g.transverse(g.normal(face), g.axis))
        if len(back) < 2 or not window or not rounds:
            continue
        radial = g.normal(back[0])
        back_offset = (g.faces[back[0]].Center() - g.origin).dot(radial)
        if not inner < back_offset < outer:
            continue
        if any(g.normal(face).dot(radial) < 1 - 1e-8
               or abs((g.faces[face].Center() - g.origin).dot(radial) - back_offset) > TOLERANCE for face in back):
            continue
        lane = g.axis.cross(radial).normalized()
        walls = sorted(face for face in window if adjacency[face] & inner_faces and g.parallel(g.normal(face), lane))
        axial = sorted(face for face in planes if adjacency[face] & inner_faces and g.parallel(g.normal(face), g.axis))
        if (len(walls) != 2 or len(axial) != 2 or g.normal(walls[0]).dot(g.normal(walls[1])) > -1 + 1e-8
                or g.normal(axial[0]).dot(g.normal(axial[1])) > -1 + 1e-8):
            continue
        lateral = sorted((g.faces[face].Center() - g.origin).dot(lane) for face in walls)
        axial_limits = sorted(g.station(g.faces[face].Center()) for face in axial)
        width, height = lateral[1] - lateral[0], axial_limits[1] - axial_limits[0]
        if min(width, height) <= TOLERANCE:
            continue
        station = sum(axial_limits) / 2
        side_offset = sum(lateral) / 2
        inner_crossing = math.sqrt(max(0, inner * inner - side_offset * side_offset))
        outer_crossing = math.sqrt(max(0, outer * outer - side_offset * side_offset))
        point = g.origin + g.axis * station + lane * side_offset
        if inner_crossing <= TOLERANCE or not through_window_open(solid, point, radial, inner_crossing, outer_crossing):
            continue
        roles = {"recess": sorted(recess), "window": sorted(window), "rounds": sorted(rounds)}
        params = {"widthMm": width, "heightMm": height,
                  "stationMm": station, "recessDepthMm": outer - back_offset, "normal": radial.toTuple()}
        groups.append((roles, params))

    results = []
    for roles, params in groups:
        pattern = [item for _, item in groups if all(abs(item[key] - params[key]) <= TOLERANCE
                   for key in ("stationMm", "widthMm", "heightMm", "recessDepthMm"))]
        radial = g.Vector(*params["normal"])
        tangent = g.axis.cross(radial)
        angles = sorted(math.atan2(tangent.dot(g.Vector(*item["normal"])), radial.dot(g.Vector(*item["normal"])))
                        for item in pattern)
        expected = math.tau / len(angles)
        gaps = [b - a for a, b in zip(angles, angles[1:] + [angles[0] + math.tau])]
        if len(angles) > 1 and all(abs(gap - expected) <= TOLERANCE for gap in gaps):
            params.update(patternCount=len(angles), patternSpacingDeg=math.degrees(expected))
        results.append(manufacture("recessed_radial_window", definition, roles, params,
                                   "外侧凹槽与内孔窗口共享连续边界，径向截线验证窗口贯通。", skipped))
    return results


def rounded_bands(g, definition, *, skipped):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    candidates = []
    for plane in g.planes:
        normal = g.normal(plane)
        if not g.transverse(normal, g.axis):
            continue
        reachable = g.adjacent([plane], "LINE")
        if len(reachable) != 4 or any(g.faces[face].geomType() != "CYLINDER" for face in reachable):
            continue
        radii = [BRepAdaptor_Surface(g.faces[face].wrapped).Cylinder().Radius() for face in reachable]
        if max(radii) - min(radii) > TOLERANCE:
            continue
        neighbors = g.adjacent(reachable)
        limits = {face for face in neighbors.intersection(g.planes) if g.parallel(g.normal(face), g.axis)}
        if len(limits) != 2:
            continue
        corners = {face for face in neighbors if g.faces[face].geomType() == "SPHERE"
                   and len(g.adjacent([face]).intersection(reachable)) == 2
                   and abs(BRepAdaptor_Surface(g.faces[face].wrapped).Sphere().Radius() - radii[0]) <= TOLERANCE}
        if len(corners) != 4:
            continue
        bound_stations = sorted(g.station(g.faces[face].Center()) for face in limits)
        sleeve = [{**item, "faceIds": sorted(neighbors.intersection(item["faceIds"]))}
                  for item in g.cylinders if item["from_mm"] >= bound_stations[0] - TOLERANCE
                  and item["to_mm"] <= bound_stations[1] + TOLERANCE and neighbors.intersection(item["faceIds"])]
        if sum(len(item["faceIds"]) for item in sleeve) != 2 or any(
                abs(item["radius_mm"] - sleeve[0]["radius_mm"]) > TOLERANCE for item in sleeve):
            continue
        offset = abs((g.faces[plane].Center() - g.origin).dot(normal))
        if offset >= sleeve[0]["radius_mm"] - TOLERANCE:
            continue
        candidates.append((plane, normal, limits, reachable, corners, sleeve, offset, radii[0], bound_stations))
    results = []
    for a, b in combinations(candidates, 2):
        if (a[1].dot(b[1]) > -1 + 1e-8 or a[2] != b[2] or abs(a[6] - b[6]) > TOLERANCE
                or abs(a[7] - b[7]) > TOLERANCE or abs(a[5][0]["radius_mm"] - b[5][0]["radius_mm"]) > TOLERANCE):
            continue
        arc_faces = sorted({face for candidate in (a, b) for sleeve in candidate[5] for face in sleeve["faceIds"]})
        rounds = sorted(face for face in g.adjacent(a[2]).intersection(g.adjacent(arc_faces))
                        if g.faces[face].geomType() == "TORUS")
        if not rounds:
            continue
        start, end = a[8]
        roles = {"flats": [a[0], b[0]], "shoulders": sorted(a[2]), "arcs": arc_faces,
                 "edgeRounds": sorted(a[3] | b[3]), "corners": sorted(a[4] | b[4]), "axialRounds": rounds}
        output = {"acrossFlatsMm": a[6] + b[6], "lengthMm": end - start, "radiusMm": a[7],
                  "diameterMm": 2 * a[5][0]["radius_mm"], "startMm": start, "endMm": end, "normal": a[1].toTuple()}
        results.append(manufacture("rounded_opposed_flats_band", definition, roles, output,
                                   "两个相对平面分别沿等半径边圆角接到相同的轴向肩面与外圆弧。", skipped))
    return results
