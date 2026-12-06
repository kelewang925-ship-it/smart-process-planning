function recognize(ctx, config) {
  const groups = Object.entries(config.categories).map(([name, codes]) => ({
    name,
    features: codes.flatMap(code => ctx.features(code)).sort((left, right) =>
      Number(left.id.slice(1)) - Number(right.id.slice(1))),
  })).filter(group => group.features.length);
  if (groups.length < config.minimumCategories) return { candidates: [] };
  const parts = groups.flatMap(group => group.features);
  const body = ctx.features('SHAFT_EXTERNAL_CYLINDER');
  return { candidates: [{
    faceScope: 'REFERENCED_ROLES',
    faceRoles: {
      body: [...new Set(body.flatMap(row => row.faceRoles.surface))],
      features: [...new Set(parts.flatMap(row => row.faceIds))],
    },
    subFeatureIds: [...new Set([...body, ...parts].map(row => row.id))],
    parameters: {
      childFeatureIds: parts.map(row => row.id),
      categories: groups.map(group => group.name).sort(),
      relationships: parts.length,
    },
  }] };
}
