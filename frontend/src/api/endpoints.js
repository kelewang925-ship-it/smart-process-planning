import { catalogSearchParams } from './catalogSearch.js';

const key = encodeURIComponent;
const get = path => `GET ${path}`;
const post = path => `POST ${path}`;
const patch = path => `PATCH ${path}`;
const put = path => `PUT ${path}`;
const task = id => `/tasks/${key(id)}`;
const node = (id, nodeKey) => `${task(id)}/nodes/${key(nodeKey)}`;
const version = id => `/workflow-versions/${key(id)}`;

export const endpoints = {
  identity: get('/auth/me'),
  tasks: get('/tasks'),
  createTask: post('/tasks'),
  uploadFile: post('/files'),
  task: id => get(task(id)),
  taskNode: (id, nodeKey) => get(node(id, nodeKey)),
  taskDiagnostics: id => get(`${task(id)}/diagnostics`),
  agentConversation: (id, scope, nodeKey) => get(`${task(id)}/agent-conversation?scope=${key(scope)}${nodeKey ? `&nodeKey=${key(nodeKey)}` : ''}`),
  sendAgentMessage: id => post(`${task(id)}/agent-conversation`),
  submitNode: (id, nodeKey) => post(`${node(id, nodeKey)}/actions`),
  retryNode: (id, nodeKey) => post(`${node(id, nodeKey)}/retry`),
  reviewRoute: id => post(`${task(id)}/route/review`),
  previewPatch: id => post(`${task(id)}/process/patch-preview`),
  applyPatch: id => post(`${task(id)}/process/patch-apply`),
  finalizeTask: id => post(`${task(id)}/finalize`),
  sendTask: id => post(`${task(id)}/deliveries`),
  partTypes: get('/part-types'),
  scenes: get('/scenes'),
  workflows: get('/workflows'),
  availableWorkflows: partTypeId => get(`/workflows/available?partTypeId=${key(partTypeId)}`),
  createWorkflow: post('/workflows'),
  newWorkflowVersion: id => post(`/workflows/${key(id)}/versions`),
  workflowVersion: id => get(version(id)),
  saveWorkflowVersion: id => patch(version(id)),
  workflowTrial: id => post(`${version(id)}/trials`),
  publishWorkflow: id => post(`${version(id)}/publish`),
  records: area => get(`/${key(area)}`),
  searchCatalog: (area, question, filters) => {
    const params = catalogSearchParams(filters);
    params.set('q', question);
    return get(`/catalog/${key(area)}/search?${params}`);
  },
  saveRecord: (area, id) => id ? patch(`/${key(area)}/${key(id)}`) : post(`/${key(area)}`),
  knowledgeReviews: get('/knowledge-reviews'),
  requestKnowledgeReview: id => post(`/knowledge/${key(id)}/review-requests`),
  reviewKnowledge: id => post(`/knowledge-reviews/${key(id)}/decision`),
  createIntake: post('/intake-drafts'),
  saveIntake: id => patch(`/intake-drafts/${key(id)}`),
  commitIntake: id => post(`/intake-drafts/${key(id)}/commit`),
  previewImport: post('/resources/imports'),
  commitImport: id => post(`/resources/imports/${key(id)}/commit`),
  toolReferences: id => get(`/tools/${key(id)}/references`),
  toolTrial: id => post(`/tools/${key(id)}/trials`),
  users: get('/admin/users'),
  roles: get('/admin/roles'),
  updateRole: id => patch(`/admin/users/${key(id)}/roles`),
  connections: get('/admin/connections'),
  updateConnection: id => patch(`/admin/connections/${key(id)}`),
  mappings: get('/admin/mappings'),
  updateMapping: id => put(`/admin/mappings/${key(id)}`),
  agentConfigs: get('/admin/agents'),
  saveAgentConfig: id => id ? patch(`/admin/agents/${key(id)}`) : post('/admin/agents'),
  intakeAgent: get('/admin/agent-intake'),
  saveIntakeAgent: put('/admin/agent-intake'),
  availableAgents: kind => get(`/agent-configs/available?kind=${key(kind)}`),
};

