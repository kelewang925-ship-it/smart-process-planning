function recognize(ctx, config) {
  const tolerance = config.toleranceMm;
  const profile = ctx.profileSegments();
  const cylinders = profile.filter(row => row.type === '外圆段');
  const outer = new Set(cylinders.flatMap(row => row.faceIds));
  const fillets = new Set(ctx.primitives('fillet').flatMap(row => row.faceIds));
  const chamfers = new Set(ctx.primitives('chamfer').flatMap(row => row.faceIds));

  function ring(faces, station, radius, allowed, tangent) {
    const contacts = new Set();
    const counted = new Set();
    let arcTotal = 0;
    for (const face of faces) {
      for (const edge of ctx.edges(face)) {
        const arc = edge.coaxialArc;
        if (!arc || Math.abs(arc.stationMm - station) > tolerance || Math.abs(arc.radiusMm - radius) > tolerance ||
            (tangent && !(edge.normalAlignment >= 1 - 1e-6))) continue;
        const neighbors = edge.faceIds.filter(id => id !== face && allowed.has(id));
        if (!neighbors.length) continue;
        for (const id of neighbors) contacts.add(id);
        if (!counted.has(edge.id)) {
          arcTotal += arc.sweepRad;
          counted.add(edge.id);
        }
      }
    }
    return Math.abs(arcTotal - 2 * Math.PI) <= tolerance ? contacts : new Set();
  }

  function hasSupport(faces, station, radius, outward) {
    if (ring(faces, station, radius, outer, false).size) return true;
    const roundFaces = ring(faces, station, radius, fillets, true);
    const boundary = outward < 0 ? 'to_mm' : 'from_mm';
    return roundFaces.size > 0 && cylinders.some(cylinder =>
      (cylinder[boundary] - station) * outward > tolerance &&
      ring(cylinder.faceIds, cylinder[boundary], cylinder.radius_mm, roundFaces, true).size === roundFaces.size);
  }

  const candidates = [];
  for (const cone of profile) {
    if (cone.type !== '锥面' || cone.faceIds.some(face => chamfers.has(face))) continue;
    const { from_mm: start, to_mm: end, start_radius_mm: first, end_radius_mm: last } = cone;
    const lengthMm = end - start;
    const radialChange = Math.abs(first - last);
    if (radialChange <= tolerance || lengthMm <= radialChange + tolerance ||
        !hasSupport(cone.faceIds, start, first, -1) || !hasSupport(cone.faceIds, end, last, 1)) continue;
    candidates.push({ faceRoles: { surface: cone.faceIds }, parameters: {
      diametersMm: [2 * first, 2 * last].sort((a, b) => b - a), lengthMm,
      halfAngleDeg: Math.atan2(radialChange, lengthMm) * 180 / Math.PI, taper: 2 * radialChange / lengthMm,
    } });
  }
  return { candidates };
}
