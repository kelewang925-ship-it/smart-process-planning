import { expect, test } from 'vitest';
import { buildCadSnapshot, confirmAllStepPmi, reviewManufacturingRequirement, releasedCadFacts } from './cadResultSnapshot.js';

const annotation = { annotationId: 'PMI:#7', annotationType: 'graphic', parseStatus: 'graphic_only',
  references: [{ mappingStatus: 'exact', faceIds: ['F1'] }],
  presentation: { name: '粗糙度.1', sourceCategory: 'surface roughness', status: 'available', polylines: [[[0, 0, 0], [1, 0, 0]]] } };
const feature = { id: 'M1', scope: 'part', name: '环槽', status: 'confirmed', faceIds: ['F1'], requirements: { roughness: null } };
const result = { features: [feature], geometry: [{ id: 'F1', kind: 'plane' }], pmi: { annotations: [annotation] } };
const job = { jobId: 'job-1', fileName: 'A092.stp', inputKind: 'STEP' };
const user = { person: { id: 'U1', name: '审核员' } };

test('bulk-confirms complete linked STEP candidates in one revision and preserves unresolved rows', () => {
  const stepSha256 = 'current-step';
  const row = id => ({ ...annotation, annotationId: id });
  const candidate = (annotationId, value, fields = {}) => ({ annotationId, candidateId: `${annotationId}:${value}`,
    sourceJobId: job.jobId, stepSha256, kind: 'surface_roughness', recognitionMethod: 'OCR', rawText: String(value),
    normalizedValue: { parameter: 'Ra', value, unit: 'um' }, ...fields });
  const source = { ...result, pmi: { stepSha256, annotations: [row('PMI:#1'), row('PMI:#2'), row('PMI:#3'), row('PMI:#4'),
    { ...row('PMI:#5'), references: [] }, row('PMI:#6')], manufacturingCandidates: [
    candidate('PMI:#1', 0.8), candidate('PMI:#2', 1.6), candidate('PMI:#3', 8, { normalizedValue: { value: 8 } }),
    candidate('PMI:#4', 0.8), candidate('PMI:#4', 8), candidate('PMI:#5', 3.2), candidate('PMI:#6', 0.8),
  ] } };
  const prior = reviewManufacturingRequirement(source, { revision: 0, features: [feature], ignored: [] }, user,
    { requirementId: 'PMI:#6', status: 'confirmed', value: 'Ra 0.8 μm', reason: '逐条核对' }, undefined, job.jobId);
  const outcome = confirmAllStepPmi(source, prior, user, undefined, job.jobId);
  expect(outcome).toMatchObject({ confirmedCount: 2, pendingCount: 3, review: { revision: 2 } });
  expect(outcome.review.requirementReviews).toEqual([prior.requirementReviews[0],
    expect.objectContaining({ id: 'PMI:#1', status: 'confirmed', candidateId: 'PMI:#1:0.8', reviewerId: 'U1' }),
    expect.objectContaining({ id: 'PMI:#2', status: 'confirmed', candidateId: 'PMI:#2:1.6', reviewerId: 'U1' })]);
  expect(confirmAllStepPmi(source, outcome.review, user, undefined, job.jobId)).toMatchObject({
    confirmedCount: 0, pendingCount: 3, review: outcome.review,
  });
});

test('holds OCR and graphical values until independently reviewed', () => {
  const initial = { revision: 0, features: [feature], ignored: [] };
  const pending = buildCadSnapshot(job, result, initial);
  expect(pending.requirements[0]).toMatchObject({ status: 'pending', featureIds: ['M1'] });
  expect(releasedCadFacts(pending).requirements).toEqual([]);
  expect(pending.stepPmi.annotations[0].presentation).not.toHaveProperty('polylines');
  const review = reviewManufacturingRequirement(result, initial, user, {
    requirementId: 'PMI:#7', status: 'confirmed', value: 'Ra 1.6 μm', reason: '与 CATIA 原图核对', required: true,
  }, undefined, job.jobId);
  expect(review.features[0].status).toBe('confirmed');
  const saved = buildCadSnapshot(job, result, review);
  expect(releasedCadFacts(saved).requirements[0]).toMatchObject({ value: 'Ra 1.6 μm', featureIds: ['M1'], reason: '与 CATIA 原图核对' });
  expect(pending.requirements[0].status).toBe('pending');

  const edited = reviewManufacturingRequirement(result, review, user, {
    requirementId: 'PMI:#7', status: 'confirmed', value: 'Ra 0.8 μm', reason: '重新核对原始标注', required: true,
  }, undefined, job.jobId);
  const corrected = buildCadSnapshot(job, result, edited);
  expect(releasedCadFacts(corrected).requirements[0].value).toBe('Ra 0.8 μm');
  expect(corrected.manufacturingModel.requirements[0].normalizedValue).toEqual({ parameter: 'Ra', value: 0.8, unit: 'um' });
  expect(edited.requirementReviewHistory[0]).toMatchObject({ value: 'Ra 1.6 μm', supersededAtRevision: 2 });
});

test('requires evidence for verified values and separates critical pending items', () => {
  const current = { revision: 0, features: [feature], ignored: [] };
  expect(() => reviewManufacturingRequirement(result, current, user, { requirementId: 'PMI:#7', status: 'confirmed', value: 'Ra 1.6' })).toThrow();
  const review = reviewManufacturingRequirement(result, current, user, { requirementId: 'PMI:#7', status: 'pending', required: true }, undefined, job.jobId);
  expect(buildCadSnapshot(job, result, review).requirements[0]).toMatchObject({ required: true, status: 'pending' });
});

test('rejects incomplete mandatory confirmation and inconsistent feature bindings', () => {
  const current = { revision: 0, features: [feature], ignored: [] };
  const confirm = { requirementId: annotation.annotationId, status: 'confirmed', reason: '核对原始标注' };
  const unlinked = { ...result, geometry: [...result.geometry, { id: 'F2', kind: 'plane' }],
    pmi: { annotations: [{ ...annotation, references: [] }] } };
  expect(() => reviewManufacturingRequirement(result, current, user, { ...confirm, value: '1.6' }, undefined, job.jobId))
    .toThrow('结构化值');
  const structured = { ...confirm, value: 'Ra 1.6 μm' };
  expect(() => reviewManufacturingRequirement(unlinked, current, user, structured, undefined, job.jobId)).toThrow('适用范围');
  const target = { scopeType: 'feature', faceIds: ['F2'], featureIds: [feature.id] };
  expect(() => reviewManufacturingRequirement(unlinked, current, user, { ...structured, target }, undefined, job.jobId)).toThrow('面号无效');
  const next = reviewManufacturingRequirement(unlinked, current, user, { ...structured, target: { ...target, faceIds: ['F1'] } }, undefined, job.jobId);
  expect(buildCadSnapshot(job, unlinked, next).manufacturingModel.requirements[0]).toMatchObject({ confirmationStatus: 'confirmed', featureIds: ['M1'] });
  const unknown = { ...unlinked, pmi: { annotations: [{ ...annotation, presentation: {}, references: [] }] } };
  const classified = { ...structured, canonicalKind: 'surface_roughness', target: { ...target, faceIds: ['F1'] } };
  expect(() => reviewManufacturingRequirement(unknown, current, user, { ...classified, value: '1.6' }, undefined, job.jobId))
    .toThrow('结构化值');
  const classifiedReview = reviewManufacturingRequirement(unknown, current, user, classified, undefined, job.jobId);
  expect(buildCadSnapshot(job, unknown, classifiedReview).manufacturingModel.requirements[0])
    .toMatchObject({ confirmationStatus: 'confirmed', kind: 'surface_roughness', systemRequired: true });
  const movedFeature = { ...classifiedReview, features: [{ ...feature, faceIds: ['F2'] }] };
  expect(buildCadSnapshot(job, unknown, movedFeature).manufacturingModel.requirements[0])
    .toMatchObject({ confirmationStatus: 'pending', evidenceChanged: true, systemRequired: true });
});

test('keeps a source-bound vector frame in review and blocks direct adoption', () => {
  const frame = { ...annotation, presentation: { ...annotation.presentation, sourceCategory: 'circular runout' } };
  const candidate = { candidateId: 'frame:1', annotationId: frame.annotationId, sourceJobId: job.jobId,
    stepSha256: 'digest', kind: 'geometric_tolerance', recognitionMethod: 'VECTOR_MATCH',
    normalizedValue: { toleranceType: 'CircularRunout', value: 0.05, unit: 'mm', datumReferences: [{ label: 'A' }] },
    issues: ['SOURCE_SYMBOL_CONFLICT'], adoptable: false, status: 'pending' };
  const source = { ...result, pmi: { stepSha256: 'digest', annotations: [frame], manufacturingCandidates: [candidate] } };
  const current = { revision: 0, features: [feature], ignored: [] };
  const snapshot = buildCadSnapshot(job, source, current);
  expect(snapshot.requirements[0]).toMatchObject({ required: true, conflict: true, status: 'pending' });
  expect(releasedCadFacts(snapshot).requirements).toEqual([]);
  expect(() => reviewManufacturingRequirement(source, current, user, {
    requirementId: frame.annotationId, candidateId: candidate.candidateId, status: 'confirmed',
    value: '圆跳动 0.05 mm A', reason: '核对依据', resolveConflict: true,
  }, undefined, job.jobId)).toThrow(/人工核对/);
});

test('keeps derived recognition in the CAD snapshot and releases only independent manufacturing features', () => {
  const floor = { id: 'F2', type: 'internal_shoulder_or_floor', scope: 'derived', status: 'confirmed',
    faceIds: ['F1'], parameters: { parentFeatureId: feature.id } };
  const features = [feature, floor];
  const snapshot = buildCadSnapshot(job, { ...result, features }, { revision: 0, features });
  expect(snapshot.features).toContainEqual(floor);
  const requirement = { id: 'feature:F2:roughness', kind: 'roughness', name: '孔底粗糙度', status: 'confirmed',
    source: 'manual', faceIds: ['F1'], featureIds: [floor.id], value: 'Ra 1.6', required: true };
  const released = releasedCadFacts({ ...snapshot, requirements: [requirement] });
  expect(released.features.map(row => row.id)).toEqual([feature.id]);
  expect(released.requirements[0].featureIds).toEqual([feature.id]);
  const unreleased = releasedCadFacts({ ...snapshot, features: [{ ...feature, status: 'pending' }, floor], requirements: [requirement] });
  expect(unreleased.requirements).toEqual([]);
  expect(unreleased.pending).toEqual([{ id: requirement.id, name: requirement.name, required: true }]);
});

test('preserves round geometry in the snapshot and drops ownership excluded from manufacturing', () => {
  const round = { id: 'F2', type: 'shaft_edge_fillet', faceIds: ['F1'], faceRoles: { transition: ['F1'] },
    parameters: { radiusMm: 0.3 }, status: 'pending' };
  const entries = [{ id: 'R001', kind: 'cylinder', faceIds: ['F1'], radiusMm: 0.3, ownerFeatureIds: ['F2'] }];
  const source = { ...result, features: [round], roundTransitions: entries };
  const snapshot = buildCadSnapshot(job, source, { revision: 0, features: [round], manufacturingIds: [] });
  expect(snapshot.features).toEqual([]);
  expect(snapshot.roundTransitions).toEqual([{ ...entries[0], ownerFeatureIds: [] }]);
  expect(entries[0].ownerFeatureIds).toEqual(['F2']);
});
