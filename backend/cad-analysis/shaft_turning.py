import math

from radial_hole import flat_floor, hole_depth_failures, hole_diameter_failures


TOLERANCE = 1e-5

# 端面与肩面允许被键槽、油孔、开口槽等局部缺口打断。
# 圆弧覆盖率达到这个比例即视为"沿同一边界相接"，不再要求严丝合缝的整圆。
ARC_COVERAGE = 0.8


def cylinder_segments(profile):
    return [row for row in profile["segments"] if row["type"] == "外圆段"]


def face_index(faces):
    ids = {id(face): f"S001-F{index:06}" for index, face in enumerate(faces, 1)}
    return ids, {ids[id(face)]: face for face in faces}


def manufacture(kind, definition, roles, parameters, note, skipped, failed=()):
    feature = {"definition": {key: definition[key] for key in ("code", "name")},
               "faceRoles": roles, "parameters": parameters}
    if failed:
        skipped.append({**feature, "decision": "threshold", "failed": failed})
        return None
    return {**feature, "type": kind, "faceIds": sorted({face for ids in roles.values() for face in ids}),
            "source": "geometry", "status": "pending", "requirements": {"tolerance": None, "roughness": None},
            "note": note}


def groove_faces(matches, *roles):
    return {face for item in matches if item["type"] == "ring_groove"
            for role in roles for face in item["faceRoles"].get(role, ())}


def shaft_external_surfaces(matches, profile, definition, *, skipped, boss_supports=(), interrupted=False,
                            groove_floors=()):
    if not profile:
        return []
    # ``groove_floors`` carries the faces owned by closed grooves even when the groove
    # recognizer has been retired, so this recognizer no longer depends on its result row.
    assigned_cylinders = groove_faces(matches, "bottom") | set(groove_floors) | {
        face for row in matches if row["type"] == "rounded_opposed_flats_band" for face in row["faceRoles"]["arcs"]
    }
    result = []
    for cylinder in cylinder_segments(profile):
        surface = set(cylinder["faceIds"])
        if assigned_cylinders & surface or bool(surface.intersection(boss_supports)) != interrupted:
            continue
        start, end = cylinder["from_mm"], cylinder["to_mm"]
        diameter = 2 * cylinder["radius_mm"]
        length = end - start
        failed = hole_diameter_failures(definition, diameter)
        minimum_length = definition.get("minimumLengthMm")
        if minimum_length is not None and length < minimum_length - TOLERANCE:
            failed.append("minimumLength")
        parameters = {"diameterMm": diameter, "lengthMm": length, "startMm": start, "endMm": end,
                      "axis": profile["axis"]}
        kind = "boss_interrupted_cylinder" if interrupted else "shaft_external_surface"
        note = ("圆柱面在局部凸台根部中断，核对保留凸台的加工路径。"
                if interrupted else "来自轴类主轮廓中的同轴外圆段。")
        feature = manufacture(kind, definition, {"surface": cylinder["faceIds"]}, parameters, note, skipped, failed)
        if feature:
            result.append(feature)
    return result


def shaft_planar_faces(faces, owners, matches, kind, profile, definition, *, skipped, groove_walls=()):
    if not profile:
        return []
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    cylinders = cylinder_segments(profile)
    if not cylinders:
        return []
    ids, faces_by_id = face_index(faces)
    axis = Vector(*profile["axis"])
    cones = [item for item in profile["segments"] if item["type"] == "锥面"]
    profile_runs = cylinders + cones
    first = min(row["from_mm"] for row in profile_runs)
    last = max(row["to_mm"] for row in profile_runs)
    groove_walls = groove_faces(matches, "leftWall", "rightWall") | set(groove_walls)
    results = []
    for row in profile["segments"]:
        if row["type"] != "端面" or groove_walls.intersection(row["faceIds"]):
            continue
        station = row["from_mm"]
        at_end = abs(station - first) <= TOLERANCE or abs(station - last) <= TOLERANCE
        if at_end != (kind == "shaft_end_face"):
            continue
        planes = [faces_by_id[face_id] for face_id in row["faceIds"]]
        adjacent = {ids[id(other)] for face in planes for edge in face.Edges() if edge.geomType() == "CIRCLE"
                    for shared, other in owners[edge.hashCode()] if edge.isSame(shared) and other.geomType() == "CYLINDER"}
        left = [cylinder for cylinder in cylinders if abs(cylinder["to_mm"] - station) <= TOLERANCE
                and adjacent.intersection(cylinder["faceIds"])]
        right = [cylinder for cylinder in cylinders if abs(cylinder["from_mm"] - station) <= TOLERANCE
                 and adjacent.intersection(cylinder["faceIds"])]
        if at_end:
            direction = -axis if abs(station - first) <= TOLERANCE else axis
            if any(plane.normalAt().dot(direction) < 1 - 1e-8 for plane in planes):
                continue
            cone_neighbors = [item for item in cones if (abs(item["from_mm"] - station) <= TOLERANCE
                              or abs(item["to_mm"] - station) <= TOLERANCE)]
            terminal = left + right + cone_neighbors
            complete = []
            for segment in terminal:
                connected = set(segment["faceIds"])
                edges = []
                for plane in planes:
                    for edge in plane.Edges():
                        if (edge.geomType() == "CIRCLE" and not any(edge.isSame(other) for other in edges)
                                and any(ids[id(neighbor)] in connected and edge.isSame(shared)
                                        for shared, neighbor in owners[edge.hashCode()])):
                            edges.append(edge)
                arcs = [BRepAdaptor_Curve(edge.wrapped) for edge in edges]
                if sum(abs(arc.LastParameter() - arc.FirstParameter()) for arc in arcs) >= math.tau * ARC_COVERAGE - TOLERANCE:
                    complete.append(segment)
            if len(complete) != 1:
                continue
            segment = complete[0]
            end_radius = "start_radius_mm" if abs(segment["from_mm"] - station) <= TOLERANCE else "end_radius_mm"
            diameter = 2 * (segment["radius_mm"] if "radius_mm" in segment else segment[end_radius])
            parameters = {"diameterMm": diameter}
            note = "与外圆或端部倒角共享完整圆边，位于轴类主轮廓端部。"
        else:
            if len(left) != 1 or len(right) != 1:
                continue
            first_radius, second_radius = left[0]["radius_mm"], right[0]["radius_mm"]
            width = abs(first_radius - second_radius)
            if width <= TOLERANCE:
                continue
            parameters = {"outerDiameterMm": 2 * max(first_radius, second_radius),
                          "innerDiameterMm": 2 * min(first_radius, second_radius), "radialWidthMm": width}
            note = "与两段不同直径的同轴外圆共享边界。"
        parameters.update(stationMm=station, areaMm2=sum(plane.Area() for plane in planes),
                          normal=(axis if planes[0].normalAt().dot(axis) > 0 else -axis).toTuple())
        minimum_width = definition.get("minimumRadialWidthMm")
        failed = ["minimumRadialWidth"] if minimum_width is not None and parameters.get(
            "radialWidthMm", math.inf) < minimum_width - TOLERANCE else []
        if at_end:
            failed = hole_diameter_failures(definition, parameters["diameterMm"])
        feature = manufacture(kind, definition, {"surface": row["faceIds"]}, parameters, note, skipped, failed)
        if feature:
            results.append(feature)
    return results


def axial_blind_holes(features, faces, owners, profile, definition, *, skipped):
    if not profile:
        return []
    from cadquery import Vector

    ids, faces_by_id = face_index(faces)
    cylinders = cylinder_segments(profile)
    if not cylinders:
        return []
    axis = Vector(*profile["axis"])
    origin = Vector(*profile["originMm"])
    ends = (min(row["from_mm"] for row in cylinders), max(row["to_mm"] for row in cylinders))
    result = []
    for candidate in features:
        if candidate["type"] != "blind_hole":
            continue
        parameters = candidate["parameters"]
        hole_axis = Vector(*parameters["axis"])
        offset = Vector(*parameters["centerMm"]) - origin
        station = offset.dot(axis)
        if abs(hole_axis.dot(axis)) < 1 - 1e-8 or (offset - axis * station).Length > TOLERANCE:
            continue
        depth = parameters["axialSpanMm"]
        if not any(abs(station + sign * depth / 2 - end) <= TOLERANCE for sign in (-1, 1) for end in ends):
            continue
        roles = {"bore": candidate["faceIds"]}
        diameter = parameters["diameterMm"]
        output = {"diameterMm": diameter, "depthMm": depth, "centerStationMm": station, "axis": hole_axis.toTuple()}
        floor = flat_floor(candidate, faces_by_id, ids, owners)
        if floor is None:
            skipped.append({"definition": {key: definition[key] for key in ("code", "name")},
                            "parameters": output, "faceRoles": roles, "decision": "missing_roles"})
            continue
        floor_ids, floor_point = floor
        floor_station = (floor_point - origin).dot(axis)
        entry_station = 2 * station - floor_station
        if not any(abs(entry_station - end) <= TOLERANCE for end in ends):
            continue
        roles["floor"] = floor_ids
        output.update(entryStationMm=entry_station, floorStationMm=floor_station)
        failed = hole_diameter_failures(definition, diameter) + hole_depth_failures(definition, depth)
        feature = manufacture("axial_blind_hole", definition, roles, output,
                              "孔轴与主轴同轴，从零件端面开口，另一端为与孔壁相接的封闭平底。", skipped, failed)
        if feature:
            result.append(feature)
    return result
