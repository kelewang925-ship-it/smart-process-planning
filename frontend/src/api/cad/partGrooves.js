import { randomUUID } from 'node:crypto';
import { activeCadFeatures, isManufacturingFeature, isPartFeature } from './manufacturingFeatures.js';
import { featureSchema } from './featureDefinitions.js';
import { ringGrooveCoreFaces, verifiedRingGrooves } from './similarGrooves.js';

const grooveTypes = new Set(['groove', 'ring_groove', 'internal_annular_groove', 'round_bottom_annular_groove']);
const faceKey = ids => [...ids].sort().join(':');

export const invalidPartGroove = '无法将这些面保存为凹槽。请选择 OCCT 已验证的同一外圆凹槽的完整槽底和两侧槽壁。';
export const invalidCustomFeature = '自定义加工特征需要明确名称，并至少选择两个当前模型中可定位的几何面。';

export function customFeatureInput(name, ids, result) {
  const label = typeof name === 'string' ? name.trim() : '';
  if (!label || label.length > 36 || /[\r\n]/.test(label) || !Array.isArray(ids) || ids.length < 2 || ids.length > 100) return null;
  const known = new Set(result.geometry.filter(face => face.meshKey && face.triangleCount > 0).map(face => face.id));
  if (new Set(ids).size !== ids.length || !ids.every(id => known.has(id))) return null;
  return { name: label, faceIds: [...ids].sort() };
}

export function recognizedPartFeature(job, label, ids) {
  if (!label || !Array.isArray(ids) || ids.length < 2) return null;
  const activeIds = new Set(activeCadFeatures(job.result, job.review).filter(isManufacturingFeature).map(row => row.id));
  const matches = job.result.features.filter(row => {
    if (!isManufacturingFeature(row) || isPartFeature(row) || !ids.every(id => row.faceIds.includes(id))) return false;
    const name = row.definition?.name ?? featureSchema(row)?.name;
    return name === label || (label === '凹槽' && (grooveTypes.has(row.type) || /槽$/.test(name ?? '')));
  });
  if (matches.length !== 1) return null;
  const [feature] = matches;
  return { feature, active: activeIds.has(feature.id) };
}

export function addCustomPartFeature(review, input) {
  const existing = review.features.find(row => row.customDefinition && row.name === input.name && faceKey(row.faceIds) === faceKey(input.faceIds));
  if (existing) return { review, createdCount: 0, instanceIds: [existing.id] };
  const feature = { id: `M-${randomUUID().slice(0, 8)}`, type: 'other', ...input, scope: 'part', source: 'assistant',
    customDefinition: true, status: 'pending', parameters: {}, requirements: { tolerance: null, roughness: null } };
  return { review: { ...review, revision: review.revision + 1, snapshot: null, features: [...review.features, feature] },
    createdCount: 1, instanceIds: [feature.id] };
}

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
  if (!carry.stepSha256 || carry.stepSha256 !== result.pmi?.stepSha256) return [];
  const evidence = partFaceEvidence(carry.features, result.geometry);
  const matches = carry.features.filter(row =>
    row.faceIds.every(id => evidence[id] && JSON.stringify(carry.evidence[id]) === JSON.stringify(evidence[id])));
  return matches.map(row => ({
    id: `M-${randomUUID().slice(0, 8)}`, type: row.type, name: row.name, faceIds: [...row.faceIds],
    scope: 'part', source: row.source, ...(row.customDefinition && { customDefinition: true }),
    status: 'pending', parameters: {}, requirements: { tolerance: null, roughness: null },
    reparseCandidate: { sourceJobId: carry.sourceJobId, featureId: row.id },
  }));
}
