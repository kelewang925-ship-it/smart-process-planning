"""组合类特征的识别。

这些规则不新增几何面，而是把已经命中的子特征按规范里的组合定义分组，
用 childFeatureIds 保留子特征引用，避免同一批面被重复解释成两个零件级特征。
"""

import math
from itertools import combinations

from shaft_turning import TOLERANCE, manufacture


def _faces(rows, role=None):
    return sorted({face for row in rows for face in (row["faceRoles"].get(role, ()) if role
                                                     else row["faceIds"])})


def keyed_shaft(matches, definition, *, skipped):
    """C03：外圆 + 已识别的键槽（圆端键槽或键槽候选）。"""
    keyways = [row for row in matches if row["type"] in ("keyway_candidate", "round_ended_keyway")]
    if not keyways:
        return []
    bodies = [row for row in matches if row["type"] == "shaft_external_surface"]
    if not bodies:
        return []
    roles = {"body": _faces(bodies, "surface"), "keyways": _faces(keyways)}
    output = {"childFeatureIds": [row["id"] for row in bodies + keyways], "count": len(keyways),
              "orientations": [row["parameters"].get("normal", row["parameters"].get("direction"))
                               for row in keyways]}
    note = "轴身外圆与已识别的槽形键槽共用边界，键连接用途待图纸核对。"
    return [{**manufacture("keyed_shaft", definition, roles, output, note, skipped), "scope": "derived"}]


def intersecting_oil_passages(matches, cavities, definition, *, skipped):
    """C07：已识别的交叉油道孔，保留空腔连通证据。"""
    rows = []
    intersections = {(row["nodeIds"][0], row["nodeIds"][1]) for row in cavities.get("connections", [])
                     if row["kind"] == "intersection" and len(row["nodeIds"]) == 2}
    for parent in matches:
        if parent["type"] != "intersecting_oil_holes":
            continue
        roles = {"axialBore": parent["faceRoles"]["deepBore"], "crossBores": parent["faceRoles"]["oilPort"]}
        output = {"childFeatureIds": [parent["id"]], "connectivity": len(intersections),
                  "functionEvidence": "unverified"}
        note = "轴向深孔与径向孔通过共享曲边连通，介质与油路用途待图纸核对。"
        rows.append({**manufacture("intersecting_oil_passages_candidate", definition, roles, output, note, skipped),
                     "scope": "derived"})
    return rows


def threaded_piston_rod(matches, definition, *, skipped):
    """C08：阶梯轴 + 螺纹（PMI 精确关联）+ 可选的倒角或退刀槽。"""
    shafts = [row for row in matches if row["type"] == "stepped_shaft"]
    threads = [row for row in matches if row["type"].endswith("_thread")]
    if not shafts or not threads:
        return []
    shaft = shafts[0]
    transitions = [row for row in matches if row["type"] in ("shaft_end_chamfer", "undercut_candidate")]
    roles = {"body": [face for faces in shaft["faceRoles"].values() for face in faces],
             "thread": _faces(threads)}
    if transitions:
        roles["transitions"] = _faces(transitions)
    output = {"childFeatureIds": [shaft["id"], *(row["id"] for row in threads)],
              "threadParameters": [row["parameters"].get("designation") for row in threads]}
    note = "阶梯轴与 PMI 螺纹段同件出现，活塞杆用途与螺纹等级待图纸核对。"
    return [{**manufacture("threaded_piston_rod_candidate", definition, roles, output, note, skipped),
             "scope": "derived"}]


def compound_shaft(matches, definition, *, skipped):
    """C09：轴基体 + 至少两类非回转或内孔特征。"""
    categories = {
        "扁位": ("shaft_milled_flat", "opposed_wrench_flats", "shaft_with_flats"),
        "槽": ("axial_open_slot", "transverse_slot", "keyway_candidate", "round_ended_keyway"),
        "孔": ("axial_through_hole", "offset_transverse_hole", "inclined_hole", "radial_through_hole",
               "radial_blind_hole", "axial_blind_hole", "intersecting_oil_holes"),
        "型面": ("polygonal_wrench_seat", "local_stepped_flat", "local_inclined_flat", "local_boss"),
    }
    present = {name: [row for row in matches if row["type"] in types] for name, types in categories.items()}
    present = {name: rows for name, rows in present.items() if rows}
    if len(present) < 2:
        return []
    children = [row for rows in present.values() for row in rows]
    roles = {"body": _faces([row for row in matches if row["type"] == "shaft_external_surface"], "surface"),
             "features": _faces(children)}
    output = {"childFeatureIds": [row["id"] for row in children],
              "categories": sorted(present), "relationships": len(children)}
    note = "同一轴上存在两类以上的非回转或内孔特征，仅作零件级分组，不等于一次工序。"
    return [{**manufacture("compound_shaft", definition, roles, output, note, skipped), "scope": "derived"}]


def hole_patterns(matches, definition, *, skipped):
    """H17：同径独立孔在轴向上等距排列（线性孔组）。"""
    holes = [row for row in matches
             if row["type"] in ("axial_through_hole", "offset_transverse_hole", "inclined_hole",
                                "radial_through_hole", "radial_blind_hole", "axial_blind_hole")
             and "stationMm" in row["parameters"] and "diameterMm" in row["parameters"]]
    groups = []
    for hole in holes:
        parameters = hole["parameters"]
        axis = tuple(round(value, 6) for value in parameters.get("axis", ()))
        key = (round(parameters["diameterMm"], 4), axis)
        group = next((row for row in groups if row["key"] == key), None)
        if group is None:
            groups.append({"key": key, "rows": [hole]})
        else:
            group["rows"].append(hole)
    results = []
    for group in groups:
        rows = sorted(group["rows"], key=lambda row: row["parameters"]["stationMm"])
        if len(rows) < 3:
            continue
        stations = [row["parameters"]["stationMm"] for row in rows]
        gaps = [b - a for a, b in zip(stations, stations[1:])]
        if any(gap <= TOLERANCE for gap in gaps) or max(gaps) - min(gaps) > TOLERANCE:
            continue
        roles = {"holes": _faces(rows)}
        output = {"childFeatureIds": [row["id"] for row in rows], "count": len(rows),
                  "spacingMm": gaps[0], "datum": "轴向等距"}
        note = "同径独立孔沿轴向等距排列，节距由孔中心位置校验。"
        results.append({**manufacture("hole_pattern", definition, roles, output, note, skipped),
                        "scope": "derived"})
    return results
