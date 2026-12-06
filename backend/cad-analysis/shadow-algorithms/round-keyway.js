function recognize(ctx) {
  const tolerance = 1e-5;
  const { direction: axis, origin } = ctx.mainAxis().value;
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const delta = (a, b) => a.map((v, i) => v - b[i]);
  const parallel = (a, b) => Math.abs(dot(a, b)) >= 1 - 1e-8;
  const neighbors = (ids, curve) => new Set(ids.flatMap(id => ctx.edges(id)
    .filter(edge => edge.kind === 'shared' && (!curve || edge.curve === curve))
    .flatMap(edge => edge.faceIds.filter(face => !ids.includes(face)))));
  const cylinders = ctx.profileSegments().filter(row => row.type === '外圆段');
  const cavities = ctx.primitives().filter(row => ['blind_hole', 'hole_candidate'].includes(row.kind)
    && row.parameters.axis && row.parameters.centerMm);
  const candidates = [];
  for (const floor of ctx.faces('plane')) {
    const normal = floor.parameters.normal;
    if (Math.abs(dot(normal, axis)) > tolerance) continue;
    const adjacent = neighbors([floor.id]);
    const floorLines = neighbors([floor.id], 'line');
    const ends = cavities.filter(row => row.faceIds.some(id => adjacent.has(id)) && parallel(row.parameters.axis, normal));
    for (let i = 0; i < ends.length; i++) {
      for (const right of ends.slice(i + 1)) {
        const left = ends[i];
        const a = left.parameters;
        const b = right.parameters;
        if (!parallel(a.axis, b.axis) || Math.abs(a.diameterMm - b.diameterMm) > tolerance) continue;
        const span = delta(a.centerMm, b.centerMm);
        const length = Math.hypot(...span);
        if (length <= tolerance || !parallel(span.map(value => value / length), axis)) continue;
        const rightLines = neighbors(right.faceIds, 'line');
        const walls = [...neighbors(left.faceIds, 'line')].filter(id =>
          rightLines.has(id) && floorLines.has(id) && ctx.face(id).kind === 'plane').map(id => ctx.face(id));
        if (walls.length !== 2) continue;
        const [wallA, wallB] = walls;
        if (dot(wallA.parameters.normal, wallB.parameters.normal) > -1 + 1e-8) continue;
        if (walls.some(wall => Math.abs(dot(wall.parameters.normal, axis)) > tolerance
            || Math.abs(dot(wall.parameters.normal, normal)) > tolerance)) continue;
        const widthMm = Math.abs(dot(delta(wallA.centerMm, wallB.centerMm), wallA.parameters.normal));
        if (Math.abs(widthMm - a.diameterMm) > tolerance) continue;
        const leftAdjacent = neighbors(left.faceIds);
        const rightAdjacent = neighbors(right.faceIds);
        const supports = cylinders.filter(row => row.faceIds.some(id => leftAdjacent.has(id) && rightAdjacent.has(id)));
        if (supports.length !== 1) continue;
        const depthMm = supports[0].radius_mm - Math.abs(dot(delta(floor.centerMm, origin), normal));
        if (depthMm <= tolerance) continue;
        const stations = [dot(delta(a.centerMm, origin), axis), dot(delta(b.centerMm, origin), axis)];
        const radiusMm = widthMm / 2;
        candidates.push({ faceRoles: { floor: [floor.id], walls: walls.map(wall => wall.id),
          roundEnds: [...left.faceIds, ...right.faceIds] },
        parameters: { widthMm, depthMm, lengthMm: length + widthMm, radiusMm, normal,
          startMm: Math.min(...stations) - radiusMm, endMm: Math.max(...stations) + radiusMm } });
      }
    }
  }
  return { candidates };
}
