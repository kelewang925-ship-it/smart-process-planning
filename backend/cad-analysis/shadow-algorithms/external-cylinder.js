function recognize(ctx, config) {
  const tolerance = 1e-5;
  const { direction: axis, origin } = ctx.mainAxis().value;
  const excluded = new Set([
    ...ctx.features('SHAFT_RING_GROOVE').flatMap(row => row.faceRoles.bottom),
    ...ctx.features('SHAFT_ROUNDED_FLATS_BAND').flatMap(row => row.faceRoles.arcs),
    ...ctx.features('SHAFT_BOSS_INTERRUPTED_CYLINDER').flatMap(row => row.faceIds),
  ]);
  const cylinders = ctx.profileSegments().filter(segment => segment.type === '外圆段');
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const minus = (a, b) => a.map((value, i) => value - b[i]);
  const station = point => dot(minus(point, origin), axis);
  const near = (a, b) => Math.abs(a - b) <= tolerance;
  const boundary = (ids, curve) => ids.flatMap(id => ctx.edges(id).flatMap(edge =>
    edge.kind === 'shared' && edge.curve === curve
      ? edge.faceIds.filter(face => !ids.includes(face)).map(face => ({ edge, face })) : []));
  const longitudinal = (edge, start, end) => {
    const [a, b] = edge.endPointsMm;
    const vector = minus(b, a);
    const length = Math.hypot(...vector);
    const ends = [station(a), station(b)].sort((a, b) => a - b);
    return length > tolerance && near(ends[0], start) && near(ends[1], end)
      && Math.abs(dot(vector, axis)) / length >= 1 - 1e-8;
  };
  const recessFaces = new Set();
  for (const floor of cylinders) {
    const { from_mm: start, to_mm: end, radius_mm: radius } = floor;
    const higher = cylinders.filter(segment => segment.radius_mm > radius + tolerance
      && segment.from_mm <= start + tolerance && segment.to_mm >= end - tolerance);
    if (!higher.length) continue;
    const unlinked = new Set(floor.faceIds);
    while (unlinked.size) {
      const group = [[...unlinked].sort()[0]];
      unlinked.delete(group[0]);
      for (const id of group) {
        for (const { face } of boundary([id], 'line')) if (unlinked.delete(face)) group.push(face);
      }
      const openings = new Map();
      for (const { edge, face } of boundary(group, 'circle')) {
        const plane = ctx.face(face);
        if (plane.kind !== 'plane' || !edge.coaxialArc) continue;
        const outward = dot(plane.parameters.normal, axis);
        if (outward <= -1 + 1e-8 && near(edge.coaxialArc.stationMm, start)) openings.set(0, face);
        if (outward >= 1 - 1e-8 && near(edge.coaxialArc.stationMm, end)) openings.set(1, face);
      }
      if (openings.size !== 2) continue;
      const center = [0, 1, 2].map(i => group.reduce((sum, id) => sum + ctx.face(id).centerMm[i], 0) / group.length);
      const walls = new Set();
      for (const { edge, face } of boundary(group, 'line')) {
        const plane = ctx.face(face);
        if (plane.kind !== 'plane' || !longitudinal(edge, start, end)) continue;
        const normal = plane.parameters.normal;
        const middle = edge.endPointsMm[0].map((value, i) => (value + edge.endPointsMm[1][i]) / 2);
        const adjacent = boundary([face], 'line').map(row => row.face);
        if (Math.abs(dot(normal, axis)) <= tolerance && dot(normal, minus(center, middle)) > tolerance
            && [...openings.values()].every(id => adjacent.includes(id))) walls.add(face);
      }
      if (walls.size !== 2) continue;
      const rims = [...walls].map(wall => boundary([wall], 'line').filter(({ edge }) => longitudinal(edge, start, end)));
      if (higher.filter(segment => rims.every(edges => edges.filter(row => segment.faceIds.includes(row.face)).length === 1))
        .length === 1) group.forEach(id => recessFaces.add(id));
    }
  }
  const candidates = [];
  for (const segment of cylinders) {
    const surface = segment.faceIds.filter(id => !recessFaces.has(id));
    if (!surface.length || surface.some(id => excluded.has(id))) continue;
    const diameterMm = 2 * segment.radius_mm;
    const lengthMm = segment.to_mm - segment.from_mm;
    if (config.minimumDiameterMm != null && diameterMm < config.minimumDiameterMm - tolerance) continue;
    if (config.maximumDiameterMm != null && diameterMm > config.maximumDiameterMm + tolerance) continue;
    if (config.minimumLengthMm != null && lengthMm < config.minimumLengthMm - tolerance) continue;
    candidates.push({ faceRoles: { surface },
      parameters: { diameterMm, lengthMm, startMm: segment.from_mm, endMm: segment.to_mm, axis } });
  }
  return { candidates };
}
