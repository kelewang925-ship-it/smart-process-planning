export const isManufacturingFeature = feature => feature.type === 'ring_groove';
export const ringRoleKinds = { bottom: 'cylinder', leftWall: 'plane', rightWall: 'plane' };

export function ringRecognitionState(result) {
  const definition = result?.featureDefinitions?.ringGroove;
  return definition === null ? 'disabled' : definition ? 'enabled' : 'unknown';
}

export function bindRingRoles(geometry, binding) {
  const kinds = new Map(geometry.map(face => [face.id, face.kind]));
  const ids = new Set();
  const faceRoles = {};
  for (const [role, kind] of Object.entries(ringRoleKinds)) {
    const faces = binding?.[role];
    if (!Array.isArray(faces) || !faces.length) return null;
    for (const id of faces) {
      if (ids.has(id) || kinds.get(id) !== kind) return null;
      ids.add(id);
    }
    faceRoles[role] = [...faces].sort();
  }
  return { faceRoles, faceIds: [...ids].sort() };
}

export function activeCadFeatures(result, review) {
  const rows = review?.features ?? result?.features ?? [];
  if (!Array.isArray(review?.manufacturingIds)) return rows;
  const selected = new Set(review.manufacturingIds);
  const automatic = new Set((result?.features ?? []).filter(isManufacturingFeature).map(candidate => candidate.id));
  return rows.filter(row => !isManufacturingFeature(row) || !automatic.has(row.id)
    || selected.has(row.id));
}
