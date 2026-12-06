function recognize(ctx) {
  const intersections = new Set(ctx.cavityConnectivity().connections
    .filter(row => row.kind === 'intersection' && row.nodeIds.length === 2)
    .map(row => JSON.stringify(row.nodeIds)));
  return { candidates: ctx.features('SHAFT_INTERSECTING_OIL_HOLES').map(parent => ({
    faceScope: 'REFERENCED_ROLES',
    faceRoles: { axialBore: parent.faceRoles.deepBore, crossBores: parent.faceRoles.oilPort },
    subFeatureIds: [parent.id],
    parameters: { childFeatureIds: [parent.id], connectivity: intersections.size, functionEvidence: 'unverified' },
  })) };
}
