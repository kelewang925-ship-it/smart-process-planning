"""原生设计特征与参数提取（阶段三的最小可用子集）。

只读特征树名称、参数、关系、用户曲面，不做几何重建。
设计特征 ≠ 加工特征，这里只负责把 CATIA 侧的事实搬到统一结构里。
"""

from __future__ import annotations

from typing import Any

MAX_PARAMETERS = 400


def _safe(getter, default=None):
    try:
        return getter()
    except Exception:  # noqa: BLE001 - 单个节点失败不影响整体
        return default


def _collection_names(collection: Any, limit: int | None = None) -> list[str]:
    names: list[str] = []
    total = _safe(lambda: collection.count, 0) or 0
    for index in range(1, total + 1):
        if limit is not None and len(names) >= limit:
            break
        item = _safe(lambda i=index: collection.item(i))
        name = _safe(lambda obj=item: obj.name)
        if name:
            names.append(str(name))
    return names


def extract_body_tree(part: Any) -> list[dict[str, Any]]:
    bodies: list[dict[str, Any]] = []
    collection = _safe(lambda: part.bodies)
    if collection is None:
        return bodies
    total = _safe(lambda: collection.count, 0) or 0
    for index in range(1, total + 1):
        body = _safe(lambda i=index: collection.item(i))
        if body is None:
            continue
        shapes = _safe(lambda b=body: b.shapes)
        sketches = _safe(lambda b=body: b.sketches)
        hybrid = _safe(lambda b=body: b.hybrid_bodies)
        bodies.append(
            {
                "name": _safe(lambda b=body: b.name),
                "shapes": _collection_names(shapes) if shapes is not None else [],
                "sketchCount": _safe(lambda s=sketches: s.count, 0) or 0,
                "hybridBodies": _collection_names(hybrid) if hybrid is not None else [],
            }
        )
    return bodies


def extract_part_facts(part: Any) -> dict[str, Any]:
    parameters = _safe(lambda: part.parameters)
    relations = _safe(lambda: part.relations)
    user_surfaces = _safe(lambda: part.user_surfaces)
    hybrid_bodies = _safe(lambda: part.hybrid_bodies)
    axis_systems = _safe(lambda: part.axis_systems)

    parameter_names = _collection_names(parameters, limit=MAX_PARAMETERS) if parameters is not None else []
    return {
        "name": _safe(lambda: part.name),
        "fileName": _safe(lambda: part.file_name),
        "fullName": _safe(lambda: part.full_name),
        "bodies": extract_body_tree(part),
        "hybridBodies": _collection_names(hybrid_bodies) if hybrid_bodies is not None else [],
        "parameterCount": _safe(lambda: parameters.count, 0) or 0,
        "parameterNames": parameter_names,
        "relationCount": _safe(lambda: relations.count, 0) or 0,
        "relationNames": _collection_names(relations, limit=MAX_PARAMETERS) if relations is not None else [],
        "userSurfaceCount": _safe(lambda: user_surfaces.count, 0) or 0,
        "userSurfaceNames": _collection_names(user_surfaces) if user_surfaces is not None else [],
        "axisSystemCount": _safe(lambda: axis_systems.count, 0) or 0,
    }
