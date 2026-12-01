import math


def radial_holes(features, profile, definition, *, skipped):
    return recognize_radial_holes(features, profile, definition, skipped=skipped)


def radial_blind_holes(features, faces, owners, profile, definition, *, skipped, excluded_faces=()):
    face_ids = {id(face): f"S001-F{index:06}" for index, face in enumerate(faces, 1)}
    faces_by_id = {face_ids[id(face)]: face for face in faces}

    def find_floor(candidate):
        return flat_floor(candidate, faces_by_id, face_ids, owners)

    candidates = [item for item in features if not any(face in excluded_faces for face in item["faceIds"])]
    return recognize_radial_holes(candidates, profile, definition, skipped=skipped, find_floor=find_floor)


def flat_floor(candidate, faces_by_id, face_ids, owners):
    from cadquery import Vector, Vertex
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    params = candidate["parameters"]
    center = Vector(*params["centerMm"])
    axis = Vector(*params["axis"])
    radius = params["diameterMm"] / 2
    half_span = params["axialSpanMm"] / 2
    tolerance = 1e-5
    would_close = {-1: [], 1: []}
    for face_id in candidate["faceIds"]:
        face = faces_by_id[face_id]
        for edge in face.Edges():
            if edge.geomType() != "CIRCLE":
                continue
            curve = BRepAdaptor_Curve(edge.wrapped)
            circle = curve.Circle()
            position = Vector(*circle.Location().Coord())
            offset = position - center
            station = offset.dot(axis)
            if (abs(abs(station) - half_span) > tolerance or abs(circle.Radius() - radius) > tolerance
                    or (offset - axis * station).Length > tolerance
                    or abs(Vector(*circle.Axis().Direction().Coord()).dot(axis)) < 1 - 1e-8):
                continue
            neighbors = [other for shared, other in owners[edge.hashCode()]
                         if other is not face and edge.isSame(shared) and other.geomType() == "PLANE"
                         and abs(other.normalAt().dot(axis)) >= 1 - 1e-8]
            if not neighbors:
                continue
            end = would_close[1 if station > 0 else -1]
            if any(edge.isSame(previous) for previous, _, _, _ in end):
                continue
            span = abs(curve.LastParameter() - curve.FirstParameter())
            end.append((edge, span, neighbors, position))

    floors = []
    for arcs in would_close.values():
        if not math.isclose(sum(arc[1] for arc in arcs), math.tau, abs_tol=tolerance):
            continue
        center_vertex = Vertex.makeVertex(*arcs[0][3].toTuple())
        bottom_faces = {face_ids[id(face)]: face for _, _, neighbors, _ in arcs for face in neighbors}
        if any(face.distance(center_vertex) <= tolerance for face in bottom_faces.values()):
            floors.append((sorted(bottom_faces), arcs[0][3]))
    return floors[0] if len(floors) == 1 else None


def hole_depth_failures(definition, depth):
    failed = []
    minimum = definition.get("minimumDepthMm")
    maximum = definition.get("maximumDepthMm")
    if minimum is not None and depth < minimum - 1e-5:
        failed.append("minimumHoleDepth")
    if maximum is not None and depth > maximum + 1e-5:
        failed.append("maximumHoleDepth")
    return failed


def hole_diameter_failures(definition, diameter):
    failed = []
    minimum = definition.get("minimumDiameterMm")
    maximum = definition.get("maximumDiameterMm")
    if minimum is not None and diameter < minimum - 1e-5:
        failed.append("minimumDiameter")
    if maximum is not None and diameter > maximum + 1e-5:
        failed.append("maximumDiameter")
    return failed


def recognize_radial_holes(features, profile, definition, *, skipped, find_floor=None):
    from cadquery import Vector

    if not profile:
        return []
    origin = Vector(*profile["originMm"])
    shaft_axis = Vector(*profile["axis"])
    rule = {key: definition[key] for key in ("code", "name")}
    geometry_type = "blind_hole" if find_floor else "through_hole"
    manufacturing_type = "radial_blind_hole" if find_floor else "radial_through_hole"
    cylinders = [row for row in profile["segments"] if row["type"] == "外圆段"]
    first = min(row["from_mm"] for row in cylinders)
    last = max(row["to_mm"] for row in cylinders)
    results = []
    for candidate in features:
        if candidate["type"] != geometry_type:
            continue
        params = candidate["parameters"]
        hole_axis = Vector(*params["axis"])
        offset = Vector(*params["centerMm"]) - origin
        cross = shaft_axis.cross(hole_axis)
        if cross.Length < 1e-8 or abs(offset.dot(cross.normalized())) > 0.01:
            continue
        station = offset.dot(shaft_axis)
        if not first - 1e-5 <= station <= last + 1e-5:
            continue
        angle = math.degrees(math.acos(min(1, abs(shaft_axis.dot(hole_axis)))))
        diameter = params["diameterMm"]
        parameters = {"diameterMm": diameter, "axisAngleDeg": angle, "stationMm": station,
                      "axis": params["axis"]}
        roles = {"bore": candidate["faceIds"]}
        info = {"definition": rule, "parameters": parameters, "faceRoles": roles}
        if find_floor:
            floor = find_floor(candidate)
            if not floor:
                skipped.append({**info, "decision": "missing_roles"})
                continue
            roles["floor"] = floor[0]
            parameters["depthMm"] = params["axialSpanMm"]
        failed = hole_diameter_failures(definition, diameter)
        if 90 - angle > definition["maximumAngleDeviationDeg"] + 1e-5:
            failed.append("axisAngle")
        if find_floor:
            failed.extend(hole_depth_failures(definition, parameters["depthMm"]))
        if failed:
            skipped.append({**info, "decision": "threshold", "failed": failed})
            continue
        results.append({**info, "type": manufacturing_type, "faceIds": sorted({face for group in roles.values() for face in group}),
                        "source": "geometry", "status": "pending", "requirements": candidate["requirements"],
                        "note": ("孔壁与封闭平底沿完整圆边相接，孔轴通过零件主轴。" if find_floor
                                 else "孔壁来自已判定贯通的内圆柱面，孔轴通过零件主轴。")})
    return results
