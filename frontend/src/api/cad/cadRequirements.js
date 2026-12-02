import { activeCadFeatures, isManufacturingFeature } from './manufacturingFeatures.js';
import { exactStepPmiFaceIds, stepPmiKind } from '../../features/cad-analysis/stepPmiSummary.js';

export const requirementLabels = { tolerance: '公差', roughness: '粗糙度', dimension: '尺寸', datum: '基准', other: '其他制造要求' };
export const manualKinds = ['tolerance', 'roughness'];

export function manufacturingRequirements(result, review, folder) {
  const features = activeCadFeatures(result, review).filter(row => isManufacturingFeature(row) && row.status !== 'rejected');
  const saved = new Map((review?.requirementReviews ?? []).map(row => [row.id, row]));
  const annotations = (result.pmi?.annotations ?? []).map(row => {
    const faceIds = exactStepPmiFaceIds(row);
    const kind = stepPmiKind(row);
    return { id: row.annotationId, kind, name: row.presentation?.name ?? row.semanticName ?? requirementLabels[kind],
      source: 'STEP', faceIds, featureIds: features.filter(feature => feature.faceIds.some(id => faceIds.includes(id))).map(feature => feature.id) };
  });
  const catia = (folder?.pmi ?? []).filter(row => row.id).map(row => {
    const kind = row.kind === 'surface_roughness' ? 'roughness' : row.kind === 'dimension' ? 'dimension'
      : row.kind === 'datum' ? 'datum' : row.tolerance?.value ? 'tolerance' : 'other';
    return { id: `catia:${row.id}`, kind, name: row.name ?? row.id, source: 'CATIA', faceIds: [], featureIds: [],
      sourceFeatureIds: row.associated_feature_ids ?? [] };
  });
  const manual = features.flatMap(feature => manualKinds.map(kind => ({
    id: `feature:${feature.id}:${kind}`, kind, name: `${feature.name ?? feature.id} · ${requirementLabels[kind]}`,
    source: 'manual', faceIds: feature.faceIds, featureIds: [feature.id], enteredValue: feature.requirements?.[kind] ?? null,
  })));
  return [...annotations, ...catia, ...manual.filter(row => row.enteredValue || saved.has(row.id))].map(row => {
    const audit = saved.get(row.id);
    const moved = row.source === 'manual' && audit?.status === 'confirmed'
      && (audit.scope !== requirementScope(row));
    return { ...row, status: 'pending', required: false, ...audit,
      ...(moved && { status: 'pending', value: null, reason: null, reviewer: null, reviewerId: null, reviewedAt: null }) };
  });
}

export const requirementScope = row => JSON.stringify([[...row.faceIds].sort(), row.enteredValue ?? null]);
