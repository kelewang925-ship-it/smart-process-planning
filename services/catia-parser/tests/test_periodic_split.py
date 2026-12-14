from math import pi

from app.fusion.geometry_mapping import trim_coverage, _boundary_faces


def test_split_needs_both_native_rings_and_complementary_half_faces():
    native = {"brepReference": "Selection_RSur:(Face:(Brp:(A));Body;Z0)",
              "areaMm2": 6*pi, "perimeterMm": 4*pi, "centroidMm": [0, 0, 1.5],
              "catiaType": "CylindricalFace", "radiusMm": 1,
              "axisPointMm": [0, 0, 0], "axis": {"dir": [0, 0, 1]}}
    edges = [{"brepReference": f"Selection_REdge:(Edge:(Face:(Brp:(A));Face:(B{z})))",
              "lengthMm": 2*pi, "midpointMm": [0, 0, z]} for z in (0, 3)]
    parts = [{"kind": "cylinder", "radiusMm": 1, "axisPoint": [0, 0, 0],
              "axisDir": [0, 0, 1], "areaMm2": 3*pi, "centroidMm": [sign*2/pi, 0, 1.5],
              "halfBand": {"seams": [1, 2], "rings": [
                  {"center": [0, 0, z], "radius": 1, "mid": [sign, 0, z]} for z in (0, 3)]}}
             for sign in (-1, 1)]

    def check(allowed=True):
        face, = _boundary_faces({"faces": [native], "edges": edges})
        return trim_coverage(face, parts, position_allowed=allowed)["status"]

    assert check() == "VERIFIED"
    assert check(False) != "VERIFIED"
    parts[1]["halfBand"]["seams"] = [1, 3]
    assert check() != "VERIFIED"
    parts[1]["halfBand"]["seams"] = [1, 2]
    parts[1]["halfBand"]["rings"][0]["mid"] = [-1, 0, 0]
    assert check() != "VERIFIED"
    parts[1]["halfBand"]["rings"][0]["mid"] = [1, 0, 0]
    edges[0]["midpointMm"][0] = 1
    assert check() != "VERIFIED"
    edges.pop()
    assert check() != "VERIFIED"
