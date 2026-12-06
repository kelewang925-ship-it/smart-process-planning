function recognize(ctx, config) {
  const tolerance = config.toleranceMm;
  const mainAxis = ctx.mainAxis();
  if (mainAxis.status !== 'KNOWN') return { candidates: [] };
  const { direction, origin } = mainAxis.value;
  const dot = (a, b) => a.reduce((total, value, index) => total + value * b[index], 0);
  const parallel = axis => axis && Math.abs(dot(axis, direction)) >= 1 - 1e-8;
  const outer = ctx.profileSegments().filter(row => row.type === '外圆段');
  const outerFaces = new Set(outer.flatMap(row => row.faceIds));
  const planes = new Set(ctx.faces('plane').filter(face => parallel(face.parameters.normal)).map(face => face.id));
  function ring(faces, station, radius) {
    const supports = new Set();
    const counted = new Set();
    let sweep = 0;
    for (const faceId of faces) {
      for (const edge of ctx.edges(faceId)) {
        const arc = edge.cylinderArcs?.[faceId];
        if (!arc || Math.abs(station - arc.stationMm) > tolerance || Math.abs(radius - arc.radiusMm) > tolerance) continue;
        const attached = edge.faceIds.filter(id => id !== faceId && planes.has(id));
        if (!attached.length) continue;
        for (const id of attached) supports.add(id);
        if (!counted.has(edge.id)) {
          counted.add(edge.id);
          sweep += arc.sweepRad;
        }
      }
    }
    return Math.abs(sweep - 2 * Math.PI) <= tolerance ? [...supports] : [];
  }

  const candidates = [];
  for (const cylinder of ctx.primitives('external_cylinder')) {
    const { axis, centerMm, diameterMm, axialSpanMm } = cylinder.parameters;
    if (!parallel(axis)) continue;
    const vector = centerMm.map((value, index) => value - origin[index]);
    const center = dot(vector, direction);
    const offset = vector.map((value, index) => value - direction[index] * center);
    const offsetMm = Math.hypot(...offset);
    if (offsetMm <= config.minimumAxisOffsetMm) continue;
    const start = center - axialSpanMm / 2;
    const end = center + axialSpanMm / 2;
    if (outer.some(row => Math.min(end, row.to_mm) - Math.max(start, row.from_mm) > tolerance)) continue;
    const rings = [start, end].map(station => ring(cylinder.faceIds, station, diameterMm / 2));
    if (rings.some(supports => !supports.length) || !rings.flat().some(face =>
      ctx.edges(face).some(edge => edge.kind === 'shared' && edge.curve === 'circle' && edge.faceIds.some(id => outerFaces.has(id))))) continue;
    candidates.push({ faceRoles: { surface: cylinder.faceIds }, parameters: {
      diameterMm, lengthMm: end - start, axis, offsetMm, offsetDirection: offset.map(value => value / offsetMm),
    } });
  }
  return { candidates };
}
