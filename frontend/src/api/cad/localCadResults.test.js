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
    status: 'confirmed', value: 'Ra 1.6 μm', reason: '技术文件 §3' });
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
  });
  const saved = saveCadResult(db, planner, job, result, review);
  expect(saved.blockingRequirements).toBe(1);
  expect(() => cadResultsRequest(db, planner, 'POST', saved.id, 'publish', {})).toThrow('必核');
  expect(db.tasks).toHaveLength(0);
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
  });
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
    await routes.match(url.pathname, 'POST')({ method: 'POST', role: 'U1', url, data: { message: '拟定工艺路线' } }, res);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.prompt).toContain(saved.id);
    expect(request.prompt).toContain('Ra 1.6 μm');
    expect(request.prompt).toContain('M-1');
    expect(request.prompt).not.toContain('待核猜测');
  } finally { vi.unstubAllGlobals(); }
});
