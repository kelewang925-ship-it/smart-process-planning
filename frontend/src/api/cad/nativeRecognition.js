// 把 CATIA 原生模型适配成审核页认识的识别文件夹结构。
// 只做格式映射，不改写语义：读到什么就保留什么，读不到保持 null。
// 不默认单位、不假设直径、不把特征级引用说成面级"确定"、不推断上下偏差。

const NATIVE_KINDS = {
  FTA_NonSemanticDimension: 'dimension',
  FTA_Dimension: 'dimension',
  FTA_Roughness: 'surface_roughness',
  FTA_DatumSimple: 'datum',
  FTA_ReferenceFrame: 'reference_frame',
  FTA_Text: 'text',
  FTA_FlagNote: 'text',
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

// 公差带与尺寸极限分开保存：
// - tolerance_zone 是标注的公差带数值（GD&T）；
// - dimension_limit.lower/upper 是尺寸标注自己带的上下限字段。
// 原生没有给出"偏差/绝对极限"的语义声明，这里不做转换，只把原始字段交给审核人判断。
function toTolerance(fields) {
  const zone = fields?.tolerance_zone;
  const limit = fields?.dimension_limit;
  const zoneValue = precise(zone?.value);
  return {
    value: Number.isFinite(zoneValue) ? String(zoneValue) : null,
    unit: null,
    fit: null,
    upper: null,
    lower: null,
    // V5 can record false after a failed Limits call. The semantic model carries the read status.
    unspecified: limit?.limitsSpecified === true ? false : null,
  };
}

function toLimits(fields) {
  const limit = fields?.dimension_limit;
  if (!limit) return null;
  return {
    lower: precise(limit.lower),
    upper: precise(limit.upper),
    specified: limit.limitsSpecified === true,
    modifier: limit.modifier ?? null,
  };
}

function toPmiRow(annotation, index) {
  const fields = annotation.fields ?? {};
  const limit = fields.dimension_limit;
  const zone = fields.tolerance_zone;
  const roughness = fields.roughness;
  const kind = NATIVE_KINDS[annotation.type] ?? 'tolerance';
  const value = precise(limit?.nominalValue) ?? precise(zone?.value) ?? firstNumber(roughness?.fields);
  const refs = annotation.geometryRefs ?? [];
  // 业务身份（nativeId）来自"标注集/标注名"，与展示序号（N-001）分离：
  // 序号只用于界面排序，不能当作业内的标识符。旧产物没有 nativeKey 时按同样规则补出来。
  const nativeKey = annotation.nativeKey
    ?? (annotation.name ? `${annotation.annotationSet ?? 'SET'}/${annotation.name}` : null);
  return {
    id: `N-${String(index + 1).padStart(3, '0')}`,
    sourceAnnotationId: annotation.id ?? null,
    ordinal: index + 1,
    nativeId: nativeKey ?? annotation.id,
    identityStability: annotation.identityStability ?? (nativeKey ? 'STABLE' : 'ORDINAL'),
    name: annotation.name ?? annotation.id,
    kind,
    type: annotation.type,
    typeLabel: NATIVE_TYPE_LABELS[annotation.type] ?? annotation.type,
    text: fields.text?.text ?? annotation.name ?? annotation.id,
    value,
    // 原生没有给出单位与尺寸分类，保持 null，由审核人按原始图纸确认。
    unit: null,
    dimensionType: null,
    is_diameter: null,
    limits: toLimits(fields),
    tolerance: toTolerance(fields),
    tps_status: annotation.tpsStatus ?? null,
    representation: annotation.representation ?? null,
    prefix_suffix: roughness?.fields?.length ? roughness.fields.join('') : null,
    datum_label: fields.datum_simple?.label ?? null,
    associated_feature_ids: [...new Set(refs
      .map(ref => (ref.body && ref.feature ? `${ref.body}/${ref.feature}` : null)).filter(Boolean))],
    geometry_refs: refs,
    source: annotation.annotationSet ? `${annotation.annotationSet}.Annotations` : 'CATIA_COM',
    readability: 'metadata_only',
    // 原生引用只到设计特征级（如"零件几何体/旋转体.1"），不是面级证据。
    geometry_link: refs.length ? '特征级引用' : '未确定',
    native_fields: annotation.fields ?? null,
  };
}

function toRequirements(native) {
  const material = native.designData?.material ?? {};
  const notes = [...(material.specialInspection ?? [])];
  return {
    ...((material.grade || material.type) && { material: {
      grade: material.grade ?? null, type: material.type ?? null, source: 'CATIA_parameter',
    } }),
    heat_treatments: (material.heatTreatment ?? []).map(text => ({ text, source: 'CATIA_parameter' })),
    surface_treatments: (material.surfaceTreatment ?? []).map(text => ({ text, source: 'CATIA_parameter' })),
    technical_notes: notes.map(text => ({ text, source: 'CATIA_parameter' })),
  };
}

function uniquePmiRows(annotations) {
  const rows = annotations.map(toPmiRow);
  const counts = new Map();
  for (const row of rows) counts.set(row.nativeId, (counts.get(row.nativeId) ?? 0) + 1);
  return rows.map(row => counts.get(row.nativeId) > 1
    ? { ...row, nativeId: row.id, identityStability: 'ORDINAL' } : row);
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
    environment: native.environment ?? null,
    counts: native.pmi?.counts ?? null,
    originalSha256: native.source?.sha256 ?? null,
    features: bodies.flatMap(body => (body.shapes ?? []).map(shape => ({
      id: `${body.name}/${shape.name}`,
      name: shape.name,
      kind: shape.kind ?? 'shape',
      sketch: shape.sketch ?? null,
    }))),
    pmi: uniquePmiRows(native.pmi?.annotations ?? []),
    profile: { usable: false, segments: [] },
    requirements: toRequirements(native),
    diagnostics: native.issues ?? [],
  };
}
