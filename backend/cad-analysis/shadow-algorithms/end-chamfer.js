function recognize(ctx, config) {
  const segments = ctx.profileSegments().filter(row => row.to_mm !== undefined);
  const axis = ctx.mainAxis();
  if (!segments.length || axis.status !== 'KNOWN') return { candidates: [] };
  const first = Math.min(...segments.map(row => row.from_mm));
  const last = Math.max(...segments.map(row => row.to_mm));
  const candidates = [];
  for (const cone of ctx.primitives('chamfer')) {
    const segment = segments.find(row => row.type === '锥面' && row.faceIds.length === cone.faceIds.length &&
      row.faceIds.every(face => cone.faceIds.includes(face)));
    if (!segment) continue;
    const { from_mm: startMm, to_mm: endMm } = segment;
    const gap = Math.min(Math.abs(startMm - first), Math.abs(endMm - first),
      Math.abs(startMm - last), Math.abs(endMm - last));
    if (gap > config.stationToleranceMm) continue;
    candidates.push({
      faceRoles: { transition: cone.faceIds },
      parameters: { ...cone.parameters, startMm, endMm, axis: axis.value.direction },
    });
  }
  return { candidates };
}
