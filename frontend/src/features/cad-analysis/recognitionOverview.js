const linearTolerance = 0.03;
const parallelThreshold = 0.99999;
const minimumAxialCoverage = 0.6;
const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const difference = (a, b) => a.map((value, index) => value - b[index]);
const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= linearTolerance;
const aligned = (direction, axis) => {
  if (!vector(direction)) return false;
  const length = Math.hypot(...direction);
  return length > 0 && Math.abs(dot(direction, axis)) >= parallelThreshold * length;
};
const label = value => typeof value === 'string' && value.trim() ? value : '';

function projection(point, origin, axis) {
  const offset = difference(point, origin);
  const axial = dot(offset, axis);
  return { axial, radial: Math.hypot(...offset.map((value, index) => value - axial * axis[index])) };
}

function matchProfile(segment, coordinate, geometryFeatures) {
  if (!coordinate || segment.type !== '外圆段' || !Number.isFinite(segment.radius_mm) || !Number.isFinite(segment.from_mm) || !Number.isFinite(segment.to_mm)
      || segment.from_mm >= segment.to_mm) return [];
  const { origin, axis } = coordinate;
  return geometryFeatures.filter(({ type, parameters: p }) => {
    if (type !== 'external_cylinder' || !p || !vector(p.centerMm) || !aligned(p.axis, axis) ||
        !close(p.diameterMm, segment.radius_mm * 2) || !Number.isFinite(p.axialSpanMm)) return false;
    const { axial, radial } = projection(p.centerMm, origin, axis);
    const halfSpan = p.axialSpanMm / 2;
    // Chamfers and edge breaks shorten the final cylinder relative to the design sketch.
    return radial <= linearTolerance &&
      p.axialSpanMm >= (segment.to_mm - segment.from_mm) * minimumAxialCoverage &&
      axial - halfSpan >= segment.from_mm - linearTolerance &&
      axial + halfSpan <= segment.to_mm + linearTolerance;
  });
}

function profileAnnotation(annotation, segment, coordinate) {
  if (!coordinate || annotation.placement?.inferred || !vector(annotation.placement?.origin_mm)) return false;
  const interval = typeof annotation.profile_hit === 'string' &&
    /轴向\s*(-?\d+(?:\.\d+)?)\s*[~～]\s*(-?\d+(?:\.\d+)?)/.exec(annotation.profile_hit);
  if (!interval || !annotation.profile_hit.startsWith(segment.type + ' ') ||
      !close(Number(interval[1]), segment.from_mm) || !close(Number(interval[2]), segment.to_mm)) return false;
  if (segment.type === '外圆段') {
    const diameter = /Ø\s*(\d+(?:\.\d+)?)/.exec(annotation.profile_hit);
    if (!diameter || !close(Number(diameter[1]), segment.radius_mm * 2)) return false;
  }
  const { axial } = projection(annotation.placement.origin_mm, coordinate.origin, coordinate.axis);
  return axial >= segment.from_mm - linearTolerance && axial <= segment.to_mm + linearTolerance;
}

export function recognitionOverview(data, geometryFeatures = []) {
  if (!data) return { catia: [], profile: [], matchesByGeometry: new Map() };
  const coordinate = data.profile?.axis_system;
  const origin = coordinate?.origin_mm;
  const direction = coordinate?.u_dir;
  const length = vector(direction) ? Math.hypot(...direction) : 0;
  const axis = data.profile?.usable && vector(origin) && length > 0 ? { origin, axis: direction.map(value => value / length) } : null;
  const catia = data.features.map((item, index) => ({
    id: `catia:${index}`, family: 'catia', item,
    name: label(item.name) || label(item.kind) || 'CATIA 特征',
    annotations: typeof item.id === 'string' ? data.pmi.filter(pmi => Array.isArray(pmi.associated_feature_ids) && pmi.associated_feature_ids.includes(item.id)) : [],
    matches: [],
  }));
  const profile = data.profile.segments.map((item, index) => ({
    id: `profile:${index}`, family: 'profile', item,
    name: item.type === '外圆段' && Number.isFinite(item.radius_mm) ? `外圆段 Ø${Number((item.radius_mm * 2).toFixed(4))}` : label(item.type) || '轮廓段',
    annotations: data.pmi.filter(annotation => profileAnnotation(annotation, item, axis)),
    matches: matchProfile(item, axis, geometryFeatures),
  }));
  const matchesByGeometry = new Map();
  for (const row of profile) {
    if (row.matches.length !== 1) continue;
    const id = row.matches[0].id;
    matchesByGeometry.set(id, [...(matchesByGeometry.get(id) ?? []), row]);
  }
  return { catia, profile, matchesByGeometry };
}
