function recognize(ctx, config) {
  const tolerance = 1e-5;
  const near = (a, b) => Math.abs(a - b) <= tolerance;
  const tau = 2 * Math.PI;
  const { direction } = ctx.mainAxis().value;
  const cylinders = ctx.profileSegments().filter(row => row.type === '外圆段');
  const radial = face => face.kind === 'plane' && Math.abs(face.parameters.normal.reduce(
    (dot, value, i) => dot + value * direction[i], 0)) >= 1 - 1e-8;
  const connections = (edge, segmentIds, station, radius, side, rise) => {
    const links = [];
    for (const id of edge.faceIds) {
      if (segmentIds.includes(id)) continue;
      const face = ctx.face(id);
      if (radial(face)) {
        links.push({ wall: id, exit: edge, station, radius });
        continue;
      }
      const torus = face.coaxialTorus;
      if (!torus || !near(torus.stationMm, station) || !near(torus.majorRadiusMm, radius + rise * torus.minorRadiusMm)) continue;
      for (const exit of ctx.edges(id)) {
        const arc = exit.coaxialArc;
        if (!arc || !near(arc.stationMm, station + side * torus.minorRadiusMm)
            || !near(arc.radiusMm, torus.majorRadiusMm)) continue;
        for (const wall of exit.faceIds) {
          if (wall !== id && radial(ctx.face(wall))) {
            links.push({ wall, transition: id, exit, station: arc.stationMm, radius: arc.radiusMm });
          }
        }
      }
    }
    return links;
  };
  const complete = edges => near([...edges.values()].reduce((angle, edge) => angle + edge.coaxialArc.sweepRad, 0), tau);
  const rim = (segment, station, side, rise) => {
    const walls = new Set();
    const transitions = new Set();
    const entry = new Map();
    const exit = new Map();
    let ring;
    for (const id of segment.faceIds) {
      for (const edge of ctx.edges(id)) {
        const arc = edge.coaxialArc;
        if (!arc || !near(arc.stationMm, station) || !near(arc.radiusMm, segment.radius_mm)) continue;
        for (const link of connections(edge, segment.faceIds, station, segment.radius_mm, side, rise)) {
          if (ring && (!near(ring.station, link.station) || !near(ring.radius, link.radius))) return null;
          ring = link;
          walls.add(link.wall);
          if (link.transition) transitions.add(link.transition);
          entry.set(edge.id, edge);
          exit.set(link.exit.id, link.exit);
        }
      }
    }
    return ring && complete(entry) && complete(exit)
      ? { station: ring.station, radius: ring.radius, walls, transitions } : null;
  };
  const shoulders = cylinders.map(segment => ({
    segment, left: rim(segment, segment.from_mm, -1, -1), right: rim(segment, segment.to_mm, 1, -1),
  }));
  const sameWall = (inner, outer) => outer && near(inner.station, outer.station)
    && inner.radius + tolerance < outer.radius && inner.walls.size === outer.walls.size
    && [...inner.walls].every(id => outer.walls.has(id));
  const candidates = [];
  for (const bottom of cylinders) {
    const bottomLengthMm = bottom.to_mm - bottom.from_mm;
    const expectedArea = tau * bottom.radius_mm * bottomLengthMm;
    const area = bottom.faceIds.reduce((sum, id) => sum + ctx.face(id).areaMm2, 0);
    if (Math.abs(area - expectedArea) > Math.max(tolerance, Math.max(area, expectedArea) * tolerance)) continue;
    const left = rim(bottom, bottom.from_mm, -1, 1);
    const right = rim(bottom, bottom.to_mm, 1, 1);
    if (!left || !right || [...left.walls].some(face => right.walls.has(face))) continue;
    const higher = shoulders.filter(row => row.segment.radius_mm > bottom.radius_mm + tolerance);
    const before = higher.filter(row => sameWall(left, row.right));
    const after = higher.filter(row => sameWall(right, row.left));
    if (before.length !== 1 || after.length !== 1) continue;
    const widthMm = right.station - left.station;
    const leftDepthMm = before[0].segment.radius_mm - bottom.radius_mm;
    const rightDepthMm = after[0].segment.radius_mm - bottom.radius_mm;
    if (widthMm + tolerance < config.minimumWidthMm
        || Math.min(leftDepthMm, rightDepthMm) + tolerance < config.minimumDepthMm
        || (config.maximumBottomLengthMm != null && bottomLengthMm > config.maximumBottomLengthMm + tolerance)) continue;
    const transition = [...new Set([...left.transitions, ...right.transitions,
      ...before[0].right.transitions, ...after[0].left.transitions])];
    candidates.push({ faceRoles: { bottom: bottom.faceIds, leftWall: [...left.walls], rightWall: [...right.walls],
      transition }, parameters: { widthMm, bottomLengthMm, bottomDiameterMm: 2 * bottom.radius_mm,
      startMm: left.station, endMm: right.station, leftDepthMm, rightDepthMm } });
  }
  return { candidates };
}
