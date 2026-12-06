function recognize(ctx, config) {
  const holes = [
    'SHAFT_AXIAL_THROUGH_HOLE', 'SHAFT_OFFSET_TRANSVERSE_HOLE', 'SHAFT_INCLINED_HOLE',
    'SHAFT_RADIAL_HOLE', 'SHAFT_RADIAL_BLIND_HOLE', 'SHAFT_AXIAL_BLIND_HOLE',
  ].flatMap(code => ctx.features(code));

  function rounded(value, digits) {
    const magnitude = Math.abs(value);
    const dyadic = magnitude * 2 ** (digits + 1);
    if (Number.isSafeInteger(dyadic) && dyadic % 2 === 1) {
      // An exact binary midpoint rounds to the even unit, as in the legacy grouping.
      const scaled = magnitude * 10 ** digits;
      const lower = Math.floor(scaled);
      return Math.sign(value) * (lower + lower % 2) / 10 ** digits;
    }
    return Number(value.toFixed(digits));
  }

  const groups = new Map();
  for (const hole of holes) {
    const { stationMm, diameterMm, axis = [] } = hole.parameters;
    if (!Number.isFinite(stationMm) || !Number.isFinite(diameterMm)) continue;
    const key = JSON.stringify([rounded(diameterMm, 4), axis.map(value => rounded(value, 6))]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(hole);
  }
  const candidates = [];
  for (const rows of groups.values()) {
    if (rows.length < 3) continue;
    rows.sort((a, b) => a.parameters.stationMm - b.parameters.stationMm);
    const gaps = rows.slice(1).map((row, i) => row.parameters.stationMm - rows[i].parameters.stationMm);
    if (Math.min(...gaps) <= config.stationToleranceMm || Math.max(...gaps) - Math.min(...gaps) > config.stationToleranceMm) continue;
    const children = rows.map(row => row.id);
    candidates.push({
      faceRoles: { holes: [...new Set(rows.flatMap(row => row.faceIds))] },
      subFeatureIds: children,
      parameters: { childFeatureIds: children, count: rows.length, spacingMm: gaps[0], datum: '轴向等距' },
    });
  }
  return { candidates };
}
