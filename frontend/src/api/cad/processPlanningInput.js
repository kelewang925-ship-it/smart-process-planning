import { LocalApiError } from '../demoTransport.js';
import { jsonSha256, manufacturingPlanningFacts } from './manufacturingModel.js';
import { inferenceConfig } from './processExecutionConfig.js';
import { canDeferForForcedTrial } from './cadPublication.js';
import { developmentBinding, planningReadiness } from './planningSources.js';
import { validatePlanningSnapshot } from './planningValidation.js';

const fail = (code, message) => new LocalApiError(409, code, message);
const cleanText = value => typeof value === 'string' ? value.trim().slice(0, 400) || null : null;
const emptyFacts = () => ({ geometrySummary: null, features: [], requirements: [], datums: [], relations: [], globalRequirements: [], unresolved: [] });
const businessCatalogs = ['knowledge', 'rules', 'resources'];
const freeze = snapshot => snapshot?.length ? { sha256: jsonSha256(snapshot), snapshot: structuredClone(snapshot) } : null;

export function verifyManufacturingArchive(entry) {
  if (entry?.payload?.schemaVersion === 1 && !entry.modelSha256) return null;
  const model = entry?.payload?.manufacturingModel;
  if (entry?.payload?.schemaVersion !== 2 || model?.schemaVersion !== 2 || model.source.jobId !== entry.jobId
    || model.source.reviewRevision !== entry.reviewRevision || model.source.lineageId !== entry.lineageId
    || jsonSha256(model) !== entry.modelSha256 || jsonSha256(entry.payload) !== entry.payloadSha256) {
    throw fail('CAD_ARCHIVE_INTEGRITY', '绑定的 CAD 档案缺失或完整性校验失败。');
  }
  return model;
}

export function preparePlanningConditions(input = {}, catalog = {}) {
  const batchText = input.batchSize ?? null;
  const batchSize = batchText == null || batchText === '' ? null : Number(batchText);
  const materialGrade = cleanText(input.material);
  const materialEvidence = cleanText(input.materialEvidence);
  const blankType = cleanText(input.blank);
  const blankSource = cleanText(input.blankSource);
  if (batchSize != null && (!['number', 'string'].includes(typeof batchText) || !Number.isSafeInteger(batchSize) || batchSize <= 0)) {
    throw new LocalApiError(422, 'INVALID_PRODUCTION_BATCH', '生产批量须为正整数。');
  }
  if (materialGrade && !materialEvidence || blankType && !blankSource) {
    throw new LocalApiError(422, 'MISSING_CONDITION_EVIDENCE', '补录材料或毛坯须填写依据。');
  }
  const stringList = (value, key) => {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 200 || !value.every(item => typeof item === 'string' && cleanText(item))) {
      throw new LocalApiError(422, 'INVALID_PLANNING_CONDITION', '工艺条件字段无效：' + key);
    }
    return [...new Set(value.map(cleanText))].sort();
  };
  const dimensionsMm = input.blankDimensionsMm ?? null;
  if (dimensionsMm != null && (!Array.isArray(dimensionsMm) || !dimensionsMm.length
    || !dimensionsMm.every(value => Number.isFinite(value) && value > 0))) {
    throw new LocalApiError(422, 'INVALID_BLANK_DIMENSIONS', '毛坯尺寸须为正数，单位 mm。');
  }
  if (input.externalProcessingAllowed != null && typeof input.externalProcessingAllowed !== 'boolean') {
    throw new LocalApiError(422, 'INVALID_EXTERNAL_PROCESSING', '外协许可必须为布尔值。');
  }
  if (input.includeStockCut != null && typeof input.includeStockCut !== 'boolean') {
    throw new LocalApiError(422, 'INVALID_PLANNING_CONDITION', '下料选项必须为布尔值。');
  }
  const requiredMethodCodes = stringList(input.requiredMethodCodes, 'requiredMethodCodes');
  const excludedMethodCodes = stringList(input.excludedMethodCodes, 'excludedMethodCodes');
  if (requiredMethodCodes.some(code => excludedMethodCodes.includes(code))) {
    throw new LocalApiError(422, 'CONFLICTING_METHOD_CODES', '同一加工方法不能同时要求使用和排除。');
  }
  if (input.blankAllowance != null && (!Number.isFinite(input.blankAllowance) || input.blankAllowance < 0)) {
    throw new LocalApiError(422, 'INVALID_BLANK_ALLOWANCE', '毛坯余量须为非负数，单位 mm。');
  }
  return {
    material: { grade: materialGrade, condition: materialGrade ? cleanText(input.materialCondition) : null, evidence: materialGrade ? materialEvidence : null,
      ...(catalog.material && { masterRecord: catalog.material }) },
    blank: { type: blankType, dimensionsMm, source: blankSource, allowance: input.blankAllowance ?? null, includeStockCut: input.includeStockCut ?? true,
      ...(catalog.blank && { masterRecord: catalog.blank }) },
    production: { batchSize, productionType: cleanText(input.productionType), equipmentScopeIds: stringList(input.equipmentScopeIds, 'equipmentScopeIds') },
    constraints: { requiredMethodCodes, excludedMethodCodes, externalProcessingAllowed: input.externalProcessingAllowed ?? null },
  };
}

export function developmentMetadata(record, conditions, workflow) {
  const values = { blank: conditions.blank.type, blankDimensionsMm: conditions.blank.dimensionsMm,
    batchSize: conditions.production.batchSize };
  const assumptions = record.assumptions.filter(row => Object.hasOwn(values, row.key)
    && jsonSha256(values[row.key]) === jsonSha256(row.value));
  return { planningSource: record.source, part: record.part, assumptions, counts: record.counts,
    productionValidation: record.productionValidation, readiness: planningReadiness(record, conditions, workflow) };
}

export function assemblePlanningInput({ task, entry, conditions, masterRows = null, catalogs = {}, workflowExecution = inferenceConfig(),
  actor = null, version = 1, createdAt = null, previous = null }) {
  const development = entry?.[developmentBinding];
  const model = development ? null : verifyManufacturingArchive(entry);
  const part = development?.part ?? model?.part;
  const facts = development ? structuredClone(development.facts) : model ? manufacturingPlanningFacts(model) : emptyFacts();
  const extra = development ? developmentMetadata(development, conditions, workflowExecution) : null;
  const materialEvidence = facts.requirements.filter(row => row.kind === 'material' && row.scope === 'part').flatMap(row => row.evidenceIds);
  if (part?.material && conditions.material.grade && part.material !== conditions.material.grade) {
    throw fail('TASK_MATERIAL_CONFLICT', '任务材料与档案中的确认材料不同，请核对档案。');
  }
  const material = { grade: part?.material ?? conditions.material.grade,
    ...(conditions.material.masterRecord && { masterRecord: conditions.material.masterRecord }),
    condition: part?.material ? part.materialState : conditions.material.condition,
    evidenceRefs: part?.material ? materialEvidence : conditions.material.evidence ? [task.id + ':material-review:' + version] : [],
    review: part?.material || !conditions.material.evidence ? null : { reason: conditions.material.evidence, reviewerId: actor, reviewedAt: createdAt } };
  if (material.grade) facts.unresolved = facts.unresolved.filter(issue => issue.code !== 'MATERIAL_UNKNOWN');
  const catalogVersions = { knowledge: freeze(catalogs.knowledge), rules: freeze(catalogs.rules), resources: freeze(catalogs.resources),
    masterData: masterRows ? { sha256: jsonSha256(masterRows), snapshot: masterRows } : null };
  if (extra) {
    extra.workflowSnapshot = catalogs.workflowSnapshot;
    extra.resourceLedger = catalogs.resourceLedger ?? null;
    if (catalogs.resourceLedger && !catalogVersions.resources) {
      catalogVersions.resources = { sha256: jsonSha256([]), snapshot: [] };
    }
  }
  const blockingIssues = [...new Set([
    ...(extra ? (extra.readiness.route.ready ? [] : ['DEVELOPMENT_INPUT_INCOMPLETE'])
      : !model ? ['LEGACY_REVIEW_REQUIRED'] : model.validation.blockingIssues.map(issue => issue.code)),
    ...(!material.grade ? ['MATERIAL_UNKNOWN'] : []),
  ])];
  const finalBlockingIssues = [
    ...(extra ? ['DEVELOPMENT_ONLY', ...new Set(extra.productionValidation.blockingIssues.map(row => row.code))] : []),
    ...blockingIssues, ...(businessCatalogs.some(kind => !catalogVersions[kind]?.snapshot.length) ? ['CATALOG_UNVERIFIED'] : []),
    ...(!conditions.blank.type ? ['BLANK_UNKNOWN'] : []),
  ];
  const input = {
    schemaVersion: 1, inputId: task.id + ':planning:' + version, taskId: task.id, inputVersion: version,
    manufacturingModelRef: { archiveId: entry.id, version: entry.version, sha256: entry.modelSha256 ?? null },
    partTypeId: task.partTypeId, sceneId: task.sceneId, workflowVersionId: task.workflowVersionId, workflowExecution,
    material, blank: conditions.blank, production: conditions.production, constraints: conditions.constraints, catalogVersions,
    facts, createdAt, createdBy: actor, ...extra,
    validation: { readiness: blockingIssues.length ? 'draft' : finalBlockingIssues.length ? 'ready_for_candidate_planning' : 'ready_for_final_planning', blockingIssues, finalBlockingIssues,
      assumptions: conditions.blank.type ? [] : ['BLANK_UNKNOWN'] },
  };
  if (extra && previous) {
    const keys = ['planningSource', 'part', 'material', 'blank', 'production', 'constraints', 'facts', 'assumptions', 'catalogVersions', 'resourceLedger', 'workflowExecution'];
    input.change = { previousInputId: previous.inputId, previousSha256: previous.sha256,
      fields: keys.filter(key => jsonSha256(input[key]) !== jsonSha256(previous[key])) };
  }
  const snapshot = { ...input, sha256: jsonSha256(input) };
  if (extra) validatePlanningSnapshot(snapshot);
  return snapshot;
}

export function refreshPlanningCatalogs(input, catalogs, actor, createdAt) {
  const versions = Object.fromEntries(businessCatalogs.map(name => [name, freeze(catalogs[name])]));
  if (businessCatalogs.every(name => versions[name]?.sha256 === input.catalogVersions[name]?.sha256)) return input;
  const { sha256: _oldHash, ...previous } = input;
  const inputVersion = input.inputVersion + 1;
  const finalBlockingIssues = input.validation.finalBlockingIssues.filter(code => code !== 'CATALOG_UNVERIFIED');
  if (businessCatalogs.some(name => !versions[name])) finalBlockingIssues.push('CATALOG_UNVERIFIED');
  const readiness = input.validation.blockingIssues.length ? 'draft'
    : finalBlockingIssues.length ? 'ready_for_candidate_planning' : 'ready_for_final_planning';
  const payload = { ...previous, inputVersion, inputId: input.taskId + ':planning:' + inputVersion,
    catalogVersions: { ...input.catalogVersions, ...versions }, createdBy: actor, createdAt,
    validation: { ...input.validation, finalBlockingIssues, readiness } };
  return { ...payload, sha256: jsonSha256(payload) };
}

export function verifiedPlanningInput(details, entry, inputId) {
  const input = inputId ? details?.planningInputs?.find(row => row.inputId === inputId) : details?.planningInputs?.at(-1);
  if (!input) throw fail('PLANNING_INPUT_NOT_FOUND', '请先冻结任务的制造数据及生产条件。');
  const { sha256, ...payload } = input;
  const { archiveId, version, sha256: modelSha256 } = input.manufacturingModelRef ?? {};
  if (Boolean(input.planningSource) !== Boolean(entry[developmentBinding])
    || (input.planningSource && jsonSha256(input.planningSource) !== jsonSha256(entry[developmentBinding].source))
    || archiveId !== entry.id || version !== entry.version || modelSha256 !== (entry.modelSha256 ?? null)
    || input.schemaVersion !== 1 || input.taskId !== entry.taskId || jsonSha256(payload) !== sha256) {
    throw fail('PLANNING_INPUT_INTEGRITY', '工艺推理输入完整性校验失败。');
  }
  return currentPlanningInput(input, entry);
}

// Apply current validation rules without rewriting the signed frozen input.
export function currentPlanningInput(input, entry) {
  if (input?.validation.finalBlockingIssues.includes('PRODUCTION_BATCH_UNKNOWN')
    || input?.validation.assumptions.includes('PRODUCTION_BATCH_UNKNOWN')) {
    const validation = input.validation;
    const finalBlockingIssues = validation.finalBlockingIssues.filter(code => code !== 'PRODUCTION_BATCH_UNKNOWN');
    input = { ...input, validation: { ...validation, finalBlockingIssues,
      assumptions: validation.assumptions.filter(code => code !== 'PRODUCTION_BATCH_UNKNOWN'),
      readiness: finalBlockingIssues.length ? validation.readiness : 'ready_for_final_planning' } };
  }
  if (!input || entry?.publication?.mode !== 'forced' || !input.validation.blockingIssues.some(canDeferForForcedTrial)) return input;
  const blockingIssues = input.validation.blockingIssues.filter(code => !canDeferForForcedTrial(code));
  if (!input.facts.features.some(row => row.machiningRoot)) blockingIssues.push('NO_CONFIRMED_FEATURES');
  const requirements = new Map(entry.payload.manufacturingModel.requirements.map(row => [row.id, row]));
  const trialReviewItems = entry.payload.manufacturingModel.validation.blockingIssues
    .filter(issue => canDeferForForcedTrial(issue.code)).map(({ code, ref }) => {
      const requirement = requirements.get(ref);
      const faces = new Set(requirement?.faceIds);
      const featureIds = !requirement || ['part', 'unresolved'].includes(requirement.scope) ? [] : input.facts.features
        .filter(row => requirement.featureIds.includes(row.id) || row.faceIds.some(id => faces.has(id))).map(row => row.id);
      return { code, ref, featureIds };
    });
  return { ...input, validation: { ...input.validation, blockingIssues, trialReviewItems,
    readiness: blockingIssues.length ? 'draft' : 'ready_for_candidate_planning' } };
}

export function getPlanningFacts(input) {
  return { inputId: input.inputId, inputVersion: input.inputVersion, sha256: input.sha256, manufacturingModelRef: input.manufacturingModelRef,
    partTypeId: input.partTypeId, sceneId: input.sceneId, workflowVersionId: input.workflowVersionId, workflowExecution: input.workflowExecution,
    material: input.material, blank: input.blank, production: input.production, constraints: input.constraints,
    catalogVersions: Object.fromEntries(Object.entries(input.catalogVersions).map(([key, value]) => [key, value?.sha256 ?? null])),
    ...input.facts, validation: input.validation,
    ...(input.planningSource && { planningSource: input.planningSource, part: input.part,
      assumptions: input.assumptions, counts: input.counts, readiness: input.readiness,
      resourceLedger: input.resourceLedger, workflowSha256: input.workflowSnapshot.sha256,
      productionValidation: input.productionValidation, createdAt: input.createdAt, createdBy: input.createdBy, change: input.change }) };
}

