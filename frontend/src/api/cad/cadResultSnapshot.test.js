import { expect, test } from 'vitest';
import { buildCadSnapshot, reviewManufacturingRequirement, releasedCadFacts } from './cadResultSnapshot.js';

const annotation = { annotationId: 'PMI:#7', annotationType: 'graphic', parseStatus: 'graphic_only',
  references: [{ mappingStatus: 'exact', faceIds: ['F1'] }],
  presentation: { name: '粗糙度.1', sourceCategory: 'surface roughness', status: 'available', polylines: [[[0, 0, 0], [1, 0, 0]]] } };
const feature = { id: 'M1', scope: 'part', name: '环槽', status: 'confirmed', faceIds: ['F1'], requirements: { roughness: null } };
const result = { features: [feature], geometry: [{ id: 'F1', kind: 'plane' }], pmi: { annotations: [annotation] } };
const job = { jobId: 'job-1', fileName: 'A092.stp', inputKind: 'STEP' };
const user = { person: { id: 'U1', name: '审核员' } };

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
