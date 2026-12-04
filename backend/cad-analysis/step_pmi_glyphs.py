"""Geometry tests on bounded source strokes; no manufacturing semantics are inferred here."""

from itertools import combinations

import numpy as np

from step_pmi_vector import fit_circle, line_segments


def _unit(vector):
    length = float(np.linalg.norm(vector))
    return vector / length if length > 0 else None


def _closed_circles(strokes, scale):
    circles = []
    for key, path in strokes:
        fit = fit_circle(np.asarray(path), max(scale * .01, 1e-6))
        if fit and fit['closed']:
            circles.append((str(key), fit))
    return circles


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


def surface_texture_geometry(strokes, epsilon=.00025):
    """Recognize the shared check form, a crossbar between its two arms and a vertex circle."""
    lines = [(key, np.asarray(path[0]), np.asarray(path[-1])) for key, path in strokes if len(path) == 2]
    if len(lines) > 32:
        return []
    circles = [(key, fit) for key, points in strokes if len(points) > 8
               and (fit := fit_circle(np.asarray(points), epsilon)) and fit['closed']]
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
        matches.append(([id_a, id_b], bar, start, [(start, end), (other, outer)]))
    if len(matches) != 1:
        return []
    check, bar, vertex, arms = matches[0]
    found = [('texture_check', check)] + ([('texture_bar', [*check, bar])] if bar else [])
    size = min(np.linalg.norm(arms[0][1] - arms[0][0]), np.linalg.norm(arms[1][1] - arms[1][0]))
    for key, fit in circles:
        center = np.asarray(fit['center'])
        tangent = True
        for start, end in arms:
            axis = end - start
            length = np.linalg.norm(axis)
            offset = center - start
            distance = abs(float(axis[0] * offset[1] - axis[1] * offset[0])) / length if length > 0 else 0.0
            if length <= 0 or abs(distance - fit['radius']) > fit['radius'] * .3:
                tangent = False
                break
        if (tangent or np.linalg.norm(center - vertex) <= size * .35) \
                and .18 <= fit['radius'] / size <= .62:
            found.append(('texture_circle', [key]))
            break
    return found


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


def _chord_deviation(points):
    chord = points[-1] - points[0]
    length = float(np.linalg.norm(chord))
    if length <= 0:
        return 0.0
    middle = points[len(points) // 2]
    return abs(float(chord[0] * (middle - points[0])[1] - chord[1] * (middle - points[0])[0])) / length


def single_stroke_geometry(strokes, bounds, epsilon):
    """Classify a lone stroke as a straightness line, a profile arc or a circularity ring."""
    if len(strokes) != 1:
        return None
    _, points = strokes[0]
    size = float(min(bounds[2] - bounds[0], bounds[3] - bounds[1]))
    width, height = np.ptp(points, axis=0)
    span = float(max(width, height))
    if span <= epsilon:
        return None
    ring = fit_circle(points, max(epsilon, span * .01))
    if ring and ring['closed']:
        return 'single_ring' if min(width, height) / span >= .82 else None
    segments = line_segments(strokes, epsilon)
    if len(segments) == 1:
        _, start, end = segments[0]
        length = float(np.linalg.norm(end - start))
        if length >= size * .55 and abs(end[1] - start[1]) <= max(epsilon, length * .045):
            return 'line'
    chord = float(np.linalg.norm(points[-1] - points[0]))
    # Reject sharp corners before fitting a shallow arc or a full semicircle.
    if chord <= epsilon or width < size * .55 or len(points) < 5:
        return None
    directions = [direction for delta in np.diff(points, axis=0)
                  if np.linalg.norm(delta) > epsilon and (direction := _unit(delta)) is not None]
    fit = fit_circle(points, epsilon, min_points=5)
    if (fit and not fit['closed'] and len(directions) >= 4
            and all(float(np.dot(a, b)) >= .55 for a, b in zip(directions, directions[1:]))
            and abs(points[-1][1] - points[0][1]) <= chord * .12
            and .10 <= _chord_deviation(points) / chord <= .60):
        return 'arc'
    return None


def angular_glyph(lines, bounds, epsilon):
    """Two strokes meeting at one end at an angle between a parallel and a right angle."""
    if len(lines) != 2:
        return False
    size = min(bounds[2] - bounds[0], bounds[3] - bounds[1])
    _, a1, b1 = lines[0]
    _, a2, b2 = lines[1]
    gap, joint, end_a, end_b = min(
        ((np.linalg.norm(start - near), start, end, far)
         for start, end in ((a1, b1), (b1, a1))
         for near, far in ((a2, b2), (b2, a2))),
        key=lambda item: item[0])
    if float(gap) > size * .07:
        return False
    first, second = end_a - joint, end_b - joint
    lengths = np.linalg.norm([first, second], axis=1)
    if float(min(lengths)) < size * .33:
        return False
    cosine = abs(float(np.dot(first, second) / (lengths[0] * lengths[1])))
    angle = float(np.degrees(np.arccos(min(1.0, cosine))))
    return 22 <= angle <= 72


def _has_arrowhead(shaft, lines):
    _, first, last = shaft
    length = float(np.linalg.norm(last - first))
    if length <= 0:
        return False
    for tip, base in ((first, last), (last, first)):
        direction = (tip - base) / length
        sides = set()
        for line in lines:
            if line is shaft:
                continue
            _, start, end = line
            at_tip, tail = (start, end) if np.linalg.norm(start - tip) <= np.linalg.norm(end - tip) else (end, start)
            if np.linalg.norm(at_tip - tip) > length * .07:
                continue
            delta = tail - tip
            ratio = float(np.linalg.norm(delta)) / length
            if not .15 <= ratio <= .45 or np.dot(delta, direction) >= 0:
                continue
            lateral = direction[0] * delta[1] - direction[1] * delta[0]
            if abs(lateral) > length * .04:
                sides.add(1 if lateral > 0 else -1)
        if sides == {1, -1}:
            return True
    return False


def double_arrow_glyph(lines, bounds):
    """Two parallel shafts that each carry a two-sided arrowhead."""
    size = min(bounds[2] - bounds[0], bounds[3] - bounds[1])
    shafts = [line for line in lines if float(np.linalg.norm(line[2] - line[1])) >= size * .55]
    if len(shafts) != 2:
        return False
    axes = [_unit(shaft[2] - shaft[1]) for shaft in shafts]
    if any(axis is None for axis in axes) or abs(float(np.dot(*axes))) < .94:
        return False
    return all(_has_arrowhead(shaft, lines) for shaft in shafts)


def ring_glyphs(strokes, bounds, epsilon):
    """Classify glyphs built around one closed circle: circularity, cylindricity, a modifier."""
    circles = _closed_circles(strokes, min(bounds[2] - bounds[0], bounds[3] - bounds[1]))
    if len(circles) != 1:
        return None
    key, circle = circles[0]
    center, radius = np.asarray(circle['center']), circle['radius']
    others = [(name, path) for name, path in strokes if str(name) != key]
    if not others:
        return 'single_ring'
    lines = line_segments(others, epsilon)
    if len(others) == 2 and len(lines) == 2:
        # Cylindricity: one circle inscribed between two tangent parallel strokes.
        axes, offsets = [], []
        for _, start, end in lines:
            chord = end - start
            length = float(np.linalg.norm(chord))
            if length < radius * 1.4:
                break
            axis = chord / length
            axes.append(axis)
            offsets.append(float(np.dot(center - start, np.array([-axis[1], axis[0]]))))
        if len(axes) == 2 and abs(float(np.dot(*axes))) >= .985 and offsets[0] * offsets[1] < 0 \
                and all(radius * .72 <= abs(value) <= radius * 1.28 for value in offsets):
            return 'ring_with_parallel_lines'
    # A material modifier is a short letter kept well inside an enclosing circle.
    points = np.concatenate([np.asarray(path) for _, path in others])
    if np.max(np.linalg.norm(points - center, axis=1)) > radius * .86:
        return None
    extent = float(np.ptp(points, axis=0).max())
    return 'circled_letter' if .30 <= extent / (2 * radius) <= .80 else None


def radius_letter_glyph(strokes, bounds, epsilon):
    """A cap-height R: left stem, upper bowl and a diagonal leg leaving the stem."""
    if not 2 <= len(strokes) <= 4:
        return False
    points = np.concatenate([np.asarray(path) for _, path in strokes])
    low, high = points.min(axis=0), points.max(axis=0)
    width, height = high - low
    if min(width, height) <= epsilon or not .45 <= width / height <= 1.30:
        return False
    lines = line_segments(strokes, epsilon)
    stem = next((line for line in lines
                 if abs(line[2][0] - line[1][0]) <= width * .12
                 and abs(line[2][1] - line[1][1]) >= height * .72
                 and min(line[1][0], line[2][0]) <= low[0] + width * .30), None)
    if stem is None:
        return False
    leg = False
    for line in lines:
        if line is stem:
            continue
        _, start, end = line
        horizontal, vertical = abs(end[0] - start[0]), abs(end[1] - start[1])
        if horizontal >= width * .28 and vertical >= height * .18 \
                and .55 <= vertical / max(horizontal, epsilon) <= 2.2 \
                and max(start[0], end[0]) >= low[0] + width * .55:
            leg = True
            break
    if not leg:
        return False
    return any(np.ptp(np.asarray(path), axis=0)[0] >= width * .22
               and np.asarray(path).max(axis=0)[0] >= low[0] + width * .45
               and np.asarray(path).min(axis=0)[1] >= low[1] + height * .40
               and np.ptp(np.asarray(path), axis=0)[1] >= height * .22
               for _, path in strokes)
