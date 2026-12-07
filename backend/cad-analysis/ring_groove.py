"""Recognize closed external grooves with two radial walls.

The geometric derivation lives in :mod:`groove_ownership` so that retiring this recognizer
never changes the faces claimed by external cylinders, shoulder faces or the stepped shaft.
"""
from groove_ownership import WallRim, accepted_grooves, groove_candidates

__all__ = ["WallRim", "ring_grooves"]


def ring_grooves(faces, profile, definition, *, skipped=None):
    if not profile or not definition:
        return []
    accepted, rejected = accepted_grooves(groove_candidates(faces, profile), definition)
    if skipped is not None:
        skipped.extend(rejected)
    rule = {key: definition[key] for key in ("code", "name")}
    return [{
        "type": "ring_groove", "faceIds": row["faceIds"], "faceRoles": row["faceRoles"],
        "source": "geometry", "status": "pending", "definition": rule, "parameters": row["parameters"],
        "requirements": {"tolerance": None, "roughness": None},
        "note": "槽底和较高外圆通过完整同轴圆边连接径向槽壁，允许中间有相切圆角。",
    } for row in accepted]
