// @vitest-environment node
// 原生证据进入制造要求时的字段映射：读到什么就映射什么，缺字段显式留白。
import { expect, test } from 'vitest';
import { manufacturingRequirements } from './cadRequirements.js';
import { reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { nativeRecognition } from './nativeRecognition.js';
import { catpartResultFixture, nativeModelFixture } from '../../../tests/fixtures/nativeModel.js';

const build = () => {
  const result = catpartResultFixture();
  const review = { revision: 0, features: result.features, ignored: [] };
  return manufacturingRequirements(result, review, nativeRecognition(nativeModelFixture()), 'JOB-1');
};

test('maps a native dimension without inventing type or unit', () => {
  const row = build().find(item => item.id === 'catia:标注集.1/尺寸.3');
  expect(row).toMatchObject({ kind: 'dimension', canonicalKind: 'dimensional_size', source: 'CATIA_COM',
    sourceFeatureIds: ['零件几何体/旋转体.1'], scopeType: 'unresolved' });
  expect(row.rawText).toContain('15');
  expect(row.evidence[0]).toMatchObject({ source: 'CATIA_COM', annotationId: '标注集.1/尺寸.3', ref: 'native-model.json' });
  // 已读的上下限进入候选字段，但单位未知前不得生成"可确认"的结构化值。
  const [candidate] = row.candidates;
  expect(candidate.normalizedValue).toBeUndefined();
  expect(candidate.recognizedFields).toMatchObject({ nominalValue: 15, unit: null, dimensionType: null,
    limits: { lower: 0, upper: 0.14, specified: true } });
});

test('maps roughness, datum and material as read', () => {
  const rows = build();
  const roughness = rows.find(row => row.id === 'catia:标注集.1/粗糙度.1');
  expect(roughness).toMatchObject({ canonicalKind: 'surface_roughness', rawText: '1.6' });
  // 参数名（Ra/Rz）未开放时保持未知，候选不得自带 Ra 或结构化值。
  expect(roughness.candidates[0].recognizedFields).toMatchObject({ parameter: null, value: 1.6, unit: null });
  expect(roughness.candidates[0].normalizedValue).toBeUndefined();

  const datum = rows.find(row => row.id === 'catia:标注集.1/简单基准.1');
  expect(datum).toMatchObject({ canonicalKind: 'datum', rawText: 'A' });
  expect(datum.candidates[0].recognizedFields).toEqual({ label: 'A' });
  expect(datum.candidates[0].normalizedValue).toBeUndefined();

  const material = rows.find(row => row.id === 'catia:requirements:material:0');
  expect(material).toMatchObject({ canonicalKind: 'material', scopeType: 'part', rawText: '40Cr/GJB-0000' });
  expect(material.candidates[0].normalizedValue).toEqual({ grade: '40Cr/GJB-0000' });
});

test('scopes an unstable native identity to its job so reviews cannot be inherited', () => {
  const ids = (jobId, folder = nativeRecognition(nativeModelFixture())) => {
    const result = catpartResultFixture();
    return manufacturingRequirements(result, { revision: 0, features: result.features, ignored: [] }, folder, jobId);
  };
  // 稳定身份（标注集/标注名）：换作业解析后要求 id 必须一致，已核对的结论才能沿用。
  const stable = ids('JOB-A').map(row => row.id);
  expect(stable).toContain('catia:标注集.1/尺寸.3');
  expect(ids('JOB-B').map(row => row.id)).toEqual(stable);

  // 序号身份（旧产物没有 nativeKey）：必须带作业作用域，换作业绝不能撞成同一个 id。
  const folder = nativeRecognition(nativeModelFixture());
  const ordinal = { ...folder, pmi: folder.pmi.map(row => {
    const copy = { ...row };
    delete copy.nativeId;
    delete copy.identityStability;
    return copy;
  }) };
  const a = ids('JOB-A', ordinal);
  const b = ids('JOB-B', ordinal).map(row => row.id);
  const scoped = a.filter(row => row.id.startsWith('catia:JOB-A/'));
  expect(scoped.length).toBeGreaterThan(0);
  expect(scoped.every(row => row.identityStability === 'ORDINAL')).toBe(true);
  expect(scoped.some(row => b.includes(row.id))).toBe(false);
});
test('keeps a geometric tolerance as tolerance with its read value', () => {
  const row = build().find(item => item.id === 'catia:标注集.1/同心度.1');
  expect(row).toMatchObject({ kind: 'tolerance', canonicalKind: 'geometric_tolerance' });
  expect(row.rawText).toContain('0.05');
  expect(row.candidates[0].recognizedFields).toMatchObject({ value: 0.05, unit: null });
  expect(row.candidates[0].normalizedValue).toBeUndefined();
});

function fusionFixture() {
  const result = catpartResultFixture();
  const native = nativeModelFixture();
  const dimension = native.pmi.annotations[0];
  native.pmi.annotations = Array.from({ length: 40 }, (_, index) => ({
    ...dimension, id: `native-${index}`, nativeKey: `part/annotation-${index}`, identityStability: 'STABLE',
  }));
  const rows = native.pmi.annotations.map(({ id, type }, index) => ({
    nativeId: id, nativeType: type, status: index < 37 ? 'CANDIDATE' : 'UNRESOLVED',
    confirmedGeometryIds: [], candidateGeometryIds: index < 37 ? ['F2'] : [], reasons: ['源特征作用域内有候选'],
  }));
  const entities = rows.map(row => ({
    nativeId: row.nativeId, nativeType: row.nativeType, type: 'DIMENSION', associationStatus: row.status,
    geometryFaces: row.confirmedGeometryIds, candidateGeometryFaces: row.candidateGeometryIds, semanticStatus: 'PARTIAL',
    dimensionType: 'DIAMETER', dimensionTypeStatus: 'HYPOTHESIS', dimensionHypotheses: ['DIAMETER'],
    unit: 'mm', unitStatus: 'INFERRED_BY_PART_PARAMETERS',
    tolerance: { status: 'UNREADABLE', readState: 'PARTIAL_FAILED', raw: { lower: 0 } },
    issues: ['TOLERANCE_UNREADABLE'],
  }));
  const folder = { ...nativeRecognition(native), nativePmiFusion: { associations: { rows }, semantic: { entities } } };
  return { result, folder, rows, entities };
}

test('all 40 native annotations enter review while 37 candidate links and unreadable fields stay separate from facts', () => {
  const { result, folder } = fusionFixture();
  const rows = manufacturingRequirements(result, result.review, folder, 'JOB-1')
    .filter(row => row.canonicalKind === 'dimensional_size');
  expect(rows).toHaveLength(40);
  expect(rows.filter(row => row.candidateGeometryIds?.length)).toHaveLength(37);
  expect(rows.every(row => row.status === 'pending' && row.scopeType === 'unresolved' && !row.faceIds.length)).toBe(true);
  expect(rows[0]).toMatchObject({
    confirmedGeometryIds: [], candidateGeometryIds: ['F2'], fusionAssociationStatus: 'CANDIDATE',
    nativeSemanticEvidence: { dimensionType: 'DIAMETER', dimensionTypeStatus: 'HYPOTHESIS',
      unitStatus: 'INFERRED_BY_PART_PARAMETERS', tolerance: { status: 'UNREADABLE' } },
  });
  expect(rows[0].candidates[0].recognizedFields).toMatchObject({ dimensionType: null, unit: null });
  expect(rows[0].normalizedValue).toBeNull();
  expect(rows[39].fusionAssociationStatus).toBe('UNRESOLVED');
  expect(rows[0].evidence.map(evidence => evidence.ref)).toEqual(['native-model.json', 'pmi-associations.json', 'semantic-model.json']);
});

test('uses only corroborated current confirmed geometry and does not reuse candidate or contradictory faces as scope', () => {
  const { result, folder, rows, entities } = fusionFixture();
  Object.assign(rows[0], { status: 'VERIFIED', confirmedGeometryIds: ['F1'], candidateGeometryIds: ['foreign-face', 'F2'] });
  Object.assign(entities[0], { associationStatus: 'VERIFIED', geometryFaces: ['F1'], candidateGeometryFaces: ['foreign-face', 'F2'] });
  Object.assign(rows[1], { status: 'CONFLICT', confirmedGeometryIds: ['F1'], candidateGeometryIds: ['F2'] });
  Object.assign(entities[1], { associationStatus: 'CONFLICT', geometryFaces: ['F1'], semanticStatus: 'CONFLICT' });
  Object.assign(rows[2], { status: 'VERIFIED', confirmedGeometryIds: ['F1'], candidateGeometryIds: [] });
  Object.assign(entities[2], { associationStatus: 'VERIFIED', geometryFaces: ['F2'] });
  const [known, conflict, mismatch] = manufacturingRequirements(result, result.review, folder, 'JOB-1');
  expect(known).toMatchObject({ status: 'pending', scopeType: 'face', confirmedGeometryIds: ['F1'], candidateGeometryIds: ['F2'], faceIds: ['F1'] });
  expect(conflict).toMatchObject({ conflict: true, status: 'pending', scopeType: 'unresolved', confirmedGeometryIds: [], candidateGeometryIds: ['F2'], faceIds: [] });
  expect(mismatch).toMatchObject({ conflict: true, scopeType: 'unresolved', confirmedGeometryIds: [], faceIds: [] });
  const user = { person: { id: 'TEST-USER', name: 'Test reviewer' } };
  const input = { requirementId: known.id, status: 'confirmed', value: '⌀15 mm', reason: '核对受控测试夹具',
    normalizedValue: { dimensionType: 'diameter', unit: 'mm', nominalValue: 15 } };
  expect(() => reviewManufacturingRequirement(result, result.review, user, input, folder, 'JOB-1')).toThrow(/适用范围/);
});

test('a candidate needs explicit review scope and a changed fusion parent invalidates the decision', () => {
  const { result, folder, rows, entities } = fusionFixture();
  const [row] = manufacturingRequirements(result, result.review, folder, 'JOB-1');
  const user = { person: { id: 'TEST-USER', name: 'Test reviewer' } };
  const input = { requirementId: row.id, status: 'confirmed', value: '⌀15 mm', reason: '核对受控测试夹具',
    normalizedValue: { dimensionType: 'diameter', unit: 'mm', nominalValue: 15 } };
  expect(() => reviewManufacturingRequirement(result, result.review, user, input, folder, 'JOB-1')).toThrow(/适用范围/);
  const review = reviewManufacturingRequirement(result, result.review, user, {
    ...input, target: { scopeType: 'face', faceIds: ['F2'], featureIds: [] },
  }, folder, 'JOB-1');
  const [reviewed] = manufacturingRequirements(result, review, folder, 'JOB-1');
  expect(reviewed).toMatchObject({ status: 'confirmed', faceIds: ['F2'], confirmedGeometryIds: [], candidateGeometryIds: ['F2'] });

  rows[0].candidateGeometryIds = ['F1'];
  entities[0].candidateGeometryFaces = ['F1'];
  const [stale] = manufacturingRequirements(result, review, folder, 'JOB-1');
  expect(stale).toMatchObject({ status: 'pending', evidenceChanged: true, faceIds: [], candidateGeometryIds: ['F1'] });
});

test('keeps a COM limits failure and a datum frame as reviewable unknown evidence', () => {
  const result = catpartResultFixture();
  const native = nativeModelFixture();
  native.pmi.annotations.push({ id: 'frame', type: 'FTA_ReferenceFrame', name: '基准系',
    fields: { reference_frame: { datums: ['B', 'A'] } } });
  const rows = manufacturingRequirements(result, result.review, nativeRecognition(native), 'JOB-1');
  const unreadable = rows.find(row => row.name === '尺寸.4');
  expect(unreadable.rawText).not.toContain('未注公差');
  expect(unreadable.candidates[0].recognizedFields.limits).toMatchObject({ specified: null });
  const frame = rows.find(row => row.name === '基准系');
  expect(frame).toMatchObject({ canonicalKind: 'datum', status: 'pending', systemRequired: true });
  expect(frame.candidates[0].recognizedFields.datumReferences).toEqual([{ label: 'B', order: 1 }, { label: 'A', order: 2 }]);
});

test('requires a reviewed datum when trusted GD&T evidence declares that a datum is required', () => {
  const result = catpartResultFixture();
  const native = nativeModelFixture();
  const { id, type } = native.pmi.annotations[4];
  const folder = { ...nativeRecognition(native), nativePmiFusion: {
    associations: { rows: [{ nativeId: id, nativeType: type, status: 'CANDIDATE', confirmedGeometryIds: [], candidateGeometryIds: ['F1'] }] },
    semantic: { entities: [{ nativeId: id, nativeType: type, type: 'GEOMETRIC_TOLERANCE', semanticStatus: 'PARTIAL',
      associationStatus: 'CANDIDATE', geometryFaces: [], candidateGeometryFaces: ['F1'],
      tolerance: { datum: { requirement: 'REQUIRED', status: 'UNREADABLE' } }, issues: ['DATUM_UNREADABLE'] }] },
  } };
  const row = manufacturingRequirements(result, result.review, folder, 'JOB-1').find(item => item.canonicalKind === 'geometric_tolerance');
  const user = { person: { id: 'TEST-USER', name: 'Test reviewer' } };
  const input = { requirementId: row.id, status: 'confirmed', value: '同心度 0.05 mm', reason: '核对受控测试夹具',
    target: { scopeType: 'face', faceIds: ['F1'], featureIds: [] },
    normalizedValue: { toleranceType: 'Concentricity', value: 0.05, unit: 'mm', datumReferences: [] } };
  expect(() => reviewManufacturingRequirement(result, result.review, user, input, folder, 'JOB-1')).toThrow(/基准/);
  const reviewed = reviewManufacturingRequirement(result, result.review, user, { ...input,
    normalizedValue: { ...input.normalizedValue, datumReferences: [{ label: 'B', order: 1 }, { label: 'A', order: 2 }] } },
  folder, 'JOB-1');
  expect(reviewed.requirementReviews[0].normalizedValue.datumReferences).toEqual([{ label: 'B', order: 1 }, { label: 'A', order: 2 }]);
});

test('keeps duplicate native names as distinct job-scoped requirements', () => {
  const result = catpartResultFixture();
  const native = nativeModelFixture();
  const [first] = native.pmi.annotations;
  native.pmi.annotations = [first, { ...first, id: 'second-annotation' }];
  const folder = nativeRecognition(native);
  const buildFor = jobId => manufacturingRequirements(result, result.review, folder, jobId)
    .filter(row => row.canonicalKind === 'dimensional_size');
  const a = buildFor('JOB-A');
  const b = buildFor('JOB-B');
  expect(new Set(a.map(row => row.id)).size).toBe(2);
  expect(a.every(row => row.id.startsWith('catia:JOB-A/') && row.identityStability === 'ORDINAL')).toBe(true);
  expect(b.every(row => row.id.startsWith('catia:JOB-B/'))).toBe(true);
});
