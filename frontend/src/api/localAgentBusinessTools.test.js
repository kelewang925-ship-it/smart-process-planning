// @vitest-environment node
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { createLocalAgentRoutes } from './localAgentRoutes.js';
import { catalogRequest } from './localCatalog.js';
import { localIdentity } from './localAccounts.js';
import { defaultRoles } from './permissions.js';

const jobId = '00000000-0000-4000-8000-000000000001';
const connectionKey = 'test-platform';
const agent = (id, kind) => ({ id, kind, enabled: true, definitionId: id + '-definition', environment: 'test', connectionKey, version: 1 });
const fixture = () => ({
  settings: {
    intakeAgent: { agentConfigId: 'intake', catalogs: ['knowledge'], capabilities: { knowledge: ['search', 'count', 'create', 'update'] } },
    cadAnalysisAgent: { agentConfigId: 'cad' },
    agentConfigs: [agent('intake', 'CATALOG_INTAKE'), agent('cad', 'CAD_ANALYSIS')],
    connections: [{ key: connectionKey, protocol: 'AGENT_API' }],
  },
  knowledge: [
    { id: 'K-1', title: '轴径要求', content: '实际检验记录', table: '检验与质量', scope: '企业级', source: 'A1' },
    { id: 'K-2', title: '轴径个人草稿', content: 'PRIVATE', owner: '林工', scope: '个人级' },
  ],
  'knowledge-reviews': [],
});

function harness(db, analysis, ...replies) {
  const fetch = vi.fn().mockImplementation(async () => {
    const next = replies.shift();
    const payload = typeof next === 'function' ? next() : next;
    return new Response(`data: ${JSON.stringify({ type: 'TEXT_BLOCK_DELTA', delta: JSON.stringify(payload) })}\n\ndata: {"type":"AGENT_END"}\n\n`,
      { headers: { 'Content-Type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', fetch);
  const routes = createLocalAgentRoutes({ transaction: async op => op(db) },
    { baseUrl: 'http://localhost:33000', token: 'test', businessTools: true }, analysis);
  return {
    fetch,
    promptAt: index => JSON.parse(fetch.mock.calls[index][1].body).prompt,
    post: (path, data, role = 'planner') => routes.match(path, 'POST')({
      role, data, url: new URL(path, 'http://localhost'),
    }, new EventEmitter()),
  };
}

afterEach(() => vi.unstubAllGlobals());

it('carries the steel ruler intake request into a follow-up with no catalog matches', async () => {
  const db = fixture();
  db.settings.intakeAgent.catalogs = ['resources'];
  db.settings.intakeAgent.capabilities.resources = ['search', 'create'];
  db.resources = [];
  const fields = { name: '钢板尺', kind: '量具', spec: '0-1000、0-150、0-200、0-300、0-500' };
  const first = `我需要添加一个量具，名称叫钢板尺，型号规格有${fields.spec}`;
  const run = harness(db, null, { skill: 'library-navigation', tool: 'search_library_records', args: { query: '钢板尺' } },
    { answer: '钢板尺草稿，精度待核。' },
    { answer: '建议新增钢板尺，精度待核对。' }, { draft: fields });
  await expect(run.post('/catalog/resources/assistant', {
    question: '可以，完善草稿', previousQuestions: [first],
  }, 'maintainer')).resolves.toMatchObject({ items: [], answer: '钢板尺草稿，精度待核。' });
  for (const index of [0, 1]) {
    expect(run.promptAt(index)).toContain(first);
    expect(run.promptAt(index)).toContain('可以，完善草稿');
  }
  const draft = await run.post('/intake-drafts', { target: 'resources', description: '可以，完善草稿', fromConversation: true,
    previousQuestions: [first] }, 'maintainer');
  expect(run.promptAt(2)).toContain(first);
  expect(run.promptAt(3)).toContain('上一轮回复无法填入表单');
  expect(draft).toMatchObject({ fields, approvalRequired: true });
  const reviewer = localIdentity(db, 'maintainer');
  const preview = catalogRequest(db, ['intake-drafts', draft.id], 'PATCH', { fields }, reviewer);
  expect(db.resources).toEqual([]);
  const saved = catalogRequest(db, ['intake-drafts', draft.id, 'commit'],
    'POST', { confirmationId: preview.confirmationId }, reviewer);
  expect(saved).toMatchObject(fields);
});

it('does not create an intake draft when both draft replies are unstructured', async () => {
  const db = fixture();
  const run = harness(db, null, { answer: '建议新增，缺少精度。' }, { draft: { title: [], scope: '公开' } });
  await expect(run.post('/intake-drafts', { target: 'knowledge', description: '添加检验条目', fromConversation: true }))
    .rejects.toMatchObject({ code: 'INVALID_AGENT_DRAFT' });
  expect(run.fetch).toHaveBeenCalledTimes(2);
  expect(db['intake-drafts']).toBeUndefined();
});

it('uses the actual catalog search chosen by the agent and keeps private data out of model and citations', async () => {
  const db = fixture();
  const run = harness(db, null, { skill: 'library-navigation', tool: 'search_library_records', args: { query: '轴径' } },
    { answer: '依据 K-1。' });
  const response = await run.post('/catalog/knowledge/assistant', { question: '核对直径' });
  expect(response.items.map(row => row.id)).toEqual(['K-1']);
  expect(run.promptAt(0)).not.toContain('实际检验记录');
  expect(run.promptAt(1)).toContain('实际检验记录');
  expect(run.promptAt(1)).not.toContain('PRIVATE');
  expect(db['agent-tool-audit']).toMatchObject([{ userId: 'U-01', status: 'ok', tool: 'search_library_records' }]);
});

it('stops after a binding is revoked before any evidence is returned', async () => {
  const db = fixture();
  const run = harness(db, null, () => {
    db.settings.intakeAgent.catalogs = [];
    return { skill: 'library-navigation', tool: 'search_library_records', args: { query: '轴径' } };
  });
  await expect(run.post('/catalog/knowledge/assistant', { question: '查轴径', userId: 'U-02' }))
    .rejects.toMatchObject({ code: 'AGENT_CONTEXT_CHANGED' });
  expect(run.fetch).toHaveBeenCalledOnce();
  expect(db['agent-tool-audit']).toMatchObject([{ userId: 'U-01', status: 'denied' }]);
});

it('uses topology from the pinned job and denies CAD access to catalog or mutation tools', async () => {
  const db = fixture();
  const analysis = vi.fn().mockResolvedValue({ jobId, status: 'SUCCEEDED', review: { revision: 4 }, result: {
    features: [], geometry: [{ id: 'F1' }, { id: 'F2' }], topology: { edges: [{ id: 'E1', faceIds: ['F1', 'F2'] }] },
  } });
  const run = harness(db, analysis, { skill: 'library-navigation', tool: 'search_library_records', args: { query: '轴径' } },
    { skill: 'geometry-analysis', tool: 'get_face_adjacency', args: { faceId: 'F1' } }, { answer: 'E1 连接两个面。' });
  await expect(run.post(`/cad-analysis/jobs/${jobId}/assistant`, { question: '重新解析并检查邻接边' }))
    .resolves.toMatchObject({ jobId, revision: 4 });
  expect(run.promptAt(0)).not.toContain('E1');
  expect(run.promptAt(2)).toContain('"faceIds":["F1","F2"]');
  expect(db['agent-tool-audit'].map(row => row.status)).toEqual(['denied', 'ok']);
  expect(analysis.mock.calls.every(([args]) => args.method === 'GET' && args.jobId === jobId)).toBe(true);
});

it('blocks raw commits, cross-user access, stale templates and repeated writes with changed confirmation', async () => {
  const db = fixture();
  const fields = { title: '轴径录入', content: '根据记录录入', table: '检验与质量', scope: '个人级', source: 'A1' };
  const run = harness(db, null, { skill: 'change-control', tool: 'get_intake_target', args: {} },
    { answer: JSON.stringify(fields) });
  const draft = await run.post('/intake-drafts', { target: 'knowledge', description: '录入' });
  const apply = (method, action, data, role = 'planner') => catalogRequest(db, ['intake-drafts', draft.id, action],
    method, data, localIdentity(db, role));
  expect(draft.approvalRequired).toBe(true);
  expect(() => apply('POST', 'commit', { fields })).toThrow(/确认服务端/);
  const preview = apply('PATCH', undefined, { fields });
  expect(db.knowledge).toHaveLength(2);
  const commit = { confirmationId: preview.confirmationId };
  expect(() => apply('POST', 'commit', commit, 'maintainer')).toThrow(/本人/);
  expect(() => apply('POST', 'commit', { ...commit, fields: { ...fields, title: '篡改' } })).toThrow(/确认服务端/);
  db['catalog-categories'] = { K02: { catalog: 'knowledge', code: 'K02', schemaVersion: 2, sortOrder: 2 } };
  expect(() => apply('POST', 'commit', commit)).toThrow(/模板已变化/);
  delete db['catalog-categories'];
  const saved = apply('POST', 'commit', commit);
  expect(apply('POST', 'commit', commit)).toEqual(saved);
  expect(db.knowledge).toHaveLength(3);
  expect(db['agent-tool-audit'].filter(row => row.tool === 'confirm_intake')).toHaveLength(1);
  expect(apply('GET')).toMatchObject({ status: 'SAVED', resultId: saved.id });
});

it('checks catalog duplicates and validates the proposed fields without writing any records', async () => {
  const db = fixture();
  const fields = { title: '轴径要求', content: '待核对', table: '检验与质量', scope: '个人级', source: 'A1' };
  const run = harness(db, null,
    { skill: 'data-validation', tool: 'check_duplicate_records', args: { name: '轴径要求', identifier: 'k-2' } },
    { skill: 'data-validation', tool: 'validate_record_data', args: { values: { title: fields.title } } },
    { skill: 'data-validation', tool: 'validate_record_data', args: { values: fields } },
    { answer: JSON.stringify(fields) });
  const draft = await run.post('/intake-drafts', { target: 'knowledge', description: '录入' });
  expect(run.promptAt(1)).toContain('"match":"NAME"');
  expect(run.promptAt(1)).not.toContain('K-2');
  expect(run.promptAt(1)).not.toContain('PRIVATE');
  expect(run.promptAt(2)).toContain('"valid":false');
  expect(run.promptAt(3)).toContain('"valid":true');
  expect(draft.approvalRequired).toBe(true);
  expect(db.knowledge).toHaveLength(2);
  expect(db['knowledge-reviews']).toHaveLength(0);
});

it('rejects an ownership field smuggled into tool validation', async () => {
  const db = fixture();
  const run = harness(db, null,
    { skill: 'data-validation', tool: 'validate_record_data', args: { values: { title: '轴径', ownerId: 'U-02' } } },
    { answer: '{"title":"轴径"}' });
  const draft = await run.post('/intake-drafts', { target: 'knowledge', description: '录入' });
  expect(run.promptAt(1)).toContain('INVALID_INTAKE_FIELDS');
  expect(draft.ownerId).toBe('U-01');
  expect(db.knowledge).toHaveLength(2);
});

it('sends an internal current-library permission summary and refreshes it between tool rounds', async () => {
  const db = fixture();
  const run = harness(db, null, () => {
    db.settings.roles = defaultRoles.map(role => role.key === 'planner'
      ? { ...role, actions: role.actions.filter(action => action !== 'knowledge.write') } : role);
    return { skill: 'library-navigation', tool: 'check_operation_permission', args: { operation: 'create' } };
  }, { answer: '当前可以查询条目。' });
  const response = await run.post('/catalog/knowledge/assistant', {
    question: '能新增记录吗？', allowedActions: ['settings.write', 'rule.write'],
  });
  expect(run.promptAt(0)).toContain('内部权限上下文');
  expect(run.promptAt(0)).toContain('生成新增草稿');
  expect(run.promptAt(1)).toContain('页面可用操作：查看');
  expect(run.promptAt(1)).not.toContain('生成新增草稿');
  expect(run.promptAt(1)).toContain('FORBIDDEN');
  expect(run.promptAt(1)).not.toContain('settings.write');
  expect(response).not.toHaveProperty('permissionSummary');
  expect(JSON.stringify(db['agent-tool-audit'])).not.toContain('内部权限上下文');
});
