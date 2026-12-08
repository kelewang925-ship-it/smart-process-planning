// @vitest-environment node
// 原生证据进入制造要求时的字段映射：读到什么就映射什么，缺字段显式留白。
import { expect, test } from 'vitest';
import { manufacturingRequirements } from './cadRequirements.js';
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
