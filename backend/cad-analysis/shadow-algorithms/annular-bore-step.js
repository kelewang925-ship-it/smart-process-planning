function recognize(ctx, config) {
  const mainAxis = ctx.mainAxis();
  if (mainAxis.status !== 'KNOWN') return { candidates: [] };
  const { direction, origin } = mainAxis.value;
  const tolerance = config.toleranceMm;
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const delta = point => point.map((value, i) => value - origin[i]);
  const station = point => dot(delta(point), direction);
  const parallel = axis => axis && Math.abs(dot(axis, direction)) >= 1 - 1e-8;
  const bores = ctx.primitives().filter(row => {
    const { axis, centerMm } = row.parameters;
    if (!['through_hole', 'hole_candidate', 'blind_hole'].includes(row.kind) || !parallel(axis) || !centerMm) return false;
    const relative = delta(centerMm);
    const axial = dot(relative, direction);
    return Math.hypot(...relative.map((value, i) => value - direction[i] * axial)) <= tolerance;
  }).map(row => {
    const { centerMm, axialSpanMm: depth, diameterMm: diameter } = row.parameters;
    const center = station(centerMm);
    return { faces: row.faceIds, span: [center - depth / 2, center + depth / 2], depth, diameter };
  });
  const endPlanes = ctx.faces('plane').filter(face => parallel(face.parameters.normal));
  const allPlanes = new Set(endPlanes.map(face => face.id));
  const profile = ctx.profileSegments().filter(row => row.to_mm !== undefined);
  const ends = [Math.min(...profile.map(row => row.from_mm)), Math.max(...profile.map(row => row.to_mm))];
  const exterior = new Set(endPlanes.filter(face => ends.some(end => Math.abs(station(face.centerMm) - end) <= tolerance))
    .map(face => face.id));
  const inside = new Set([...allPlanes].filter(face => !exterior.has(face)));
  function ring(bore, at, allowed) {
    const supports = new Set();
    const visited = new Set();
    let sweep = 0;
    for (const face of bore.faces) {
      for (const edge of ctx.edges(face)) {
        const arc = edge.coaxialArc;
        if (!arc || Math.abs(arc.stationMm - at) > tolerance || Math.abs(arc.radiusMm - bore.diameter / 2) > tolerance) continue;
        const neighbors = edge.faceIds.filter(id => id !== face && allowed.has(id));
        if (!neighbors.length) continue;
        for (const id of neighbors) supports.add(id);
        if (!visited.has(edge.id)) {
          visited.add(edge.id);
          sweep += arc.sweepRad;
        }
      }
    }
    return Math.abs(sweep - 2 * Math.PI) <= tolerance ? supports : new Set();
  }
  function innerBores(bore, shoulderStation, end, walls) {
    return bores.filter(inner => inner.diameter < bore.diameter - tolerance &&
      Math.abs(inner.span[end] - shoulderStation) <= tolerance && ring(inner, shoulderStation, walls).size);
  }
  const candidates = [];
  for (const bore of bores) {
    const [start, end] = bore.span;
    if (config.variant === 'annularGroove') {
      const left = ring(bore, start, allPlanes);
      const right = ring(bore, end, allPlanes);
      if (!left.size || !right.size) continue;
      const leftBores = innerBores(bore, start, 1, left);
      const rightBores = innerBores(bore, end, 0, right);
      if (leftBores.length !== 1 || rightBores.length !== 1 ||
          Math.abs(leftBores[0].diameter - rightBores[0].diameter) > 2 * tolerance) continue;
      candidates.push({ faceRoles: { bottom: bore.faces, walls: [...new Set([...left, ...right])] },
        parameters: { bottomDiameterMm: bore.diameter, widthMm: end - start,
          depthMm: (bore.diameter - leftBores[0].diameter) / 2, stationMm: (start + end) / 2 } });
    } else if (config.variant === 'counterbore' && bore.depth <= bore.diameter + tolerance) {
      for (const entry of [0, 1]) {
        if (!ring(bore, bore.span[entry], exterior).size) continue;
        const shoulderStationMm = bore.span[1 - entry];
        const contacts = ring(bore, shoulderStationMm, inside);
        if (!contacts.size) continue;
        const inner = innerBores(bore, shoulderStationMm, entry, contacts);
        if (inner.length !== 1 || inner[0].depth <= bore.depth + tolerance) continue;
        candidates.push({ faceRoles: { bore: inner[0].faces, counterbore: bore.faces, shoulder: [...contacts] },
          parameters: { diameterMm: inner[0].diameter, counterboreDiameterMm: bore.diameter,
            counterboreDepthMm: bore.depth, shoulderStationMm } });
      }
    }
  }
  return { candidates };
}
