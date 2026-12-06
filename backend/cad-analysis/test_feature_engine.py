import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest
from uuid import uuid4

import cadquery as cq

from analyze import describe_faces, shaft_profile
from feature_engine import ContainerWorker, GeometryContext, JavaScriptWorker, run_plan
from shaft_edges import edge_owners
from topology import SharedEdges


SOURCE = """function recognize(ctx, config) {
  return {candidates: ctx.faces("plane").filter(face => face.areaMm2 >= config.minimum).map(face => ({
    faceRoles: {surface: [face.id]}, parameters: {area: face.areaMm2}
  }))};
}"""

AREA_SOURCE = """async function recognize(ctx) {
    const planes = ctx.faces('plane');
    const area = await ctx.compute('faceAreaMm2', [planes[0].id]);
    if (area.status !== 'KNOWN') return {candidates: []};
    return {candidates: [{faceRoles: {surface: [planes[0].id]}, parameters: {area: area.value}}]};
}"""


def definition(code, source=SOURCE, **settings):
    return {"code": code, "name": code, "type": code.lower(), "enabled": True,
            "status": "PUBLISHED", "recognitionMode": "AUTO", "version": 1,
            "algorithm": {"language": "javascript", "entry": "recognize", "geometryApiVersion": "1.0",
                          "source": source, "sourceHash": hashlib.sha256(source.encode()).hexdigest()},
            "config": {"minimum": 1},
            "roles": [{"key": "surface", "acceptedKinds": ["plane"], "minCount": 1, "maxCount": 1,
                       "ownership": "PRIMARY"}],
            "outputs": [{"key": "area", "type": "number", "unit": "mm²", "required": True}],
            **settings}


def cylinder_context():
    solid = cq.Workplane("XY").circle(5).extrude(40).val()
    faces = solid.Faces()
    owners = edge_owners(faces)
    topology = SharedEdges(faces, owners)
    geometry, features = describe_faces(faces, solid, owners)
    profile = shaft_profile(faces, features, owners, topology=topology)
    return GeometryContext(geometry, features, topology, profile, {}, [], [])


class GeometryContextTest(unittest.TestCase):
    def test_snapshot_reuses_real_topology_and_primitive_measurements(self):
        geometry = cylinder_context()
        snapshot = geometry.snapshot()
        face = next(row for row in snapshot["faces"] if row["kind"] == "cylinder")
        self.assertEqual(len(face["adjacentFaceIds"]), 2)
        self.assertAlmostEqual(face["parameters"]["diameterMm"], 10)
        snapshot["faces"].clear()
        self.assertEqual(len(geometry.snapshot()["faces"]), 3)


class FeatureEngineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        worker_module = Path(__file__).parent / "recognition-worker/node_modules/quickjs-emscripten"
        cls.node = os.environ.get("CAD_FEATURE_TEST_NODE")
        if cls.node is None and (not worker_module.is_dir() or shutil.which("node") is None):
            raise unittest.SkipTest("Install recognition-worker dependencies to run the isolated JS tests")
        cls.node = cls.node or "node"
        cls.geometry = cylinder_context()

    def test_script_and_config_determine_new_feature_matches(self):
        worker = JavaScriptWorker(self.node)
        yes = run_plan(self.geometry, [definition("NEW_DISK_FACE")], worker)
        no = run_plan(self.geometry, [definition("NEW_DISK_FACE", config={"minimum": 80})], worker)
        self.assertEqual(len(yes["features"]), 2)
        self.assertEqual(yes["features"][0]["recognition"]["algorithmVersion"], 1)
        self.assertEqual(no["executions"][0]["status"], "NO_MATCH")

    def test_async_geometry_queries_use_exact_current_model_area(self):
        result = run_plan(self.geometry, [definition("MEASURED_FACE", AREA_SOURCE)], JavaScriptWorker(self.node))
        self.assertEqual(result["executions"][0]["status"], "SUCCESS")
        self.assertAlmostEqual(result["features"][0]["parameters"]["area"], 78.53981633974483, places=12)
        self.assertEqual(self.geometry.compute("faceAreaMm2", ["other-task-face"])["status"], "INVALID_ARGUMENT")


    def test_dependency_and_failure_isolation(self):
        loop = definition("LOOP", "function recognize() { while (true) {} }")
        blocked = definition("BLOCKED", execution={"dependencies": [{"code": "LOOP"}]})
        cyclic = definition("CYCLIC", execution={"dependencies": [{"code": "CYCLIC"}]})
        downstream = definition("DOWNSTREAM", execution={"dependencies": [{"code": "CYCLIC"}]})
        draft = definition("DRAFT", status="DRAFT")
        good = definition("GOOD")
        result = run_plan(self.geometry, [blocked, downstream, loop, cyclic, good, draft], JavaScriptWorker(self.node))
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"LOOP": "TIMEOUT", "GOOD": "SUCCESS", "CYCLIC": "DEPENDENCY_CYCLE",
                          "BLOCKED": "SKIPPED_DEPENDENCY", "DOWNSTREAM": "SKIPPED_DEPENDENCY",
                          "DRAFT": "NOT_PUBLISHED"})

    def test_drafts_have_a_separate_trial_entry_point(self):
        draft = definition("DRAFT", status="DRAFT")
        self.assertEqual(len(run_plan(self.geometry, [draft], JavaScriptWorker(self.node),
                                      trial=True)["features"]), 2)

    def test_release_checks_hold_faces_owned_by_legacy_recognizers(self):
        face_id = next(row["id"] for row in self.geometry.snapshot()["faces"] if row["kind"] == "plane")
        existing = {"OLD_FACE": [{"id": "F099", "faceIds": [face_id]}]}
        result = run_plan(self.geometry, [definition("NEW")], JavaScriptWorker(self.node),
                          legacy_results=existing, protect_legacy_claims=True)
        self.assertTrue(result["reviewRequired"])
        self.assertTrue(all(face_id not in row["faceIds"] for row in result["features"]))
        self.assertEqual(result["conflicts"][0]["otherId"], "F099")

    def test_worker_rejects_unsupported_source_and_invalid_face_ids(self):
        worker = JavaScriptWorker(self.node)
        bad = definition("BAD", "function recognize() { return process; }")
        invalid = definition("INVALID", SOURCE.replace("[face.id]", "['another-model-face']"))
        result = run_plan(self.geometry, [bad, invalid], worker)
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"BAD": "INVALID_SOURCE", "INVALID": "INVALID_OUTPUT"})

    def test_worker_resource_and_json_limits(self):
        worker = JavaScriptWorker(self.node)
        stack = definition("STACK", "function recognize() { function repeat() { repeat(); } repeat(); }")
        memory = definition("MEMORY", "function recognize() { return new ArrayBuffer(64 * 1024 * 1024); }")
        nonfinite = definition("NONFINITE", SOURCE.replace("face.areaMm2}", "Infinity}"))
        extra = definition("EXTRA", SOURCE.replace("area: face.areaMm2", "area: face.areaMm2, unknown: 1"))
        result = run_plan(self.geometry, [stack, memory, nonfinite, extra], worker)
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"STACK": "RESOURCE_LIMIT", "MEMORY": "RESOURCE_LIMIT",
                          "NONFINITE": "INVALID_OUTPUT", "EXTRA": "INVALID_OUTPUT"})

    def test_composite_uses_only_the_declared_upstream_version(self):
        child = definition("CHILD")
        source = """function recognize(ctx) {
            return {candidates: [{faceRoles: {}, parameters: {},
                                  subFeatureIds: ctx.features('CHILD').map(row => row.id)}]};
        }"""
        composite = definition("COMPOSITE", source, roles=[], outputs=[],
                               execution={"stage": "COMPOSITE", "dependencies": [{"code": "CHILD", "version": 1}]})
        result = run_plan(self.geometry, [composite, child], JavaScriptWorker(self.node))
        children = [row["id"] for row in result["features"] if row["type"] == "child"]
        self.assertEqual(result["features"][-1]["subFeatureIds"], children)

    def test_composite_face_projection_keeps_upstream_scope_and_cannot_reference_unlinked_faces(self):
        child = definition("CHILD")
        source = """function recognize(ctx, config) {
            const children = ctx.features('CHILD');
            const faces = children[0].faceIds;
            return {candidates: [{faceScope: 'REFERENCED_ROLES', faceRoles: {role: faces}, parameters: {},
                subFeatureIds: (config.unlinkFirst ? children.slice(1) : children).map(row => row.id)}]};
        }"""
        roles = [{"key": "role", "acceptedKinds": ["plane"], "minCount": 1, "maxCount": 1, "ownership": "CHILD_REFERENCE"}]
        derived = definition("DERIVED", source, roles=roles, outputs=[],
                             execution={"stage": "COMPOSITE", "dependencies": [{"code": "CHILD"}]})
        worker = JavaScriptWorker(self.node)
        valid = run_plan(self.geometry, [child, derived], worker)
        result = valid["features"][-1]
        self.assertEqual(len(result["subFeatureIds"]), 2)
        self.assertEqual(result["faceIds"], valid["features"][0]["faceIds"])
        invalid = run_plan(self.geometry, [child, {**derived, "config": {"unlinkFirst": True}}], worker)
        self.assertEqual(invalid["executions"][-1]["status"], "INVALID_OUTPUT")
        self.assertTrue(invalid["reviewRequired"])

    def test_explicit_exclusion_and_unresolved_overlap(self):
        a = definition("A", ownership={"excludes": ["B"]})
        b = definition("B")
        c = definition("C")
        worker = JavaScriptWorker(self.node)
        first = run_plan(self.geometry, [b, a], worker)
        self.assertEqual({row["definition"]["code"] for row in first["features"]}, {"A"})
        second = run_plan(self.geometry, [a, c], worker)
        self.assertTrue(second["reviewRequired"])
        self.assertFalse(second["features"])

    def test_later_suppression_invalidates_results_based_on_upstream_faces(self):
        base = definition("A")
        source = """function recognize(ctx) {
            if (!ctx.features('A').length) return {candidates: []};
            return {candidates: ctx.faces('cylinder').map(face => ({
                faceRoles: {surface: [face.id]}, parameters: {area: face.areaMm2}
            }))};
        }"""
        derived = definition("B", source, execution={"dependencies": [{"code": "A"}]},
                             roles=[{"key": "surface", "minCount": 1, "maxCount": 1,
                                     "acceptedKinds": ["cylinder"], "ownership": "PRIMARY"}])
        replacement = definition("C", ownership={"excludes": ["A"]}, execution={"stage": "RESIDUAL"})
        result = run_plan(self.geometry, [base, derived, replacement], JavaScriptWorker(self.node))
        self.assertEqual({row["definition"]["code"] for row in result["features"]}, {"C"})
        self.assertEqual(result["executions"][1]["status"], "DEPENDENCY_CHANGED")

    def test_optional_dependency_cycle_uses_empty_dependency_fallback(self):
        a = definition("A", config={"minimum": 1000},
                       execution={"dependencies": [{"code": "B", "optional": True}]})
        b = definition("B", config={"minimum": 1000},
                       execution={"dependencies": [{"code": "A", "optional": True}]})
        result = run_plan(self.geometry, [a, b], JavaScriptWorker(self.node))
        self.assertEqual([(row["code"], row["status"]) for row in result["executions"]],
                         [("A", "NO_MATCH"), ("B", "NO_MATCH")])

class DockerBoundaryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docker = os.environ.get("CAD_FEATURE_TEST_DOCKER")
        image = os.environ.get("CAD_FEATURE_TEST_IMAGE")
        if not docker or not image:
            raise unittest.SkipTest("Set the trusted Docker path and worker image ID for container tests")
        cls.worker = ContainerWorker(docker, image)

    def test_configured_kernel_boundary_and_exact_geometry(self):
        name = f"cad-recognition-probe-{uuid4().hex}"
        command = self.worker.create_args(name)
        probe = """
const fs = require('node:fs'), os = require('node:os');
let writeError;
try { fs.writeFileSync('/tmp/probe', 'probe'); } catch (e) { writeError = e.code; }
const status = fs.readFileSync('/proc/self/status', 'utf8');
process.stdout.write(JSON.stringify({uid: process.getuid(), interfaces: Object.keys(os.networkInterfaces()),
  writeError, noNewPrivileges: /^NoNewPrivs:\\s+1$/m.test(status),
  emptyCapabilities: /^CapEff:\\s+0+$/m.test(status)}));
"""
        try:
            subprocess.run([*command[:-1], "--entrypoint", "/usr/local/bin/node", command[-1], "-e", probe],
                           capture_output=True, check=True, timeout=10)
            inspected = subprocess.check_output([*self.worker.command, "inspect", name], timeout=10)
            config = json.loads(inspected)[0]
            self.assertEqual(config["Mounts"], [])
            limits = config["HostConfig"]
            self.assertEqual((limits["NetworkMode"], limits["ReadonlyRootfs"], limits["PidsLimit"]),
                             ("none", True, 32))
            self.assertEqual((limits["Memory"], limits["MemorySwap"], limits["NanoCpus"]),
                             (134217728, 134217728, 500000000))
            actual = subprocess.check_output([*self.worker.command, "start", "--attach", name], timeout=10)
            self.assertEqual(json.loads(actual), {"uid": 65532, "interfaces": ["lo"], "writeError": "EROFS",
                                                 "noNewPrivileges": True, "emptyCapabilities": True})
        finally:
            subprocess.run([*self.worker.command, "rm", "--force", name], capture_output=True, timeout=10)
        result = run_plan(cylinder_context(), [definition("DOCKER_FACE", AREA_SOURCE)], self.worker)
        self.assertEqual(result["executions"][0]["status"], "SUCCESS")
        self.assertAlmostEqual(result["features"][0]["parameters"]["area"], 78.53981633974483, places=12)

    def test_parent_deadline_removes_container(self):
        class SleepingWorker(ContainerWorker):
            def create_args(self, name):
                self.test_name = name
                command = super().create_args(name)
                return [*command[:-1], "--entrypoint", "/usr/local/bin/node", command[-1],
                        "-e", "setTimeout(() => {}, 30000)"]

        worker = SleepingWorker(self.worker.command[0], self.worker.image, wall_seconds=2)
        result = run_plan(cylinder_context(), [definition("DEADLINE")], worker)
        self.assertEqual(result["executions"][0]["status"], "TIMEOUT")
        inspect = subprocess.run([*worker.command, "inspect", worker.test_name], capture_output=True, timeout=5)
        self.assertNotEqual(inspect.returncode, 0)

    def test_guest_limits_allow_independent_algorithm_to_finish(self):
        loop = definition("A_LOOP", "function recognize() { while (true) {} }")
        memory = definition("B_MEMORY", "function recognize() { return new ArrayBuffer(64 * 1024 * 1024); }")
        valid = definition("C_VALID")
        result = run_plan(cylinder_context(), [loop, memory, valid], self.worker)
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"A_LOOP": "TIMEOUT", "B_MEMORY": "RESOURCE_LIMIT", "C_VALID": "SUCCESS"})
        self.assertEqual(len(result["features"]), 2)
