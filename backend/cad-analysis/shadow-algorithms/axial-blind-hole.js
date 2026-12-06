function recognize(ctx, config) {
  const mainAxis = ctx.mainAxis();
  const cylinders = ctx.profileSegments().filter(row => row.type === '外圆段');
  if (mainAxis.status !== 'KNOWN' || !cylinders.length) return { candidates: [] };
  const { direction, origin } = mainAxis.value;
  const ends = [Math.min(...cylinders.map(row => row.from_mm)), Math.max(...cylinders.map(row => row.to_mm))];
  const tolerance = 1e-5;
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  const offset = point => point.map((value, index) => value - origin[index]);
  const atEnd = station => ends.some(end => Math.abs(station - end) <= tolerance);
  const within = (value, min, max) => (min == null || value >= min - tolerance) && (max == null || value <= max + tolerance);
  const cavities = ctx.cavityConnectivity().nodes;
  const candidates = [];
  const diagnostics = new Set();
  for (const hole of ctx.primitives('blind_hole')) {
    const { axis, centerMm, diameterMm, axialSpanMm: depthMm } = hole.parameters;
    const delta = offset(centerMm);
    const centerStationMm = dot(delta, direction);
    if (Math.abs(dot(axis, direction)) < 1 - 1e-8 ||
        Math.hypot(...delta.map((value, index) => value - direction[index] * centerStationMm)) > tolerance) continue;
    if (!atEnd(centerStationMm - depthMm / 2) && !atEnd(centerStationMm + depthMm / 2)) continue;
    const floor = cavities.find(row => row.faceIds.length === hole.faceIds.length &&
      row.faceIds.every(face => hole.faceIds.includes(face)));
    if (!floor?.floorCenterMm || !floor.floorFaceIds.length) {
      diagnostics.add('MISSING_PLANAR_FLOOR');
      continue;
    }
    const floorStationMm = dot(offset(floor.floorCenterMm), direction);
    const entryStationMm = 2 * centerStationMm - floorStationMm;
    if (!atEnd(entryStationMm)) continue;
    if (!within(diameterMm, config.minimumDiameterMm, config.maximumDiameterMm) ||
        !within(depthMm, config.minimumDepthMm, config.maximumDepthMm)) {
      diagnostics.add('THRESHOLD');
      continue;
    }
    candidates.push({
      faceRoles: { bore: hole.faceIds, floor: floor.floorFaceIds },
      parameters: { diameterMm, depthMm, centerStationMm, entryStationMm, floorStationMm, axis },
    });
  }
  return { candidates, diagnostics: [...diagnostics].map(code => ({ code })) };
}
