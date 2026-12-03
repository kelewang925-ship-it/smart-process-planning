import math
from itertools import combinations

from radial_hole import flat_floor
from shaft_turning import TOLERANCE, cylinder_segments, face_index, manufacture


class ShaftGeometry:
    def __init__(self, faces, features, owners, profile, *, topology=None, cavity_connectivity=None):
        from cadquery import Vector
        from topology import SharedEdges

        self.Vector = Vector
        self.ids, self.faces = face_index(faces)
        self.features = features
        self.owners = owners
        self.topology = topology if topology is not None else SharedEdges(faces, owners)
        self.cavity_intersections = None if cavity_connectivity is None else {
            frozenset(row["nodeIds"]) for row in cavity_connectivity["connections"] if row["kind"] == "intersection"
        }
        self.profile = profile
        self.axis = Vector(*profile["axis"])
        self.origin = Vector(*profile["originMm"])
        self.cylinders = cylinder_segments(profile)
        self.outer_faces = {face for row in self.cylinders for face in row["faceIds"]}
        self.cavities = [item for item in features if item["type"] in ("blind_hole", "hole_candidate")]
        self.planes = [face for face, shape in self.faces.items() if shape.geomType() == "PLANE"]
        longitudinal = [row for row in profile["segments"] if "to_mm" in row]
        self.first = min(row["from_mm"] for row in longitudinal)
        self.last = max(row["to_mm"] for row in longitudinal)

    def station(self, point):
        return (point - self.origin).dot(self.axis)

    def station_range(self, face):
        stations = [self.station(vertex.Center()) for vertex in self.faces[face].Vertices()]
        return min(stations), max(stations)

    def adjacent(self, face_ids, edge_kind=None):
        return self.topology.adjacent(face_ids, edge_kind)

    def normal(self, face):
        return self.faces[face].normalAt()

    def parallel(self, a, b):
        return abs(a.dot(b)) >= 1 - 1e-8

    def transverse(self, a, b):
        return abs(a.dot(b)) <= TOLERANCE

    def same_axis(self, a, b):
        direction = self.Vector(*a["axis"])
        delta = self.Vector(*a["centerMm"]) - self.Vector(*b["centerMm"])
        return self.parallel(direction, self.Vector(*b["axis"])) and delta.cross(direction).Length <= TOLERANCE

    def floor(self, candidate):
        return flat_floor(candidate, self.faces, self.ids, self.owners)


def shaft_flat_candidates(g, excluded=()):
    flats = []
    for face_id in g.planes:
        if face_id in excluded:
            continue
        normal = g.normal(face_id)
        if not g.transverse(normal, g.axis):
            continue
        adjacent = g.adjacent([face_id], "LINE")
        cylinders = [cylinder for cylinder in g.cylinders if adjacent.intersection(cylinder["faceIds"])]
        if len(cylinders) != 1:
            continue
        radius = cylinders[0]["radius_mm"]
        face = g.faces[face_id]
        if any((vertex.Center() - g.origin).cross(g.axis).Length > radius + TOLERANCE
               for vertex in face.Vertices()):
            continue
        start, end = g.station_range(face_id)
        if end - start <= TOLERANCE:
            continue
        ends = []
        for station in (start, end):
            matches = [face for face in adjacent if face in g.planes and g.parallel(g.normal(face), g.axis)
                       and abs(g.station(g.faces[face].Center()) - station) <= TOLERANCE
                       and g.adjacent([face], "CIRCLE").intersection(cylinders[0]["faceIds"])]
            if len(matches) != 1:
                break
            ends.append(matches[0])
        if len(ends) != 2:
            continue
        offset = abs((face.Center() - g.origin).dot(normal))
        depth = radius - offset
        if depth <= TOLERANCE:
            continue
        roles = {"flat": [face_id], "boundaries": ends}
        parameters = {"lengthMm": end - start, "depthMm": depth, "startMm": start, "endMm": end,
                      "axisOffsetMm": offset, "normal": normal.toTuple()}
        flats.append((roles, parameters, cylinders[0]))
    return flats


def opposed_flats(g, flats):
    for a, b in combinations(flats, 2):
        _, first, first_cylinder = a
        _, second, second_cylinder = b
        if (first_cylinder is second_cylinder
                and g.Vector(*first["normal"]).dot(g.Vector(*second["normal"])) < -1 + 1e-8
                and all(abs(first[key] - second[key]) <= TOLERANCE for key in ("startMm", "endMm"))):
            yield a, b, first["axisOffsetMm"] + second["axisOffsetMm"]


def shaft_flats(g, definition, *, skipped, paired=False, excluded=()):
    flats = shaft_flat_candidates(g, excluded)
    if paired:
        results = []
        for (a, first, _), (b, _, _), width in opposed_flats(g, flats):
            roles = {"flats": a["flat"] + b["flat"], "boundaries": sorted(set(a["boundaries"] + b["boundaries"]))}
            parameters = {key: first[key] for key in ("startMm", "endMm", "lengthMm")}
            results.append(manufacture("opposed_wrench_flats", definition, roles,
                                       {**parameters, "acrossFlatsMm": width}, "同一外圆上的两处相对扁位。", skipped))
        return results
    for (_, first, _), (_, second, _), width in opposed_flats(g, flats):
        first["acrossFlatsMm"] = second["acrossFlatsMm"] = width
    return [manufacture("shaft_milled_flat", definition, roles, parameters,
                        "平行于主轴的切削平面，纵向两端与外圆相接。", skipped) for roles, parameters, _ in flats]


def end_chamfers(g, definition, *, skipped):
    result = []
    for feature in g.features:
        if feature["type"] != "chamfer":
            continue
        segment = next((item for item in g.profile["segments"] if item["type"] == "锥面"
                        and set(item["faceIds"]) == set(feature["faceIds"])), None)
        if segment is None:
            continue
        start, end = segment["from_mm"], segment["to_mm"]
        if min(abs(start - g.first), abs(end - g.last), abs(end - g.first), abs(start - g.last)) > TOLERANCE:
            continue
        result.append(manufacture("shaft_end_chamfer", definition, {"transition": feature["faceIds"]},
                                  {**feature["parameters"], "startMm": start, "endMm": end, "axis": g.axis.toTuple()},
                                  "主轮廓端部的同轴倒角锥面。", skipped))
    return result


def ear_units(g):
    units = []
    for arc in g.features:
        if arc["type"] != "external_cylinder" or g.outer_faces.intersection(arc["faceIds"]):
            continue
        params = arc["parameters"]
        if not g.transverse(g.Vector(*params["axis"]), g.axis):
            continue
        station = g.station(g.Vector(*params["centerMm"]))
        if g.first + TOLERANCE < station < g.last - TOLERANCE:
            continue
        arc_planes = g.adjacent(arc["faceIds"], "CIRCLE").intersection(g.planes)
        for bore in g.features:
            target = bore["parameters"]
            # 耳环孔在几何阶段常被标成 hole_candidate（孔壁与相邻圆柱相交、内外难判）。
            # 耳环的四条约束（同轴、孔更小、轴向长度相同、两端颊面）已经足够严格，
            # 类型只是"通孔还是待定"的差别，不该把整组耳环挡掉。
            if (bore["type"] not in ("through_hole", "hole_candidate")
                    or target["diameterMm"] >= params["diameterMm"] - TOLERANCE
                    or abs(target["axialSpanMm"] - params["axialSpanMm"]) > TOLERANCE
                    or not g.same_axis(params, target)
                    or (g.Vector(*target["centerMm"]) - g.Vector(*params["centerMm"])).Length > TOLERANCE):
                continue
            cheeks = sorted(arc_planes.intersection(g.adjacent(bore["faceIds"], "CIRCLE")))
            if len(cheeks) == 2 and all(g.parallel(g.normal(face), g.Vector(*params["axis"])) for face in cheeks):
                units.append((arc, bore, cheeks))
    return units


def fork_pairs(g, ears):
    pairs = []
    for first, second in combinations(ears, 2):
        a, b = first[0]["parameters"], second[0]["parameters"]
        if not g.same_axis(a, b) or abs(a["diameterMm"] - b["diameterMm"]) > TOLERANCE:
            continue
        da, db = first[1]["parameters"]["diameterMm"], second[1]["parameters"]["diameterMm"]
        if abs(da - db) > TOLERANCE:
            continue
        axis = g.Vector(*a["axis"])
        separation = (g.Vector(*b["centerMm"]) - g.Vector(*a["centerMm"])).dot(axis)
        gap = abs(separation) - (a["axialSpanMm"] + b["axialSpanMm"]) / 2
        if gap <= TOLERANCE:
            continue
        toward = axis if separation > 0 else -axis
        inner_a = max(first[2], key=lambda face: g.faces[face].Center().dot(toward))
        inner_b = min(second[2], key=lambda face: g.faces[face].Center().dot(toward))
        floors = g.adjacent([inner_a], "LINE").intersection(g.adjacent([inner_b], "LINE"), g.planes)
        floors = [face for face in floors if g.parallel(g.normal(face), g.axis)]
        if len(floors) == 1:
            pairs.append((first, second, [inner_a, inner_b], floors[0], gap))
    return pairs


def ear_geometry(g, units, excluded=()):
    arcs = [face for arc, _, _ in units for face in arc["faceIds"]]
    cheeks = sorted({face for _, _, sides in units for face in sides})
    sides = sorted(g.adjacent(cheeks, "LINE").intersection(g.planes).difference(excluded))
    roles = {"outerArc": arcs, "cheeks": cheeks}
    if sides:
        roles["sides"] = sides
    params = units[0][0]["parameters"]
    measurements = {"outerDiameterMm": params["diameterMm"], "thicknessMm": params["axialSpanMm"],
                    "stationMm": g.station(g.Vector(*params["centerMm"])), "normal": params["axis"]}
    return roles, measurements


def ear_features(g, ears, forks, kind, definition, *, skipped):
    if kind in ("integral_eye", "eye_through_hole", "single_eye_end"):
        paired = {unit[0]["id"] for a, b, _, _, _ in forks for unit in (a, b)}
        results = []
        for unit in ears:
            if unit[0]["id"] in paired:
                continue
            _, hole, _ = unit
            if kind == "integral_eye":
                roles, parameters = ear_geometry(g, [unit])
                results.append(manufacture(kind, definition, roles, parameters,
                                           "耳部圆弧与耳侧平面具有共享边，且与耳孔同轴。", skipped))
            elif kind == "eye_through_hole":
                params = hole["parameters"]
                results.append(manufacture(kind, definition, {"bore": hole["faceIds"]},
                                           {"diameterMm": params["diameterMm"], "depthMm": params["axialSpanMm"],
                                            "stationMm": g.station(g.Vector(*params["centerMm"])), "axis": params["axis"]},
                                           "贯穿同轴耳部的两侧平面。", skipped))
            else:
                roles, parameters = ear_geometry(g, [unit])
                results.append(manufacture(kind, definition, {**roles, "bore": hole["faceIds"]},
                                           {**parameters, "boreDiameterMm": hole["parameters"]["diameterMm"]},
                                           "单耳轮廓、两侧面和同轴销孔形成完整的杆端面组。", skipped))
        return results
    results = []
    for a, b, inner, floor, gap in forks:
        if kind == "fork_ears":
            overall = a[0]["parameters"]["axialSpanMm"] + b[0]["parameters"]["axialSpanMm"] + gap
            roles, parameters = ear_geometry(g, [a, b], [floor])
            results.append(manufacture(kind, definition, roles, {**parameters, "overallWidthMm": overall, "earCount": 2},
                                       "耳部圆弧与耳侧平面具有共享边，且与耳孔同轴。", skipped))
        elif kind == "fork_slot":
            results.append(manufacture(kind, definition, {"walls": inner, "floor": [floor]},
                                       {"widthMm": gap, "stationMm": g.station(g.faces[floor].Center()),
                                        "normal": g.normal(floor).toTuple()}, "两耳内侧面共享一个开口槽底。", skipped))
        elif kind == "fork_coaxial_holes":
            bores = sorted([a[1], b[1]], key=lambda hole: g.Vector(*hole["parameters"]["centerMm"]).dot(
                g.Vector(*a[1]["parameters"]["axis"])))
            first, second = (hole["parameters"] for hole in bores)
            results.append(manufacture(kind, definition, {"firstBore": bores[0]["faceIds"], "secondBore": bores[1]["faceIds"]},
                                       {"diameterMm": first["diameterMm"], "firstDepthMm": first["axialSpanMm"],
                                        "secondDepthMm": second["axialSpanMm"], "gapMm": gap, "axis": first["axis"],
                                        "stationMm": g.station(g.Vector(*first["centerMm"]))},
                                       "两耳内的独立通孔同轴、等径，中间由开口叉槽隔开。", skipped))
        elif kind == "clevis_end":
            overall = sum(unit[0]["parameters"]["axialSpanMm"] for unit in (a, b)) + gap
            roles, parameters = ear_geometry(g, [a, b], [floor])
            roles["cheeks"] = sorted(set(roles["cheeks"]).difference(inner))
            roles.update(slotWalls=inner, slotFloor=[floor], bores=sorted(face for unit in (a, b) for face in unit[1]["faceIds"]))
            del parameters["thicknessMm"]
            parameters.update(overallWidthMm=overall, slotWidthMm=gap, slotFloorStationMm=g.station(g.faces[floor].Center()),
                              boreDiameterMm=a[1]["parameters"]["diameterMm"])
            results.append(manufacture(kind, definition, roles, parameters,
                                       "两叉耳由开口槽分隔，销孔同轴且分别贯穿各耳。", skipped))
    return results


def round_keyway_candidates(g):
    results = []
    for floor in g.planes:
        normal = g.normal(floor)
        if not g.transverse(normal, g.axis):
            continue
        neighbors = g.adjacent([floor])
        for a, b in combinations(g.cavities, 2):
            if not neighbors.intersection(a["faceIds"]) or not neighbors.intersection(b["faceIds"]):
                continue
            pa, pb = a["parameters"], b["parameters"]
            direction = g.Vector(*pa["axis"])
            if (not g.parallel(direction, normal) or not g.parallel(direction, g.Vector(*pb["axis"]))
                    or abs(pa["diameterMm"] - pb["diameterMm"]) > TOLERANCE):
                continue
            delta = g.Vector(*pa["centerMm"]) - g.Vector(*pb["centerMm"])
            if delta.Length <= TOLERANCE or not g.parallel(delta.normalized(), g.axis):
                continue
            walls = sorted(g.adjacent(a["faceIds"], "LINE").intersection(g.adjacent(b["faceIds"], "LINE"),
                                                                        g.adjacent([floor], "LINE"), g.planes))
            if len(walls) != 2 or g.normal(walls[0]).dot(g.normal(walls[1])) > -1 + 1e-8:
                continue
            if not all(g.transverse(g.normal(face), g.axis) and g.transverse(g.normal(face), normal) for face in walls):
                continue
            width = abs((g.faces[walls[0]].Center() - g.faces[walls[1]].Center()).dot(g.normal(walls[0])))
            if abs(width - pa["diameterMm"]) > TOLERANCE:
                continue
            adjacent = g.adjacent(a["faceIds"]).intersection(g.adjacent(b["faceIds"]))
            cylinders = [cylinder for cylinder in g.cylinders if adjacent.intersection(cylinder["faceIds"])]
            if len(cylinders) != 1:
                continue
            depth = cylinders[0]["radius_mm"] - abs((g.faces[floor].Center() - g.origin).dot(normal))
            if depth <= TOLERANCE:
                continue
            ends = sorted([g.station(g.Vector(*pa["centerMm"])), g.station(g.Vector(*pb["centerMm"]))])
            roles = {"floor": [floor], "walls": walls, "roundEnds": a["faceIds"] + b["faceIds"]}
            params = {"widthMm": width, "lengthMm": delta.Length + width, "depthMm": depth, "radiusMm": width / 2,
                      "startMm": ends[0] - width / 2, "endMm": ends[1] + width / 2, "normal": normal.toTuple()}
            results.append((roles, params))
    return results


def round_keyways(candidates, definition, *, skipped):
    return [manufacture("round_ended_keyway", definition, roles, params,
                        "平底、平行侧壁和同径圆端共享拓扑边。", skipped) for roles, params in candidates]


def intersecting_oil_holes(g, definition, *, skipped):
    result = []
    candidates = [item for item in g.cavities if item["type"] == "hole_candidate"]
    for axial in candidates:
        params = axial["parameters"]
        axis = g.Vector(*params["axis"])
        center = g.Vector(*params["centerMm"])
        if not g.parallel(axis, g.axis) or (center - g.origin).cross(g.axis).Length > TOLERANCE:
            continue
        floor = g.floor(axial)
        if not floor:
            continue
        floor_ids, floor_point = floor
        entry = 2 * g.station(center) - g.station(floor_point)
        if min(abs(entry - g.first), abs(entry - g.last)) > TOLERANCE:
            continue
        connected = g.adjacent(axial["faceIds"])
        for radial in candidates:
            port = radial["parameters"]
            direction = g.Vector(*port["axis"])
            offset = g.Vector(*port["centerMm"]) - g.origin
            if not g.transverse(axis, direction) or abs(offset.dot(axis.cross(direction).normalized())) > TOLERANCE:
                continue
            if not connected.intersection(radial["faceIds"]) or not g.adjacent(radial["faceIds"]).intersection(g.outer_faces):
                continue
            if (g.cavity_intersections is not None
                    and frozenset((axial["id"], radial["id"])) not in g.cavity_intersections):
                continue
            roles = {"deepBore": axial["faceIds"], "oilPort": radial["faceIds"], "floor": floor_ids}
            output = {"diameterMm": params["diameterMm"], "portDiameterMm": port["diameterMm"],
                      "depthMm": params["axialSpanMm"], "stationMm": g.station(g.Vector(*port["centerMm"])),
                      "entryStationMm": entry, "floorStationMm": g.station(floor_point), "axis": port["axis"]}
            result.append(manufacture("intersecting_oil_holes", definition, roles, output,
                                      "径向孔与轴向深孔通过共享曲边连通，轴向深孔保留封闭平底。", skipped))
    return result
