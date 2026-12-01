import math


def ring_grooves(faces, profile, definition, *, skipped=None):
    """Recognize closed external grooves with two radial walls."""
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    if not profile or not definition:
        return []

    tolerance = 1e-5
    origin = Vector(*profile["originMm"])
    axis = Vector(*profile["axis"])
    face_ids = {id(face): f"S001-F{index:06}" for index, face in enumerate(faces, 1)}
    faces_by_id = {face_ids[id(face)]: face for face in faces}
    cylinders = [row for row in profile["segments"] if row["type"] == "外圆段"]
    walls = {}
    for face in faces:
        if face.geomType() == "PLANE" and abs(face.normalAt().dot(axis)) >= 1 - 1e-8:
            for edge in face.Edges():
                if edge.geomType() == "CIRCLE":
                    walls.setdefault(edge.hashCode(), []).append((edge, face))

    def shared_rim(segment, station):
        wall_ids = set()
        rim_edges = {}
        for face_id in segment["faceIds"]:
            for edge in faces_by_id[face_id].Edges():
                neighbors = walls.get(edge.hashCode(), [])
                if not neighbors or edge.geomType() != "CIRCLE":
                    continue
                curve = BRepAdaptor_Curve(edge.wrapped)
                circle = curve.Circle()
                offset = Vector(*circle.Location().Coord()) - origin
                projected = offset.dot(axis)
                if (abs(projected - station) > tolerance or (offset - axis * projected).Length > tolerance
                        or abs(circle.Radius() - segment["radius_mm"]) > tolerance):
                    continue
                linked = [face_ids[id(wall)] for other, wall in neighbors if edge.isSame(other)]
                if not linked:
                    continue
                wall_ids.update(linked)
                edges = rim_edges.setdefault(edge.hashCode(), [])
                if not any(edge.isSame(other) for other, _ in edges):
                    edges.append((edge, abs(curve.LastParameter() - curve.FirstParameter())))
        span = sum(angle for edges in rim_edges.values() for _, angle in edges)
        return wall_ids if math.isclose(span, math.tau, abs_tol=1e-5) else set()

    rims = [(shared_rim(segment, segment["from_mm"]), shared_rim(segment, segment["to_mm"]))
            for segment in cylinders]
    grooves = []
    rule = {key: definition[key] for key in ("code", "name")}
    for bottom, (left, right) in zip(cylinders, rims):
        start, end = bottom["from_mm"], bottom["to_mm"]
        width = end - start
        if (not left and not right) or left & right:
            continue
        radius = bottom["radius_mm"]
        bottom_area = sum(faces_by_id[face_id].Area() for face_id in bottom["faceIds"])
        if not math.isclose(bottom_area, math.tau * radius * width, rel_tol=1e-5, abs_tol=tolerance):
            continue
        shoulders = [(segment, ends) for segment, ends in zip(cylinders, rims)
                     if segment["radius_mm"] > radius + tolerance]
        left_neighbors = [(segment, rim) for segment, (_, rim) in shoulders
                          if abs(segment["to_mm"] - start) <= tolerance]
        right_neighbors = [(segment, rim) for segment, (rim, _) in shoulders
                           if abs(segment["from_mm"] - end) <= tolerance]
        left_matches = [segment for segment, rim in left_neighbors if left and rim == left]
        right_matches = [segment for segment, rim in right_neighbors if right and rim == right]
        roles = {"bottom": bottom["faceIds"]}
        if len(left_matches) == 1:
            roles["leftWall"] = sorted(left)
        if len(right_matches) == 1:
            roles["rightWall"] = sorted(right)
        parameters = {"widthMm": width, "bottomDiameterMm": radius * 2, "startMm": start, "endMm": end}
        if len(left_matches) != 1 or len(right_matches) != 1:
            if skipped is not None and left_neighbors and right_neighbors and len(roles) > 1:
                skipped.append({"decision": "missing_roles", "faceRoles": roles, "definition": rule,
                                "parameters": parameters})
            continue
        left_depth = left_matches[0]["radius_mm"] - radius
        right_depth = right_matches[0]["radius_mm"] - radius
        parameters.update(leftDepthMm=left_depth, rightDepthMm=right_depth)
        failed = []
        if width + tolerance < definition["minimumWidthMm"]:
            failed.append("width")
        if min(left_depth, right_depth) + tolerance < definition["minimumDepthMm"]:
            failed.append("depth")
        if failed:
            if skipped is not None:
                skipped.append({"decision": "threshold", "failed": failed, "faceRoles": roles,
                                "definition": rule, "parameters": parameters})
            continue
        grooves.append({
            "type": "ring_groove", "faceIds": sorted({face_id for group in roles.values() for face_id in group}),
            "faceRoles": roles, "source": "geometry", "status": "pending",
            "definition": rule, "parameters": parameters,
            "requirements": {"tolerance": None, "roughness": None},
            "note": "槽底两端均通过完整同轴圆边连接径向槽壁及更高的外圆。",
        })
    return grooves
