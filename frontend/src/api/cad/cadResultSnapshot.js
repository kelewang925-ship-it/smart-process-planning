import { LocalApiError } from '../demoTransport.js';
import { activeCadFeatures, isManufacturingFeature } from './manufacturingFeatures.js';
import { manualKinds, manufacturingRequirements, requirementScope } from './cadRequirements.js';

export function reviewManufacturingRequirement(result, review, user, input, folder) {
  const { requirementId, status } = input;
  let target = manufacturingRequirements(result, review, folder).find(row => row.id === requirementId);
  if (!target) {
    const feature = activeCadFeatures(result, review).find(row => isManufacturingFeature(row) && row.status !== 'rejected'
      && manualKinds.some(kind => requirementId === `feature:${row.id}:${kind}`));
    if (feature) target = { source: 'manual', faceIds: feature.faceIds, enteredValue: null };
  }
  const value = typeof input.value === 'string' ? input.value.trim().slice(0, 120) : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 400) : '';
  if (!target || !['pending', 'confirmed', 'not_applicable'].includes(status)
    || (status === 'confirmed' && (!value || !reason)) || (status === 'not_applicable' && !reason)) {
    throw new LocalApiError(422, 'CAD_INVALID_REQUIREMENT_REVIEW', '确认制造要求须填写数值或原文及核对依据。标为不适用时须说明原因。');
  }
  const record = { id: requirementId, status, required: status !== 'not_applicable' && input.required === true,
    value: status === 'confirmed' ? value : null, reason: reason || null, reviewerId: user.person.id,
    reviewer: user.person.name, reviewedAt: new Date().toISOString(),
    ...(target.source === 'manual' && { scope: requirementScope(target) }) };
  return { ...review, revision: review.revision + 1, snapshot: null,
    requirementReviews: [...(review.requirementReviews ?? []).filter(row => row.id !== requirementId), record] };
}

export function buildCadSnapshot(job, result, review, folder) {
  const features = activeCadFeatures(result, review);
  const stepPmi = result.pmi && { ...result.pmi, annotations: result.pmi.annotations.map(row => {
    if (!row.presentation) return row;
    const { polylines, ...presentation } = row.presentation;
    return { ...row, presentation: { ...presentation, ...(polylines && { assetRef: { jobId: job.jobId, annotationId: row.annotationId },
      polylineCount: polylines.length }) } };
  }) };
  return structuredClone({ schemaVersion: 1,
    source: { jobId: job.jobId, reviewRevision: review.revision, fileName: job.fileName, format: job.inputKind,
      stepSha256: result.pmi?.stepSha256 ?? null, partNumber: folder?.partNumber ?? null },
    unit: result.unit, engine: result.engine, sizeMm: result.sizeMm, volumeMm3: result.volumeMm3,
    features, geometry: result.geometry, ignored: review.ignored ?? [], shaftProfile: result.shaftProfile,
    featureDefinitions: result.featureDefinitions, stepPmi, requirements: manufacturingRequirements(result, review, folder),
    ...(folder && { catia: { partNumber: folder.partNumber, pmi: folder.pmi, requirements: folder.requirements } }) });
}

export function releasedCadFacts(snapshot) {
  const features = snapshot.features.filter(row => isManufacturingFeature(row) && row.status === 'confirmed')
    .map(({ id, name, type, faceIds, faceRoles, parameters }) => ({ id, name, type, faceIds, faceRoles, parameters }));
  const ids = new Set(features.map(row => row.id));
  const requirements = snapshot.requirements.filter(row => row.status === 'confirmed').map(({ id, kind, name, value, reason, source, faceIds, featureIds }) =>
    ({ id, kind, name, value, reason, source, faceIds, featureIds: featureIds.filter(featureId => ids.has(featureId)) }));
  const pending = snapshot.requirements.filter(row => row.status === 'pending').map(({ id, name, required }) => ({ id, name, required }));
  return { source: snapshot.source, unit: snapshot.unit, sizeMm: snapshot.sizeMm, features, requirements, pending };
}
