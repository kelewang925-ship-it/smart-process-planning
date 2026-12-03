import { featureSchema, ringCode } from './featureDefinitions.js';

export const isPartFeature = feature => feature?.scope === 'part';
export const isManufacturingFeature = feature => isPartFeature(feature) || Boolean(featureSchema(feature));
export const isUsedGeometry = (faceIds, usedFaces) => faceIds.some(id => usedFaces.has(id));

export function jobFeatureDefinitions(result) {
  const settings = result?.featureDefinitions;
  return settings && ('ringGroove' in settings ? { [ringCode]: settings.ringGroove } : settings);
}

export function recognitionStateOf(result) {
  const settings = jobFeatureDefinitions(result);
  const definitions = Object.values(settings ?? {});
  return !definitions.length ? 'unknown' : definitions.some(Boolean) ? 'enabled' : 'disabled';
}

export function bindFeatureRoles(feature, geometry, binding) {
  const schema = featureSchema(feature);
  if (!schema) return null;
  const kinds = new Map(geometry.map(face => [face.id, face.kind]));
  const ids = new Set();
  const faceRoles = {};
  for (const { key: role, kind, acceptedKinds = [kind], optional } of schema.roles) {
    const faces = binding?.[role];
    if (optional && (faces == null || (Array.isArray(faces) && !faces.length))) continue;
    if (!Array.isArray(faces) || !faces.length) return null;
    for (const id of faces) {
      if (ids.has(id) || !acceptedKinds.includes(kinds.get(id))) return null;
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
