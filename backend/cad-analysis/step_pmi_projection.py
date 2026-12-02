"""Export per-occurrence evidence from supported legacy STEP PMI."""

import argparse
import json
import re
from hashlib import file_digest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from step_graphic_pmi import read_legacy_graphics


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2), encoding='utf-8')


def project(presentation, tolerance_mm):
    if presentation['status'] != 'available':
        return {'status': presentation['status'], 'issue': 'SOURCE_CURVES_INCOMPLETE'}, []
    planes = presentation['sourcePlanes']
    if len(planes) != 1 or any(planes[0][key] is None for key in ('originMm', 'normal', 'xDirection')):
        return {'status': 'needs_review', 'issue': 'SOURCE_PLANE_UNVERIFIED'}, []
    plane = planes[0]
    origin = np.asarray(plane['originMm'])
    normal = np.asarray(plane['normal'])
    u = np.asarray(plane['xDirection'])
    if not np.all(np.isfinite([origin, normal, u])) or np.linalg.norm(normal) < 1e-12:
        return {'status': 'needs_review', 'issue': 'INVALID_PLANE_AXES'}, []
    normal = normal / np.linalg.norm(normal)
    u = u - np.dot(u, normal) * normal
    if np.linalg.norm(u) < 1e-12:
        return {'status': 'needs_review', 'issue': 'INVALID_PLANE_AXES'}, []
    u = u / np.linalg.norm(u)
    axes = np.stack([u, np.cross(normal, u), normal])
    paths = [(np.asarray(path) - origin) @ axes.T for path in presentation['polylines']]
    points = np.concatenate(paths)
    if not np.all(np.isfinite(points)):
        return {'status': 'needs_review', 'issue': 'INVALID_PROJECTED_POINTS'}, []
    if np.max(np.abs(points[:, :2])) > 1e9:
        return {'status': 'needs_review', 'issue': 'PROJECTED_COORDINATE_LIMIT'}, []
    offset = float(np.median(points[:, 2]))
    residual = float(np.max(np.abs(points[:, 2] - offset)))
    # Keep original depth in source-reference.json, including non-coplanar leader strokes.
    status = 'available' if residual <= tolerance_mm else 'needs_review'
    return {'status': status, 'issue': None if status == 'available' else 'NON_COPLANAR_CURVES',
            'plane': plane, 'axesWorld': axes.tolist(), 'planeOffsetMm': offset,
            'maximumResidualMm': residual, 'toleranceMm': tolerance_mm}, paths


def render(folder, paths):
    points = np.concatenate(paths)
    left, bottom = points[:, :2].min(axis=0)
    right, top = points[:, :2].max(axis=0)
    span = max(right - left, top - bottom)
    scale = min(512 / max(span, 1e-6), 1000)
    margin = 16
    width = int(np.ceil((right - left) * scale)) + 2 * margin + 1
    height = int(np.ceil((top - bottom) * scale)) + 2 * margin + 1
    image = Image.new('L', (width, height), 255)
    draw = ImageDraw.Draw(image)
    vectors = []
    for path in paths:
        pixels = [(float((x - left) * scale + margin), float((top - y) * scale + margin)) for x, y, _ in path]
        draw.line([(round(x), round(y)) for x, y in pixels], fill=0, width=1)
        coordinates = ' '.join(f'{x:.8g},{y:.8g}' for x, y in pixels)
        vectors.append(f'<polyline points="{coordinates}"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}">\n'
           '<g fill="none" stroke="black" stroke-width="1">\n'
           + '\n'.join(vectors) + '\n</g>\n</svg>\n')
    (folder / 'presentation.svg').write_text(svg, encoding='utf-8')
    image.save(folder / 'original.png')
    image.save(folder / 'ocr-input.png')
    return {'width': width, 'height': height, 'pixelsPerMm': scale, 'paddingPx': margin,
            'planePointAtPaddingPx': [left, top], 'pixelYAxis': 'down'}


def export_step_graphics(source, destination, annotation_ids=(), tolerance_mm=0.01):
    if source.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('MODEL_LIMIT')
    if not np.isfinite(tolerance_mm) or tolerance_mm < 0:
        raise ValueError('Invalid projection tolerance')
    rows = read_legacy_graphics(source, include_source=True)
    by_id = {row['annotationId']: row for row in rows}
    chosen = list(dict.fromkeys(annotation_ids)) if annotation_ids else list(by_id)
    if any(item not in by_id or not re.fullmatch(r'PMI:#\d+', item) for item in chosen):
        raise ValueError('Requested annotation is unavailable in the supported source format')
    with source.open('rb') as stream:
        source_hash = file_digest(stream, 'sha256').hexdigest()
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise ValueError('Evidence directory must be empty')
    summary = []
    for annotation_id in chosen:
        row = by_id[annotation_id]
        folder = destination / annotation_id.removeprefix('PMI:#')
        folder.mkdir()
        write_json(folder / 'source-reference.json', {**row, 'stepSha256': source_hash})
        projection, paths = project(row['presentation'], tolerance_mm)
        if projection['status'] == 'available':
            projection['image'] = render(folder, paths)
        write_json(folder / 'projection.json', projection)
        summary.append({'annotationId': annotation_id, 'directory': folder.name,
                        'status': projection['status'], 'issue': projection['issue']})
    write_json(destination / 'summary.json', {'stepSha256': source_hash, 'annotations': summary})
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--annotation', action='append', default=[])
    parser.add_argument('--tolerance-mm', type=float, default=0.01)
    args = parser.parse_args()
    export_step_graphics(args.source, args.destination, args.annotation, args.tolerance_mm)
