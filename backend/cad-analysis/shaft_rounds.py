"""Identify constant-radius edge blends and retain their manufacturing ownership."""

from collections import defaultdict
from itertools import combinations
import math

from cadquery import Vector
from OCP.BRepAdaptor import BRepAdaptor_Surface

from shaft_edges import coaxial_arc
from shaft_turning import TOLERANCE, manufacture


ROUND_ROLES = frozenset({"transition", "rounds", "rimRounds", "edgeRounds", "axialRounds", "corners"})


def _tangent(face, support, edge):
    return all(face.normalAt(point).dot(support.normalAt(point)) >= 1 - 1e-6
               for point in (edge.positionAt(t) for t in (0.2, 0.5, 0.8)))


def _contacts(topology, group):
    for edge_id, others in topology.boundary(group):
        edge, curve, connection, incident = topology.edges[edge_id]
        if connection == "shared" and len(others) == 1:
            support = next(iter(others))
            member = next(face_id for face_id in incident if face_id != support)
            yield member, support, edge, curve


def _groups(topology, geometry, equivalent):
    seen = set()
    for seed, surface in geometry.items():
        if seed in seen:
            continue
        group = {seed}
        pending = [seed]
        seen.add(seed)
        while pending:
            for neighbor in sorted(topology.adjacent([pending.pop()])):
                if neighbor not in seen and neighbor in geometry and equivalent(surface, geometry[neighbor]):
                    group.add(neighbor)
                    seen.add(neighbor)
                    pending.append(neighbor)
        yield sorted(group), surface


def _same_cylinder(a, b):
    center, axis, radius = a
    other, direction, other_radius = b
    return (abs(radius - other_radius) <= TOLERANCE and abs(axis.dot(direction)) >= 1 - 1e-8
            and (other - center).cross(axis).Length <= TOLERANCE)


def _record(kind, members, radius, supports):
    return {"kind": kind, "faceIds": sorted(members), "radiusMm": radius,
            "supportFaceIds": sorted(supports), "status": "identified" if radius is not None else "candidate"}


def _around_axis(point, center, axis):
    return (point - center).cross(axis).normalized()


def _inside_contact_arc(samples, axis, first, last):
    def angle(direction):
        return math.atan2(axis.dot(first.cross(direction)), first.dot(direction))

    end = angle(last)
    start, stop = sorted((0, end))
    # The short arc between the contact rails must contain the trimmed patches.
    # A large carrier cylinder can itself be tangent to two local fillets.
    tolerance = 1e-4
    return all(sweep <= abs(end) + tolerance and all(start - tolerance <= angle(direction) <= stop + tolerance
                                                    for direction in directions)
               for sweep, directions in samples)


def _cylindrical_rounds(topology, cylinders):
    faces = topology.faces
    for group, (center, axis, radius) in _groups(topology, cylinders, _same_cylinder):
        contacts = []
        for member, support, edge, curve in _contacts(topology, group):
            if curve != "LINE" or faces[support].geomType() not in {"PLANE", "CYLINDER"}:
                continue
            if support in cylinders and _same_cylinder(cylinders[member], cylinders[support]):
                continue
            if abs(edge.tangentAt(0.5).dot(axis)) < 1 - 1e-6 or not _tangent(faces[member], faces[support], edge):
                continue
            rails = sorted((edge.positionAt(t) - center).dot(axis) for t in (0, 1))
            radial = _around_axis(edge.positionAt(0.5), center, axis)
            contacts.append((support, rails, radial))
        if len(contacts) < 2:
            continue
        # Corner caps can meet a legitimate cylindrical blend across its short end.
        # Verify the two lengthwise rails and the swept patch instead of excluding those caps.
        samples = []
        for member in group:
            surface = BRepAdaptor_Surface(faces[member].wrapped)
            start, end = surface.FirstUParameter(), surface.LastUParameter()
            v = (surface.FirstVParameter() + surface.LastVParameter()) / 2
            samples.append((end - start, [_around_axis(Vector(*surface.Value(u, v).Coord()), center, axis)
                                          for u in (start, (start + end) / 2, end)]))
        supports = set()
        for (a, span_a, radial_a), (b, span_b, radial_b) in combinations(contacts, 2):
            if (a != b and abs(radial_a.dot(radial_b)) < 1 - 1e-6
                    and min(span_a[1], span_b[1]) - max(span_a[0], span_b[0]) > TOLERANCE
                    and _inside_contact_arc(samples, axis, radial_a, radial_b)):
                supports.update((a, b))
        if supports:
            yield _record("cylinder", group, radius, supports)


def find_rounds(topology, features):
    faces = topology.faces
    rounds = []
    for feature in features:
        if feature["type"] != "fillet":
            continue
        group = feature["faceIds"]
        supports = {support for member, support, edge, _ in _contacts(topology, group)
                    if _tangent(faces[member], faces[support], edge)}
        rounds.append(_record("torus", group, feature["parameters"]["radiusMm"], supports))

    cylinders, spheres = {}, {}
    for face_id, face in faces.items():
        kind = face.geomType()
        if kind == "CYLINDER":
            cylinder = BRepAdaptor_Surface(face.wrapped).Cylinder()
            cylinders[face_id] = (Vector(*cylinder.Location().Coord()), Vector(*cylinder.Axis().Direction().Coord()),
                                  cylinder.Radius())
        elif kind == "SPHERE":
            sphere = BRepAdaptor_Surface(face.wrapped).Sphere()
            spheres[face_id] = (Vector(*sphere.Location().Coord()), sphere.Radius())
    # 已被判定为孔壁（通孔/盲孔/待定孔腔）的圆柱面不是过渡面。孔壁常与两端倒圆相切，
    # 几何上很"像"承载圆柱，会整段被登记成圆角；这里直接用面的语义把它排掉。
    # 传空 features 的调用（只做拓扑测试）不受影响。
    bore_faces = {face for feature in features
                  if feature["type"] in {"hole_candidate", "through_hole", "blind_hole"}
                  for face in feature["faceIds"]}
    cylindrical_rounds = [row for row in _cylindrical_rounds(topology, cylinders)
                          if not set(row["faceIds"]) & bore_faces]
    # 承载面排除要拿"全部已认定圆角"（含前面登记的环面圆角）做参照：
    # 只跟圆柱圆角比时，被环面圆角夹住的孔壁找不到参照，就会被当成圆角留下来。
    by_face = {face_id: row for row in rounds for face_id in row["faceIds"]}
    by_face.update({face_id: row for row in cylindrical_rounds for face_id in row["faceIds"]})
    for row in cylindrical_rounds:
        members = set(row["faceIds"])
        neighboring_rounds = [by_face[face_id] for face_id in row["supportFaceIds"] if face_id in by_face]
        # At a mutual contact the larger carrier can look like a blend between its local rounds.
        if any(row["radiusMm"] > 2 * neighbor["radiusMm"] + TOLERANCE
               and members.intersection(neighbor["supportFaceIds"]) for neighbor in neighboring_rounds):
            continue
        rounds.append(row)
    exact_by_face = {face_id: row for row in rounds for face_id in row["faceIds"]}
    for group, (_, radius) in _groups(topology, spheres, lambda a, b:
                                      (a[0] - b[0]).Length <= TOLERANCE and abs(a[1] - b[1]) <= TOLERANCE):
        supports = {support for member, support, edge, _ in _contacts(topology, group)
                    if support in exact_by_face and abs(exact_by_face[support]["radiusMm"] - radius) <= TOLERANCE
                    and _tangent(faces[member], faces[support], edge)}
        if len({exact_by_face[face_id]["faceIds"][0] for face_id in supports}) >= 2:
            rounds.append(_record("sphere", group, radius, supports))

    exact_faces = {face_id for row in rounds for face_id in row["faceIds"]}
    for face_id, face in faces.items():
        if face.geomType() != "BSPLINE":
            continue
        contacts = list(_contacts(topology, [face_id]))
        if not any(support in exact_faces for _, support, _, _ in contacts):
            continue
        supports = {support for _, support, edge, _ in contacts
                    if (support in exact_faces or faces[support].geomType() in {"PLANE", "CYLINDER", "CONE"})
                    and _tangent(face, faces[support], edge)}
        if len(supports) >= 2 and supports.intersection(exact_faces):
            rounds.append(_record("bspline", [face_id], None, supports))
    return sorted(rounds, key=lambda row: row["faceIds"][0])


def independent_rounds(rounds, matches, definition, *, skipped):
    used_faces = {face_id for feature in matches for face_id in feature["faceIds"]}
    rows = []
    for item in rounds:
        unassigned = sorted(set(item["faceIds"]) - used_faces)
        if item["status"] != "identified" or not unassigned:
            continue
        rows.append(manufacture("shaft_edge_fillet", definition, {"transition": unassigned},
                                {"radiusMm": item["radiusMm"], "surfaceKind": item["kind"]},
                                "过渡面与支撑面沿共享边相切，半径取自解析曲面。", skipped))
    return rows


def round_inventory(rounds, matches):
    by_face = defaultdict(set)
    for feature in matches:
        if feature.get("scope") == "derived":
            continue
        for role, faces in feature["faceRoles"].items():
            if role in ROUND_ROLES:
                for face_id in faces:
                    by_face[face_id].add(feature["id"])
    return [{**row, "id": f"R{index:03}", "ownerFeatureIds": sorted(
        {owner for face_id in row["faceIds"] for owner in by_face[face_id]})}
        for index, row in enumerate(rounds, 1)]


def _exterior_ring(face, arc, origin, axis):
    if face.geomType() != "PLANE" or abs(face.normalAt().dot(axis)) < 1 - 1e-8:
        return False
    coaxial = [ring for edge in face.Edges() if (ring := coaxial_arc(edge, origin, axis))]
    return bool(coaxial) and arc[1] >= max(ring[1] for ring in coaxial) - TOLERANCE


def profile_round_arcs(profile, rounds, topology):
    origin, axis = Vector(*profile["originMm"]), Vector(*profile["axis"])
    faces = topology.faces
    exterior = {face_id for row in profile["segments"] if row["type"] in {"外圆段", "锥面"}
                for face_id in row["faceIds"]}
    arcs = []
    for round_ in rounds:
        if round_["kind"] != "torus":
            continue
        group = round_["faceIds"]
        torus = BRepAdaptor_Surface(faces[group[0]].wrapped).Torus()
        center = Vector(*torus.Location().Coord()) - origin
        if center.cross(axis).Length > TOLERANCE or abs(Vector(*torus.Axis().Direction().Coord()).dot(axis)) < 1 - 1e-8:
            continue
        rings = []
        has_outer_support = False
        for member, support, edge, _ in _contacts(topology, group):
            contact = coaxial_arc(edge, origin, axis)
            if not contact or not _tangent(faces[member], faces[support], edge):
                continue
            if support not in exterior and not _exterior_ring(faces[support], contact, origin, axis):
                continue
            station, radius, sweep = contact
            existing = next((ring for ring in rings if abs(ring[0] - station) <= TOLERANCE
                             and abs(ring[1] - radius) <= TOLERANCE), None)
            if existing is None:
                rings.append([station, radius, sweep])
            else:
                existing[2] += sweep
            has_outer_support |= support in exterior
        if not has_outer_support or len(rings) != 2 or any(abs(ring[2] - math.tau) > TOLERANCE for ring in rings):
            continue
        start, end = sorted(rings)
        if end[0] - start[0] <= TOLERANCE:
            continue
        arcs.append({"type": "圆弧", "from_mm": start[0], "to_mm": end[0], "start_radius_mm": start[1],
                     "end_radius_mm": end[1], "radius_mm": round_["radiusMm"], "center_axial_mm": center.dot(axis),
                     "center_radius_mm": torus.MajorRadius(), "faceIds": group})
    return sorted(arcs, key=lambda row: (row["from_mm"], row["to_mm"], row["faceIds"]))
