"""面级配对原型（方案阶段五前置）。

目的不是"一定要配上"，而是量出**在 R20 这套约束下，一条 PMI 能落到几个候选面**，
用这个数字决定值不值得上 R32+ 拿 `GetGeometricalComponentName`。

四条证据通道，从强到弱：

1. **直径约束**：非语义尺寸的值若等于某个圆柱直径（±0.05），引用面必然在那组圆柱里。
   实测这颗活塞杆 17 条尺寸里 7 条命中直径。
2. **轴向长度约束**：两条引用面 + 尺寸值 → 沿主轴方向间隔 ≈ 该值的两个平面。
   实测 `1304-1250=54`、`1299-1284=15`、`1279.2-1275=4.2`、`1304-1263=41` 等全部吻合。
3. **特征名先验**：R20 的 label 只到特征级（`倒圆角.9/面`），但它能确定面类型——
   倒圆角 → 圆环面，凹槽 → 圆柱/平面，旋转体 → 圆柱/平面/圆锥。
4. **圆弧半径**：文本 `R1抛光` 指向的倒圆角，其圆环小半径 = 1。

`resolved` 的判定很严格：候选面必须收敛到**同一个几何组**（同类型 + 同半径 + 同轴向位置）。
同一圆柱被剖成两半（旋转体在 0° 母线上分面）算作一组，不算歧义。
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

AXIS_TOL = 0.05  # 直径/长度匹配容差，毫米
MIN_AREA = 5.0  # 面积小于此值的小面（0.6 直径之类）视为噪声

# 标注类型 → 允许的曲面类型
KIND_BY_ANNOTATION: dict[str, tuple[str, ...]] = {
    "FTA_Concentricity": ("cylinder",),
    "FTA_CircularRunOut": ("cylinder", "torus"),
    "FTA_Circularity": ("cylinder", "cone", "torus"),
    "FTA_Straightness": ("plane",),
    "FTA_Roughness": ("cylinder", "plane", "torus", "cone"),
    "FTA_NonSemanticDimension": ("plane", "cylinder", "torus", "cone"),
    "FTA_Text": ("plane", "torus", "cylinder"),
    "FTA_DatumSimple": ("plane", "cylinder"),
    "FTA_ReferenceFrame": ("plane", "cylinder"),
}

# 特征名前缀 → 允许的曲面类型（从 CATIA 特征树命名推断）
KIND_BY_FEATURE: dict[str, tuple[str, ...]] = {
    "旋转体": ("cylinder", "plane", "cone", "torus"),
    "倒圆角": ("torus",),
    "倒角": ("cone", "plane"),
    "凹槽": ("cylinder", "plane"),
    "圆形阵列": ("cylinder", "plane"),
}


def dominant_axis(faces: list[dict[str, Any]]) -> tuple[str, list[float]]:
    """主轴 = 面积加权后出现最多的圆柱轴方向。返回 (轴名, 方向向量)。"""
    weights: dict[tuple[float, float, float], float] = {}
    for face in faces:
        if face["kind"] != "cylinder" or not face.get("axisDir"):
            continue
        key = tuple(round(value, 2) for value in face["axisDir"])
        weights[key] = weights.get(key, 0.0) + face.get("areaMm2", 0.0)
    if not weights:
        return "unknown", [0.0, 0.0, 1.0]
    direction = list(max(weights.items(), key=lambda item: item[1])[0])
    names = {1: "X", 2: "Y", 3: "Z"}
    axis_index = max(range(3), key=lambda i: abs(direction[i]))
    if abs(abs(direction[axis_index]) - 1.0) > 0.01:
        return "oblique", direction
    return names[axis_index + 1], direction


def axial_position(point: list[float], axis: str) -> float:
    return {"X": point[0], "Y": point[1], "Z": point[2]}[axis]


_AXIS_INDEX = {"X": (0, 3), "Y": (1, 4), "Z": (2, 5)}


def _axial_mid(face: dict[str, Any], axis: str) -> float:
    """面在主轴方向的中心位置。

    必须用包围盒中点，不能用 `axisPoint`：OCCT/CATIA 对同一条轴上的所有圆柱
    返回同一个规范化定位点，用它分组会把不同轴向位置的圆柱误并成一组。
    """
    bounds = face.get("bbox")
    pair = _AXIS_INDEX.get(axis)
    if not bounds or not pair:
        return axial_position(face["centroid"], axis)
    return (float(bounds[pair[0]]) + float(bounds[pair[1]])) / 2


def _group_key(face: dict[str, Any], axis: str) -> tuple[Any, ...]:
    """同一几何组：同类型 + 同尺寸 + 同轴向位置（±0.2mm）。"""
    radius = face.get("radius")
    if face["kind"] == "torus":
        radius = face.get("minorRadius")
    return (face["kind"], round(radius, 2) if radius else None, round(_axial_mid(face, axis), 1))


def _usable(faces: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [face for face in faces if face.get("areaMm2", 0.0) >= MIN_AREA]


def _bucket(faces: list[dict[str, Any]], axis: str) -> dict[tuple[Any, ...], list[dict[str, Any]]]:
    """按几何组归并：同一圆柱被剖成两半时仍是一组。"""
    groups: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for face in faces:
        groups.setdefault(_group_key(face, axis), []).append(face)
    return groups


def _feature_kinds(features: list[str]) -> tuple[str, ...] | None:
    allowed: set[str] = set()
    hit = False
    for feature in features:
        for prefix, kinds in KIND_BY_FEATURE.items():
            if feature.startswith(prefix):
                allowed.update(kinds)
                hit = True
    return tuple(allowed) if hit else None


def _text_fillet_radius(annotation: dict[str, Any]) -> float | None:
    """文本 `R1抛光` / `R1` → 1.0，用于约束圆环小半径。"""
    text = (annotation.get("fields", {}).get("text") or {}).get("text") or ""
    text = str(text).strip()
    if not text.upper().startswith("R"):
        return None
    digits = ""
    for char in text[1:]:
        if char.isdigit() or char == ".":
            digits += char
        else:
            break
    try:
        return float(digits)
    except ValueError:
        return None


def _value(annotation: dict[str, Any]) -> float | None:
    limit = annotation.get("fields", {}).get("dimension_limit") or {}
    value = limit.get("nominalValue")
    return float(value) if value is not None else None


def match_annotation(
    annotation: dict[str, Any], faces: list[dict[str, Any]], axis: str
) -> dict[str, Any]:
    refs = annotation.get("geometryRefs") or []
    features = [ref["feature"] for ref in refs if ref.get("feature")]
    distinct_features = sorted(set(features))
    kinds = KIND_BY_ANNOTATION.get(annotation["type"], ("plane", "cylinder"))

    feature_kinds = _feature_kinds(distinct_features)
    if feature_kinds:
        narrowed = tuple(kind for kind in kinds if kind in feature_kinds)
        kinds = narrowed or kinds

    value = _value(annotation)
    units: list[dict[str, Any]] = []
    evidence: list[str] = []

    def unit(groups: list[tuple[Any, ...]], faces_in_unit: list[dict[str, Any]], reason: str) -> None:
        units.append({"groups": groups, "faces": faces_in_unit, "reason": reason})

    # 通道 1：直径约束
    diameter_hit = False
    if value is not None:
        hits = [
            face for face in _usable(faces)
            if face["kind"] == "cylinder" and face.get("diameter")
            and abs(face["diameter"] - value) <= AXIS_TOL
        ]
        for key, items in _bucket(hits, axis).items():
            unit([key], items, f"直径 Ø{items[0]['diameter']:.3f}≈{value:.3f}")
            diameter_hit = True
    if diameter_hit:
        evidence.append("直径约束")

    # 通道 2：轴向长度约束（两引用面 + 尺寸值）。一对面就是一个匹配单元。
    if value is not None and not diameter_hit and len(refs) >= 2:
        planes = [face for face in _usable(faces) if face["kind"] == "plane"]
        seen: set[tuple[Any, ...]] = set()
        for i, first in enumerate(planes):
            for second in planes[i + 1:]:
                gap = abs(axial_position(first["centroid"], axis)
                          - axial_position(second["centroid"], axis))
                if abs(gap - value) > AXIS_TOL:
                    continue
                key = tuple(sorted([_group_key(first, axis), _group_key(second, axis)], key=str))
                if key in seen:
                    continue
                seen.add(key)
                unit(list(key), [first, second], f"轴向间隔 {gap:.2f}≈{value:.3f}")
        if units:
            evidence.append("轴向长度约束")

    # 通道 3：圆弧半径
    fillet_radius = _text_fillet_radius(annotation)
    if fillet_radius is not None:
        hits = [
            face for face in _usable(faces)
            if face["kind"] == "torus"
            and abs((face.get("minorRadius") or 0) - fillet_radius) <= AXIS_TOL
        ]
        for key, items in _bucket(hits, axis).items():
            unit([key], items, f"圆弧 R{fillet_radius}≈{items[0]['minorRadius']}")
        if units:
            evidence.append("圆弧半径约束")

    # 通道 4：类型兜底
    if not units:
        hits = [face for face in _usable(faces) if face["kind"] in kinds]
        for key, items in _bucket(hits, axis).items():
            unit([key], items, "类型约束")
        if units:
            evidence.append("类型约束")

    collections: list[dict[str, Any]] = []
    for item in units:
        face_ids = sorted({face["id"] for face in item["faces"]})
        collections.append(
            {
                "faces": face_ids,
                "reason": item["reason"],
                "groups": [
                    {"kind": key[0], "size": key[1], "axial": key[2]}
                    for key in item["groups"]
                ],
            }
        )
    collections.sort(key=lambda item: len(item["faces"]))

    if not collections:
        status = "noCandidate"
    elif len(collections) == 1:
        status = "resolved"
    else:
        status = "ambiguous"

    return {
        "id": annotation["id"],
        "name": annotation["name"],
        "type": annotation["type"],
        "value": value,
        "refCount": len(refs),
        "features": distinct_features,
        "status": status,
        "evidence": evidence,
        "groupCount": len(collections),
        "candidates": collections[:6],
    }


def run_match(native_model_path: Path, faces_path: Path, out_dir: Path) -> dict[str, Any]:
    model = json.loads(native_model_path.read_text(encoding="utf-8"))
    face_payload = json.loads(faces_path.read_text(encoding="utf-8"))
    faces = face_payload["faces"]
    axis, direction = dominant_axis(faces)

    rows = [match_annotation(item, faces, axis) for item in model["pmi"]["annotations"]]
    counts: dict[str, int] = {}
    for row in rows:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
    total = len(rows)
    resolved = counts.get("resolved", 0)

    by_type: dict[str, dict[str, int]] = {}
    for row in rows:
        bucket = by_type.setdefault(row["type"], {"total": 0, "resolved": 0})
        bucket["total"] += 1
        if row["status"] == "resolved":
            bucket["resolved"] += 1

    dimensions = [row for row in rows if row["type"] == "FTA_NonSemanticDimension"]

    report = {
        "schemaVersion": "langworld.face-match-report/v1",
        "source": {
            "nativeModel": str(native_model_path),
            "faceSignatures": str(faces_path),
            "step": face_payload.get("source", {}).get("step"),
            "catiaRelease": model.get("environment", {}).get("catiaRelease"),
        },
        "axis": {"name": axis, "direction": direction},
        "summary": {
            "annotations": total,
            "resolved": resolved,
            "ambiguous": counts.get("ambiguous", 0),
            "noCandidate": counts.get("noCandidate", 0),
            "matchRate": round(resolved / total, 4) if total else 0.0,
            "convergedAtMost2": sum(1 for row in rows if row["groupCount"] <= 2),
            "dimensionTotal": len(dimensions),
            "dimensionResolved": sum(1 for row in dimensions if row["status"] == "resolved"),
            "dimensionMatchRate": round(
                sum(1 for row in dimensions if row["status"] == "resolved") / len(dimensions), 4
            ) if dimensions else 0.0,
            "matchedByDiameter": sum(1 for row in rows if "直径约束" in row["evidence"]),
            "matchedByAxial": sum(1 for row in rows if "轴向长度约束" in row["evidence"]),
            "matchedByFillet": sum(1 for row in rows if "圆弧半径约束" in row["evidence"]),
            "typeOnly": sum(1 for row in rows if "类型约束" in row["evidence"]),
            "avgGroupCount": round(sum(row["groupCount"] for row in rows) / total, 2) if total else 0.0,
        },
        "byType": by_type,
        "rows": rows,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "face-match-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return report


def _fmt(report: dict[str, Any]) -> str:
    summary = report["summary"]
    axis = report["axis"]
    lines = [
        f"主轴 {axis['name']}  标注 {summary['annotations']} 条  平均候选组 {summary['avgGroupCount']}",
        f"唯一定位 {summary['resolved']} / 歧义 {summary['ambiguous']} / 无候选 {summary['noCandidate']}"
        f"  → 可匹配率 {summary['matchRate'] * 100:.1f}%",
        f"尺寸类 {summary['dimensionResolved']}/{summary['dimensionTotal']}"
        f" = {summary['dimensionMatchRate'] * 100:.1f}%；收敛到 ≤2 组 {summary['convergedAtMost2']} 条",
        f"命中来源：直径 {summary['matchedByDiameter']}、轴向 {summary['matchedByAxial']}、"
        f"圆角 {summary['matchedByFillet']}、仅类型 {summary['typeOnly']}",
        "按类型：",
    ]
    for name, bucket in sorted(report["byType"].items(), key=lambda item: -item[1]["total"]):
        lines.append(f"  {name.replace('FTA_', ''):24}{bucket['resolved']}/{bucket['total']}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="面级配对原型")
    parser.add_argument("--native", required=True, help="native-model.json")
    parser.add_argument("--faces", required=True, help="faces.json（step_faces 产物）")
    parser.add_argument("--out", required=True, help="报告输出目录")
    args = parser.parse_args(argv)

    report = run_match(Path(args.native), Path(args.faces), Path(args.out))
    print(_fmt(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
