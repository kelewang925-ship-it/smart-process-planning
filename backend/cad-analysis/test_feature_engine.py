import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
from queue import Queue
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Event
from time import perf_counter
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from urllib.parse import quote
from uuid import uuid4

import cadquery as cq

from analyze import describe_faces, shaft_profile
from container_slots import ContainerSlots
from feature_engine import ContainerSessionWorker, ContainerWorker, GeometryContext, JavaScriptWorker, run_plan
from shaft_edges import edge_owners
from topology import SharedEdges


SOURCE = """function recognize(ctx, config) {
  return {candidates: ctx.faces("plane").filter(face => face.areaMm2 >= config.minimum).map(face => ({
    faceRoles: {surface: [face.id]}, parameters: {area: face.areaMm2}
  }))};
}"""

EMPTY_SOURCE = """function recognize() {
  return {candidates: []};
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


def cylinder_context(radius=5):
    solid = cq.Workplane("XY").circle(radius).extrude(40).val()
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

    def test_guest_reads_deeply_frozen_snapshot_views(self):
        source = """function recognize(ctx, config) {
            const faces = ctx.faces('plane');
            const face = ctx.face(faces[0].id);
            const hints = ctx.nativeHints();
            const views = [faces, face, face.parameters, ctx.edges(), ctx.adjacentFaces(face.id),
                           ctx.originalFaceIds(face.id), hints, hints.policy, config, config.nested];
            if (faces[0] !== face || !views.every(Object.isFrozen) || typeof input !== 'undefined') {
                return {unexpected: true};
            }
            return {candidates: []};
        }"""
        plan = [definition("FROZEN_VIEWS", source, config={"nested": {"label": 'Unicode "面"'}})]
        result = run_plan(self.geometry, plan, JavaScriptWorker(self.node))
        self.assertEqual(result["executions"][0]["status"], "NO_MATCH")

    def test_worker_replies_to_each_complete_frame_in_one_pipe_write(self):
        frames = b'{"op":"init","geometry":{}}\n{"op":"init","geometry":{}}\n'
        worker = JavaScriptWorker(self.node)
        result = worker.run_process(frames, worker.wall_seconds)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([json.loads(line) for line in result.stdout.splitlines()], [{"status": "READY"}] * 2)

    def test_worker_traces_resource_stages_to_stderr_only(self):
        worker = JavaScriptWorker(self.node)
        command, options = worker._local_launch()
        options["env"]["CAD_WORKER_TRACE"] = "1"
        result = subprocess.run(command, **options, input=b'{"op":"init","geometry":{}}\n',
                                capture_output=True, timeout=worker.wall_seconds, check=True)
        self.assertEqual(json.loads(result.stdout), {"status": "READY"})
        events = [json.loads(line) for line in result.stderr.splitlines()]
        self.assertEqual([event["stage"] for event in events], ["worker_boot", "snapshot_ready", "worker_exit"])
        for event in events:
            self.assertTrue({"processCpuUs", "threadCpuUs", "wallMs", "rssBytes", "delta"} <= event.keys())

    def test_script_and_config_determine_new_feature_matches(self):
        worker = JavaScriptWorker(self.node)
        yes = run_plan(self.geometry, [definition("NEW_DISK_FACE")], worker)
        no = run_plan(self.geometry, [definition("NEW_DISK_FACE", config={"minimum": 80})], worker)
        self.assertEqual(len(yes["features"]), 2)
        self.assertEqual(yes["features"][0]["recognition"]["algorithmVersion"], 1)
        self.assertEqual(no["executions"][0]["status"], "NO_MATCH")

    def test_async_geometry_queries_use_exact_current_model_area(self):
        with patch("feature_engine.subprocess.Popen", wraps=subprocess.Popen) as launch:
            result = run_plan(self.geometry, [definition("MEASURED_FACE", AREA_SOURCE)], JavaScriptWorker(self.node))
        self.assertEqual(launch.call_count, 1)
        self.assertEqual(result["executions"][0]["status"], "SUCCESS", result["executions"])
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

    def test_accepted_cutover_releases_the_retired_legacy_claims(self):
        face_id = next(row["id"] for row in self.geometry.snapshot()["faces"] if row["kind"] == "plane")
        existing = {"OLD_FACE": [{"id": "F099", "faceIds": [face_id]}]}
        result = run_plan(self.geometry, [definition("OLD_FACE")], JavaScriptWorker(self.node),
                          legacy_results=existing, protect_legacy_claims=True,
                          retired_codes=("OLD_FACE",))
        self.assertFalse(result["reviewRequired"], result["executions"])
        self.assertEqual(result["conflicts"], [])
        self.assertIn(face_id, {face for row in result["features"] for face in row["faceIds"]})

    def test_retired_legacy_dependency_is_reported_instead_of_silently_dropped(self):
        parent = definition("PARENT", execution={"dependencies": [{"code": "OLD_FACE", "implementation": "legacy"}]})
        result = run_plan(self.geometry, [parent], JavaScriptWorker(self.node),
                          legacy_results={"OLD_FACE": [{"id": "F099", "faceIds": ["S001-F000001"]}]},
                          retired_codes=("OLD_FACE",))
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"PARENT": "SKIPPED_DEPENDENCY"})
        self.assertEqual(result["executions"][0]["dependencies"], ["OLD_FACE"])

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

    def test_guest_cpu_budget_does_not_count_host_descheduling(self):
        # Advance the host worker's wall clock, independently of both its CPU
        # usage and the parent process deadline. The real QuickJS VM still
        # executes the same sources and applies its real resource limits.
        preload = quote("""
            let wallMilliseconds = 0;
            Object.defineProperty(performance, 'now', {
                value: () => (wallMilliseconds += 250)
            });
            if (typeof process.threadCpuUsage === 'function') {
                Object.defineProperty(process, 'cpuUsage', {
                    value: start => ({user: start ? 1000000 : 0, system: 0})
                });
            }
        """)

        class DescheduledWorker(JavaScriptWorker):
            def run_process(self, request, timeout):
                worker = Path(__file__).parent / "recognition-worker"
                return subprocess.run([self.node, "--max-old-space-size=64", "--import",
                                       f"data:text/javascript,{preload}", str(worker / "worker.mjs")],
                                      input=request, capture_output=True, timeout=timeout, cwd=worker)

        face_id = next(row["id"] for row in self.geometry.snapshot()["faces"] if row["kind"] == "plane")
        result = run_plan(
            self.geometry,
            [definition("OWNED"), definition("EXCLUDED", config={"minimum": 80}),
             definition("MEMORY", "function recognize() { return new ArrayBuffer(64 * 1024 * 1024); }"),
             definition("NONFINITE", SOURCE.replace("face.areaMm2}", "Infinity}"))],
            DescheduledWorker(self.node), protect_legacy_claims=True,
            legacy_results={"OLD_FACE": [{"id": "F099", "faceIds": [face_id]}]},
        )
        statuses = {row["code"]: row["status"] for row in result["executions"]}
        self.assertEqual(statuses["EXCLUDED"], "NO_MATCH", statuses)
        self.assertEqual(statuses["MEMORY"], "RESOURCE_LIMIT", statuses)
        self.assertEqual(statuses["NONFINITE"], "INVALID_OUTPUT", statuses)
        self.assertTrue(result["reviewRequired"])
        self.assertTrue(all(face_id not in row["faceIds"] for row in result["features"]))
        self.assertEqual(result["conflicts"][0]["otherId"], "F099")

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
        self.assertTrue(result["features"], result["executions"])
        self.assertEqual(result["features"][-1]["subFeatureIds"], children, result["executions"])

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

class LocalWorkerTransportTest(unittest.TestCase):
    def test_process_wait_timeout_leaves_client_for_a_later_cleanup_attempt(self):
        worker = JavaScriptWorker(str(Path("node").resolve()))
        worker._local_process = client = Mock()
        client.poll.return_value = None
        client.wait.side_effect = [subprocess.TimeoutExpired("node", 5), 0]
        self.assertFalse(worker.close())
        self.assertIs(worker._local_process, client)
        client.stdin.close.assert_not_called()
        self.assertTrue(worker.close())
        self.assertIsNone(worker._local_process)
        client.stdin.close.assert_called_once()


class ContainerSessionStartupTest(unittest.TestCase):
    def test_reused_session_does_not_charge_the_previous_launch(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        with (patch.object(worker, "_alive", side_effect=[False, True]),
              patch.object(worker, "_start", side_effect=OSError()),
              patch.object(worker, "_call", return_value={"id": 1, "status": "TIMEOUT"})):
            self.assertEqual(worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)[0], "ENGINE_UNAVAILABLE")
            self.assertEqual(worker.execution_info["workerPhase"], "STARTUP")
            self.assertEqual(worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)[0], "TIMEOUT")
            self.assertEqual(worker.execution_info, {"workerPhase": "RUN", "startupMs": 0})

    def test_published_wasm_startup_failure_never_submits_source(self):
        from feature_engine import PublishedWasmWorker, PUBLISHED_WASM_IMAGE

        worker = PublishedWasmWorker(str(Path("docker").resolve()), PUBLISHED_WASM_IMAGE)
        for error, expected in [(OSError(), "ENGINE_UNAVAILABLE"), (subprocess.TimeoutExpired("docker", 45), "TIMEOUT")]:
            with patch.object(worker, "_start", side_effect=error), patch.object(worker, "_call") as call:
                self.assertEqual(worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)[0], expected)
                self.assertEqual(worker.execution_info["workerPhase"], "STARTUP")
                call.assert_not_called()

    def test_published_wasm_starts_fresh_without_retrying_guest_timeouts(self):
        from feature_engine import PublishedWasmWorker, PUBLISHED_WASM_IMAGE

        worker = PublishedWasmWorker(str(Path("docker").resolve()), PUBLISHED_WASM_IMAGE)
        geometry = {}
        with (patch.object(worker, "_start") as start,
              patch.object(worker, "_alive", return_value=True),
              patch.object(worker, "_call", side_effect=[
                  {"id": 1, "status": "TIMEOUT"}, {"id": 2, "status": "OK"}]) as call):
            for status in ("TIMEOUT", "OK"):
                self.assertEqual(worker.execute(EMPTY_SOURCE, geometry, {}, {}, compute=None)[0], status)
            self.assertEqual(start.call_count, 2)
            self.assertEqual(call.call_count, 2)
        self.assertIn("cpu=2:3", worker.container_args("test"))
        self.assertIn("128m", worker.container_args("test"))

    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, {"CAD_FEATURE_SLOT_DIR": directory}))

    def test_overlong_stdout_is_rejected_without_reading_the_whole_line(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        stream = BytesIO(b"x" * (1024 * 1024) + b"\n")
        worker._queue = Queue(maxsize=2)
        worker._pump(stream, worker._queue, worker._stdout_failed)
        self.assertEqual(worker._read(0.1), {"status": "ENGINE_ERROR"})
        self.assertLess(stream.tell(), 1024 * 1024)

    def test_single_use_container_bounds_its_response_frame(self):
        worker = ContainerWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        self.assertEqual(worker.identity, f"docker/{worker.image}")
        stream = Mock(wraps=BytesIO(b"x" * (1024 * 1024) + b"\n"))
        client = Mock(stdout=stream, stdin=BytesIO())
        client.poll.return_value = 0
        with patch("feature_engine.subprocess.Popen", return_value=client):
            outcome = worker._one_shot("cad-recognition-probe", b"{}\n", perf_counter() + 3)
        self.assertNotEqual(outcome.returncode, 0)
        self.assertEqual(outcome.stdout, b"")
        self.assertLess(stream.readline.call_args.args[0], 1024 * 1024)
        stream.read.assert_not_called()

    def test_cleanup_failure_retains_slot_until_removal_is_confirmed(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        worker._slots = ContainerSlots(count=1)
        name = f"cad-recognition-{uuid4().hex}"
        worker._lease = worker._slots.acquire(0, worker._recover_slot)
        worker._lease.reserve(name, confirmed=True)
        container_id = "b" * 64
        with patch("feature_engine.subprocess.run", side_effect=[
            subprocess.CompletedProcess([], 1, stderr=b"daemon unavailable"),
            subprocess.CompletedProcess([], 0, stdout=f"{container_id} {name}".encode("ascii")),
            subprocess.CompletedProcess([], 0),
        ]) as docker:
            self.assertFalse(worker._stop())
            self.assertTrue(worker.cleanup_failed)
            self.assertIsNone(worker._slots.acquire(0, worker._recover_slot))
            with worker._slots.acquire(1, worker._recover_slot) as recovered:
                self.assertIsNone(recovered.read())
        self.assertEqual([call.args[0][-1] for call in docker.call_args_list], [name, name, container_id])

    def test_timeout_before_docker_create_ack_does_not_release_a_missing_name(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        worker._slots = ContainerSlots(count=1)
        missing = subprocess.CompletedProcess([], 1, stderr=b"No such container")
        with patch.object(worker, "_await_pending_cleanup", return_value=False), patch("feature_engine.subprocess.run", side_effect=[
            subprocess.TimeoutExpired("docker create", 1), missing, missing,
        ]) as docker:
            status, _ = worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)
            self.assertEqual(status, "TIMEOUT")
            self.assertTrue(worker.cleanup_failed)
            self.assertIsNone(worker._slots.acquire(0.01, worker._recover_slot, wait=False))
        self.assertEqual([call.args[0][-1] for call in docker.call_args_list[1:]], [worker.last_name])

    def test_pending_cleanup_retries_within_one_cleanup_budget(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        name = f"cad-recognition-{uuid4().hex}"
        with patch.object(worker, "_recover_slot", side_effect=[False, True]) as recover, patch("feature_engine.sleep"):
            self.assertTrue(worker._await_pending_cleanup(name, 1))
        self.assertEqual(recover.call_count, 2)
        for call in recover.call_args_list:
            self.assertEqual(call.args[:2], (name, False))
            self.assertGreater(call.args[2], 0)
            self.assertLessEqual(call.args[2], 1)

    def test_missing_daemon_socket_does_not_quarantine_an_unsubmitted_create(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        worker._slots = ContainerSlots(count=1)
        message = (f"failed to connect to the docker API at {worker.command[-1]}; "
                   "check if the path is correct and if the daemon is running: "
                   "open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.\n")
        with patch("feature_engine.subprocess.run", return_value=subprocess.CompletedProcess([], 1,
                   stderr=message.encode("ascii"))) as docker:
            self.assertEqual(worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)[0], "ENGINE_UNAVAILABLE")
            self.assertFalse(worker.cleanup_failed)
            docker.assert_called_once()
        with worker._slots.acquire(0, worker._recover_slot) as lease:
            self.assertIsNone(lease.read())

    def test_recovery_does_not_remove_a_container_with_the_wrong_owner_label(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64)
        name = f"cad-recognition-{uuid4().hex}"
        inspected = subprocess.CompletedProcess([], 0, stdout=b"b" * 64 + b" another-owner")
        with patch("feature_engine.subprocess.run", return_value=inspected) as docker:
            self.assertFalse(worker._recover_slot(name, True, 1))
            docker.assert_called_once()

    def test_blocked_container_stdin_times_out_and_terminates_client(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64,
                                        wall_seconds=0.1)
        release_pipe = Event()
        worker._process = process = Mock()
        worker._geometry = geometry = {}
        process.stdin.write.side_effect = lambda _data: release_pipe.wait(2)
        process.kill.side_effect = release_pipe.set
        process.poll.return_value = None
        try:
            status, _ = worker.execute(EMPTY_SOURCE, geometry, {}, {}, compute=None)
            self.assertEqual(status, "TIMEOUT")
            process.kill.assert_called_once()
        finally:
            release_pipe.set()

    def test_handshake_spends_the_same_deadline_as_the_algorithm(self):
        worker = ContainerSessionWorker(str(Path("docker").resolve()), "sha256:" + "a" * 64,
                                        wall_seconds=1)
        elapsed = 0.0

        def handshake(*_args):
            nonlocal elapsed
            elapsed = 1.1

        with (
            patch("feature_engine.perf_counter", side_effect=lambda: elapsed),
            patch.object(worker, "_start", side_effect=handshake),
            patch.object(worker, "_call", return_value={"id": 1, "status": "OK"}) as call,
        ):
            status, _ = worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)
        self.assertEqual(status, "TIMEOUT")
        call.assert_not_called()

    def test_launch_timeout_cleans_up_the_reserved_container_name(self):
        docker = str(Path("docker").resolve())
        worker = ContainerSessionWorker(docker, "sha256:" + "a" * 64)
        created = []
        removed = []
        process = Mock(stdin=BytesIO(), stdout=BytesIO())

        def launch(command, **_options):
            self.assertEqual(command[len(worker.command)], "start")
            self.assertEqual(command[-1], created[0])
            return process

        def docker_call(command, **_options):
            if command[len(worker.command)] == "create":
                created.append(command[command.index("--name") + 1])
            else:
                removed.append(command[-1])
            return subprocess.CompletedProcess(command, 0)

        with (
            patch("feature_engine.subprocess.Popen", side_effect=launch),
            patch("feature_engine.subprocess.run", side_effect=docker_call),
            patch("feature_engine.Thread"),
            patch.object(worker, "_write"),
            patch.object(worker, "_read", return_value=None),
        ):
            status, _ = worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)
        self.assertEqual(status, "TIMEOUT")
        self.assertEqual(len(created), 1)
        self.assertEqual(removed, created)
        self.assertIsNone(worker._lease)
        process.wait.assert_called_once()


class DockerBoundaryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docker = os.environ.get("CAD_FEATURE_TEST_DOCKER")
        image = os.environ.get("CAD_FEATURE_TEST_IMAGE")
        if not docker or not image:
            raise unittest.SkipTest("Set the trusted Docker path and worker image ID for container tests")
        cls.docker, cls.image = docker, image
        cls.worker = ContainerWorker(docker, image)

    def test_planar_convexity_is_available_via_shared_edges(self):
        blank = cq.Solid.makeBox(10, 10, 10)
        part = blank.cut(cq.Solid.makeBox(5, 5, 10, cq.Vector(5, 5, 0))).Solids()[0]
        faces = part.Faces()
        topology = SharedEdges(faces, solid=part)
        geometry, primitives = describe_faces(faces, part)
        context = GeometryContext(geometry, primitives, topology, None, {}, [], [], edge_normal_facts=True)
        source = """function recognize(ctx) {
            const concave = ctx.edges().filter(edge => edge.convexityAtMidpoint === 'concave');
            if (concave.length !== 1) return {candidates: []};
            const edge = concave[0];
            const joint = ctx.sharedEdges(edge.faceIds[0], edge.faceIds[1]);
            if (!joint.some(item => item.id === edge.id && item.convexityAtMidpoint === 'concave')) {
                return {candidates: []};
            }
            return {candidates: [{faceRoles: {surface: [edge.faceIds[0]]}, parameters: {angle: edge.normalAngleDeg}}]};
        }"""
        output = [{"key": "angle", "type": "number", "unit": "deg", "required": True}]
        result = run_plan(context, [definition("CONCAVE_EDGE", source, outputs=output)], self.worker)
        self.assertEqual(result["executions"][0]["status"], "SUCCESS")
        self.assertEqual(result["features"][0]["parameters"]["angle"], 90)

    def test_real_docker_recovers_a_container_registered_after_timeout(self):
        worker = ContainerSessionWorker(self.docker, self.image)
        directory = self.enterContext(TemporaryDirectory())
        worker._slots = ContainerSlots(Path(directory), count=1)
        real_run = subprocess.run
        late_create = []

        def defer_create(command, **options):
            if command[len(worker.command)] == "create":
                late_create.append(command)
                raise subprocess.TimeoutExpired(command, options["timeout"])
            return real_run(command, **options)

        with patch.object(worker, "_await_pending_cleanup", return_value=False), patch(
            "feature_engine.subprocess.run", side_effect=defer_create,
        ):
            self.assertEqual(worker.execute(EMPTY_SOURCE, {}, {}, {}, compute=None)[0], "TIMEOUT")
        self.assertTrue(worker.cleanup_failed)
        self.assertIsNone(worker._slots.acquire(0.1, worker._recover_slot))
        self.assertEqual(len(late_create), 1)
        try:
            real_run(late_create[0], capture_output=True, timeout=15, check=True)
            with worker._slots.acquire(5, worker._recover_slot) as lease:
                self.assertIsNone(lease.read())
            inspect = real_run([*worker.command, "container", "inspect", worker.last_name], capture_output=True, timeout=5)
            self.assertNotEqual(inspect.returncode, 0)
        finally:
            real_run([*worker.command, "rm", "--force", worker.last_name], capture_output=True, timeout=5)

    def test_configured_kernel_boundary_and_exact_geometry(self):
        name = f"cad-recognition-probe-{uuid4().hex}"
        command = self.worker.create_args(name)
        probe = """
id -u
for interface in /sys/class/net/*; do basename "$interface"; done
awk '/^NoNewPrivs:/ {priv = $2} /^CapEff:/ {cap = $2} END {print priv; print cap}' /proc/self/status
{ printf probe > /tmp/probe; } 2>&1
"""
        try:
            subprocess.run([*command[:-1], "--entrypoint", "/bin/sh", command[-1], "-c", probe + "\nexit 0"],
                           capture_output=True, check=True, timeout=10)
            inspected = subprocess.check_output([*self.worker.command, "inspect", name], timeout=10)
            config = json.loads(inspected)[0]
            self.assertEqual(config["Mounts"], [])
            limits = config["HostConfig"]
            self.assertEqual((limits["NetworkMode"], limits["ReadonlyRootfs"], limits["PidsLimit"]),
                             ("none", True, 32))
            self.assertEqual((limits["Memory"], limits["MemorySwap"], limits["NanoCpus"]),
                             (134217728, 134217728, 500000000))
            execution = subprocess.run([*self.worker.command, "start", "--attach", name], capture_output=True,
                                       check=True, timeout=10, text=True)
            uid, interface, no_new_privileges, capabilities, write_error = execution.stdout.strip().splitlines()
            self.assertEqual((uid, interface, no_new_privileges), ("65532", "lo", "1"))
            self.assertEqual(int(capabilities, 16), 0)
            self.assertIn("Read-only file system", write_error)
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
                return [*command[:-1], "--entrypoint", "/bin/sleep", command[-1], "30"]

        worker = SleepingWorker(self.worker.command[0], self.worker.image, wall_seconds=2)
        result = run_plan(cylinder_context(), [definition("DEADLINE")], worker)
        self.assertEqual(result["executions"][0]["status"], "TIMEOUT")
        inspect = subprocess.run([*worker.command, "inspect", worker.test_name], capture_output=True, timeout=5)
        self.assertNotEqual(inspect.returncode, 0)

    def test_one_container_serves_every_algorithm_of_a_plan(self):
        worker = ContainerSessionWorker(self.docker, self.image)
        try:
            plan = [definition("FIRST", EMPTY_SOURCE), definition("SECOND", EMPTY_SOURCE),
                    definition("THIRD", EMPTY_SOURCE)]
            result = run_plan(cylinder_context(), plan, worker)
            self.assertEqual([row["status"] for row in result["executions"]], ["NO_MATCH"] * 3)
            self.assertEqual(worker.starts, 1)
            self.assertEqual(worker.requests, 3)
        finally:
            worker.close()
        self.assertIsNone(worker._process)

    def test_guest_timeout_keeps_the_container_for_the_next_algorithm(self):
        loop = definition("A_LOOP", "function recognize() { while (true) {} }")
        valid = definition("B_VALID")
        worker = ContainerSessionWorker(self.docker, self.image, wall_seconds=6)
        try:
            result = run_plan(cylinder_context(), [loop, valid], worker)
            self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                             {"A_LOOP": "TIMEOUT", "B_VALID": "SUCCESS"})
            self.assertEqual(worker.starts, 1)
        finally:
            worker.close()

    def test_a_different_snapshot_is_never_answered_from_the_cached_geometry(self):
        worker = ContainerSessionWorker(self.docker, self.image)
        try:
            self.assertEqual(run_plan(cylinder_context(5), [definition("SHARED")], worker)["executions"][0]["status"],
                             "SUCCESS")
            self.assertEqual(worker.starts, 1)
            second = run_plan(cylinder_context(7), [definition("SHARED")], worker)
            self.assertEqual(second["executions"][0]["status"], "SUCCESS")
            self.assertAlmostEqual(second["features"][0]["parameters"]["area"], 3.141592653589793 * 49, places=6)
            self.assertEqual(worker.starts, 2)
        finally:
            worker.close()

    def test_session_cleanup_removes_its_container(self):
        worker = ContainerSessionWorker(self.docker, self.image)
        run_plan(cylinder_context(), [definition("ONLY")], worker)
        name = worker.last_name
        self.assertTrue(name)
        worker.close()
        inspect = subprocess.run([*worker.command, "inspect", name], capture_output=True, timeout=5)
        self.assertNotEqual(inspect.returncode, 0)

    def test_guest_limits_allow_independent_algorithm_to_finish(self):
        loop = definition("A_LOOP", "function recognize() { while (true) {} }")
        memory = definition("B_MEMORY", "function recognize() { return new ArrayBuffer(64 * 1024 * 1024); }")
        valid = definition("C_VALID")
        result = run_plan(cylinder_context(), [loop, memory, valid], self.worker)
        self.assertEqual({row["code"]: row["status"] for row in result["executions"]},
                         {"A_LOOP": "TIMEOUT", "B_MEMORY": "RESOURCE_LIMIT", "C_VALID": "SUCCESS"})
        self.assertEqual(len(result["features"]), 2)


class CutoverPlanTest(unittest.TestCase):
    def test_published_plan_reuses_a_prefetched_no_match_without_another_worker_request(self):
        from published_recognition import published_recognition

        image = "sha256:" + "a" * 64
        row = {**definition("OLD_FACE", EMPTY_SOURCE), "runtimeId": image,
               "migration": {"legacyCode": "OLD_FACE", "cutover": True, "acceptanceId": "A-1"}}
        worker = Mock(identity=f"docker/{image}", cleanup_failed=False)
        worker.close.return_value = True
        worker.execute.return_value = ("OK", {"candidates": []})
        with (
            TemporaryDirectory() as directory,
            patch.dict(os.environ, {"CAD_FEATURE_DOCKER": "mock", "CAD_FEATURE_IMAGE": image}),
            patch("published_recognition.ContainerSessionWorker", return_value=worker),
        ):
            folder = Path(directory)
            (folder / "published-feature-plan.json").write_text(json.dumps([row]), encoding="utf-8")
            operation = published_recognition(folder)
            context = cylinder_context()
            legacy = SimpleNamespace(primitive_count=0, matches=[], results_by_code={})
            operation.prefetch(context, legacy)
            result = operation(context, "model", legacy)

        self.assertEqual(result["executions"][0]["status"], "NO_MATCH")
        self.assertTrue(result["executions"][0]["prefetched"])
        self.assertEqual(worker.execute.call_count, 1)

    def test_prefetched_geometry_digest_must_match_before_the_worker_opens(self):
        worker = Mock()
        with self.assertRaisesRegex(ValueError, "PREFETCH_SNAPSHOT_MISMATCH"):
            run_plan(cylinder_context(), [definition("SHARED")], worker,
                     precomputed={"SHARED": []}, precomputed_snapshot_id="0" * 64)
        worker.open.assert_not_called()

    def test_cutover_requires_a_recorded_acceptance(self):
        from published_recognition import cutover_codes

        with self.assertRaises(ValueError):
            cutover_codes([{"code": "OLD_FACE", "migration": {"cutover": True}}])
        with self.assertRaises(ValueError):
            cutover_codes([{"code": "OLD_FACE", "migration": {"cutover": True, "acceptanceId": ""}}])
        self.assertEqual(cutover_codes([{"code": "OLD_FACE", "migration": {"cutover": True,
                                                                          "acceptanceId": "A-1"}}]).keys(),
                         {"OLD_FACE"})
        self.assertEqual(cutover_codes([{"code": "OLD_FACE", "migration": {"cutover": False}}]), {})
        self.assertEqual(cutover_codes([{"code": "OLD_FACE"}]), {})

    def test_prefetch_failure_keeps_the_review_gate_closed(self):
        from published_recognition import merge_prefetch

        plan = {"reviewRequired": False, "executions": [{"code": "A", "status": "SUCCESS"}]}
        merge_prefetch(plan, {"A": {"code": "A", "status": "TIMEOUT"}})
        self.assertEqual(plan["executions"], [{"code": "A", "status": "TIMEOUT", "prefetched": True}])
        self.assertTrue(plan["reviewRequired"])

    def test_prefetch_success_does_not_raise_the_review_gate(self):
        from published_recognition import merge_prefetch

        plan = {"reviewRequired": False, "executions": [{"code": "A", "status": "SUCCESS"}]}
        merge_prefetch(plan, {"A": {"code": "A", "status": "NO_MATCH"}})
        self.assertEqual(plan["executions"], [{"code": "A", "status": "NO_MATCH", "prefetched": True}])
        self.assertFalse(plan["reviewRequired"])

    def test_prefetch_cleanup_failure_survives_a_successful_published_pass(self):
        from published_recognition import merge_prefetch

        plan = {"reviewRequired": False, "executions": [{"code": "A", "status": "SUCCESS"}]}
        merge_prefetch(plan, {"A": {"code": "A", "status": "NO_MATCH"}}, cleanup_failed=True)
        self.assertTrue(plan["cleanupFailed"])
        self.assertTrue(plan["reviewRequired"])

    def test_legacy_recognition_skips_retired_codes(self):
        from legacy_recognition import LegacyRecognition

        legacy = LegacyRecognition({"OLD_FACE": {"roles": [], "outputs": []}, "OTHER": {"roles": [], "outputs": []}},
                                   0, retired_codes=("OLD_FACE",))
        legacy.recognize("OLD_FACE", lambda settings, skipped: [])
        legacy.recognize("OTHER", lambda settings, skipped: [{"id": "F1", "faceIds": [], "definition": {}}])
        self.assertEqual(legacy.retired_skipped, {"OLD_FACE"})
        self.assertEqual(list(legacy.results_by_code), ["OTHER"])
