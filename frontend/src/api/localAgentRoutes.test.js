// @vitest-environment node

import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createLocalAgentRoutes } from './localAgentRoutes';
import { taskRequest } from './localTasks';
import { jsonSha256 } from './cad/manufacturingModel';

it('uses each workflow node’s bound agent and sends only that node’s frozen catalogs', async () => {
  const user = { person: { id: 'U-01' }, allowedActions: ['task.read', 'task.operate', 'knowledge.read', 'rule.read'] };
  const model = { schemaVersion: 2, source: { jobId: 'J', lineageId: 'J', reviewRevision: 1 }, part: { material: '45' },
    validation: { blockingIssues: [], issues: [] }, requirements: [], datums: [], relations: [], globalRequirements: [],
    features: [{ id: 'F1', code: 'SHAFT_OUTER_CYLINDER', name: '主外圆', status: 'confirmed', childFeatureIds: [],
      faceIds: ['S1'], parameters: { diameterMm: 40 } }] };
  const payload = { schemaVersion: 2, manufacturingModel: model };
  const task = { id: 'T1', ownerId: 'U-01', part: '轴类', analysisResultId: 'A', analysisResultVersion: 1,
    revision: 1, workflowVersionId: 'W', nodeKey: 'input' };
  const record = { status: '生效', reviewStatus: 'approved', scope: '企业级' };
  const db = { tasks: [task], 'task-details': [{ taskId: task.id }],
    'cad-results': [{ id: 'A', ownerId: 'U-01', taskId: task.id, version: 1, status: 'published', jobId: 'J',
      lineageId: 'J', reviewRevision: 1, payload, modelSha256: jsonSha256(model), payloadSha256: jsonSha256(payload) }],
    'workflow-versions': [{ id: 'W', nodes: [{ key: 'input', viewKey: 'features' },
      { key: 'route', viewKey: 'routeProposal', executor: 'AI', agentConfigId: 'route', allowedCatalogs: ['knowledge'] },
      { key: 'operations', viewKey: 'operations', executor: 'AI', agentConfigId: 'operations', allowedCatalogs: ['rules'] }] }],
    settings: { agentConfigs: ['route', 'operations'].map(id => ({ id, name: id, enabled: true, kind: 'PROCESS_REASONING',
      environment: 'dev', definitionId: id + '-definition', connectionKey: 'local' })), connections: [{ key: 'local', protocol: 'AGENT_API' }] },
    knowledge: [{ ...record, id: 'K-ONLY', title: '路线知识' }], rules: [{ ...record, id: 'R-ONLY', title: '工序规则', partType: '全部' }] };
  taskRequest(db, ['tasks', task.id, 'planning-input'], 'POST', { expectedRevision: 1,
    conditions: { blank: '棒料', blankSource: '试验', blankDimensionsMm: [50, 100], includeStockCut: false } }, user);
  const operation = (name, method, phaseId) => ({ name, method, phaseId, stage: method === 'INSPECT' ? 'INSPECTION' : 'FINAL_FORM',
    featureIds: ['F1'], retainedFeatureIds: method === 'INSPECT' ? ['F1'] : [], plannedSteps: [{ featureId: 'F1', name }] });
  const replies = [[operation('主轴身加工', 'TURN'), operation('检验', 'INSPECT')],
    [operation('车削主轴身', 'TURN'), { ...operation('检验', 'INSPECT'), retainedFeatureIds: [] }],
    [operation('精车外圆', 'TURN', 'PHASE-1'), operation('终检', 'INSPECT', 'PHASE-2')],
    [{ ...operation('按更新规则车削', 'TURN'), catalogRefs: [{ catalog: 'knowledge', id: 'K-ONLY' },
      { catalog: 'rules', id: 'R-ONLY' }, { catalog: 'knowledge', id: 'K-INVENTED' }] }, operation('检验', 'INSPECT')]];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (_, options) => {
    requests.push(JSON.parse(options.body));
    const event = { type: 'AGENT_RESULT', result: { content: [{ type: 'text', text: JSON.stringify({ operations: replies.shift() }) }] } };
    return new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  try {
    const routes = createLocalAgentRoutes({ transaction: fn => fn(db) }, { baseUrl: 'http://localhost:33000', token: 'test' });
    const run = (action, fields = {}) => {
      const url = new URL(`http://local.invalid/tasks/T1/inference/${action}`);
      return routes.match(url.pathname, 'POST')({ role: 'planner', url, data: { expectedRevision: task.revision, ...fields } }, new EventEmitter());
    };
    const draft = await run('ai-draft');
    expect(draft.outline.operations.map(row => row.name)).toEqual(['主轴身加工', '检验']);
    expect(draft.outline.issues).toEqual([]);
    const inputId = db['task-details'][0].planningInputs.at(-1).inputId;
    db['agent-conversations'] = [{ id: 'conversation', taskId: task.id, scope: 'node', nodeKey: 'route', workflowVersionId: 'W',
      runEpoch: null, inputId, agentConfigId: 'route', definitionId: 'route-definition', configVersion: null, messages: [
        { id: 'request', role: 'user', status: 'complete', text: '明确主轴身采用车削' },
        { id: 'suggestion', role: 'assistant', status: 'complete', text: '建议将主轴身加工改为车削主轴身。' },
      ] }];
    const revised = await run('ai-revise', { routeRevisionId: draft.route.id, suggestionId: 'suggestion' });
    expect(revised.outline.operations[0].name).toBe('车削主轴身');
    expect(db['agent-conversations'][0].messages.slice(-2)).toEqual(revised.messages);
    expect(revised.messages.at(-1).routeSuggestionId).toBe('suggestion');
    const edited = taskRequest(db, ['tasks', task.id, 'inference', 'edit-outline'], 'POST', { expectedRevision: task.revision, routeRevisionId: revised.route.id,
      operations: revised.outline.operations.map(row => row.id === 'PHASE-2' ? { ...row, name: '成品核查' } : row) }, user);
    expect(edited.outline.editedBy).toBe('U-01');
    const full = await run('ai-review', { routeRevisionId: edited.route.id });
    expect(full.route.operations.map(row => row.name)).toEqual(['精车外圆', '终检']);
    expect(requests.map(row => row.agentId)).toEqual(['route-definition', 'route-definition', 'operations-definition']);
    const context = requests.map(row => JSON.parse(row.prompt.split('\n').at(-1)));
    expect(context[0].catalogs).toEqual({ knowledge: [db.knowledge[0]] });
    expect(context[2].catalogs).toEqual({ rules: [db.rules[0]] });
    expect(context[0].facts.features[0]).toMatchObject({ id: 'F1', parameters: { diameterMm: 40 } });
    expect(context[1].instruction).toBe('明确主轴身采用车削');
    expect(context[1].suggestion).toBe('建议将主轴身加工改为车削主轴身。');
    expect(context[2].route.map(row => row.name)).toEqual(['车削主轴身', '成品核查']);
    const reopened = taskRequest(db, ['tasks', task.id, 'inference', 'reopen'], 'POST', {
      expectedRevision: task.revision, routeRevisionId: full.route.id,
    }, user);
    db.knowledge[0].title = '更新后的路线知识';
    const oldInputId = db['task-details'][0].planningInputs.at(-1).inputId;
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(run('ai-regenerate', { routeRevisionId: reopened.route.id })).rejects.toMatchObject({ code: 'AGENT_UPSTREAM_ERROR' });
    expect(db['task-details'][0].planningInputs.at(-1).inputId).toBe(oldInputId);
    expect(db['task-details'][0].inference).toEqual(reopened);
    const regenerated = await run('ai-regenerate', { routeRevisionId: reopened.route.id });
    expect(regenerated.route.sequence).toBe(reopened.route.sequence + 1);
    expect(regenerated.outline.operations[0].catalogRefs).toEqual([{ catalog: 'knowledge', id: 'K-ONLY' }]);
    expect(regenerated.outline.source.references).toEqual([{ catalog: 'knowledge', id: 'K-ONLY', title: '更新后的路线知识' }]);
    expect(regenerated.outline.source.catalogCounts).toEqual({ knowledge: 1 });
    expect(db['task-details'][0].planningInputs.at(-1)).toMatchObject({ inputVersion: 2,
      blank: db['task-details'][0].planningInputs[0].blank });
    expect(db['task-details'][0].inferenceHistory).toContainEqual(reopened);
    expect(JSON.parse(requests[3].prompt.split('\n').at(-1)).catalogs.knowledge[0].title).toBe('更新后的路线知识');
  } finally { vi.unstubAllGlobals(); }
});

it('streams CAD answer text before the agent finishes and validates operations only afterward', async () => {
  const jobId = '00000000-0000-4000-8000-000000000001';
  const db = { settings: { cadAnalysisAgent: { agentConfigId: 'cad' },
    agentConfigs: [{ id: 'cad', enabled: true, kind: 'CAD_ANALYSIS', environment: 'dev', definitionId: 'cad-definition', connectionKey: 'agent' }],
    connections: [{ key: 'agent', protocol: 'AGENT_API' }] } };
  const analysis = vi.fn().mockResolvedValue({ jobId, result: { geometry: [{ id: 'F1', meshKey: 'F1', triangleCount: 1 }], features: [] } });
  let upstream;
  const body = new ReadableStream({ start: controller => { upstream = controller; } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })));
  const frames = [];
  const res = Object.assign(new EventEmitter(), { writeHead: vi.fn(), write: value => frames.push(JSON.parse(value.slice(6))), end: vi.fn() });
  const url = new URL(`/cad-analysis/jobs/${jobId}/assistant`, 'http://local.invalid');
  const emit = event => upstream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
  try {
    const routes = createLocalAgentRoutes({ transaction: handler => handler(db) }, { baseUrl: 'http://localhost:33000', token: 'test' }, analysis);
    const pending = routes.match(url.pathname, 'POST')({ role: 'planner', url, stream: true, data: { question: '请解释这处几何特征' } }, res);
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '```json\n{"answer":"第一段' });
    await vi.waitFor(() => expect(frames).toContainEqual({ type: 'delta', text: '第一段' }));
    expect(res.end).not.toHaveBeenCalled();
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '\\n第二段","action":{"name":"highlight_faces","faceIds":["F1"]}}\n```' });
    await vi.waitFor(() => expect(frames).toContainEqual({ type: 'delta', text: '\n第二段' }));
    expect(frames.some(frame => frame.type === 'result')).toBe(false);
    emit({ type: 'AGENT_END' });
    upstream.close();
    await pending;
    expect(frames.at(-1)).toMatchObject({ type: 'result', payload: { answer: '第一段\n第二段', operation: { faceIds: ['F1'] } } });
    expect(res.end).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});

it('answers catalog questions with the bound definition and keeps personal records local', async () => {
  const db = {
    knowledge: [
      { id: 'K-1', title: '键槽检验', scope: '企业级', content: '公开检验要求' },
      { id: 'K-2', title: '键槽检验', scope: '个人级', owner: '林工', content: '个人草稿内容' },
      { id: 'K-3', title: '键槽检验', scope: '个人级', owner: '陈工', content: '他人草稿内容' },
    ],
    settings: {
      intakeAgent: { agentConfigId: 'intake', catalogs: ['knowledge'] },
      agentConfigs: [{ id: 'intake', enabled: true, kind: 'CATALOG_INTAKE', environment: 'dev',
        definitionId: 'bound-definition', connectionKey: 'agent', name: '录入智能体' }],
      connections: [{ key: 'agent', protocol: 'AGENT_API', endpoint: 'http://localhost:33000' }],
    },
  };
  const fetchMock = vi.fn().mockResolvedValue(new Response(
    'data: {"type":"TEXT_BLOCK_DELTA","delta":"请查看 K-1。"}\n\ndata: {"type":"AGENT_END"}\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const routes = createLocalAgentRoutes({ transaction: handler => handler(db) }, {
      baseUrl: 'http://localhost:33000', token: 'test-token',
    });
    const url = new URL('http://local.invalid/catalog/knowledge/assistant');
    const result = await routes.match(url.pathname, 'POST')({
      role: 'planner', data: { question: '键槽检验', filters: {} }, url,
    }, new EventEmitter());
    expect(result).toMatchObject({ source: 'AGENT', answer: '请查看 K-1。' });
    expect(result.items.map(row => row.id)).toEqual(['K-1', 'K-2']);
    const [upstream, options] = fetchMock.mock.calls[0];
    expect(upstream).toBe('http://localhost:33000/api/agent/executions');
    const payload = JSON.parse(options.body);
    expect(payload.agentId).toBe('bound-definition');
    expect(payload.prompt).toContain('公开检验要求');
    expect(payload.prompt).toContain('当前页面已确定目标库为知识库');
    expect(payload.prompt).toContain('"area":"knowledge"');
    expect(payload.prompt).not.toMatch(/个人草稿内容|他人草稿内容/);

    const count = (role, question, filters) => routes.match(url.pathname, 'POST')({
      role, data: { question, filters }, url, stream: true,
    }, new EventEmitter());
    expect(await count('planner', '现在知识库中有多少条知识？')).toMatchObject({ source: 'COUNT', total: 2, items: [] });
    expect(await count('planner', '当前库中有多少条数据')).toMatchObject({ source: 'COUNT', total: 2, items: [] });
    expect(await count('maintainer', '知识库条目总数', { scope: '企业级' })).toMatchObject({ source: 'COUNT', total: 1 });
    expect(await count('maintainer', '当前知识库有几条？', { scope: '场景级' })).toMatchObject({ source: 'COUNT', total: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const encoder = new TextEncoder();
    let control;
    const upstreamStream = new ReadableStream({ start: value => { control = value; } });
    fetchMock.mockResolvedValueOnce(new Response(upstreamStream, { headers: { 'Content-Type': 'text/event-stream' } }));
    const frames = [];
    const response = Object.assign(new EventEmitter(), {
      writeHead: vi.fn(), write: value => frames.push(JSON.parse(value.slice(6).trim())), end: vi.fn(),
    });
    const streaming = routes.match(url.pathname, 'POST')({
      role: 'planner', data: { question: '键槽检验' }, url, stream: true,
    }, response);
    const emit = event => control.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    emit({ type: 'THINKING_BLOCK_DELTA', delta: '内部权限上下文：可查看知识库' });
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '第一段' });
    await vi.waitFor(() => expect(frames.map(frame => frame.type)).toEqual(['references', 'process', 'delta']));
    expect(frames[1]).toEqual({ type: 'process', phase: 'thinking' });
    expect(payload.prompt).toContain('内部权限上下文');
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '第二段' });
    emit({ type: 'AGENT_END' });
    control.close();
    await streaming;
    expect(frames.at(-1)).toMatchObject({ type: 'result', answer: '第一段第二段' });
    expect(response.end).toHaveBeenCalledOnce();

    fetchMock.mockResolvedValueOnce(new Response(
      `data: ${JSON.stringify({ type: 'TEXT_BLOCK_DELTA', delta: '草稿如下\n```json\n{"title":"检验草稿"}\n```' })}\n\ndata: {"type":"AGENT_END"}\n\n`,
      { headers: { 'Content-Type': 'text/event-stream' } },
    ));
    const intakeUrl = new URL('http://local.invalid/intake-drafts');
    const draft = await routes.match(intakeUrl.pathname, 'POST')({
      role: 'planner', data: { target: 'knowledge', description: '键槽检测' }, url: intakeUrl,
    }, new EventEmitter());
    expect(draft).toMatchObject({ source: 'AGENT', fields: { title: '检验草稿' }, references: [{ id: 'K-1', name: '键槽检验' }] });
    const intakePayload = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(intakePayload.prompt).toContain('公开检验要求');
    expect(intakePayload.prompt).not.toMatch(/个人草稿内容|他人草稿内容/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('resolves the bound CAD skill against authorized job geometry and rejects unrecognized actions', async () => {
  const jobId = '00000000-0000-4000-8000-000000000001';
  const db = { settings: { cadAnalysisAgent: { agentConfigId: 'cad' },
    agentConfigs: [{ id: 'cad', enabled: true, kind: 'CAD_ANALYSIS', environment: 'dev', definitionId: 'cad-definition', connectionKey: 'agent' }],
    connections: [{ key: 'agent', protocol: 'AGENT_API' }] } };
  const job = { jobId, status: 'SUCCEEDED', fileName: 'shaft.step', review: { revision: 2 }, result: {
      geometry: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S001-F000125'].map(id => ({ id, kind: 'plane', meshKey: id, triangleCount: 4 })),
    features: [
      { id: 'G1', type: 'other', faceIds: ['S1', 'S2'] }, { id: 'G2', type: 'other', faceIds: ['S3'] },
      { id: 'M1', type: 'ring_groove', definition: { code: 'SHAFT_RING_GROOVE' }, faceIds: ['S1'], faceRoles: { bottom: ['S1'] }, parameters: { widthMm: 4 } },
      { id: 'F125', type: 'rounded_radial_slot', definition: { code: 'SHAFT_ROUNDED_RADIAL_SLOT' }, faceIds: ['S4', 'S5', 'S6'] },
    ],
    pmi: { status: 'graphic_only', annotations: [
      { annotationId: 'PMI:#11', annotationType: 'graphic', parseStatus: 'graphic_only',
        presentation: { name: '粗糙度.2', sourceCategory: 'surface roughness', polylines: [[[0, 0, 0], [1, 0, 0]]] },
        references: [{ mappingStatus: 'exact', geometryType: 'face', faceIds: ['S1'] }] },
      { annotationId: 'PMI:#12', annotationType: 'graphic', parseStatus: 'graphic_only',
        presentation: { name: '其他面的粗糙度', sourceCategory: 'surface roughness' },
        references: [{ mappingStatus: 'exact', geometryType: 'face', faceIds: ['S3'] }] },
    ] },
    manufacturingPlan: { skipped: [{ decision: 'threshold', definition: { code: 'SHAFT_RING_GROOVE' },
      faceRoles: { bottom: ['S1'], leftWall: ['S2'], rightWall: ['S3'] },
      parameters: { widthMm: 15, bottomLengthMm: 14.4, bottomDiameterMm: 50, leftDepthMm: 1.9, rightDepthMm: 1.9, startMm: 0, endMm: 15 },
    }] },
  } };
  const analysis = vi.fn().mockResolvedValue(job);
  const upstream = payload => new Response(`data: ${JSON.stringify({ type: 'TEXT_BLOCK_DELTA', delta: typeof payload === 'string' ? payload : JSON.stringify(payload) })}\n\ndata: {"type":"AGENT_END"}\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } });
  const fetchMock = vi.fn().mockResolvedValueOnce(upstream({ answer: '查看已使用的几何特征。', action: { name: 'highlight_used_geometry', faceIds: ['S3'] },
    evidenceFeatureIds: ['M1', 'FAKE'] })).mockResolvedValueOnce(upstream({ answer: '定位几何面。', action: { name: 'highlight_faces', faceIds: ['S1', 'S999'] } }))
    .mockResolvedValueOnce(upstream({ answer: '更新。', action: { name: 'delete_model' } }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const routes = createLocalAgentRoutes({ transaction: handler => handler(db) }, { baseUrl: 'http://localhost:33000', token: 'test' }, analysis);
    const url = new URL(`/cad-analysis/jobs/${jobId}/assistant`, 'http://local.invalid');
    const ask = (question = '核对这份 CAD 特征的加工依据', faceIds = ['S999']) => routes.match(url.pathname, 'POST')({ role: 'planner', url,
      data: { question, faceIds, featureId: 'G1' } }, new EventEmitter());
    const grooveFaces = ['S1', 'S2', 'S3'];
    expect(await routes.match('/cad-analysis/assistant', 'GET')({ role: 'planner' })).toMatchObject({ available: true });
    const pmi = await ask('当前特征的公差和粗糙度是什么？');
    expect(pmi).toMatchObject({ source: 'LOCAL_PMI', pmiEvidence: [
      { id: 'PMI:#11', kind: 'roughness', hasGraphic: true, faceIds: ['S1'], status: 'pending' },
    ] });
    expect(pmi.answer).toContain('未提取数值');
    expect(pmi.answer).not.toContain('其他面的粗糙度');
    const mixedQuestion = '当前选中的面是什么几何，属于哪个加工特征，在里面起什么作用，有没有关联 PMI？';
    const selected = await ask(mixedQuestion, ['S1']);
    expect(selected.answer).toContain('`S1` · plane');
    expect(selected.answer).toContain('`M1`（槽底）');
    expect(selected.pmiEvidence).toMatchObject([{ id: 'PMI:#11' }]);
    const withoutPmi = await ask(mixedQuestion, ['S4']);
    expect(withoutPmi.answer).toContain('`F125`');
    expect(withoutPmi.answer).toContain('没有查到可关联的 PMI');
    expect(await ask('S001-F000125 有没有 PMI？', [])).toMatchObject({
      source: 'LOCAL_PMI', pmiEvidence: [], answer: expect.stringContaining('没有查到可关联的 PMI'),
    });
    expect(await ask('为什么选中面没有识别进加工特征？', [])).toEqual({
      answer: '当前未选中几何面。请在三维查看器中选中要核对的面，或提供当前作业中的面号。',
    });
    expect(await ask('高亮全部已被使用的几何特征')).toMatchObject({
      operation: { name: 'highlight_used_geometry', faceIds: ['S1', 'S2'], featureCount: 1, jobId, revision: 2 },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    const askRoughness = (question, featureId = 'M1', extra = {}) => routes.match(url.pathname, 'POST')({
      role: 'planner', url, data: { question, featureId, expectedRevision: 2, ...extra },
    }, new EventEmitter());
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce({ revision: 3 });
    expect(await askRoughness('给当前选中的外圆添加1.6的粗糙度')).toMatchObject({
      answer: expect.stringContaining('Ra 1.6 μm'), partUpdate: { review: { revision: 3 }, requirementId: 'feature:M1:roughness' },
    });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'POST', jobId, action: 'review', data: {
      operation: 'reviewManufacturingRequirement', expectedRevision: 2, requirementId: 'feature:M1:roughness',
      status: 'confirmed', value: 'Ra 1.6 μm', reason: '用户在解析助手中指定当前加工特征的粗糙度。',
    } });
    expect(await askRoughness('把当前选中的粗糙度改为 Ra 0.8', 'G1')).toMatchObject({
      answer: expect.stringContaining('选中一项加工特征'),
    });
    expect(await askRoughness('把当前选中的粗糙度改为 Ra 0.8 或 Ra 1.6')).toMatchObject({
      answer: expect.stringContaining('一个粗糙度值'),
    });
    expect(await askRoughness('给所有外圆添加1.6的粗糙度')).toMatchObject({
      answer: expect.stringContaining('选中一项加工特征'),
    });
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce({ revision: 3 });
    expect(await askRoughness('把当前选中的粗糙度改为 Rz 6.3 微米')).toMatchObject({
      answer: expect.stringContaining('Rz 6.3 μm'),
    });
    await expect(askRoughness('把当前选中的粗糙度改为 Rz 6.3', 'M1', { expectedRevision: 1 }))
      .rejects.toMatchObject({ code: 'CAD_REVIEW_CONFLICT' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await ask('将选中定义成一个凹槽', ['S1'])).toMatchObject({ answer: expect.stringContaining('完整槽底和两侧槽壁') });
    expect(await ask('把选中的面定义成一个孔', grooveFaces)).toMatchObject({ answer: expect.stringContaining('有几何验证依据') });
    expect(await ask('将选择定义为凹槽', ['S4', 'S5'])).toMatchObject({
      operation: { name: 'locate_manufacturing_feature', featureId: 'F125', faceIds: ['S4', 'S5', 'S6'] },
    });
    expect(await ask('强制定义为检验组合', ['S4'])).toMatchObject({ answer: expect.stringContaining('至少选择两个') });
    const custom = { review: { revision: 3 }, createdCount: 1, instanceIds: ['M-custom'] };
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce(custom);
    expect(await ask('强制定义为「检验组合」', ['S5', 'S1'])).toMatchObject({ partUpdate: { ...custom, customName: '检验组合' } });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'POST', jobId, action: 'define-custom-feature', data: {
      name: '检验组合', faceIds: ['S1', 'S5'], expectedRevision: 2,
    } });
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce(custom);
    expect(await ask('强制定义为凹槽', ['S4', 'S5'])).toMatchObject({ partUpdate: { customName: '凹槽' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await ask()).toMatchObject({ operation: { name: 'highlight_used_geometry', faceIds: ['S1', 'S2'], featureCount: 1, jobId, revision: 2 },
      evidence: [{ id: 'M1', definitionCode: 'SHAFT_RING_GROOVE', parameters: [{ key: 'widthMm', value: 4 }] }] });
    expect(analysis).toHaveBeenCalledWith({ role: 'planner', jobId, method: 'GET' });
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.agentId).toBe('cad-definition');
    expect(request.prompt).toContain('shaft.step');
    expect(request.prompt).toContain(jobId);
    expect(request.prompt).not.toContain('S999');
    expect(await ask()).toMatchObject({ operation: undefined, actionError: expect.stringContaining('面号无效') });
    expect(await ask()).toMatchObject({ operation: undefined, actionError: '该查看器操作未开放。' });
    const markdown = '## 当前选中的几何面\n\n| 面 ID | 特征 |\n| --- | --- |\n| `S1` | G1 |\n\n**结论**：该面已高亮。';
    const mixedLineBreaks = JSON.stringify({ answer: markdown,
      action: { name: 'highlight_faces', faceIds: ['S1'], focus: true }, evidenceFeatureIds: ['G1'],
    }).replace(/\\n\|/g, '\n|');
    expect(() => JSON.parse(mixedLineBreaks)).toThrow();
    fetchMock.mockResolvedValueOnce(new Response([
      { type: 'TEXT_BLOCK_DELTA', delta: '正在核对选中面。' },
      { type: 'AGENT_RESULT', result: { content: [{ type: 'text', text: '```json\n' + mixedLineBreaks + '\n```' }] } },
      { type: 'AGENT_END' },
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
    expect(await ask()).toMatchObject({ answer: markdown, evidence: [{ id: 'G1' }],
      operation: { name: 'highlight_faces', faceIds: ['S1'], focus: true, jobId, revision: 2 } });
    fetchMock.mockResolvedValueOnce(new Response([
      { type: 'TEXT_BLOCK_DELTA', delta: mixedLineBreaks },
      { type: 'AGENT_RESULT', result: { content: [{ type: 'text', text: '已完成核对。' }] } },
      { type: 'AGENT_END' },
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
    expect(await ask()).toMatchObject({ answer: markdown, evidence: [{ id: 'G1' }] });
    const update = { review: { revision: 3 }, createdCount: 1, instanceIds: ['M-1'] };
    const queued = { jobId: 'retry-id', status: 'QUEUED' };
    fetchMock.mockResolvedValueOnce(upstream({ answer: '将这个面组归为当前零件的凹槽。',
      action: { name: 'save_local_grooves', faceGroups: [['S2', 'S1', 'S3']], reparse: true } }));
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce(update).mockResolvedValueOnce(queued);
    expect(await ask('把选中的面添加为凹槽，然后重新解析', grooveFaces)).toMatchObject({ partUpdate: { ...update, jobId, nextJob: queued } });
    expect(analysis).toHaveBeenCalledWith({ role: 'planner', method: 'POST', jobId, action: 'review', data: {
      operation: 'addLocalGrooves', faceGroups: [grooveFaces], expectedRevision: 2,
    } });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'POST', jobId, action: 'retry' });
    const localized = '{“answer”：“已收到请求：将“槽底”，记为凹槽。\\n\\n| 面 ID | 几何类型 |\\n| --- | --- |\\n| S1 | 平面 |”,”action”:{“name”:“save_local_grooves”,“faceGroups”:[[“S2”,“S1”]],“reparse”:true}} &#x20;';
    fetchMock.mockResolvedValueOnce(upstream(localized));
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce(update);
    expect(await ask('把选中的面添加为凹槽', grooveFaces)).toMatchObject({
      answer: '已收到请求：将“槽底”，记为凹槽。\n\n| 面 ID | 几何类型 |\n| --- | --- |\n| S1 | 平面 |',
      partUpdate: { ...update, jobId, nextJob: undefined },
    });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'POST', jobId, action: 'review', data: {
      operation: 'addLocalGrooves', faceGroups: [grooveFaces], expectedRevision: 2,
    } });
    fetchMock.mockResolvedValueOnce(upstream('{“answer”：“可以保留这段正文。”,“action”:{“name”:“save_local_grooves”'));
    expect(await ask()).toEqual({ answer: '可以保留这段正文。', actionError: expect.stringContaining('未执行模型操作') });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'GET', jobId });
    const structured = JSON.stringify({ answer: markdown,
      action: { name: 'save_local_grooves', faceGroups: [['S1', 'S2']] } });
    const escaped = JSON.stringify(structured).slice(1, -1);
    fetchMock.mockResolvedValueOnce(new Response([
      { type: 'AGENT_RESULT', result: { content: [{ type: 'text', text: '你选中的面构成一处外圆凹槽。\n\n我将提交这组面。' },
        { type: 'text', text: escaped }] } },
      { type: 'AGENT_END' },
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
    analysis.mockResolvedValueOnce(job).mockResolvedValueOnce(update);
    expect(await ask('把我选中的定义为凹槽', grooveFaces)).toMatchObject({ answer: markdown, partUpdate: { ...update, jobId } });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'POST', jobId, action: 'review', data: {
      operation: 'addLocalGrooves', faceGroups: [grooveFaces], expectedRevision: 2,
    } });
    fetchMock.mockResolvedValueOnce(upstream('这是已完成的分析。\n\n```json\n{"answer":"正文截断","action":'));
    expect(await ask()).toEqual({ answer: '这是已完成的分析。', actionError: expect.stringContaining('未执行模型操作') });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'GET', jobId });
    fetchMock.mockResolvedValueOnce(upstream({ answer: '归为凹槽。',
      action: { name: 'save_local_grooves', faceGroups: [['S999']], reparse: true } }));
    expect(await ask('将识别到的凹槽纳入加工特征')).toMatchObject({ answer: expect.stringContaining('完整槽底和两侧槽壁') });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'GET', jobId });
    fetchMock.mockResolvedValueOnce(upstream('**这里有 1 项加工特征。**'));
    expect(await ask()).toEqual({ answer: '**这里有 1 项加工特征。**' });
    fetchMock.mockResolvedValueOnce(upstream('{"answer":"## 核对结果\\n\\n这个 "槽底" 可定位。","action":{"name":"save_local_grooves"'));
    expect(await ask()).toEqual({ answer: '## 核对结果\n\n这个 "槽底" 可定位。', actionError: expect.stringContaining('未执行模型操作') });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'GET', jobId });
    fetchMock.mockResolvedValueOnce(upstream('```json\n{"answer":"已识别出 1 项，仍需核对'));
    expect(await ask()).toEqual({ answer: '已识别出 1 项，仍需核对', actionError: expect.stringContaining('未执行模型操作') });
    fetchMock.mockResolvedValueOnce(upstream('{"answer":'));
    expect(await ask()).toEqual({ answer: '本次回复没有可显示的正文。', actionError: expect.stringContaining('未执行模型操作') });
    fetchMock.mockResolvedValueOnce(upstream({ answer: '添加。', action: { name: 'save_local_grooves', faceGroups: [grooveFaces] } }));
    expect(await ask('这个零件有什么加工特征？')).toMatchObject({ answer: expect.stringContaining('有几何验证依据') });
    expect(analysis).toHaveBeenLastCalledWith({ role: 'planner', method: 'GET', jobId });
    analysis.mockRejectedValueOnce(new Error('解析作业不存在'));
    await expect(ask()).rejects.toThrow('解析作业不存在');
    expect(fetchMock).toHaveBeenCalledTimes(16);
  } finally {
    vi.unstubAllGlobals();
  }
});
