import { expect, it } from 'vitest';
import { PMI_RECOGNITION_AGENT } from './agentConfig';
import { demoRequest } from './demoTransport';

const preset = {
  name: '工艺推理测试', kind: 'PROCESS_REASONING', environment: 'test', connectionKey: 'agent',
  definitionId: 'test-definition', version: '1', enabled: true,
};

function setup(agentConfigs = []) {
  const db = {
    settings: { agentConfigs, connections: [{ key: 'agent', protocol: 'AGENT_API' }] },
    'workflow-versions': [{ id: 'V-1', workflowId: 'WF-1', status: 'DRAFT', nodes: [{ key: 'prepare', executor: 'AI' }] }],
  };
  return (method, path, data, role = 'maintainer') => demoRequest(db, new URL(path, 'http://local.test'), { method, data, role });
}

it('creates the first definition and rejects disabling it while a workflow is bound', () => {
  const request = setup();
  const config = request('POST', '/admin/agents', preset);
  expect(request('GET', '/agent-configs/available?kind=PROCESS_REASONING')).toMatchObject([{ id: config.id }]);
  const version = request('PATCH', '/workflow-versions/V-1', { taskAgentId: config.id });
  expect(version.taskAgentId).toBe(config.id);
  expect(version.nodes).toHaveLength(1);
  expect(() => request('PATCH', `/admin/agents/${config.id}`, { ...preset, enabled: false }))
    .toThrow('请先解除引用');
});

it('requires authorization and matches each binding to the agent purpose', () => {
  const request = setup();
  expect(() => request('GET', '/admin/agents', undefined, 'planner')).toThrow('权限');
  const config = request('POST', '/admin/agents', { ...preset, kind: 'CATALOG_INTAKE' });
  expect(() => request('PATCH', '/workflow-versions/V-1', { taskAgentId: config.id })).toThrow('同类型');
  expect(request('PUT', '/admin/agent-intake', { agentConfigId: config.id, catalogs: ['knowledge'] }))
    .toEqual({ agentConfigId: config.id, catalogs: ['knowledge'] });
  expect(request('PUT', '/admin/agent-intake', {
    agentConfigId: config.id, catalogs: ['knowledge'], capabilities: { knowledge: ['search', 'update'] },
  }).capabilities).toEqual({ knowledge: ['search', 'update'] });
  expect(() => request('PUT', '/admin/agent-intake', {
    agentConfigId: config.id, catalogs: ['knowledge'], capabilities: { knowledge: ['arbitrary-write'] },
  })).toThrow('有效的业务库和智能录入能力');
});

it('lists the agent and process connections and uses the server default for a blank agent endpoint', () => {
  const connection = { key: 'agent', protocol: 'AGENT_API', endpoint: 'http://localhost:33000' };
  const db = { settings: { connections: [connection, { key: 'ai' }, { key: 'process' }] } };
  const agentConnection = { baseUrl: 'http://localhost:33000/', ready: true };
  const request = (method, path, data) => demoRequest(db, new URL(path, 'http://local.test'), {
    method, data, role: 'maintainer', agentConnection,
  });

  expect(request('GET', '/admin/connections')).toMatchObject([
    { key: 'agent', defaultEndpoint: agentConnection.baseUrl, auth: '服务端凭据已配置' },
    { key: 'process' },
  ]);
  expect(request('PATCH', '/admin/connections/agent', { endpoint: '' }).endpoint).toBe('');
  expect(() => request('PATCH', '/admin/connections/agent', { endpoint: 'ftp://localhost' }))
    .toThrow('HTTP(S)');
  expect(connection).not.toHaveProperty('defaultEndpoint');
});

it('binds an enabled CAD assistant without changing the existing intake binding', () => {
  const request = setup();
  const config = { ...preset, name: '解析助手', kind: 'CAD_ANALYSIS' };
  const assistant = request('POST', '/admin/agents', config);
  const intake = request('POST', '/admin/agents', { ...preset, kind: 'CATALOG_INTAKE' });
  request('PUT', '/admin/agent-intake', { agentConfigId: intake.id, catalogs: ['knowledge'] });
  expect(request('GET', '/admin/agent-cad-analysis')).toEqual({ agentConfigId: null });
  expect(() => request('PUT', '/admin/agent-cad-analysis', { agentConfigId: intake.id })).toThrow('同类型');
  expect(() => request('PUT', '/admin/agent-cad-analysis', { agentConfigId: assistant.id }, 'planner')).toThrow('权限');
  expect(request('PUT', '/admin/agent-cad-analysis', { agentConfigId: assistant.id })).toEqual({ agentConfigId: assistant.id });
  expect(() => request('PATCH', `/admin/agents/${assistant.id}`, { ...config, enabled: false })).toThrow('请先解除引用');
  expect(request('GET', '/admin/agent-intake').agentConfigId).toBe(intake.id);
});

it('updates the PMI assistant with a platform definition ID and keeps it separate from CAD chat', () => {
  const request = setup([{
    ...preset, id: 'AG-PMI', name: 'PMI识别助手', kind: PMI_RECOGNITION_AGENT, definitionId: '', enabled: false,
  }]);
  const [config] = request('GET', '/admin/agents');
  expect(config).toMatchObject({ name: 'PMI识别助手', definitionId: '', enabled: false });
  const configPath = `/admin/agents/${config.id}`;
  expect(() => request('PATCH', configPath, { ...config, enabled: true })).toThrow('definitionId');
  expect(request('PATCH', configPath, { ...config, definitionId: ' pmi-definition ', enabled: true }))
    .toMatchObject({ definitionId: 'pmi-definition', enabled: true });
  expect(() => request('PUT', '/admin/agent-cad-analysis', { agentConfigId: config.id })).toThrow('同类型');
});
