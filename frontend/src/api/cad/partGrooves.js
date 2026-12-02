import { randomUUID } from 'node:crypto';
import { isManufacturingFeature } from './manufacturingFeatures.js';
import { ringGrooveCoreFaces, verifiedRingGrooves } from './similarGrooves.js';

const grooveTypes = new Set(['groove', 'ring_groove', 'internal_annular_groove', 'round_bottom_annular_groove']);
const faceKey = ids => [...ids].sort().join(':');

export const invalidPartGroove = '无法将这些面保存为凹槽。请选择 OCCT 已验证的同一外圆凹槽的完整槽底和两侧槽壁。';

export function partGrooveGroups(groups, result) {
  if (!Array.isArray(groups) || !groups.length || groups.length > 30) return null;
  const candidates = verifiedRingGrooves(result);
  const unique = new Map();
  for (const ids of groups) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length) return null;
    const matches = candidates.filter(row => ringGrooveCoreFaces(row).every(id => ids.includes(id))
      && ids.every(id => row.faceIds.includes(id)));
    if (matches.length !== 1) return null;
    const [match] = matches;
    unique.set(faceKey(match.faceIds), [...match.faceIds].sort());
  }
  return [...unique.values()];
}

export function addPartGrooves(review, groups, result) {
  const byFaces = new Map(review.features.filter(row => grooveTypes.has(row.type) && isManufacturingFeature(row))
    .map(row => [faceKey(row.faceIds), row]));
  const automatic = new Set(result.features.filter(isManufacturingFeature).map(row => row.id));
  const generated = [];
  const instanceIds = [];
  const included = Array.isArray(review.manufacturingIds) ? new Set(review.manufacturingIds) : null;
  for (const faceIds of groups) {
    const existing = byFaces.get(faceKey(faceIds));
    if (existing) {
      instanceIds.push(existing.id);
      if (automatic.has(existing.id)) included?.add(existing.id);
      continue;
    }
    const id = `M-${randomUUID().slice(0, 8)}`;
    instanceIds.push(id);
    generated.push({ id, type: 'groove', faceIds, scope: 'part', source: 'assistant', status: 'pending',
      parameters: {}, requirements: { tolerance: null, roughness: null } });
  }
  const changed = generated.length > 0 || Boolean(included && included.size !== review.manufacturingIds.length);
  return { changed, createdCount: generated.length, instanceIds,
    review: changed ? { ...review, revision: review.revision + 1, snapshot: null, features: [...review.features, ...generated],
      ...(included && { manufacturingIds: [...included] }) } : review };
}

export function partFaceEvidence(features, geometry) {
  const used = new Set(features.flatMap(row => row.faceIds));
  return Object.fromEntries(geometry.filter(face => used.has(face.id)).map(face => [face.id, [face.kind, face.areaMm2, face.pairedFaceId ?? null]]));
}

export function reattachPartFeatures(carry, result) {
  const evidence = partFaceEvidence(carry.features, result.geometry);
  return carry.features.filter(row => row.faceIds.every(id => evidence[id] && JSON.stringify(carry.evidence[id]) === JSON.stringify(evidence[id])));
}
