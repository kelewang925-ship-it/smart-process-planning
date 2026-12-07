"""OCCT workpiece snapshots from a published STEP and structured shaft operations."""

import json
import math
import re
import sys
from html import escape
from pathlib import Path

from cadquery import Plane, Shape, Solid, Vector, Workplane, exporters
from cadquery.occ_impl.exporters.svg import getSVG
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut

from analyze import export_glb, load_shape


def dimension(params, name):
    value = params.get(name)
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        raise ValueError(f"缺少有效的几何参数 {name}")
    return float(value)


def direction(values):
    vector = Vector(*values)
    if not math.isfinite(vector.Length) or vector.Length < 1e-8:
        raise ValueError("无有效的制造坐标轴")
    return vector.normalized()


def matching_face(feature, faces, kind, role=None):
    ids = feature.get("faceRoles", {}).get(role, []) if role else feature.get("faceIds", [])
    for face_id in ids:
        match = re.fullmatch(r"S001-F(\d{6})", face_id)
        if match and 0 < int(match[1]) <= len(faces):
            face = faces[int(match[1]) - 1]
            if face.geomType() == kind:
                return face
    raise ValueError(f"{feature['id']} 缺少匹配的已发布几何面")


def perpendicular(axis):
    reference = Vector(0, 0, 1) if abs(axis.z) < 0.9 else Vector(0, 1, 0)
    return axis.cross(reference).normalized()


def annular(radius, start, end, origin, axis, clearance):
    if radius <= 0 or radius >= clearance or end <= start:
        raise ValueError("回转加工的半径或轴向区间无效")
    point = origin + axis * start
    return Solid.makeCylinder(clearance, end - start, point, axis).cut(Solid.makeCylinder(radius, end - start, point, axis))


def blind_tool(feature, faces, diameter, span, bore_role="bore"):
    floor = matching_face(feature, faces, "PLANE", "floor")
    bore = BRepAdaptor_Surface(matching_face(feature, faces, "CYLINDER", bore_role).wrapped).Cylinder()
    normal = floor.normalAt()
    axis = direction(bore.Axis().Direction().Coord())
    if abs(normal.dot(axis)) < 0.999999:
        raise ValueError("孔底与孔轴不垂直")
    point = Vector(*bore.Location().Coord())
    anchor = point + axis * (floor.Center() - point).dot(axis)
    return Solid.makeCylinder(diameter / 2, span, anchor, normal)


def cut_tool(feature, method, faces, origin, axis, span, clearance):
    params = {**feature.get("parameters", {}), **feature.get("target", {})}
    changed = {field for field, value in feature.get("target", {}).items() if feature.get("parameters", {}).get(field) != value}
    code = feature.get("code")
    if method == "TURN" and code in {"SHAFT_EXTERNAL_CYLINDER", "SHAFT_OUTER_CYLINDER"}:
        if changed - {"diameterMm", "radialAllowanceMm"}:
            raise ValueError("车削仅支持目标直径与径向余量的修改")
        start, end = dimension(params, "startMm"), dimension(params, "endMm")
        diameter = dimension(params, "diameterMm")
        allowance = params.get("radialAllowanceMm", 0)
        radius = diameter / 2 + allowance
        return annular(radius, start, end, origin, axis, clearance), f"Φ{2 * radius:g} mm"
    if method == "TURN" and code == "SHAFT_SHOULDER_FACE":
        if changed:
            raise ValueError("台阶肩面跟随相邻外圆段成形")
        return None, f"肩面轴向位置 {dimension(params, 'stationMm'):g} mm"
    if method == "FACE" and code == "SHAFT_FACE":
        if changed:
            raise ValueError("首批端面按发布的基准面加工")
        face = matching_face(feature, faces, "PLANE")
        normal = face.normalAt()
        if abs(normal.dot(axis)) < 0.999999:
            raise ValueError("端面法向未与棒料轴线对齐")
        position = (face.Center() - origin).dot(axis)
        return Solid.makeCylinder(clearance, span, origin + axis * position, normal), f"轴向位置 {position:g} mm"
    if method == "DRILL" and code == "SHAFT_RADIAL_HOLE":
        if changed - {"diameterMm"}:
            raise ValueError("径向通孔仅支持目标孔径修改")
        surface = BRepAdaptor_Surface(matching_face(feature, faces, "CYLINDER").wrapped).Cylinder()
        normal = direction(surface.Axis().Direction().Coord())
        midpoint = origin + axis * dimension(params, "stationMm")
        line_point = Vector(*surface.Location().Coord())
        anchor = line_point + normal * (midpoint - line_point).dot(normal)
        diameter = dimension(params, "diameterMm")
        return Solid.makeCylinder(diameter / 2, clearance * 2, anchor - normal * clearance, normal), f"Φ{diameter:g} mm"
    if method == "DRILL" and code in {"SHAFT_RADIAL_BLIND_HOLE", "SHAFT_AXIAL_BLIND_HOLE", "SHAFT_INTERSECTING_OIL_HOLES"}:
        if changed - {"diameterMm"}:
            raise ValueError("首批盲孔按发布的孔底位置加工")
        diameter = dimension(params, "diameterMm")
        compound = code == "SHAFT_INTERSECTING_OIL_HOLES"
        tool = blind_tool(feature, faces, diameter, span * 2, "deepBore" if compound else "bore")
        if not compound:
            return tool, f"Φ{diameter:g} mm · 深 {dimension(params, 'depthMm'):g} mm"
        port = matching_face(feature, faces, "CYLINDER", "oilPort")
        surface = BRepAdaptor_Surface(port.wrapped).Cylinder()
        normal = direction(surface.Axis().Direction().Coord())
        midpoint = origin + axis * dimension(params, "stationMm")
        point = Vector(*surface.Location().Coord())
        anchor = point + normal * (midpoint - point).dot(normal)
        if (port.Center() - anchor).dot(normal) < 0:
            normal = -normal
        port_diameter = dimension(params, "portDiameterMm")
        return tool.fuse(Solid.makeCylinder(port_diameter / 2, clearance, anchor, normal)), f"Φ{diameter:g} mm / Φ{port_diameter:g} mm"
    if method == "MILL" and code == "SHAFT_FLAT":
        if changed:
            raise ValueError("首批扁方按发布的平面及两端边界加工")
        face = matching_face(feature, faces, "PLANE", "flat")
        normal = face.normalAt()
        if abs(normal.dot(axis)) > 1e-6:
            raise ValueError("扁方平面未与棒料轴线平行")
        start, end = dimension(params, "startMm"), dimension(params, "endMm")
        point = face.Center() + axis * ((start + end) / 2 - (face.Center() - origin).dot(axis))
        plane = Plane(origin=point, xDir=axis, normal=normal)
        return Workplane(plane).box(end - start, 2 * clearance, clearance, centered=(True, True, False)).val(), f"轴向长度 {end - start:g} mm"
    if method == "MILL" and code == "SHAFT_ROUND_KEYWAY":
        if changed:
            raise ValueError("首批圆端键槽按发布的底面及边界加工")
        face = matching_face(feature, faces, "PLANE", "floor")
        start, end = dimension(params, "startMm"), dimension(params, "endMm")
        point = face.Center() + axis * ((start + end) / 2 - (face.Center() - origin).dot(axis))
        width = dimension(params, "widthMm")
        plane = Plane(origin=point, xDir=axis, normal=face.normalAt())
        return Workplane(plane).slot2D(end - start, width).extrude(clearance).val(), f"{width:g} × {end-start:g} mm"
    if method == "GROOVE" and code == "SHAFT_RING_GROOVE":
        if changed:
            raise ValueError("首批环槽按发布的槽宽与槽底加工")
        bottom = dimension(params, "bottomDiameterMm")
        start, end = dimension(params, "startMm"), dimension(params, "endMm")
        return annular(bottom / 2, start, end, origin, axis, clearance), f"槽底 Φ{bottom:g} mm · 宽 {end-start:g} mm"
    if method == "CHAMFER" and code in {"SHAFT_CHAMFER", "SHAFT_EDGE_CHAMFER"}:
        if changed:
            raise ValueError("首批倒角按发布的圆锥面加工")
        face = matching_face(feature, faces, "CONE")
        cone = BRepAdaptor_Surface(face.wrapped).Cone()
        orientation = direction(cone.Axis().Direction().Coord())
        if abs(orientation.dot(axis)) < 0.999999:
            raise ValueError("倒角未与棒料轴线对齐")
        positions = [(vertex.Center() - origin).dot(axis) for vertex in face.Vertices()]
        start, end = min(positions), max(positions)
        point = Vector(*cone.Location().Coord())
        tangent = math.tan(cone.SemiAngle())
        base = cone.RefRadius() + (origin + axis * start - point).dot(orientation) * tangent
        top = cone.RefRadius() + (origin + axis * end - point).dot(orientation) * tangent
        lower = origin + axis * start
        blank = Solid.makeCylinder(clearance, end - start, lower, axis)
        return blank.cut(Solid.makeCone(base, top, end - start, lower, axis)), f"倒角轴向跨度 {end-start:g} mm"
    raise ValueError(f"当前几何算子不覆盖 {method} / {code}")


def export_model(shape, path, associations=None):
    faces = shape.Faces()
    mapping = [{"id": f"W-F{index:06}"} for index in range(1, len(faces) + 1)]
    if associations:
        for face, row in zip(faces, mapping):
            feature_ids = [key for key, linked in associations.items() if any(face.isSame(candidate) for candidate in linked)]
            if feature_ids:
                row["featureIds"] = feature_ids
    triangles = export_glb(faces, mapping, path)
    return {"faces": len(mapping), "triangles": triangles, "faceMap": mapping}


def cut_with_history(state, tool, associations, feature_id):
    operation = BRepAlgoAPI_Cut(state.wrapped, tool.wrapped)
    if not operation.IsDone():
        raise ValueError(f"{feature_id} 布尔差集失败")
    result = Shape.cast(operation.Shape())

    def updates(faces):
        updated = []
        for face in faces:
            changed = [*operation.Modified(face.wrapped), *operation.Generated(face.wrapped)]
            if changed:
                updated.extend(Shape.cast(item) for item in changed if not item.IsNull())
            elif not operation.IsDeleted(face.wrapped):
                updated.append(face)
        return updated

    links = {key: updates(faces) for key, faces in associations.items()}
    links[feature_id] = updates(tool.Faces())
    return result, links


def check_turn_target(shape, feature, origin, axis):
    target = feature.get("target", {})
    nominal = feature["parameters"]
    if feature.get("code") not in {"SHAFT_EXTERNAL_CYLINDER", "SHAFT_OUTER_CYLINDER"} or not (
        target.get("radialAllowanceMm") or target.get("diameterMm", nominal.get("diameterMm")) != nominal.get("diameterMm")
    ):
        return
    radius = target.get("diameterMm", nominal["diameterMm"]) / 2 + target.get("radialAllowanceMm", 0)
    start, end = nominal["startMm"], nominal["endMm"]
    for face in shape.Faces():
        if face.geomType() != "CYLINDER":
            continue
        surface = BRepAdaptor_Surface(face.wrapped).Cylinder()
        center = Vector(*surface.Location().Coord()) - origin
        cylinder_axis = direction(surface.Axis().Direction().Coord())
        position = (face.Center() - origin).dot(axis)
        if abs(surface.Radius() - radius) < 1e-5 and (center - axis * center.dot(axis)).Length < 1e-5 \
                and abs(cylinder_axis.dot(axis)) > 0.999999 and start - 1e-5 <= position <= end + 1e-5:
            return
    raise ValueError(f"{feature['id']} 工序实体未形成指定的目标外径")


def drawing(shape, operation, dimensions, axis, path):
    svg = getSVG(shape, {"width": 900, "height": 540, "projectionDir": perpendicular(axis).toTuple(),
                         "showAxes": False, "showHidden": True})
    labels = [operation, "工序状态 · 单位 mm", *[f"{row['featureId']} · {row['label']}" for row in dimensions]]
    # Keep generated engineering edges in the original view and attach the exact state values below.
    height = 540 + 24 * len(labels)
    original = re.sub(r'height="[^"]+"', f'height="{height}"', svg, count=1)
    annotations = "".join(f'<text x="18" y="{555 + index * 24}" font-size="15">{escape(label)}</text>'
                          for index, label in enumerate(labels))
    path.write_text(original.replace("</svg>", annotations + "</svg>"), encoding="utf-8")


def generate(source, previous, folder, manifest):
    final = load_shape(source)
    profile = manifest.get("profile") or {}
    segment_ends = [segment.get("to_mm", segment["from_mm"]) for segment in profile.get("segments", [])]
    if not segment_ends:
        raise ValueError("发布档案无可用的棒料坐标系")
    axis = direction(profile["axis"])
    origin = Vector(*profile["originMm"])
    dimensions = manifest.get("blank", {}).get("dimensionsMm") or []
    if len(dimensions) != 2 or any(not isinstance(value, (int, float)) or not 0 < value < 100000 for value in dimensions):
        raise ValueError("请确认棒料直径和长度")
    diameter, length = dimensions
    final_length = max(segment_ends)
    if length < final_length:
        raise ValueError("棒料长度小于零件轴向长度")
    clearance = diameter + 2
    stock = load_shape(previous) if previous else Solid.makeCylinder(diameter / 2, length, origin - axis * ((length - final_length) / 2), axis)
    original_volume = stock.Volume()
    tolerance = max(1e-5, final.Volume() * 1e-7)
    if final.cut(stock).Volume() > tolerance:
        raise ValueError("当前工件实体未完整覆盖最终零件")
    state, notes, associations = stock, [], {}
    if manifest["method"] == "SURFACE" and any(row.get("kind") == "surface_treatment" and
            (row.get("normalizedValue", {}).get("coatingThickness") or 0) > 0 for row in manifest.get("requirements", [])):
        raise ValueError("当前几何算子尚不支持有厚度的表面涂层")
    if manifest["method"] == "STOCK_CUT":
        notes.append({"featureId": "毛坯", "label": f"Φ{diameter:g} × {length:g} mm"})
    if manifest["method"] not in {"STOCK_CUT", "HEAT", "SURFACE", "INSPECT"}:
        if not manifest["features"]:
            raise ValueError("本工序缺少几何加工特征")
        source_faces = final.Faces()
        for feature in manifest["features"]:
            tool, label = cut_tool(feature, manifest["method"], source_faces, origin, axis, length + 1, clearance)
            notes.append({"featureId": feature["id"], "label": label})
            if tool is None:
                continue
            result, associations = cut_with_history(state, tool, associations, feature['id'])
            if len(result.Solids()) != 1 or not result.isValid() or final.cut(result).Volume() > tolerance:
                raise ValueError(f"{feature['id']} 材料去除超出成品保护范围或实体无效")
            state = result.Solids()[0]
            if manifest["method"] == "TURN":
                check_turn_target(state, feature, origin, axis)
    if manifest["method"] == "INSPECT" and abs(state.Volume() - final.Volume()) > tolerance:
        raise ValueError("最终计划实体仍有剩余材料，需补齐工序或修正加工目标")
    exporters.export(state, str(folder / "after.step"))
    models = {"after": export_model(state, folder / "after.glb", associations), "before": export_model(stock, folder / "before.glb")}
    volume = state.Volume()
    if original_volume - volume > tolerance:
        models["removed"] = export_model(stock.cut(state), folder / "removed.glb")
    drawing(state, manifest["operation"], notes, axis, folder / "drawing.svg")
    return {"beforeVolumeMm3": original_volume, "afterVolumeMm3": volume,
            "removedVolumeMm3": max(0, original_volume - volume), "models": models, "annotations": notes}


if __name__ == "__main__":
    target, plan, previous = sys.argv[1:]
    folder = Path(plan).parent
    try:
        output = generate(Path(target), Path(previous) if previous else None, folder, json.loads(Path(plan).read_text(encoding="utf-8")))
        print(json.dumps(output, ensure_ascii=True))
    except (ValueError, RuntimeError) as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
        sys.exit(2)
