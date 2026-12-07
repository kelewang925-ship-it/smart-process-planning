// @vitest-environment node
import { expect, it } from 'vitest';
import { nativeRecognition } from './nativeRecognition.js';

const native = {
  schemaVersion: 'catia-native/v1',
  features: { name: 'A092-0003活塞杆' },
  designData: {
    attributes: { attributes: { 零组件代号: 'A092-0003', 零组件名称: '活塞杆' } },
    featureTree: { bodies: [{ name: 'PartBody', shapes: [{ name: '旋转体.1', kind: 'solid', sketch: '草图.1' }] }] },
    material: { type: 'Steel', grade: '1Cr11Ni2W2MoV', heatTreatment: ['HRC35~44'], specialInspection: ['磁力探伤'] },
  },
  pmi: { annotations: [
    { id: 'Anno-1', type: 'FTA_NonSemanticDimension', name: 'Φ40f7',
      fields: { dimension_limit: { nominalValue: 40, limitsSpecified: true } }, geometryRefs: [{ body: 'PartBody', feature: '旋转体.1' }] },
    { id: 'Anno-2', type: 'FTA_Roughness', name: 'Ra 0.8', fields: { roughness: { fields: ['0.8'] } } },
    { id: 'Anno-3', type: 'FTA_Concentricity', name: '同轴度 0.03',
      fields: { tolerance_zone: { value: 0.030000000000000002 } } },
    { id: 'Anno-4', type: 'FTA_Text', name: '按HB5013', fields: { text: { text: '热处理按HB5013-1996' } } },
  ] },
};

it('maps native PMI into the recognition folder contract without inventing values', () => {
  const folder = nativeRecognition(native);
  expect(folder.schemaVersion).toBe('CATIA_COM_NATIVE');
  expect(folder.partNumber).toBe('A092-0003');
  expect(folder.partName).toBe('活塞杆');
  expect(folder.features).toEqual([{ id: 'PartBody/旋转体.1', name: '旋转体.1', kind: 'solid', sketch: '草图.1' }]);
  expect(folder.pmi.map(row => row.kind)).toEqual(['dimension', 'surface_roughness', 'tolerance', 'text']);
  expect(folder.pmi[0]).toMatchObject({ id: 'N-001', nativeId: 'Anno-1', value: 40, unit: 'mm',
    associated_feature_ids: ['PartBody/旋转体.1'], geometry_link: '确定' });
  // 带浮点噪声的公差按 12 位有效数字归一，不编造上下偏差
  expect(folder.pmi[2].tolerance).toMatchObject({ value: '0.03 mm', upper: null, lower: null, fit: null });
  // 粗糙度只读原始数值，参数名未开放时不标注 Ra/Rz
  expect(folder.pmi[1].prefix_suffix).toBe('0.8');
  expect(folder.pmi[1].value).toBe(0.8);
  expect(folder.pmi[1].unit).toBe(undefined);
  expect(folder.requirements).toMatchObject({
    material: { name: 'Steel', source: 'CATIA_parameter' },
    heat_treatments: [{ text: 'HRC35~44' }],
    technical_notes: [{ text: '1Cr11Ni2W2MoV' }, { text: '磁力探伤' }],
  });
});

it('still exposes the folder when the part has no annotations', () => {
  const folder = nativeRecognition({ ...native, pmi: { annotations: [] } });
  expect(folder.pmi).toEqual([]);
  expect(folder.features).toHaveLength(1);
  expect(nativeRecognition(null)).toBe(null);
});
