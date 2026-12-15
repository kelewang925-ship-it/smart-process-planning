// @vitest-environment node
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { demoRequest } from '../demoTransport.js';
import { taskRequest, boundCadArchive } from '../localTasks.js';
import { localIdentity } from '../localAccounts.js';
import { createPlanningSources, readSource } from './planningSources.js';
import { inspectManufacturingFile, validatePlanningSnapshot } from './planningValidation.js';
import { jsonSha256, manufacturingPlanningFacts } from './manufacturingModel.js';
import { validManufacturingValue } from './manufacturingValues.js';
import { assemblePlanningInput, preparePlanningConditions, verifiedPlanningInput } from './processPlanningInput.js';
import { changeInference } from './processInference.js';
import { cadPublicationDecision, cadPublicationMetrics } from './cadPublication.js';
import { prepareReleaseDelivery, releaseIssues } from './processRelease.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const sources = createPlanningSources(root);
const load = (id, planning = false) => readFileSync(root + 'standard-manufacturing-data/' +
  (planning ? 'planning-baselines/' + id + '.planning.json' : 'samples/' + id + '.manufacturing.json'), 'utf8');
const registered = id => ({ kind: 'standard', ...sources.list().find(row => row.id === id) });
const upload = content => ({ kind: 'import', fileName: 'upload.json', content });
const conditionsFor = preview => ({ blankSource: '开发测试预设',
  ...Object.fromEntries(preview.assumptions.map(item => [item.key, item.value])) });
const create = (source, conditions) => ({ source, partTypeId: 'PT-01', sceneId: 'S-01', workflowVersionId: 'WF-01:V1.2', conditions });
const ids = rows => rows.map(row => row.id).sort();
const distinct = values => [...new Set(values)].sort();

function fixture() {
  // Use the real local catalogs, but never read or save an operator's task/archive files.
  const tables = ['part-types', 'scenes', 'workflows', 'workflow-nodes', 'workflow-versions', 'knowledge', 'rules',
    'resources', 'settings', 'users', 'cutting-params', 'time-quotas'];
  const db = { tasks: [], 'task-details': [], 'parameter-suggestions': [], 'cad-results': [], 'route-operations': [{ id: 'demo' }],
    ...Object.fromEntries(tables.map(key => [key, JSON.parse(readFileSync(root + 'frontend/src/api/data/' + key + '.json', 'utf8').replace(/^\uFEFF/, ''))])) };
  const call = (path, data, planningSources = sources, role = 'planner') =>
    demoRequest(db, new URL('http://local/tasks' + path), { role, method: data ? 'POST' : 'GET', data, planningSources });
  return { db, call, preview: source => call('/planning-sources/preview', { source }) };
}

const cases = [
  ['A092-0003', 22, 6, 50, 15, 31, 67, 0],
  ['A095-0007', 19, 4, 42, 9, 27, 58, 2],
];

for (const [id, roots, references, total, pmi, relations, blockers, conflicts] of cases) {
  test(id + ' 原稿生产门禁、审核和空投影保持有效', () => {
    const model = JSON.parse(load(id));
    const validation = inspectManufacturingFile(model);
    expect(validation.blockingIssues).toHaveLength(blockers);
    expect(model.requirements).toHaveLength(total);
    expect(model.requirements.every(row => row.normalizedValue == null)).toBe(true);
    expect(model.requirements.filter(row => row.conflict)).toHaveLength(conflicts);
    const facts = manufacturingPlanningFacts(model);
    for (const key of ['features', 'requirements', 'relations', 'datums']) expect(facts[key]).toEqual([]);
    const payload = { schemaVersion: 2, manufacturingModel: model, geometry: model.geometry.faces };
    const { jobId, lineageId, reviewRevision } = model.source;
    const task = { id: 'preview' };
    const entry = { id: 'draft', version: 1, taskId: task.id, payload, jobId, lineageId, reviewRevision,
      modelSha256: jsonSha256(model), payloadSha256: jsonSha256(payload), development: JSON.parse(load(id, true)) };
    expect(cadPublicationDecision(cadPublicationMetrics(payload)).mode).toBe('blocked');
    const raw = assemblePlanningInput({ task, entry, conditions: preparePlanningConditions() });
    const input = verifiedPlanningInput({ planningInputs: [raw] }, entry);
    expect(input.material.grade).toBeNull();
    expect(() => changeInference(null, input, 'draft', {}, 'planner')).toThrowError(expect.objectContaining({ code: 'PLANNING_INPUT_BLOCKED' }));
  });

  test(id + ' 真实任务冻结、分析和候选路线均精确消费当前样本', () => {
    const { db, call, preview } = fixture();
    const before = load(id);
    const original = JSON.parse(before);
    const source = registered(id);
    const data = preview(source);
    expect(data.counts).toMatchObject({ roots, references, requirements: total, structuredPmi: pmi, relations, conflicts });
    expect(data.readiness.analysis.ready && data.readiness.route.ready).toBe(true);
    for (const key of ['detail', 'geometry', 'release']) expect(data.readiness[key].ready).toBe(false);
    const { taskId } = call('', create(source, conditionsFor(data)));
    const path = '/' + taskId;
    const task = call(path);
    const details = db['task-details'][0];
    expect(task.manufacturingSnapshots).toBeUndefined();
    expect(task.analysisResultId).toBeUndefined();
    expect(task.route).toEqual([]);
    const raw = details.planningInputs[0];
    validatePlanningSnapshot(raw);
    const frozen = verifiedPlanningInput(details, readSource(task, details));
    const input = call(path + '/planning-input');
    expect(input.sha256).toBe(frozen.sha256);
    expect(input.part.partNumber).toBe(id);
    expect(input.productionValidation.blockingIssues).toHaveLength(blockers);
    expect(input.validation.finalBlockingIssues).toContain('DEVELOPMENT_ONLY');
    expect(input.assumptions).toHaveLength(3);
    expect(input.assumptions.every(row => row.status === 'TEST_ASSUMPTION' && row.reason && row.scope)).toBe(true);
    expect(input.material).toMatchObject({ grade: original.design.material.grade, condition: null, review: null });
    expect(input.material.evidenceRefs.length).toBeGreaterThan(0);
    expect(input.datums).toEqual([]);
    expect(input.datumEvidence.length).toBeGreaterThan(0);
    expect(input.unresolved.length).toBeGreaterThan(0);
    expect(input.features).toHaveLength(roots + references);
    expect(input.features.every(row => row.faceIds.length && Object.keys(row.parameters).length)).toBe(true);
    expect(input.requirements).toHaveLength(17);
    expect(input.requirements.every(row => validManufacturingValue(row.kind, row.normalizedValue) && row.evidenceIds.length)).toBe(true);
    expect(input.requirements.some(row => row.featureIds.length)).toBe(true);
    expect(input.requirements.some(row => original.requirements.find(item => item.id === row.id)?.conflict)).toBe(false);
    expect(input.resourceLedger.sha256).toBe(jsonSha256(db.resources));
    for (const key of ['resources', 'knowledge', 'rules']) {
      expect(input.catalogVersions[key]).toBe(jsonSha256(frozen.catalogVersions[key].snapshot));
    }
    const run = call(path + '/inference/draft', { expectedRevision: task.revision, geometryMode: 'STRUCTURED' });
    expect(run.status).toBe('WAITING_ROUTE_REVIEW');
    expect(run.inputSha256).toBe(frozen.sha256);
    expect(run.context.relations).toHaveLength(relations);
    expect(run.context.requirements).toEqual(frozen.facts.requirements);
    expect(run.context.datumEvidence).toEqual(input.datumEvidence);
    expect(run.context.features.map(row => row.parameters)).toEqual(input.features.map(row => row.parameters));
    const operations = run.route.operations;
    expect(run.route.issues).toEqual([]);
    expect(distinct(operations.flatMap(row => row.featureIds))).toEqual(ids(input.features.filter(row => row.machiningRoot)));
    expect(distinct(operations.flatMap(row => row.requirementIds))).toEqual(ids(input.requirements));
    expect(operations.some(row => row.method !== 'INSPECT' && row.featureIds.length)).toBe(true);
    expect(call(path + '/inference').run).toEqual(run);
    expect(call(path)).toMatchObject({ currentNode: '候选路线试运行完成', todoCount: 0 });
    expect(load(id)).toBe(before);
  }, 15000);
}

test('开发环境边界、权限与外部调用隔离，禁止发布、下发及写回', () => {
  const { db, call } = fixture();
  const catalogs = () => jsonSha256([db.knowledge, db.rules, db.resources, db.instances, db['cad-results']]);
  const before = catalogs();
  expect(call('/planning-sources', undefined, null)).toEqual({ enabled: false, samples: [] });
  const data = create(registered(cases[0][0]), {});
  expect(() => call('', data, null)).toThrow();
  expect(() => call('', { ...data, taskMode: 'CAD' })).toThrow();
  expect(() => call('', data, sources, 'maintainer')).toThrow();
  const { taskId } = call('', data);
  const path = '/' + taskId;
  const task = call(path);
  expect(call('', undefined, null)).toEqual([]);
  expect(() => call(path, undefined, null)).toThrow();
  expect(() => taskRequest(db, ['tasks', taskId], 'GET', undefined, localIdentity(db))).toThrow();
  expect(() => boundCadArchive(db, task)).toThrow();
  const revision = { expectedRevision: task.revision };
  for (const suffix of ['deliveries', 'finalize', 'inference/finalize', 'inference/ai-draft', 'inference/supersede', 'route', 'nodes/features/actions']) {
    expect(() => call(path + '/' + suffix, revision)).toThrowError(expect.objectContaining({ code: 'DEVELOPMENT_ONLY' }));
  }
  expect(() => call(path + '/inference/draft', { ...revision, geometryMode: 'L2' })).toThrow();
  expect(() => call(path + '/planning-input', { ...revision, source: registered(cases[1][0]) })).toThrow();
  const input = db['task-details'][0].planningInputs[0];
  expect(releaseIssues({}, input)[0].code).toBe('DEVELOPMENT_ONLY');
  expect(() => prepareReleaseDelivery({}, input)).toThrow();
  expect(input.assumptions).toEqual([]);
  expect(catalogs()).toBe(before);
});

test('导入原稿与基准按登记摘要复取，其他文件不能通过自报审核获得权限', () => {
  const { preview, call } = fixture();
  const id = cases[1][0];
  const raw = load(id);
  for (const content of [raw, load(id, true)]) {
    const source = upload(content);
    expect(preview(source).canCreate).toBe(true);
    const { taskId } = call('', create(source, {}));
    expect(call('/' + taskId + '/planning-input').planningSource.imported.fileName).toBe('upload.json');
  }
  const other = JSON.parse(raw);
  other.part.partNumber = 'OTHER';
  other.standard.partId = 'OTHER';
  other.source.jobId = 'external';
  other.features[0].status = 'confirmed';
  other.validation = { ...other.validation, status: 'valid', readiness: 'ready_for_final_planning' };
  other.trust = 'GEOMETRY_VERIFIED';
  const forged = upload(JSON.stringify(other).replaceAll(JSON.parse(raw).source.jobId, 'external'));
  const view = preview(forged);
  expect(view.canCreate).toBe(false);
  expect(view.facts.features).toEqual([]);
  expect(() => call('', create(forged, {}))).toThrow();
  expect(() => preview(upload('{]'))).toThrow();
  expect(() => preview({ ...upload(raw), sha256: '0'.repeat(64) })).toThrow();
  expect(() => preview(upload(load(id, true).replace('TEST_ASSUMPTION', 'confirmed')))).toThrow();
  for (const mutate of [
    row => { row.schemaVersion = 3; }, row => { delete row.geometrySummary; },
    row => { row.source.originalSha256 = '0'.repeat(64); }, row => { row.features[0].id = row.features[1].id; },
    row => { row.geometry.faces[0].edgeIds.pop(); }, row => { row.relations[0].featureIds.push('missing'); },
    row => { row.features[0].childFeatureIds.push(row.features[0].id); },
    row => { row.requirements[0].candidateFaceIds = ['missing']; },
    row => { row.requirements[0].normalizedValue = { unit: 'kg', nominalValue: -2 }; },
  ]) {
    const invalid = JSON.parse(raw);
    mutate(invalid);
    expect(() => inspectManufacturingFile(invalid)).toThrow();
    expect(() => preview(upload(JSON.stringify(invalid)))).toThrow();
  }
}, 20000);

test('两个任务互不串用，离线重读与条件升版保持历史，篡改后拒绝回读', () => {
  const { db, call, preview } = fixture();
  const paths = cases.map(([id]) => {
    const source = registered(id);
    const { taskId } = call('', create(source, conditionsFor(preview(source))));
    return '/' + taskId;
  });
  const [a, b] = paths;
  const input = call(a + '/planning-input');
  const path = a + '/inference/draft';
  const runA = call(path, { expectedRevision: 1 });
  const runB = call(b + '/inference/draft', { expectedRevision: 1 });
  expect(ids(runA.context.features)).not.toEqual(ids(runB.context.features));
  expect(runA.route.operations.map(row => row.method)).not.toEqual(runB.route.operations.map(row => row.method));
  const offline = { load() { throw new Error('不应读活动样本'); } };
  db['workflow-nodes'] = [];
  expect(call(a, undefined, offline).nodes.length).toBeGreaterThan(0);
  const next = call(a + '/planning-input', { expectedRevision: 2, conditions: { batchSize: 12 } }, offline);
  expect(next.assumptions).toEqual([]);
  expect(next.change.previousSha256).toBe(input.sha256);
  expect(next.change.fields).toContain('production');
  expect(call(a + '/planning-input/' + input.inputId, undefined, offline)).toEqual(input);
  expect(call(a + '/inference', undefined, offline).run).toBeNull();
  expect(call(b + '/inference', undefined, offline).run).toEqual(runB);
  expect(call(path, { expectedRevision: 3 }, offline).inputSha256).toBe(next.sha256);
  const [first, second] = db['task-details'];
  first.planningInputs.at(-1).facts.features.pop();
  second.manufacturingSnapshots[0].bytes = 'changed';
  for (const p of paths) expect(() => call(p + '/planning-input')).toThrowError(expect.objectContaining({ code: 'PLANNING_INPUT_INTEGRITY' }));
}, 15000);
