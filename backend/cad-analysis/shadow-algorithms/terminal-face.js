function recognize(ctx, config) {
  const near = (a, b) => Math.abs(a - b) <= 1e-5;
  const { direction, origin } = ctx.mainAxis().value;
  const runs = ctx.profileSegments().filter(row => ['外圆段', '锥面'].includes(row.type));
  if (!runs.length) return { candidates: [] };
  const first = Math.min(...runs.map(row => row.from_mm));
  const last = Math.max(...runs.map(row => row.to_mm));
  const grooveWalls = new Set(ctx.features('SHAFT_RING_GROOVE').flatMap(row =>
    [...row.faceRoles.leftWall, ...row.faceRoles.rightWall]));
  const candidates = [];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const stationOf = face => dot(face.centerMm.map((value, i) => value - origin[i]), direction);
  const inDiameterRange = diameter =>
    (config.minimumDiameterMm == null || diameter >= config.minimumDiameterMm - 1e-5)
    && (config.maximumDiameterMm == null || diameter <= config.maximumDiameterMm + 1e-5);
  for (const plane of ctx.profileSegments()) {
    const stationMm = plane.from_mm;
    if (plane.type !== '端面' || (!near(stationMm, first) && !near(stationMm, last))
        || plane.faceIds.some(id => grooveWalls.has(id))) continue;
    const normal = near(stationMm, first) ? direction.map(value => -value) : direction;
    if (plane.faceIds.some(id => ctx.face(id).parameters.normal.reduce(
      (dot, value, i) => dot + value * normal[i], 0) < 1 - 1e-8)) continue;
    const adjacent = runs.filter(run => {
      if (!near(run.from_mm, stationMm) && !near(run.to_mm, stationMm)) return false;
      const seen = new Map();
      for (const a of plane.faceIds) {
        for (const b of run.faceIds) {
          for (const edge of ctx.sharedEdges(a, b)) if (edge.curve === 'circle' && edge.coaxialArc) seen.set(edge.id, edge);
        }
      }
      return [...seen.values()].reduce((sum, edge) => sum + edge.coaxialArc.sweepRad, 0) >= Math.PI * 1.6 - 1e-5;
    });
    if (adjacent.length !== 1) continue;
    const run = adjacent[0];
    const radius = run.radius_mm ?? (near(run.from_mm, stationMm) ? run.start_radius_mm : run.end_radius_mm);
    const diameterMm = 2 * radius;
    if (!inDiameterRange(diameterMm)) continue;
    const areaMm2 = plane.faceIds.reduce((sum, id) => sum + ctx.face(id).areaMm2, 0);
    candidates.push({ faceRoles: { surface: plane.faceIds }, parameters: { stationMm, diameterMm, normal, areaMm2 } });
  }
  const transitions = [];
  for (const face of ctx.faces()) {
    if (!face.coaxialSignature) continue;
    let group = transitions.find(item => item.kind === face.kind
      && item.signature.every((value, index) => near(value, face.coaxialSignature[index])));
    if (!group) {
      group = { kind: face.kind, signature: face.coaxialSignature, faceIds: [] };
      transitions.push(group);
    }
    group.faceIds.push(face.id);
  }
  const cylinderRuns = runs.filter(row => row.type === '外圆段');
  const groups = [...transitions, ...cylinderRuns];
  const byFace = new Map(groups.flatMap(item => item.faceIds.map(id => [id, item])));
  const connected = (ids, station, inward, excluded) => {
    const contacts = new Map();
    for (const id of ids) {
      for (const edge of ctx.edges(id)) {
        const arc = edge.coaxialArc;
        if (!arc || (arc.stationMm - station) * inward < -1e-5) continue;
        for (const other of edge.faceIds) {
          const group = byFace.get(other);
          if (!group || ids.includes(other) || excluded.has(group)) continue;
          if (!contacts.has(group)) contacts.set(group, new Map());
          contacts.get(group).set(edge.id, arc);
        }
      }
    }
    return [...contacts].flatMap(([group, arcs]) => {
      const values = [...arcs.values()];
      const boundary = values[0];
      return values.every(arc => near(arc.stationMm, boundary.stationMm) && near(arc.radiusMm, boundary.radiusMm))
        && values.reduce((sum, arc) => sum + arc.sweepRad, 0) >= Math.PI * 1.6 - 1e-5
        ? [{ group, ...boundary }] : [];
    });
  };
  const used = new Set(candidates.flatMap(row => row.faceRoles.surface));
  for (const face of ctx.faces('plane')) {
    if (used.has(face.id) || grooveWalls.has(face.id)) continue;
    const stationMm = stationOf(face);
    const inward = stationMm < first - 1e-5 ? 1 : stationMm > last + 1e-5 ? -1 : 0;
    const normal = face.parameters.normal;
    if (!inward || dot(normal, direction) * inward > -1 + 1e-8) continue;
    const path = new Set();
    let links = connected([face.id], stationMm, inward, path);
    if (links.length !== 1 || !links[0].group.kind) continue;
    const diameterMm = 2 * links[0].radiusMm;
    if (!inDiameterRange(diameterMm)) continue;
    while (links.length === 1 && links[0].group.kind) {
      const { group, stationMm: bound } = links[0];
      path.add(group);
      links = connected(group.faceIds, bound, inward, path);
    }
    if (links.length !== 1 || links[0].group.kind) continue;
    const support = links[0].group;
    if (!near(inward > 0 ? support.from_mm : support.to_mm, inward > 0 ? first : last)) continue;
    const rounds = [...path].filter(group => group.kind === 'torus').flatMap(group => group.faceIds);
    const cones = [...path].filter(group => group.kind === 'cone').flatMap(group => group.faceIds);
    candidates.push({ faceRoles: { surface: [face.id], rounds, cones },
      parameters: { stationMm, diameterMm, normal, areaMm2: face.areaMm2 } });
    used.add(face.id);
  }

  const extent = ctx.faces().flatMap(face => face.axialVertexRangeMm ?? []);
  for (const [stationMm, outward] of [[Math.min(...extent), -1], [Math.max(...extent), 1]]) {
    for (const face of ctx.faces('plane')) {
      if (used.has(face.id) || grooveWalls.has(face.id) || !face.singleClosedWire
          || !near(stationOf(face), stationMm) || dot(face.parameters.normal, direction) * outward < 1 - 1e-8) continue;
      const contacts = ctx.edges(face.id).filter(edge => !['seam', 'degenerate'].includes(edge.kind))
        .map(edge => ({ edge, ids: edge.faceIds.filter(id => id !== face.id) }));
      if (!contacts.length || contacts.some(({ edge, ids }) => edge.kind !== 'shared' || ids.length !== 1)) continue;
      const cylinders = new Map();
      const walls = new Set();
      let valid = true;
      for (const { edge, ids: [id] } of contacts) {
        const neighbor = ctx.face(id);
        if (edge.curve === 'line' && neighbor.kind === 'plane'
            && Math.abs(dot(neighbor.parameters.normal, direction)) <= 1e-5) walls.add(id);
        else if (edge.coaxialArc && neighbor.kind === 'cylinder'
            && cylinderRuns.some(run => run.faceIds.includes(id))) cylinders.set(id, edge.coaxialArc.radiusMm);
        else valid = false;
      }
      const radius = Math.max(...cylinders.values());
      const floors = [...cylinders].filter(([, r]) => r + 1e-5 < radius);
      if (!valid || !floors.length || walls.size < 2 || !inDiameterRange(2 * radius)) continue;
      const matched = new Set();
      for (const [floor] of floors) {
        const adjacentWalls = ctx.adjacentFaces(floor).filter(id => walls.has(id));
        if (adjacentWalls.length !== 2) {
          valid = false;
          break;
        }
        adjacentWalls.forEach(id => matched.add(id));
      }
      if (!valid || matched.size !== walls.size) continue;
      candidates.push({ faceRoles: { surface: [face.id] },
        parameters: { stationMm, diameterMm: 2 * radius, outline: '非圆闭合轮廓', areaMm2: face.areaMm2,
          normal: direction.map(value => value * outward) } });
      used.add(face.id);
    }
    const fragments = [];
    for (const face of ctx.faces('plane')) {
      if (used.has(face.id) || grooveWalls.has(face.id) || !near(stationOf(face), stationMm)
          || dot(face.parameters.normal, direction) * outward < 1 - 1e-8) continue;
      const edges = ctx.edges(face.id);
      const rings = [];
      for (const { coaxialArc: arc } of edges) {
        if (!arc) continue;
        const ring = rings.find(item => near(item.radius, arc.radiusMm));
        if (ring) ring.sweep += arc.sweepRad;
        else rings.push({ radius: arc.radiusMm, sweep: arc.sweepRad });
      }
      if (rings.length !== 2) continue;
      const [inner, outer] = rings.sort((a, b) => a.radius - b.radius);
      const lips = new Set();
      for (const edge of edges) {
        const radii = edge.vertexRadiiMm;
        if (!radii || radii.length !== 2 || !near(radii[0], inner.radius) || radii[1] <= inner.radius + 1e-5) continue;
        for (const id of edge.faceIds.filter(id => id !== face.id)) {
          const neighbor = ctx.face(id);
          const adjacent = neighbor.kind === 'plane' ? [id] : neighbor.kind === 'cylinder'
            ? ctx.edges(id).filter(edge => edge.kind === 'shared' && edge.curve === 'line')
              .flatMap(edge => edge.faceIds.filter(faceId => faceId !== id)) : [];
          const walls = [...new Set(adjacent)].filter(other => ctx.face(other).kind === 'plane'
            && Math.abs(dot(ctx.face(other).parameters.normal, direction)) <= 1e-5);
          if (walls.length === 1) lips.add(walls[0]);
        }
      }
      let group = fragments.find(item => near(item.inner, inner.radius) && near(item.outer, outer.radius));
      if (!group) {
        group = { inner: inner.radius, outer: outer.radius, members: [] };
        fragments.push(group);
      }
      group.members.push({ face, sweep: outer.sweep, lips: lips.size });
    }
    for (const group of fragments) {
      if (group.members.some(item => item.lips !== 2)
          || group.members.reduce((sum, item) => sum + item.sweep, 0) >= 2 * Math.PI - 1e-5
          || !inDiameterRange(2 * group.outer)) continue;
      candidates.push({ faceRoles: { surface: group.members.map(item => item.face.id) },
        parameters: { stationMm, diameterMm: 2 * group.outer, normal: direction.map(value => value * outward),
          areaMm2: group.members.reduce((sum, item) => sum + item.face.areaMm2, 0) } });
    }
  }
  return { candidates };
}
