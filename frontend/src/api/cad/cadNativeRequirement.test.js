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
  const row = build().find(item => item.id === 'catia:N-001');
  expect(row).toMatchObject({ kind: 'dimension', canonicalKind: 'dimensional_size', source: 'CATIA',
    sourceFeatureIds: ['零件几何体/旋转体.1'], scopeType: 'unresolved' });
  expect(row.rawText).toContain('15');
  expect(row.evidence[0]).toMatchObject({ source: 'CATIA', annotationId: '标注集.1:1', ref: 'native-model.json' });
  // 已读的上下限进入候选字段，但单位未知前不得生成"可确认"的结构化值。
  const [candidate] = row.candidates;
  expect(candidate.normalizedValue).toBeUndefined();
  expect(candidate.recognizedFields).toMatchObject({ nominalValue: 15, unit: null, dimensionType: null,
    limits: { lower: 0, upper: 0.14, specified: true } });
});

test('maps roughness, datum and material as read', () => {
  const rows = build();
  const roughness = rows.find(row => row.id === 'catia:N-004');
  expect(roughness).toMatchObject({ canonicalKind: 'surface_roughness', rawText: '1.6' });
  // 参数名（Ra/Rz）未开放时保持未知，候选不得自带 Ra 或结构化值。
  expect(roughness.candidates[0].recognizedFields).toMatchObject({ parameter: null, value: 1.6, unit: null });
  expect(roughness.candidates[0].normalizedValue).toBeUndefined();

  const datum = rows.find(row => row.id === 'catia:N-006');
  expect(datum).toMatchObject({ canonicalKind: 'datum', rawText: 'A' });
  expect(datum.candidates[0].recognizedFields).toEqual({ label: 'A' });
  expect(datum.candidates[0].normalizedValue).toBeUndefined();

  const material = rows.find(row => row.id === 'catia:requirements:material:0');
  expect(material).toMatchObject({ canonicalKind: 'material', scopeType: 'part', rawText: '40Cr/GJB-0000' });
  expect(material.candidates[0].normalizedValue).toEqual({ grade: '40Cr/GJB-0000' });
});

test('keeps a geometric tolerance as tolerance with its read value', () => {
  const row = build().find(item => item.id === 'catia:N-005');
  expect(row).toMatchObject({ kind: 'tolerance', canonicalKind: 'geometric_tolerance' });
  expect(row.rawText).toContain('0.05');
  expect(row.candidates[0].recognizedFields).toMatchObject({ value: 0.05, unit: null });
  expect(row.candidates[0].normalizedValue).toBeUndefined();
});
