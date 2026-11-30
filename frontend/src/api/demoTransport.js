import { randomUUID } from 'node:crypto';
import { taskRequest } from './localTasks.js';
import { workflowRequest } from './localWorkflows.js';
import { catalogRequest } from './localCatalog.js';
import { agentSettingsRequest, availableAgents } from './localAgentConfigs.js';

const grants = {
  planner: ['task.read', 'task.create', 'task.operate', 'task.send', 'knowledge.read', 'knowledge.write', 'knowledge.submit'],
  maintainer: ['task.read', 'workflow.edit', 'workflow.publish', 'knowledge.read', 'knowledge.write', 'knowledge.submit',
    'knowledge.review', 'rule.write', 'resource.write', 'tool.read', 'tool.write', 'skill.read', 'skill.write',
    'scene.read', 'scene.write', 'settings.read', 'settings.write'],
};

export function newId(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

export function localTime() {
  return new Date().toISOString();
}

export function requireAction(user, action) {
  if (!user.allowedActions.includes(action)) throw new LocalApiError(403, 'FORBIDDEN', '当前账号没有该操作的权限');
}

export function requiredRow(rows, key, value) {
  const row = rows.find(item => item[key] === value);
  if (!row) throw new LocalApiError(404, 'NOT_FOUND', '记录不存在或已被移除');
  return row;
}

export class LocalApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function upsert(rows, id, data, prefix) {
  if (id) return Object.assign(requiredRow(rows, 'id', id), data, { id, updatedAt: localTime() });
  const entry = { ...data, id: newId(prefix), updatedAt: localTime() };
  rows.unshift(entry);
  return entry;
}

function identity(role) {
  const selected = role === 'maintainer' ? 'maintainer' : 'planner';
  return {
    person: { id: selected === 'planner' ? 'U-01' : 'U-02', name: selected === 'planner' ? '林工' : '陈工', role: selected },
    allowedActions: grants[selected], simulated: true,
    accessScope: selected === 'planner' ? '本人任务' : '授权管理范围',
  };
}

function settingsRequest(db, parts, method, data, user, agentConnection) {
  const [, group, key] = parts;
  const settings = db.settings;
  requireAction(user, method === 'GET' ? 'settings.read' : 'settings.write');
  if (group === 'agents' || group === 'agent-intake') return agentSettingsRequest(db, group, key, method, data);
  if (group === 'users') {
    if (method === 'GET') return db.users;
    const role = requiredRow(settings.roles, 'key', data.roleId);
    return upsert(db.users, key, { role: role.name }, 'U');
  }
  if (group === 'roles') return settings.roles;
  if (group === 'connections' || group === 'mappings') {
    const rows = group === 'connections' ? settings.connections.filter(item => item.key !== 'ai') : settings.fieldMappings;
    if (!key) {
      if (group !== 'connections' || !agentConnection) return rows;
      return rows.map(item => item.protocol === 'AGENT_API' ? {
        ...item,
        defaultEndpoint: agentConnection.baseUrl,
        auth: agentConnection.ready ? '服务端凭据已配置' : '待服务端配置',
      } : item);
    }
    const item = requiredRow(rows, 'key', key);
    if (method === 'GET') return item;
    if (group === 'connections' && item.protocol === 'AGENT_API') {
      const endpoint = (data.endpoint ?? item.endpoint ?? '').trim();
      if (endpoint) {
        let url;
        try { url = new URL(endpoint); } catch { /* Report the validation error below. */ }
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
          throw new LocalApiError(422, 'INVALID_AGENT_ENDPOINT', '请填写不含凭据、查询参数或片段的 HTTP(S) 服务基础地址');
        }
      }
      return Object.assign(item, { name: data.name?.trim() || item.name, endpoint });
    }
    return Object.assign(item, data, { key });
  }
  throw new Error('未找到系统配置');
}

export function demoRequest(db, url, { role, method, data, idempotencyKey, agentConnection }) {
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const [area] = parts;
  const user = identity(role);
  if (area === 'auth' && parts.length === 2 && parts[1] === 'me' && method === 'GET') return user;
  if (area === 'tasks' || area === 'files') return taskRequest(db, parts, method, data, user, idempotencyKey);
  if (area === 'workflows' || area === 'workflow-versions') return workflowRequest(db, parts, method, data, user, url.searchParams);
  if (area === 'admin') return settingsRequest(db, parts, method, data, user, agentConnection);
  if (area === 'agent-configs' && parts[1] === 'available' && method === 'GET') return availableAgents(db, user, url.searchParams.get('kind'));
  return catalogRequest(db, parts, method, data, user, url.searchParams);
}

