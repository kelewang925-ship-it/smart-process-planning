import math


def edge_owners(faces):
    owners = {}
    for face in faces:
        for edge in face.Edges():
            owners.setdefault(edge.hashCode(), []).append((edge, face))
    return owners


def coaxial_arc(edge, origin, axis, tolerance=1e-5):
    """Return station, radius and sweep for an analytic or fitted coaxial circular edge."""
    from cadquery import Vector
    from OCP.BRepAdaptor import BRepAdaptor_Curve

    kind = edge.geomType()
    if kind not in ("CIRCLE", "BSPLINE"):
        return None
    curve = BRepAdaptor_Curve(edge.wrapped)
    start, end = curve.FirstParameter(), curve.LastParameter()
    if kind == "CIRCLE":
        circle = curve.Circle()
        offset = Vector(*circle.Location().Coord()) - origin
        station = offset.dot(axis)
        if ((offset - axis * station).Length > tolerance
                or abs(Vector(*circle.Axis().Direction().Coord()).dot(axis)) < 1 - 1e-8):
            return None
        return station, circle.Radius(), abs(end - start)

    stations, radii, directions = [], [], []
    for step in range(17):
        offset = Vector(*curve.Value(start + (end - start) * step / 16).Coord()) - origin
        station = offset.dot(axis)
        radial = offset - axis * station
        radius = radial.Length
        if radius <= tolerance:
            return None
        stations.append(station)
        radii.append(radius)
        directions.append(radial / radius)
    if max(stations) - min(stations) > tolerance or max(radii) - min(radii) > tolerance:
        return None
    angles = [math.atan2(a.cross(b).dot(axis), a.dot(b)) for a, b in zip(directions, directions[1:])]
    if any(angle > tolerance for angle in angles) and any(angle < -tolerance for angle in angles):
        return None
    sweep = abs(sum(angles))
    return (sum(stations) / len(stations), sum(radii) / len(radii), sweep) if sweep > tolerance else None
