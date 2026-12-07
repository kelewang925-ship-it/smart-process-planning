// 原生模型测试夹具：结构与实机 CATIA V5R20 读取结果一致（字段名、层级、空值形态），
// 但零件号、材料牌号、标注文字均为脱敏示例值，不能作为实机验收证据。
// 结构来源：backend/target/catia-jobs/*/native-model.json（同一 A092-0003 的多次实机运行产物）。
export function nativeModelFixture() {
  const ref = (feature = '旋转体.1', element = '面') => ([{
    raw: `DEMO-001/零件几何体/${feature}/${element}`, part: 'DEMO-001', body: '零件几何体',
    feature, element, kind: 'label',
  }]);
  return {
    schemaVersion: 'catia-native/v1',
    environment: { catiaRelease: 20, python: '3.12.14', pycatia: '0.10.1', os: 'Windows-10' },
    document: { name: 'source.CATPart', isPartDocument: true },
    source: { path: 'D:/demo/DEMO-001.CATPart', sha256: 'f'.repeat(64), exists: true, openedByParser: true },
    features: {
      name: 'DEMO-001', fileName: 'DEMO-001.CATPart', parameterCount: 318,
      bodies: [{ name: 'PartBody', shapes: [{ name: '旋转体.1', kind: 'solid', sketch: '草图.1' }] }],
    },
    designData: {
      attributes: { attributes: { 零组件代号: 'DEMO-001', 零组件名称: '示例轴' } },
      featureTree: { shapeTotal: 1, bodies: [{ name: 'PartBody', shapes: [{ name: '旋转体.1', kind: 'solid', sketch: '草图.1' }] }] },
      material: {
        density: 7860, densityUnit: 'kg/m3', type: 'Steel', grade: '40Cr/GJB-0000',
        heatTreatment: ['HRC35~44'], surfaceTreatment: ['镀铬 0.03～0.05'], specialInspection: ['磁力探伤'],
      },
    },
    pmi: {
      counts: { annotationSets: 1, annotations: 7, semantic: 4, nonSemantic: 3, annotationsWithGeometryRefs: 7, geometryRefs: 9 },
      byType: {},
      annotationSets: [{ name: '标注集.1', count: 7 }],
      annotations: [
        // 1) 读到上下限的非语义尺寸（实机读到 dimension_limit.lower/upper + limitsSpecified=true）
        { id: '标注集.1:1', annotationSet: '标注集.1', index: 1, type: 'FTA_NonSemanticDimension',
          superType: 'FTA_NonSemantic', tpsStatus: '确定', representation: 'nonSemantic', name: '尺寸.3',
          fields: { dimension_limit: { nominalValue: 15, modifier: '未定义的', lower: 0, upper: 0.14, limitsSpecified: true } },
          geometryRefs: ref() },
        // 2) 未注公差尺寸
        { id: '标注集.1:2', annotationSet: '标注集.1', index: 2, type: 'FTA_NonSemanticDimension',
          superType: 'FTA_NonSemantic', tpsStatus: '确定', representation: 'nonSemantic', name: '尺寸.4',
          fields: { dimension_limit: { nominalValue: 40, modifier: '未定义的', limitsSpecified: false } },
          geometryRefs: ref() },
        // 3) 语义尺寸（FTA_Dimension，旧映射会落成 tolerance）
        { id: '标注集.1:3', annotationSet: '标注集.1', index: 3, type: 'FTA_Dimension',
          superType: 'FTA_Semantic', tpsStatus: '确定', representation: 'semantic', name: '直径.1',
          fields: { dimension_limit: { nominalValue: 40, modifier: '未定义的', lower: -0.025, upper: 0, limitsSpecified: true } },
          geometryRefs: ref() },
        // 4) 粗糙度：只读到数值，参数名未开放
        { id: '标注集.1:4', annotationSet: '标注集.1', index: 4, type: 'FTA_Roughness',
          superType: 'FTA_NonSemantic', tpsStatus: '确定', representation: 'semantic', name: '粗糙度.1',
          fields: { roughness: { fields: ['1.6'], applicability: 2, obtention: 1 } }, geometryRefs: ref() },
        // 5) 形位公差（读到公差带，未读到单位与基准）
        { id: '标注集.1:5', annotationSet: '标注集.1', index: 5, type: 'FTA_Concentricity',
          superType: 'FTA_Position', tpsStatus: '确定', representation: 'semantic', name: '同心度.1',
          fields: { tolerance_zone: { form: '圆柱定义包络体', value: 0.05 }, material_condition: { modifier: '无修改器' } },
          geometryRefs: ref() },
        // 6) 基准
        { id: '标注集.1:6', annotationSet: '标注集.1', index: 6, type: 'FTA_DatumSimple',
          superType: 'FTA_Datum', tpsStatus: '确定', representation: 'semantic', name: '简单基准.1',
          fields: { datum_simple: { label: 'A' } }, geometryRefs: ref() },
        // 7) 文本注释
        { id: '标注集.1:7', annotationSet: '标注集.1', index: 7, type: 'FTA_Text',
          superType: 'FTA_NonSemantic', tpsStatus: '确定', representation: 'nonSemantic', name: '文本.1',
          fields: { text: { text: 'R1抛光' } }, geometryRefs: ref('倒圆角.9') },
      ],
    },
    issues: [],
  };
}

// CATPart 作业的 result.json 最小结构：两个面、一条已确认加工特征，足以走通归档与推理。
export function catpartResultFixture({ jobId = 'JOB-1' } = {}) {
  const features = [{ id: 'M-1', type: 'external_cylinder', name: '外圆', faceIds: ['F1'], faceRoles: {},
    parameters: {}, status: 'confirmed', scope: 'part', source: 'geometry_rule' }];
  return {
    schemaVersion: 1, jobId, unit: 'mm', sizeMm: 120, volumeMm3: 1000,
    geometry: [{ id: 'F1', kind: 'cylinder', areaMm2: 500 }, { id: 'F2', kind: 'plane', areaMm2: 500 }],
    features, featureDefinitions: {}, topology: { edges: [] }, cavityConnectivity: {}, shaftProfile: null,
    pmi: { status: 'not_available', sourcePresence: 'absent', annotations: [], stepSha256: 'a'.repeat(64) },
    review: { revision: 0, features, ignored: [{ id: 'F2', reason: '非加工面' }] },
  };
}
