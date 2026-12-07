// 把 CATIA 原生模型适配成审核页认识的识别文件夹结构。
// 只做格式映射，不改写语义：没有上下偏差就不填，参数名不开放就不猜 Ra/Rz。

const NATIVE_KINDS = {
  FTA_NonSemanticDimension: 'dimension',
  FTA_Roughness: 'surface_roughness',
  FTA_DatumSimple: 'datum',
  FTA_ReferenceFrame: 'reference_frame',
  FTA_Text: 'text',
};

// CATIA FTA 类型的中文名，界面直接展示，不做二次推断。
const NATIVE_TYPE_LABELS = {
  FTA_NonSemanticDimension: '尺寸',
  FTA_Roughness: '表面粗糙度',
  FTA_Text: '文本注释',
  FTA_DatumSimple: '基准',
  FTA_ReferenceFrame: '基准系',
  FTA_Concentricity: '同轴度',
  FTA_CircularRunOut: '圆跳动',
  FTA_TotalRunOut: '全跳动',
  FTA_Circularity: '圆度',
  FTA_Cylindricity: '圆柱度',
  FTA_Straightness: '直线度',
  FTA_Flatness: '平面度',
  FTA_Parallelism: '平行度',
  FTA_Perpendicularity: '垂直度',
  FTA_Angularity: '倾斜度',
  FTA_Position: '位置度',
  FTA_Symmetry: '对称度',
  FTA_ProfileOfLine: '线轮廓度',
  FTA_ProfileOfSurface: '面轮廓度',
  FTA_Dimension: '语义尺寸',
};

// COM 返回的双精度带浮点噪声（0.030000000000000002），按 12 位有效数字归一。
const precise = value => (Number.isFinite(value) ? Number(value.toPrecision(12)) : null);

function firstNumber(value) {
  const text = Array.isArray(value) ? value[0] : value;
  const number = typeof text === 'number' ? text : Number.parseFloat(text);
  return precise(number);
}

function toTolerance(fields) {
  const zone = fields?.tolerance_zone;
  const limit = fields?.dimension_limit;
  const zoneValue = precise(zone?.value);
  return {
    value: Number.isFinite(zoneValue) ? `${zoneValue} mm` : null,
    fit: null,
    upper: null,
    lower: null,
    unspecified: limit ? !limit.limitsSpecified : true,
  };
}

function toPmiRow(annotation, index) {
  const fields = annotation.fields ?? {};
  const limit = fields.dimension_limit;
  const zone = fields.tolerance_zone;
  const roughness = fields.roughness;
  const kind = NATIVE_KINDS[annotation.type] ?? 'tolerance';
  const value = precise(limit?.nominalValue) ?? precise(zone?.value) ?? firstNumber(roughness?.fields);
  return {
    id: `N-${String(index + 1).padStart(3, '0')}`,
    nativeId: annotation.id,
    name: annotation.name ?? annotation.id,
    kind,
    type: annotation.type,
    typeLabel: NATIVE_TYPE_LABELS[annotation.type] ?? annotation.type,
    text: fields.text?.text ?? annotation.name ?? annotation.id,
    value,
    unit: kind === 'dimension' ? 'mm' : undefined,
    tolerance: toTolerance(fields),
    prefix_suffix: roughness?.fields?.length ? roughness.fields.join('') : null,
    associated_feature_ids: [...new Set((annotation.geometryRefs ?? [])
      .map(ref => (ref.body && ref.feature ? `${ref.body}/${ref.feature}` : null)).filter(Boolean))],
    source: annotation.annotationSet ? `${annotation.annotationSet}.Annotations` : 'CATIA_COM',
    readability: 'metadata_only',
    geometry_link: annotation.geometryRefs?.length ? '确定' : '未确定',
    is_diameter: false,
  };
}

function toRequirements(native) {
  const material = native.designData?.material ?? {};
  const notes = [
    ...(material.grade ? [material.grade] : []),
    ...(material.specialInspection ?? []),
  ];
  return {
    ...(material.type && { material: { name: material.type, source: 'CATIA_parameter' } }),
    heat_treatments: (material.heatTreatment ?? []).map(text => ({ text, source: 'CATIA_parameter' })),
    surface_treatments: (material.surfaceTreatment ?? []).map(text => ({ text, source: 'CATIA_parameter' })),
    technical_notes: notes.map(text => ({ text, source: 'CATIA_parameter' })),
  };
}

export function nativeRecognition(native) {
  if (!native) return null;
  const attributes = native.designData?.attributes?.attributes ?? {};
  const bodies = native.designData?.featureTree?.bodies ?? [];
  return {
    partNumber: attributes['零组件代号'] ?? attributes['零件编号'] ?? null,
    partName: attributes['零组件名称'] ?? native.features?.name ?? null,
    schemaVersion: 'CATIA_COM_NATIVE',
    source: 'CATIA_COM',
    features: bodies.flatMap(body => (body.shapes ?? []).map(shape => ({
      id: `${body.name}/${shape.name}`,
      name: shape.name,
      kind: shape.kind ?? 'shape',
      sketch: shape.sketch ?? null,
    }))),
    pmi: (native.pmi?.annotations ?? []).map(toPmiRow),
    profile: { usable: false, segments: [] },
    requirements: toRequirements(native),
    diagnostics: [],
  };
}
