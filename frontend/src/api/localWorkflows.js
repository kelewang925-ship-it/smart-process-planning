import { localTime, requireAction, requiredRow, upsert } from './demoTransport.js';
import { PROCESS_AGENT } from './agentConfig.js';
import { requireAgentConfig } from './localAgentConfigs.js';
import { inferenceConfig } from './cad/processExecutionConfig.js';

export function versionId(version) {
  return version.id ?? `${version.workflowId}:${version.version}`;
}

function versionsFor(db, id) {
  return db['workflow-versions'].filter(version => version.workflowId === id).map(version => ({
    ...version, id: versionId(version),
  }));
}

export function workflowRequest(db, [area, key, action], method, data, user, query) {
  if (area === 'workflows') {
    const rows = db.workflows;
    if (method === 'GET' && key === 'available') {
      const part = db['part-types'].find(item => item.id === query.get('partTypeId'));
      return rows.filter(item => item.partType === part?.name).map(item => ({
        ...item, versions: versionsFor(db, item.id).filter(version => version.status === 'PUBLISHED'),
      })).filter(item => item.versions.length);
    }
    if (method === 'GET') return rows.map(item => ({ ...item, versions: versionsFor(db, item.id) }));
    requireAction(user, 'workflow.edit');
    if (!key) {
      if (rows.some(item => item.code === data.code)) throw new Error('工作流编码已存在');
      return upsert(rows, null, { ...data, maintainer: user.person.name, nodeCount: 0 }, 'WF');
    }
    if (action === 'versions') {
      const workflow = requiredRow(rows, 'id', key);
      const versions = versionsFor(db, key);
      if (versions.some(item => item.version === data.version)) throw new Error('版本号已存在');
      const source = versions.find(item => item.id === data.sourceVersionId);
      const nodes = structuredClone(source?.nodes ?? (source ? db['workflow-nodes'] : []));
      const version = {
        workflowId: key, version: data.version, status: 'DRAFT', nodes, nodeCount: nodes.length,
        ...(source?.taskAgentId ? { taskAgentId: source.taskAgentId } : {}),
        ...(source?.inferenceExecution && { inferenceExecution: inferenceConfig(source.inferenceExecution) }),
        createdBy: user.person.name, createdAt: localTime(),
      };
      db['workflow-versions'].unshift(version);
      workflow.draftVersion = version.version;
      return { ...version, id: versionId(version) };
    }
  }

  const version = db['workflow-versions'].find(item => versionId(item) === key);
  if (!version) throw new Error('工作流版本不存在');
  const nodes = version.nodes ?? db['workflow-nodes'];
  if (method === 'GET') return { ...version, id: key, nodes };
  requireAction(user, 'workflow.edit');
  if (action === 'trials') return { status: 'SUCCEEDED', message: `模拟试跑已校验 ${nodes.length} 个节点` };
  if (version.status !== 'DRAFT') throw new Error('已发布版本为只读');
  if (action === 'publish') {
    requireAction(user, 'workflow.publish');
    const keys = new Set(nodes.map(node => node.key));
    if (!nodes.length || keys.size !== nodes.length || nodes.some(node =>
      !node.key || !node.label || node.transitions?.some(edge => !keys.has(edge.to)))) {
      throw new Error('请修正节点定义和流转条件后再发布');
    }
    const workflow = requiredRow(db.workflows, 'id', version.workflowId);
    requireAgentConfig(db, version.taskAgentId, PROCESS_AGENT);
    if (version.inferenceExecution) version.inferenceExecution = inferenceConfig(version.inferenceExecution);
    for (const node of nodes) requireAgentConfig(db, node.agentConfigId, PROCESS_AGENT);
    version.status = 'PUBLISHED';
    workflow.publishedVersion = version.version;
    workflow.nodeCount = nodes.length;
    if (workflow.draftVersion === version.version) workflow.draftVersion = null;
    return version;
  }
  if (method === 'PATCH') {
    if ('inferenceExecution' in data) version.inferenceExecution = inferenceConfig(data.inferenceExecution);
    if ('nodes' in data) {
      if (!Array.isArray(data.nodes)) throw new Error('节点配置必须是数组');
      for (const node of data.nodes) {
        if (node.agentConfigId && node.executor !== 'AI') throw new Error('仅 AI 节点可以绑定工艺推理智能体');
        requireAgentConfig(db, node.agentConfigId, PROCESS_AGENT);
      }
      Object.assign(version, { nodes: data.nodes, nodeCount: data.nodes.length });
    }
    if ('taskAgentId' in data) {
      requireAgentConfig(db, data.taskAgentId, PROCESS_AGENT);
      version.taskAgentId = data.taskAgentId;
    }
    return { ...version, id: key };
  }
  throw new Error('不支持的工作流操作');
}

