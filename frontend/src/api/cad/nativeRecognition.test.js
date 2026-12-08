// @vitest-environment node
import { expect, it } from 'vitest';
import { nativeRecognition } from './nativeRecognition.js';
import { nativeModelFixture } from '../../../tests/fixtures/nativeModel.js';

// 原生字段逐项对照：读到什么就保留什么，读不到的不补齐。
it('keeps every native PMI field that CATIA actually returned', () => {
  const folder = nativeRecognition(nativeModelFixture());
  expect(folder.schemaVersion).toBe('CATIA_COM_NATIVE');
  expect(folder.partNumber).toBe('DEMO-001');
  expect(folder.partName).toBe('示例轴');
  expect(folder.features).toEqual([{ id: 'PartBody/旋转体.1', name: '旋转体.1', kind: 'solid', sketch: '草图.1' }]);
  // FTA_Dimension 必须落成尺寸，不能退化成形位公差。
  expect(folder.pmi.map(row => row.kind)).toEqual(['dimension', 'dimension', 'dimension', 'surface_roughness',
    'tolerance', 'datum', 'text']);

  // 已读的上下限必须原样保留；单位与尺寸分类没有读到时保持 null，不默认 mm、不假设直径。
  expect(folder.pmi[0]).toMatchObject({
    id: 'N-001', nativeId: '标注集.1/尺寸.3', identityStability: 'STABLE', ordinal: 1, value: 15, unit: null, dimensionType: null, is_diameter: null,
    limits: { lower: 0, upper: 0.14, specified: true }, tps_status: '确定', representation: 'nonSemantic',
    geometry_link: '特征级引用', associated_feature_ids: ['零件几何体/旋转体.1'],
  });
  expect(folder.pmi[0].tolerance).toMatchObject({ upper: null, lower: null, unspecified: false });
  // 原始字段原样留档，二次转换不得丢失。
  expect(folder.pmi[0].native_fields.dimension_limit).toMatchObject({ nominalValue: 15, lower: 0, upper: 0.14 });
  expect(folder.pmi[1].limits).toMatchObject({ specified: false });

  // 公差带数值按 12 位有效数字归一，但不伪造单位。
  expect(folder.pmi[4].tolerance).toMatchObject({ value: '0.05', unit: null, upper: null, lower: null, fit: null });
  // 粗糙度只读原始数值，参数名未开放时不标注 Ra/Rz。
  expect(folder.pmi[3].prefix_suffix).toBe('1.6');
  expect(folder.pmi[3].value).toBe(1.6);
  expect(folder.pmi[3].unit).toBe(null);
  // 基准代号必须保留。
  expect(folder.pmi[5]).toMatchObject({ kind: 'datum', datum_label: 'A' });
});

it('keeps the material grade as material and does not fabricate units or links', () => {
  const folder = nativeRecognition(nativeModelFixture());
  expect(folder.requirements).toMatchObject({
    material: { grade: '40Cr/GJB-0000', type: 'Steel', source: 'CATIA_parameter' },
    heat_treatments: [{ text: 'HRC35~44' }],
    surface_treatments: [{ text: '镀铬 0.03～0.05' }],
    // 牌号已经在 material 字段里，不得重复塞进技术说明。
    technical_notes: [{ text: '磁力探伤' }],
  });
  const noRefs = nativeRecognition({ ...nativeModelFixture(), pmi: { annotations: [{ id: 'a1', type: 'FTA_Text',
    fields: { text: { text: 'x' } } }] } });
  expect(noRefs.pmi[0].geometry_link).toBe('未确定');
});

it('still exposes the folder when the part has no annotations', () => {
  const folder = nativeRecognition({ ...nativeModelFixture(), pmi: { annotations: [] } });
  expect(folder.pmi).toEqual([]);
  expect(folder.features).toHaveLength(1);
  expect(nativeRecognition(null)).toBe(null);
});
