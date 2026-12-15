import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { LocalApiError } from '../demoTransport.js';
import modelSchema from '../../../../docs/technical/manufacturing-model-v2.schema.json' with { type: 'json' };
import inputSchema from '../../../../docs/technical/process-planning-input-v1.schema.json' with { type: 'json' };
import { validManufacturingValue } from './manufacturingValues.js';
import { validateManufacturingModel } from './manufacturingModel.js';

let validators;
function schemaValidators() {
  if (!validators) {
    const ajv = addFormats(new Ajv({ strict: false, ownProperties: true }));
    validators = { model: ajv.compile(modelSchema), input: ajv.compile(inputSchema) };
  }
  return validators;
}
const reject = (code, reason) => { throw new LocalApiError(422, code, reason); };

function checkSchema(validate, data) {
  if (!validate(data)) {
    const error = validate.errors[0];
    reject('PLANNING_SCHEMA_INVALID', '数据不符合 Schema，位置 ' + (error.instancePath || '/') + ' ' + error.message);
  }
}

export function validatePlanningSnapshot(input) {
  checkSchema(schemaValidators().input, input);
}

function index(rows, kind, key = 'id') {
  if (!Array.isArray(rows)) reject('PLANNING_INCOMPLETE', '缺少' + kind + '清单。');
  const result = new Map();
  for (const row of rows) {
    const id = row?.[key];
    if (typeof id !== 'string' || !id.trim() || result.has(id)) reject('PLANNING_DUPLICATE_ID', kind + '标识缺失或重复。');
    result.set(id, row);
  }
  return result;
}

function refs(ids, map, ref, min = 0) {
  if (!Array.isArray(ids) || ids.length < min || new Set(ids).size !== ids.length || !ids.every(id => map.has(id))) {
    reject('PLANNING_REFERENCE_INVALID', '无效、重复或缺失的引用，位置 ' + ref);
  }
}

const conflict = ref => reject('PLANNING_REFERENCE_CONFLICT', '双向引用或归属不一致，位置 ' + ref);
const mismatch = () => reject('PLANNING_DIGEST_MISMATCH', '制造数据版本、来源或摘要不一致。');

function checkFaces(model) {
  const faces = index(model.geometry?.faces, '几何面');
  const edges = index(model.geometry?.edges, '拓扑边');
  if (!faces.size || !edges.size || model.coverage.faceCount !== faces.size
    || (model.geometrySummary.faceCount != null && model.geometrySummary.faceCount !== faces.size)
    || (model.geometrySummary.edgeCount != null && model.geometrySummary.edgeCount !== edges.size)) {
    reject('PLANNING_INCOMPLETE', '几何摘要与实际面、边数量不一致。');
  }
  for (const face of faces.values()) {
    refs(face.edgeIds, edges, face.id);
    refs(face.adjacentFaceIds, faces, face.id);
    const adjacent = new Set();
    for (const id of face.edgeIds) {
      const edge = edges.get(id);
      if (!Array.isArray(edge.faceIds) || !edge.faceIds.includes(face.id)) conflict(id);
      for (const other of edge.faceIds) if (other !== face.id) adjacent.add(other);
    }
    if (face.adjacentFaceIds.length !== adjacent.size || face.adjacentFaceIds.some(id => !adjacent.has(id))) conflict(face.id);
  }
  for (const edge of edges.values()) {
    refs(edge.faceIds, faces, edge.id, 1);
    if (edge.faceIds.some(id => !faces.get(id).edgeIds.includes(edge.id))) conflict(edge.id);
  }
  refs(model.coverage.unresolvedFaceIds, faces, 'coverage');
  refs(model.coverage.ignoredFaces.map(row => row.id), faces, 'ignoredFaces');
  return { faces, edges };
}

function checkLinks(data, faces, edges, projected) {
  const features = index(data.features, '特征');
  const requirements = index(data.requirements, '制造要求');
  const parents = new Map();
  const owners = new Map();
  const datums = index(data.datums, '基准');
  for (const row of features.values()) {
    refs(row.faceIds, faces, row.id, 1);
    refs(row.childFeatureIds, features, row.id);
    for (const ids of Object.values(row.faceRoles ?? {})) refs(ids, new Set(row.faceIds), row.id);
    for (const child of row.childFeatureIds) {
      if (parents.has(child) || child === row.id) conflict(child);
      parents.set(child, row.id);
    }
    if (!projected) {
      refs(row.requirementIds, requirements, row.id);
      if (row.requirementIds.some(id => !requirements.get(id).featureIds.includes(row.id))) conflict(row.id);
      if (row.evidence.jobId !== data.source.jobId || row.evidence.reviewRevision !== data.source.reviewRevision) mismatch();
    }
  }
  for (const row of features.values()) {
    const parent = parents.get(row.id);
    if ((row.parentFeatureId && row.parentFeatureId !== parent) || (parent && row.machiningRoot)) conflict(row.id);
    if (projected && row.machiningRoot) {
      if (!row.code || !Object.keys(row.parameters ?? {}).length) conflict(row.id);
      for (const face of row.faceIds) {
        if (owners.has(face)) conflict(face);
        owners.set(face, row.id);
      }
    }
  }
  for (const row of requirements.values()) {
    refs(row.faceIds, faces, row.id);
    refs(row.featureIds, features, row.id);
    if (!projected) {
      refs(row.candidateFaceIds ?? [], faces, row.id);
      refs(row.candidateFeatureIds ?? [], features, row.id);
      if (row.featureIds.some(id => !features.get(id).requirementIds.includes(row.id))) conflict(row.id);
      if (row.evidence.some(item => item.jobId !== data.source.jobId)) mismatch();
    }
    for (const item of [row, ...(row.candidates ?? [])]) {
      if (item !== row) {
        refs(item.featureIds ?? [], features, row.id);
        refs(item.faceIds ?? [], faces, row.id);
      }
      if ((item.normalizedValue != null || projected) && !validManufacturingValue(item.kind, item.normalizedValue)) {
        reject('PLANNING_VALUE_INVALID', '制造要求的数值、单位或范围无效，位置 ' + row.id);
      }
      const value = item.normalizedValue;
      if (item.kind === 'geometric_tolerance' && value) {
        for (const frame of [value, ...(value.frames ?? [])]) {
          for (const datum of frame.datumReferences ?? []) {
            const id = datum.datumAnnotationId ?? datum.id;
            if (id) refs([id], datums, row.id);
            else if (data.datums.filter(d => d.label === datum.label).length !== 1) conflict(row.id);
          }
        }
      }
    }
  }
  for (const row of datums.values()) {
    refs([row.requirementId], requirements, row.id);
    if (requirements.get(row.requirementId).kind !== 'datum') conflict(row.id);
    refs(row.faceIds, faces, row.id);
    refs(row.featureIds, features, row.id);
  }
  for (const row of index(data.relations, '关系').values()) {
    refs(row.featureIds, features, row.id, 2);
    if (row.kind === 'contains' && parents.get(row.featureIds[1]) !== row.featureIds[0]) conflict(row.id);
    refs(row.edgeIds ?? [], edges, row.id);
    refs(row.faceIds ?? [], faces, row.id);
  }
  refs(data.globalRequirements, requirements, 'globalRequirements');
  if (data.globalRequirements.some(id => requirements.get(id).scope !== 'part')) conflict('globalRequirements');
  return { features, requirements };
}

// Files are data, never a source of review authority. Even pending rows need valid references.
export function inspectManufacturingFile(model, baseline) {
  if (model?.schemaVersion !== 2) reject('PLANNING_VERSION_INVALID', '需要 ManufacturingModel V2。');
  checkSchema(schemaValidators().model, model);
  const { source, assets } = model;
  if (model.standard && (model.standard.version !== '1.0' || typeof model.standard.dataVersion !== 'string'
    || !model.standard.dataVersion.trim() || model.standard.partId !== model.part.partNumber)) {
    reject('PLANNING_VERSION_INVALID', '标准版本、修订号或零件标识不正确。');
  }
  if (![model.part.partNumber, model.part.partName].every(value => typeof value === 'string' && value.trim())
    || !model.geometrySummary.sizeMm?.every(value => Number.isFinite(value) && value > 0)) {
    reject('PLANNING_INCOMPLETE', '请提供可追溯的零件编号、名称和有效外形尺寸。');
  }
  if (!source.originalSha256 || !source.stepSha256 || source.originalSha256 !== assets.source?.sha256
    || source.stepSha256 !== assets.step?.sha256 || Object.values(assets).some(row => row && row.jobId !== source.jobId)
    || (source.nativeOriginalSha256 && source.nativeOriginalSha256 !== source.originalSha256)) mismatch();
  const { faces, edges } = checkFaces(model);
  const { features, requirements } = checkLinks(model, faces, edges, false);
  index(model.requirements.flatMap(row => row.candidates), '候选要求', 'candidateId');
  index(model.requirements.flatMap(row => row.evidence), '要求证据');
  const validation = validateManufacturingModel(structuredClone(model), [...faces.keys()], model.units.length, assets.step.sha256, false);
  const invalid = validation.blockingIssues.find(row => /^(INVALID_|DUPLICATE_|FEATURE_CYCLE|SOURCE_HASH_MISMATCH)/.test(row.code));
  if (invalid) reject('PLANNING_MODEL_INVALID', '制造模型校验失败 ' + invalid.code + ' ' + (invalid.ref ?? ''));
  if (baseline) {
    if (baseline.schemaVersion !== 1 || baseline.part.partNumber !== model.part.partNumber
      || baseline.source.dataVersion !== model.standard?.dataVersion || baseline.source.jobId !== source.jobId
      || baseline.source.stepSha256 !== source.stepSha256 || baseline.source.originalSha256 !== source.originalSha256) mismatch();
    const facts = baseline.facts;
    checkLinks(facts, faces, edges, true);
    refs(facts.features.map(row => row.id), features, 'features', 1);
    refs(facts.requirements.map(row => row.id), requirements, 'requirements', 1);
    for (const row of facts.requirements) {
      const original = requirements.get(row.id);
      if (original.conflict) conflict(row.id);
      refs(row.evidenceIds, new Set(original.evidence.map(item => item.id)), row.id, 1);
    }
    if (baseline.assumptions.some(row => row.status !== 'TEST_ASSUMPTION' || !row.reason || !row.scope)) mismatch();
  }
  return validation;
}
