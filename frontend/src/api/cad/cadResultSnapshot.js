import { LocalApiError } from '../demoTransport.js';
import { activeCadFeatures, isManufacturingFeature } from './manufacturingFeatures.js';
import { decisionScope, manualKinds, manualRequirement, manufacturingRequirements, pmiConfirmationCandidate, requirementTargetScope, sourceRequirementIsMandatory, stepPmiBatchPlan, stepPmiSuggestion } from './cadRequirements.js';
import { assembleManufacturingModel } from './manufacturingModel.js';
import { MANUFACTURING_KINDS, reviewedTextValue, validManufacturingValue } from './manufacturingValues.js';

function explicitTarget(input, features, geometry) {
  const { scopeType, faceIds, featureIds } = input;
  if (!Array.isArray(faceIds) || !Array.isArray(featureIds)) return null;
  const faces = [...new Set(faceIds)].sort();
  const ids = [...new Set(featureIds)].sort();
  const selected = ids.map(id => features.find(feature => feature.id === id));
  if (faces.some(id => !geometry.some(face => face.id === id)) || selected.some(feature => !feature)) return null;
  const valid = { part: !faces.length && !ids.length, face: faces.length > 0,
    feature: ids.length === 1, multi_feature: ids.length > 1 };
  if (!Object.hasOwn(valid, scopeType) || !valid[scopeType]) return null;
  if (faces.length && selected.length) {
    const overlaps = feature => feature.faceIds?.some(id => faces.includes(id));
    if (!selected.every(overlaps)) return null;
    if (scopeType !== 'face' && !faces.every(id => selected.some(feature => feature.faceIds?.includes(id)))) return null;
  }
  return { scopeType, faceIds: faces, featureIds: ids };
}

export function reviewManufacturingRequirement(result, review, user, input, folder, jobId) {
  const { requirementId } = input;
  const features = activeCadFeatures(result, review).filter(row => isManufacturingFeature(row) && row.status !== 'rejected');
  let target = manufacturingRequirements(result, review, folder, jobId).find(row => row.id === requirementId);
  if (!target) {
    const row = features.flatMap(feature => manualKinds.map(kind => manualRequirement(feature, kind))).find(row => row.id === requirementId);
    if (row) {
      const pending = { ...review, requirementReviews: [...(review.requirementReviews ?? []), { id: requirementId }] };
      target = manufacturingRequirements(result, pending, folder, jobId).find(row => row.id === requirementId);
    }
  }
  return applyRequirementReviews(review, [requirementReviewRecord(result, features, target, user, input)]);
}

export function confirmAllStepPmi(result, review, user, folder, jobId) {
  const features = activeCadFeatures(result, review).filter(row => isManufacturingFeature(row) && row.status !== 'rejected');
  const { eligible, pendingCount } = stepPmiBatchPlan(manufacturingRequirements(result, review, folder, jobId));
  const records = eligible.map(({ row, candidateId, value, reason }) => requirementReviewRecord(result, features, row, user, {
    requirementId: row.id, status: 'confirmed', candidateId, value, required: row.userRequired,
    reason,
  }));
  return { review: applyRequirementReviews(review, records), confirmedCount: records.length, pendingCount };
}

function requirementReviewRecord(result, features, target, user, input) {
  const { requirementId, status } = input;
  const value = typeof input.value === 'string' ? input.value.trim().slice(0, 120) : '';
  const candidate = target?.candidates.find(row => row.candidateId === input.candidateId && row.evidenceStatus !== 'source_mismatch');
  const reading = target && pmiConfirmationCandidate(target, candidate);
  const suggestion = reading?.structured === false && status === 'confirmed' ? stepPmiSuggestion(target) : null;
  const originalOnly = Boolean(suggestion && suggestion.candidateId === candidate.candidateId && !suggestion.structured);
  const reason = (typeof input.reason === 'string' ? input.reason.trim().slice(0, 400) : '') || reading?.reason || '';
  const invalid = message => new LocalApiError(422, 'CAD_INVALID_REQUIREMENT_REVIEW', message);
  if (!target || !['pending', 'confirmed', 'not_applicable'].includes(status)
    || (status === 'confirmed' && (!value || !reason)) || (status === 'not_applicable' && !reason)) {
    throw invalid('确认制造要求须填写数值或原文及核对依据。标为不适用时须说明原因。');
  }
  const canonicalKind = input.canonicalKind ?? target.canonicalKind;
  if (!MANUFACTURING_KINDS.includes(canonicalKind)) throw invalid('未知的制造要求类型。');
  if (target.systemRequired && ['technical_note', 'other'].includes(canonicalKind) && status === 'confirmed') {
    throw invalid('必核制造标注须保留结构化类型，或依据原图说明其不适用。');
  }
  if (input.candidateId && (!candidate || candidate.kind !== canonicalKind || (candidate.adoptable === false && !originalOnly))) {
    throw invalid('该候选与当前要求不匹配，或仍有必须人工核对的字段。');
  }
  const candidateValue = reading?.normalizedValue ?? candidate?.normalizedValue;
  if (candidate && !originalOnly && !validManufacturingValue(canonicalKind, candidateValue)) throw invalid('候选存在缺失字段，请核对原始证据后录入结构化值。');
  if (candidate && input.normalizedValue != null) throw invalid('请选择采用候选或录入人工核对值。');
  // "保留候选原文"只对真正带原文的候选生效：STEP 结构化候选没有原文，
  // 它的显示串是由结构化字段派生的，不能让调用方随手写的标签冒充读数。
  const sourceText = candidate?.rawText?.trim() || null;
  if (status === 'confirmed' && sourceText && sourceText !== value) {
    throw invalid('采用候选时须保留候选原文。修改数值请使用人工核对值。');
  }
  const recordValue = status === 'confirmed' && !sourceText && reading?.value ? reading.value : value;
  if (input.normalizedValue != null && JSON.stringify(input.normalizedValue).length > 12000) throw invalid('结构化制造要求超过长度限制。');
  const structured = status === 'confirmed' && !originalOnly
    ? input.normalizedValue ?? candidateValue ?? reviewedTextValue(canonicalKind, value) : null;
  if (structured != null && !validManufacturingValue(canonicalKind, structured)) throw invalid('结构化制造值、单位、范围或基准引用不合法。');
  if (structured && canonicalKind === 'geometric_tolerance' && target.nativeSemanticEvidence?.tolerance?.datum?.requirement === 'REQUIRED'
    && !structured.datumReferences.length && !structured.frames?.every(frame => frame.datumReferences?.length)) {
    throw invalid('此形位公差需要基准。请根据原始标注核对并录入基准引用顺序。');
  }
  const binding = input.target ? explicitTarget(input.target, features, result.geometry ?? []) : target.review?.target && !target.evidenceChanged ? target.review.target : null;
  if (input.target && !binding) throw invalid('制造要求的适用范围、加工特征或面号无效。');
  if (status === 'confirmed' && target.fusionAssociationStatus && !binding) {
    throw invalid('确认原生融合 PMI 前须人工核对适用范围。');
  }
  if (status === 'confirmed' && (target.systemRequired || sourceRequirementIsMandatory(target.source, canonicalKind) || input.required === true)) {
    if (!structured && !originalOnly) throw invalid('确认必核制造要求前须填写完整的结构化值和适用单位。');
    if (!binding && target.scopeType === 'unresolved') throw invalid('确认必核制造要求前须核对适用范围。');
  }
  if (candidate?.evidenceStatus === 'linked_to_job' && !binding && target.scopeType === 'unresolved') {
    throw invalid('使用图形 PMI 候选前须显式核对适用范围。');
  }
  if (target.hadConflict && status !== 'pending' && (input.resolveConflict !== true || status === 'confirmed' && !structured)) {
    throw invalid('存在候选冲突。请填写核对依据，明确解决冲突并确认结构化值。');
  }
  const record = { id: requirementId, status, userRequired: input.required === true,
    value: status === 'confirmed' ? recordValue : null, normalizedValue: structured, canonicalKind,
    target: binding, targetScope: requirementTargetScope(binding, features), candidateId: candidate?.candidateId ?? null,
    resolveConflict: input.resolveConflict === true, reason: reason || null, reviewerId: user.person.id,
    reviewer: user.person.name, reviewedAt: new Date().toISOString(), evidenceScope: target.evidenceScope };
  record.decisionScope = decisionScope(record);
  return record;
}

function applyRequirementReviews(review, records) {
  if (!records.length) return review;
  const changed = new Set(records.map(record => record.id));
  const previous = review.requirementReviews ?? [];
  return { ...review, revision: review.revision + 1, snapshot: null,
    requirementReviewHistory: [...(review.requirementReviewHistory ?? []),
      ...previous.filter(row => changed.has(row.id)).map(row => ({ ...row, supersededAtRevision: review.revision + 1 }))],
    requirementReviews: [...previous.filter(row => !changed.has(row.id)), ...records] };
}

export function buildCadSnapshot(job, result, review, folder) {
  const features = activeCadFeatures(result, review);
  const featuresById = new Map(features.filter(row => row.status !== 'rejected').map(row => [row.id, row]));
  const roundTransitions = result.roundTransitions?.map(row => ({
    ...row, ownerFeatureIds: row.ownerFeatureIds.filter(id =>
      featuresById.get(id)?.faceIds.some(face => row.faceIds.includes(face))),
  }));
  const stepPmi = result.pmi && { ...result.pmi, annotations: (result.pmi.annotations ?? []).map(row => {
    if (!row.presentation) return row;
    const { polylines, ...presentation } = row.presentation;
    return { ...row, presentation: { ...presentation, ...(polylines && { assetRef: { jobId: job.jobId, annotationId: row.annotationId },
      polylineCount: polylines.length }) } };
  }) };
  const requirements = manufacturingRequirements(result, review, folder, job.jobId);
  const manufacturingModel = assembleManufacturingModel(job, result, review, features, requirements, folder);
  const catia = folder && { ...folder };
  if (catia) delete catia.nativePmiFusion;
  return structuredClone({ schemaVersion: 2, manufacturingModel,
    source: { ...manufacturingModel.source, partNumber: manufacturingModel.part.partNumber },
    unit: result.unit, engine: result.engine, sizeMm: result.sizeMm, volumeMm3: result.volumeMm3,
    features, geometry: result.geometry, ignored: review.ignored ?? [], shaftProfile: result.shaftProfile,
    featureDefinitions: result.featureDefinitions, stepPmi, requirements, requirementReviewHistory: review.requirementReviewHistory ?? [],
    ...(roundTransitions && { roundTransitions }),
    ...(folder && { catia }) });
}

export function releasedCadFacts(snapshot) {
  const shadowHeld = new Set((snapshot.manufacturingModel?.validation?.blockingIssues ?? [])
    .filter(issue => issue.code === 'FEATURE_SHADOW_CONFLICT' || issue.code === 'FEATURE_CHILD_SHADOW_CONFLICT').map(issue => issue.ref));
  const features = snapshot.features.filter(row => isManufacturingFeature(row) && row.status === 'confirmed'
    && row.scope !== 'derived' && !shadowHeld.has(row.id))
    .map(({ id, name, type, code, definition, faceIds, faceRoles, parameters }) =>
      ({ id, name, type, code: code ?? definition?.code ?? null, faceIds, faceRoles, parameters }));
  const releasedById = new Map(features.map(row => [row.id, row]));
  const derivedLinks = new Map(snapshot.features.filter(row => row.scope === 'derived').map(({ id, parameters }) => [id,
    [parameters?.parentFeatureId, ...(parameters?.childFeatureIds ?? [])].filter(Boolean),
  ]));
  const pending = snapshot.requirements.filter(row => row.status === 'pending').map(({ id, name, required }) => ({ id, name, required }));
  const requirements = [];
  for (const { id, kind, name, value, reason, source, faceIds, featureIds, status, required, normalizedValue, review } of snapshot.requirements) {
    if (status !== 'confirmed') continue;
    if (featureIds.some(featureId => shadowHeld.has(featureId)
      || (derivedLinks.get(featureId) ?? []).some(parent => shadowHeld.has(parent)))) {
      pending.push({ id, name, required });
      continue;
    }
    if (source === 'STEP' && review?.candidateId && !normalizedValue) {
      pending.push({ id, name, required });
      continue;
    }
    const targets = new Set(featureIds.flatMap(featureId => {
      if (releasedById.has(featureId)) return [featureId];
      return (derivedLinks.get(featureId) ?? []).filter(link =>
        releasedById.get(link)?.faceIds.some(faceId => faceIds.includes(faceId)));
    }));
    if (!targets.size && featureIds.some(featureId => derivedLinks.has(featureId))) {
      pending.push({ id, name, required });
      continue;
    }
    requirements.push({ id, kind, name, value, reason, source, faceIds, featureIds: [...targets] });
  }
  return { source: snapshot.source, unit: snapshot.unit, sizeMm: snapshot.sizeMm, features, requirements, pending };
}
