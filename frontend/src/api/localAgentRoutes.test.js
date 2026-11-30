// @vitest-environment node

import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createLocalAgentRoutes } from './localAgentRoutes';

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
    emit({ type: 'THINKING_BLOCK_DELTA', delta: '核对检索证据' });
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '第一段' });
    await vi.waitFor(() => expect(frames.map(frame => frame.type)).toEqual(['references', 'process', 'delta']));
    emit({ type: 'TEXT_BLOCK_DELTA', delta: '第二段' });
    emit({ type: 'AGENT_END' });
    control.close();
    await streaming;
    expect(frames.at(-1)).toMatchObject({ type: 'result', answer: '第一段第二段' });
    expect(response.end).toHaveBeenCalledOnce();

    fetchMock.mockResolvedValueOnce(new Response(
      'data: {"type":"TEXT_BLOCK_DELTA","delta":"{\\"title\\":\\"检验草稿\\"}"}\n\ndata: {"type":"AGENT_END"}\n\n',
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
