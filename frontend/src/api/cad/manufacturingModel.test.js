import { expect, test } from 'vitest';
import { buildCadSnapshot, releasedCadFacts, reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { manufacturingPlanningFacts, resolveFeatureFusionConflict } from './manufacturingModel.js';
import { reviewedTextValue, validManufacturingValue } from './manufacturingValues.js';
import { preparePlanningConditions } from './processPlanningInput.js';

const job = { jobId: 'job', inputKind: 'STEP', fileName: 'part.step' };
const user = { person: { id: 'U1', name: '审核员' } };
const digest = 'a'.repeat(64);
const feature = (id, faceIds, extra = {}) => ({ id, faceIds, type: id, scope: 'part', status: 'confirmed',
  definition: { code: 'SHAFT_EXTERNAL_CYLINDER' }, ...extra });
const features = [feature('parent', ['F1', 'F2'], { childFeatureIds: ['child'] }), feature('child', ['F2'])];
const mapped = faceIds => faceIds.map(id => ({ mappingStatus: 'exact', faceIds: [id] }));
const datum = label => ({ annotationId: 'datum-' + label, annotationType: 'datum', datum: { label, modifiers: [] },
  references: mapped([label === 'A' ? 'F1' : 'F2']) });
const tolerance = { annotationId: 'tol', annotationType: 'geometric_tolerance', references: mapped(['F1', 'F2']),
  geometricTolerance: { type: 'Coaxiality', unit: 'mm', value: 0, datumSystem: [
    { datumAnnotationId: 'datum-B', label: 'B', order: 1, modifiers: ['MMC'] },
    { datumAnnotationId: 'datum-A', label: 'A', order: 2, modifiers: [] },
  ] } };
const base = { features, geometry: [{ id: 'F1' }, { id: 'F2' }], unit: 'mm',
  pmi: { annotations: [], stepSha256: digest, status: 'parsed' } };
const snapshot = (result, review, folder) => buildCadSnapshot(job, result, review, folder).manufacturingModel;
const audit = (result, review, id, input) => reviewManufacturingRequirement(result, review, user,
  { requirementId: id, status: 'confirmed', value: id, reason: '核对原始设计证据', ...input }, undefined, job.jobId);

test('retains same-job shadow evidence without creating confirmed planning facts', () => {
  const featureFusion = { schemaVersion: 1, mode: 'shadow', jobId: job.jobId, stepSha256: digest,
    nativeCandidates: [{ hintId: 'NH1', featureId: 'parent', status: 'SEARCH_PRIORITY' }],
    quiddity: { status: 'SUCCESS', differences: [{ category: 'EXTERNAL_ONLY', existingIds: [],
      candidateGeometryIds: ['F1'], externalId: 'holes/0' }] } };
  const result = { ...base, featureFusion };
  const model = snapshot(result, { revision: 1, features });
  expect(model.assets.featureFusion).toMatchObject({ ref: 'result.json#/featureFusion', jobId: job.jobId });
  expect(model.features.find(row => row.id === 'parent').featureFusion.nativeHints[0].hintId).toBe('NH1');
  expect(manufacturingPlanningFacts(model).features.map(row => row.id)).toEqual(['parent', 'child']);
  expect(manufacturingPlanningFacts(model).features[0]).not.toHaveProperty('featureFusion');
  expect(snapshot({ ...result, featureFusion: { ...featureFusion, jobId: 'older-job' } },
    { revision: 1, features }).assets.featureFusion).toBeUndefined();
});

test('holds a conflicted confirmed feature and its compound parent until an evidence-specific review', () => {
  const currentJob = { ...job, artifactHashes: { result: digest } };
  const result = { ...base, featureFusion: { schemaVersion: 1, mode: 'shadow', jobId: job.jobId, stepSha256: digest,
    quiddity: { differences: [{ category: 'OWNERSHIP_CONFLICT', existingIds: ['child'] }] } } };
  const review = { revision: 1, features };
  const snapshotOf = state => buildCadSnapshot(currentJob, result, state);
  const build = state => snapshotOf(state).manufacturingModel;
  const held = build(review);
  expect(held.validation.blockingIssues).toContainEqual({ code: 'FEATURE_SHADOW_CONFLICT', severity: 'error', ref: 'child' });
  expect(manufacturingPlanningFacts(held).features).toEqual([]);
  expect(releasedCadFacts(snapshotOf(review)).features).toEqual([]);
  expect(resolveFeatureFusionConflict(currentJob, result, review, user, 0, '')).toBeNull();
  const resolved = resolveFeatureFusionConflict(currentJob, result, review, user, 0, '工艺员已核对归属');
  expect(manufacturingPlanningFacts(build(resolved)).features.map(row => row.id)).toEqual(['parent', 'child']);
  const changed = { ...resolved, features: [features[0], { ...features[1], parameters: { radiusMm: 2 } }] };
  expect(manufacturingPlanningFacts(build(changed)).features).toEqual([]);
});

test('keeps zero, negative deviations, fit case and explicit dimensional units', () => {
  const v = { dimensionType: 'diameter', nominalValue: 0, lowerDeviation: -0.02, upperDeviation: 0, unit: 'mm' };
  expect(validManufacturingValue('dimensional_size', v)).toBe(true);
  expect(validManufacturingValue('dimensional_size', { ...v, lowerDeviation: 0.02 })).toBe(false);
  expect(validManufacturingValue('dimensional_size', { ...v, unit: 'um' })).toBe(false);
  expect(validManufacturingValue('dimensional_size', { ...v, hasFitDesignation: true })).toBe(false);
  expect(reviewedTextValue('dimensional_size', '⌀40 H7 mm').fitDesignation).toBe('H7');
  expect(reviewedTextValue('dimensional_size', '⌀40 h7 mm').fitDesignation).toBe('h7');
  expect(reviewedTextValue('dimensional_size', '15 ±0.1 mm')).toEqual({ nominalValue: 15, unit: 'mm',
    dimensionType: 'linear', lowerDeviation: -0.1, upperDeviation: 0.1 });
  expect(reviewedTextValue('dimensional_size', '15±0.1')).toBeNull();
  expect(reviewedTextValue('dimensional_size', '0 °')).toMatchObject({ nominalValue: 0, unit: 'deg', dimensionType: 'angle' });
  expect(reviewedTextValue('surface_roughness', '0.8')).toBeNull();
  expect(reviewedTextValue('surface_roughness', 'Ra 0.8')).toBeNull();
  expect(reviewedTextValue('surface_roughness', 'Ra 0 μm')).toMatchObject({ value: 0, unit: 'um' });
  expect(() => preparePlanningConditions({ batchSize: '0' })).toThrow();
  expect(() => preparePlanningConditions({ blank: '锻件' })).toThrow();
  expect(preparePlanningConditions().blank).toMatchObject({ type: null, dimensionsMm: null });
});

test('keeps compound children and cross-feature tolerances, with ordered and validated datums', () => {
  const result = { ...base, pmi: { ...base.pmi, annotations: [datum('A'), datum('B'), tolerance] } };
  const start = { revision: 0, features };
  const reviewed = audit(result, start, 'tol', {
    candidateId: 'tol:native', target: { scopeType: 'multi_feature', faceIds: ['F1', 'F2'], featureIds: ['parent', 'child'] },
  });
  expect(snapshot(result, reviewed).validation.blockingIssues).toContainEqual({ code: 'DATUM_REFERENCE_UNRESOLVED', severity: 'error', ref: 'tol' });
  const ready = audit(result, audit(result, reviewed, 'datum-A', { candidateId: 'datum-A:native' }),
    'datum-B', { candidateId: 'datum-B:native' });
  const facts = manufacturingPlanningFacts(snapshot(result, ready));
  expect(facts.features).toEqual([expect.objectContaining({ id: 'parent', machiningRoot: true }),
    expect.objectContaining({ id: 'child', machiningRoot: false })]);
  expect(facts.requirements.find(row => row.id === 'tol')).toMatchObject({ scope: 'multi_feature', featureIds: ['child', 'parent'],
    normalizedValue: { value: 0, datumReferences: [{ label: 'B', modifiers: ['MMC'] }, { label: 'A' }] } });
  expect(facts.datums.map(row => row.label)).toEqual(['A', 'B']);
});

test('retains alternate graphic evidence and invalidates a decision when rule or job changes', () => {
  const annotation = { annotationId: 'rough', presentation: { name: 'same', sourceCategory: 'surface roughness' },
    parseStatus: 'graphic_only', references: mapped(['F1']) };
  const candidate = value => ({ candidateId: 'candidate-' + value, annotationId: 'rough', sourceJobId: job.jobId, stepSha256: digest,
    status: 'confirmed', kind: 'surface_roughness', ruleVersion: '1', normalizedValue: { parameter: 'Ra', value, unit: 'um' } });
  const annotations = [annotation, { ...annotation, annotationId: 'distinct' }];
  const result = { ...base, pmi: { ...base.pmi, annotations, manufacturingCandidates: [candidate(1), candidate(2)] } };
  const start = { revision: 0, features };
  const pending = snapshot(result, start);
  expect(pending.requirements.map(row => row.id)).toEqual(['rough', 'distinct']);
  expect(pending.requirements[0]).toMatchObject({ conflict: true, confirmationStatus: 'pending', systemRequired: true });
  expect(pending.requirements[0].candidates.every(row => row.status === 'pending')).toBe(true);
  expect(() => audit(result, start, 'rough', { candidateId: 'candidate-1' })).toThrow();
  const reviewed = audit(result, start, 'rough', { candidateId: 'candidate-1', resolveConflict: true });
  expect(snapshot(result, reviewed).requirements[0]).toMatchObject({ conflict: false, confirmationStatus: 'confirmed' });
  const change = { ...result, pmi: { ...result.pmi, manufacturingCandidates: [{ ...candidate(1), ruleVersion: '2' }, candidate(2)] } };
  expect(snapshot(change, reviewed).requirements[0]).toMatchObject({ evidenceChanged: true, confirmationStatus: 'pending' });
  const changedSource = buildCadSnapshot({ ...job, jobId: 'reparse' }, result, reviewed).manufacturingModel;
  expect(changedSource.requirements.every(row => row.confirmationStatus === 'pending')).toBe(true);
  expect(changedSource.requirements.find(row => row.id === 'gpmi:candidate-1').candidates[0].evidenceStatus).toBe('source_mismatch');
});

test('keeps independent CATIA IDs and preserves CATPart conversion traceability', () => {
  const folder = { partNumber: 'PN', features: [{ id: 'external' }], pmi: [{ id: 'P', name: 'parent', kind: 'surface_roughness',
    associated_feature_ids: ['external'] }], requirements: { material: { name: 'Steel' } } };
  const result = { ...base, shaftProfile: { axis: [1, 0, 0] }, topology: { edges: [] }, cavityConnectivity: {} };
  const pack = buildCadSnapshot({ ...job, inputKind: 'CATIA_FOLDER' }, result, { revision: 0, features }, folder);
  expect(pack.catia.features).toEqual(folder.features);
  expect(pack.manufacturingModel.requirements[0]).toMatchObject({ sourceFeatureIds: ['external'], featureIds: [],
    scope: 'unresolved', confirmationStatus: 'pending' });
  expect(pack.manufacturingModel.part.material).toBeNull();
  expect(pack.manufacturingModel.globalRequirements).toEqual(['catia:requirements:material:0']);
  const converted = buildCadSnapshot({ ...job, inputKind: 'CATPART', artifactHashes: {
    original: 'b'.repeat(64), step: digest, model: 'c'.repeat(64),
  } }, result, { revision: 0, features }).manufacturingModel;
  expect(converted.source).toMatchObject({ format: 'CATPART', originalSha256: 'b'.repeat(64), stepSha256: digest });
  expect(converted.assets).toMatchObject({ source: { ref: 'source.CATPart' }, topology: { ref: 'result.json#/topology' },
    cavityConnectivity: { ref: 'result.json#/cavityConnectivity' } });
});

test('marks invalid references, duplicate IDs and omitted review reasons as blocking', () => {
  const brokenFeatures = [feature('a', ['missing']), feature('a', ['F2'], { childFeatureIds: ['a', 'b'] })];
  const output = snapshot(base, { revision: 0, features: brokenFeatures, ignored: [{ id: 'F1', reason: '' }] });
  expect(output.validation.blockingIssues.map(row => row.code)).toEqual(expect.arrayContaining([
    'INVALID_FEATURE_REFERENCE', 'DUPLICATE_ID', 'FEATURE_CYCLE', 'INVALID_IGNORED_FACE',
  ]));
  expect(() => audit(base, { revision: 0, features }, 'feature:parent:roughness', {
    status: 'not_applicable', reason: '',
  })).toThrow();
});


test('uses cavity topology only when each node maps to one confirmed machining feature', () => {
  const machining = [feature('bore-1', ['F1']), feature('bore-2', ['F2'])];
  const result = { ...base, features: machining, cavityConnectivity: {
    nodes: [{ id: 'source-a', faceIds: ['F1'] }, { id: 'source-b', faceIds: ['F2'] }],
    connections: [{ nodeIds: ['source-a', 'source-b'], kind: 'intersection', edgeIds: ['E1'] }],
  } };
  const proven = snapshot(result, { revision: 1, features: machining });
  expect(manufacturingPlanningFacts(proven).relations[0]).toMatchObject({
    featureIds: ['bore-1', 'bore-2'], kind: 'intersection', edgeIds: ['E1'], status: 'confirmed',
  });
  const ambiguous = snapshot(result, { revision: 2, features: [...machining, feature('second-match', ['F1'])] });
  expect(ambiguous.relations[0]).toMatchObject({ status: 'geometry_reference', nodeIds: ['source-a', 'source-b'] });
  expect(manufacturingPlanningFacts(ambiguous).relations).toEqual([]);
});

test('keeps unconfirmed children and their relations out of planning facts', () => {
  const reviewed = [{ ...features[0], parameters: { childFeatureIds: ['child'], diameterMm: 40 } },
    { ...features[1], status: 'pending' }];
  const model = snapshot(base, { revision: 1, features: reviewed });
  expect(model.features.find(row => row.id === 'parent').childFeatureIds).toEqual(['child']);
  const facts = manufacturingPlanningFacts(model);
  expect(facts.features).toEqual([expect.objectContaining({ id: 'parent', childFeatureIds: [],
    parameters: { childFeatureIds: [], diameterMm: 40 }, machiningRoot: true })]);
  expect(facts.relations).toEqual([]);
});


test('blocks a part whose machining features cover less than 80% of its faces', () => {
  const geometry = Array.from({ length: 10 }, (_, index) => ({ id: `G${index + 1}` }));
  const sparse = [feature('only', ['G1', 'G2'])];
  const blocked = snapshot({ ...base, geometry, features: sparse }, { revision: 0, features: sparse });
  expect(blocked.coverage.coveredRatio).toBeCloseTo(0.2);
  expect(blocked.validation.blockingIssues).toContainEqual({ code: 'LOW_FACE_COVERAGE', severity: 'error', ref: null });
  expect(blocked.validation.status).toBe('invalid');
  expect(blocked.validation.readiness).toBe('draft');
  const covered = [feature('most', geometry.map(row => row.id).slice(0, 9))];
  const passing = snapshot({ ...base, geometry, features: covered }, { revision: 0, features: covered });
  expect(passing.coverage.coveredRatio).toBeCloseTo(0.9);
  expect(passing.validation.blockingIssues.map(row => row.code)).not.toContain('LOW_FACE_COVERAGE');
});

test('weighs coverage by face area and exempts sub-millimetre slivers', () => {
  const geometry = [
    ...Array.from({ length: 4 }, (_, index) => ({ id: `BIG${index}`, areaMm2: 100 })),
    ...Array.from({ length: 6 }, (_, index) => ({ id: `MICRO${index}`, areaMm2: 0.5 })),
  ];
  const covered = [feature('most', ['BIG0', 'BIG1', 'BIG2'])];
  const blocked = snapshot({ ...base, geometry, features: covered }, { revision: 0, features: covered });
  // 比例按面积算：300 / (4×100 + 6×0.5) = 0.744，低于门槛。
  expect(blocked.coverage.areaMm2).toBeCloseTo(403);
  expect(blocked.coverage.coveredAreaMm2).toBeCloseTo(300);
  expect(blocked.coverage.coveredRatio).toBeCloseTo(300 / 403);
  expect(blocked.coverage.coveredFaceRatio).toBeCloseTo(0.3);
  // 六个碎面被豁免，未归类只剩一个 100 mm² 的大面。
  expect(blocked.coverage.microFaceIds).toHaveLength(6);
  expect(blocked.coverage.unresolvedFaceIds).toEqual(['BIG3']);
  expect(blocked.validation.blockingIssues.map(row => row.code)).toContain('LOW_FACE_COVERAGE');

  const full = [feature('all', geometry.map(row => row.id))];
  const passing = snapshot({ ...base, geometry, features: full }, { revision: 0, features: full });
  expect(passing.coverage.coveredRatio).toBeCloseTo(1);
  expect(passing.coverage.microFaceIds).toEqual([]);
  expect(passing.validation.blockingIssues.map(row => row.code)).not.toContain('LOW_FACE_COVERAGE');
});
