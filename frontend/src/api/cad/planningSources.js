import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { LocalApiError } from '../demoTransport.js';
import { jsonSha256 } from './manufacturingModel.js';
import { inspectManufacturingFile } from './planningValidation.js';

const hash = data => createHash('sha256').update(data).digest('hex');
// Cannot be set by JSON, including an imported or published archive.
export const developmentBinding = Symbol('local development manufacturing snapshot');
const fileDigest = data => hash(data.replace(/\r\n/g, '\n'));
const reject = (code, message) => { throw new LocalApiError(422, code, message); };
const mismatch = () => reject('PLANNING_DIGEST_MISMATCH', '制造文件与登记版本的摘要不符，请重新选择。');
const decode = content => {
  try { return JSON.parse(content); }
  catch { reject('PLANNING_JSON_INVALID', '请选择有效的 JSON 文件。'); }
};

function optionalModel(root, model) {
  // Only the server's digest-pinned sample may supply this path. No CAD calls or external URLs.
  const asset = model.assets.model;
  const directory = resolve(root, model.source.evidenceRoot ?? '');
  if (!directory.startsWith(resolve(root, 'backend/target') + sep) || asset?.ref !== 'model.glb') return null;
  try {
    const data = readFileSync(join(directory, 'model.glb'));
    return hash(data) === asset.sha256 ? data : null;
  } catch { return null; }
}

function untrustedPreview(fileName, content, model) {
  const validation = inspectManufacturingFile(model);
  const source = { kind: 'import', fileName, version: model.standard?.dataVersion ?? 'V2', sha256: hash(content),
    sourceSha256: fileDigest(content), trust: 'UNVERIFIED' };
  const { features, requirements } = model;
  const part = { partName: model.part.partName, partNumber: model.part.partNumber, material: null, materialState: null };
  const counts = { features: features.filter(row => row.code).length, requirements: requirements.length,
    faces: model.geometry.faces.length, pmi: requirements.filter(row => row.isPmi).length, linkedPmi: 0, structuredPmi: 0,
    verifiedFacts: 0, conflicts: requirements.filter(row => row.conflict).length, roots: 0, blockingIssues: validation.blockingIssues.length };
  return { source, part, counts, assumptions: [], facts: { features: [], requirements: [], datums: [], relations: [],
    globalRequirements: [], unresolved: [...validation.issues, { code: 'SOURCE_UNVERIFIED', severity: 'error', ref: null }],
    geometrySummary: model.geometrySummary }, modelAvailable: false };
}

export function createPlanningSources(root) {
  const directory = join(root, 'standard-manufacturing-data');
  const read = (...parts) => readFileSync(join(directory, ...parts), 'utf8');
  function registry() {
    const rows = decode(read('planning-baselines', 'registry.json'));
    if (!Array.isArray(rows) || new Set(rows.map(row => row.id)).size !== rows.length) mismatch();
    return rows.map(({ id, sha256 }) => {
      if (!/^[A-Za-z0-9_-]+$/.test(id)) mismatch();
      const text = read('planning-baselines', id + '.planning.json');
      if (fileDigest(text) !== sha256) mismatch();
      const baseline = decode(text);
      const fileName = id + '.manufacturing.json';
      if (baseline.source.fileName !== fileName || baseline.part.partNumber !== id) mismatch();
      return { id, sha256, baseline, fileName, text };
    });
  }
  function load(request) {
    const rows = registry();
    let selected;
    let imported;
    if (request?.kind === 'standard') {
      selected = rows.find(row => row.id === request.id);
      if (!selected || request.sha256 !== selected.sha256) mismatch();
    } else if (request?.kind === 'import') {
      const { fileName, content, sha256 } = request;
      if (typeof fileName !== 'string' || !/^[^/\\\x00-\x1f]{1,200}\.json$/i.test(fileName) || typeof content !== 'string') {
        reject('PLANNING_JSON_INVALID', '请选择制造数据 JSON 文件。');
      }
      const digest = fileDigest(content);
      if (sha256 && sha256 !== hash(content)) mismatch();
      selected = rows.find(row => [row.sha256, row.baseline.source.sha256].includes(digest));
      if (!selected) {
        const model = decode(content);
        if (model?.schemaVersion === 1 && model?.facts) mismatch();
        const preview = untrustedPreview(fileName, content, model);
        if (rows.some(row => row.id === preview.part.partNumber || row.baseline.source.jobId === model.source.jobId)) mismatch();
        return preview;
      }
      imported = { fileName, sha256: hash(content), type: digest === selected.sha256 ? 'baseline' : 'model' };
    } else reject('PLANNING_SOURCE_INVALID', '请选择有效的制造数据来源。');

    const { id, sha256, baseline, fileName, text } = selected;
    const raw = read('samples', fileName);
    if (fileDigest(raw) !== baseline.source.sha256) mismatch();
    const model = decode(raw);
    const validation = inspectManufacturingFile(model, baseline);
    const source = { kind: request.kind, id, sha256, version: baseline.version, fileName,
      sourceSha256: baseline.source.sha256, rawSha256: hash(raw), dataVersion: baseline.source.dataVersion,
      originalSha256: model.source.originalSha256, stepSha256: model.source.stepSha256, jobId: model.source.jobId,
      trust: 'DEVELOPMENT_ONLY', ...(imported && { imported }) };
    const counts = { ...baseline.audit.counts, features: baseline.audit.counts.totalFeatures,
      requirements: baseline.audit.counts.totalRequirements, blockingIssues: validation.blockingIssues.length };
    return { source, counts, part: baseline.part, facts: baseline.facts, assumptions: baseline.assumptions,
      modelAvailable: Boolean(optionalModel(root, model)), raw, text, validation, modelSha256: jsonSha256(model) };
  }
  return {
    list: () => registry().map(({ id, sha256, baseline }) => ({ id, sha256, version: baseline.version,
      partNumber: baseline.part.partNumber, partName: baseline.part.partName })),
    load,
    model(id) {
      const selected = registry().find(row => row.id === id);
      if (!selected) return null;
      const raw = read('samples', selected.fileName);
      return fileDigest(raw) === selected.baseline.source.sha256 ? optionalModel(root, decode(raw)) : null;
    },
  };
}

const capability = issues => ({ ready: !issues.length, issues });
export function planningReadiness(record, conditions, workflow) {
  const trusted = record.source.trust === 'DEVELOPMENT_ONLY';
  const analysis = capability([
    ...(!trusted ? ['文件未在本机登记，外部审核及可信标记不予采信。'] : []),
    ...(!record.facts.features.some(row => row.machiningRoot) ? ['缺少可加工主项。'] : []),
    ...(!record.facts.requirements.length ? ['缺少可用的结构化制造要求。'] : []),
  ]);
  const route = capability([...analysis.issues,
    ...(!record.part.material && !conditions.material.grade ? ['缺少材料牌号或依据。'] : []),
    ...(record.part.material && conditions.material.grade && record.part.material !== conditions.material.grade ? ['材料与零件证据不符。'] : []),
    ...(!workflow.geometryModes.includes('STRUCTURED') ? ['工作流强制使用工序三维模型，请选支持结构化试运行的版本。'] : []),
  ]);
  return { analysis, route, detail: capability([...route.issues,
    ...(!conditions.blank.type || !conditions.blank.dimensionsMm ? ['毛坯规格待补。'] : []),
    ...(!conditions.production.batchSize ? ['生产批量待补。'] : []),
    ...(!record.facts.datums.length ? ['设计基准及定位约束待核。'] : []),
    ...(record.counts.conflicts ? ['制造要求存在冲突。'] : []),
    '开发基准仅开放制造分析及候选路线。']),
  geometry: capability(['未绑定工序毛坯和可验证的三维计算产物。']),
  release: capability(['开发数据禁止正式发布、下发和知识回写。']) };
}

// Keep the exact V2 and supplement bytes in the task. Historical reads never open the live registry.
export function freezeSource(task, details, record) {
  if (record.source.trust !== 'DEVELOPMENT_ONLY' || (task.planningSource && task.planningSource.id !== record.source.id)) {
    reject('PLANNING_SOURCE_UNTRUSTED', '只能绑定同一零件已登记的开发基准。');
  }
  const snapshots = details.manufacturingSnapshots ??= [];
  const bytes = gzipSync(JSON.stringify([record.raw, record.text])).toString('base64');
  const source = { ...record.source, snapshotSha256: hash(bytes) };
  const previous = snapshots.find(row => jsonSha256(row.source) === jsonSha256(source));
  const version = previous?.version ?? snapshots.length + 1;
  if (!previous) snapshots.push({ version, source, bytes, modelSha256: record.modelSha256, counts: record.counts });
  task.planningSource = source;
  return readSource(task, details, source);
}

export function readSource(task, details, source = task.planningSource) {
  const snapshot = details.manufacturingSnapshots?.find(row => jsonSha256(row.source) === jsonSha256(source));
  if (!snapshot || snapshot.source.trust !== 'DEVELOPMENT_ONLY' || snapshot.source.snapshotSha256 !== hash(snapshot.bytes)) {
    throw new LocalApiError(409, 'PLANNING_INPUT_INTEGRITY', '制造数据快照丢失或摘要不一致。');
  }
  const [raw, text] = JSON.parse(gunzipSync(Buffer.from(snapshot.bytes, 'base64')).toString('utf8'));
  if (hash(raw) !== source.rawSha256 || fileDigest(text) !== source.sha256) mismatch();
  const baseline = decode(text);
  const model = decode(raw);
  if (jsonSha256(model) !== snapshot.modelSha256) mismatch();
  return { id: task.id + ':manufacturing', taskId: task.id, version: snapshot.version, modelSha256: snapshot.modelSha256,
    [developmentBinding]: { ...baseline, source, counts: snapshot.counts, productionValidation: model.validation } };
}
