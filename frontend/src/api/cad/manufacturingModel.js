import { createHash } from 'node:crypto';
import { fusionAssetFiles } from './cadEvidence.js';
import { activeCadFeatures, isManufacturingFeature } from './manufacturingFeatures.js';
import { isFeatureFusionConflict, isFeatureFusionConflictCategory, scopedFeatureFusion } from './cadFeatureFusion.js';
import { canonicalJson, planningManufacturingValue, validManufacturingValue } from './manufacturingValues.js';

export const jsonSha256 = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
// 单件几何面覆盖率门槛：低于该比例不允许进入工艺规划（规范第 8 节验收标准）。
export const MINIMUM_FACE_COVERAGE = 0.8;
// 微小面豁免阈值。CATIA 常把微小圆柱/球面导成样条碎面，单个 0.3~0.6 mm²；
// 面数等权时它们能占分母两成，面积却只占万分之二，按面数计会长期压低真实使用率。
// 只有"面积已知且小于阈值、又没有被任何规则认领"的面才豁免，缺少面积数据时不启用。
export const MICRO_FACE_AREA_MM2 = 1;
const list = value => Array.isArray(value) ? value : [];
const unique = values => [...new Set(values)];
const knownFormats = ['STEP', 'CATPART', 'CATIA_FOLDER'];
const mandatory = row => row.required && row.confirmationStatus !== 'not_applicable';

function featureStamp(feature) {
  return jsonSha256({ id: feature.id, code: feature.code ?? feature.definition?.code ?? null,
    type: feature.type, state: feature.status, faceIds: feature.faceIds, faceRoles: feature.faceRoles ?? {},
    parameters: feature.parameters ?? {} });
}

export function resolveFeatureFusionConflict(job, result, review, user, index, note) {
  const difference = scopedFeatureFusion(job, result)?.quiddity?.differences?.[index];
  const reason = typeof note === 'string' ? note.trim() : '';
  const resultSha256 = job.artifactHashes?.result;
  if (!Number.isSafeInteger(index) || index < 0 || !resultSha256 || !isFeatureFusionConflict(difference)
      || !reason || reason.length > 400) return null;
  const byId = new Map(activeCadFeatures(result, review).map(row => [row.id, row]));
  if (!difference.existingIds.every(id => byId.has(id))) return null;
  const stamps = Object.fromEntries(difference.existingIds.map(id => [id, featureStamp(byId.get(id))]));
  const resolution = { resultSha256, reviewerId: user.person.id, reviewedAt: new Date().toISOString(), reason, stamps };
  return { ...review, revision: review.revision + 1, snapshot: null,
    featureFusionReviews: { ...review.featureFusionReviews, [index]: resolution } };
}

function cavityRelations(result, features) {
  const cavity = result.cavityConnectivity;
  const nodeFaces = new Map(list(cavity?.nodes).map(row => [row.id, row.faceIds]));
  const byFaces = new Map();
  const faceKey = ids => canonicalJson([...ids].sort());
  for (const row of features.filter(feature => feature.status === 'confirmed' && feature.faceIds.length)) {
    const key = faceKey(row.faceIds);
    byFaces.set(key, [...(byFaces.get(key) ?? []), row.id]);
  }
  return list(cavity?.connections).map((row, index) => {
    const mapped = row.nodeIds.map(id => byFaces.get(faceKey(nodeFaces.get(id) ?? [])) ?? []);
    const featureIds = unique(mapped.filter(ids => ids.length === 1).flat());
    return { id: 'cavity:' + index, kind: row.kind, nodeIds: row.nodeIds, featureIds, edgeIds: row.edgeIds,
      status: row.nodeIds.length === 2 && featureIds.length === 2 ? 'confirmed' : 'geometry_reference',
      evidenceRef: 'result.json#/cavityConnectivity/connections/' + index };
  });
}

function evidenceAssets(job, result, folder) {
  const asset = (type, key, value, digest) => value == null && !digest ? null : {
    jobId: job.jobId, type, ref: key, sha256: digest ?? jsonSha256(value), hashMode: digest ? 'file' : 'canonical_json',
  };
  const registeredFusion = Object.fromEntries(Object.entries({ geometryContext: 'geometry-context.json', ...fusionAssetFiles })
    .filter(([key]) => job.artifactHashes?.[key])
    .map(([key, file]) => [key, asset(key, file, null, job.artifactHashes[key])]));
  return {
    source: asset('original', job.inputKind === 'CATPART' ? 'source.CATPart' : 'input.step', null, job.artifactHashes?.original),
    step: asset('step', 'input.step', null, job.artifactHashes?.step ?? result.pmi?.stepSha256),
    result: asset('result', 'result.json', result, job.artifactHashes?.result),
    model: asset('model', 'model.glb', null, job.artifactHashes?.model),
    geometry: asset('geometry', 'result.json#/geometry', result.geometry),
    topology: asset('topology', 'result.json#/topology', result.topology),
    cavityConnectivity: asset('cavityConnectivity', 'result.json#/cavityConnectivity', result.cavityConnectivity),
    profile: asset('profile', 'result.json#/shaftProfile', result.shaftProfile),
    pmi: asset('pmi', 'result.json#/pmi', result.pmi),
    ...(scopedFeatureFusion(job, result) && { featureFusion: asset('featureFusion', 'result.json#/featureFusion', result.featureFusion) }),
    // 识别包只属于 CATIA_FOLDER 作业；CATPart 的原生证据是独立文件，见 native。
    recognitionFolder: job.inputKind === 'CATIA_FOLDER'
      ? asset('recognitionFolder', 'recognition-folder.json', folder, job.artifactHashes?.recognitionFolder) : null,
    recognitionChecksums: asset('recognitionChecksums', 'recognition-original/checksums.sha256', null, job.artifactHashes?.recognitionChecksums),
    // 原生证据是独立文件，不是 result.json 的一个字段：必须单独登记摘要，篡改才能被发现。
    native: asset('native', 'native-model.json', null, job.artifactHashes?.native),
    ...registeredFusion,
  };
}

export function assembleManufacturingModel(job, result, review, features, requirements, folder) {
  const fusion = scopedFeatureFusion(job, result);
  const currentFeatures = new Map(features.map(row => [row.id, row]));
  const fusionByFeature = new Map();
  const forFeature = id => {
    if (!fusionByFeature.has(id)) fusionByFeature.set(id, { nativeHints: [], shadowDifferences: [] });
    return fusionByFeature.get(id);
  };
  for (const row of list(fusion?.nativeCandidates)) {
    forFeature(row.featureId).nativeHints.push({ hintId: row.hintId, status: row.status });
  }
  for (const [index, row] of list(fusion?.quiddity?.differences).entries()) {
    const resolution = review.featureFusionReviews?.[index];
    const resolved = isFeatureFusionConflict(row) && resolution?.reason &&
      resolution.resultSha256 === job.artifactHashes?.result && row.existingIds.every(id =>
        currentFeatures.has(id) && resolution.stamps?.[id] === featureStamp(currentFeatures.get(id)));
    for (const id of list(row.existingIds)) forFeature(id).shadowDifferences.push({
      ref: 'result.json#/featureFusion/quiddity/differences/' + index, category: row.category,
      reviewStatus: resolved ? 'resolved' : 'pending',
      ...(resolved && { review: { reviewerId: resolution.reviewerId, reviewedAt: resolution.reviewedAt, reason: resolution.reason } }),
    });
  }
  const rows = requirements.map(row => ({
    id: row.id, kind: row.canonicalKind, scope: row.scopeType, featureIds: row.featureIds, faceIds: row.faceIds,
    sourceFeatureIds: row.sourceFeatureIds ?? [], rawText: row.rawText ?? row.enteredValue ?? null,
    normalizedValue: row.normalizedValue, candidates: row.candidates,
    recognitionStatus: row.recognitionStatus ?? (row.source === 'manual' ? 'manual' : 'source_evidence'),
    mappingStatus: row.scopeType === 'unresolved' ? 'unlinked' : row.status === 'confirmed' ? 'confirmed' : 'proposed',
    ...(row.fusionAssociationStatus && {
      fusionAssociationStatus: row.fusionAssociationStatus, confirmedGeometryIds: row.confirmedGeometryIds ?? [],
      candidateGeometryIds: row.candidateGeometryIds ?? [], associationReasons: row.associationReasons ?? [],
    }),
    ...(row.nativeSemanticEvidence && { nativeSemanticEvidence: row.nativeSemanticEvidence }),
    confirmationStatus: row.status, conflict: row.conflict, hadConflict: row.hadConflict,
    required: row.required, systemRequired: row.systemRequired, userRequired: row.userRequired, requiredReasons: row.requiredReasons,
    evidence: [
      ...row.evidence.map((item, index) => ({ ...item, id: row.id + ':evidence:' + index, jobId: job.jobId })),
      ...(row.review && !row.evidenceChanged ? [{ id: row.id + ':review', source: 'manual_review', jobId: job.jobId,
        ref: row.id, reviewerId: row.reviewerId, reviewedAt: row.reviewedAt, candidateId: row.review.candidateId }] : []),
    ],
    review: row.review, evidenceChanged: row.evidenceChanged,
  }));
  const baseFeatures = features.filter(isManufacturingFeature);
  const ids = new Set(baseFeatures.map(row => row.id));
  const sourceFeatures = new Map(result.features?.map(row => [row.id, row]));
  const childrenOf = row => list(row.subFeatureIds ?? row.childFeatureIds ?? row.parameters?.childFeatureIds);
  const instance = row => ({ id: row.id, code: row.code ?? row.definition?.code ?? null, name: row.name ?? row.definition?.name ?? row.type ?? row.id,
    type: row.type ?? null, faceIds: row.faceIds ?? [], faceRoles: row.faceRoles ?? {}, parameters: row.parameters ?? {},
    source: row.source ?? (sourceFeatures.has(row.id) ? 'geometry_rule' : 'manual'),
    status: row.status ?? 'pending', childFeatureIds: childrenOf(row),
    ...(row.recognition && { recognition: row.recognition, supportFaceIds: row.supportFaceIds ?? [] }),
    ...(fusionByFeature.has(row.id) && { featureFusion: fusionByFeature.get(row.id) }),
    review: row.manufacturingReview ?? null,
    evidence: { jobId: job.jobId, sourceFeatureId: sourceFeatures.has(row.id) ? row.id : null, reviewRevision: review.revision },
    requirementIds: rows.filter(requirement => requirement.featureIds.includes(row.id)).map(requirement => requirement.id) });
  // Some compound definitions reference supporting geometry entries outside the selected machining features.
  const supportIds = unique(baseFeatures.flatMap(childrenOf)).filter(id => !ids.has(id));
  const instances = [...baseFeatures.map(instance), ...supportIds.filter(id => sourceFeatures.has(id))
    .map(id => ({ ...instance(sourceFeatures.get(id)), status: 'geometry_reference' }))];
  const areaById = new Map((result.geometry ?? []).map(row => [row.id, Number(row.areaMm2)]));
  const faces = [...areaById.keys()];
  const covered = new Set(instances.filter(row => row.status === 'confirmed').flatMap(row => row.faceIds));
  const ignored = review.ignored ?? [];
  const ignoredIds = new Set(ignored.filter(row => row.reason?.trim()).map(row => row.id));
  // 未被认领、也没有被显式忽略的面，按面积划分成"微小面豁免"和真正的未归类面。
  const openFaces = faces.filter(id => !covered.has(id) && !ignoredIds.has(id));
  const microIds = new Set(openFaces.filter(id => {
    const area = areaById.get(id);
    return Number.isFinite(area) && area > 0 && area < MICRO_FACE_AREA_MM2;
  }));
  const knownArea = faces.filter(id => Number.isFinite(areaById.get(id)));
  const areaTotal = knownArea.reduce((sum, id) => sum + areaById.get(id), 0);
  const coveredAreaMm2 = knownArea.filter(id => covered.has(id)).reduce((sum, id) => sum + areaById.get(id), 0);
  const datums = rows.filter(row => row.kind === 'datum' && row.normalizedValue).map(row => ({
    id: row.id, requirementId: row.id, ...row.normalizedValue, featureIds: row.featureIds, faceIds: row.faceIds,
  }));
  const relations = instances.flatMap(row => row.childFeatureIds.map(child => ({
    id: row.id + ':contains:' + child, kind: 'contains', featureIds: [row.id, child], evidenceRef: row.id, status: row.status,
  })));
  const assets = evidenceAssets(job, result, folder);
  const verifiedFusion = folder?.nativePmiFusion;
  const identity = verifiedFusion?.identity;
  const recognition = result.manufacturingPlan?.dynamic;
  const model = {
    schemaVersion: 2,
    source: { jobId: job.jobId, lineageId: job.analysisLineageId ?? job.jobId, reviewRevision: review.revision,
      format: job.inputKind, fileName: job.fileName, originalSha256: assets.source?.sha256 ?? null,
      stepSha256: assets.step?.sha256 ?? null, parserVersion: result.pmi?.parserVersion ?? null,
      nativeSha256: assets.native?.sha256 ?? null, nativeOriginalSha256: job.nativeEvidence?.originalSha256 ?? null,
      pmiSource: assets.native ? 'CATIA_COM' : result.pmi?.stepSha256 ? 'STEP' : 'UNKNOWN',
      engineMode: job.engineMode ?? null,
      fusionStatus: job.fusionStatus ?? (job.engineMode === 'DUAL_SOURCE' ? 'NOT_STARTED' : 'NOT_APPLICABLE'),
      ...(result.nativeFusion?.status === 'VERIFIED' && { fusionManifestSha256: result.nativeFusion.manifestSha256 }),
      ...(assets.geometryContext && { geometryContextSha256: assets.geometryContext.sha256 }),
      ...(verifiedFusion?.scope && { fusionAttemptId: verifiedFusion.scope.attemptId }),
      ...(identity && { partScopeKey: identity.scope.scopeKey, evidenceIntegrityDigest: identity.integrity.combined,
        semanticDigest: identity.semantic.digest, semanticRulesVersion: identity.semantic.rulesVersion }),
      ...(recognition?.worker && { recognitionRuntime: recognition.worker }),
      ...(recognition?.planHash && { recognitionPlanSha256: recognition.planHash }),
      ...(recognition?.definitionSnapshotHash && { recognitionDefinitionsSha256: recognition.definitionSnapshotHash }),
      dataReadiness: job.dataReadiness ?? null },
    // 采集状态独立记录，避免把"没读到"当成"没有"。
    acquisition: { native: assets.native ? 'AVAILABLE' : job.inputKind === 'CATPART' ? 'UNAVAILABLE' : 'NOT_APPLICABLE',
      geometry: 'AVAILABLE', stepSource: job.nativeEvidence?.stepSource ?? (job.inputKind === 'STEP' ? 'UPLOAD' : null) },
    part: { partNumber: job.partNumber ?? folder?.partNumber ?? null, partName: job.partName ?? folder?.partName ?? null, designRevision: null,
      partTypeId: null, material: null, materialState: null },
    units: { length: 'mm', angle: 'deg', roughness: 'um' },
    geometrySummary: { sizeMm: result.unit === 'mm' ? result.sizeMm ?? null : null,
      volumeMm3: result.unit === 'mm' ? result.volumeMm3 ?? null : null, mainAxis: result.shaftProfile?.axis ?? null,
      shaftProfileRef: assets.profile?.ref ?? null, measurement: 'Open CASCADE solid bounding box and volume', evidenceRef: assets.geometry?.ref ?? null },
    assets, features: instances, requirements: rows, datums, relations: [...relations, ...cavityRelations(result, instances)],
    globalRequirements: rows.filter(row => row.scope === 'part').map(row => row.id),
    coverage: { faceCount: faces.length, coveredFaceCount: covered.size, ignoredFaces: ignored,
      unresolvedFaceIds: faces.filter(id => !covered.has(id) && !ignoredIds.has(id) && !microIds.has(id)),
      microFaceIds: [...microIds],
      areaMm2: areaTotal, coveredAreaMm2,
      coveredFaceRatio: faces.length ? covered.size / faces.length : null,
      unresolvedAnnotationIds: rows.filter(row => row.confirmationStatus === 'pending' || row.mappingStatus === 'unlinked' && row.confirmationStatus !== 'not_applicable')
        .map(row => row.id),
      pmiStatus: result.pmi?.status ?? 'unknown', pmiPresence: result.pmi?.sourcePresence ?? 'unknown',
      sourceCompleteness: job.artifactHashes?.recognitionChecksums ? 'verified_package' : 'unknown',
      packageRequirementCount: Number.isSafeInteger(folder?.manifest?.counts?.requirements) ? folder.manifest.counts.requirements : null,
      recoveredPackageRequirementCount: folder ? rows.filter(row => row.scope === 'part' && row.evidence.some(item => item.ref === 'requirements.json')).length : null },
  };
  const material = rows.filter(row => row.kind === 'material' && row.scope === 'part' && row.confirmationStatus === 'confirmed'
    && !row.conflict && validManufacturingValue(row.kind, row.normalizedValue));
  const materialValues = unique(material.map(row => canonicalJson(row.normalizedValue)));
  if (materialValues.length === 1) {
    model.part.material = material[0].normalizedValue.grade;
    model.part.materialState = material[0].normalizedValue.condition ?? null;
  }
  model.validation = validateManufacturingModel(model, faces, result.unit, result.pmi?.stepSha256, materialValues.length > 1);
  return model;
}

export function validateManufacturingModel(model, faceIds, unit, parsedStepHash, materialConflict) {
  const issues = [];
  const add = (code, severity, ref = null) => issues.push({ code, severity, ref });
  if (!knownFormats.includes(model.source.format) || !model.source.jobId) add('INVALID_SOURCE', 'error');
  if (unit == null) add('GEOMETRY_UNIT_UNKNOWN', 'warning');
  if (unit != null && unit !== 'mm') add('INVALID_GEOMETRY_UNIT', 'error');
  if (!model.assets.source || !model.assets.step || !model.assets.model) add('SOURCE_ASSETS_INCOMPLETE', 'warning');
  if (parsedStepHash && parsedStepHash !== model.source.stepSha256) add('SOURCE_HASH_MISMATCH', 'error');
  if (!model.features.some(row => row.status === 'confirmed')) add('NO_CONFIRMED_FEATURES', 'error');
  const features = new Map(model.features.map(row => [row.id, row]));
  const shadowHeld = new Set(model.features.filter(row => row.status === 'confirmed' &&
    row.featureFusion?.shadowDifferences?.some(item => item.reviewStatus === 'pending' &&
      isFeatureFusionConflictCategory(item.category))).map(row => row.id));
  for (const id of shadowHeld) add('FEATURE_SHADOW_CONFLICT', 'error', id);
  const parents = new Map();
  for (const row of model.features.filter(item => item.status === 'confirmed')) {
    for (const child of row.childFeatureIds) {
      if (!parents.has(child)) parents.set(child, []);
      parents.get(child).push(row.id);
    }
  }
  for (const child of shadowHeld) {
    for (const parent of parents.get(child) ?? []) {
      if (shadowHeld.has(parent)) continue;
      shadowHeld.add(parent);
      add('FEATURE_CHILD_SHADOW_CONFLICT', 'error', parent);
    }
  }
  const faces = new Set(faceIds);
  const reqIds = new Set(model.requirements.map(row => row.id));
  if (features.size !== model.features.length || reqIds.size !== model.requirements.length || faces.size !== faceIds.length) {
    add('DUPLICATE_ID', 'error');
  }
  const candidateIds = model.requirements.flatMap(row => row.candidates.map(candidate => candidate.candidateId));
  if (new Set(candidateIds).size !== candidateIds.length) add('DUPLICATE_CANDIDATE_ID', 'error');
  const validFaces = refs => refs.every(id => faces.has(id));
  const validFeatures = refs => refs.every(id => features.has(id));
  const visiting = new Set();
  const visited = new Set();
  function walk(id) {
    if (visiting.has(id)) { add('FEATURE_CYCLE', 'error', id); return; }
    if (visited.has(id) || !features.has(id)) return;
    visiting.add(id);
    features.get(id).childFeatureIds.forEach(walk);
    visiting.delete(id);
    visited.add(id);
  }
  for (const row of model.features) {
    if (!row.id || !validFaces([...row.faceIds, ...Object.values(row.faceRoles).flat()]) || !validFeatures(row.childFeatureIds)) {
      add('INVALID_FEATURE_REFERENCE', 'error', row.id);
    }
    if (row.status === 'pending') add('FEATURE_PENDING', 'error', row.id);
    walk(row.id);
  }
  const datumRefs = new Map();
  for (const datum of model.datums) {
    datumRefs.set(datum.id, model.requirements.find(row => row.id === datum.id));
  }
  const roughnessByTarget = new Map();
  for (const row of model.requirements) {
    if (!row.id || !validFaces(row.faceIds) || !validFeatures(row.featureIds)) add('INVALID_REQUIREMENT_REFERENCE', 'error', row.id);
    if (row.conflict) add('REQUIREMENT_CONFLICT', 'error', row.id);
    if (row.evidenceChanged) add('REVIEW_EVIDENCE_CHANGED', 'warning', row.id);
    if (row.confirmationStatus === 'not_applicable') {
      add(row.review?.reason ? 'REVIEWED_NOT_APPLICABLE' : 'MISSING_NOT_APPLICABLE_REASON', row.review?.reason ? 'info' : 'error', row.id);
      continue;
    }
    if (row.confirmationStatus === 'pending') add('REQUIREMENT_PENDING', mandatory(row) ? 'error' : 'warning', row.id);
    if (row.confirmationStatus !== 'confirmed') continue;
    if (row.mappingStatus !== 'confirmed' || row.featureIds.some(id => features.get(id)?.status !== 'confirmed')) {
      add('REQUIREMENT_UNMAPPED', mandatory(row) ? 'error' : 'warning', row.id);
    }
    if (!row.normalizedValue) add('REQUIREMENT_UNSTRUCTURED', mandatory(row) ? 'error' : 'warning', row.id);
    else if (!validManufacturingValue(row.kind, row.normalizedValue)) add('INVALID_REQUIREMENT_VALUE', 'error', row.id);
    if (row.kind === 'surface_roughness' && row.mappingStatus === 'confirmed' && row.normalizedValue) {
      const targetIds = row.faceIds.length ? ['faces', ...row.faceIds] : [row.scope, ...row.featureIds];
      const key = canonicalJson([row.normalizedValue.parameter, targetIds]);
      const peers = roughnessByTarget.get(key) ?? [];
      roughnessByTarget.set(key, [...peers, row]);
    }
    if (row.kind === 'geometric_tolerance') {
      const refs = [...list(row.normalizedValue?.datumReferences), ...list(row.normalizedValue?.frames).flatMap(frame => list(frame.datumReferences))];
      for (const ref of refs) {
        const id = ref.datumAnnotationId ?? ref.id;
        const matches = id ? [datumRefs.get(id)] : [...datumRefs.values()].filter(datum => datum.normalizedValue.label === ref.label);
        if (matches.length !== 1 || matches[0]?.confirmationStatus !== 'confirmed' || matches[0]?.mappingStatus !== 'confirmed'
          || matches[0]?.conflict) add('DATUM_REFERENCE_UNRESOLVED', 'error', row.id);
      }
    }
  }
  for (const rows of roughnessByTarget.values()) {
    if (new Set(rows.map(row => row.normalizedValue.value)).size > 1) {
      rows.forEach(row => add('REQUIREMENT_CONFLICT', 'error', row.id));
    }
  }
  for (const row of model.coverage.ignoredFaces) {
    if (!faces.has(row.id) || !row.reason?.trim()) add('INVALID_IGNORED_FACE', 'error', row.id);
    else add('REVIEWED_IGNORED_FACE', 'info', row.id);
  }
  if (materialConflict) add('MATERIAL_CONFLICT', 'error');
  else if (!model.part.material) add('MATERIAL_UNKNOWN', 'warning');
  if (model.coverage.unresolvedFaceIds.length) add('UNCOVERED_FACES', 'warning');
  const faceCount = model.coverage.faceCount;
  const unresolvedFaceCount = model.coverage.unresolvedFaceIds.length;
  // 首选面积口径：面积数据不完整时回落到面数口径，避免拿部分面积算出一个假比例。
  const coveredRatio = model.coverage.areaMm2 > 0
    ? model.coverage.coveredAreaMm2 / model.coverage.areaMm2
    : faceCount ? (faceCount - unresolvedFaceCount) / faceCount : null;
  model.coverage.coveredRatio = coveredRatio;
  if (coveredRatio !== null && coveredRatio < MINIMUM_FACE_COVERAGE) add('LOW_FACE_COVERAGE', 'error');
  if (model.coverage.sourceCompleteness === 'unknown') add('SOURCE_COMPLETENESS_UNKNOWN', 'warning');
  if (model.coverage.packageRequirementCount != null && model.coverage.packageRequirementCount !== model.coverage.recoveredPackageRequirementCount) {
    add('PACKAGE_REQUIREMENT_COUNT_MISMATCH', 'warning');
  }
  if (['failed', 'unsupported', 'unknown'].includes(model.coverage.pmiStatus)) add('PMI_COMPLETENESS_UNKNOWN', 'warning');
  const blockingIssues = issues.filter(issue => issue.severity === 'error');
  return { validatorVersion: 1, status: blockingIssues.length ? 'invalid' : issues.some(issue => issue.severity === 'warning') ? 'partial' : 'valid',
    readiness: blockingIssues.length ? 'draft' : 'ready_for_candidate_planning', issues, blockingIssues };
}

export function manufacturingPlanningFacts(model) {
  const excluded = new Set(model.validation.blockingIssues.map(issue => issue.ref));
  const features = model.features.filter(row => row.status === 'confirmed' && !excluded.has(row.id));
  const featureIds = new Set(features.map(row => row.id));
  const children = new Set(features.flatMap(row => row.childFeatureIds).filter(id => featureIds.has(id)));
  const requirements = model.requirements.filter(row => row.confirmationStatus === 'confirmed' && row.mappingStatus === 'confirmed'
    && !row.conflict && !excluded.has(row.id) && row.featureIds.every(id => featureIds.has(id))
    && validManufacturingValue(row.kind, row.normalizedValue));
  const requirementIds = new Set(requirements.map(row => row.id));
  const releaseParameters = parameters => {
    if (!parameters) return parameters;
    const released = { ...parameters };
    if (Array.isArray(released.childFeatureIds)) released.childFeatureIds = released.childFeatureIds.filter(id => featureIds.has(id));
    if (released.parentFeatureId && !featureIds.has(released.parentFeatureId)) delete released.parentFeatureId;
    return released;
  };
  return {
    geometrySummary: model.geometrySummary,
    features: features.map(({ id, name, type, code, faceIds, faceRoles, parameters, childFeatureIds, evidence }) =>
      ({ id, name, type, code, faceIds, faceRoles, parameters: releaseParameters(parameters),
        childFeatureIds: childFeatureIds.filter(child => featureIds.has(child)), machiningRoot: !children.has(id), evidence })),
    requirements: requirements.map(({ id, kind, scope, featureIds, faceIds, normalizedValue, evidence }) =>
      ({ id, kind, scope, featureIds, faceIds, normalizedValue: planningManufacturingValue(kind, normalizedValue),
        evidenceIds: evidence.map(row => row.id) })),
    datums: model.datums.filter(row => requirementIds.has(row.requirementId)).map(({ id, requirementId, featureIds, faceIds, ...value }) =>
      ({ ...planningManufacturingValue('datum', value), id, requirementId, featureIds, faceIds })),
    relations: model.relations.filter(row => row.status === 'confirmed' && row.featureIds.length
      && row.featureIds.every(id => featureIds.has(id))),
    globalRequirements: model.globalRequirements.filter(id => requirementIds.has(id)),
    unresolved: model.validation.issues.filter(row => row.severity !== 'info'),
  };
}

