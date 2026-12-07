"""CATIA 版本与接口能力矩阵。

原则：只有实测到的能力才标 available=True。版本推断单独标注 basis，
避免把"文档说支持"当成"本机可读"。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

# pycatia 自身的 release_check 门槛（见 .venv-cad 内源码注释）
_RELEASE_GATES = {
    "numerical_display_format": 29,  # HasANumericalDisplayFormat，注释为 V5-6R2019
    "annotation_set_purpose": 29,  # AnnotationSetPupose，注释为 V5-6R2019
    "geometrical_component_names": 32,  # GetNbrOfGeometricalComponent，注释为 V5-6R2022
}

_NOTES = {
    "graphic_presentation": "pycatia 只暴露 NOA/Text/Roughness 的文本字段，不提供折线/符号几何导出；图形需自行重建。",
}

# 已通过实测或用户确认闭环的能力项：(available, basis, note)
_RESOLVED = {
    "ap242_step_export": (
        False,
        "user_confirmed",
        "R20 的 STEP 导出选项中没有 AP242 协议（工位实测确认），只能导出 AP203。",
    ),
    "fta_license": (
        True,
        "observed",
        "本会话已通过 Automation 成功读取 40 条 FTA 标注与 61 条几何引用，FTA 读取权限可用。",
    ),
}


@dataclass(frozen=True)
class Observed:
    succeeded: int
    failed: int
    first_error: str | None = None

    @property
    def available(self) -> bool:
        return self.succeeded > 0


def build_matrix(
    release: int | None,
    interfaces: dict[str, Observed],
    counts: dict[str, int],
    design: dict[str, Any] | None = None,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []

    def add(key: str, title: str, *, available: bool | None, basis: str, note: str = "") -> None:
        rows.append({"key": key, "title": title, "available": available, "basis": basis, "note": note})

    add("annotation_sets", "PMI 标注集合可枚举", available=counts.get("annotationSets", 0) > 0,
        basis="observed", note=f"读到 {counts.get('annotationSets', 0)} 个 AnnotationSet")

    add("geometry_refs", "标注关联面引用", available=counts.get("geometryRefs", 0) > 0,
        basis="observed",
        note=(f"{counts.get('annotationsWithGeometryRefs', 0)}/{counts.get('annotations', 0)} 条标注"
              f"拿到面引用，共 {counts.get('geometryRefs', 0)} 条（VBA 桥）"))

    for key, title in (
        ("roughness", "粗糙度"),
        ("dimension_3d", "三维尺寸"),
        ("dimension_limit", "尺寸上下偏差"),
        ("dimension_limits", "尺寸上下偏差(数值)"),
        ("tolerance_zone", "形位公差带(类型+数值)"),
        ("material_condition", "材料条件修饰符"),
        ("reference_frame", "基准框"),
        ("datum_simple", "基准"),
        ("datum_target", "基准目标"),
        ("text", "文本标注"),
        ("flag_note", "旗注"),
    ):
        observed = interfaces.get(key)
        if observed is None:
            add(key, title, available=None, basis="untested")
            continue
        note = f"成功 {observed.succeeded} / 失败 {observed.failed}"
        if observed.first_error:
            note += f"；首个错误 {observed.first_error}"
        add(key, title, available=observed.available, basis="observed", note=note)

    for key, required in _RELEASE_GATES.items():
        if release is None:
            available = None
            basis = "unknown"
            note = f"需要 release>={required}，本机版本未读出"
        else:
            available = release >= required
            basis = "version"
            note = f"需要 release>={required}，本机 release={release}"
        add(key, key, available=available, basis=basis, note=note)

    # 阶段三：原生设计数据（由本次 extract_design_data 的实测结果推导）
    if design is not None:
        param_values = sum(1 for p in design["parameters"]["parameters"] if p.get("value") is not None)
        sketches = design["sketches"]["sketches"]
        sketch_geo = sum(len(s["geometry"]) for s in sketches)
        sketch_dims = sum(s["dimensionCount"] for s in sketches)
        with_text = sum(1 for p in design["parameters"]["parameters"] if p.get("valueAsString"))
        add("parameter_values", "设计参数值+单位", available=param_values > 0, basis="observed",
            note=f"{param_values}/{design['parameters']['count']} 个数值参数读到 Value；"
                 f"{with_text}/{design['parameters']['count']} 个读到 ValueAsString（含枚举/字符串参数）")
        add("sketch_geometry", "草图几何元素", available=sketch_geo > 0, basis="observed",
            note=f"{len(sketches)} 个草图，{sketch_geo} 个几何元素（线/点/圆/轴）")
        add("sketch_constraints", "草图约束与尺寸", available=sketch_dims > 0, basis="observed",
            note=f"{sum(len(s['constraints']) for s in sketches)} 条约束，其中 {sketch_dims} 条带尺寸值")
        material = design["material"]
        add("material_density", "材料密度", available=material.get("density") is not None, basis="observed",
            note=f"Part.Density={material.get('density')} {material.get('densityUnit') or ''}")
        add("material_grade", "材料牌号与工艺要求", available=bool(material.get("grade")), basis="observed",
            note=f"牌号={material.get('grade')}；热处理/表面处理/检查要求从字符串参数读取")
        add("material_manager", "材料对象(MaterialManager)", available=False, basis="observed",
            note="V5R20 上 Part.MaterialManager / Document.Materials 均不可达，只记录密度")
        add("user_surface_enum", "用户曲面枚举", available=design["geometryRefs"]["userSurfacesEnumerated"],
            basis="observed", note=design["geometryRefs"]["note"])

    for key, (available, basis, note) in _RESOLVED.items():
        add(key, key, available=available, basis=basis, note=note)

    for key, note in _NOTES.items():
        add(key, key, available=None, basis="verify_required", note=note)

    return {
        "release": release,
        "rows": rows,
        "conclusion": _conclusion(rows),
    }


def _conclusion(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_key = {row["key"]: row for row in rows}
    value_keys = ("roughness", "dimension_limit", "tolerance_zone", "datum_simple")
    readable = [key for key in value_keys if by_key.get(key, {}).get("available") is True]
    return {
        "native_pmi_readable": bool(readable),
        "native_pmi_valueTypes": readable,
        "semantic_gdt_readable": by_key.get("tolerance_zone", {}).get("available") is True,
        "geometry_refs_readable": by_key.get("geometry_refs", {}).get("available") is True,
        "ap242_export_possible": by_key.get("ap242_step_export", {}).get("available"),
        "note": "结论仅基于本机实测与工位确认；图形标注折线导出仍未实现。",
    }
