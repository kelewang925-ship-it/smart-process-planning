import { featureDefinitions, featureSchema, ringCode } from './featureDefinitions.js';

export const isPartFeature = feature => feature?.scope === 'part';
export const isManufacturingFeature = feature => isPartFeature(feature) || Boolean(featureSchema(feature));
export const isUsedGeometry = (faceIds, usedFaces) => faceIds.some(id => usedFaces.has(id));

export function manufacturingTreeGroups(features) {
  const registered = featureDefinitions.map(schema => [schema.type, schema.name, []]);
  const byType = new Map(registered.map(group => [group[0], group]));
  const dynamic = new Map();
  const part = ['part', '当前零件', []];
  for (const row of features) {
    if (isPartFeature(row)) {
      part[2].push(row);
    } else if (row.featureKind === 'MANUFACTURING') {
      const schema = featureSchema(row);
      if (!schema) continue;
      if (!dynamic.has(schema.code)) dynamic.set(schema.code, [schema.code, schema.name, []]);
      dynamic.get(schema.code)[2].push(row);
    } else {
      const group = byType.get(row.type);
      if (!group) continue;
      if (!group[2].length && row.definition?.name) group[1] = row.definition.name;
      group[2].push(row);
    }
  }
  return [part, ...registered, ...dynamic.values()];
}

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
  const supportIds = new Set();
  const faceRoles = {};
  for (const { key: role, kind, acceptedKinds = [kind], optional, minCount = 1, maxCount = Infinity,
    ownership = 'PRIMARY' } of schema.roles) {
    const faces = binding?.[role];
    if (ownership === 'CHILD_REFERENCE') return null;
    if (optional && (faces == null || (Array.isArray(faces) && !faces.length))) continue;
    if (!Array.isArray(faces) || faces.length < minCount || faces.length > maxCount) return null;
    for (const id of faces) {
      if (ids.has(id) || supportIds.has(id) || !acceptedKinds.includes(kinds.get(id))) return null;
      (ownership === 'SUPPORT' ? supportIds : ids).add(id);
    }
    faceRoles[role] = [...faces].sort();
  }
  if (feature.featureKind === 'MANUFACTURING' && !ids.size) return null;
  return { faceRoles, faceIds: [...ids].sort(),
    ...(schema.roles.some(role => role.ownership === 'SUPPORT') && { supportFaceIds: [...supportIds].sort() }) };
}

export function activeCadFeatures(result, review) {
  const rows = review?.features ?? result?.features ?? [];
  if (!Array.isArray(review?.manufacturingIds)) return rows;
  const selected = new Set(review.manufacturingIds);
  const automatic = new Set((result?.features ?? []).filter(isManufacturingFeature).map(candidate => candidate.id));
  return rows.filter(row => !isManufacturingFeature(row) || !automatic.has(row.id)
    || selected.has(row.id));
}
