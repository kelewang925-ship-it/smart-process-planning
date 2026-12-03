"""Geometry tests on bounded source strokes; no manufacturing semantics are inferred here."""

from itertools import combinations

import numpy as np

from step_pmi_vector import line_segments


def closed_components(strokes, epsilon):
    """Join unambiguous endpoint chains, including a STEP exporter splitting each edge."""
    unused = [(str(key), np.asarray(path)) for key, path in strokes if len(path) >= 2]
    if len(unused) > 64:
        return []
    closed = []
    while unused:
        key, path = unused.pop(0)
        ids = [key]
        for _ in range(64):
            if np.linalg.norm(path[0] - path[-1]) <= epsilon and len(path) >= 4:
                closed.append((ids, path))
                break
            ends = [(i, reverse) for i, (_, other) in enumerate(unused)
                    for reverse, end in ((False, other[0]), (True, other[-1]))
                    if np.linalg.norm(path[-1] - end) <= epsilon]
            if len(ends) != 1:
                break
            i, reverse = ends[0]
            key, other = unused.pop(i)
            ids.append(key)
            path = np.concatenate((path, (other[::-1] if reverse else other)[1:]))
    return closed


def quadrilateral(path, epsilon):
    edges = line_segments([('loop', path)], epsilon)
    if len(edges) != 4:
        return None
    vectors = np.array([b - a for _, a, b in edges])
    lengths = np.linalg.norm(vectors, axis=1)
    if min(lengths) <= epsilon or not np.allclose(lengths[:2], lengths[2:], rtol=.08, atol=epsilon):
        return None
    directions = vectors / lengths[:, None]
    if min(-np.dot(directions[0], directions[2]), -np.dot(directions[1], directions[3])) < .98:
        return None
    return abs(float(np.dot(directions[0], directions[1])))


def closed_gdt_geometry(strokes, epsilon):
    loops = closed_components(strokes, epsilon)
    if len(loops) != 1:
        return None
    ids, path = loops[0]
    open_strokes = [(key, other) for key, other in strokes if key not in ids]
    width, height = np.ptp(path, axis=0)
    if min(width, height) < epsilon * 6:
        return None
    if not open_strokes:
        if (angle := quadrilateral(path, epsilon)) is not None and .14 <= angle <= .85:
            return 'parallelogram'
        segments = line_segments([('loop', path)], epsilon)
        if len(segments) >= 5 and .16 <= height / width <= .70:
            _, a, b = max(segments, key=lambda line: np.linalg.norm(line[2] - line[1]))
            if abs(a[1] - b[1]) < epsilon and abs(a[0] - b[0]) >= width * .87:
                y = path[:, 1] - (a[1] + b[1]) / 2
                if y.min() >= -epsilon or y.max() <= epsilon:
                    return 'arc_with_baseline'
    if len(open_strokes) == 2 and len(path) >= 9 and .53 <= height / width <= 1.75:
        center = (path.min(axis=0) + path.max(axis=0)) / 2
        radii = np.linalg.norm((path - center) / (np.array([width, height]) / 2), axis=1)
        # AP242 can tessellate the upper and lower halves unevenly.
        if np.max(abs(radii - 1)) > .18:
            return None
        lines = line_segments(open_strokes, epsilon)
        if len(lines) != 2:
            return None
        vertical = horizontal = False
        for _, a, b in lines:
            dx, dy = abs(b - a)
            if np.linalg.norm((a + b) / 2 - center) > min(width, height) * .13:
                return None
            horizontal |= dx >= width * 1.1 and dy <= epsilon
            vertical |= dy >= height * 1.1 and dx <= epsilon
        if horizontal and vertical:
            return 'ring_cross'
    return None


def surface_texture_geometry(strokes):
    """Recognize the shared check form and a crossbar between its two arms."""
    lines = [(key, np.asarray(path[0]), np.asarray(path[-1])) for key, path in strokes if len(path) == 2]
    if len(lines) > 32:
        return []
    matches = []
    for (id_a, a, b), (id_b, c, d) in combinations(lines, 2):
        sa, sb = np.linalg.norm(b - a), np.linalg.norm(d - c)
        if min(sa, sb) <= 0 or not .37 <= min(sa, sb) / max(sa, sb) <= .57:
            continue
        tolerance = min(sa, sb) * .06
        pairs = [(start, end, other, outer) for start, end in ((a, b), (b, a))
                 for other, outer in ((c, d), (d, c)) if np.linalg.norm(start - other) <= tolerance]
        if len(pairs) != 1:
            continue
        start, end, other, outer = pairs[0]
        short, long = (end - start, outer - other) if sa < sb else (outer - other, end - start)
        if not .42 <= np.dot(short, long) / (sa * sb) <= .58:
            continue
        tip = other + short if sb < sa else start + short
        bar = None
        for key, left, right in lines:
            if key in (id_a, id_b):
                continue
            a1, b1 = (left, right) if np.linalg.norm(left - tip) < np.linalg.norm(right - tip) else (right, left)
            axis = b1 - a1
            length = np.linalg.norm(axis)
            if not .80 <= length / min(sa, sb) <= 1.25 or np.linalg.norm(a1 - tip) > tolerance:
                continue
            long_origin = start if sa > sb else other
            target = b1 - long_origin
            along = np.dot(target, long) / np.dot(long, long)
            if .3 <= along <= .65 and np.linalg.norm(target - along * long) <= tolerance:
                bar = key
                break
        matches.append(([id_a, id_b], bar))
    if len(matches) != 1:
        return []
    check, bar = matches[0]
    return [('texture_check', check)] + ([('texture_bar', [*check, bar])] if bar else [])


def datum_box(strokes):
    """Find a closed near-square label frame, without interpreting its letter."""
    boxes = []
    for key, path in strokes:
        width, height = np.ptp(path, axis=0)
        extent = max(width, height)
        if extent <= 0 or len(path) < 5 or np.linalg.norm(path[0] - path[-1]) > extent * .02:
            continue
        if (angle := quadrilateral(path, extent * .015)) is None or angle > .08:
            continue
        edges = line_segments([(key, path)], extent * .015)
        lengths = [np.linalg.norm(end - start) for _, start, end in edges]
        if min(lengths) / max(lengths) < .82:
            continue
        low, high = path.min(axis=0), path.max(axis=0)
        letters = [(stroke, points) for stroke, points in strokes if stroke != key
                   and np.all(points.min(axis=0) > low + extent * .06)
                   and np.all(points.max(axis=0) < high - extent * .06)]
        if letters and np.ptp(np.concatenate([points for _, points in letters]), axis=0).max() >= extent * .24:
            boxes.append((key, letters))
    return boxes[0] if len(boxes) == 1 else None
