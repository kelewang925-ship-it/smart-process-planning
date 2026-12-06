function recognize(ctx, config) {
  return { candidates: ctx.features('SHAFT_AXIAL_CONICAL_BLIND_HOLE').filter(row =>
    row.faceRoles.entry?.length && Math.abs(row.parameters.entryAngleDeg - config.seatAngleDeg) <= config.seatToleranceDeg
  ).map(row => ({
    faceScope: 'REFERENCED_ROLES',
    faceRoles: { bore: row.faceRoles.bore, seat: row.faceRoles.entry },
    subFeatureIds: [row.id],
    parameters: {
      parentFeatureId: row.id, candidateType: 'unverified', angleDeg: row.parameters.entryAngleDeg,
      diametersMm: [row.parameters.entryDiameterMm, row.parameters.diameterMm], depthMm: row.parameters.depthMm,
    },
  })) };
}
