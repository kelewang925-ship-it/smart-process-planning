import math

from radial_hole import hole_depth_failures, hole_diameter_failures
from shaft_bore import coaxial, stations, stepped_bores
from shaft_edges import coaxial_arc
from shaft_turning import TOLERANCE, manufacture
from topology import VoidPaths


def complete_ring_contacts(g, faces, station, radius, supports, axis_origin=None, *, tangent=False):
    """Return support faces when shared circular edges cover a full ring."""
    edges = []
    neighbors = set()
    for face_id in faces:
        for edge in g.faces[face_id].Edges():
            arc = coaxial_arc(edge, g.origin if axis_origin is None else axis_origin, g.axis, TOLERANCE)
            if arc is None or abs(arc[0] - station) > TOLERANCE or abs(arc[1] - radius) > TOLERANCE:
                continue
            attached = {g.ids[id(other)] for shared, other in g.owners[edge.hashCode()]
                        if g.ids[id(other)] in supports and edge.isSame(shared)}
            if attached and tangent:
                point = edge.positionAt(0.5)
                normal = g.faces[face_id].normalAt(point)
                attached = {neighbor for neighbor in attached
                            if abs(normal.dot(g.faces[neighbor].normalAt(point))) >= 1 - 1e-6}
            if not attached:
                continue
            neighbors.update(attached)
            if not any(edge.isSame(previous) for previous, _ in edges):
                edges.append((edge, arc[2]))
    return sorted(neighbors) if math.isclose(sum(sweep for _, sweep in edges), math.tau,
                                             rel_tol=0, abs_tol=TOLERANCE) else []


def _cone_end_has_exterior_support(g, faces, station, radius, outward, fillets):
    if complete_ring_contacts(g, faces, station, radius, g.outer_faces):
        return True
    rounds = complete_ring_contacts(g, faces, station, radius, fillets, tangent=True)
    if not rounds:
        return False
    boundary = "to_mm" if outward < 0 else "from_mm"
    round_ids = set(rounds)
    return any(
        (cylinder[boundary] - station) * outward > TOLERANCE
        and complete_ring_contacts(g, cylinder["faceIds"], cylinder[boundary], cylinder["radius_mm"],
                                   round_ids, tangent=True) == rounds
        for cylinder in g.cylinders
    )


def cone_has_exterior_support(g, segment, fillets):
    return all(
        _cone_end_has_exterior_support(g, segment["faceIds"], segment[boundary], segment[radius], outward, fillets)
        for boundary, radius, outward in (("from_mm", "start_radius_mm", -1), ("to_mm", "end_radius_mm", 1))
    )


def external_cones(g, definition, *, skipped):
    chamfers = {face for row in g.features if row["type"] == "chamfer" for face in row["faceIds"]}
    fillets = {face for row in g.features if row["type"] == "fillet" for face in row["faceIds"]}
    rows = []
    for segment in g.profile["segments"]:
        if segment["type"] != "锥面" or chamfers.intersection(segment["faceIds"]):
            continue
        start, end = segment["from_mm"], segment["to_mm"]
        first, last = segment["start_radius_mm"], segment["end_radius_mm"]
        length = end - start
        radial_change = abs(first - last)
        if radial_change <= TOLERANCE or length <= radial_change + TOLERANCE:
            continue
        if not cone_has_exterior_support(g, segment, fillets):
            continue
        parameters = {"diametersMm": sorted((2 * first, 2 * last), reverse=True),
                      "lengthMm": length, "halfAngleDeg": math.degrees(math.atan2(radial_change, length)),
                      "taper": 2 * radial_change / length}
        rows.append(manufacture("external_cone", definition, {"surface": segment["faceIds"]}, parameters,
                                "完整同轴锥面的两端分别通过圆边直接或经相切圆角连接外圆。", skipped))
    return rows


def simple_shaft_holes(g, matches, kind, definition, *, skipped):
    # Keep the near-perpendicular band used by the existing radial-hole rules out of the
    # oblique rule. The perpendicular and parallel rules require a tighter positive match.
    axial_angle = 0.1
    radial_band = 5
    axis_distance = 0.01
    axial_planes = terminal_planes(g)
    exterior = g.outer_faces | axial_planes
    assigned = {face for row in matches for face in row["faceIds"]}
    rows = []
    for candidate in g.features:
        # hole_candidate 表示孔壁与相邻圆柱相交、或内外难判；下面的判据（孔轴角度、
        # 偏置量、邻面是否都落在外部开口上）本身就是比"类型标签"更强的证据，
        # 不该因为标签待定就把整条孔丢掉。按贯通孔处理，孔型仍留待图纸核对。
        if (candidate["type"] not in ("through_hole", "blind_hole", "hole_candidate")
                or assigned.intersection(candidate["faceIds"])
                or "相交" in (candidate.get("note") or "")):
            continue
        params = candidate["parameters"]
        hole_axis = g.Vector(*params["axis"])
        delta = g.Vector(*params["centerMm"]) - g.origin
        cross = g.axis.cross(hole_axis)
        angle = math.degrees(math.atan2(cross.Length, abs(g.axis.dot(hole_axis))))
        through = candidate["type"] in ("through_hole", "hole_candidate")
        floor = None if through else g.floor(candidate)
        if not through and not floor:
            continue
        neighbors = g.adjacent(candidate["faceIds"])
        if not neighbors or neighbors - exterior - set(floor[0] if floor else ()):
            continue
        output = {"diameterMm": params["diameterMm"], "axis": params["axis"],
                  "openings": 2 if through else 1}
        if kind == "offset_transverse_hole":
            if 90 - angle > axial_angle:
                continue
            offset = abs(delta.dot(cross.normalized()))
            if offset <= axis_distance:
                continue
            output.update(depthMm=params["axialSpanMm"], offsetMm=offset)
        else:
            if not axial_angle < angle < 90 - radial_band:
                continue
            output.update(axisAngleDeg=angle, depthMm=params["axialSpanMm"],
                          termination="through" if through else "blind")
        roles = {"bore": candidate["faceIds"]}
        if floor:
            roles["floor"] = floor[0]
        rows.append(manufacture(kind, definition, roles, output,
                                "孔壁与已核对的外部开口相接，盲孔另有闭合平底。", skipped))
    return rows


def axial_bore_opening(g, bore, station, inward, axis_origin, planes):
    wall = set(bore["faceIds"])
    radius = bore["parameters"]["diameterMm"] / 2
    neighbors = g.adjacent(wall)
    end_faces = {face for face in planes if g.normal(face).dot(g.axis) * inward < 0
                 and abs(g.station(g.faces[face].Center()) - station) <= TOLERANCE}
    rim = set(complete_ring_contacts(g, wall, station, radius, end_faces, axis_origin))
    if rim:
        return rim, set(), station
    # An entrance cone can move the opening away from the cylinder's end station.
    end_faces = {face for face in planes if g.normal(face).dot(g.axis) * inward < 0}
    entry = conical_entry(g, wall, neighbors, station, inward, radius, end_faces, axis_origin)
    if entry:
        faces, dimensions = entry
        return faces, faces, dimensions["entryStationMm"]
    return None


def through_axial_bores(g, solid, cavities, definition, *, stepped, skipped):
    rows_by_id = {row["id"]: row for row in g.features}
    connections = cavities["connections"]
    planes = {face for face in g.planes if g.parallel(g.normal(face), g.axis)}
    paths = VoidPaths(solid)
    reach = 2 * solid.BoundingBox().DiagonalLength
    results = []
    for component in cavities["components"]:
        ids = set(component["nodeIds"])
        links = [link for link in connections if ids.intersection(link["nodeIds"])]
        if (len(ids) > 1) != stepped or any(link["kind"] != "axial_transition" for link in links):
            continue
        bores = sorted((rows_by_id[node] for node in sorted(ids)),
                       key=lambda row: g.station(g.Vector(*row["parameters"]["centerMm"])))
        params = [row["parameters"] for row in bores]
        if any(not g.parallel(g.Vector(*p["axis"]), g.axis) or not g.same_axis(params[0], p) for p in params):
            continue
        spans = [stations(g, p) for p in params]
        if any(abs(a[1] - b[0]) > TOLERANCE for a, b in zip(spans, spans[1:])):
            continue
        center = g.Vector(*params[0]["centerMm"])
        origin = center - g.axis * g.station(center)
        left = axial_bore_opening(g, bores[0], spans[0][0], 1, origin, planes)
        right = axial_bore_opening(g, bores[-1], spans[-1][1], -1, origin, planes)
        if not left or not right:
            continue
        left_supports, left_cones, start = left
        right_supports, right_cones, end = right
        step_faces = {face for link in links for face in link["supportFaceIds"]}
        if not all(closed_contacts(g, bore["faceIds"], step_faces | left_supports | right_supports)
                   for bore in bores):
            continue
        if not paths.clear([origin + g.axis * (start - reach), origin + g.axis * (end + reach)]):
            continue
        diameters = [p["diameterMm"] for p in params]
        output = {"axis": g.axis.toTuple(), "openings": 2, "offsetMm": (origin - g.origin).Length,
                  "lengthMm": end - start}
        roles = {"bore": sorted(face for bore in bores for face in bore["faceIds"])}
        if stepped:
            output.update(segmentCount=len(bores), diametersMm=diameters, minimumDiameterMm=min(diameters),
                          maximumDiameterMm=max(diameters), startMm=start, endMm=end)
            roles["steps"] = sorted(step_faces)
        else:
            output["diameterMm"] = diameters[0]
        if cones := left_cones | right_cones:
            roles["cones"] = sorted(cones)
        kind = "stepped_axial_bore" if stepped else "axial_through_hole"
        feature = manufacture(kind, definition, roles, output,
                              "孔轴平行于主轴，两端完整开口由无阻挡的轴向空腔连通。", skipped)
        if feature:
            results.append(feature)
    return results


def axial_stepped_bores(g, definition, *, solid, cavities, skipped):
    through = through_axial_bores(g, solid, cavities, definition, stepped=True, skipped=skipped)
    claimed = {face for row in through for face in row["faceRoles"]["bore"]}
    return through + [row for row in stepped_bores(g, definition, skipped=skipped)
                      if not claimed.intersection(row["faceRoles"]["bore"])]


def terminal_planes(g):
    return {face for face in g.planes if g.parallel(g.normal(face), g.axis)
            and min(abs(g.station(g.faces[face].Center()) - end) for end in (g.first, g.last)) <= TOLERANCE}


def internal_bores(g):
    return [row for row in g.features if row["type"] in ("through_hole", "hole_candidate", "blind_hole")
            and coaxial(g, row["parameters"])]


def internal_cone(g, face_id, axis_origin=None):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    face = g.faces[face_id]
    if face.geomType() != "CONE":
        return None
    surface = BRepAdaptor_Surface(face.wrapped)
    cone = surface.Cone()
    axis = g.Vector(*cone.Axis().Direction().Coord())
    apex = g.Vector(*cone.Apex().Coord())
    origin = g.origin if axis_origin is None else axis_origin
    if not g.parallel(axis, g.axis) or (apex - origin).cross(g.axis).Length > TOLERANCE:
        return None
    u = (surface.FirstUParameter() + surface.LastUParameter()) / 2
    v = (surface.FirstVParameter() + surface.LastVParameter()) / 2
    point = g.Vector(*surface.Value(u, v).Coord())
    radial = point - origin - g.axis * g.station(point)
    if face.normalAt(point).dot(radial) >= -TOLERANCE:
        return None
    return apex, abs(cone.SemiAngle())


def conical_tip(g, face_id, station, inward):
    geometry = internal_cone(g, face_id)
    if geometry is None:
        return None
    apex, half_angle = geometry
    depth = (g.station(apex) - station) * inward
    if depth <= TOLERANCE or not any((vertex.Center() - apex).Length <= TOLERANCE
                                     for vertex in g.faces[face_id].Vertices()):
        return None
    return depth, half_angle


def closed_contacts(g, faces, supports):
    return all(others and others <= supports and g.topology.edges[edge_id][2] == "shared"
               for edge_id, others in g.topology.boundary(faces))


def rounded_boss_end(g, edge, face, normal, radius, sides):
    from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface

    circle = BRepAdaptor_Curve(edge.wrapped).Circle()
    cylinder = BRepAdaptor_Surface(g.faces[face].wrapped).Cylinder()
    if (abs(circle.Radius() - radius) > TOLERANCE
            or not g.parallel(g.Vector(*cylinder.Axis().Direction().Coord()), normal)
            or abs(edge.Length() / radius - math.pi) > TOLERANCE
            or not sides <= g.adjacent([face], "LINE")):
        return None
    midpoint = edge.positionAt(0.5)
    radial = midpoint - g.Vector(*circle.Location().Coord())
    if abs(abs(radial.dot(g.axis)) - radius) > TOLERANCE or g.faces[face].normalAt(midpoint).dot(radial) <= 0:
        return None
    return g.station(midpoint)


def local_boss_candidates(g):
    planes = set(g.planes)
    for top_id in g.planes:
        top = g.faces[top_id]
        normal = g.normal(top_id)
        if not g.transverse(normal, g.axis) or len(top.Wires()) != 1 or len(top.Edges()) != 4:
            continue
        across = g.axis.cross(normal).normalized()
        neighbors = g.adjacent([top_id], "LINE") & planes
        sides = {face for face in neighbors if g.parallel(g.normal(face), across)}
        if len(sides) != 2 or abs(sum(g.normal(face).dot(across) for face in sides)) > TOLERANCE:
            continue
        limits = neighbors - sides
        if any(not g.parallel(g.normal(face), g.axis) for face in limits):
            continue
        curved_edges = {}
        for edge_id, others in g.topology.boundary([top_id]):
            edge, curve, kind, _ = g.topology.edges[edge_id]
            if kind == "shared" and curve == "CIRCLE" and len(others) == 1:
                face = next(iter(others))
                if g.faces[face].geomType() == "CYLINDER":
                    curved_edges[face] = edge
        rounded = set(curved_edges)
        if len(limits) + len(rounded) != 2:
            continue
        side = [g.faces[face].Center().dot(across) for face in sides]
        width = max(side) - min(side)
        if width <= TOLERANCE:
            continue
        tips = [rounded_boss_end(g, edge, face, normal, width / 2, sides)
                for face, edge in curved_edges.items()]
        if any(tip is None for tip in tips):
            continue
        stations = [g.station(g.faces[face].Center()) for face in limits]
        start, end = min(stations + tips), max(stations + tips)
        if end - start <= TOLERANCE:
            continue
        if any(g.normal(face).dot(g.axis) * (g.station(g.faces[face].Center()) - (start + end) / 2) <= 0
               for face in limits):
            continue
        for cylinder in g.cylinders:
            reference = set(cylinder["faceIds"])
            flush = {face for face in limits if g.adjacent([face]) & reference
                     and min(abs(g.station(g.faces[face].Center()) - cylinder[key])
                             for key in ("from_mm", "to_mm")) <= TOLERANCE}
            walls = neighbors - (flush if rounded else set())
            skin = walls | rounded | {top_id}
            root = g.adjacent(skin)
            if (not root & reference or not root <= reference | flush or not closed_contacts(g, skin, root)
                    or not all(g.adjacent([face]) & reference for face in walls | rounded)):
                continue
            height = (top.Center() - g.origin).dot(normal) - cylinder["radius_mm"]
            if height <= TOLERANCE:
                continue
            output = {"heightMm": height, "sizeMm": [width, end - start], "positionMm": [start, end],
                      "root": [edge_id for edge_id, adjacent in g.topology.boundary(skin) if adjacent & reference]}
            roles = {"top": [top_id], "walls": sorted(walls)}
            if rounded:
                roles["cylindricalEnds"] = sorted(rounded)
                output["endRadiusMm"] = width / 2
            yield roles, output, sorted(root & reference)
            break


def local_bosses(candidates, definition, *, skipped):
    return [{**manufacture("local_boss", definition, roles, output,
                           "凸台顶面高出参考外圆，侧壁与参考外圆连续相接。", skipped),
             "supportFaceIds": supports} for roles, output, supports in candidates]


def internal_shoulders_and_floors(g, matches, definition, *, skipped):
    supported = {
        "axial_blind_hole": ("floor", "flatFloor", "plane", "floorStationMm"),
        "axial_conical_blind_hole": ("tip", "conicalFloor", "cone", "tipStationMm"),
        "counterbored_hole": ("shoulder", "shoulder", "annular_shoulder", "shoulderStationMm"),
    }
    rows = []
    for parent in matches:
        if parent["type"] not in supported:
            continue
        parent_role, role, kind, station_key = supported[parent["type"]]
        faces = parent["faceRoles"][parent_role]
        params = parent["parameters"]
        output = {"floorType": kind, "stationMm": params[station_key], "parentFeatureId": parent["id"],
                  "areaMm2": sum(g.faces[face_id].Area() for face_id in faces)}
        if kind == "cone":
            output["angleDeg"] = params["tipAngleDeg"]
        roles = {"bore": parent["faceRoles"]["bore"], role: faces}
        row = manufacture("internal_shoulder_or_floor", definition, roles, output,
                          "从已识别孔提取端部封底或开口扩径段底肩，保留原始面和所属孔。", skipped)
        rows.append({**row, "scope": "derived"})
    return rows


def center_hole_candidates(matches, definition, *, skipped):
    rows = []
    for parent in matches:
        if parent["type"] != "axial_conical_blind_hole" or "entry" not in parent["faceRoles"]:
            continue
        params = parent["parameters"]
        if not math.isclose(params["entryAngleDeg"], 60, rel_tol=0, abs_tol=0.001):
            continue
        roles = {"bore": parent["faceRoles"]["bore"], "seat": parent["faceRoles"]["entry"]}
        output = {"diametersMm": [params["entryDiameterMm"], params["diameterMm"]], "angleDeg": params["entryAngleDeg"],
                  "depthMm": params["depthMm"], "candidateType": "unverified", "parentFeatureId": parent["id"]}
        row = manufacture("center_hole_candidate", definition, roles, output,
                          "同轴端部盲孔带 60° 锥形孔口，顶尖定位用途待图纸核对。", skipped)
        rows.append({**row, "scope": "derived"})
    return rows


def conical_entry(g, wall, neighbors, station, inward, radius, ends, axis_origin=None):
    profiles = {}
    for face_id in neighbors:
        geometry = internal_cone(g, face_id, axis_origin)
        if geometry is None:
            continue
        apex, half_angle = geometry
        low, high = g.station_range(face_id)
        mouth, throat = (low, high) if inward > 0 else (high, low)
        depth = (station - mouth) * inward
        if (depth > TOLERANCE and abs(throat - station) <= TOLERANCE
                and (g.station(apex) - station) * inward > TOLERANCE):
            profiles[face_id] = (mouth, depth, half_angle)
    faces = set(profiles)
    if not faces or set(complete_ring_contacts(g, wall, station, radius, faces, axis_origin)) != faces:
        return None
    mouth, depth, half_angle = profiles[min(faces)]
    if any(abs(other_mouth - mouth) > TOLERANCE or abs(other_angle - half_angle) > TOLERANCE
           for other_mouth, _, other_angle in profiles.values()):
        return None
    mouth_radius = radius + depth * math.tan(half_angle)
    rim = set(complete_ring_contacts(g, faces, mouth, mouth_radius, ends, axis_origin))
    if not rim or not closed_contacts(g, faces, wall | rim):
        return None
    return faces, {"entryStationMm": mouth, "entryDepthMm": depth,
                   "entryDiameterMm": mouth_radius * 2, "entryAngleDeg": math.degrees(2 * half_angle)}


def axial_conical_blind_holes(g, definition, *, skipped):
    ends = terminal_planes(g)
    rows = []
    for bore in internal_bores(g):
        wall = set(bore["faceIds"])
        neighbors = g.adjacent(wall)
        params = bore["parameters"]
        span = stations(g, params)
        diameter = params["diameterMm"]
        radius = diameter / 2
        for entry_index, inward in ((0, 1), (1, -1)):
            entry, base = span[entry_index], span[1 - entry_index]
            rim = set(complete_ring_contacts(g, wall, entry, radius, ends))
            entrance = {}
            entry_faces = set()
            if not rim:
                opened = conical_entry(g, wall, neighbors, entry, inward, radius, ends)
                if opened is None:
                    continue
                entry_faces, entrance = opened
                rim = entry_faces
            tips = neighbors - rim
            if not tips:
                continue
            dimensions = [conical_tip(g, face_id, base, inward) for face_id in sorted(tips)]
            if any(item is None for item in dimensions):
                continue
            tip_depth, half_angle = dimensions[0]
            if any(abs(depth - tip_depth) > TOLERANCE or abs(angle - half_angle) > TOLERANCE
                   for depth, angle in dimensions):
                continue
            # All open edges of the grouped cone patches must lead back to the bore.
            if not closed_contacts(g, tips, wall):
                continue
            if set(complete_ring_contacts(g, wall, base, radius, tips)) != tips:
                continue
            if not closed_contacts(g, wall, rim | tips):
                continue
            depth = params["axialSpanMm"] + tip_depth + entrance.get("entryDepthMm", 0)
            output = {"diameterMm": diameter, "cylinderDepthMm": params["axialSpanMm"], "depthMm": depth,
                      "tipDepthMm": tip_depth, "tipAngleDeg": math.degrees(2 * half_angle),
                      "entryStationMm": entry, "tipStationMm": base + inward * tip_depth, "axis": params["axis"],
                      **entrance}
            roles = {"bore": sorted(wall), "tip": sorted(tips)}
            if entry_faces:
                roles["entry"] = sorted(entry_faces)
            failures = hole_diameter_failures(definition, diameter) + hole_depth_failures(definition, depth)
            feature = manufacture("axial_conical_blind_hole", definition, roles, output,
                                  "端面开口沿同轴孔壁连到闭合锥底，接合处具有完整圆边。", skipped, failures)
            if feature:
                rows.append(feature)
    return rows


def smaller_bores_at_shoulder(g, bores, radius, station, end_index, shoulders):
    return [row for row in bores if row["parameters"]["diameterMm"] < 2 * radius - TOLERANCE
            and abs(stations(g, row["parameters"])[end_index] - station) <= TOLERANCE
            and complete_ring_contacts(g, row["faceIds"], station, row["parameters"]["diameterMm"] / 2, set(shoulders))]


def internal_annular_grooves(g, definition, *, skipped):
    bores = internal_bores(g)
    walls = {face for face in g.planes if g.parallel(g.normal(face), g.axis)}
    rows = []
    for bottom in bores:
        params = bottom["parameters"]
        start, end = stations(g, params)
        radius = params["diameterMm"] / 2
        contacts = []
        for station, end_index in ((start, 1), (end, 0)):
            shoulders = complete_ring_contacts(g, bottom["faceIds"], station, radius, walls)
            if not shoulders:
                break
            adjoining = smaller_bores_at_shoulder(g, bores, radius, station, end_index, shoulders)
            if len(adjoining) != 1:
                break
            contacts.append((shoulders, adjoining[0]["parameters"]["diameterMm"] / 2))
        if len(contacts) != 2:
            continue
        (left, left_radius), (right, right_radius) = contacts
        if abs(left_radius - right_radius) > TOLERANCE:
            continue
        parameters = {"bottomDiameterMm": 2 * radius, "widthMm": end - start,
                      "depthMm": radius - left_radius, "stationMm": (start + end) / 2}
        rows.append(manufacture("internal_annular_groove", definition,
                                {"bottom": bottom["faceIds"], "walls": sorted(set(left + right))}, parameters,
                                "局部增径内圆两端各有完整台肩，并连接等径的较小内孔。", skipped))
    return rows


def counterbored_holes(g, definition, *, skipped):
    bores = internal_bores(g)
    exterior = terminal_planes(g)
    walls = {face for face in g.planes if g.parallel(g.normal(face), g.axis)} - exterior
    rows = []
    for counterbore in bores:
        params = counterbore["parameters"]
        span = stations(g, params)
        depth, diameter = params["axialSpanMm"], params["diameterMm"]
        if depth > diameter + TOLERANCE:
            continue
        for entry_index in (0, 1):
            if not complete_ring_contacts(g, counterbore["faceIds"], span[entry_index], diameter / 2, exterior):
                continue
            shoulder_station = span[1 - entry_index]
            shoulders = complete_ring_contacts(g, counterbore["faceIds"], shoulder_station, diameter / 2, walls)
            if not shoulders:
                continue
            inner = smaller_bores_at_shoulder(g, bores, diameter / 2, shoulder_station, entry_index, shoulders)
            if len(inner) != 1 or inner[0]["parameters"]["axialSpanMm"] <= depth + TOLERANCE:
                continue
            bore = inner[0]
            roles = {"bore": bore["faceIds"], "counterbore": counterbore["faceIds"], "shoulder": shoulders}
            output = {"diameterMm": bore["parameters"]["diameterMm"], "counterboreDiameterMm": diameter,
                      "counterboreDepthMm": depth, "shoulderStationMm": shoulder_station}
            rows.append(manufacture("counterbored_hole", definition, roles, output,
                                    "端面开口的短扩径内圆，经完整环形底肩连接较长的小径内孔。", skipped))
    return rows


def eccentric_journals(g, definition, *, skipped):
    supports = {face for face in g.planes if g.parallel(g.normal(face), g.axis)}
    rows = []
    for cylinder in g.features:
        params = cylinder["parameters"]
        if cylinder["type"] != "external_cylinder" or "axis" not in params or not g.parallel(g.Vector(*params["axis"]), g.axis):
            continue
        center = g.Vector(*params["centerMm"])
        offset = center - g.origin - g.axis * g.station(center)
        if offset.Length <= 0.01:
            continue
        start, end = stations(g, params)
        if any(min(end, row["to_mm"]) - max(start, row["from_mm"]) > TOLERANCE for row in g.cylinders):
            continue
        radius = params["diameterMm"] / 2
        sides = [complete_ring_contacts(g, cylinder["faceIds"], station, radius, supports, g.origin + offset)
                 for station in (start, end)]
        if not all(sides) or not any(g.adjacent(side, "CIRCLE") & g.outer_faces for side in sides):
            continue
        output = {"diameterMm": 2 * radius, "lengthMm": end - start, "axis": params["axis"],
                  "offsetMm": offset.Length, "offsetDirection": offset.normalized().toTuple()}
        rows.append(manufacture("eccentric_journal", definition, {"surface": cylinder["faceIds"]}, output,
                                "平行偏心外圆以完整圆边连接轴向肩面，位于独立轴向区间。", skipped))
    return rows


def ball_ends(g, solid, definition, *, skipped):
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    groups = []
    for face_id, face in g.faces.items():
        if face.geomType() != "SPHERE":
            continue
        sphere = BRepAdaptor_Surface(face.wrapped).Sphere()
        center = g.Vector(*sphere.Location().Coord())
        radius = sphere.Radius()
        if (center - g.origin).cross(g.axis).Length > TOLERANCE:
            continue
        group = next((ids for point, r, ids in groups
                      if (point - center).Length <= TOLERANCE and abs(r - radius) <= TOLERANCE), None)
        if group is None:
            groups.append((center, radius, [face_id]))
        else:
            group.append(face_id)
    rows = []
    for center, radius, faces in groups:
        adjacent = g.adjacent(faces)
        if not adjacent or adjacent - g.outer_faces:
            continue
        for neck in g.cylinders:
            if adjacent - set(neck["faceIds"]) or neck["radius_mm"] >= radius - TOLERANCE:
                continue
            neck_radius = neck["radius_mm"]
            for station, sign, terminal in ((neck["from_mm"], -1, g.first), (neck["to_mm"], 1, g.last)):
                if abs(station - terminal) > TOLERANCE:
                    continue
                contacts = complete_ring_contacts(g, faces, station, neck_radius, set(neck["faceIds"]))
                cut = (station - g.station(center)) * sign
                if not contacts or abs(cut) >= radius:
                    continue
                # Full spherical-cap area rejects incomplete bands and other trimmed spherical regions.
                expected_area = 2 * math.pi * radius * (radius - cut)
                if not math.isclose(sum(g.faces[face].Area() for face in faces), expected_area, rel_tol=1e-5):
                    continue
                angle = math.acos(cut / radius)
                outward_axis = g.axis * sign
                across = outward_axis.cross(g.Vector(1, 0, 0))
                if across.Length < 0.1:
                    across = outward_axis.cross(g.Vector(0, 1, 0))
                normal = outward_axis * math.cos(angle / 2) + across.normalized() * math.sin(angle / 2)
                probe = min(0.005, radius / 100)
                if not solid.isInside(center + normal * (radius - probe), probe / 20) or solid.isInside(
                        center + normal * (radius + probe), probe / 20):
                    continue
                cap_angle = math.degrees(angle)
                output = {"radiusMm": radius, "centerMm": center.toTuple(), "neckDiameterMm": 2 * neck_radius,
                          "angularRangeDeg": [0, cap_angle] if sign > 0 else [180 - cap_angle, 180]}
                rows.append(manufacture("ball_end", definition, {"surface": faces, "neck": contacts}, output,
                                        "轴端外球冠以完整圆边连接颈部，球冠面积与实体侧验证一致。", skipped))
    return rows


def round_bottom_annular_grooves(g, solid, definition, *, skipped):
    from cadquery import Vertex
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    groups = []
    for face_id, face in g.faces.items():
        if face.geomType() != "TORUS":
            continue
        torus = BRepAdaptor_Surface(face.wrapped).Torus()
        center = g.Vector(*torus.Location().Coord())
        if ((center - g.origin).cross(g.axis).Length > TOLERANCE
                or not g.parallel(g.Vector(*torus.Axis().Direction().Coord()), g.axis)):
            continue
        dimensions = (g.station(center), torus.MajorRadius(), torus.MinorRadius())
        group = next((ids for values, ids in groups
                      if all(abs(a - b) <= TOLERANCE for a, b in zip(values, dimensions))), None)
        if group is None:
            groups.append((dimensions, [face_id]))
        else:
            group.append(face_id)

    rows = []
    for (middle, major, minor), faces in groups:
        bottom = major - minor
        if bottom <= TOLERANCE:
            continue
        contacts = [
            (station, cylinder["radius_mm"], support)
            for cylinder in g.cylinders for station in (cylinder["from_mm"], cylinder["to_mm"])
            if abs(station - middle) <= minor + TOLERANCE
            and (support := complete_ring_contacts(g, faces, station, cylinder["radius_mm"], set(cylinder["faceIds"])))
        ]
        if len(contacts) != 2:
            continue
        (start, left_radius, left), (end, right_radius, right) = sorted(contacts)
        if (not start + TOLERANCE < middle < end - TOLERANCE
                or min(left_radius, right_radius) <= bottom + TOLERANCE
                or g.adjacent(faces) != set(left + right)):
            continue
        radial = g.axis.cross(g.Vector(1, 0, 0))
        if radial.Length < 0.1:
            radial = g.axis.cross(g.Vector(0, 1, 0))
        radial = radial.normalized()
        point = g.origin + g.axis * middle + radial * bottom
        vertex = Vertex.makeVertex(*point.toTuple())
        probe = min(0.005, minor / 25, bottom / 25)
        if (min(g.faces[face].distance(vertex) for face in faces) > TOLERANCE
                or not solid.isInside(point - radial * probe, probe / 20)
                or solid.isInside(point + radial * probe, probe / 20)):
            continue
        output = {"widthMm": end - start, "maximumDepthMm": max(left_radius, right_radius) - bottom,
                  "radiusMm": minor, "stationMm": middle}
        rows.append(manufacture("round_bottom_annular_groove", definition, {"bottom": faces}, output,
                                "同轴圆环槽底连接两侧外圆，径向探针证实在中部向内凹陷。", skipped))
    return rows


def hollow_shaft(g, features, definition, *, skipped):
    through = [row for row in features if row["type"] == "axial_through_hole"]
    if len(through) != 1 or len(g.cylinders) != 1:
        return []
    bore = through[0]
    if bore["faceRoles"].get("cones"):
        return []
    cylinder = g.cylinders[0]
    side_faces = set(bore["faceIds"]) | set(cylinder["faceIds"])
    # The closed-form wall calculation is valid for a straight shell with flat ends.
    if any(face not in side_faces and (shape.geomType() != "PLANE" or not g.parallel(g.normal(face), g.axis)
           or min(abs(g.station(shape.Center()) - end) for end in (g.first, g.last)) > TOLERANCE)
           for face, shape in g.faces.items()):
        return []
    clearance = cylinder["radius_mm"] - bore["parameters"]["diameterMm"] / 2
    offset = bore["parameters"]["offsetMm"]
    if clearance - offset <= TOLERANCE:
        return []
    outer = [row["id"] for row in features if row["type"] == "shaft_external_surface"
             and set(row["faceIds"]) == set(cylinder["faceIds"])]
    output = {"childFeatureIds": [*outer, bore["id"]], "wallThicknessRangeMm": [clearance - offset, clearance + offset]}
    return [manufacture("hollow_shaft", definition, {"body": cylinder["faceIds"], "bore": bore["faceIds"]}, output,
                        "直筒外圆与贯通内孔构成闭合壁厚，可由半径差和偏心量求上下限。", skipped)]


def stepped_shaft(g, features, definition, *, skipped):
    journals = sorted((row for row in features if row["type"] in ("shaft_external_surface", "boss_interrupted_cylinder")),
                      key=lambda row: row["parameters"]["startMm"])
    shoulders = [row for row in features if row["type"] == "shaft_shoulder_face"]
    terminal = terminal_planes(g)
    ends = [row for row in features if row["type"] == "shaft_end_face"
            and set(row["faceRoles"]["surface"]) <= terminal]
    if len(journals) < 2 or len(ends) != 2:
        return []
    links = []
    for left, right in zip(journals, journals[1:]):
        a, b = left["parameters"], right["parameters"]
        if (abs(a["endMm"] - b["startMm"]) > TOLERANCE
                or abs(a["diameterMm"] - b["diameterMm"]) <= TOLERANCE):
            return []
        adjacent = [row for row in shoulders if all(
            set(journal["faceRoles"]["surface"]) & g.adjacent(row["faceRoles"]["surface"], "CIRCLE")
            for journal in (left, right))]
        if len(adjacent) != 1:
            return []
        links.append(adjacent[0])
    roles = {key: sorted({face for row in rows for face in row["faceRoles"]["surface"]})
             for key, rows in (("journals", journals), ("shoulders", links), ("ends", ends))}
    output = {"childFeatureIds": [row["id"] for row in journals + links + ends],
              "axialProfile": [{key: row["parameters"][key] for key in ("startMm", "endMm", "diameterMm")}
                               for row in journals]}
    return [manufacture("stepped_shaft", definition, roles, output,
                        "异径同轴外圆由已识别的径向肩面直接连接，并保留两个端面及所有子特征引用。", skipped)]


def shaft_with_flats(g, matches, definition, *, skipped):
    journals = [row for row in matches if row["type"] == "shaft_external_surface"]
    flats = [row for row in matches if row["type"] in ("shaft_milled_flat", "opposed_wrench_flats")]
    bindings = []
    paired_faces = set()
    for row in sorted(flats, key=lambda item: item["type"] != "opposed_wrench_flats"):
        surface = set(row["faceRoles"].get("flats", row["faceRoles"].get("flat", ())))
        if surface & paired_faces:
            continue
        contacts = [g.adjacent([face], "LINE") for face in surface]
        candidates = [journal for journal in journals if all(
            set(journal["faceRoles"]["surface"]) & neighbors for neighbors in contacts)]
        if len(candidates) == 1:
            bindings.append((row, candidates[0], surface))
            if row["type"] == "opposed_wrench_flats":
                paired_faces.update(surface)
    if not bindings:
        return []
    roles = {"body": sorted({face for _, journal, _ in bindings for face in journal["faceRoles"]["surface"]}),
             "flats": sorted({face for _, _, surfaces in bindings for face in surfaces})}
    output = {"childFeatureIds": sorted({item["id"] for row, journal, _ in bindings for item in (row, journal)}),
              "flatCount": len(roles["flats"])}
    if len(bindings) == 1 and bindings[0][0]["type"] == "opposed_wrench_flats":
        output["acrossFlatsMm"] = bindings[0][0]["parameters"]["acrossFlatsMm"]
    row = manufacture("shaft_with_flats", definition, roles, output,
                      "沿共享直边绑定扁位与轴身外圆，双扁位组合优先引用成对结果。", skipped)
    return [{**row, "scope": "derived"}]
