import { AGENT_ENVIRONMENTS, AGENT_KINDS, CAD_ANALYSIS_AGENT, INTAKE_AGENT, INTAKE_CATALOGS, INTAKE_CAPABILITIES, isAgentConnection } from './agentConfig.js';
import { LocalApiError, requireAction, requiredRow, upsert } from './demoTransport.js';

const CONFIG_FIELDS = ['name', 'kind', 'environment', 'connectionKey', 'definitionId', 'version'];
const INTERFACE_FIELDS = CONFIG_FIELDS.filter(field => field !== 'name');
const workflowAgentIds = version => [version.taskAgentId, ...(version.nodes ?? []).map(node => node.agentConfigId)].filter(Boolean);

export function requireAgentConfig(db, id, kind) {
  if (id === null || id === undefined) return;
  const config = (db.settings.agentConfigs ?? []).find(item => item.id === id && item.enabled && item.kind === kind);
  if (!config) throw new LocalApiError(422, 'INVALID_AGENT_BINDING', '请选择同类型、已启用的智能体配置');
}

export function availableAgents(db, user, kind) {
  requireAction(user, 'workflow.edit');
  return (db.settings.agentConfigs ?? []).filter(item => item.enabled && item.kind === kind).map(item => ({
    id: item.id, name: item.name, version: item.version, environment: item.environment,
  }));
}

function readConfig(data) {
  const fields = Object.fromEntries(CONFIG_FIELDS.map(key => [key, typeof data[key] === 'string' ? data[key].trim() : '']));
  if (Object.values(fields).some(value => !value || value.length > 128)
    || !Object.hasOwn(AGENT_KINDS, fields.kind) || !Object.hasOwn(AGENT_ENVIRONMENTS, fields.environment)
    || typeof data.enabled !== 'boolean') {
    throw new LocalApiError(422, 'INVALID_AGENT_CONFIG', '请填写合法的名称、类型、环境、连接引用、definitionId、配置版本和启用状态');
  }
  return { ...fields, enabled: data.enabled };
}

function saveAgent(db, id, data) {
  const settings = db.settings;
  const configs = settings.agentConfigs ?? [];
  const current = id ? requiredRow(configs, 'id', id) : null;
  const config = readConfig(data);
  if (!settings.connections.some(item => item.key === config.connectionKey && isAgentConnection(item))) {
    throw new LocalApiError(422, 'INVALID_AGENT_CONNECTION', '请选择智能体平台连接');
  }
  const references = current ? db['workflow-versions'].filter(version => workflowAgentIds(version).includes(id)) : [];
  const intakeReference = current && settings.intakeAgent?.agentConfigId === id;
  const cadReference = current && settings.cadAnalysisAgent?.agentConfigId === id;
  const immutable = current && references.some(version => version.status === 'PUBLISHED')
    && INTERFACE_FIELDS.some(field => current[field] !== config[field]);
  if (immutable) {
    throw new LocalApiError(409, 'AGENT_CONFIG_IN_USE', '该配置已被发布版本引用，请新建配置版本后在工作流草稿中切换');
  }
  if ((references.length || intakeReference || cadReference) && (!config.enabled || config.kind !== current?.kind)) {
    throw new LocalApiError(409, 'AGENT_CONFIG_IN_USE', cadReference
      ? '该配置已被解析助手引用，请先解除引用' : '该配置已被工作流或智能录入引用，请先解除引用');
  }
  const record = upsert(configs, id, config, 'AG');
  settings.agentConfigs = configs;
  return record;
}

export function agentSettingsRequest(db, group, id, method, data) {
  const settings = db.settings;
  if (group === 'agents') {
    if (method === 'GET' && !id) return settings.agentConfigs ?? [];
    if ((method === 'POST' && !id) || (method === 'PATCH' && id)) return saveAgent(db, id, data);
  }
  if (group === 'agent-cad-analysis' && !id) {
    if (method === 'GET') return settings.cadAnalysisAgent ?? { agentConfigId: null };
    if (method === 'PUT') {
      const { agentConfigId } = data;
      requireAgentConfig(db, agentConfigId, CAD_ANALYSIS_AGENT);
      settings.cadAnalysisAgent = { agentConfigId: agentConfigId ?? null };
      return settings.cadAnalysisAgent;
    }
  }
  if (group === 'agent-intake' && !id) {
    if (method === 'GET') return settings.intakeAgent ?? { agentConfigId: null, catalogs: [] };
    if (method === 'PUT') {
      const { agentConfigId, catalogs, capabilities = settings.intakeAgent?.capabilities } = data;
      if (!Array.isArray(catalogs) || catalogs.some(key => !Object.hasOwn(INTAKE_CATALOGS, key))
        || (agentConfigId && !catalogs.length)) {
        throw new LocalApiError(422, 'INVALID_INTAKE_CONFIG', '绑定录入智能体时须选择至少一个有效的业务库');
      }
      if (capabilities !== undefined && (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)
        || Object.entries(capabilities).some(([area, values]) => !Object.hasOwn(INTAKE_CATALOGS, area)
          || !Array.isArray(values) || values.some(value => !Object.hasOwn(INTAKE_CAPABILITIES, value))))) {
        throw new LocalApiError(422, 'INVALID_INTAKE_CAPABILITIES', '请选择有效的业务库和智能录入能力');
      }
      requireAgentConfig(db, agentConfigId, INTAKE_AGENT);
      settings.intakeAgent = { agentConfigId: agentConfigId ?? null, catalogs: agentConfigId ? [...new Set(catalogs)] : [] };
      if (agentConfigId && capabilities) settings.intakeAgent.capabilities = Object.fromEntries(
        settings.intakeAgent.catalogs.map(area => [area, [...new Set(capabilities[area] ?? [])]]),
      );
      return settings.intakeAgent;
    }
  }
  throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '不支持的智能体配置操作');
}

