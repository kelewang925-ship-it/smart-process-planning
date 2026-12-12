import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cadquery import Solid, Vector

from analyze import analyze, describe_faces
from topology import SharedEdges, VoidPaths, cavity_connectivity


class TopologyTests(unittest.TestCase):
    def inspect(self, solid):
        faces = solid.Faces()
        topology = SharedEdges(faces)
        _, features = describe_faces(faces, solid)
        return topology, cavity_connectivity(solid, topology, features)

    def test_shared_edges_exclude_the_cylinder_seam(self):
        topology = SharedEdges(Solid.makeCylinder(15, 80).Faces())
        edges = topology.export()
        seams = [edge for edge in edges if edge["kind"] == "seam"]
        self.assertEqual(len(seams), 1)
        self.assertEqual(len(seams[0]["faceIds"]), 1)
        body, = seams[0]["faceIds"]
        self.assertEqual(len(topology.adjacent([body], "CIRCLE")), 2)
        self.assertEqual(topology.adjacent([body], "LINE"), set())
        self.assertEqual(len({edge["id"] for edge in edges}), len(edges))

    def test_coincident_edges_of_independent_faces_are_not_shared(self):
        first = Solid.makeBox(5, 5, 5).Faces()
        second = Solid.makeBox(5, 5, 5, Vector(5, 5, 0)).Faces()
        topology = SharedEdges(first + second)
        first_ids = {topology.ids[id(face)] for face in first}
        self.assertEqual(topology.adjacent(first_ids), set())
        self.assertTrue(all(not set(row["faceIds"]) & first_ids or set(row["faceIds"]) <= first_ids
                            for row in topology.export()))

    def test_distinguishes_open_blind_and_stepped_cavities(self):
        shaft = Solid.makeCylinder(15, 80)
        bore = Solid.makeCylinder(4, 90, Vector(0, 0, -5))
        stepped = shaft.cut(bore.fuse(Solid.makeCylinder(6, 12, Vector(0, 0, -5))))
        _, graph = self.inspect(stepped)
        self.assertEqual(len(graph["components"]), 1)
        self.assertEqual(graph["components"][0]["state"], "through")
        self.assertEqual(len(graph["components"][0]["openingIds"]), 2)
        self.assertEqual([item["kind"] for item in graph["connections"]], ["axial_transition"])
        blind = shaft.cut(Solid.makeCylinder(4, 30, Vector(0, 0, -5)))
        _, graph = self.inspect(blind)
        self.assertEqual(graph["components"][0]["state"], "blind")
        self.assertEqual(len(graph["components"][0]["openingIds"]), 1)
        self.assertTrue(graph["nodes"][0]["floorFaceIds"])
        self.assertAlmostEqual(graph["nodes"][0]["floorCenterMm"][2], 25)

    def test_crossing_requires_a_shared_wall_boundary_and_open_volume(self):
        shaft = Solid.makeCylinder(15, 80)
        axial = Solid.makeCylinder(4, 60, Vector(0, 0, -5))
        side = Solid.makeCylinder(2, 20, Vector(-20, 0, 30), Vector(1, 0, 0))
        _, graph = self.inspect(shaft.cut(axial.fuse(side)))
        connection, = graph["connections"]
        self.assertEqual(connection["kind"], "intersection")
        self.assertTrue(connection["edgeIds"])
        self.assertEqual(graph["components"][0]["state"], "connected")
        self.assertEqual(len(graph["components"][0]["openingIds"]), 2)
        short = Solid.makeCylinder(2, 10, Vector(-20, 0, 30), Vector(1, 0, 0))
        _, graph = self.inspect(shaft.cut(axial).cut(short))
        self.assertEqual(graph["connections"], [])
        self.assertEqual(len(graph["components"]), 2)

    def test_exact_path_rejects_material_between_two_void_points(self):
        shaft = Solid.makeCylinder(15, 80)
        hole = Solid.makeCylinder(4, 90, Vector(0, 0, -5))
        paths = VoidPaths(shaft.cut(hole))
        self.assertTrue(paths.clear([Vector(0, 0, -1), Vector(0, 0, 81)]))
        self.assertFalse(paths.clear([Vector(-16, 0, 40), Vector(16, 0, 40)]))
        self.assertFalse(paths.clear([Vector(4, 0, 15), Vector(4, 0, 50)]))

    def test_void_path_also_applies_to_a_rectangular_passage(self):
        stock = Solid.makeBox(20, 20, 20)
        opening = Solid.makeBox(4, 6, 22, Vector(8, 7, -1))
        endpoints = [Vector(10, 10, -1), Vector(10, 10, 21)]
        self.assertTrue(VoidPaths(stock.cut(opening)).clear(endpoints))
        interrupted = stock.cut(Solid.makeBox(4, 6, 10, Vector(8, 7, -1))).cut(
            Solid.makeBox(4, 6, 10, Vector(8, 7, 11)))
        self.assertFalse(VoidPaths(interrupted).clear(endpoints))

    def test_open_cylindrical_channel_does_not_have_a_closed_rim(self):
        stock = Solid.makeCylinder(15, 80)
        channel = Solid.makeCylinder(4, 90, Vector(15, 0, -5))
        _, graph = self.inspect(stock.cut(channel))
        self.assertEqual(graph["openings"], [])
        self.assertFalse(any(group["state"] in ("blind", "through") for group in graph["components"]))

    def test_rims_on_an_internal_post_are_not_exterior_openings(self):
        stock = Solid.makeBox(20, 20, 20)
        chamber = Solid.makeBox(12, 12, 12, Vector(4, 4, 4))
        post = Solid.makeCylinder(3, 14, Vector(10, 10, 3))
        bore = Solid.makeCylinder(1.5, 10, Vector(5, 10, 10), Vector(1, 0, 0))
        _, graph = self.inspect(stock.cut(chamber).fuse(post).cut(bore))
        self.assertEqual(len(graph["nodes"]), 1)
        self.assertEqual(graph["openings"], [])
        self.assertEqual(graph["components"][0]["state"], "unknown")

    def test_joins_split_rim_by_shared_vertices(self):
        half = Solid.makeCylinder(15, 80, angleDegrees=180)
        solid = half.fuse(half.rotate(Vector(), Vector(0, 0, 1), 180))
        bore = Solid.makeCylinder(4, 90, Vector(0, 0, -5))
        topology, graph = self.inspect(solid.cut(bore))
        self.assertEqual(len(graph["openings"]), 2)
        self.assertTrue(all(len(port["edgeIds"]) == 2 for port in graph["openings"]))
        self.assertEqual(graph["components"][0]["state"], "through")
        self.assertTrue(all(topology.edges[edge][2] == "shared"
                            for port in graph["openings"] for edge in port["edgeIds"]))

    def test_step_job_exposes_graph_with_real_face_and_edge_references(self):
        shaft = Solid.makeCylinder(15, 80).cut(Solid.makeCylinder(4, 90, Vector(0, 0, -5)))
        with TemporaryDirectory() as directory:
            path = Path(directory)
            shaft.exportStep(str(path / "input.step"))
            analyze(path, "STEP")
            result = json.loads((path / "result.json").read_text(encoding="utf-8"))
        edge_ids = {row["id"] for row in result["topology"]["edges"]}
        face_ids = {row["id"] for row in result["geometry"]}
        graph = result["cavityConnectivity"]
        self.assertEqual(graph["components"][0]["state"], "through")
        self.assertTrue(all(set(row["edgeIds"]) <= edge_ids and set(row["supportFaceIds"]) <= face_ids
                            for row in graph["openings"]))
def test_box_graph_exposes_unsigned_dihedral_and_connected_region():
    import cadquery as cq
    from topology import SharedEdges

    graph = SharedEdges(cq.Workplane("XY").box(4, 6, 8).val().Faces())
    edge = next(row for row in graph.export() if row["kind"] == "shared")
    assert graph.edge_normal_facts(edge["id"]) == {"normalAngleDeg": 90.0, "tangentAtMidpoint": False}
    assert graph.connected_face_regions(graph.faces) == [sorted(graph.faces)]
    opposite = next(face for face in graph.faces if face not in set(edge["faceIds"]) | graph.adjacent([edge["faceIds"][0]]))
    assert graph.connected_face_regions([edge["faceIds"][0], opposite]) == sorted([[edge["faceIds"][0]], [opposite]])


def test_planar_edge_convexity_uses_solid_side_and_survives_face_reordering():
    box = Solid.makeBox(10, 10, 10)
    graph = SharedEdges(box.Faces(), solid=box)
    assert {graph.edge_normal_facts(edge_id)["convexityAtMidpoint"]
            for edge_id in graph.edges} == {"convex"}

    notched = box.cut(Solid.makeBox(5, 5, 10, Vector(5, 5, 0))).Solids()[0]
    for faces in (notched.Faces(), list(reversed(notched.Faces()))):
        graph = SharedEdges(faces, solid=notched)
        concave = [edge.positionAt(0.5).toTuple() for edge_id, (edge, _, _, _) in graph.edges.items()
                   if graph.edge_normal_facts(edge_id).get("convexityAtMidpoint") == "concave"]
        assert concave == [(5, 5, 5)]


def test_curved_and_boundary_edges_have_no_planar_convexity_claim():
    cylinder = Solid.makeCylinder(5, 10)
    graph = SharedEdges(cylinder.Faces(), solid=cylinder)
    assert all("convexityAtMidpoint" not in graph.edge_normal_facts(edge_id) for edge_id in graph.edges)
    graph = SharedEdges(cylinder.Faces()[:1], solid=cylinder)
    assert all(graph.edge_normal_facts(edge_id) == {} for edge_id in graph.edges)
