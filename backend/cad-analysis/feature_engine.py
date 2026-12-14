"""Geometry snapshot and isolated JavaScript recognition for controlled trials."""
from collections import defaultdict
from copy import deepcopy
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from queue import Empty, Full, Queue
from threading import Event, Thread
from time import perf_counter, sleep, time_ns
from uuid import uuid4

from cadquery import Vector
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface

from container_slots import ContainerSlots
from shaft_edges import coaxial_arc


API_VERSION = "1.0"
STAGES = ("SPECIALIZED", "BASE", "RESIDUAL", "COMPOSITE")
# Execution states that mean "the algorithm ran and produced a trustworthy answer".
COMPLETE_STATES = frozenset({"SUCCESS", "NO_MATCH", "NOT_APPLICABLE", "DISABLED", "EVIDENCE_REQUIRED", "NOT_PUBLISHED"})
LIMIT_INPUT = 4 * 1024 * 1024
LIMIT_RESPONSE_FRAME = 256 * 1024 + 128
LIMIT_ALGORITHMS = 32
LIMIT_SOURCE = 64 * 1024
LIMIT_CANDIDATES = 256
MAX_GEOMETRY_CALLS = 32
MAX_GEOMETRY_PASSES = 4
MAX_JOB_MEASUREMENTS = 128
OWNER_LABEL = "com.smart-process-planning.recognition-owner"
SAFE_KEY = re.compile(r"[a-zA-Z][a-zA-Z0-9_]{0,79}\Z")
SAFE_CODE = re.compile(r"[A-Z][A-Z0-9_]{0,79}\Z")
SAFE_TYPE = re.compile(r"[a-z][a-z0-9_]{0,79}\Z")
RESERVED_KEYS = {"constructor", "prototype", "toJSON"}
logger = logging.getLogger(__name__)


def json_data(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True,
                      separators=(",", ":")).encode("ascii")


def sha256(value):
    return hashlib.sha256(value).hexdigest()


class GeometryContext:
    def __init__(self, geometry, primitives, topology, profile, cavities, rounds, annotations, native_hints=None,
                 *, edge_normal_facts=False):
        primitive_by_face = {face: row for row in primitives for face in row["faceIds"]}
        self.face_kinds = {row["id"]: row["kind"] for row in geometry}
        self._faces = topology.faces
        self._measurements = {}
        self.computation_calls = 0
        faces = []
        direction = Vector(*profile["axis"]) if profile else None
        origin = Vector(*profile["originMm"]) if profile else None
        for row in geometry:
            face_id = row["id"]
            primitive = primitive_by_face.get(face_id, {})
            kind = primitive.get("type")
            side = {"external_cylinder": "EXTERIOR", "through_hole": "INTERIOR",
                    "blind_hole": "INTERIOR", "hole_candidate": "INTERIOR"}.get(kind)
            face = self._faces[face_id]
            detail = {"centerMm": face.Center().toTuple()} if row["kind"] in ("plane", "cylinder") else {}
            if row["kind"] == "plane":
                detail["singleClosedWire"] = len(face.Wires()) == 1 and face.outerWire().IsClosed()
            if profile:
                stations = [(vertex.Center() - origin).dot(direction) for vertex in face.Vertices()]
                if stations:
                    detail["axialVertexRangeMm"] = [min(stations), max(stations)]
                if row["kind"] in ("cone", "torus") and stations:
                    surface = BRepAdaptor_Surface(face.wrapped)
                    if row["kind"] == "torus":
                        shape = surface.Torus()
                        point = shape.Location()
                        dimensions = [shape.MajorRadius(), shape.MinorRadius()]
                    else:
                        shape = surface.Cone()
                        point = shape.Apex()
                        dimensions = [abs(shape.SemiAngle())]
                    offset = Vector(*point.Coord()) - origin
                    station = offset.dot(direction)
                    if ((offset - direction * station).Length <= 1e-5
                            and abs(direction.dot(Vector(*shape.Axis().Direction().Coord()))) >= 1 - 1e-8):
                        detail["coaxialSignature"] = [station, *dimensions, *detail["axialVertexRangeMm"]]
                        if row["kind"] == "torus":
                            detail["coaxialTorus"] = {"stationMm": station, "majorRadiusMm": dimensions[0],
                                                      "minorRadiusMm": dimensions[1]}
            faces.append({**row, **detail, "parameters": primitive.get("parameters", {}),
                          "originalFaceIds": primitive.get("faceIds", [face_id]),
                          "edgeIds": sorted(topology.by_face.get(face_id, ())),
                          "adjacentFaceIds": sorted(topology.adjacent([face_id])),
                          "materialSide": {"status": "KNOWN", "value": side} if side else {"status": "UNKNOWN"}})
        axis = {"status": "KNOWN", "value": {"direction": profile["axis"], "origin": profile["originMm"]}} if profile else {
            "status": "UNKNOWN"}
        edges = topology.export()
        if profile:
            cylinder_origins = {}
            for face_id, primitive in primitive_by_face.items():
                params = primitive["parameters"]
                if primitive["type"] != "external_cylinder" or "centerMm" not in params:
                    continue
                delta = Vector(*params["centerMm"]) - origin
                radial = delta - direction * delta.dot(direction)
                if radial.Length > 1e-5 and abs(Vector(*params["axis"]).dot(direction)) >= 1 - 1e-8:
                    cylinder_origins[face_id] = origin + radial
            for edge in edges:
                edge_shape = topology.edges[edge["id"]][0]
                # Any slot end or mouth check needs the mid-point of the boundary edge (the apex of a
                # circular end) and the measured arc, so they are exposed as plain geometry facts.
                edge["midPointMm"] = edge_shape.positionAt(0.5).toTuple()
                edge["endPointsMm"] = [edge_shape.positionAt(t).toTuple() for t in (0, 1)]
                edge["lengthMm"] = edge_shape.Length()
                if edge["curve"] == "circle":
                    edge["circleCenterMm"] = tuple(BRepAdaptor_Curve(edge_shape.wrapped).Circle().Location().Coord())
                arc = coaxial_arc(edge_shape, origin, direction)
                if arc is not None:
                    edge["coaxialArc"] = {"stationMm": arc[0], "radiusMm": arc[1], "sweepRad": arc[2]}
                    if len(edge["faceIds"]) == 2 and any(self.face_kinds[face] == "torus" for face in edge["faceIds"]):
                        left, right = edge["faceIds"]
                        point = edge_shape.positionAt(0.5)
                        edge["normalAlignment"] = abs(self._faces[left].normalAt(point).dot(self._faces[right].normalAt(point)))
                cylinder_arcs = {}
                if edge["curve"] in ("circle", "bspline"):
                    for face_id in edge["faceIds"]:
                        if face_id in cylinder_origins and (local := coaxial_arc(edge_shape, cylinder_origins[face_id], direction)):
                            cylinder_arcs[face_id] = {"stationMm": local[0], "radiusMm": local[1], "sweepRad": local[2]}
                if cylinder_arcs:
                    edge["cylinderArcs"] = cylinder_arcs
                if edge["curve"] == "line":
                    edge["vertexRadiiMm"] = sorted((vertex.Center() - origin).cross(direction).Length
                                                    for vertex in edge_shape.Vertices())
        if edge_normal_facts:
            for edge in edges:
                edge.update(topology.edge_normal_facts(edge["id"]))
        # Preserve the same face identifiers and derived measurements used by the CAD parser.
        # Optional second-engine input: CATIA native design hints. Without a valid bundle
        # this field is absent, so published plans and their snapshot hashes stay unchanged.
        if (isinstance(native_hints, dict) and native_hints.get("schemaVersion") == "1.0"
                and isinstance(native_hints.get("hints"), list)):
            native_hints = {key: deepcopy(value) for key, value in native_hints.items()}
        else:
            native_hints = None
        self._snapshot = deepcopy({
            "schemaVersion": "1.0", "geometryApiVersion": API_VERSION, "lengthUnit": "mm", "angleUnit": "deg",
            "axis": axis, "faces": faces, "edges": edges, "profile": profile,
            "primitives": [{"kind": row["type"], "faceIds": row["faceIds"], "parameters": row["parameters"],
                            "intersectsOtherCylinder": "相交" in (row.get("note") or "")}
                           for row in primitives],
            "cavityConnectivity": cavities, "roundTransitions": rounds,
            "pmiReferences": [{"id": row["annotationId"], "mappingStatus": row["mappingStatus"],
                               "faceIds": sorted({face for reference in row["references"]
                                                  for face in reference["faceIds"]} & self.face_kinds.keys())}
                              for row in annotations],
            **({"nativeDesignHints": native_hints} if native_hints is not None else {}),
        })

    def snapshot(self):
        return deepcopy(self._snapshot)

    def set_groove_ownership(self, floors, walls):
        """Publish groove ownership as a shared geometric fact.

        A JavaScript algorithm reads the same floors and walls the repository recognizers use,
        so a per-code cutover cannot change which faces a groove owns.
        """
        self._snapshot["grooveOwnership"] = {"floors": sorted(floors), "walls": sorted(walls)}

    def compute(self, operation, ids):
        self.computation_calls += 1
        if (operation != "faceAreaMm2" or not isinstance(ids, list) or not 1 <= len(ids) <= 32
                or not all(isinstance(face, str) and face in self.face_kinds for face in ids)
                or len(set(ids)) != len(ids)):
            return {"status": "INVALID_ARGUMENT"}
        key = tuple(sorted(ids))
        if key not in self._measurements:
            if len(self._measurements) >= MAX_JOB_MEASUREMENTS:
                return {"status": "RESOURCE_LIMIT"}
            try:
                area = math.fsum(self._faces[face].Area() for face in key)
                self._measurements[key] = {"status": "KNOWN", "value": area} if math.isfinite(area) else {
                    "status": "UNKNOWN"}
            except (ValueError, RuntimeError, OverflowError):
                self._measurements[key] = {"status": "UNKNOWN"}
        return self._measurements[key]


class JavaScriptWorker:
    def __init__(self, node, *, wall_seconds=3.0, cpu_milliseconds=200):
        self.node = str(node)
        self.wall_seconds = min(max(wall_seconds, 0.1), 15.0)
        self.cpu_milliseconds = min(max(cpu_milliseconds, 10), 1000)
        self._reuse_local_process = False
        self._local_process = None
        self.cleanup_failed = False

    def open(self):
        """Reuse the local host between algorithms and geometry measurement passes."""
        self.cleanup_failed = False
        self._reuse_local_process = type(self).run_process is JavaScriptWorker.run_process
        return self

    def close(self):
        self._reuse_local_process = False
        return self._stop_local_process()

    def execute(self, source, geometry, config, upstream, cpu_milliseconds=None, *, compute):
        return self._execute_until(source, geometry, config, upstream, cpu_milliseconds,
                                   compute, perf_counter() + self.wall_seconds)

    def _execute_until(self, source, geometry, config, upstream, cpu_milliseconds, compute, deadline):
        answers = []
        for _ in range(MAX_GEOMETRY_PASSES):
            remaining = deadline - perf_counter()
            if remaining <= 0:
                return "TIMEOUT", None
            status, output = self.execute_once(source, geometry, config, upstream, cpu_milliseconds, answers, remaining)
            if status != "GEOMETRY_REQUEST":
                return status, output
            if not isinstance(output, list) or not 1 <= len(output) <= MAX_GEOMETRY_CALLS - len(answers):
                return "RESOURCE_LIMIT", None
            if any(not isinstance(item, list) or len(item) != 2 for item in output):
                return "INVALID_OUTPUT", None
            answers.extend([item, compute(*item)] for item in output)
        return "RESOURCE_LIMIT", None

    def execute_once(self, source, geometry, config, upstream, cpu_milliseconds, answers, timeout):
        try:
            request = json_data({
                "source": source, "geometry": geometry, "config": config, "upstream": upstream,
                "cpuMilliseconds": min(cpu_milliseconds or self.cpu_milliseconds, self.cpu_milliseconds),
                "measurements": answers,
            })
        except (ValueError, TypeError, RecursionError):
            return "INVALID_INPUT", None
        if len(request) > LIMIT_INPUT:
            return "RESOURCE_LIMIT", None
        try:
            if self._reuse_local_process:
                output_bytes = self._exchange_local(request + b"\n", timeout)
            else:
                result = self.run_process(request + b"\n", timeout)
                output_bytes = result.stdout if result.returncode == 0 else b""
        except subprocess.TimeoutExpired:
            return "TIMEOUT", None
        except OSError:
            return "ENGINE_UNAVAILABLE", None
        if not output_bytes or len(output_bytes) > 256 * 1024:
            return "ENGINE_ERROR", None
        try:
            response = json.loads(output_bytes)
            return response["status"], response.get("output")
        except (ValueError, KeyError, AttributeError, TypeError, RecursionError):
            return "ENGINE_ERROR", None

    def _local_launch(self):
        worker = Path(__file__).resolve().parent / "recognition-worker"
        env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "PATH") if key in os.environ}
        command = [self.node, "--max-old-space-size=64", "--no-wasm-tier-up",
                   "--v8-pool-size=1", str(worker / "worker.mjs")]
        return command, {"cwd": worker, "env": env}

    def run_process(self, request, timeout):
        command, options = self._local_launch()
        return subprocess.run(command, input=request, capture_output=True, timeout=timeout, **options)

    def _exchange_local(self, request, timeout):
        deadline = perf_counter() + timeout
        process = self._local_process
        if process is None or process.poll() is not None:
            if not self._stop_local_process():
                raise OSError("Previous local recognition process cleanup is pending")
            command, options = self._local_launch()
            process = self._local_process = subprocess.Popen(
                command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **options)
        reply = Queue(maxsize=1)

        def exchange():
            try:
                process.stdin.write(request)
                process.stdin.flush()
                reply.put(process.stdout.readline(256 * 1024 + 1))
            except (OSError, ValueError) as error:
                reply.put(OSError("Local recognition pipe failed", error))

        pipe_thread = Thread(target=exchange, daemon=True)
        pipe_thread.start()
        try:
            result = reply.get(timeout=max(0, deadline - perf_counter()))
        except Empty as error:
            self._stop_local_process()
            raise subprocess.TimeoutExpired(process.args, timeout) from error
        if isinstance(result, OSError):
            self._stop_local_process()
            raise result
        if not result.endswith(b"\n"):
            self._stop_local_process()
        return result

    def _stop_local_process(self):
        process = self._local_process
        if process is None:
            return True
        try:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=5)
            for stream in (process.stdin, process.stdout):
                stream.close()
        except (OSError, subprocess.SubprocessError):
            self.cleanup_failed = True
            logger.warning("Local recognition process cleanup pending")
            return False
        self._local_process = None
        return True

    @property
    def identity(self):
        return "quickjs-emscripten@0.32.0"


class ContainerWorker(JavaScriptWorker):
    """Local Docker transport. The sandbox gets only the input JSON and immutable image layers."""
    def __init__(self, docker, image, *, wall_seconds=12.0, cpu_milliseconds=1000):
        super().__init__(None, wall_seconds=wall_seconds, cpu_milliseconds=cpu_milliseconds)
        if not Path(docker).is_absolute() or not re.fullmatch(r"sha256:[a-f0-9]{64}", image):
            raise ValueError("A trusted Docker executable and immutable local image ID are required")
        endpoint = "npipe:////./pipe/dockerDesktopLinuxEngine" if os.name == "nt" else "unix:///var/run/docker.sock"
        self.command = [str(docker), "--host", endpoint]
        self.image = image
        self.trace = os.environ.get("CAD_WORKER_TRACE") == "1"
        self._slots = ContainerSlots()
        self._lease = None

    @property
    def identity(self):
        return f"docker/{self.image}"

    def create_args(self, name):
        return [*self.command, "create", *self.container_args(name)]

    def container_args(self, name):
        return ["--name", name, "--label", f"{OWNER_LABEL}={name}", "--pull", "never", "--interactive", "--rm",
                "--network", "none", "--read-only", "--user", "65532:65532", "--cap-drop", "ALL",
                "--security-opt", "no-new-privileges", "--ipc", "none", "--pids-limit", "32",
                "--memory", "128m", "--memory-swap", "128m", "--cpus", "0.5",
                "--ulimit", "cpu=2:3", "--ulimit", "nofile=64:64", "--log-driver", "none",
                *(["--env", "CAD_WORKER_TRACE=1"] if self.trace else []), self.image]

    def execute(self, source, geometry, config, upstream, cpu_milliseconds=None, *, compute):
        deadline = perf_counter() + self.wall_seconds
        try:
            self._lease = self._slots.acquire(self._remaining(deadline), self._recover_slot, wait=False)
        except OSError:
            return "ENGINE_UNAVAILABLE", None
        if self._lease is None:
            return "RESOURCE_LIMIT", None
        try:
            with self._lease:
                return self._execute_until(source, geometry, config, upstream, cpu_milliseconds, compute, deadline)
        finally:
            self._lease = None

    def _remove_owned(self, target, confirmed, timeout):
        try:
            result = subprocess.run([*self.command, "rm", "--force", target], capture_output=True, timeout=timeout)
        except (subprocess.SubprocessError, OSError):
            return False
        return result.returncode == 0 or (confirmed and b"No such container" in result.stderr)

    def _recover_slot(self, name, confirmed, timeout):
        deadline = perf_counter() + min(timeout, 5)
        if timeout <= 0:
            return False
        try:
            inspected = subprocess.run([*self.command, "container", "inspect", "--format",
                                        '{{.Id}} {{index .Config.Labels "' + OWNER_LABEL + '"}}', name],
                                       capture_output=True, timeout=min(timeout, 5))
        except (subprocess.SubprocessError, OSError):
            return False
        if inspected.returncode:
            return confirmed and b"No such container" in inspected.stderr
        fields = inspected.stdout.split()
        if len(fields) != 2 or not re.fullmatch(rb"[a-f0-9]{64}", fields[0]) or fields[1] != name.encode("ascii"):
            return False
        remaining = deadline - perf_counter()
        return remaining > 0 and self._remove_owned(fields[0].decode("ascii"), True, remaining)

    def _cleanup_lease(self, lease):
        record = lease.read()
        if record is None:
            return True
        name, confirmed = record
        # Docker rm --force can return zero for a name the daemon has not registered yet.
        removed = self._remove_owned(name, True, 5) if confirmed else self._await_pending_cleanup(name, 5)
        if not removed:
            self.cleanup_failed = True
            logger.warning("Recognition container cleanup pending for %s", name)
            return False
        lease.clear()
        return True

    def _await_pending_cleanup(self, name, timeout):
        deadline = perf_counter() + timeout
        while (remaining := deadline - perf_counter()) > 0:
            if self._recover_slot(name, False, remaining):
                return True
            sleep(min(0.2, max(0.0, deadline - perf_counter())))
        return False

    def _create(self, name, deadline):
        remaining = self._remaining(deadline)
        started = perf_counter()
        self._lease.reserve(name)
        self._trace_host("create_requested", name, started)
        try:
            creation = subprocess.run(self.create_args(name), capture_output=True, timeout=remaining)
        except FileNotFoundError:
            self._lease.clear()
            raise
        except subprocess.TimeoutExpired:
            self._trace_host("create_timed_out", name, started)
            raise
        if creation.returncode:
            unavailable_endpoint = f"failed to connect to the docker API at {self.command[-1]};".encode("ascii")
            disconnected = creation.stderr.startswith(unavailable_endpoint) and (
                b"cannot find the file specified" in creation.stderr.lower()
                or b"connect: no such file or directory" in creation.stderr.lower()
            )
            if disconnected or b"No such image" in creation.stderr:
                self._lease.clear()
            self._trace_host("create_not_submitted" if disconnected else "create_rejected", name, started)
            raise OSError("Container creation failed")
        self._lease.reserve(name, confirmed=True)
        self._trace_host("create_confirmed", name, started)

    def _trace_host(self, stage, name, started):
        if self.trace:
            print(json.dumps({"hostStage": stage, "container": name, "timestampUs": time_ns() // 1000,
                              "elapsedMs": round((perf_counter() - started) * 1000, 3)}), file=sys.stderr, flush=True)

    def run_process(self, request, timeout):
        name = f"cad-recognition-{uuid4().hex}"
        deadline = perf_counter() + timeout
        try:
            self._create(name, deadline)
            return self._one_shot(name, request, deadline)
        finally:
            self._cleanup_lease(self._lease)

    def _one_shot(self, name, request, deadline):
        command = [*self.command, "start", "--attach", "--interactive", name]
        self._remaining(deadline)
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=None if self.trace else subprocess.DEVNULL)
        result = Queue(maxsize=1)

        def send():
            try:
                with process.stdin as stream:
                    stream.write(request)
            except (OSError, ValueError):
                # The reader observes EOF if the worker exited before consuming the frame.
                pass

        def receive():
            try:
                line = process.stdout.readline(LIMIT_RESPONSE_FRAME + 1)
                if len(line) > LIMIT_RESPONSE_FRAME or not line.endswith(b"\n") or process.stdout.read(1):
                    line = b""
                result.put_nowait(line)
            except (OSError, ValueError):
                result.put_nowait(b"")

        writer = Thread(target=send, daemon=True)
        reader = Thread(target=receive, daemon=True)
        try:
            writer.start()
            reader.start()
            try:
                output = result.get(timeout=self._remaining(deadline))
            except Empty as error:
                raise subprocess.TimeoutExpired(command, self.wall_seconds) from error
            if not output:
                return subprocess.CompletedProcess(command, 1, b"")
            return subprocess.CompletedProcess(command, process.wait(timeout=self._remaining(deadline)), output)
        finally:
            try:
                if process.poll() is None:
                    process.kill()
                process.wait(timeout=5)
                reader.join(timeout=0.1)
                writer.join(timeout=0.1)
                if not reader.is_alive():
                    process.stdout.close()
                if not writer.is_alive():
                    process.stdin.close()
            except (OSError, subprocess.SubprocessError):
                self.cleanup_failed = True
                logger.warning("Recognition Docker client cleanup pending")

    def _remaining(self, deadline):
        remaining = deadline - perf_counter()
        if remaining <= 0:
            raise subprocess.TimeoutExpired(self.command, 0)
        return remaining


class ContainerSessionWorker(ContainerWorker):
    """Serve a whole plan from one immutable container and send the geometry snapshot once.

    Starting a container costs seconds, so a published plan with many algorithms cannot pay that
    cost per algorithm. The worker keeps one read-only container alive, frames one request per
    line, and reopens the container transparently after a timeout or crash so a single bad
    algorithm cannot stop the rest of the plan. Algorithm isolation is unchanged: every request
    still runs in a fresh QuickJS runtime with its own CPU and memory limits.
    """

    def __init__(self, docker, image, *, wall_seconds=12.0, cpu_milliseconds=1000):
        super().__init__(docker, image, wall_seconds=wall_seconds, cpu_milliseconds=cpu_milliseconds)
        self._process = None
        self._geometry = None
        self._geometry_hash = None
        self._queue = None
        self._stdout_failed = Event()
        self._writer = None
        self.starts = 0
        self.requests = 0
        self.last_name = None
        self.execution_info = {}

    def close(self):
        return self._stop()

    def execute(self, source, geometry, config, upstream, cpu_milliseconds=None, *, compute):
        answers = []
        self.execution_info = {"workerPhase": "INPUT", "startupMs": 0}
        deadline = perf_counter() + self.wall_seconds
        for _ in range(MAX_GEOMETRY_PASSES):
            if perf_counter() >= deadline:
                self._stop()
                return "TIMEOUT", None
            status, output = self.execute_once(source, geometry, config, upstream, cpu_milliseconds,
                                               answers, deadline)
            if status != "GEOMETRY_REQUEST":
                return status, output
            if not isinstance(output, list) or not 1 <= len(output) <= MAX_GEOMETRY_CALLS - len(answers):
                return "RESOURCE_LIMIT", None
            if any(not isinstance(item, list) or len(item) != 2 for item in output):
                return "INVALID_OUTPUT", None
            answers.extend([item, compute(*item)] for item in output)
        return "RESOURCE_LIMIT", None

    def execute_once(self, source, geometry, config, upstream, cpu_milliseconds, answers, deadline):
        try:
            request = json_data({
                "op": "run", "id": self.requests + 1, "source": source, "config": config, "upstream": upstream,
                "cpuMilliseconds": min(cpu_milliseconds or self.cpu_milliseconds, self.cpu_milliseconds),
                "measurements": answers,
            })
        except (ValueError, TypeError, RecursionError):
            return "INVALID_INPUT", None
        if len(request) > LIMIT_INPUT:
            return "RESOURCE_LIMIT", None
        try:
            if not self._alive(geometry):
                started = perf_counter()
                self.execution_info["workerPhase"] = "STARTUP"
                try:
                    self._start(geometry, deadline)
                finally:
                    self.execution_info["startupMs"] += round((perf_counter() - started) * 1000, 3)
            self._remaining(deadline)
            self.execution_info["workerPhase"] = "RUN"
            self.requests += 1
            response = self._call(request, deadline)
            self._remaining(deadline)
        except subprocess.TimeoutExpired:
            self._stop()
            return "TIMEOUT", None
        except OSError:
            self._stop()
            return "ENGINE_UNAVAILABLE", None
        if response is None:
            self._stop()
            return "TIMEOUT", None
        if response.get("id") != self.requests:
            self._stop()
            return "ENGINE_ERROR", None
        return response.get("status"), response.get("output")

    def _alive(self, geometry):
        if self._process is None or self._process.poll() is not None:
            return False
        if geometry is self._geometry:
            return True
        # A different snapshot must not be answered from the cached geometry. An equal snapshot
        # is adopted so a caller that rebuilds the same snapshot keeps the container.
        if sha256(json_data(geometry)) != self._geometry_hash:
            self._stop()
            return False
        self._geometry = geometry
        return True

    def _start(self, geometry, deadline):
        if not self._stop():
            raise OSError("Previous container cleanup is pending")
        name = f"cad-recognition-{uuid4().hex}"
        waiting = perf_counter()
        self._lease = self._slots.acquire(self._remaining(deadline), self._recover_slot)
        if self._lease is None:
            self._trace_host("slot_timed_out", name, waiting)
            raise subprocess.TimeoutExpired(self.command, self.wall_seconds)
        self._trace_host("slot_acquired", name, waiting)
        try:
            init = json_data({"op": "init", "geometry": geometry})
            if len(init) > LIMIT_INPUT:
                raise OSError("Geometry snapshot exceeds the transport limit")
            self._remaining(deadline)
            self.last_name = name
            started = perf_counter()
            process, attached_at = self._attach(name, deadline)
            queue = Queue(maxsize=2)
            self._stdout_failed = Event()
            self._process, self._queue = process, queue
            Thread(target=self._pump, args=(process.stdout, queue, self._stdout_failed), daemon=True).start()
            self.starts += 1
            # READY carries no id, so it is read directly instead of through the request counter.
            self._remaining(deadline)
            writing = perf_counter()
            self._write(init, deadline)
            self._trace_host("snapshot_written", name, writing)
            ready = self._read(self._remaining(deadline))
            if ready is None:
                raise subprocess.TimeoutExpired(self.command, self.wall_seconds)
            if ready.get("status") != "READY":
                raise OSError("Worker did not accept the geometry snapshot")
            self._trace_host("ready_received", name, attached_at)
            self._trace_host("launch_ready", name, started)
            self._geometry = geometry
            self._geometry_hash = sha256(json_data(geometry))
        except BaseException:
            self._stop()
            raise

    def _attach(self, name, deadline):
        self._create(name, deadline)
        self._remaining(deadline)
        started = perf_counter()
        self._trace_host("attach_requested", name, started)
        return subprocess.Popen([*self.command, "start", "--attach", "--interactive", name],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=None if self.trace else subprocess.DEVNULL), started

    def _call(self, request, deadline):
        self._write(request, deadline)
        return self._read(self._remaining(deadline))

    def _write(self, payload, deadline):
        stream = self._process.stdin
        completion = Queue(maxsize=1)

        def send():
            try:
                stream.write(payload + b"\n")
                stream.flush()
            except (OSError, ValueError) as error:
                completion.put(OSError("Container input pipe failed", error))
            else:
                completion.put(None)

        self._remaining(deadline)
        self._writer = Thread(target=send, daemon=True)
        self._writer.start()
        try:
            error = completion.get(timeout=self._remaining(deadline))
        except Empty as error:
            raise subprocess.TimeoutExpired(self.command, self.wall_seconds) from error
        self._writer = None
        if error is not None:
            raise error

    def _read(self, timeout):
        try:
            line = self._queue.get(timeout=max(0.001, timeout))
        except Empty:
            return None
        if line is None or self._stdout_failed.is_set():
            # The container died mid-request. A status without the request id is reported as an
            # engine error, never as a silent success.
            return {"status": "ENGINE_ERROR"}
        try:
            response = json.loads(line)
        except (ValueError, TypeError, RecursionError):
            return {"status": "ENGINE_ERROR"}
        return response if isinstance(response, dict) else {"status": "ENGINE_ERROR"}

    @staticmethod
    def _pump(stream, queue, failed):
        try:
            while line := stream.readline(LIMIT_RESPONSE_FRAME + 1):
                if len(line) > LIMIT_RESPONSE_FRAME or not line.endswith(b"\n"):
                    failed.set()
                    return
                queue.put_nowait(line)
        except (Full, OSError, ValueError):
            failed.set()
        finally:
            try:
                queue.put_nowait(None)
            except Full:
                failed.set()

    def _stop(self):
        process, self._process, self._queue = self._process, None, None
        self._geometry = None
        writer, self._writer = self._writer, None
        client_stopped = True
        try:
            self._stop_client(process, writer)
        except (subprocess.SubprocessError, OSError):
            client_stopped = False
            self.cleanup_failed = True
            logger.warning("Recognition Docker client cleanup pending")
        finally:
            lease, self._lease = self._lease, None
            container_removed = True
            if lease is not None:
                started = perf_counter()
                with lease:
                    container_removed = self._cleanup_lease(lease)
                if self.last_name:
                    stage = "lease_released" if container_removed else "lease_cleanup_pending"
                    self._trace_host(stage, self.last_name, started)
        return client_stopped and container_removed

    @staticmethod
    def _stop_client(process, writer):
        if process is not None:
            blocked_writer = writer is not None and writer.is_alive()
            if blocked_writer and process.poll() is None:
                process.kill()
            try:
                if process.stdin and not blocked_writer:
                    process.stdin.close()
            except OSError:
                pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
            if blocked_writer:
                writer.join(timeout=0.1)
                if not writer.is_alive():
                    process.stdin.close()
            for stream in (process.stdout,):
                try:
                    if stream:
                        stream.close()
                except OSError:
                    pass


PUBLISHED_WASM_IMAGE = "sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404"


class PublishedWasmWorker(ContainerSessionWorker):
    """The old Node process shares RLIMIT_CPU across all QuickJS contexts.

    Give each algorithm a fresh process, retaining its session for measurement
    passes. Only init (no algorithm source) gets a separate cold-start budget.
    """
    startup_seconds = 45

    def execute(self, source, geometry, config, upstream, cpu_milliseconds=None, *, compute):
        started = perf_counter()
        self.execution_info = {"workerPhase": "STARTUP"}
        try:
            self._start(geometry, started + self.startup_seconds)
        except subprocess.TimeoutExpired:
            return "TIMEOUT", None
        except OSError:
            return "ENGINE_UNAVAILABLE", None
        finally:
            self.execution_info["startupMs"] = round((perf_counter() - started) * 1000, 3)
        cold_ms = self.execution_info["startupMs"]
        try:
            return super().execute(source, geometry, config, upstream, cpu_milliseconds, compute=compute)
        finally:
            self.execution_info["startupMs"] += cold_ms
            self.close()


def require(condition):
    if not condition:
        raise ValueError("INVALID_CONTRACT")


def valid_key(value):
    return isinstance(value, str) and SAFE_KEY.fullmatch(value) and value not in RESERVED_KEYS


def valid_code(value):
    return isinstance(value, str) and SAFE_CODE.fullmatch(value)


def normalize_definition(row):
    require(isinstance(row, dict) and valid_code(row.get("code")))
    require(isinstance(row.get("type"), str) and SAFE_TYPE.fullmatch(row["type"]))
    require(isinstance(row.get("name"), str) and 0 < len(row["name"]) <= 80)
    require(type(row.get("version")) is int and row["version"] > 0)
    algorithm = row["algorithm"]
    source = algorithm["source"]
    require(algorithm["language"] == "javascript" and algorithm["entry"] == "recognize"
            and algorithm["geometryApiVersion"] == API_VERSION)
    require(isinstance(source, str) and 0 < len(source.encode()) <= LIMIT_SOURCE)
    require(sha256(source.encode()) == algorithm["sourceHash"])
    if "cpuMilliseconds" in algorithm:
        require(type(algorithm["cpuMilliseconds"]) is int and 10 <= algorithm["cpuMilliseconds"] <= 500)
    for field in ("roles", "outputs"):
        require(isinstance(row[field], list) and len(row[field]) <= 32)
        require(all(valid_key(spec["key"]) for spec in row[field]))
        require(len({spec["key"] for spec in row[field]}) == len(row[field]))
    for role in row["roles"]:
        require(role["ownership"] in {"PRIMARY", "SUPPORT", "CHILD_REFERENCE"})
        require(type(role["minCount"]) is int and type(role["maxCount"]) is int
                and 0 <= role["minCount"] <= role["maxCount"] <= 128)
        require(isinstance(role["acceptedKinds"], list) and all(isinstance(kind, str) for kind in role["acceptedKinds"]))
    for output in row["outputs"]:
        require(output["type"] in {"number", "number[]", "string", "string[]", "boolean",
                                   "vector3", "vector3[]", "featureId", "featureId[]"}
                and type(output.get("required", False)) is bool
                and type(output.get("nullable", False)) is bool)
    execution = row.get("execution", {})
    require(execution.get("stage", "BASE") in STAGES and type(execution.get("priority", 0)) is int)
    require(type(execution.get("requiresMainAxis", False)) is bool)
    depends = execution.get("dependencies", [])
    require(isinstance(depends, list) and len(depends) <= LIMIT_ALGORITHMS)
    for dependency in depends:
        require(valid_code(dependency["code"]) and type(dependency.get("optional", False)) is bool
                and ("version" not in dependency or type(dependency["version"]) is int and dependency["version"] > 0))
        require(dependency.get("implementation", "javascript") in ("javascript", "legacy")
                and not (dependency.get("implementation") == "legacy" and "version" in dependency))
    require(len({item["code"] for item in depends}) == len(depends))
    exclusions = row.get("ownership", {}).get("excludes", [])
    require(isinstance(exclusions, list) and all(valid_code(code) for code in exclusions))
    require(isinstance(row.get("config", {}), dict))
    json_data(row)
    return row


def checked_ids(value, known):
    require(isinstance(value, list) and len(value) <= 128 and all(isinstance(item, str) for item in value))
    require(len(set(value)) == len(value) and set(value) <= known)
    return sorted(value)


def checked_candidate(candidate, definition, geometry, upstream):
    require(isinstance(candidate, dict) and candidate.keys() <= {
        "faceRoles", "parameters", "supportFaceIds", "subFeatureIds", "evidence", "decision", "faceScope"})
    require(candidate.get("decision", "MATCH") in {"MATCH", "REQUIRE_REVIEW"})
    roles = candidate["faceRoles"]
    parameters = candidate["parameters"]
    require(isinstance(roles, dict) and roles.keys() <= {role["key"] for role in definition["roles"]})
    require(isinstance(parameters, dict) and parameters.keys() <= {spec["key"] for spec in definition["outputs"]})
    typed_roles = {}
    primary = set()
    referenced = set()
    support = set(checked_ids(candidate.get("supportFaceIds", []), geometry.face_kinds.keys()))
    for spec in definition["roles"]:
        key = spec["key"]
        faces = checked_ids(roles.get(key, []), geometry.face_kinds.keys())
        require(spec["minCount"] <= len(faces) <= spec["maxCount"])
        require(all(geometry.face_kinds[face] in spec["acceptedKinds"] for face in faces))
        typed_roles[key] = faces
        target = {"PRIMARY": primary, "SUPPORT": support, "CHILD_REFERENCE": referenced}[spec["ownership"]]
        require(not (primary & set(faces)))
        target.update(faces)
    require(not primary & support)
    children = {row["id"]: row for rows in upstream.values() for row in rows}
    child_ids = checked_ids(candidate.get("subFeatureIds", []), children.keys())
    require(referenced <= {face for child in child_ids for face in children[child]["faceIds"]})
    require(bool(primary or child_ids))
    require(not child_ids or not primary)
    face_scope = candidate.get("faceScope", "CHILD_FEATURES")
    projected = face_scope == "REFERENCED_ROLES"
    require(face_scope == "CHILD_FEATURES" or (projected and child_ids and referenced))

    def feature_ids(value):
        ids = checked_ids(value, set(child_ids))
        return len(ids) == len(child_ids) or (projected and bool(ids))

    vector = lambda item: isinstance(item, list) and len(item) == 3 and all(
        type(component) in (int, float) and math.isfinite(component) for component in item)
    for spec in definition["outputs"]:
        key = spec["key"]
        require(not spec.get("required") or key in parameters)
        if key not in parameters:
            continue
        value = parameters[key]
        valid = {"number": lambda: type(value) in (int, float) and math.isfinite(value),
                 "number[]": lambda: isinstance(value, list) and len(value) <= 128 and all(
                     type(number) in (int, float) and math.isfinite(number) for number in value),
                 "string": lambda: type(value) is str,
                 "string[]": lambda: isinstance(value, list) and len(value) <= 128 and all(
                     isinstance(item, str) for item in value),
                 "boolean": lambda: type(value) is bool,
                 "featureId": lambda: isinstance(value, str) and value in child_ids,
                 "vector3": lambda: vector(value),
                 "vector3[]": lambda: isinstance(value, list) and all(vector(item) for item in value),
                 "featureId[]": lambda: feature_ids(value)}
        require(spec.get("nullable") and value is None or valid[spec["type"]]())
    faces = referenced if projected else (
        primary or {face for child in child_ids for face in children[child]["faceIds"]})
    evidence = checked_ids(candidate.get("evidence", []), geometry.face_kinds.keys())
    return {"type": definition["type"], "featureKind": "MANUFACTURING",
            **({"scope": "derived"} if child_ids else {}),
            "definition": {key: definition[key] for key in ("code", "name", "version", "roles", "outputs")},
            "faceIds": sorted(faces), "supportFaceIds": sorted(support), "faceRoles": typed_roles,
            "subFeatureIds": child_ids, "parameters": parameters, "source": "geometry", "status": "pending",
            "requirements": {"tolerance": None, "roughness": None},
            "recognition": {"algorithmVersion": definition["version"], "geometryApiVersion": API_VERSION,
                            "sourceHash": definition["algorithm"]["sourceHash"], "evidence": evidence}}


def order_key(row):
    execution = row.get("execution", {})
    return (STAGES.index(execution.get("stage", "BASE")), -execution.get("priority", 0), row["code"])


def next_ready(codes, plan, pending, *, allow_missing_optional=False):
    return next((code for code in codes if code in pending and all(
        item.get("implementation") == "legacy" or item["code"] not in pending
        or allow_missing_optional and item.get("optional")
        for item in plan[code].get("execution", {}).get("dependencies", []))), None)


def is_cycle_member(code, plan, pending):
    visited = set()
    remaining = [item["code"] for item in plan[code].get("execution", {}).get("dependencies", [])
                 if not item.get("optional") and item.get("implementation") != "legacy"]
    while remaining:
        dependency = remaining.pop()
        if dependency == code:
            return True
        if dependency in pending and dependency not in visited:
            visited.add(dependency)
            remaining.extend(item["code"] for item in plan[dependency].get("execution", {}).get("dependencies", [])
                             if not item.get("optional") and item.get("implementation") != "legacy")
    return False


def run_plan(geometry, definitions, worker, *, trial=False, first_feature_number=1, legacy_results=None,
             protect_legacy_claims=False, retired_codes=(), precomputed=None,
             precomputed_executions=None, precomputed_snapshot_id=None):
    """Only a trusted caller may construct a published plan. Trials are a separate output.

    ``retired_codes`` names repository codes whose Python recognizer has been retired by an
    accepted cutover. Their legacy results no longer claim faces, and a ``legacy`` dependency on
    them is treated as unavailable so a stale dependency fails loudly instead of silently
    dropping the parent feature.

    ``precomputed`` carries algorithm results that were already executed before the repository
    pass (see ``published_recognition.prefetch``). They keep their original identifiers and are
    treated as successful executions so downstream dependencies resolve without a second run.
    """
    snapshot = geometry.snapshot()
    plan = {}
    executions = {}
    matches = defaultdict(list)
    observed_upstream = {}
    claims = {}
    conflicts = []
    suppressed = set()
    next_id = first_feature_number
    legacy_results = legacy_results or {}
    retired = frozenset(retired_codes or ())
    legacy_claims = defaultdict(set)
    if protect_legacy_claims:
        for code, rows in legacy_results.items():
            if code in retired:
                continue
            for row in rows:
                if row.get("scope") != "derived":
                    for face in row["faceIds"]:
                        legacy_claims[face].add(row["id"])
    snapshot_hash = sha256(json_data(snapshot))
    if precomputed_snapshot_id is not None and precomputed_snapshot_id != snapshot_hash:
        raise ValueError("PREFETCH_SNAPSHOT_MISMATCH")
    if not isinstance(definitions, list) or len(definitions) > LIMIT_ALGORITHMS:
        raise ValueError("INVALID_PLAN")

    def record(code, status, **detail):
        executions[code] = {"code": code, "status": status, **detail}

    for index, row in enumerate(definitions):
        code = row.get("code") if isinstance(row, dict) else None
        if not valid_code(code):
            record(f"#{index}", "INVALID_DEFINITION")
        elif code in plan or code in executions:
            plan.pop(code, None)
            record(code, "INVALID_DEFINITION")
        elif row.get("status") not in (("PUBLISHED", "DRAFT", "SHADOW") if trial else ("PUBLISHED",)):
            record(code, "NOT_PUBLISHED")
        elif row.get("enabled") is not True:
            record(code, "DISABLED")
        elif row.get("recognitionMode") != "AUTO":
            record(code, "EVIDENCE_REQUIRED")
        else:
            try:
                plan[code] = normalize_definition(row)
            except (ValueError, KeyError, TypeError, AttributeError, OverflowError, RecursionError):
                record(code, "INVALID_DEFINITION")
    if trial and sum(row.get("status") == "DRAFT" for row in plan.values()) > 1:
        raise ValueError("TOO_MANY_TRIAL_DRAFTS")

    codes = sorted(plan, key=lambda key: order_key(plan[key]))
    plan_hash = sha256(json_data([plan[code] for code in codes]))
    # One transport serves the whole plan: a container start must not be paid per algorithm.
    worker.open()
    try:
        for code, rows in (precomputed or {}).items():
            if code not in plan:
                continue
            prior = (precomputed_executions or {}).get(code)
            executions[code] = ({**prior, "prefetched": True} if prior is not None else
                                {"code": code, "status": "SUCCESS", "candidateCount": len(rows), "prefetched": True})
            matches[code].extend(rows)
            # Ownership already decided before the repository pass, so only the trusted claims
            # are restored; conflicts between precomputed codes were resolved by their own run.
            for row in rows:
                for face in (() if row["subFeatureIds"] else row["faceIds"]):
                    claims.setdefault(face, set()).add((code, row["id"]))
        pending = set(plan) - set(precomputed or {})
        while pending:
            code = next_ready(codes, plan, pending) or next_ready(codes, plan, pending, allow_missing_optional=True)
            if code is None:
                for code in sorted(pending):
                    status = "DEPENDENCY_CYCLE" if is_cycle_member(code, plan, pending) else "SKIPPED_DEPENDENCY"
                    record(code, status)
                break
            definition = plan[code]
            execution = definition.get("execution", {})
            dependencies = execution.get("dependencies", [])
            pending.remove(code)
            def available(item):
                dependency_code = item["code"]
                if item.get("implementation") == "legacy":
                    return dependency_code in legacy_results and dependency_code not in retired
                return (executions.get(dependency_code, {}).get("status") in {"SUCCESS", "NO_MATCH"}
                        and ("version" not in item or plan[dependency_code]["version"] == item["version"]))

            unavailable = [item for item in dependencies if not available(item)]
            blocked = [item["code"] for item in unavailable if not item.get("optional")]
            if blocked:
                record(code, "SKIPPED_DEPENDENCY", dependencies=blocked)
                continue
            if execution.get("requiresMainAxis") and snapshot["axis"]["status"] != "KNOWN":
                record(code, "NOT_APPLICABLE", reason="MAIN_AXIS_UNKNOWN")
                continue
            upstream = {item["code"]: legacy_results[item["code"]] if item.get("implementation") == "legacy" else
                        [row for row in matches[item["code"]] if row["id"] not in suppressed]
                        for item in dependencies if item not in unavailable}
            observed_upstream[code] = {row["id"] for rows in upstream.values() for row in rows}
            started = perf_counter()
            calls_before = geometry.computation_calls
            algorithm = definition["algorithm"]
            status, output = worker.execute(algorithm["source"], snapshot, definition.get("config", {}), upstream,
                                            algorithm.get("cpuMilliseconds"), compute=geometry.compute)
            detail = {"elapsedMs": round((perf_counter() - started) * 1000, 3), "version": definition["version"],
                      "sourceHash": algorithm["sourceHash"], "geometryCalls": geometry.computation_calls - calls_before}
            if isinstance(getattr(worker, "execution_info", None), dict):
                detail.update(worker.execution_info)
            if any(item.get("implementation") == "legacy" and item not in unavailable for item in dependencies):
                detail["legacyInputHash"] = sha256(json_data({
                    item["code"]: upstream[item["code"]] for item in dependencies
                    if item.get("implementation") == "legacy" and item not in unavailable}))
            if status != "OK":
                record(code, status, **detail)
                continue
            try:
                require(isinstance(output, dict) and output.keys() <= {"candidates", "diagnostics"})
                require(isinstance(output["candidates"], list) and len(output["candidates"]) <= LIMIT_CANDIDATES)
                diagnostics = output.get("diagnostics", [])
                require(isinstance(diagnostics, list) and len(diagnostics) <= 32
                        and all(isinstance(item, dict) and item.keys() == {"code"} and valid_code(item["code"])
                                for item in diagnostics))
                rows = [checked_candidate(candidate, definition, geometry, upstream) for candidate in output["candidates"]]
            except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
                record(code, "INVALID_OUTPUT", **detail)
                continue
            accepted = 0
            needs_review = False
            for candidate, row in zip(output["candidates"], rows):
                row["id"] = f"F{next_id:03}"
                next_id += 1
                row["recognition"]["snapshotId"] = snapshot_hash
                primary = set() if row["subFeatureIds"] else set(row["faceIds"])
                legacy_overlap = {owner for face in primary for owner in legacy_claims.get(face, ())}
                if legacy_overlap:
                    needs_review = True
                    conflicts.extend({"code": code, "candidateId": row["id"], "otherId": owner,
                                      "status": "REQUIRE_REVIEW", "excludedId": None}
                                     for owner in sorted(legacy_overlap))
                    continue
                other_ids = {owner for face in primary for owner in claims.get(face, ())}
                exclusions = definition.get("ownership", {}).get("excludes", [])
                uncertain = candidate.get("decision") == "REQUIRE_REVIEW"
                rejected = False
                decisions = []
                for other_code, other_id in sorted(other_ids):
                    wins = other_code in exclusions
                    loses = code in plan[other_code].get("ownership", {}).get("excludes", [])
                    decisions.append((other_id, wins, loses))
                    if wins == loses:
                        uncertain = True
                    elif loses:
                        rejected = True
                for other_id, wins, loses in decisions:
                    exclusion = row["id"] if loses and not wins else None
                    if wins and not loses and not uncertain and not rejected:
                        exclusion = other_id
                    if not rejected and (wins == loses or exclusion == other_id):
                        suppressed.add(other_id)
                        if exclusion == other_id:
                            for owners in claims.values():
                                owners.difference_update(owner for owner in tuple(owners) if owner[1] == other_id)
                    conflicts.append({"code": code, "candidateId": row["id"], "otherId": other_id,
                                      "status": "EXCLUDED" if exclusion else "REQUIRE_REVIEW",
                                      "excludedId": exclusion})
                if uncertain or rejected:
                    needs_review |= uncertain
                    continue
                for face in primary:
                    claims.setdefault(face, set()).add((code, row["id"]))
                matches[code].append(row)
                accepted += 1
            record(code, "REQUIRE_REVIEW" if needs_review else "SUCCESS" if accepted else "NO_MATCH",
                   candidateCount=len(rows), diagnostics=diagnostics, **detail)

    finally:
        cleanup_failed = worker.close() is False or getattr(worker, "cleanup_failed", False)

    visible = []
    for code, execution in executions.items():
        changed_ids = suppressed.intersection(observed_upstream.get(code, ()))
        if changed_ids and execution["status"] in {"SUCCESS", "NO_MATCH", "REQUIRE_REVIEW"}:
            execution.update(status="DEPENDENCY_CHANGED", previousStatus=execution["status"],
                             suppressedDependencyIds=sorted(changed_ids))
            suppressed.update(row["id"] for row in matches[code])
        rows = matches[code]
        for row in rows:
            if row["id"] in suppressed or suppressed.intersection(row["subFeatureIds"]):
                suppressed.add(row["id"])
            else:
                visible.append(row)
    review = any(item["status"] == "REQUIRE_REVIEW" for item in conflicts)
    degraded = cleanup_failed or review or any(row["status"] not in COMPLETE_STATES for row in executions.values())
    return {"trial": trial, "snapshotId": snapshot_hash, "planHash": plan_hash, "geometryApiVersion": API_VERSION,
            "worker": worker.identity, "features": visible, "executions": list(executions.values()),
            "conflicts": conflicts, "reviewRequired": degraded, **({"cleanupFailed": True} if cleanup_failed else {})}
