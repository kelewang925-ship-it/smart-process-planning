"""从 STEP 提取面级几何签名（阶段五前置：配对用的"指纹库"）。

用 OCP（OCCT Python 绑定，随 cadquery 一起装好）直接算，不依赖 cad-analysis 的
result.json —— 那边只有 kind + areaMm2，做配对太弱。

每个面输出：
  id, kind, areaMm2, centroid, bbox, diameter/radius, axisPoint, axisDir, spanMm

只读，不写回任何模型。
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from OCP.Bnd import Bnd_Box
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepGProp import BRepGProp
from OCP.GeomAbs import (
    GeomAbs_BSplineSurface,
    GeomAbs_Cone,
    GeomAbs_Cylinder,
    GeomAbs_Plane,
    GeomAbs_Sphere,
    GeomAbs_Torus,
)
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS

_KINDS = {
    GeomAbs_Plane: "plane",
    GeomAbs_Cylinder: "cylinder",
    GeomAbs_Cone: "cone",
    GeomAbs_Sphere: "sphere",
    GeomAbs_Torus: "torus",
    GeomAbs_BSplineSurface: "bspline",
}


def _vec(point: Any) -> list[float]:
    return [round(float(point.X()), 4), round(float(point.Y()), 4), round(float(point.Z()), 4)]


def _kind(surface: BRepAdaptor_Surface) -> str:
    try:
        return _KINDS.get(surface.GetType(), "other")
    except Exception:  # noqa: BLE001
        return "other"


def read_faces(step_path: Path) -> list[dict[str, Any]]:
    reader = STEPControl_Reader()
    if reader.ReadFile(str(step_path)) != IFSelect_RetDone:
        raise RuntimeError(f"STEP 读取失败：{step_path}")
    reader.TransferRoots()
    shape = reader.OneShape()

    faces: list[dict[str, Any]] = []
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    index = 0
    while explorer.More():
        index += 1
        face = TopoDS.Face_s(explorer.Current())
        surface = BRepAdaptor_Surface(face, True)

        props = GProp_GProps()
        BRepGProp.SurfaceProperties_s(face, props)
        centroid = props.CentreOfMass()

        box = Bnd_Box()
        BRepBndLib.Add_s(face, box)
        bounds = list(box.Get())

        record: dict[str, Any] = {
            "id": index,
            "kind": _kind(surface),
            "areaMm2": round(float(props.Mass()), 4),
            "centroid": _vec(centroid),
            "bbox": [round(float(value), 4) for value in bounds],
        }

        try:
            if record["kind"] == "cylinder":
                cylinder = surface.Cylinder()
                record["radius"] = round(float(cylinder.Radius()), 4)
                record["diameter"] = round(float(cylinder.Radius()) * 2, 4)
                axis = cylinder.Axis()
                record["axisPoint"] = _vec(axis.Location())
                record["axisDir"] = [round(float(axis.Direction().X()), 4),
                                     round(float(axis.Direction().Y()), 4),
                                     round(float(axis.Direction().Z()), 4)]
            elif record["kind"] == "cone":
                cone = surface.Cone()
                record["radius"] = round(float(cone.RefRadius()), 4)
                axis = cone.Axis()
                record["axisPoint"] = _vec(axis.Location())
                record["axisDir"] = [round(float(axis.Direction().X()), 4),
                                     round(float(axis.Direction().Y()), 4),
                                     round(float(axis.Direction().Z()), 4)]
                record["semiAngleDeg"] = round(math.degrees(float(cone.SemiAngle())), 4)
            elif record["kind"] == "torus":
                torus = surface.Torus()
                record["radius"] = round(float(torus.MajorRadius()), 4)
                record["minorRadius"] = round(float(torus.MinorRadius()), 4)
                axis = torus.Axis()
                record["axisPoint"] = _vec(axis.Location())
                record["axisDir"] = [round(float(axis.Direction().X()), 4),
                                     round(float(axis.Direction().Y()), 4),
                                     round(float(axis.Direction().Z()), 4)]
            elif record["kind"] == "sphere":
                record["radius"] = round(float(surface.Sphere().Radius()), 4)
        except Exception:  # noqa: BLE001 - 参数读不到不算失败，退化成面积+形心
            pass

        faces.append(record)
        explorer.Next()
    return faces


def inventory(faces: list[dict[str, Any]]) -> dict[str, Any]:
    by_kind: dict[str, int] = {}
    for face in faces:
        by_kind[face["kind"]] = by_kind.get(face["kind"], 0) + 1
    diameters = sorted({face["diameter"] for face in faces
                        if face["kind"] == "cylinder" and face.get("diameter")})
    return {"faceCount": len(faces), "byKind": by_kind, "cylinderDiameters": diameters}


def main(argv: list[str] | None = None) -> int:
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="提取 STEP 面级签名")
    parser.add_argument("step", help="STEP 文件")
    parser.add_argument("--out", required=True, help="输出 json 路径")
    args = parser.parse_args(argv)

    faces = read_faces(Path(args.step))
    payload = {
        "schemaVersion": "langworld.face-signatures/v1",
        "source": {"step": str(args.step)},
        "inventory": inventory(faces),
        "faces": faces,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(payload["inventory"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
