"""Bounded analysis of projected STEP strokes. Coordinates remain reversible."""

from itertools import combinations

import numpy as np


def normalize(paths, ids):
    if not paths or len(paths) != len(ids) or len(paths) > 256 or sum(map(len, paths)) > 30_000:
        raise ValueError('VECTOR_INPUT_LIMIT')
    points = [np.asarray(path, dtype=float)[:, :2] for path in paths]
    joined = np.concatenate(points)
    if not np.isfinite(joined).all():
        raise ValueError('VECTOR_INVALID_COORDINATES')
    origin = joined.min(axis=0)
    scale = float(np.ptp(joined, axis=0).max())
    if scale <= 0:
        raise ValueError('VECTOR_EMPTY_EXTENT')
    return [(key, (path - origin) / scale) for key, path in zip(ids, points)], origin, scale


def line_segments(strokes, epsilon):
    """Merge consecutive near-collinear segments within each source stroke."""
    lines = []
    for key, points in strokes:
        if len(points) < 2:
            continue
        first = previous = points[0]
        for end in points[1:]:
            if np.linalg.norm(end - previous) <= epsilon:
                continue
            delta, prior = end - first, previous - first
            length = np.linalg.norm(prior)
            cross = abs(delta[0] * prior[1] - delta[1] * prior[0])
            if length > epsilon and (cross > epsilon * length or np.dot(delta, prior) <= 0):
                lines.append((key, first, previous))
                first = previous
            previous = end
        if np.linalg.norm(previous - first) > epsilon:
            lines.append((key, first, previous))
    return lines


def fit_circle(points, epsilon, *, min_points=10):
    if len(points) < min_points:
        return None
    xy = points - points.mean(axis=0)
    center_x, center_y, square = np.linalg.lstsq(
        np.column_stack((2 * xy, np.ones(len(xy)))), np.square(xy).sum(axis=1), rcond=None
    )[0]
    center = np.array([center_x, center_y])
    radii = np.linalg.norm(xy - center, axis=1)
    radius = float(radii.mean())
    if square <= 0 or radius <= epsilon or np.max(abs(radii - radius)) > radius * .07:
        return None
    extent = np.ptp(points, axis=0)
    closed = np.linalg.norm(points[0] - points[-1]) <= max(epsilon, radius * .08)
    if closed and min(extent) < radius * 1.7:
        return None
    return {'center': (center + points.mean(axis=0)).tolist(), 'radius': radius, 'closed': bool(closed),
            'relativeResidual': float(np.max(abs(radii - radius)) / radius)}


def stroke_evidence(strokes, epsilon):
    return [{'strokeId': key, 'bounds': [*points.min(axis=0).tolist(), *points.max(axis=0).tolist()],
             'length': float(np.linalg.norm(np.diff(points, axis=0), axis=1).sum()),
             'closed': bool(np.linalg.norm(points[0] - points[-1]) <= epsilon),
             'circle': fit_circle(points, epsilon)} for key, points in strokes]


def component_ids(strokes, epsilon):
    """Associate endpoints, keeping closed inner and outer contours independent."""
    group = {key: {key} for key, _ in strokes}
    for (first, a), (second, b) in combinations(strokes, 2):
        if np.linalg.norm(a[[0, -1], None, :] - b[None, [0, -1], :], axis=2).min() <= epsilon:
            merged = group[first] | group[second]
            for key in merged:
                group[key] = merged
    return sorted({tuple(sorted(keys)) for keys in group.values()})
