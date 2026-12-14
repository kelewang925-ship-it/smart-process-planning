"""OCCT 侧的唯一规范几何注册表。

为什么要单独一层：

1. `analyze.py` 原来在 `describe_faces()` 里就地算 `S001-F000001` 这种序号，
   而 `fusion/step_faces.py` 又**重新读一遍 STEP** 生成另一套 `id=遍历序号` 的面表。
   两套序号各自遍历，顺序一旦不同就"看起来都对、其实错位"——AUD-02 的根因。
2. 规范几何 ID 必须是**作业内唯一来源**：识别、映射、PMI 关联、界面显示都引用
   同一份注册表，不允许任何模块再自己数一遍面。

本模块只做一次遍历（入参就是 `analyze.py` 已经枚举好的 `faces`），
输出的 `geometryId` 与既有结果里的 `S001-F######` 完全一致，因此不改变任何
已发布识别算法的输入。

签名字段按"能被跨引擎比对"挑选：类型、面积、周长、半径/轴线、形心、包围盒、
边/环/顶点数、邻接面数。形心与包围盒在 CATIA 侧只有在测量接口可用时才有，
所以下游映射把它们当**加分证据**，不是必要条件。
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any, Iterable

SCHEMA_VERSION = "langworld.geometry-context/v1"

try:  # OCP 与 cadquery 同源，后端环境一定有
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps
    from OCP.GeomAbs import (
        GeomAbs_BSplineSurface,
        GeomAbs_Cone,
        GeomAbs_Cylinder,
        GeomAbs_Plane,
        GeomAbs_Sphere,
        GeomAbs_Torus,
    )
except Exception:  # pragma: no cover - 仅在无 OCP 的文档环境退化
    BRepAdaptor_Surface = None  # type: ignore[assignment]
    BRepGProp = None  # type: ignore[assignment]
    GProp_GProps = None  # type: ignore[assignment]
    GeomAbs_Plane = GeomAbs_Cylinder = GeomAbs_Cone = None  # type: ignore[assignment]
    GeomAbs_Sphere = GeomAbs_Torus = GeomAbs_BSplineSurface = None  # type: ignore[assignment]

_KINDS = {}
if BRepAdaptor_Surface is not None:
    _KINDS = {
        GeomAbs_Plane: "plane",
        GeomAbs_Cylinder: "cylinder",
        GeomAbs_Cone: "cone",
        GeomAbs_Sphere: "sphere",
        GeomAbs_Torus: "torus",
        GeomAbs_BSplineSurface: "bspline",
    }

# 面积/长度比对容差：相对 + 绝对，两项都过才算一致。
AREA_REL_TOL = 1e-3
AREA_ABS_TOL = 1e-4
LENGTH_REL_TOL = 1e-3
LENGTH_ABS_TOL = 1e-3


def geometry_id(index: int) -> str:
    """与既有 `analyze.describe_faces` 完全一致的作业内规范 ID。"""
    return f"S001-F{index:06d}"


def _round(value: Any, digits: int = 6) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(number) or math.isinf(number):
        return None
    return round(number, digits)


def _vec(vector: Any, digits: int = 6) -> list[float] | None:
    try:
        return [_round(vector.x, digits), _round(vector.y, digits), _round(vector.z, digits)]
    except Exception:  # noqa: BLE001 - 不同包装对象的取法不同
        try:
            return [_round(vector.X(), digits), _round(vector.Y(), digits), _round(vector.Z(), digits)]
        except Exception:  # noqa: BLE001
            return None


def _bbox(face: Any) -> list[float] | None:
    try:
        box = face.BoundingBox()
        return [_round(box.xmin), _round(box.ymin), _round(box.zmin),
                _round(box.xmax), _round(box.ymax), _round(box.zmax)]
    except Exception:  # noqa: BLE001
        return None


def _surface_facts(face: Any) -> dict[str, Any]:
    """曲面参数：半径、轴线、半锥角、环面主/次半径、参数域。"""
    facts: dict[str, Any] = {}
    if BRepAdaptor_Surface is None:
        return facts
    try:
        surface = BRepAdaptor_Surface(face.wrapped, True)
    except Exception:  # noqa: BLE001
        return facts
    try:
        kind = _KINDS.get(surface.GetType())
        if kind:
            facts["kind"] = kind
    except Exception:  # noqa: BLE001
        pass
    try:
        u0, u1 = float(surface.FirstUParameter()), float(surface.LastUParameter())
        v0, v1 = float(surface.FirstVParameter()), float(surface.LastVParameter())
        facts["parameterRange"] = [_round(u0, 4), _round(u1, 4), _round(v0, 4), _round(v1, 4)]
        # 整周圆柱/圆锥：参数域跨满 2π（CATIA 侧拿不到这个信息，只作规范侧佐证）
        if u1 - u0 > 2 * math.pi - 1e-3:
            facts["fullPeriodU"] = True
    except Exception:  # noqa: BLE001
        pass
    kind = facts.get("kind")
    try:
        if kind == "cylinder":
            cylinder = surface.Cylinder()
            facts["radiusMm"] = _round(cylinder.Radius())
            facts["diameterMm"] = _round(cylinder.Radius() * 2)
            facts["axisPoint"] = _vec(cylinder.Axis().Location())
            facts["axisDir"] = _vec(cylinder.Axis().Direction())
        elif kind == "cone":
            cone = surface.Cone()
            facts["radiusMm"] = _round(cone.RefRadius())
            facts["semiAngleDeg"] = _round(math.degrees(cone.SemiAngle()))
            facts["apexMm"] = _vec(cone.Apex())
            facts["axisPoint"] = _vec(cone.Axis().Location())
            facts["axisDir"] = _vec(cone.Axis().Direction())
        elif kind == "torus":
            torus = surface.Torus()
            facts["radiusMm"] = _round(torus.MajorRadius())
            facts["minorRadiusMm"] = _round(torus.MinorRadius())
            facts["axisPoint"] = _vec(torus.Axis().Location())
            facts["axisDir"] = _vec(torus.Axis().Direction())
        elif kind == "sphere":
            sphere = surface.Sphere()
            facts["radiusMm"] = _round(sphere.Radius())
            facts["centerMm"] = _vec(sphere.Location())
    except Exception:  # noqa: BLE001 - 参数读不到不算失败
        pass
    return facts


def _adjacency(faces: list[Any]) -> dict[int, list[int]]:
    """按共享边归并邻接面（只做一次，供映射做拓扑约束）。"""
    by_edge: dict[int, list[int]] = {}
    owners: dict[int, list[int]] = {}
    for index, face in enumerate(faces, start=1):
        try:
            edges = face.Edges()
        except Exception:  # noqa: BLE001
            continue
        for edge in edges:
            try:
                key = edge.hashCode()
            except Exception:  # noqa: BLE001
                continue
            by_edge.setdefault(key, []).append(index)
    for key, members in by_edge.items():
        unique = sorted(set(members))
        if len(unique) < 2:
            continue
        for member in unique:
            owners.setdefault(member, [])
            owners[member].extend(other for other in unique if other != member)
    return {index: sorted(set(neighbours)) for index, neighbours in owners.items()}


def _perimeter(face: Any) -> float | None:
    """面的边长总和（周长）。

    注意：cadquery 2.8 的 `Face` **没有** `Length()` 方法，之前直接调用会抛
    `AttributeError`，于是注册表里 213 个面的 `perimeterMm` 全是 `null`——
    "周长"这条独立证据从来没生效过，映射只能退化成"面积 + 位置"两项。
    这里改用 OCC 的线性属性精确求和，失败再退回逐边累加。
    """
    if BRepGProp is not None and GProp_GProps is not None:
        try:
            props = GProp_GProps()
            BRepGProp.LinearProperties_s(face.wrapped, props, 1e-7, True)
            mass = float(props.Mass())
            if mass > 0:
                return _round(mass)
        except Exception:  # noqa: BLE001
            pass
    total = 0.0
    seen = False
    try:
        for edge in face.Edges():
            try:
                total += float(edge.Length())
                seen = True
            except Exception:  # noqa: BLE001
                continue
    except Exception:  # noqa: BLE001
        return None
    return _round(total) if seen and total > 0 else None


def signature_of(record: dict[str, Any]) -> str:
    """面签名摘要：用于跨作业快速比较，不替代完整比对。"""
    core = {key: record.get(key) for key in (
        "kind", "areaMm2", "perimeterMm", "radiusMm", "diameterMm", "minorRadiusMm",
        "semiAngleDeg", "centroidMm", "bboxMm", "axisDir")}
    return hashlib.sha256(json.dumps(core, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()[:16]


def _half_band(face, record, seam_ids):
    """Two semicircular rims and two meridians of a single periodic patch."""
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    if record["kind"] not in ("cylinder", "cone", "torus") or record.get("wireCount") != 1:
        return None
    edges = face.Edges()
    if len(edges) != 4:
        return None
    rings, seams = [], []
    for edge in edges:
        if edge.geomType() == "CIRCLE":
            circle = BRepAdaptor_Curve(edge.wrapped).Circle()
            direction = circle.Axis().Direction().Coord()
            dot = sum(a*b for a, b in zip(direction, record["axisDir"]))
            if abs(dot) > 0.999998:
                if not math.isclose(edge.Length(), math.pi * circle.Radius(), abs_tol=1e-5):
                    return None
                rings.append({"center": _vec(circle.Location()), "radius": _round(circle.Radius()),
                              "mid": _vec(edge.positionAt(0.5))})
                continue
        if edge.geomType() != ("CIRCLE" if record["kind"] == "torus" else "LINE"):
            return None
        # CadQuery equality uses IsSame, including location but ignoring orientation.
        seams.append(seam_ids.setdefault(edge, len(seam_ids) + 1))
    if len(rings) == 2 and len(set(seams)) == 2:
        return {"rings": rings, "seams": sorted(seams)}
    return None


def build_registry(faces: list[Any], *, source: dict[str, Any] | None = None) -> dict[str, Any]:
    """对已枚举的面只做一次签名提取，产出规范几何注册表。"""
    adjacency = _adjacency(faces)
    seam_ids = {}
    records: list[dict[str, Any]] = []
    for index, face in enumerate(faces, start=1):
        record: dict[str, Any] = {"geometryId": geometry_id(index), "ordinal": index}
        try:
            record["nativeKinds"] = [str(face.geomType()).lower()]
        except Exception:  # noqa: BLE001
            record["nativeKinds"] = []
        surface = _surface_facts(face)
        record["kind"] = surface.pop("kind", None) or (record["nativeKinds"][0] if record["nativeKinds"] else "other")
        record.update(surface)
        try:
            record["areaMm2"] = _round(face.Area())
        except Exception:  # noqa: BLE001
            record["areaMm2"] = None
        record["perimeterMm"] = _perimeter(face)
        try:
            record["centroidMm"] = _vec(face.Center())
        except Exception:  # noqa: BLE001
            record["centroidMm"] = None
        record["bboxMm"] = _bbox(face)
        if record["kind"] == "plane":
            try:
                record["normal"] = _vec(face.normalAt())
            except Exception:  # noqa: BLE001
                record["normal"] = None
        try:
            record["edgeCount"] = len(face.Edges())
        except Exception:  # noqa: BLE001
            record["edgeCount"] = None
        try:
            record["wireCount"] = len(face.Wires())
        except Exception:  # noqa: BLE001
            record["wireCount"] = None
        try:
            record["vertexCount"] = len(face.Vertices())
        except Exception:  # noqa: BLE001
            record["vertexCount"] = None
        record["neighbourGeometryIds"] = [geometry_id(item) for item in adjacency.get(index, [])]
        try:
            band = _half_band(face, record, seam_ids)
        except Exception:  # Optional boundary evidence must never prevent STEP import.
            band = None
        if band:
            record["halfBand"] = band
        record["signature"] = signature_of(record)
        records.append(record)

    by_kind: dict[str, int] = {}
    for record in records:
        by_kind[record["kind"]] = by_kind.get(record["kind"], 0) + 1
    diameters = sorted({record["diameterMm"] for record in records
                        if record["kind"] == "cylinder" and record.get("diameterMm")})
    return {
        "schemaVersion": SCHEMA_VERSION,
        "source": source or {},
        "inventory": {
            "faceCount": len(records),
            "byKind": by_kind,
            "cylinderDiameters": diameters,
            "adjacencyPairs": sum(len(values) for values in adjacency.values()) // 2,
        },
        "faces": records,
    }


def write_context(directory: Any, registry: dict[str, Any]) -> Any:
    from pathlib import Path

    target = Path(directory) / "geometry-context.json"
    target.write_text(json.dumps(registry, ensure_ascii=False, allow_nan=False,
                                 separators=(",", ":")), encoding="utf-8")
    return target


def index_by_id(registry: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {record["geometryId"]: record for record in registry.get("faces") or []}


def within(measured: Any, expected: Any, *, rel: float = AREA_REL_TOL,
           absolute: float = AREA_ABS_TOL) -> bool:
    """两个量是否在容差内一致。任一侧缺失一律 False，不用默认值兜底。"""
    try:
        left, right = float(measured), float(expected)
    except (TypeError, ValueError):
        return False
    return abs(left - right) <= max(absolute, abs(right) * rel)


def face_brief(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"geometryId": record["geometryId"], "kind": record["kind"],
             "areaMm2": record.get("areaMm2")} for record in records]
