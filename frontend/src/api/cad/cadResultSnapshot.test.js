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
