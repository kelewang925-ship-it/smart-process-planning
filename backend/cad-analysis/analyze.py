import json
import math
import struct
import sys
from pathlib import Path
from time import perf_counter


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


def load_shape(source):
    from cadquery import importers

    with source.open("rb") as stream:
        if not stream.read(256).lstrip(b"\xef\xbb\xbf \r\n\t").startswith(b"ISO-10303-21;"):
            raise ValueError("INVALID_STEP")
    try:
        roots = importers.importStep(str(source)).vals()
    except Exception as error:
        raise ValueError("INVALID_STEP") from error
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


def describe_faces(faces, solid):
    geometry = []
    features = []
    hole_boundaries = {}
    pairs = half_cylinder_pairs(faces)
    face_ids = [f"S001-F{index:06}" for index in range(1, len(faces) + 1)]
    for index, face in enumerate(faces):
        face_id = face_ids[index]
        kind = face.geomType().lower()
        row = {"id": face_id, "kind": kind, "areaMm2": round(face.Area(), 6)}
        geometry.append(row)
        mate = pairs.get(index)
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
        else:
            continue
        feature = {
            "id": f"F{len(features) + 1:03}", "type": feature_type,
            "faceIds": [face_id] if mate is None else [face_id, face_ids[mate]],
            "source": "geometry", "status": "pending", "parameters": params,
            "requirements": {"tolerance": None, "roughness": None},
        }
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
    return geometry, features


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


def analyze(directory, kind):
    if kind == "CATPART":
        emit("CONVERTING")
        convert(directory)
    emit("IMPORTING")
    source = directory / "input.step"
    if source.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("MODEL_LIMIT")
    solid = load_shape(source)
    faces = solid.Faces()
    if not faces or len(faces) > 1500:
        raise ValueError("MODEL_LIMIT")
    emit("RECOGNIZING")
    geometry, features = describe_faces(faces, solid)
    bounds = solid.BoundingBox()
    emit("MESHING")
    triangle_count = export_glb(faces, geometry, directory / "model.glb")
    emit("VALIDATING")
    ids = {row["id"] for row in geometry}
    if len(ids) != len(geometry) or any(not set(feature["faceIds"]) <= ids for feature in features):
        raise ValueError("INVALID_FACE_MAP")
    data = {
        "unit": "mm", "engine": "Open CASCADE (OCP)", "geometry": geometry, "features": features,
        "warnings": ["首版识别平面、外圆及基础孔候选。相交孔、槽及其他复杂面组由人工核对。",
                     "公差、粗糙度和 PMI 当前未提取。"],
        "triangleCount": triangle_count, "volumeMm3": round(solid.Volume(), 6),
        "sizeMm": [round(value, 6) for value in (bounds.xlen, bounds.ylen, bounds.zlen)],
    }
    (directory / "result.json").write_text(json.dumps(data, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    try:
        analyze(Path(sys.argv[1]), sys.argv[2])
    except ModuleNotFoundError:
        emit("FAILED", code="ENGINE_UNAVAILABLE")
        sys.exit(1)
    except ValueError as error:
        emit("FAILED", code=str(error))
        sys.exit(1)
    except Exception:
        emit("FAILED", code="PARSE_FAILED")
        sys.exit(1)
