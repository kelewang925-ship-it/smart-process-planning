import { expect, test } from 'vitest';
import { activeCadFeatures, bindFeatureRoles, manufacturingTreeGroups, recognitionStateOf } from './manufacturingFeatures.js';
import { featureSchema } from './featureDefinitions.js';
import { addCustomPartFeature, addPartGrooves, customFeatureInput, partFaceEvidence, partGrooveGroups, reattachPartFeatures } from './partGrooves.js';

test('the generation scope hides excluded automatic candidates and retains manual and geometric features', () => {
  const features = [{ id: 'F1', type: 'ring_groove' }, { id: 'F2', type: 'ring_groove' }, { id: 'F3', type: 'plane' }];
  const reviewed = [{ ...features[0], status: 'confirmed' }, ...features.slice(1), { id: 'M1', type: 'ring_groove' }];
  expect(activeCadFeatures({ features }, { features: reviewed, manufacturingIds: ['F2'] }).map(row => row.id)).toEqual(['F2', 'F3', 'M1']);
  expect(activeCadFeatures({ features }, { features: reviewed, manufacturingIds: ['F1'] })[0].status).toBe('confirmed');
});

test('keeps explicitly named multi-face combinations local, pending and deduplicated', () => {
  const geometry = ['A1', 'A2'].map(id => ({ id, kind: 'plane', meshKey: id, areaMm2: 14, triangleCount: 2 }));
  const result = { geometry, features: [] };
  const base = { revision: 0, features: [], ignored: [], manufacturingIds: [] };
  expect(customFeatureInput('组合', ['A1'], result)).toBeNull();
  expect(customFeatureInput('组合', ['A1', 'A3'], result)).toBeNull();
  const custom = customFeatureInput(' 检验组合 ', ['A2', 'A1'], result);
  const { review } = addCustomPartFeature(base, custom);
  const [feature] = activeCadFeatures(result, review);
  expect(feature).toMatchObject({ name: '检验组合', faceIds: ['A1', 'A2'], scope: 'part', source: 'assistant', customDefinition: true, status: 'pending' });
  expect(addCustomPartFeature(review, custom)).toMatchObject({ review, createdCount: 0, instanceIds: [feature.id] });
  const stepSha256 = 'a'.repeat(64);
  const [candidate] = reattachPartFeatures({ features: [feature], evidence: partFaceEvidence([feature], geometry),
    stepSha256, sourceJobId: 'old-job' }, { ...result, pmi: { stepSha256 } });
  expect(candidate).toMatchObject({ name: feature.name, faceIds: feature.faceIds, status: 'pending', customDefinition: true });
  expect(candidate.id).not.toBe(feature.id);
});

test('manual ring roles require distinct known faces of the expected surface types', () => {
  const geometry = [{ id: 'C1', kind: 'cylinder' }, { id: 'P1', kind: 'plane' }, { id: 'P2', kind: 'plane' }];
  const binding = { bottom: ['C1'], leftWall: ['P1'], rightWall: ['P2'] };
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, binding)).toEqual({ faceRoles: binding, faceIds: ['C1', 'P1', 'P2'] });
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, rightWall: ['P1'] })).toBeNull();
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, bottom: ['P1'] })).toBeNull();
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, rightWall: [] })).toBeNull();
});

test('unregistered manufacturing codes use the versioned job definition for grouping and role validation', () => {
  const feature = { id: 'F1', type: 'sample_lug', featureKind: 'MANUFACTURING',
    definition: { code: 'TEST_LUG', name: '凸耳样例', version: 2,
      roles: [{ key: 'lug', label: '凸耳平面', acceptedKinds: ['plane'], minCount: 1, maxCount: 1, ownership: 'PRIMARY' }],
      outputs: [{ key: 'area', label: '面积', type: 'number', unit: 'mm²' }] } };
  expect(featureSchema(feature)).toMatchObject({ code: 'TEST_LUG', version: 2, type: 'sample_lug' });
  expect(manufacturingTreeGroups([feature]).at(-1)).toEqual(['TEST_LUG', '凸耳样例', [feature]]);
  const geometry = [{ id: 'A1', kind: 'plane' }, { id: 'A2', kind: 'plane' }];
  expect(bindFeatureRoles(feature, geometry, { lug: ['A1'] })).toEqual({ faceRoles: { lug: ['A1'] }, faceIds: ['A1'] });
  expect(bindFeatureRoles(feature, geometry, { lug: ['A1', 'A2'] })).toBeNull();
  const optional = { ...feature, definition: { ...feature.definition,
    roles: feature.definition.roles.map(role => ({ ...role, minCount: 0 })) } };
  expect(bindFeatureRoles(optional, geometry, {})).toBeNull();
});

test('missing legacy rule data is different from an explicitly disabled or enabled rule', () => {
  expect(recognitionStateOf({ features: [] })).toBe('unknown');
  expect(recognitionStateOf({ featureDefinitions: {} })).toBe('unknown');
  expect(recognitionStateOf({ featureDefinitions: { ringGroove: null } })).toBe('disabled');
  expect(recognitionStateOf({ featureDefinitions: { ringGroove: { minimumWidthMm: 0.2, minimumDepthMm: 0.1 } } })).toBe('enabled');
});

test('part grooves are counted once, stay outside the automatic selection and keep their source on reparse', () => {
  const geometry = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'].map(id => ({ id, kind: 'plane', meshKey: id, areaMm2: 14, triangleCount: 2 }));
  const parameters = { widthMm: 15, bottomLengthMm: 14.4, bottomDiameterMm: 50, leftDepthMm: 1.9, rightDepthMm: 1.9, startMm: 0, endMm: 15 };
  const result = { geometry, features: [{ id: 'F1', type: 'plane', faceIds: ['S1'] },
    { id: 'F2', type: 'ring_groove', faceIds: ['S4', 'S5', 'S6'], faceRoles: { bottom: ['S4'], leftWall: ['S5'], rightWall: ['S6'] }, parameters }],
  manufacturingPlan: { skipped: [{ decision: 'threshold', definition: { code: 'SHAFT_RING_GROOVE' }, parameters,
    faceRoles: { bottom: ['S1'], leftWall: ['S2'], rightWall: ['S3'], transition: ['S7'] } }] } };
  const review = { features: result.features, manufacturingIds: [], revision: 0 };
  expect(partGrooveGroups([['S1']], result)).toBeNull();
  expect(partGrooveGroups([['S1', 'S2', 'S6']], result)).toBeNull();
  expect(partGrooveGroups([['S1', 'S2', 'S3', 'S6']], result)).toBeNull();
  const groups = partGrooveGroups([['S2', 'S1', 'S3'], ['S1', 'S2', 'S3', 'S7'], ['S4', 'S5', 'S6']], result);
  const update = addPartGrooves(review, groups, result);
  expect(update.createdCount).toBe(1);
  const local = update.review.features.at(-1);
  expect(local).toMatchObject({ type: 'groove', faceIds: ['S1', 'S2', 'S3', 'S7'], source: 'assistant', scope: 'part', status: 'pending' });
  expect(activeCadFeatures(result, update.review).map(row => row.id)).toEqual(['F1', 'F2', local.id]);
  expect(addPartGrooves(update.review, groups, result)).toMatchObject({ changed: false, createdCount: 0 });
  const stepSha256 = 'a'.repeat(64);
  const carry = { features: [local], evidence: partFaceEvidence([local], geometry), stepSha256, sourceJobId: 'old-job' };
  const replay = { ...result, pmi: { stepSha256 } };
  const [candidate] = reattachPartFeatures(carry, replay);
  expect(candidate).toMatchObject({ type: local.type, faceIds: local.faceIds, source: local.source, status: 'pending' });
  expect(candidate.id).not.toBe(local.id);
  expect(reattachPartFeatures(carry, { ...replay, geometry: [{ ...geometry[0], areaMm2: 15 }, ...geometry.slice(1)] })).toEqual([]);
});

test('a reparse treats previous part-feature decisions as fresh candidates on the same STEP only', () => {
  const stepSha256 = 'a'.repeat(64);
  const feature = { id: 'M-old', type: 'groove', status: 'confirmed', source: 'assistant', scope: 'part',
    faceIds: ['A1', 'A2'], parameters: { width: 5 }, requirements: { roughness: 'Ra 1.6' },
    manufacturingReview: { reviewerId: 'previous-reviewer', revision: 5 } };
  const geometry = ['A1', 'A2'].map(id => ({ id, kind: 'plane', areaMm2: 14 }));
  const result = { geometry, pmi: { stepSha256 } };
  const carry = { features: [feature], evidence: partFaceEvidence([feature], geometry), stepSha256, sourceJobId: 'parent' };
  const [candidate] = reattachPartFeatures(carry, result);
  expect(candidate).toMatchObject({ status: 'pending', faceIds: feature.faceIds, parameters: {},
    requirements: { tolerance: null, roughness: null },
    reparseCandidate: { sourceJobId: 'parent', featureId: 'M-old' } });
  expect(candidate.id).not.toBe(feature.id);
  expect(candidate).not.toHaveProperty('manufacturingReview');
  expect(reattachPartFeatures(carry, { ...result, pmi: { stepSha256: 'b'.repeat(64) } })).toEqual([]);
  expect(reattachPartFeatures({ ...carry, stepSha256: undefined }, result)).toEqual([]);
});
