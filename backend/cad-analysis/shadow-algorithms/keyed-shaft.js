function recognize(ctx) {
  const body = ctx.features('SHAFT_EXTERNAL_CYLINDER');
  const keyways = [...ctx.features('SHAFT_ROUND_KEYWAY'), ...ctx.features('SHAFT_KEYWAY_CANDIDATE')];
  if (!body.length || !keyways.length) return { candidates: [] };
  const children = [...body, ...keyways].map(row => row.id);
  return { candidates: [{
    faceRoles: { body: [...new Set(body.flatMap(row => row.faceRoles.surface))],
      keyways: [...new Set(keyways.flatMap(row => row.faceIds))] },
    subFeatureIds: children,
    parameters: { childFeatureIds: children, count: keyways.length,
      orientations: keyways.map(row => row.parameters.normal ?? row.parameters.direction) },
  }] };
}
