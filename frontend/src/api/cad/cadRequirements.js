import { activeCadFeatures, isManufacturingFeature } from './manufacturingFeatures.js';
import { exactStepPmiFaceIds, stepPmiKind } from '../../features/cad-analysis/stepPmiSummary.js';
import { canonicalJson, MANUFACTURING_KINDS, MANUFACTURING_KIND_LABELS, reviewedTextValue, stepManufacturingValue, validManufacturingValue } from './manufacturingValues.js';
import { nativePmiFusionEvidence } from './cadNativePmiFusion.js';

export const requirementLabels = { tolerance: '公差', roughness: '粗糙度', dimension: '尺寸', datum: '基准', other: '其他制造要求' };
// 原生证据来源：CATIA_COM（8710 现场采集）与 CATIA_FOLDER（旧识别包）字段结构不同，
// 但都属于"CATIA 原生读数"，界面与必核规则要按同一族处理，不能只看 'CATIA'。
export const isCatiaSource = source => source === 'CATIA_COM' || source === 'CATIA_FOLDER' || source === 'CATIA';
export const manualKinds = ['tolerance', 'roughness'];
const canonicalKinds = { tolerance: 'geometric_tolerance', roughness: 'surface_roughness', dimension: 'dimensional_size', datum: 'datum', other: 'other' };
const systemKinds = new Set(['dimensional_size', 'geometric_tolerance', 'surface_roughness', 'datum', 'thread',
  'material', 'heat_treatment', 'surface_treatment', 'general_tolerance', 'general_roughness']);
export const sourceRequirementIsMandatory = (source, kind) => source !== 'manual' && systemKinds.has(kind);
const idList = value => [...new Set(Array.isArray(value) ? value : [])].sort();

export function manualRequirement(feature, kind, enteredValue = feature.requirements?.[kind] ?? null) {
  return { id: ['feature', feature.id, kind].join(':'), kind, canonicalKind: canonicalKinds[kind],
    name: [feature.name ?? feature.id, requirementLabels[kind]].join(' · '), source: 'manual', scopeType: 'feature',
    faceIds: feature.faceIds ?? [], featureIds: [feature.id], enteredValue,
    evidence: [{ source: 'manual', ref: feature.id, raw: enteredValue }] };
}

function stepRequirements(result, features, review, jobId) {
  const recognition = new Map([...(result.pmi?.recognition ?? []), ...(review?.pmiRecognition ?? [])]
    .filter(item => jobId && item.sourceJobId === jobId && result.pmi?.stepSha256 && item.stepSha256 === result.pmi.stepSha256)
    .map(item => [item.annotationId, item]));
  return (result.pmi?.annotations ?? []).map(row => {
    const faceIds = exactStepPmiFaceIds({ ...row, references: row.references ?? [] });
    const exact = faceIds.length > 0 && (row.references ?? []).every(ref => ref.mappingStatus === 'exact');
    const kind = row.annotationType === 'dimension' && !row.dimension ? 'dimension' : stepPmiKind(row);
    const [canonicalKind, normalizedValue] = stepManufacturingValue(row);
    const { polylines, ...presentation } = row.presentation ?? {};
    const attempt = recognition.get(row.annotationId);
    return { id: row.annotationId, kind, canonicalKind: canonicalKind ?? canonicalKinds[kind],
      name: presentation.name ?? row.semanticName ?? requirementLabels[kind],
      source: 'STEP', faceIds, featureIds: features.filter(feature => feature.faceIds?.some(id => faceIds.includes(id))).map(feature => feature.id),
      scopeType: exact ? 'face' : 'unresolved', recognitionStatus: row.parseStatus ?? 'unknown',
      rawText: presentation.name ?? row.semanticName ?? null,
      evidence: [{ source: 'STEP', annotationId: row.annotationId, ref: row.annotationId,
        raw: { ...row, presentation, ...(polylines && { polylineCount: polylines.length }) } },
      ...(attempt ? [{ source: 'GRAPHIC_PMI', annotationId: row.annotationId, ref: attempt.attemptId, raw: attempt }] : [])],
      ...(attempt && { recognition: { ocrStatus: attempt.ocrStatus, ocrIssue: attempt.ocrIssue, projectionStatus: attempt.projection?.status,
        aiStatus: attempt.ai.status, selectedText: attempt.selectedText, texts: attempt.texts.map(({ text, source }) => ({ text, source })) } }),
      candidates: normalizedValue ? [{ candidateId: row.annotationId + ':native', kind: canonicalKind, normalizedValue,
        recognitionMethod: 'STEP_NATIVE', status: 'pending' }] : [] };
  });
}

// 原生标注的显示文本：只用读到的字段拼，读不到就不写。
function catiaAnnotationText(row, kind, source = 'CATIA_COM') {
  if (kind === 'dimension') {
    const value = row.value != null ? String(row.value) : null;
    if (source === 'CATIA_FOLDER') {
      // 识别包给的是 tolerance.upper/lower 原始字段，没有声明是偏差还是绝对极限，
      // 这里只按原样列出，不替图纸下"上限/下限"的结论。
      const t = row.tolerance ?? {};
      return [value, t.fit, t.unspecified === true
        ? `未注公差${t.fallback_standard ? `（${t.fallback_standard}）` : ''}`
        : [t.lower, t.upper].some(Number.isFinite) ? `公差 ${t.lower ?? '—'}～${t.upper ?? '—'}` : null,
      ].filter(Boolean).join(' · ') || null;
    }
    const limits = row.limits;
    const suffix = limits?.specified
      ? `公差原始字段 upper=${limits.upper ?? '—'} / lower=${limits.lower ?? '—'}`
      : row.tolerance?.unspecified === true ? '未注公差' : null;
    return [value, suffix].filter(Boolean).join(' · ') || null;
  }
  if (kind === 'roughness') return row.prefix_suffix ?? (Number.isFinite(row.value) ? String(row.value) : null);
  if (kind === 'tolerance') return row.tolerance?.value ?? (Number.isFinite(row.tolerance?.upper) ? String(row.tolerance.upper) : null);
  if (kind === 'datum') return row.datum_label ?? row.name ?? null;
  return row.text ?? row.name ?? null;
}

// 旧识别包（CATIA_FOLDER）的结构化读数：字段名与 COM 采集不同，仍按原值保留。
// 单位、尺寸类别、偏差语义识别包没有声明，一律留 null，交给审核人核对原图。
function folderAnnotationValues(row, kind, canonicalKind) {
  const tolerance = row.tolerance ?? {};
  if (canonicalKind === 'dimensional_size') {
    return [{ nominalValue: row.value ?? null, unit: null, dimensionType: null,
      toleranceRaw: { mode: tolerance.mode ?? null, type: tolerance.type ?? null, fit: tolerance.fit ?? null,
        upper: tolerance.upper ?? null, lower: tolerance.lower ?? null,
        unspecified: tolerance.unspecified ?? null, fallbackStandard: tolerance.fallback_standard ?? null } }, null];
  }
  if (canonicalKind === 'geometric_tolerance') {
    const magnitude = Number.isFinite(tolerance.upper) ? tolerance.upper : row.value ?? null;
    return [{ toleranceType: tolerance.type ?? null, value: magnitude, unit: null,
      conditionsRaw: { fit: tolerance.fit ?? null, unspecified: tolerance.unspecified ?? null,
        fallbackStandard: tolerance.fallback_standard ?? null },
      datumReferences: row.datum_labels ?? null }, null];
  }
  if (canonicalKind === 'surface_roughness') {
    const value = reviewedTextValue(canonicalKind, row.prefix_suffix ?? '');
    return [{ parameter: value?.parameter ?? null, value: value?.value ?? row.value ?? null, unit: value?.unit ?? null }, value];
  }
  if (canonicalKind === 'datum') return [{ label: row.datum_label ?? row.name ?? null }, null];
  return [null, null];
}

// 原生候选：保留读到的字段，只有字段本身满足结构化契约时才给出 normalizedValue。
// 候选一律 pending，采纳与绑定必须由审核人完成。
function nativeCandidate(row, canonicalKind, fields, normalizedValue = null, method = 'CATIA_NATIVE') {
  return { candidateId: `catia:${row.nativeId ?? row.id}:source`, kind: canonicalKind, recognizedFields: fields,
    ...(normalizedValue && { normalizedValue }), recognitionMethod: method, status: 'pending' };
}

function nativeAnnotationValues(row, kind, canonicalKind) {
  if (canonicalKind === 'dimensional_size') {
    const limits = row.limits && { ...row.limits, specified: row.limits.specified ? true : null };
    const fields = { nominalValue: row.value ?? null, unit: row.unit ?? null,
      dimensionType: row.dimensionType ?? null, ...(limits && { limits }) };
    return [fields, validManufacturingValue(canonicalKind, fields) ? fields : null];
  }
  if (canonicalKind === 'geometric_tolerance') {
    return [{ toleranceType: null, value: row.value ?? null, unit: row.unit ?? null }, null];
  }
  if (canonicalKind === 'surface_roughness') {
    // 参数名（Ra/Rz）没读到就保持未知，不按默认 Ra 解析。
    const value = reviewedTextValue(canonicalKind, row.prefix_suffix ?? '');
    return [{ parameter: value?.parameter ?? null, value: value?.value ?? row.value ?? null, unit: value?.unit ?? null }, value];
  }
  if (canonicalKind === 'datum') {
    const datums = row.native_fields?.reference_frame?.datums;
    return [{ label: row.datum_label ?? null, ...(Array.isArray(datums) && { datumReferences: datums
      .map((label, index) => ({ label, order: index + 1 })).filter(ref => ref.label) }) }, null];
  }
  return [null, null];
}

// 原生证据有两种历史形态，字段集合并不相同：
// - CATIA_COM：8710 服务现场采集的 native-model.json（fields.* 结构）；
// - CATIA_FOLDER：旧识别包 recognition-original/pmi.json（tolerance/placement 结构）。
// 两者都不能套用对方的字段名，否则会把"没读到"写成"没有"，或把旧包冒充成 COM 采集。
function catiaOrigin(folder) {
  if (!folder) return null;
  const com = folder.source === 'CATIA_COM' || folder.schemaVersion === 'CATIA_COM_NATIVE';
  return com ? { source: 'CATIA_COM', ref: 'native-model.json' }
    : { source: 'CATIA_FOLDER', ref: 'pmi.json' };
}

// 身份稳定性的门禁：只有"标注集/标注名"级身份可以跨作业沿用审核结论。
// 旧产物没有 nativeKey 时身份退化为数组序号（N-001 式），换一次解析就可能指到别的标注，
// 因此这类要求必须带作业作用域，绝不能和新作业里同序号的要求撞成同一个 id。
function catiaRequirementId(row, scope, origin) {
  // nativeId 是"标注集/标注名"级业务身份；PMI001 是旧包自带编号。两者都比展示序号稳定。
  const identity = row.nativeId ?? row.id;
  return identityStabilityOf(row, origin) === 'STABLE'
    ? 'catia:' + identity
    : 'catia:' + [scope ?? 'unscoped', identity].join('/');
}

function identityStabilityOf(row, origin) {
  // 旧识别包是带校验和的不可变产物，包内自带编号本身就是稳定身份；
  // COM 现场采集只有"标注集/标注名"能跨作业复用，序号不算。
  // 缺字段一律按"不稳定"处理：宁可让审核重新确认，也不要错误继承上一次的结论。
  if (origin?.source === 'CATIA_FOLDER') return row.id ? 'STABLE' : 'ORDINAL';
  return row.identityStability === 'STABLE' && row.nativeId ? 'STABLE' : 'ORDINAL';
}

const fusionKinds = { DIMENSION: 'dimension', GEOMETRIC_TOLERANCE: 'tolerance',
  SURFACE_ROUGHNESS: 'roughness', DATUM: 'datum', DATUM_SYSTEM: 'datum', TEXT_NOTE: 'text' };

function catiaRequirements(folder, jobId, geometry) {
  const origin = catiaOrigin(folder);
  if (!origin) return [];
  const fusionFor = nativePmiFusionEvidence(folder.nativePmiFusion, geometry);
  const annotations = (folder?.pmi ?? []).filter(row => row.id).map(({ sourceAnnotationId, ...row }) => {
    const { evidence: fusionEvidence = [], ...fusion } = (origin.source === 'CATIA_COM'
      ? fusionFor(sourceAnnotationId, row.type) : null) ?? {};
    const kind = fusionKinds[fusion.nativeSemanticEvidence?.type] ?? (
      row.kind === 'surface_roughness' ? 'roughness' : row.kind === 'reference_frame' ? 'datum'
        : ['dimension', 'datum', 'text'].includes(row.kind) ? row.kind
          : row.tolerance?.value || row.tolerance?.type || Number.isFinite(row.tolerance?.upper) ? 'tolerance' : 'other');
    const canonicalKind = canonicalKinds[kind] ?? 'other';
    const [fields, normalizedValue] = origin.source === 'CATIA_COM'
      ? nativeAnnotationValues(row, kind, canonicalKind)
      : folderAnnotationValues(row, kind, canonicalKind);
    const semantic = origin.source === 'CATIA_COM' ? row.representation === 'semantic' : null;
    return { id: catiaRequirementId(row, jobId, origin), kind, canonicalKind, name: row.name ?? row.id,
      source: origin.source, ...fusion, faceIds: fusion.confirmedGeometryIds ?? [],
      featureIds: [], scopeType: fusion.confirmedGeometryIds?.length ? 'face' : 'unresolved',
      sourceFeatureIds: row.associated_feature_ids ?? [],
      identityStability: identityStabilityOf(row, origin),
      recognitionStatus: origin.source === 'CATIA_COM'
        ? semantic ? 'native_semantic' : 'native_non_semantic'
        : row.association_method ?? 'catia_folder_pmi',
      rawText: catiaAnnotationText(row, kind, origin.source),
      evidence: [{ source: origin.source, annotationId: row.nativeId ?? row.id, ref: origin.ref,
        method: origin.source === 'CATIA_COM'
          ? semantic ? 'NATIVE_SEMANTIC' : 'NATIVE_NON_SEMANTIC' : 'CATIA_FOLDER_PMI',
        identityStability: identityStabilityOf(row, origin),
        ...(origin.source === 'CATIA_COM' && folder?.originalSha256 && { originalSha256: folder.originalSha256 }),
        ...(origin.source === 'CATIA_FOLDER' && folder?.pluginVersion && { pluginVersion: folder.pluginVersion }),
        ...(origin.source === 'CATIA_FOLDER' && folder?.checksums?.pmi_json && { pmiSha256: folder.checksums.pmi_json }),
        raw: row }, ...fusionEvidence],
      candidates: fields ? [nativeCandidate(row, canonicalKind, fields, normalizedValue,
        origin.source === 'CATIA_COM' ? 'CATIA_NATIVE' : 'CATIA_FOLDER_PMI')] : [] };
  });
  const global = { material: 'material', heat_treatments: 'heat_treatment', surface_treatments: 'surface_treatment',
    technical_notes: 'technical_note', general_tolerance: 'general_tolerance', general_roughness: 'general_roughness' };
  return [...annotations, ...Object.entries(folder?.requirements ?? {}).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : value == null ? [] : [value]).map((raw, index) => {
      const canonicalKind = global[key] ?? 'other';
      // 只有真正读到牌号才生成材料候选；只有 type（如 Steel）不能当牌号。
      const grade = key === 'material' && typeof raw?.grade === 'string' && raw.grade.trim() ? raw.grade.trim() : null;
      const candidate = grade ? { candidateId: `catia:requirements:${key}:${index}:source`, kind: 'material',
        recognizedFields: { grade, ...(raw.type && { type: raw.type }) }, normalizedValue: { grade },
        recognitionMethod: origin.source === 'CATIA_COM' ? 'CATIA_PARAMETER' : 'CATIA_FOLDER_PARAMETER', status: 'pending' } : null;
      return { id: ['catia', 'requirements', key, index].join(':'), source: origin.source, kind: 'other', canonicalKind,
        name: global[key] ?? key, scopeType: 'part', faceIds: [], featureIds: [], recognitionStatus: 'native_parameter',
        rawText: raw?.grade ?? raw?.text ?? raw?.name ?? (typeof raw === 'string' ? raw : null),
        evidence: [{ source: origin.source, ref: origin.ref, key, index, raw }],
        ...(candidate && { candidates: [candidate] }) };
    }))];
}

// This is the integration boundary for job-scoped candidates produced by GPMI.
function addGraphicCandidates(rows, result, jobId) {
  const legacy = (result.pmi?.manufacturingCandidates ?? []).map(candidate => ({ candidate }));
  const recognized = rows.flatMap(row => row.evidence.filter(item => item.source === 'GRAPHIC_PMI')
    .flatMap(item => item.raw.candidates.map(candidate => ({ candidate, parentRow: row, attempt: item.raw }))));
  for (const { candidate, parentRow, attempt } of [...legacy, ...recognized]) {
    if (!candidate?.candidateId || !MANUFACTURING_KINDS.includes(candidate.kind)) continue;
    const sameEvidence = Boolean(result.pmi.stepSha256 && candidate.stepSha256 === result.pmi.stepSha256
      && jobId && candidate.sourceJobId === jobId);
    const parent = sameEvidence && rows.find(row => row.id === candidate.annotationId && row.source === 'STEP');
    const evidence = { source: 'GRAPHIC_PMI', annotationId: candidate.annotationId ?? null, ref: candidate.candidateId, raw: candidate };
    const pending = { ...candidate, status: 'pending', evidenceStatus: sameEvidence ? 'linked_to_job' : 'source_mismatch' };
    if (parent && (parent.canonicalKind === candidate.kind || parent.canonicalKind === 'other')) {
      if (parentRow && (parent !== parentRow || !candidate.evidenceIds?.length
        || !candidate.evidenceIds.every(id => attempt.texts.some(text => text.id === id)))) continue;
      parent.canonicalKind = candidate.kind;
      if (parent.kind === 'other') parent.kind = Object.keys(canonicalKinds).find(kind => canonicalKinds[kind] === candidate.kind) ?? 'other';
      parent.candidates.push(pending);
      if (!parentRow) parent.evidence.push(evidence);
    } else if (!parentRow) {
      rows.push({ id: 'gpmi:' + candidate.candidateId, kind: 'other', canonicalKind: candidate.kind, name: candidate.rawText ?? candidate.candidateId,
        source: 'GRAPHIC_PMI', scopeType: 'unresolved', faceIds: [], featureIds: [], rawText: candidate.rawText ?? null,
        candidates: [pending], evidence: [evidence] });
    }
  }
}

export function requirementTargetScope(binding, features) {
  return binding ? canonicalJson(binding.featureIds.map(id => {
    const row = features.find(feature => feature.id === id);
    return row ? [id, row.type, row.code ?? row.definition?.code, idList(row.faceIds), row.faceRoles] : [id, 'missing'];
  })) : null;
}

function conflictingCandidates(candidates) {
  return candidates.some((first, index) => candidates.slice(index + 1).some(second =>
    first.kind === second.kind && Object.entries(first.normalizedValue ?? first.recognizedFields ?? {}).some(([key, value]) =>
      ['dimensionType', 'nominalValue', 'unit', 'lowerDeviation', 'upperDeviation', 'lowerLimit', 'upperLimit',
        'fitDesignation', 'parameter', 'value', 'label', 'toleranceType', 'datumReferences', 'zoneShape', 'modifiers', 'frames'].includes(key)
      && value != null && (second.normalizedValue ?? second.recognizedFields)?.[key] != null
      && canonicalJson(value) !== canonicalJson((second.normalizedValue ?? second.recognizedFields)[key]))));
}

export function manufacturingRequirements(result, review, folder, jobId) {
  const features = activeCadFeatures(result, review).filter(row => isManufacturingFeature(row) && row.status !== 'rejected');
  const saved = new Map((review?.requirementReviews ?? []).map(row => [row.id, row]));
  const sourceRows = [...stepRequirements(result, features, review, jobId), ...catiaRequirements(folder, jobId, result.geometry)];
  addGraphicCandidates(sourceRows, result, jobId);
  const manual = features.flatMap(feature => manualKinds.map(kind => manualRequirement(feature, kind)))
    .filter(row => row.enteredValue || saved.has(row.id));
  return [...sourceRows, ...manual].map(row => {
    const audit = saved.get(row.id);
    const candidates = row.candidates ?? [];
    const sourceContext = { jobId: jobId ?? null, stepSha256: result.pmi?.stepSha256 ?? null,
      parserVersion: result.pmi?.parserVersion ?? null,
      // 原生证据身份：文件摘要 + 编号，跨作业/跨文件都不允许沿用旧审核结论。
      nativeSha256: row.source === 'CATIA_COM' ? folder?.originalSha256 ?? null : null,
      folderChecksums: row.source === 'CATIA_FOLDER' ? folder?.checksums ?? null : null };
    const sourceBinding = { featureIds: idList(row.featureIds) };
    const scopedContext = { ...sourceContext, featureScope: requirementTargetScope(sourceBinding, features) };
    const evidenceScope = requirementScope(row, scopedContext);
    const evidenceChanged = Boolean(audit && (audit.evidenceScope !== evidenceScope
      || audit.targetScope !== requirementTargetScope(audit.target, features) || audit.decisionScope !== decisionScope(audit)));
    const confirmed = audit && !evidenceChanged;
    const scope = confirmed && audit.target ? audit.target : { scopeType: row.scopeType, faceIds: idList(row.faceIds), featureIds: idList(row.featureIds) };
    const canonicalKind = confirmed ? audit.canonicalKind ?? row.canonicalKind : row.canonicalKind;
    const systemRequired = sourceRequirementIsMandatory(row.source, row.canonicalKind)
      || sourceRequirementIsMandatory(row.source, audit?.canonicalKind);
    const userRequired = audit?.userRequired ?? audit?.required ?? false;
    const scopedCandidates = candidates.filter(candidate => candidate.evidenceStatus !== 'source_mismatch');
    const hasConflict = Boolean(row.fusionConflict) || conflictingCandidates(scopedCandidates)
      || scopedCandidates.some(candidate => candidate.issues?.some(issue => typeof issue === 'string' && issue.endsWith('_CONFLICT')));
    const conflict = hasConflict && !(confirmed && audit.resolveConflict);
    return { ...row, ...scope, candidates, sourceContext, evidenceScope, conflict, hadConflict: hasConflict,
      status: confirmed && !conflict ? audit.status : 'pending',
      value: confirmed && !conflict ? audit.value : null, normalizedValue: confirmed && !conflict ? audit.normalizedValue ?? null : null,
      canonicalKind,
      reason: confirmed ? audit.reason : null, reviewer: confirmed ? audit.reviewer : null,
      reviewerId: confirmed ? audit.reviewerId : null, reviewedAt: confirmed ? audit.reviewedAt : null,
      review: audit ?? null, evidenceChanged, userRequired, systemRequired,
      required: userRequired || systemRequired, requiredReasons: [
        ...(systemRequired ? ['SOURCE_MANUFACTURING_ANNOTATION'] : []), ...(userRequired ? ['USER_REQUIRED'] : []),
      ] };
  });
}

export function requirementScope(row, sourceContext) {
  return canonicalJson([sourceContext, row.id, row.canonicalKind, row.scopeType, idList(row.faceIds), idList(row.featureIds),
    row.enteredValue ?? null, row.evidence, row.candidates ?? []]);
}

export function pmiCandidateDisplay(kind, value) {
  const unit = value.unit === 'um' ? 'μm' : value.unit === 'deg' ? '°' : value.unit;
  if (kind === 'dimensional_size') {
    const symbol = /diameter/i.test(value.dimensionType) ? '⌀' : /radius/i.test(value.dimensionType) ? 'R' : '';
    const signed = number => number == null ? '—' : `${number >= 0 ? '+' : ''}${number}`;
    const limits = value.lowerLimit ?? value.upperLimit;
    const magnitude = limits != null ? `${value.lowerLimit ?? '—'}～${value.upperLimit ?? '—'}` : value.nominalValue;
    if (magnitude == null) return '';
    const deviations = value.lowerDeviation != null || value.upperDeviation != null
      ? `(${signed(value.lowerDeviation)} / ${signed(value.upperDeviation)})` : null;
    return [`${symbol}${magnitude}`, value.fitDesignation, deviations, unit].filter(Boolean).join(' ');
  }
  const type = value.parameter ?? (kind === 'surface_roughness' && value.unit == null ? null : MANUFACTURING_KIND_LABELS[kind]);
  const references = Array.isArray(value.datumReferences) ? value.datumReferences.map(ref => ref?.label) : [];
  return [type, value.value, unit, value.label, ...references].filter(item => item != null).join(' ');
}

const recognitionSource = {
  STEP_NATIVE: 'STEP 原生', OCR: 'OCR', VECTOR_MATCH: 'SVG 矢量匹配', GPMI_RULE: '规则识别',
  AI_ASSISTED_RULE: 'AI 辅助规则', AI_SELECTED_TEXT: 'AI 辅助选读',
};

function pmiRecognitionReason(row, candidate) {
  const method = recognitionSource[candidate.recognitionMethod] ?? candidate.recognitionMethod ?? '图形识别';
  const sources = (row.evidence ?? []).filter(item => item.source === 'GRAPHIC_PMI')
    .flatMap(item => item.raw?.texts ?? [])
    .filter(item => candidate.evidenceIds?.includes(item.id))
    .map(item => ({ OCR: 'OCR', SOURCE_TEXT: '源标注文字' })[item.source?.toUpperCase()])
    .filter(Boolean);
  return '识别来源：' + [...new Set([...sources, method])].join(' + ');
}

export function pmiConfirmationCandidate(row, candidate) {
  if (!candidate?.candidateId || candidate.kind !== row.canonicalKind
    || candidate.evidenceStatus === 'source_mismatch'
    || !(candidate.recognitionMethod === 'STEP_NATIVE' || candidate.evidenceStatus === 'linked_to_job')) return null;
  const fields = candidate.normalizedValue ?? candidate.recognizedFields;
  const defaultMillimetres = row.source === 'STEP' && candidate.kind === 'dimensional_size' && candidate.adoptable !== false
    && fields?.unit == null && ['linear', 'diameter', 'radius'].includes(fields?.dimensionType)
    && validManufacturingValue(candidate.kind, { ...fields, unit: 'mm' });
  const normalizedValue = defaultMillimetres ? { ...fields, unit: 'mm' } : candidate.normalizedValue;
  const complete = validManufacturingValue(candidate.kind, normalizedValue);
  const structured = complete && candidate.adoptable !== false;
  const rawReading = !complete && candidate.evidenceStatus === 'linked_to_job'
    && [fields?.value, fields?.nominalValue, fields?.lowerLimit, fields?.upperLimit].some(Number.isFinite);
  if (!structured && !rawReading) return null;
  const displayValue = pmiCandidateDisplay(candidate.kind, structured ? normalizedValue : fields);
  const value = candidate.rawText?.trim() || displayValue;
  if (!value || value.length > 120) return null;
  const reason = pmiRecognitionReason(row, candidate) + (defaultMillimetres ? ' · 尺寸单位默认 mm' : '');
  return { candidateId: candidate.candidateId, value, displayValue: structured ? displayValue || value : value,
    structured, normalizedValue: structured ? normalizedValue : null, defaultMillimetres, reason };
}

export function stepPmiSuggestion(row) {
  if (row.source !== 'STEP' || row.conflict || row.hadConflict || row.evidenceChanged) return null;
  const candidates = (row.candidates ?? []).flatMap(candidate => {
    const reading = pmiConfirmationCandidate(row, candidate);
    return reading ? [{ candidate, reading }] : [];
  });
  const structured = candidates.filter(item => item.reading.structured);
  if (structured.length) {
    if (new Set(structured.map(({ reading }) => canonicalJson(reading.normalizedValue))).size !== 1) return null;
    return (structured.find(item => item.candidate.recognitionMethod === 'STEP_NATIVE')
      ?? structured.find(item => !item.reading.defaultMillimetres) ?? structured[0]).reading;
  }
  if (new Set(candidates.map(item => item.reading.value)).size === 1) return candidates[0].reading;
  return null;
}

export function stepPmiBatchPlan(requirements) {
  const pending = requirements.filter(row => row.source === 'STEP' && row.status === 'pending');
  const eligible = [];
  for (const row of pending) {
    if (!row.scopeType || row.scopeType === 'unresolved') continue;
    const reading = stepPmiSuggestion(row);
    if (reading) eligible.push({ row, ...reading });
  }
  return { eligible, pendingCount: pending.length - eligible.length };
}

export const decisionScope = row => canonicalJson([row.status, row.value, row.normalizedValue, row.canonicalKind, row.target,
  row.resolveConflict, row.reviewerId, row.reviewedAt, row.reason, row.candidateId, row.targetScope]);
