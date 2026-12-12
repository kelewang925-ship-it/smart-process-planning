import json
from functools import partial
from hashlib import file_digest
import math
import struct
import sys
from pathlib import Path
from time import perf_counter

from geometry_registry import build_registry, write_context as write_geometry_context
from ring_groove import ring_grooves
from radial_hole import radial_blind_holes, radial_holes
from shaft_turning import axial_blind_holes, shaft_external_surfaces, shaft_planar_faces
from shaft_edges import edge_owners
from shaft_rounds import find_rounds, independent_rounds, profile_round_arcs, round_inventory
from shaft_slots import SLOT_KINDS, cylindrical_slot_candidates, flat_slot_candidates, flat_slots
from shaft_pockets import POCKET_KINDS, circular_pockets, pocket_cavities, pockets
from shaft_combinations import (compound_shaft, hole_patterns, intersecting_oil_passages,
                                keyed_shaft, threaded_piston_rod)
from shaft_outer_profiles import (freeform_regions, inclined_flats, irregular_profiles,
                                  outer_profiles, polygonal_seats, stepped_flats)
from shaft_threads import thread_candidates, threads
from sample_features import (ShaftGeometry, ear_features, ear_units, end_chamfers, fork_pairs,
                             intersecting_oil_holes, round_keyway_candidates, round_keyways, shaft_flats)
from shaft_bore import (conical_bore_port, independent_transitions, recessed_radial_windows, rounded_bands, rounded_radial_slots,
                        rounded_terminal_faces, shoulders_with_rounds, transverse_bore_pairs)
from shaft_catalog import (axial_conical_blind_holes, axial_stepped_bores, ball_ends, center_hole_candidates, cone_has_exterior_support,
                           counterbored_holes, eccentric_journals, external_cones, hollow_shaft,
                           internal_annular_grooves, internal_shoulders_and_floors, local_boss_candidates, local_bosses,
                           round_bottom_annular_grooves, shaft_with_flats, simple_shaft_holes, stepped_shaft,
                           through_axial_bores)


def emit(stage, **fields):
    print(json.dumps({"stage": stage, **fields}), flush=True)


def convert(directory):
    from pycatia import catia

    try:
        application = catia()
    except Exception as error:
        raise ValueError("CATIA_SESSION_UNAVAILABLE") from error
    try:
        document = application.documents.open(directory / "source.CATPart")
        try:
            document.export_data(directory / "input.stp", "stp")
        finally:
            document.close()
    except Exception as error:
        raise ValueError("CATIA_CONVERSION_FAILED") from error
    source = directory / "input.stp"
    if not source.is_file():
        raise ValueError("CATIA_CONVERSION_FAILED")
    source.rename(directory / "input.step")


def validate_step_header(source):
    with source.open("rb") as stream:
        if not stream.read(256).lstrip(b"\xef\xbb\xbf \r\n\t").startswith(b"ISO-10303-21;"):
            raise ValueError("INVALID_STEP")


def load_shape(source):
    from cadquery import importers

    validate_step_header(source)
    try:
        roots = importers.importStep(str(source)).vals()
    except Exception as error:
        raise ValueError("INVALID_STEP") from error
    return single_solid(roots)


def single_solid(roots):
    if len(roots) != 1:
        raise ValueError("UNSUPPORTED_MODEL")
    solids = roots[0].Solids()
    if len(solids) != 1 or len(roots[0].Faces()) != len(solids[0].Faces()) or not solids[0].isValid():
        raise ValueError("UNSUPPORTED_MODEL")
    return solids[0]


def half_cylinder_pairs(faces):
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    boundaries = {}
    candidates = {}
    for index, face in enumerate(faces):
        if face.geomType() != "CYLINDER":
            continue
        surface = BRepAdaptor_Surface(face.wrapped)
        first_u, last_u = surface.FirstUParameter(), surface.LastUParameter()
        if not math.isclose(last_u - first_u, math.pi, abs_tol=1e-6):
            continue
        cylinder = surface.Cylinder()
        axis = Vector(*cylinder.Axis().Direction().Coord())
        radius = cylinder.Radius()
        span = surface.LastVParameter() - surface.FirstVParameter()
        v = surface.FirstVParameter() + span / 2
        center = Vector(*cylinder.Location().Coord()) + axis * v
        radial = (Vector(*surface.Value((first_u + last_u) / 2, v).Coord()) - center).normalized()
        for edge in face.Edges():
            neighbors = boundaries.setdefault(edge.hashCode(), [])
            for other_index, other_edge, other_radius, other_span, other_center, other_axis, other_radial in neighbors:
                offset = center - other_center
                axial_offset = offset.dot(axis)
                if (
                    edge.isSame(other_edge)
                    and math.isclose(radius, other_radius, abs_tol=1e-5)
                    and math.isclose(span, other_span, abs_tol=0.01)
                    and abs(axial_offset) <= 0.01
                    and (offset - axis * axial_offset).Length <= 1e-5
                    and abs(axis.dot(other_axis)) >= 1 - 1e-8
                    and radial.dot(other_radial) <= -1 + 1e-8
                ):
                    candidates.setdefault(index, set()).add(other_index)
                    candidates.setdefault(other_index, set()).add(index)
            neighbors.append((index, edge, radius, span, center, axis, radial))
    return {
        index: other for index, matches in candidates.items() if len(matches) == 1
        for other in matches if candidates[other] == {index}
    }


def cylinder_parameters(face, solid, full_wrap=False):
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    surface = BRepAdaptor_Surface(face.wrapped)
    cylinder = surface.Cylinder()
    origin = Vector(*cylinder.Location().Coord())
    axis = Vector(*cylinder.Axis().Direction().Coord())
    radius = cylinder.Radius()
    start, end = sorted((surface.FirstVParameter(), surface.LastVParameter()))
    probe = min(0.005, radius / 25, (end - start) / 25)
    if probe < 0.00001:
        return "cylinder", {"diameterMm": radius * 2}
    votes = []
    for ratio in (0.2, 0.5, 0.8):
        u = surface.FirstUParameter() + (surface.LastUParameter() - surface.FirstUParameter()) * ratio
        v = (start + end) / 2
        point = Vector(*surface.Value(u, v).Coord())
        radial = (point - origin - axis * (point - origin).dot(axis)).normalized()
        inside = solid.isInside(point - radial * probe, probe / 20)
        outside = solid.isInside(point + radial * probe, probe / 20)
        if inside != outside:
            votes.append(outside)
    params = {"diameterMm": radius * 2, "axialSpanMm": end - start, "axis": axis.toTuple(),
              "centerMm": (origin + axis * ((start + end) / 2)).toTuple()}
    if not votes or any(vote != votes[0] for vote in votes):
        return "cylinder", params
    if not votes[0]:
        return "external_cylinder", params
    # Near a curved entry the wall limits and the opening on the centerline can differ.
    # Evaluate exact intersections along the centerline rather than using the tessellation.
    from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
    from OCP.gp import gp_Dir, gp_Lin, gp_Pnt

    ray = IntCurvesFace_ShapeIntersector()
    ray.Load(solid.wrapped, 1e-7)
    ray.Perform(gp_Lin(gp_Pnt(*origin.toTuple()), gp_Dir(*axis.toTuple())), start - radius * 2, end + radius * 2)
    if not ray.IsDone():
        return "hole_candidate", params
    hits = sorted(ray.WParameter(i) for i in range(1, ray.NbPnt() + 1))
    tolerance = max(0.01, (end - start) * 1e-6)
    if any(start + tolerance < hit < end - tolerance for hit in hits):
        return "hole_candidate", params
    lower_hit = any(abs(hit - start) <= tolerance for hit in hits)
    upper_hit = any(abs(hit - end) <= tolerance for hit in hits)
    end_material = [solid.isInside(origin + axis * value, probe / 20)
                    for value in (start - probe, end + probe)]
    if lower_hit and upper_hit:
        return "hole_candidate", params
    if lower_hit or upper_hit:
        if end_material.count(True) == 1:
            return "blind_hole", params
        return "hole_candidate", params
    if not any(end_material):
        # An open channel or an intersecting cylindrical wall can share this signature.
        # A partial angular wrap can be an open channel instead of a hole.
        wrap = surface.LastUParameter() - surface.FirstUParameter()
        if full_wrap or math.isclose(wrap, 2 * math.pi, abs_tol=1e-6):
            return "through_hole", params
    return "hole_candidate", params


def transition_feature(face, kind, owners):
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    supports = [(edge, neighbor) for edge in face.Edges()
                for other_edge, neighbor in owners[edge.hashCode()]
                if neighbor is not face and edge.isSame(other_edge)]
    surface = BRepAdaptor_Surface(face.wrapped)
    if kind == "cone":
        cone = surface.Cone()
        axis = Vector(*cone.Axis().Direction().Coord())
        planar_edges = [edge for edge, neighbor in supports if edge.geomType() == "CIRCLE"
                        and neighbor.geomType() == "PLANE" and abs(neighbor.normalAt().dot(axis)) >= 1 - 1e-6]
        cylinder_edges = [edge for edge, neighbor in supports if edge.geomType() == "CIRCLE"
                          and neighbor.geomType() == "CYLINDER"]
        if not any(not planar.isSame(cylindrical) for planar in planar_edges for cylindrical in cylinder_edges):
            return None
        angle = abs(cone.SemiAngle())
        span = surface.LastVParameter() - surface.FirstVParameter()
        parameters = {"angleDeg": math.degrees(angle),
                      "axialSpanMm": span * math.cos(angle), "radialWidthMm": span * math.sin(angle)}
        return "chamfer", parameters, "圆锥过渡面连接端面与圆柱面，倒角用途待核对。"

    tangent_supports = set()
    for edge, neighbor in supports:
        point = edge.positionAt(0.5)
        if abs(face.normalAt(point).dot(neighbor.normalAt(point))) >= 1 - 1e-6:
            tangent_supports.add(id(neighbor))
    if len(tangent_supports) < 2:
        return None
    return "fillet", {"radiusMm": surface.Torus().MinorRadius()}, "圆环过渡面与相邻面相切，圆角待核对。"


def merge_transition_faces(faces, face_ids, features, owners):
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Surface

    surfaces = {}
    cone_spans = {}
    for face, face_id in zip(faces, face_ids):
        kind = face.geomType()
        if kind not in {"CONE", "TORUS"}:
            continue
        surface = BRepAdaptor_Surface(face.wrapped)
        if kind == "CONE":
            cone = surface.Cone()
            origin = Vector(*cone.Apex().Coord())
            axis = Vector(*cone.Axis().Direction().Coord())
            # Orient the axis toward the trimmed cone to distinguish opposite branches.
            if (face.Center() - origin).dot(axis) < 0:
                axis = -axis
            surfaces[id(face)] = (face_id, kind, origin, axis, (abs(cone.SemiAngle()),))
            u = surface.FirstUParameter()
            ends = (surface.FirstVParameter(), surface.LastVParameter())
            cone_spans[face_id] = sorted((Vector(*surface.Value(u, v).Coord()) - origin).dot(axis) for v in ends)
        else:
            torus = surface.Torus()
            surfaces[id(face)] = (face_id, kind, Vector(*torus.Location().Coord()),
                                  Vector(*torus.Axis().Direction().Coord()), (torus.MajorRadius(), torus.MinorRadius()))

    visited = set()
    groups = {}
    for face in faces:
        if id(face) not in surfaces or id(face) in visited:
            continue
        _, kind, origin, axis, dimensions = surfaces[id(face)]
        pending = [face]
        visited.add(id(face))
        members = []
        while pending:
            current = pending.pop()
            members.append(surfaces[id(current)][0])
            for edge in current.Edges():
                for shared, neighbor in owners[edge.hashCode()]:
                    key = id(neighbor)
                    if key in visited or key not in surfaces or not edge.isSame(shared):
                        continue
                    _, other_kind, other_origin, other_axis, other_dimensions = surfaces[key]
                    alignment = axis.dot(other_axis)
                    if (kind == other_kind and (origin - other_origin).Length <= 1e-5
                            and (alignment if kind == "CONE" else abs(alignment)) >= 1 - 1e-8
                            and all(math.isclose(a, b, abs_tol=1e-5) for a, b in zip(dimensions, other_dimensions))):
                        visited.add(key)
                        pending.append(neighbor)
        for face_id in members:
            groups[face_id] = sorted(members)

    merged = []
    transition_keys = set()
    for feature in features:
        if feature["type"] in {"chamfer", "fillet"}:
            members = groups[feature["faceIds"][0]]
            if members[0] in transition_keys:
                continue
            transition_keys.add(members[0])
            feature["faceIds"] = members
            if feature["type"] == "chamfer" and len(members) > 1:
                params = feature["parameters"]
                spans = [cone_spans[face_id] for face_id in members]
                params["axialSpanMm"] = max(end for _, end in spans) - min(start for start, _ in spans)
                params["radialWidthMm"] = params["axialSpanMm"] * math.tan(math.radians(params["angleDeg"]))
        feature["id"] = f"F{len(merged) + 1:03}"
        merged.append(feature)
    return merged


def describe_faces(faces, solid, owners=None):
    geometry = []
    features = []
    hole_boundaries = {}
    pairs = half_cylinder_pairs(faces)
    if owners is None:
        owners = edge_owners(faces) if any(face.geomType() in {"CONE", "TORUS"} for face in faces) else {}
    face_ids = [f"S001-F{index:06}" for index in range(1, len(faces) + 1)]
    for index, face in enumerate(faces):
        face_id = face_ids[index]
        kind = face.geomType().lower()
        row = {"id": face_id, "kind": kind, "areaMm2": round(face.Area(), 6)}
        geometry.append(row)
        mate = pairs.get(index)
        note = None
        if mate is not None:
            row["pairedFaceId"] = face_ids[mate]
            if mate < index:
                continue
        if kind == "plane":
            feature_type, params = "plane", {"areaMm2": row["areaMm2"], "normal": face.normalAt().toTuple()}
        elif kind == "cylinder":
            feature_type, params = cylinder_parameters(face, solid, full_wrap=mate is not None)
            if mate is not None:
                mate_type, mate_params = cylinder_parameters(faces[mate], solid, full_wrap=True)
                if "centerMm" in params and "centerMm" in mate_params:
                    offset = sum((other - value) * direction for other, value, direction in
                                 zip(mate_params["centerMm"], params["centerMm"], params["axis"]))
                    half = params["axialSpanMm"] / 2
                    mate_half = mate_params["axialSpanMm"] / 2
                    start = min(-half, offset - mate_half)
                    end = max(half, offset + mate_half)
                    params["axialSpanMm"] = end - start
                    params["centerMm"] = tuple(value + direction * (start + end) / 2
                                               for value, direction in zip(params["centerMm"], params["axis"]))
                if mate_type != feature_type:
                    feature_type = "hole_candidate" if {mate_type, feature_type} <= {"through_hole", "blind_hole", "hole_candidate"} else "cylinder"
        elif kind in {"cone", "torus"}:
            transition = transition_feature(face, kind, owners)
            if transition is None:
                continue
            feature_type, params, note = transition
        else:
            continue
        feature = {
            "id": f"F{len(features) + 1:03}", "type": feature_type,
            "faceIds": [face_id] if mate is None else [face_id, face_ids[mate]],
            "source": "geometry", "status": "pending", "parameters": params,
            "requirements": {"tolerance": None, "roughness": None},
        }
        if note is not None:
            feature["note"] = note
        features.append(feature)
        if feature_type in {"through_hole", "blind_hole", "hole_candidate"} and "axis" in params:
            edges = face.Edges() if mate is None else face.Edges() + faces[mate].Edges()
            for edge in edges:
                neighbors = hole_boundaries.setdefault(edge.hashCode(), [])
                for other_edge, other in neighbors:
                    alignment = sum(left * right for left, right in zip(params["axis"], other["parameters"]["axis"]))
                    if abs(alignment) < 1 - 1e-6 and edge.isSame(other_edge):
                        for item in (feature, other):
                            item["type"] = "hole_candidate"
                            item["note"] = "与另一圆柱孔面相交，孔型待人工确认。"
                neighbors.append((edge, feature))
    return geometry, merge_transition_faces(faces, face_ids, features, owners)


def shaft_profile(faces, features, owners=None, *, topology=None):
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface

    cylinders = [feature for feature in features if feature["type"] == "external_cylinder"
                 and "axis" in feature["parameters"]]
    if not cylinders:
        return None
    main = max(cylinders, key=lambda feature: feature["parameters"]["axialSpanMm"])["parameters"]
    axis = Vector(*main["axis"])
    if max(axis.toTuple(), key=abs) < 0:
        axis = -axis
    center = Vector(*main["centerMm"])
    origin = center - axis * center.dot(axis)

    def axial(point):
        return (point - origin).dot(axis)

    def on_axis(point):
        return (point - origin - axis * axial(point)).Length <= 1e-5

    cylinders = [feature for feature in cylinders
                 if abs(axis.dot(Vector(*feature["parameters"]["axis"]))) >= 1 - 1e-8
                 and on_axis(Vector(*feature["parameters"]["centerMm"]))]
    segments = []
    for feature in cylinders:
        params = feature["parameters"]
        middle = axial(Vector(*params["centerMm"]))
        half = params["axialSpanMm"] / 2
        segment = {"type": "外圆段", "radius_mm": params["diameterMm"] / 2,
                   "from_mm": middle - half, "to_mm": middle + half, "faceIds": list(feature["faceIds"])}
        match = next((row for row in segments if all(abs(row[key] - segment[key]) <= 1e-5
                     for key in ("radius_mm", "from_mm", "to_mm"))), None)
        if match:
            match["faceIds"].extend(segment["faceIds"])
        else:
            segments.append(segment)
    span = max(row["to_mm"] for row in segments) - min(row["from_mm"] for row in segments)
    if span <= 2 * max(row["radius_mm"] for row in segments):
        return None

    face_ids = {id(face): f"S001-F{index:06}" for index, face in enumerate(faces, 1)}
    if owners is None:
        owners = edge_owners(faces)
    outer = {face_id for row in segments for face_id in row["faceIds"]}
    fillets = {face_id for feature in features if feature["type"] == "fillet" for face_id in feature["faceIds"]}

    for kind in ("CONE", "PLANE"):
        candidates = []
        directly_attached = set()
        for face in faces:
            if face.geomType() != kind:
                continue
            if kind == "PLANE" and abs(face.normalAt().dot(axis)) < 1 - 1e-8:
                continue
            if kind == "CONE":
                cone = BRepAdaptor_Surface(face.wrapped).Cone()
                if abs(axis.dot(Vector(*cone.Axis().Direction().Coord()))) < 1 - 1e-8:
                    continue
            rings = []
            attached = False
            for edge in face.Edges():
                if edge.geomType() != "CIRCLE":
                    continue
                ring = BRepAdaptor_Curve(edge.wrapped).Circle()
                location = Vector(*ring.Location().Coord())
                if not on_axis(location):
                    continue
                rings.append((axial(location), ring.Radius()))
                attached |= any(face_ids[id(other)] in outer and edge.isSame(shared)
                                for shared, other in owners[edge.hashCode()])
            if not rings or (not attached and (kind != "CONE" or not fillets)):
                continue
            face_id = face_ids[id(face)]
            if attached:
                directly_attached.add(face_id)
            start, end = min(rings), max(rings)
            if kind == "CONE" and end[0] - start[0] > 1e-5:
                candidates.append({"type": "锥面", "from_mm": start[0], "to_mm": end[0],
                                   "start_radius_mm": start[1], "end_radius_mm": end[1], "faceIds": [face_id]})
            elif kind == "PLANE":
                candidates.append({"type": "端面", "from_mm": start[0],
                                   "radius_mm": max(radius for _, radius in rings), "faceIds": [face_id]})
        groups = []
        for candidate in candidates:
            match = next((row for row in groups if all(math.isclose(row[key], value, abs_tol=1e-5)
                          for key, value in candidate.items() if key not in {"type", "faceIds"})), None)
            if match is None:
                groups.append(candidate)
            else:
                match["faceIds"].extend(candidate["faceIds"])

        rounded_candidates = [row for row in groups if not directly_attached.issuperset(row["faceIds"])]
        if rounded_candidates:
            geometry = ShaftGeometry(faces, features, owners,
                                     {"originMm": origin.toTuple(), "axis": axis.toTuple(), "segments": segments},
                                     topology=topology)
            for row in rounded_candidates:
                if not cone_has_exterior_support(geometry, row, fillets):
                    row["faceIds"] = [face_id for face_id in row["faceIds"] if face_id in directly_attached]
        segments.extend(row for row in groups if row["faceIds"])
        outer.update(face_id for row in groups for face_id in row["faceIds"])

    segments.sort(key=lambda row: (row["from_mm"], row.get("to_mm", row["from_mm"])))
    start = segments[0]["from_mm"]
    for row in segments:
        row["from_mm"] -= start
        if "to_mm" in row:
            row["to_mm"] -= start
    return {"originMm": (origin + axis * start).toTuple(), "axis": axis.toTuple(), "segments": segments}


def export_glb(faces, geometry, destination):
    doc = {"asset": {"version": "2.0", "generator": "Smart Process OCCT"}, "scene": 0,
           "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "accessors": [], "bufferViews": [],
           "materials": [{"doubleSided": True, "pbrMetallicRoughness": {
               "baseColorFactor": [0.46, 0.57, 0.71, 1], "metallicFactor": 0.15, "roughnessFactor": 0.48}}]}
    binary = bytearray()

    def accessor(values, component, shape, target, **metadata):
        offset = len(binary)
        binary.extend(struct.pack(f"<{len(values)}{'f' if component == 5126 else 'I'}", *values))
        doc["bufferViews"].append({"buffer": 0, "byteOffset": offset, "byteLength": len(binary) - offset, "target": target})
        doc["accessors"].append({"bufferView": len(doc["bufferViews"]) - 1, "componentType": component,
                                 "count": len(values) // (3 if shape == "VEC3" else 1), "type": shape, **metadata})
        return len(doc["accessors"]) - 1

    triangle_count = 0
    for index, (face, row) in enumerate(zip(faces, geometry)):
        points, triangles = face.tessellate(0.05, 0.15)
        if not points or not triangles:
            raise ValueError("INVALID_FACE_MAP")
        vertices = [(p.x / 1000, p.z / 1000, -p.y / 1000) for p in points]
        position = accessor([v for p in vertices for v in p], 5126, "VEC3", 34962,
                            min=[min(axis) for axis in zip(*vertices)], max=[max(axis) for axis in zip(*vertices)])
        indices = accessor([v for triangle in triangles for v in triangle], 5125, "SCALAR", 34963)
        row.update(meshKey=row["id"], triangleStart=triangle_count, triangleCount=len(triangles))
        triangle_count += len(triangles)
        if triangle_count > 500_000:
            raise ValueError("MODEL_LIMIT")
        doc["scenes"][0]["nodes"].append(index)
        doc["nodes"].append({"mesh": index, "name": row["id"], "extras": {"faceId": row["id"]}})
        doc["meshes"].append({"primitives": [{"attributes": {"POSITION": position}, "indices": indices, "material": 0}]})
    doc["buffers"] = [{"byteLength": len(binary)}]
    data = json.dumps(doc, separators=(",", ":"), allow_nan=False).encode()
    data += b" " * (-len(data) % 4)
    with destination.open("wb") as stream:
        stream.write(struct.pack("<4sII", b"glTF", 2, 28 + len(data) + len(binary)))
        stream.write(struct.pack("<I4s", len(data), b"JSON"))
        stream.write(data)
        stream.write(struct.pack("<I4s", len(binary), b"BIN\0"))
        stream.write(binary)
    return triangle_count


def analyze(directory, kind, *, recognition_trial=None, published_recognition=None, fusion_provider=None,
            measure_features_only=False):
    from topology import SharedEdges, cavity_connectivity

    if kind == "CATPART":
        emit("CONVERTING")
        convert(directory)
    emit("IMPORTING")
    source = directory / "input.step"
    if source.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("MODEL_LIMIT")
    validate_step_header(source)
    from step_pmi import link_features, read_step, report
    from feature_fusion import configured_python, native_candidates, native_round_search, occt_step_faces, shadow_report

    shadow_python = configured_python()
    step_faces = {}
    shadow_input_hash = None
    if shadow_python:
        with source.open("rb") as stream:
            shadow_input_hash = file_digest(stream, "sha256").hexdigest()

    def capture_step_faces(reader, transferred_faces):
        try:
            step_faces.update(occt_step_faces(source, reader, transferred_faces))
        except (AttributeError, RuntimeError, TypeError, ValueError):
            emit("STEP_IDENTITY_WARNING")

    try:
        if shadow_python:
            solid, pmi = read_step(source, single_solid, on_transfer=capture_step_faces)
        else:
            solid, pmi = read_step(source, single_solid)
    except ValueError:
        solid = load_shape(source)
        pmi = report(source, [], issue="PMI_TRANSFER_FAILED")
    except Exception as error:
        emit("PMI_WARNING", exceptionType=type(error).__name__)
        solid = load_shape(source)
        pmi = report(source, [], issue="PMI_READ_FAILED")
    if solid is None:
        solid = load_shape(source)
    pmi['inputFormat'] = 'CATPart' if (directory / 'source.CATPart').is_file() else 'STEP'
    if pmi['inputFormat'] == 'CATPart':
        pmi['conversion'] = {'used': True, 'targetFormat': 'STEP', 'artifactHash': pmi['stepSha256'],
                             'pmiRetention': 'unknown'}
    faces = solid.Faces()
    if not faces or len(faces) > 1500:
        raise ValueError("MODEL_LIMIT")
    emit("EXTRACTING_GEOMETRY")
    owners = edge_owners(faces)
    topology = SharedEdges(faces, owners, solid=solid if shadow_python else None)
    geometry, features = describe_faces(faces, solid, owners)
    # 规范几何注册表：与 geometry 同一批面、同一编号，只做一次签名提取。
    # 下游映射/PMI 关联只允许引用这份注册表，禁止再遍历一遍 STEP 生成第二套序号。
    started = perf_counter()
    registry = build_registry(faces, source={
        "step": source.name, "stepSha256": pmi.get("stepSha256"),
        "inputFormat": pmi.get("inputFormat"), "unit": "mm", "engine": "Open CASCADE (OCP)",
        "job": directory.name})
    write_geometry_context(directory, registry)
    emit("GEOMETRY_CONTEXT", faces=len(faces), signatureMs=round((perf_counter() - started) * 1000))
    hints = fusion = None
    if fusion_provider is not None:
        emit("FUSING")
        hints, fusion = fusion_provider(directory, registry)
    emit("RECOGNIZING")
    rounds = find_rounds(topology, features)
    cavities = cavity_connectivity(solid, topology, features)
    rounded_cylinders = {face_id for row in rounds if row["kind"] == "cylinder" for face_id in row["faceIds"]}
    profile_features = [row for row in features
                        if row["type"] != "external_cylinder" or not rounded_cylinders.intersection(row["faceIds"])]
    profile = shaft_profile(faces, profile_features, owners, topology=topology)
    context = None
    if recognition_trial is not None or published_recognition is not None:
        from feature_engine import GeometryContext

        context = GeometryContext(geometry, features, topology, profile, cavities, rounds, pmi["annotations"],
                                  native_hints=hints, edge_normal_facts=bool(shadow_python))
    cylindrical_slots = list(cylindrical_slot_candidates(profile, topology)) if profile else []
    if cylindrical_slots:
        floors = {face_id for _, roles, _ in cylindrical_slots for face_id in roles["floor"]}
        for segment in profile["segments"]:
            if segment["type"] == "外圆段":
                segment["faceIds"] = [face_id for face_id in segment["faceIds"] if face_id not in floors]
        profile["segments"] = [segment for segment in profile["segments"] if segment["faceIds"]]
    definition_path = directory / "feature-definitions.json"
    saved = json.loads(definition_path.read_text(encoding="utf-8")) if definition_path.is_file() else {}
    definitions = saved.get("definitions", {"SHAFT_RING_GROOVE": saved.get("ringGroove")})
    # 槽底与槽壁归属是与识别器无关的公共几何事实。环槽识别器退役后，外圆、肩面、端面
    # 与阶梯轴仍必须看到同一批已归属面，否则切换会凭空多出特征。
    from groove_ownership import groove_ownership

    ring_definition = definitions.get("SHAFT_RING_GROOVE")
    groove = groove_ownership(faces, profile, {**{field["key"]: field["value"]
                                                  for field in ring_definition.get("basicInfo", [])},
                                               **ring_definition}) if ring_definition else {"floors": [], "walls": []}
    groove_floors, groove_walls = set(groove["floors"]), set(groove["walls"])
    if context is not None:
        context.set_groove_ownership(groove_floors, groove_walls)
    retired_codes = getattr(published_recognition, "retired_codes", ()) if published_recognition else ()
    from legacy_recognition import LegacyRecognition

    legacy = LegacyRecognition(definitions, len(features), measure_time=recognition_trial is not None,
                               retired_codes=retired_codes)
    skipped, matches = legacy.skipped, legacy.matches
    recognize_definition = legacy.recognize
    recognizers = {
        "SHAFT_RING_GROOVE": partial(ring_grooves, faces, profile),
        "SHAFT_RADIAL_HOLE": partial(radial_holes, features, profile),
    }
    ear_codes = {
        "SHAFT_INTEGRAL_EYE": "integral_eye",
        "SHAFT_EYE_HOLE": "eye_through_hole",
        "SHAFT_FORK_EARS": "fork_ears",
        "SHAFT_FORK_SLOT": "fork_slot",
        "SHAFT_FORK_HOLES": "fork_coaxial_holes",
        "PISTON_ROD_SINGLE_EYE_END": "single_eye_end",
        "PISTON_ROD_CLEVIS_END": "clevis_end",
    }
    slot_walls = {face_id for _, roles, _ in cylindrical_slots for face_id in roles["walls"]}
    special_codes = {
        "SHAFT_FLAT": partial(shaft_flats, excluded=slot_walls),
        "PISTON_ROD_OPPOSED_WRENCH_FLATS": partial(shaft_flats, paired=True, excluded=slot_walls),
        "SHAFT_CHAMFER": end_chamfers,
        "SHAFT_INTERSECTING_OIL_HOLES": intersecting_oil_holes,
        "SHAFT_STEPPED_AXIAL_BORE": partial(axial_stepped_bores, solid=solid, cavities=cavities),
        "SHAFT_CONICAL_BORE_WITH_PORT": conical_bore_port,
        "SHAFT_ROUNDED_FLATS_BAND": rounded_bands,
        "SHAFT_ROUNDED_RADIAL_SLOT": rounded_radial_slots,
    }
    slot_codes = {f"SHAFT_{kind.upper()}": kind for kind in SLOT_KINDS}
    profile_codes = {
        "SHAFT_LOCAL_INCLINED_FLAT": "local_inclined_flat",
        "SHAFT_LOCAL_STEPPED_FLAT": "local_stepped_flat",
        "SHAFT_POLYGONAL_WRENCH_SEAT": "polygonal_wrench_seat",
    }
    region_codes = {
        "SHAFT_FREEFORM_REGION": "freeform_region",
        "SHAFT_IRREGULAR_OUTER_PROFILE": "irregular_outer_profile",
    }
    recognize_slots = any(definitions.get(code) for code in slot_codes)
    pocket_codes = {f"SHAFT_{kind.upper()}": kind for kind in POCKET_KINDS}
    geometry_context = None
    if profile and any(definitions.get(code) for code in (
            "SHAFT_RADIAL_BLIND_HOLE", "SHAFT_AXIAL_BLIND_HOLE", "SHAFT_FACE", "SHAFT_SHOULDER_FACE",
            "SHAFT_ROUND_KEYWAY", "SHAFT_EDGE_CHAMFER", "SHAFT_TRANSVERSE_BORE_PAIR", "SHAFT_RECESSED_RADIAL_WINDOW",
            "SHAFT_CIRCULAR_POCKET", *ear_codes, *special_codes, *slot_codes, *profile_codes, *region_codes, *pocket_codes)):
        geometry_context = ShaftGeometry(faces, features, owners, profile, topology=topology,
                                         cavity_connectivity=cavities)
        keyways = round_keyway_candidates(geometry_context) if any(
            definitions.get(code) for code in ("SHAFT_ROUND_KEYWAY", "SHAFT_RADIAL_BLIND_HOLE")) else []
        keyway_ends = {face for roles, _ in keyways for face in roles["roundEnds"]}
        recognizers.update({
            "SHAFT_RADIAL_BLIND_HOLE": partial(radial_blind_holes, features, faces, owners, profile,
                                             excluded_faces=keyway_ends),
            "SHAFT_AXIAL_BLIND_HOLE": partial(axial_blind_holes, features, faces, owners, profile),
            "SHAFT_FACE": partial(rounded_terminal_faces, geometry_context, faces, matches,
                                  cylindrical_slots=cylindrical_slots, groove_walls=groove_walls),
            "SHAFT_SHOULDER_FACE": partial(shoulders_with_rounds, geometry_context, faces, matches,
                                           groove_walls=groove_walls),
            "SHAFT_ROUND_KEYWAY": partial(round_keyways, keyways),
        })
        for code, recognize in special_codes.items():
            recognizers[code] = partial(recognize, geometry_context)
        if any(definitions.get(code) for code in ear_codes):
            ears = ear_units(geometry_context)
            forks = fork_pairs(geometry_context, ears)
            recognizers.update({code: partial(ear_features, geometry_context, ears, forks, kind)
                                for code, kind in ear_codes.items()})
        recognizers["SHAFT_TRANSVERSE_BORE_PAIR"] = partial(transverse_bore_pairs, geometry_context, matches)
        recognizers["SHAFT_RECESSED_RADIAL_WINDOW"] = partial(recessed_radial_windows, geometry_context, solid)
        recognizers["SHAFT_EDGE_CHAMFER"] = partial(independent_transitions, geometry_context, matches, "chamfer")
    recognizers["SHAFT_EXTERNAL_CYLINDER"] = partial(shaft_external_surfaces, matches, profile,
                                                     groove_floors=groove_floors)
    catalog_holes = ("offset_transverse_hole", "inclined_hole")
    catalog_codes = ("external_cone", "internal_annular_groove", "counterbored_hole", "axial_conical_blind_hole", "ball_end", "eccentric_journal",
                     "hollow_shaft", "stepped_shaft", "round_bottom_annular_groove", "local_boss",
                     "external_cylinder", "boss_interrupted_cylinder", "internal_shoulder_or_floor",
                     "shaft_with_flats", "axial_through_hole", *catalog_holes)
    if profile and any(definitions.get(f"SHAFT_{kind.upper()}") for kind in catalog_codes):
        catalog = geometry_context or ShaftGeometry(faces, features, owners, profile, topology=topology,
                                                   cavity_connectivity=cavities)
        bosses = list(local_boss_candidates(catalog)) if any(definitions.get(code) for code in (
            "SHAFT_LOCAL_BOSS", "SHAFT_EXTERNAL_CYLINDER", "SHAFT_BOSS_INTERRUPTED_CYLINDER")) else []
        boss_supports = {face for _, _, supports in bosses for face in supports}
        recognizers.update({
            "SHAFT_EXTERNAL_CYLINDER": partial(shaft_external_surfaces, matches, profile,
                                               boss_supports=boss_supports, groove_floors=groove_floors),
            "SHAFT_BOSS_INTERRUPTED_CYLINDER": partial(shaft_external_surfaces, matches, profile,
                                                      boss_supports=boss_supports, interrupted=True),
            "SHAFT_EXTERNAL_CONE": partial(external_cones, catalog),
            "SHAFT_INTERNAL_ANNULAR_GROOVE": partial(internal_annular_grooves, catalog),
            "SHAFT_COUNTERBORED_HOLE": partial(counterbored_holes, catalog),
            "SHAFT_AXIAL_CONICAL_BLIND_HOLE": partial(axial_conical_blind_holes, catalog),
            "SHAFT_BALL_END": partial(ball_ends, catalog, solid),
            "SHAFT_ECCENTRIC_JOURNAL": partial(eccentric_journals, catalog),
            "SHAFT_ROUND_BOTTOM_ANNULAR_GROOVE": partial(round_bottom_annular_grooves, catalog, solid),
            "SHAFT_LOCAL_BOSS": partial(local_bosses, bosses),
            "SHAFT_AXIAL_THROUGH_HOLE": partial(through_axial_bores, catalog, solid, cavities, stepped=False),
            **{f"SHAFT_{kind.upper()}": partial(simple_shaft_holes, catalog, matches, kind) for kind in catalog_holes},
        })
        if any(definitions.get(code) for code in ("SHAFT_AXIAL_CONICAL_BLIND_HOLE", "SHAFT_AXIAL_THROUGH_HOLE")) and "SHAFT_EDGE_CHAMFER" in recognizers:
            # The enclosing hole owns its entrance cone when the complete cavity matches.
            recognizers["SHAFT_EDGE_CHAMFER"] = recognizers.pop("SHAFT_EDGE_CHAMFER")

    # 已切换编码中不依赖旧识别器结果的算法先跑，并注入匹配结果：下游旧识别器（阶梯轴、
    # 带扁位轴、组合类）仍需读取这些子特征，而正式计划会复用同一批行，避免重复执行。
    if published_recognition is not None and context is not None:
        published_recognition.prefetch(context, legacy)
    for code, recognize in recognizers.items():
        recognize_definition(code, recognize)
    if profile and recognize_slots:
        used_floors = {face for roles, _ in keyways for face in roles["floor"]} if definitions.get("SHAFT_ROUND_KEYWAY") else set()
        candidates = [*flat_slot_candidates(geometry_context, used_floors), *cylindrical_slots]
        if not definitions.get("SHAFT_KEYWAY_CANDIDATE"):
            candidates = [("axial_open_slot" if kind == "keyway_candidate" and params["openings"] else kind, roles, params)
                          for kind, roles, params in candidates]
        for code, kind in slot_codes.items():
            recognize_definition(code, partial(flat_slots, candidates, kind))
    if geometry_context is not None and (definitions.get("SHAFT_CIRCULAR_POCKET")
                                        or any(definitions.get(code) for code in pocket_codes)):
        # 槽已经认领的腔底不再重复算型腔，避免同一条几何被两套规则争用。
        claimed_floors = {face for row in matches for face in row["faceIds"]}
        pockets_found = list(pocket_cavities(geometry_context, claimed_floors))
        for code, kind in pocket_codes.items():
            recognize_definition(code, partial(pockets, pockets_found, kind))
        recognize_definition("SHAFT_CIRCULAR_POCKET", partial(circular_pockets, geometry_context))
    thread_codes = [code for code, definition in definitions.items()
                    if code.endswith(("_INTERNAL_THREAD", "_EXTERNAL_THREAD")) and definition]
    if thread_codes:
        candidates = thread_candidates(faces, pmi["annotations"])
        for code in thread_codes:
            recognize_definition(code, partial(threads, candidates, code.removeprefix("SHAFT_").lower()))
    recognize_definition("SHAFT_EDGE_FILLET", partial(independent_rounds, rounds, matches))
    if geometry_context is not None:
        # 专门规则先认领，剩下面再按"局部非回转外轮廓 / 自由曲面区域"归集。
        claimed = {face for row in matches for face in row["faceIds"]}
        shaped = [*inclined_flats(geometry_context, claimed), *stepped_flats(geometry_context, claimed),
                  *polygonal_seats(geometry_context, claimed)]
        for code, kind in profile_codes.items():
            recognize_definition(code, partial(outer_profiles, shaped, kind))
        claimed = {face for row in matches for face in row["faceIds"]}
        regions = [*freeform_regions(geometry_context, claimed), *irregular_profiles(geometry_context, claimed)]
        for code, kind in region_codes.items():
            recognize_definition(code, partial(outer_profiles, regions, kind))
    if profile and definitions.get("SHAFT_HOLLOW_SHAFT"):
        recognize_definition("SHAFT_HOLLOW_SHAFT", partial(hollow_shaft, catalog, matches))
    if profile and definitions.get("SHAFT_STEPPED_SHAFT"):
        recognize_definition("SHAFT_STEPPED_SHAFT", partial(stepped_shaft, catalog, matches))
    if profile and definitions.get("SHAFT_INTERNAL_SHOULDER_OR_FLOOR"):
        recognize_definition("SHAFT_INTERNAL_SHOULDER_OR_FLOOR", partial(internal_shoulders_and_floors, catalog, matches))
    recognize_definition("SHAFT_CENTER_HOLE_CANDIDATE", partial(center_hole_candidates, matches))
    if profile and definitions.get("SHAFT_SHAFT_WITH_FLATS"):
        recognize_definition("SHAFT_SHAFT_WITH_FLATS", partial(shaft_with_flats, catalog, matches))
    # 组合类放在最后：依赖子特征已经命中，自身不新增几何面。
    combinations = {
        "SHAFT_KEYED_SHAFT": partial(keyed_shaft, matches),
        "SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE": partial(intersecting_oil_passages, matches, cavities),
        "SHAFT_THREADED_PISTON_ROD_CANDIDATE": partial(threaded_piston_rod, matches),
        "SHAFT_COMPOUND_SHAFT": partial(compound_shaft, matches),
        "SHAFT_HOLE_PATTERN": partial(hole_patterns, matches),
    }
    for code, recognize in combinations.items():
        recognize_definition(code, recognize)
    if recognition_trial is not None:
        recognition_trial(context, pmi["stepSha256"], legacy)
    dynamic = None
    if published_recognition is not None:
        dynamic = published_recognition(context, pmi["stepSha256"], legacy)
        # Algorithms prefetched before the repository pass were already injected into ``matches``
        # with their final identifiers, so the published pass must not append them twice.
        known = {row["id"] for row in matches}
        matches.extend([row for row in dynamic.pop("features") if row["id"] not in known])
    round_transitions = round_inventory(rounds, matches)
    if profile:
        profile["arcs"] = profile_round_arcs(profile, rounds, topology)
    features.extend(matches)
    link_features(pmi, matches)
    bounds = solid.BoundingBox()
    triangle_count = None
    if not measure_features_only:
        emit("MESHING")
        triangle_count = export_glb(faces, geometry, directory / "model.glb")
    emit("VALIDATING")
    ids = {row["id"] for row in geometry}
    mapped = features + round_transitions + (profile["segments"] + profile["arcs"] if profile else [])
    if len(ids) != len(geometry) or any(not set(item["faceIds"] + item.get("supportFaceIds", [])) <= ids for item in mapped):
        raise ValueError("INVALID_FACE_MAP")
    from step_pmi_job_recognition import recognize_job_graphics

    if not measure_features_only:
        recognize_job_graphics(source, pmi, directory.name, on_start=lambda: emit("RECOGNIZING_PMI"))
    feature_fusion = {}
    if hints:
        feature_fusion["nativeCandidates"] = native_candidates(hints, matches)
        feature_fusion["nativeSearchCandidates"] = native_round_search(hints, round_transitions, matches)
    if shadow_python:
        emit("SHADOW_RECOGNITION")
        external = (shadow_report(shadow_python, source, shadow_input_hash, step_faces, registry, matches, profile,
                                  measurement=measure_features_only)
                    if shadow_input_hash == pmi["stepSha256"] else {"status": "INPUT_MISMATCH"})
        feature_fusion["quiddity"] = external
        feature_fusion["uncoveredGeometryIds"] = sorted(ids - {face for row in matches for face in row["faceIds"]})
    data = {
        "unit": "mm", "engine": "Open CASCADE (OCP)", "geometry": geometry, "features": features,
        "shaftProfile": profile,
        "roundTransitions": round_transitions,
        "topology": {"edges": topology.export()},
        "cavityConnectivity": cavities,
        "featureDefinitions": definitions,
        "manufacturingPlan": {"skipped": skipped, **({"dynamic": dynamic} if dynamic is not None else {})},
        "pmi": pmi,
        **({"featureFusion": {"schemaVersion": 1, "mode": "shadow", "jobId": directory.name,
                              "stepSha256": pmi["stepSha256"], **feature_fusion}} if feature_fusion else {}),
        **({"nativeFusion": fusion} if fusion is not None else {}),
        "warnings": ["基础几何识别覆盖平面、外圆、基础孔及部分倒角和圆角。相交孔和复杂面组需人工核对。"],
        "triangleCount": triangle_count, "volumeMm3": round(solid.Volume(), 6),
        "sizeMm": [round(value, 6) for value in (bounds.xlen, bounds.ylen, bounds.zlen)],
    }
    if dynamic is not None and dynamic.get("reviewRequired"):
        data["warnings"].append("动态加工特征识别存在异常或面归属冲突，正式保存前需要重新解析。")
    (directory / "result.json").write_text(json.dumps(data, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    try:
        directory = Path(sys.argv[1])
        published = None
        if (directory / "published-feature-plan.json").is_file():
            from published_recognition import published_recognition

            published = published_recognition(directory)
        provider = None
        measure_features_only = len(sys.argv) == 4 and sys.argv[3] == '--measure-features'
        if len(sys.argv) > 3 and not measure_features_only:
            fusion_root = Path(__file__).resolve().parents[2] / 'services' / 'catia-parser'
            sys.path.insert(0, str(fusion_root))
            from app.fusion.pre_recognition import fuse_native_evidence

            provider = partial(fuse_native_evidence, acquisition=json.loads(sys.argv[3]))
        analyze(directory, sys.argv[2], published_recognition=published, fusion_provider=provider,
                measure_features_only=measure_features_only)
    except ModuleNotFoundError:
        emit("FAILED", code="ENGINE_UNAVAILABLE")
        sys.exit(1)
    except ValueError as error:
        emit("FAILED", code=str(error))
        sys.exit(1)
    except Exception:
        emit("FAILED", code="PARSE_FAILED")
        sys.exit(1)
