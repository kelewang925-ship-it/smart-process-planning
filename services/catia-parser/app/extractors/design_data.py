"""原生设计数据提取（阶段三）。

在 V5R20 实测基础上，把 CATIA 侧可稳定读取的设计事实搬到统一结构：

- 参数：name / value / valueAsString(带单位) / unitType / 归属特征
- 草图：几何元素(type+name) + 约束(type/name/dimension 值)
- 特征树：Body → Shapes，Shape 从名称推断类别并挂接 Sketch
- 尺寸：草图约束中的 dimension 值（区别于阶段四的 PMI 标注尺寸）
- 材料：density（R20 上 MaterialManager 不可用，只记可验证的事实）
- 几何引用：user_surfaces + 特征路径（供阶段五 OCCT 配对使用）

只读。任何单点失败都记录到 issues，不影响整体产出。
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable

from .features import _safe, _collection_names

MAX_PARAMETERS = 500
MAX_SKETCH_GEOMETRIES = 400
MAX_SKETCH_CONSTRAINTS = 400

# CatGeometricType → 中文名（pycatia enumeration/enums.py）
GEOMETRY_TYPES = {
    0: "unknown", 1: "axis2D", 2: "point2D", 3: "line2D", 4: "controlPoint2D",
    5: "circle2D", 6: "hyperbola2D", 7: "parabola2D", 8: "ellipse2D",
    9: "spline2D", 10: "point", 11: "line", 12: "plane",
}
# CatConstraintType 常见值（枚举在 R20 无 python 绑定时用整数）
CONSTRAINT_TYPES = {
    0: "unknown", 1: "distance", 2: "coincidence", 3: "parallel", 4: "perpendicular",
    5: "horizontal", 6: "vertical", 7: "tangent", 8: "parallel", 9: "concentric",
    10: "symmetry", 11: "equidistance", 12: "angle", 13: "radius", 14: "diameter",
    15: "fixed", 16: "collinear", 17: "confinement", 18: "midpoint",
}

# Shape 名称前缀 → 设计特征类别（名称是 R20 上稳定可读的唯一线索）
SHAPE_KINDS = (
    ("旋转体", "shaft"), ("凹槽", "groove"), ("圆形阵列", "pattern"),
    ("倒角色带", "chamfer_band"), ("倒圆角", "fillet"), ("倒角", "chamfer"),
    ("孔", "hole"), ("凸台", "pad"), ("草图", "sketch"), ("螺纹", "thread"),
)

# 匹配数值后缀：360deg / 25mm / -1.5e3bar → 单位部分
_UNIT_RE = re.compile(r"^[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?\s*(.*)$")


def _unit_of(value_string: str | None) -> str | None:
    if not value_string:
        return None
    text = value_string.strip()
    if text.startswith("true") or text.startswith("false"):
        return "bool"
    match = _UNIT_RE.match(text)
    return match.group(1).strip() or None if match else None


def _kind_of(name: str | None) -> str | None:
    if not name:
        return None
    for prefix, kind in SHAPE_KINDS:
        if name.startswith(prefix):
            return kind
    return None


def _owner_of(name: str | None) -> str | None:
    """参数全名形如 零件\\几何体\\旋转体.1\\草图.1\\偏移.19\\Offset。"""
    if not name:
        return None
    parts = [part for part in name.replace("/", "\\").split("\\") if part]
    for segment in reversed(parts):
        kind = _kind_of(segment)
        if kind:
            return segment
    return None


def _read_parameter(parameter: Any, index: int) -> dict[str, Any]:
    raw = parameter.com_object
    name = _safe(lambda: str(parameter.name))
    value = _safe(lambda: raw.Value)
    value_string = _safe(lambda: raw.ValueAsString())
    unit = _unit_of(value_string if isinstance(value_string, str) else None)
    row: dict[str, Any] = {
        "index": index,
        "name": name,
        "value": value,
        "valueAsString": value_string if isinstance(value_string, str) else None,
        "unit": unit,
        "owner": _owner_of(name),
    }
    return row


def extract_parameters(part: Any) -> dict[str, Any]:
    parameters = _safe(lambda: part.parameters)
    rows: list[dict[str, Any]] = []
    issues: list[dict[str, str]] = []
    total = _safe(lambda: parameters.count, 0) or 0
    for index in range(1, min(total, MAX_PARAMETERS) + 1):
        try:
            item = _safe(lambda i=index: parameters.item(i))
            if item is None:
                continue
            rows.append(_read_parameter(item, index))
        except Exception as error:  # noqa: BLE001
            issues.append({"code": "PARAM_READ_FAILED", "message": f"#{index}: {error}"})
    owners: dict[str, int] = {}
    for row in rows:
        if row["owner"]:
            owners[row["owner"]] = owners.get(row["owner"], 0) + 1
    return {
        "count": total,
        "truncated": total > MAX_PARAMETERS,
        "parameters": rows,
        "ownerCounts": owners,
        "issues": issues,
    }


def _read_constraint(constraint: Any, index: int) -> dict[str, Any] | None:
    raw = constraint.com_object
    ctype = _safe(lambda: int(raw.Type))
    row: dict[str, Any] = {
        "index": index,
        "name": _safe(lambda: str(raw.Name)),
        "type": ctype,
        "typeName": CONSTRAINT_TYPES.get(ctype) if ctype is not None else None,
        "mode": _safe(lambda: int(raw.Mode)),
        "status": _safe(lambda: int(raw.Status)),
        "dimension": None,
    }
    # Dimension 只有尺寸类约束才有；几何约束调用会失败，属常态
    dimension = _safe(lambda: raw.Dimension)
    if dimension is not None:
        value = _safe(lambda: dimension.Value)
        value_string = _safe(lambda: dimension.ValueAsString())
        row["dimension"] = {
            "value": value,
            "valueAsString": value_string if isinstance(value_string, str) else None,
        }
    return row


def _read_geometry(geometry: Any, index: int) -> dict[str, Any]:
    gtype = _safe(lambda: int(geometry.geometric_type))
    return {
        "index": index,
        "name": _safe(lambda: str(geometry.name)),
        "type": gtype,
        "typeName": GEOMETRY_TYPES.get(gtype) if gtype is not None else None,
    }


def extract_sketches(part: Any) -> dict[str, Any]:
    """遍历所有 Body 下的草图，读几何元素与约束。"""
    sketches: list[dict[str, Any]] = []
    issues: list[dict[str, str]] = []
    bodies = _safe(lambda: part.bodies)
    body_count = _safe(lambda: bodies.count, 0) or 0
    for body_index in range(1, body_count + 1):
        body = _safe(lambda i=body_index: bodies.item(i))
        if body is None:
            continue
        body_name = _safe(lambda b=body: str(b.name))
        collection = _safe(lambda b=body: b.sketches)
        if collection is None:
            continue
        count = _safe(lambda: collection.count, 0) or 0
        for sketch_index in range(1, count + 1):
            sketch = _safe(lambda i=sketch_index: collection.item(i))
            if sketch is None:
                continue
            row: dict[str, Any] = {
                "body": body_name,
                "name": _safe(lambda s=sketch: str(s.name)),
                "geometry": [],
                "constraints": [],
            }
            geometries = _safe(lambda s=sketch: s.geometric_elements)
            if geometries is not None:
                gcount = _safe(lambda: geometries.count, 0) or 0
                for index in range(1, min(gcount, MAX_SKETCH_GEOMETRIES) + 1):
                    try:
                        item = _safe(lambda i=index: geometries.item(i))
                        if item is not None:
                            row["geometry"].append(_read_geometry(item, index))
                    except Exception as error:  # noqa: BLE001
                        issues.append({"code": "SKETCH_GEOMETRY_FAILED", "message": f"{row['name']}#{index}: {error}"})
            constraints = _safe(lambda s=sketch: s.constraints)
            if constraints is not None:
                ccount = _safe(lambda: constraints.count, 0) or 0
                for index in range(1, min(ccount, MAX_SKETCH_CONSTRAINTS) + 1):
                    try:
                        item = _safe(lambda i=index: constraints.item(i))
                        if item is not None:
                            record = _read_constraint(item, index)
                            if record is not None:
                                row["constraints"].append(record)
                    except Exception as error:  # noqa: BLE001
                        issues.append({"code": "SKETCH_CONSTRAINT_FAILED", "message": f"{row['name']}#{index}: {error}"})
            row["geometryCount"] = _safe(lambda g=geometries: g.count, 0) if geometries is not None else 0
            row["constraintCount"] = _safe(lambda c=constraints: c.count, 0) if constraints is not None else 0
            row["dimensionCount"] = sum(1 for c in row["constraints"] if c["dimension"])
            sketches.append(row)
    return {"count": len(sketches), "sketches": sketches, "issues": issues}


def extract_feature_tree(part: Any) -> dict[str, Any]:
    """Body → Shapes 树，Shape 从名称推断类别并关联 Sketch。"""
    bodies: list[dict[str, Any]] = []
    bodies_collection = _safe(lambda: part.bodies)
    total = _safe(lambda: bodies_collection.count, 0) or 0
    for body_index in range(1, total + 1):
        body = _safe(lambda i=body_index: bodies_collection.item(i))
        if body is None:
            continue
        shapes_collection = _safe(lambda b=body: b.shapes)
        shapes: list[dict[str, Any]] = []
        scount = _safe(lambda c=shapes_collection: c.count, 0) or 0
        for index in range(1, scount + 1):
            shape = _safe(lambda i=index: shapes_collection.item(i))
            if shape is None:
                continue
            name = _safe(lambda s=shape: str(s.name))
            sketch_name = _safe(lambda r=shape.com_object: str(r.Sketch.Name))
            shapes.append({
                "index": index,
                "name": name,
                "kind": _kind_of(name),
                "sketch": sketch_name,
            })
        bodies.append({
            "index": body_index,
            "name": _safe(lambda b=body: str(b.name)),
            "shapeCount": scount,
            "shapes": shapes,
        })
    return {"bodies": bodies, "shapeTotal": sum(len(b["shapes"]) for b in bodies)}


def _parameter_text(row: dict[str, Any]) -> str | None:
    """Value 为 null 的枚举参数仍有 ValueAsString，优先取字符串。"""
    text = row.get("valueAsString")
    if isinstance(text, str) and text.strip():
        return text
    value = row.get("value")
    return str(value) if value is not None else None


def extract_material(part: Any, parameters: list[dict[str, Any]]) -> dict[str, Any]:
    """材料信息 = Part.Density + 参数中的材料牌号/类型/热处理/表面处理。

    R20 上 MaterialManager 不可达，但 CATIA 把材料与工艺要求存成了字符串参数，
    这些才是制造数据包真正需要的字段。
    """
    density = _safe(lambda: part.density)
    fields: dict[str, Any] = {}
    matching: list[dict[str, str]] = []
    for row in parameters:
        name = row.get("name") or ""
        text = _parameter_text(row)
        if not text:
            continue
        if name.endswith("\\材料") or name.endswith("\\材料牌号") or "\\材料标准\\" in name:
            key = "grade" if "\\材料标准\\" in name or "Cr" in text else "type"
            fields[key] = text
            matching.append({"parameter": name, "value": text, "field": key})
        elif name.endswith("\\热处理\\1") or "\\热处理\\" in name:
            fields.setdefault("heatTreatment", []).append(text)
            matching.append({"parameter": name, "value": text, "field": "heatTreatment"})
        elif "\\表面处理\\" in name:
            fields.setdefault("surfaceTreatment", []).append(text)
            matching.append({"parameter": name, "value": text, "field": "surfaceTreatment"})
        elif "\\特种检查\\" in name:
            fields.setdefault("specialInspection", []).append(text)
            matching.append({"parameter": name, "value": text, "field": "specialInspection"})
    # 属性表中的"材料牌号"常为空，取注释里真实填写的牌号
    grade = fields.get("grade")
    if not grade:
        grade = next((item["value"] for item in matching if "Cr" in item["value"]), None)
    if grade:
        fields["grade"] = grade
    return {
        "density": density,
        "densityUnit": "kg/m3" if density is not None else None,
        "grade": grade,
        "type": fields.get("type"),
        "heatTreatment": fields.get("heatTreatment", []),
        "surfaceTreatment": fields.get("surfaceTreatment", []),
        "specialInspection": fields.get("specialInspection", []),
        "sources": matching,
        "source": "Part.Density + 字符串参数",
        "materialManagerAvailable": False,
        "note": "V5R20 上 Part.MaterialManager / Material / Document.Materials 均不可达；"
                "材料牌号与工艺要求从 CATIA 字符串参数（零件注释/热表处理注释）读取。",
    }


def extract_notes(parameters: list[dict[str, Any]]) -> dict[str, Any]:
    """零件注释与热表处理注释：未注公差、粗糙度、工艺要求。"""
    notes: dict[str, list[str]] = {}
    for row in parameters:
        name = row.get("name") or ""
        text = _parameter_text(row)
        if not text or "\\零件注释\\" not in name and "\\热表处理注释\\" not in name:
            continue
        if "\\材料标准\\" in name or "\\热处理\\" in name or "\\表面处理\\" in name or "\\特种检查\\" in name:
            continue  # 已归入 material
        tail = name.rsplit("\\", 1)[-1]
        category = name.split("\\")[-3] if len(name.split("\\")) >= 3 else "other"
        notes.setdefault(category, []).append(f"{tail}: {text}")
    return {"notes": notes, "count": sum(len(v) for v in notes.values())}


def extract_attributes(parameters: list[dict[str, Any]]) -> dict[str, Any]:
    """零件属性表：编号、代号、名称、分类、密级等。"""
    attributes: dict[str, str] = {}
    for row in parameters:
        name = row.get("name") or ""
        text = _parameter_text(row)
        if not text or "\\属性\\" not in name:
            continue
        key = name.rsplit("\\", 1)[-1]
        attributes[key] = text
    for row in parameters:
        name = row.get("name") or ""
        if name.endswith("\\零件编号") or name.endswith("\\产品描述"):
            key = name.rsplit("\\", 1)[-1]
            text = _parameter_text(row)
            if text:
                attributes.setdefault(key, text)
    return {"attributes": attributes, "count": len(attributes)}


def extract_geometry_refs(part: Any) -> dict[str, Any]:
    """原生几何引用：用户曲面 + 轴系 + 特征路径（供阶段五配对）。"""
    user_surfaces = _safe(lambda: part.user_surfaces)
    axis_systems = _safe(lambda: part.axis_systems)
    surface_count = _safe(lambda: user_surfaces.count, 0) if user_surfaces is not None else 0
    surface_names: list[str] | None = None
    if surface_count:
        names = _collection_names(user_surfaces)
        # R20 上 Item() 会抛 COM 错误，只能得到 count；区分"没有名字"和"枚举失败"
        surface_names = names if names else None
    return {
        "userSurfaces": surface_names,
        "userSurfaceCount": surface_count,
        "userSurfacesEnumerated": surface_names is not None or surface_count == 0,
        "axisSystems": _collection_names(axis_systems) if axis_systems is not None else [],
        "axisSystemCount": _safe(lambda: axis_systems.count, 0) if axis_systems is not None else 0,
        "note": "V5R20 上 UserSurfaces.Item() 抛 COM 错误：可读 count 但无法枚举名称；FTA 面引用只到特征级（见 PMI geometryRefs）。",
    }


def extract_design_data(part: Any) -> dict[str, Any]:
    """一次性采集阶段三全部原生设计数据。"""
    parameters = extract_parameters(part)
    sketches = extract_sketches(part)
    feature_tree = extract_feature_tree(part)
    rows = parameters["parameters"]
    material = extract_material(part, rows)
    geometry_refs = extract_geometry_refs(part)
    issues: list[dict[str, str]] = []
    issues.extend(parameters["issues"])
    issues.extend(sketches["issues"])
    return {
        "parameters": parameters,
        "sketches": sketches,
        "featureTree": feature_tree,
        "material": material,
        "notes": extract_notes(rows),
        "attributes": extract_attributes(rows),
        "geometryRefs": geometry_refs,
        "issues": issues,
    }


def counts(design: dict[str, Any]) -> dict[str, Any]:
    sketches = design["sketches"]
    return {
        "parameters": design["parameters"]["count"],
        "parameterValues": len(design["parameters"]["parameters"]),
        "sketches": sketches["count"],
        "sketchGeometries": sum(len(s["geometry"]) for s in sketches["sketches"]),
        "sketchConstraints": sum(len(s["constraints"]) for s in sketches["sketches"]),
        "sketchDimensions": sum(s["dimensionCount"] for s in sketches["sketches"]),
        "shapes": design["featureTree"]["shapeTotal"],
        "userSurfaces": design["geometryRefs"]["userSurfaceCount"],
    }
