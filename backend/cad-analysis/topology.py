from collections import defaultdict
from itertools import combinations
import math

from cadquery import Vector
from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepClass3d import BRepClass3d_SolidClassifier
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.TopAbs import TopAbs_IN, TopAbs_OUT
from OCP.gp import gp_Dir, gp_Lin, gp_Pnt, gp_Quaternion, gp_Trsf, gp_Vec

from radial_hole import flat_floor
from shaft_edges import edge_owners
from shaft_turning import face_index


LINEAR_TOLERANCE = 1e-5


class SharedEdges:
    def __init__(self, faces, owners=None, *, solid=None):
        self.ids, self.faces = face_index(faces)
        self.owners = edge_owners(faces) if owners is None else owners
        self.edges = {}
        self.by_face = defaultdict(list)
        self._solid = solid
        self._classifier = None
        for bucket in self.owners.values():
            groups = []
            for edge, face in bucket:
                group = next((group for group in groups if edge.isSame(group[0])), None)
                if group is None:
                    group = (edge, {})
                    groups.append(group)
                group[1][self.ids[id(face)]] = face
            for edge, incident in groups:
                edge_id = f"S001-E{len(self.edges) + 1:06}"
                if BRep_Tool.Degenerated_s(edge.wrapped):
                    kind = "degenerate"
                    curve = "other"
                else:
                    curve = edge.geomType()
                    if len(incident) > 2:
                        kind = "non_manifold"
                    elif any(BRep_Tool.IsClosed_s(edge.wrapped, face.wrapped) for face in incident.values()):
                        kind = "seam"
                    else:
                        kind = "shared" if len(incident) == 2 else "boundary"
                self.edges[edge_id] = (edge, curve, kind, sorted(incident))
                for face_id in incident:
                    self.by_face[face_id].append(edge_id)

    def export(self):
        return [{"id": edge_id, "curve": curve.lower(), "kind": kind, "faceIds": faces}
                for edge_id, (_, curve, kind, faces) in self.edges.items()]

    def boundary(self, face_ids):
        faces = set(face_ids)
        for edge_id in sorted({edge_id for face in faces for edge_id in self.by_face[face]}):
            _, _, kind, incident = self.edges[edge_id]
            others = set(incident) - faces
            if kind not in ("seam", "degenerate") and (others or kind == "boundary"):
                yield edge_id, others

    def adjacent(self, face_ids, edge_kind=None):
        return {face for edge_id, others in self.boundary(face_ids)
                if self.edges[edge_id][2] == "shared" and (edge_kind is None or self.edges[edge_id][1] == edge_kind)
                for face in others}

    def connected_face_regions(self, face_ids):
        remaining = set(face_ids) & self.faces.keys()
        regions = []
        while remaining:
            seed = min(remaining)
            remaining.remove(seed)
            region, frontier = [seed], [seed]
            while frontier:
                incident = self.adjacent([frontier.pop()]) & remaining
                remaining.difference_update(incident)
                region.extend(incident)
                frontier.extend(incident)
            regions.append(sorted(region))
        return regions

    def edge_normal_facts(self, edge_id):
        """Sample oriented surface normals at the shared edge midpoint."""
        edge, curve, kind, faces = self.edges[edge_id]
        if kind != "shared":
            return {}
        try:
            point = edge.positionAt(0.5)
            surfaces = [self.faces[face] for face in faces]
            left, right = [face.normalAt(point).normalized() for face in surfaces]
            cosine = left.dot(right) / (left.Length * right.Length)
            if not math.isfinite(cosine):
                return {}
            angle = math.degrees(math.acos(max(-1, min(1, cosine))))
        except (RuntimeError, ValueError, ZeroDivisionError):
            return {}
        facts = {"normalAngleDeg": round(angle, 6), "tangentAtMidpoint": angle < 0.01}
        if (self._solid is not None and curve == "LINE" and 0.01 <= angle <= 179.99
                and all(face.geomType() == "PLANE" for face in surfaces)):
            try:
                convexity = self._planar_convexity(point, left, right, edge.Length())
            except (RuntimeError, ValueError, ZeroDivisionError):
                convexity = None
            if convexity:
                facts["convexityAtMidpoint"] = convexity
        return facts

    def _planar_convexity(self, point, left, right, length):
        """Classify the local solid wedge with two consistent normal-section probes."""
        radius = min(length * 0.001, 0.01)
        if radius <= 8 * LINEAR_TOLERANCE:
            return None
        if self._classifier is None:
            self._classifier = BRepClass3d_SolidClassifier(self._solid.wrapped)
        outward = (left + right).normalized()
        across = (left - right).normalized()
        states = []
        for distance in (radius, radius / 2):
            samples = []
            for direction in (outward, -outward, across, -across):
                sample = point + direction * distance
                self._classifier.Perform(gp_Pnt(*sample.toTuple()), LINEAR_TOLERANCE)
                samples.append(self._classifier.State())
            states.append(tuple(samples))
        if states[0] != states[1]:
            return None
        return {
            (TopAbs_OUT, TopAbs_IN, TopAbs_OUT, TopAbs_OUT): "convex",
            (TopAbs_OUT, TopAbs_IN, TopAbs_IN, TopAbs_IN): "concave",
        }.get(states[0])


class VoidPaths:
    """Verify specific paths through free space using B-Rep, without tessellation."""
    def __init__(self, solid):
        self.classifier = BRepClass3d_SolidClassifier(solid.wrapped)
        self.ray = IntCurvesFace_ShapeIntersector()
        self.ray.Load(solid.wrapped, LINEAR_TOLERANCE / 10)

    def outside(self, point):
        self.classifier.Perform(gp_Pnt(*point.toTuple()), LINEAR_TOLERANCE / 10)
        return self.classifier.State() == TopAbs_OUT

    def clear(self, points):
        if len(points) < 2 or not all(self.outside(point) for point in points):
            return False
        for start, end in zip(points, points[1:]):
            delta = end - start
            if delta.Length <= LINEAR_TOLERANCE:
                return False
            line = gp_Lin(gp_Pnt(*start.toTuple()), gp_Dir(*delta.toTuple()))
            self.ray.Perform(line, 0, delta.Length)
            if (not self.ray.IsDone() or self.ray.NbPnt()
                    or not all(self.outside(start + delta * fraction) for fraction in (0.25, 0.5, 0.75))):
                return False
        return True


def exterior_supports(solid, topology, features, boundaries):
    exterior = {face for row in features if row["type"] == "external_cylinder" for face in row["faceIds"]}
    plane_ids = {face for boundary in boundaries.values() for _, others in boundary for face in others
                 if topology.faces[face].geomType() == "PLANE"}
    upper_limits = {}
    for face_id in sorted(plane_ids):
        face = topology.faces[face_id]
        normal = face.normalAt()
        direction = normal.toTuple()
        if direction not in upper_limits:
            rotation = gp_Trsf()
            rotation.SetRotation(gp_Quaternion(gp_Vec(*direction), gp_Vec(0, 0, 1)))
            local_solid = BRepBuilderAPI_Transform(solid.wrapped, rotation, False).Shape()
            box = Bnd_Box()
            BRepBndLib.AddOptimal_s(local_solid, box, False, False)
            upper_limits[direction] = box.Get()[5]
        if abs(face.Center().dot(normal) - upper_limits[direction]) <= LINEAR_TOLERANCE:
            exterior.add(face_id)
    return exterior


def circular_openings(topology, edge_ids, center, axis):
    """Find closed rims that wind around the bore axis, including split rims."""
    remaining = set(edge_ids)
    while remaining:
        first = min(remaining)
        edge = topology.edges[first][0]
        remaining.remove(first)
        loop = [(first, False)]
        start, end = edge.positionAt(0), edge.positionAt(1)
        while (start - end).Length > LINEAR_TOLERANCE:
            candidates = []
            for edge_id in sorted(remaining):
                other = topology.edges[edge_id][0]
                if not any(before.isSame(after) for before in edge.Vertices() for after in other.Vertices()
                           if (before.Center() - end).Length <= LINEAR_TOLERANCE):
                    continue
                for reversed_edge in (False, True):
                    if (other.positionAt(int(reversed_edge)) - end).Length <= LINEAR_TOLERANCE:
                        candidates.append((edge_id, reversed_edge))
            if len(candidates) != 1:
                break
            edge_id, reversed_edge = candidates[0]
            remaining.remove(edge_id)
            loop.append((edge_id, reversed_edge))
            edge = topology.edges[edge_id][0]
            end = edge.positionAt(int(not reversed_edge))
        if (start - end).Length > LINEAR_TOLERANCE:
            continue
        first_edge = topology.edges[first][0]
        if len(loop) == 1:
            if not BRep_Tool.IsClosed_s(first_edge.wrapped):
                continue
        elif not any(a.isSame(b) and (a.Center() - start).Length <= LINEAR_TOLERANCE
                     for a in first_edge.Vertices() for b in edge.Vertices()):
            continue
        winding = 0
        for edge_id, reverse in loop:
            rim = topology.edges[edge_id][0]
            points = [rim.positionAt(1 - i / 16 if reverse else i / 16) - center for i in range(17)]
            radial = [point - axis * point.dot(axis) for point in points]
            winding += sum(math.atan2(axis.dot(a.cross(b)), a.dot(b)) for a, b in zip(radial, radial[1:]))
        if math.isclose(abs(winding), math.tau, rel_tol=0, abs_tol=1e-4):
            yield sorted(edge_id for edge_id, _ in loop)


def reaches_exterior(topology, paths, rim, supports, reach):
    # A locally outward surface can also bound an enclosed chamber. Prove access
    # from the rim to a point beyond the solid before declaring an exterior opening.
    for edge_id in rim:
        edge = topology.edges[edge_id][0]
        probe = min(0.02, edge.Length() / 10)
        if probe <= LINEAR_TOLERANCE:
            continue
        for fraction in (0.5, 0.25, 0.75):
            rim_point = edge.positionAt(fraction)
            for face in sorted(supports[edge_id]):
                direction = topology.faces[face].normalAt(rim_point)
                start = rim_point + direction * probe
                if paths.clear([start, start + direction * reach]):
                    return True
    return False


def intersecting_edges(topology, paths, nodes_by_face, by_id):
    pairs = defaultdict(list)
    for edge_id, (edge, _, kind, faces) in topology.edges.items():
        if kind != "shared" or any(face not in nodes_by_face for face in faces):
            continue
        a, b = (nodes_by_face[face] for face in faces)
        if a == b:
            continue
        axes = [Vector(*by_id[node]["parameters"]["axis"]) for node in (a, b)]
        if abs(axes[0].dot(axes[1])) >= 1 - 1e-8:
            continue
        probe = min(0.02, edge.Length() / 10, *(by_id[node]["parameters"]["diameterMm"] / 100 for node in (a, b)))
        if probe <= LINEAR_TOLERANCE:
            continue
        for fraction in (0.5, 0.25, 0.75):
            point = edge.positionAt(fraction)
            normals = [topology.faces[face].normalAt(point) for face in faces]
            if paths.clear([point + normal * probe for normal in normals]):
                pairs[tuple(sorted((a, b)))].append(edge_id)
                break
    return pairs


def axial_transitions(topology, paths, by_id, boundaries, exterior):
    supports = defaultdict(lambda: defaultdict(list))
    for node, boundary in boundaries.items():
        for edge_id, others in boundary:
            _, curve, kind, _ = topology.edges[edge_id]
            if kind == "shared" and curve == "CIRCLE":
                for face in others - exterior:
                    if topology.faces[face].geomType() == "PLANE":
                        supports[face][node].append(edge_id)
    results = []
    for face, contacts in supports.items():
        for a, b in combinations(sorted(contacts), 2):
            pa, pb = (by_id[node]["parameters"] for node in (a, b))
            axis = Vector(*pa["axis"])
            ca, cb = Vector(*pa["centerMm"]), Vector(*pb["centerMm"])
            if (abs(axis.dot(Vector(*pb["axis"]))) < 1 - 1e-8
                    or abs(axis.dot(topology.faces[face].normalAt())) < 1 - 1e-8
                    or (cb - ca).cross(axis).Length > LINEAR_TOLERANCE):
                continue
            ring_ids = sorted(contacts[a] + contacts[b])
            ring = BRepAdaptor_Curve(topology.edges[ring_ids[0]][0].wrapped).Circle()
            origin = Vector(*ring.Location().Coord())
            sa, sb = (ca - origin).dot(axis), (cb - origin).dot(axis)
            if sa * sb >= 0 or min(abs(sa), abs(sb)) <= LINEAR_TOLERANCE:
                continue
            if paths.clear([ca, cb]):
                results.append({"nodeIds": [a, b], "kind": "axial_transition", "edgeIds": ring_ids,
                                "supportFaceIds": [face]})
    return results


def cavity_connectivity(solid, topology, features):
    by_id = {row["id"]: row for row in features if row["type"] in ("through_hole", "blind_hole", "hole_candidate")
             and "axis" in row["parameters"]}
    if not by_id:
        return {"nodes": [], "openings": [], "connections": [], "components": []}
    paths = VoidPaths(solid)
    reach = 2 * solid.BoundingBox().DiagonalLength
    nodes_by_face = {face: node for node, row in by_id.items() for face in row["faceIds"]}
    boundaries = {node: list(topology.boundary(row["faceIds"])) for node, row in by_id.items()}
    exterior = exterior_supports(solid, topology, features, boundaries)
    openings = []
    nodes = []
    known_edges = defaultdict(set)
    for node, row in by_id.items():
        params = row["parameters"]
        center, axis = Vector(*params["centerMm"]), Vector(*params["axis"])
        rim_supports = {edge_id: others & exterior for edge_id, others in boundaries[node]
                        if topology.edges[edge_id][2] == "shared" and others & exterior}
        for rim in circular_openings(topology, rim_supports, center, axis):
            if not reaches_exterior(topology, paths, rim, rim_supports, reach):
                continue
            known_edges[node].update(rim)
            openings.append({"id": f"O{len(openings) + 1:03}", "nodeId": node, "edgeIds": rim,
                             "supportFaceIds": sorted({face for edge_id in rim for face in rim_supports[edge_id]})})
        floor = flat_floor(row, topology.faces, topology.ids, topology.owners)
        floor_faces = floor[0] if floor else []
        known_edges[node].update(edge_id for edge_id, others in boundaries[node] if others.intersection(floor_faces))
        nodes.append({"id": node, "faceIds": row["faceIds"], "floorFaceIds": floor_faces,
                      **({"floorCenterMm": floor[1].toTuple()} if floor else {})})

    connections = [{"nodeIds": list(pair), "kind": "intersection", "edgeIds": edges}
                   for pair, edges in intersecting_edges(topology, paths, nodes_by_face, by_id).items()]
    connections.extend(axial_transitions(topology, paths, by_id, boundaries, exterior))
    linked = defaultdict(set)
    for connection in connections:
        a, b = connection["nodeIds"]
        linked[a].add(b)
        linked[b].add(a)
        for node in (a, b):
            known_edges[node].update(connection["edgeIds"])
    for node in nodes:
        node["unresolvedEdgeIds"] = sorted({edge_id for edge_id, _ in boundaries[node["id"]]} - known_edges[node["id"]])

    remaining = set(by_id)
    components = []
    while remaining:
        group = set()
        pending = [min(remaining)]
        while pending:
            node = pending.pop()
            if node in remaining:
                remaining.remove(node)
                group.add(node)
                pending.extend(linked[node])
        ports = [item["id"] for item in openings if item["nodeId"] in group]
        members = [node for node in nodes if node["id"] in group]
        state = "unknown"
        if any(connection["kind"] == "intersection" and connection["nodeIds"][0] in group
               for connection in connections):
            state = "connected"
        elif not any(node["unresolvedEdgeIds"] for node in members):
            if len(ports) == 2 and not any(node["floorFaceIds"] for node in members):
                state = "through"
            elif len(ports) == 1 and sum(bool(node["floorFaceIds"]) for node in members) == 1:
                state = "blind"
        components.append({"nodeIds": sorted(group), "openingIds": ports, "state": state})
    return {"nodes": nodes, "openings": openings, "connections": connections, "components": components}
