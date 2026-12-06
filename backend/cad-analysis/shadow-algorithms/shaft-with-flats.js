function recognize(ctx) {
  const journals = ctx.features('SHAFT_EXTERNAL_CYLINDER');
  const paired = ctx.features('PISTON_ROD_OPPOSED_WRENCH_FLATS');
  const pairedIds = new Set(paired.map(row => row.id));
  const bindings = [];
  const pairedFaces = new Set();
  for (const flat of [...paired, ...ctx.features('SHAFT_FLAT')]) {
    const surfaces = flat.faceRoles.flats ?? flat.faceRoles.flat ?? [];
    if (!surfaces.length || surfaces.some(face => pairedFaces.has(face))) continue;
    const adjacent = surfaces.map(face => new Set(ctx.edges(face).filter(edge => edge.kind === 'shared' && edge.curve === 'line')
      .flatMap(edge => edge.faceIds.filter(neighbor => neighbor !== face))));
    const candidates = journals.filter(row => adjacent.every(neighbors =>
      row.faceRoles.surface.some(face => neighbors.has(face))));
    if (candidates.length !== 1) continue;
    bindings.push({ flat, journal: candidates[0], surfaces });
    if (pairedIds.has(flat.id)) for (const face of surfaces) pairedFaces.add(face);
  }
  if (!bindings.length) return { candidates: [] };
  const body = [...new Set(bindings.flatMap(({ journal }) => journal.faceRoles.surface))];
  const flats = [...new Set(bindings.flatMap(({ surfaces }) => surfaces))];
  const children = [...new Set(bindings.flatMap(({ flat, journal }) => [flat.id, journal.id]))].sort();
  const acrossFlats = bindings.length === 1 && pairedIds.has(bindings[0].flat.id);
  return { candidates: [{
    faceScope: 'REFERENCED_ROLES',
    faceRoles: { body, flats },
    subFeatureIds: children,
    parameters: { childFeatureIds: children, flatCount: flats.length,
      ...(acrossFlats && { acrossFlatsMm: bindings[0].flat.parameters.acrossFlatsMm }) },
  }] };
}
