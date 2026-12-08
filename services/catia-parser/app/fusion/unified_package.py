"""阶段五：多源数据融合 → 统一零件制造数据包。

输入（全部离线 JSON，不依赖 CATIA）：
- native-model.json       CATIA 原生：特征树/参数/材料/PMI/语义
- semantic-model.json     阶段四：统一 PMI 制造语义（含 geometryFaces）
- faces.json              OCCT 面签名（213 面，id=遍历序号）
- face-match-report.json  阶段五前置：PMI ↔ OCCT 面候选
- result.json             OCCT 解析结果（geometry/features/pmi，可选）

输出：unified-manufacturing-package.json
- sourceFile / parseEngines / nativeDesignFeatures / designParameters
- geometryFeatures / manufacturingFeatures / pmiAnnotations
- geometryMappings / materialInformation / dataConflicts
- unresolvedItems / validationResults

原则：
1. 不替换 OCCT：CATIA 给设计语义，OCCT 给几何与加工特征，两者并列保留。
2. 每个字段带 source.engine，下游无需知道它来自 COM 还是 STEP。
3. 面 ID 用统一 GEOMETRY_FACE_NNN；两套面编号的对齐必须用几何签名验证，
   验证不过就记冲突，不按顺序硬绑。
4. 歧义匹配不强行绑定：保留候选、进 unresolvedItems，交解析助手/工艺员。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "langworld.unified-manufacturing-package/v1"

# 几何签名容差
AREA_TOL_RATIO = 0.02  # 面积相对误差 2%
AREA_TOL_ABS = 1.0  # 或绝对 1 mm²
CENTROID_TOL = 2.0  # 形心各轴 2 mm（两引擎坐标系可能差一个刚体变换）


def _load(path: Path | None) -> dict[str, Any] | None:
    if path is None:
        return None
    if not path.is_file():
        raise FileNotFoundError(f"融合输入不存在：{path}")
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError(f"融合输入不是 JSON 对象：{path}")
    return payload


def _source(engine: str, method: str, reference: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"engine": engine, "method": method}
    if reference:
        out["nativeReference"] = reference
    return out


def _uniform_face_id(index: int) -> str:
    return f"GEOMETRY_FACE_{index:03d}"


def _face_ref(value: Any) -> str:
    """兼容两种来源：阶段四旧序号（int）与 S3 起的规范 ID（`S001-F000123`）。

    规范 ID 必须原样透传：再套一层 `GEOMETRY_FACE_` 就又造了第三套面身份，
    正是 AUD-02 要消除的问题。
    """
    if isinstance(value, str) and value.startswith("S001-F"):
        return value
    try:
        return _uniform_face_id(int(value))
    except (TypeError, ValueError):
        return str(value)


def _geometry_payload(face: dict[str, Any]) -> dict[str, Any]:
    """给下游的统一几何面属性，只保留稳定字段。"""
    return {
        "kind": face.get("kind"),
        "areaMm2": face.get("areaMm2"),
        "centroid": face.get("centroid"),
        "bbox": face.get("bbox"),
        "diameter": face.get("diameter"),
        "radius": face.get("radius"),
        "minorRadius": face.get("minorRadius"),
        "axisPoint": face.get("axisPoint"),
        "axisDir": face.get("axisDir"),
        "semiAngleDeg": face.get("semiAngleDeg"),
    }


def _face_signature_ok(catia: dict[str, Any], occt: dict[str, Any]) -> tuple[bool, str]:
    """按序号对齐两套面编号时，用签名验证是否真是同一个面。"""
    if catia.get("kind") != occt.get("kind"):
        return False, f"kind {catia.get('kind')} != {occt.get('kind')}"
    area_c, area_o = catia.get("areaMm2"), occt.get("areaMm2")
    if area_c is None or area_o is None:
        return area_c == area_o, "area missing"
    tol = max(AREA_TOL_ABS, area_c * AREA_TOL_RATIO)
    if abs(area_c - area_o) > tol:
        return False, f"area {area_c} vs {occt.get('areaMm2')} (tol {tol:.2f})"

    # 形心：两引擎可能坐标系不同，只做"相对接近"的弱验证；
    # 差异大时不判冲突（可能只是坐标变换），记进 validation 说明。
    c_c, c_o = catia.get("centroid"), occt.get("centroid")
    if c_c and c_o:
        drift = max(abs(float(a) - float(b)) for a, b in zip(c_c[:3], c_o[:3]))
        if drift > CENTROID_TOL:
            return True, f"centroid drift {drift:.2f}mm (坐标系可能不同)"
    return True, "signature matched"


def build_geometry_mappings(
    faces: dict[str, Any] | None,
    occt_result: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    """建立统一几何面 ID；若 OCCT result 给出面序列，按序号验证后建立双引擎映射。"""
    mappings: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    if not faces:
        return mappings, conflicts, {"faceCount": 0, "verifiedPairs": 0, "unverifiedPairs": 0}

    face_rows = faces.get("faces") or []
    occt_geometry = (occt_result or {}).get("geometry") or []
    verified = 0
    unverified = 0

    for face in face_rows:
        index = int(face["id"])
        uniform_id = _uniform_face_id(index)
        record: dict[str, Any] = {
            "geometryId": uniform_id,
            "kind": face.get("kind"),
            "source": _source("OCCT_STEP", "FACE_SIGNATURE", f"face#{index}"),
            "geometry": _geometry_payload(face),
            "engines": {
                "OCCT_STEP": {"faceId": f"S001-F{index:06d}", "status": "PRIMARY"},
            },
        }

        if index <= len(occt_geometry):
            occt_face = occt_geometry[index - 1]
            ok, reason = _face_signature_ok(face, occt_face)
            record["engines"]["OCCT_STEP"] = {
                "faceId": occt_face.get("id"),
                "status": "LINKED" if ok else "CONFLICT",
                "signatureCheck": reason,
            }
            if ok:
                verified += 1
            else:
                unverified += 1
                conflicts.append({
                    "id": f"CONFLICT_FACE_{index:03d}",
                    "kind": "FACE_ID_ALIGNMENT",
                    "severity": "warning",
                    "geometryId": uniform_id,
                    "values": {
                        "faceSignatures": face.get("kind"),
                        "occtResult": occt_face.get("id"),
                    },
                    "reason": reason,
                    "resolution": "保持两个引擎的面 ID 独立，不按顺序硬绑；等待人工确认",
                })
        mappings.append(record)

    return mappings, conflicts, {
        "faceCount": len(mappings),
        "verifiedPairs": verified,
        "unverifiedPairs": unverified,
    }


def _collect_catia_feature_rows(native: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    design = native.get("designData") or {}
    features = native.get("features") or {}
    rows: list[dict[str, Any]] = []
    # designData.featureTree 里带 kind/sketch；features.bodies 只有名字字符串。
    tree_bodies = (design.get("featureTree") or {}).get("bodies") or []
    for body in tree_bodies:
        for shape in body.get("shapes") or []:
            if not isinstance(shape, dict):
                continue
            rows.append({
                "id": shape.get("name"),
                "kind": shape.get("kind") or "unclassified",
                "sketch": shape.get("sketch"),
                "source": _source("CATIA_COM", "NATIVE_SHAPE", shape.get("name")),
            })
    parameters = (design.get("parameters") or {}).get("parameters") or []
    return rows, parameters


def _collect_occt_feature_rows(
    occt_result: dict[str, Any] | None,
    face_index_to_uniform: dict[int, str],
) -> list[dict[str, Any]]:
    if not occt_result:
        return []
    rows: list[dict[str, Any]] = []
    for feature in occt_result.get("features") or []:
        occt_ids = feature.get("faceIds") or []
        uniform_ids: list[str] = []
        unresolved_ids: list[str] = []
        for face_id in occt_ids:
            # S001-F000001 → 1
            tail = face_id.rsplit("F", 1)[-1]
            try:
                index = int(tail)
            except ValueError:
                unresolved_ids.append(face_id)
                continue
            uniform = face_index_to_uniform.get(index)
            if uniform:
                uniform_ids.append(uniform)
            else:
                unresolved_ids.append(face_id)
        rows.append({
            "id": feature.get("id"),
            "type": feature.get("type"),
            "status": feature.get("status"),
            "parameters": feature.get("parameters"),
            "geometryIds": uniform_ids,
            "unresolvedFaceIds": unresolved_ids,
            "source": _source("OCCT_STEP", "GEOMETRY_RECOGNITION", feature.get("id")),
        })
    return rows


def _collect_pmi_annotations(semantic: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not semantic:
        return []
    rows: list[dict[str, Any]] = []
    for entity in semantic.get("entities") or []:
        row = dict(entity)
        # 阶段四里 geometryFaces 是 OCCT 序号（int），统一成 GEOMETRY_FACE_NNN。
        row["geometryIds"] = [_face_ref(f) for f in entity.get("geometryFaces") or []]
        row["geometryFaces"] = row["geometryIds"]  # 兼容阶段四字段名
        row["source"] = dict(entity.get("source") or {})
        rows.append(row)
    return rows


def _cross_validate(
    native: dict[str, Any],
    semantic: dict[str, Any] | None,
    mappings: list[dict[str, Any]],
    occt_result: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """多源交叉验证：直径尺寸 vs OCCT 面签名；CATIA 语义 vs STEP 图形 PMI 覆盖。"""
    validations: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    unresolved: list[dict[str, Any]] = []

    mapping_by_id = {item["geometryId"]: item for item in mappings}
    pmi_rows = _collect_pmi_annotations(semantic)

    dimensions_checked = 0
    for pmi in pmi_rows:
        if pmi.get("type") != "DIMENSION" or pmi.get("value") is None:
            continue
        for geometry_id in pmi["geometryIds"]:
            mapping = mapping_by_id.get(geometry_id)
            if not mapping:
                continue
            geometry = mapping.get("geometry") or {}
            diameter = geometry.get("diameter")
            if diameter is None:
                continue
            dimensions_checked += 1
            delta = abs(float(pmi["value"]) - float(diameter))
            status = "MATCH" if delta <= 0.05 else "CONFLICT"
            record = {
                "id": f"VAL_{pmi['id']}_{geometry_id}",
                "rule": "DIMENSION_VS_DIAMETER",
                "status": status,
                "pmiId": pmi["id"],
                "geometryId": geometry_id,
                "values": {"catia": pmi["value"], "occt": diameter, "deltaMm": round(delta, 4)},
            }
            validations.append(record)
            if status == "CONFLICT":
                conflicts.append({
                    "id": f"CONFLICT_{pmi['id']}_{geometry_id}",
                    "kind": "DIMENSION_VS_GEOMETRY",
                    "severity": "error",
                    "pmiId": pmi["id"],
                    "geometryId": geometry_id,
                    "values": record["values"],
                    "reason": "CATIA 尺寸值与 OCCT 圆柱面直径不一致",
                    "resolution": "需解析助手建议并由工艺员确认；不自动改值",
                })

    # CATIA 语义 PMI vs STEP 图形 PMI 覆盖
    if occt_result:
        pmi = occt_result.get("pmi") or {}
        step_graphic = (pmi.get("counts") or {}).get("graphic", 0)
        catia_semantic = sum(1 for row in pmi_rows if row.get("value") is not None)
        validations.append({
            "id": "VAL_PMI_SOURCE_COVERAGE",
            "rule": "CATIA_SEMANTIC_VS_STEP_GRAPHIC",
            "status": "COMPLEMENTARY",
            "values": {"catiaSemanticWithValue": catia_semantic,
                       "stepGraphicAnnotations": step_graphic},
            "note": "R20 的 STEP 导出协议无 AP242，语义 PMI 退化成图形折线；两个引擎互补，不是同一数据的重复校验",
        })
        for row in pmi_rows:
            if row["type"] == "GEOMETRIC_TOLERANCE" and not row.get("datums"):
                unresolved.append({
                    "id": f"UNRESOLVED_{row['id']}_DATUM",
                    "kind": "MISSING_DATUM",
                    "pmiId": row["id"],
                    "reason": "CATIA 原始标注未给基准引用；STEP 侧也没有语义基准可读",
                    "suggestion": "交解析助手/工艺员依据图纸确认，不从参考框架推断",
                })

    # 歧义匹配进 unresolvedItems
    for row in pmi_rows:
        match = row.get("geometryMatch") or {}
        if match.get("status") == "ambiguous":
            unresolved.append({
                "id": f"UNRESOLVED_{row['id']}_GEOMETRY",
                "kind": "AMBIGUOUS_GEOMETRY_MATCH",
                "pmiId": row["id"],
                "candidateFaces": match.get("candidateFaces"),
                "evidence": match.get("evidence"),
                "reason": "面级签名无法唯一确定目标面（特征级 label 粒度不足）",
                "suggestion": "R32+ 的 GetGeometricalComponentName 或工艺员确认；当前不绑定 geometryIds",
            })

    return validations, conflicts, unresolved


def build_package(
    native: dict[str, Any],
    semantic: dict[str, Any] | None = None,
    faces: dict[str, Any] | None = None,
    match_report: dict[str, Any] | None = None,
    occt_result: dict[str, Any] | None = None,
    source_paths: dict[str, str] | None = None,
) -> dict[str, Any]:
    """构建统一零件制造数据包。所有输入都是离线 JSON，缺失的输入降级为空节点。"""
    mappings, conflicts, map_stats = build_geometry_mappings(faces, occt_result)
    face_index_to_uniform = {
        int(item["geometryId"].rsplit("_", 1)[-1]): item["geometryId"] for item in mappings
    }

    catia_features, parameters = _collect_catia_feature_rows(native)
    occt_features = _collect_occt_feature_rows(occt_result, face_index_to_uniform)
    pmi_rows = _collect_pmi_annotations(semantic)

    # PMI → 加工特征：按共享的几何面 id 反查。只关联唯一命中的 PMI；
    # 歧义项的 geometryIds 本来就为空，不会错误挂到别的特征上。
    features_by_face: dict[str, list[str]] = {}
    for feature in occt_features:
        for geometry_id in feature.get("geometryIds") or []:
            features_by_face.setdefault(geometry_id, []).append(feature["id"])
    for pmi in pmi_rows:
        linked = sorted({fid for gid in pmi.get("geometryIds") or []
                         for fid in features_by_face.get(gid, [])})
        pmi["manufacturingFeatureIds"] = linked

    validations, cross_conflicts, unresolved = _cross_validate(
        native, semantic, mappings, occt_result
    )
    conflicts.extend(cross_conflicts)

    design = native.get("designData") or {}
    material = design.get("material") or {}
    source = native.get("source") or {}
    environment = native.get("environment") or {}

    return {
        "schemaVersion": SCHEMA_VERSION,
        "sourceFile": {
            "path": source.get("path"),
            "sha256": source.get("sha256"),
            "sizeBytes": source.get("sizeBytes"),
            "inputs": source_paths or {},
        },
        "parseEngines": [
            {
                "id": "CATIA_COM",
                "engine": "CATIA V5 COM Automation",
                "release": environment.get("catiaRelease"),
                "pycatia": environment.get("pycatia"),
                "capabilities": ["nativeDesignFeatures", "designParameters", "materialInformation",
                                 "pmiAnnotations", "geometryRefs"],
            },
            {
                "id": "OCCT_STEP",
                "engine": "Open CASCADE (OCP)",
                "source": (occt_result or {}).get("engine"),
                "capabilities": ["geometryFeatures", "manufacturingFeatures", "graphicPMI"],
            },
        ],
        "nativeDesignFeatures": catia_features,
        "designParameters": parameters,
        "geometryFeatures": mappings,
        "manufacturingFeatures": occt_features,
        "pmiAnnotations": pmi_rows,
        "geometryMappings": {
            "summary": map_stats,
            "rule": "统一面 ID = GEOMETRY_FACE_NNN；CATIA 面引用与 OCCT 面签名按 PMI 语义绑定",
            "ambiguousPolicy": "候选保留但不写入 geometryIds，交解析助手/工艺员确认",
        },
        "materialInformation": material,
        "dataConflicts": conflicts,
        "unresolvedItems": unresolved,
        "validationResults": {
            "summary": {
                "checks": len(validations),
                "match": sum(1 for item in validations if item.get("status") == "MATCH"),
                "conflict": sum(1 for item in validations if item.get("status") == "CONFLICT"),
                "complementary": sum(1 for item in validations
                                     if item.get("status") == "COMPLEMENTARY"),
                "conflictsTotal": len(conflicts),
                "unresolvedTotal": len(unresolved),
            },
            "checks": validations,
        },
    }


def run_fuse(
    native_path: Path,
    out_dir: Path,
    *,
    semantic_path: Path | None = None,
    faces_path: Path | None = None,
    match_path: Path | None = None,
    occt_result_path: Path | None = None,
) -> dict[str, Any]:
    native = _load(native_path) or {}
    semantic = _load(semantic_path)
    faces = _load(faces_path)
    match_report = _load(match_path)
    occt_result = _load(occt_result_path)

    source_paths = {
        key: str(value) for key, value in {
            "nativeModel": native_path,
            "semanticModel": semantic_path,
            "faceSignatures": faces_path,
            "faceMatchReport": match_path,
            "occtResult": occt_result_path,
        }.items() if value is not None
    }

    package = build_package(
        native, semantic, faces, match_report, occt_result, source_paths=source_paths
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "unified-manufacturing-package.json"
    out.write_text(json.dumps(package, ensure_ascii=False, indent=2), encoding="utf-8")
    return package
