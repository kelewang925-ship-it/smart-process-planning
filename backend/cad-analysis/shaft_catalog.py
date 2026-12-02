import math

from shaft_bore import coaxial, stations
from shaft_edges import coaxial_arc
from shaft_turning import TOLERANCE, manufacture


def complete_ring_contacts(g, faces, station, radius, supports, axis_origin=None):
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
            if not attached:
                continue
            neighbors.update(attached)
            if not any(edge.isSame(previous) for previous, _ in edges):
                edges.append((edge, arc[2]))
    return sorted(neighbors) if math.isclose(sum(sweep for _, sweep in edges), math.tau,
                                             rel_tol=0, abs_tol=TOLERANCE) else []


def external_cones(g, definition, *, skipped):
    chamfers = {face for row in g.features if row["type"] == "chamfer" for face in row["faceIds"]}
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
        if not all(complete_ring_contacts(g, segment["faceIds"], station, radius, g.outer_faces)
                   for station, radius in ((start, first), (end, last))):
            continue
        parameters = {"diametersMm": sorted((2 * first, 2 * last), reverse=True),
                      "lengthMm": length, "halfAngleDeg": math.degrees(math.atan2(radial_change, length)),
                      "taper": 2 * radial_change / length}
        rows.append(manufacture("external_cone", definition, {"surface": segment["faceIds"]}, parameters,
                                "完整同轴锥面分别与两段外圆共享圆边。", skipped))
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
        if candidate["type"] not in ("through_hole", "blind_hole") or assigned.intersection(candidate["faceIds"]):
            continue
        params = candidate["parameters"]
        hole_axis = g.Vector(*params["axis"])
        delta = g.Vector(*params["centerMm"]) - g.origin
        cross = g.axis.cross(hole_axis)
        angle = math.degrees(math.atan2(cross.Length, abs(g.axis.dot(hole_axis))))
        through = candidate["type"] == "through_hole"
        floor = None if through else g.floor(candidate)
        if not through and not floor:
            continue
        neighbors = g.adjacent(candidate["faceIds"])
        if not neighbors or neighbors - exterior - set(floor[0] if floor else ()):
            continue
        output = {"diameterMm": params["diameterMm"], "axis": params["axis"],
                  "openings": 2 if through else 1}
        if kind == "axial_through_hole":
            if not through or angle > axial_angle or len(neighbors & axial_planes) < 2:
                continue
            span_along_shaft = params["axialSpanMm"] * abs(g.axis.dot(hole_axis))
            if abs(span_along_shaft - (g.last - g.first)) > TOLERANCE:
                continue
            output.update(lengthMm=params["axialSpanMm"], offsetMm=delta.cross(g.axis).Length)
        elif kind == "offset_transverse_hole":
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


def terminal_planes(g):
    return {face for face in g.planes if g.parallel(g.normal(face), g.axis)
            and min(abs(g.station(g.faces[face].Center()) - end) for end in (g.first, g.last)) <= TOLERANCE}


def internal_bores(g):
    return [row for row in g.features if row["type"] in ("through_hole", "hole_candidate", "blind_hole")
            and coaxial(g, row["parameters"])]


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
    journals = sorted((row for row in features if row["type"] == "shaft_external_surface"),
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
