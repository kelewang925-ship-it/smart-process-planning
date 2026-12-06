async function recognize(ctx) {
  const parents = [
    ['SHAFT_AXIAL_BLIND_HOLE', 'floor', 'flatFloor', 'plane', 'floorStationMm'],
    ['SHAFT_AXIAL_CONICAL_BLIND_HOLE', 'tip', 'conicalFloor', 'cone', 'tipStationMm'],
    ['SHAFT_COUNTERBORED_HOLE', 'shoulder', 'shoulder', 'annular_shoulder', 'shoulderStationMm'],
  ];
  const candidates = [];
  for (const [code, sourceRole, targetRole, floorType, station] of parents) {
    for (const row of ctx.features(code)) {
      const faces = row.faceRoles[sourceRole];
      const requests = [];
      for (let index = 0; index < faces.length; index += 32) {
        requests.push(ctx.compute('faceAreaMm2', faces.slice(index, index + 32)));
      }
      const areas = await Promise.all(requests);
      if (!areas.length || areas.some(area => area.status !== 'KNOWN')) {
        throw new Error('FLOOR_AREA_UNAVAILABLE');
      }
      candidates.push({
        faceScope: 'REFERENCED_ROLES',
        faceRoles: { bore: row.faceRoles.bore, [targetRole]: faces },
        subFeatureIds: [row.id],
        parameters: {
          parentFeatureId: row.id, floorType, stationMm: row.parameters[station],
          areaMm2: areas.reduce((sum, area) => sum + area.value, 0),
          ...(floorType === 'cone' && { angleDeg: row.parameters.tipAngleDeg }),
        },
      });
    }
  }
  return { candidates };
}
