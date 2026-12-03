// @vitest-environment node
import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import { cadResultsRequest, saveCadResult } from './localCadResults.js';
import { taskRequest } from '../localTasks.js';
import { reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { createLocalAgentRoutes } from '../localAgentRoutes.js';

const planner = { person: { id: 'U1', name: '工艺员' }, allowedActions: ['task.read', 'task.create', 'task.operate'] };
const job = { jobId: 'job-1', fileName: 'A092.stp', inputKind: 'STEP' };
const feature = { id: 'M-1', name: '环槽', type: 'groove', scope: 'part', status: 'confirmed', faceIds: ['F1'] };
const result = { features: [feature], geometry: [{ id: 'F1' }], pmi: { annotations: [] } };

function database() {
  return { tasks: [], 'task-details': [], 'parameter-suggestions': [], features: [{ id: 'demo' }], 'route-operations': [{ code: 'DEMO' }],
    scenes: [{ id: 'SC', name: '航空装配' }], 'part-types': [{ id: 'PT', name: '轴类' }], workflows: [{ id: 'WF', name: '编制', partType: '轴类' }],
    'workflow-versions': [{ id: 'V', workflowId: 'WF', version: 'V1', status: 'PUBLISHED', nodes: [{ key: 'features', label: '特征', viewKey: 'features' }] }] };
}

test('saves a frozen version and publishes it to a single task using real CAD features', () => {
  const db = database();
  const base = { revision: 0, features: [feature], ignored: [] };
  const saved = saveCadResult(db, planner, job, result, base);
  expect(saveCadResult(db, planner, job, result, base).id).toBe(saved.id);
  const reviewed = reviewManufacturingRequirement(result, base, planner, { requirementId: 'feature:M-1:roughness',
    status: 'confirmed', value: 'Ra 1.6 μm', reason: '技术文件 §3' }, undefined, job.jobId);
  const newer = saveCadResult(db, planner, job, result, reviewed);
  expect(newer.version).toBe(2);
  expect(cadResultsRequest(db, planner, 'GET', saved.id).payload.requirements).toEqual([]);
  expect(cadResultsRequest(db, planner, 'GET')[0]).not.toHaveProperty('payload');
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const task = cadResultsRequest(db, planner, 'POST', newer.id, 'publish', form);
  expect(cadResultsRequest(db, planner, 'POST', newer.id, 'publish', form)).toEqual(task);
  expect(db.tasks).toHaveLength(1);
  const node = taskRequest(db, ['tasks', task.taskId, 'nodes', 'features'], 'GET', undefined, planner);
  expect(node.features[0]).toMatchObject({ id: 'M-1', requirement: expect.stringContaining('Ra 1.6 μm') });
  expect(node.route).toEqual([]);
  expect(cadResultsRequest(db, { ...planner, person: { id: 'U2' } }, 'GET')).toEqual([]);
});

test('blocks saving unreviewed machining features and publishing unresolved mandatory requirements', () => {
  const db = database();
  expect(() => saveCadResult(db, planner, job, result, { revision: 0, features: [{ ...feature, status: 'pending' }] })).toThrow();
  const review = reviewManufacturingRequirement(result, { revision: 0, features: [feature] }, planner, {
    requirementId: 'feature:M-1:roughness', status: 'pending', required: true,
  }, undefined, job.jobId);
  const saved = saveCadResult(db, planner, job, result, review);
  expect(saved.blockingRequirements).toBe(1);
  expect(() => cadResultsRequest(db, planner, 'POST', saved.id, 'publish', {})).toThrow('必核');
  expect(db.tasks).toHaveLength(0);
});

test('deletes only the owner’s archived version and never reuses its version number', () => {
  const db = database();
  const review = { revision: 0, features: [feature], ignored: [] };
  const older = saveCadResult(db, planner, job, result, review);
  const saved = saveCadResult(db, planner, job, result, { ...review, revision: 1 });
  const readOnly = { ...planner, allowedActions: ['task.read'] };
  const otherOwner = { ...planner, person: { id: 'U2' } };
  const archiveWriter = { ...planner, allowedActions: ['task.read', 'task.cad.save'] };

  expect(() => cadResultsRequest(db, readOnly, 'DELETE', saved.id)).toThrow(expect.objectContaining({ status: 403 }));
  expect(() => cadResultsRequest(db, otherOwner, 'DELETE', saved.id)).toThrow(expect.objectContaining({ status: 404 }));
  expect(cadResultsRequest(db, archiveWriter, 'DELETE', saved.id)).toEqual({ id: saved.id });
  expect(cadResultsRequest(db, planner, 'GET').map(row => row.id)).toEqual([older.id]);
  expect(() => cadResultsRequest(db, planner, 'GET', saved.id)).toThrow(expect.objectContaining({ status: 404 }));
  expect(db['cad-results'].find(row => row.id === saved.id)).not.toHaveProperty('payload');
  expect(saveCadResult(db, planner, job, result, { ...review, revision: 1 })).toMatchObject({ version: 3 });
});

test('keeps a CAD archive referenced by a published task', () => {
  const db = database();
  const saved = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  const task = cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });

  expect(() => cadResultsRequest(db, planner, 'DELETE', saved.id)).toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_IN_USE' }));
  expect(cadResultsRequest(db, planner, 'GET', saved.id)).toMatchObject({ status: 'published', taskId: task.taskId });
});

test('delivers published evidence to the task reasoning gateway', async () => {
  const db = database();
  db.users = [{ ...planner.person, roleId: 'planner', status: '启用' }];
  db.settings = { agentConfigs: [{ id: 'reasoner', kind: 'PROCESS_REASONING', name: '推理', enabled: true,
    environment: 'dev', connectionKey: 'gateway', definitionId: 'cad-process' }],
  connections: [{ key: 'gateway', protocol: 'AGENT_API' }] };
  db['workflow-versions'][0].taskAgentId = 'reasoner';
  const original = { revision: 0, features: [{ ...feature, requirements: { tolerance: '待核猜测' } }] };
  const review = reviewManufacturingRequirement(result, original, planner, {
    requirementId: 'feature:M-1:roughness', status: 'confirmed', value: 'Ra 1.6 μm', reason: '技术文件 §3',
  }, undefined, job.jobId);
  const saved = saveCadResult(db, planner, job, result, review);
  const task = cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });
  const fetchMock = vi.fn().mockResolvedValue(new Response('data: {"type":"AGENT_END"}\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const routes = createLocalAgentRoutes({ transaction: handler => handler(db) }, { baseUrl: 'http://localhost:33000', token: 'test' });
    const url = new URL(`/tasks/${task.taskId}/agent-conversation`, 'http://local.invalid');
    const res = Object.assign(new EventEmitter(), { writeHead: vi.fn(), write: vi.fn(), end: vi.fn() });
    const send = () => routes.match(url.pathname, 'POST')({ method: 'POST', role: 'U1', url, data: { message: '拟定工艺路线' } }, res);
    await expect(send()).rejects.toMatchObject({ code: 'PLANNING_INPUT_NOT_FOUND' });
    const frozen = taskRequest(db, ['tasks', task.taskId, 'planning-input'], 'POST', {
      expectedRevision: 1, conditions: { material: '试验牌号', materialEvidence: '测试证据', batchSize: 3 },
    }, planner);
    await send();
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.prompt).toContain(saved.id);
    expect(request.prompt).toContain('"parameter":"Ra","value":1.6,"unit":"um"');
    expect(request.prompt).toContain(frozen.sha256);
    expect(db['agent-conversations'][0].planningRun.inputId).toBe(frozen.inputId);
    expect(request.prompt).toContain('M-1');
    expect(request.prompt).not.toContain('待核猜测');
  } finally { vi.unstubAllGlobals(); }
});

test('freezes isolated inputs, preserves prior versions and checks owner and archive integrity', () => {
  const db = database();
  db['workflow-versions'][0].nodes.push({ key: 'candidate', label: '候选', viewKey: 'routeProposal' });
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const makeTask = (key, code) => {
    const partFeature = { ...feature, id: key, code };
    const source = { ...result, features: [partFeature] };
    const review = { revision: 1, features: [partFeature] };
    const saved = saveCadResult(db, planner, { ...job, jobId: key }, source, review);
    return cadResultsRequest(db, planner, 'POST', saved.id, 'publish', form);
  };
  const first = makeTask('rod-1', 'SHAFT_RING_GROOVE');
  const second = makeTask('rod-2', 'SHAFT_EXTERNAL_CYLINDER');
  const answers = [{ itemKey: 'material', value: '40Cr' }, { itemKey: 'materialEvidence', value: '样件测试依据' },
    { itemKey: 'batchSize', value: '8' }];
  taskRequest(db, ['tasks', first.taskId, 'nodes', 'features', 'actions'], 'POST', { expectedRevision: 1, answers }, planner);
  const current = (id, inputId) => taskRequest(db, ['tasks', id, 'planning-input', inputId], 'GET', undefined, planner);
  const revised = (id, expectedRevision, batchSize) => taskRequest(db, ['tasks', id, 'planning-input'], 'POST', {
    expectedRevision, conditions: { material: '40Cr', materialEvidence: '样件测试依据', batchSize },
  }, planner);
  const firstInput = current(first.taskId);
  expect(firstInput.features.map(row => row.code)).toEqual(['SHAFT_RING_GROOVE']);
  expect(() => revised(first.taskId, 1, 9)).toThrow();
  const secondInput = revised(first.taskId, 2, 12);
  expect(secondInput.inputVersion).toBe(2);
  expect(secondInput.sha256).not.toBe(firstInput.sha256);
  expect(current(first.taskId, firstInput.inputId)).toEqual(firstInput);
  expect(revised(first.taskId, 3, 12).inputVersion).toBe(2);
  expect(revised(second.taskId, 1, 3).features.map(row => row.code)).toEqual(['SHAFT_EXTERNAL_CYLINDER']);
  expect(() => taskRequest(db, ['tasks', first.taskId, 'planning-input'], 'GET', undefined, {
    ...planner, person: { ...planner.person, id: 'U2' },
  })).toThrow();
  const entry = db['cad-results'].find(row => row.id === first.analysisResultId);
  entry.payload.manufacturingModel.features[0].code = 'changed';
  expect(() => current(first.taskId)).toThrow();
  db['cad-results'] = db['cad-results'].filter(row => row.id !== first.analysisResultId);
  expect(() => taskRequest(db, ['tasks', first.taskId, 'nodes', 'features'], 'GET', undefined, planner)).toThrow();
});

test('keeps historical archive records readable and prevents legacy text from becoming planning facts', () => {
  const db = database();
  const { id } = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  const current = db['cad-results'][0];
  const { manufacturingModel: MODEL, ...legacy } = current.payload;
  current.payload = { ...legacy, schemaVersion: 1 };
  delete current.modelSha256;
  delete current.payloadSha256;
  expect(cadResultsRequest(db, planner, 'GET', id).payload.schemaVersion).toBe(1);
  expect(() => cadResultsRequest(db, planner, 'POST', id, 'publish', {})).toThrow('复核');
  const next = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  expect(next.version).toBe(2);
  expect(cadResultsRequest(db, planner, 'GET', id).payload.schemaVersion).toBe(1);
});

test('leaves files and tasks unchanged when publish validation fails', () => {
  const db = database();
  const saved = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  expect(() => cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'missing' })).toThrow();
  expect(db.tasks).toEqual([]);
  expect(db.files).toBeUndefined();
  expect(db['cad-results'][0].status).toBe('saved');
});
