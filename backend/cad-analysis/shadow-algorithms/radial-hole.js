function recognize(ctx, config) {
  const tolerance = 1e-5;
  const { origin, direction } = ctx.mainAxis().value;
  const segments = ctx.profileSegments().filter(row => row.type === '外圆段');
  if (!segments.length) return { candidates: [] };
  const first = Math.min(...segments.map(row => row.from_mm));
  const last = Math.max(...segments.map(row => row.to_mm));
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const candidates = [];
  let uncertainHoleForm = false;
  for (const primitive of ctx.primitives()) {
    if (!['through_hole', 'hole_candidate'].includes(primitive.kind) || primitive.intersectsOtherCylinder) continue;
    const { axis, centerMm, diameterMm } = primitive.parameters;
    if (!axis || !centerMm) continue;
    const offset = centerMm.map((value, i) => value - origin[i]);
    const cross = [direction[1] * axis[2] - direction[2] * axis[1],
      direction[2] * axis[0] - direction[0] * axis[2], direction[0] * axis[1] - direction[1] * axis[0]];
    const norm = Math.hypot(...cross);
    if (norm < 1e-8 || Math.abs(dot(offset, cross)) / norm > 0.01) continue;
    const stationMm = dot(offset, direction);
    if (stationMm < first - tolerance || stationMm > last + tolerance) continue;
    const axisAngleDeg = Math.acos(Math.min(1, Math.abs(dot(direction, axis)))) * 180 / Math.PI;
    if (90 - axisAngleDeg > config.maximumAngleDeviationDeg + tolerance) continue;
    if (config.minimumDiameterMm != null && diameterMm < config.minimumDiameterMm - tolerance) continue;
    if (config.maximumDiameterMm != null && diameterMm > config.maximumDiameterMm + tolerance) continue;
    candidates.push({ faceRoles: { bore: primitive.faceIds }, parameters: { axis, axisAngleDeg, diameterMm, stationMm } });
    uncertainHoleForm ||= primitive.kind === 'hole_candidate';
  }
  return { candidates, diagnostics: uncertainHoleForm ? [{ code: 'HOLE_FORM_NEEDS_REVIEW' }] : [] };
}
