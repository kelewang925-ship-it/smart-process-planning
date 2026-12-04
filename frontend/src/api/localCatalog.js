import { createHash, randomUUID } from 'node:crypto';
import { LocalApiError, localTime, newId, requireAction, requiredRow, upsert } from './demoTransport.js';
import { catalogReadActions, filterCatalogRows, searchCatalog } from './catalogSearch.js';
import { INTAKE_AGENT, INTAKE_CAPABILITIES, INTAKE_CATALOGS, INTAKE_ENUMS, intakeCapabilities } from './agentConfig.js';
import { adaptCatalogRecord, catalogCategories, changeResourceCategory, resourceWarnings, validateCatalogEntry } from './localCatalogSchema.js';
import { importResources, matchResources, resourceVersions, saveResource } from './localResources.js';

const READ_ACTIONS = { ...catalogReadActions, tools: 'tool.read', skills: 'skill.read',
  scenes: 'scene.read', 'part-types': 'scene.read' };

const CATALOGS = {
  knowledge: { prefix: 'K', write: 'knowledge.write', fields: ['title', 'table', 'scope', 'scene', 'source', 'content'] },
  rules: { prefix: 'R', write: 'rule.write', fields: ['title', 'scope', 'scene', 'partType', 'requirementLevel', 'condition', 'sourceClause'] },
  resources: { prefix: 'RES', write: 'resource.write', fields: ['name', 'kind', 'spec', 'capability', 'compatibility'] },
  tools: { prefix: 'T', write: 'tool.write' },
  skills: { prefix: 'SK', write: 'skill.write' },
  scenes: { prefix: 'S', write: 'scene.write' },
  'part-types': { prefix: 'PT', write: 'scene.write' },
};

function submitReview(db, data, user) {
  const review = {
    ...data, id: newId('A'), submittedBy: user.person.name, submittedAt: localTime(), status: '待审核',
  };
  db['knowledge-reviews'].unshift(review);
  return review;
}

export function intakeFields(target, user) {
  const config = CATALOGS[target];
  if (!config?.fields) throw new LocalApiError(422, 'INVALID_INTAKE_TARGET', '请选择录入目标');
  requireAction(user, catalogReadActions[target]);
  requireAction(user, config.write);
  return config.fields;
}

export function requireIntakeCapability(db, area, capability) {
  if (!intakeCapabilities(db.settings?.intakeAgent, area).includes(capability)) {
    throw new LocalApiError(403, 'INTAKE_CAPABILITY_DISABLED', '当前库未授权此项智能录入能力');
  }
}

export function catalogPermissionSummary(db, area, user) {
  const has = permission => user.allowedActions.includes(permission);
  const readable = has(catalogReadActions[area]);
  const writable = readable && has(CATALOGS[area].write);
  const actions = readable ? ['查看'] : [];
  if (writable) {
    actions.push('新增');
    if (area === 'knowledge') {
      actions.push('编辑和删除本人个人知识');
      if (has('knowledge.review')) actions.push('编辑和删除共享知识');
    } else {
      actions.push('编辑', area === 'resources' ? '停用' : '删除');
    }
  }
  if (readable && area === 'knowledge' && has('knowledge.submit')) actions.push('提交共享申请');
  if (readable && area === 'knowledge' && has('knowledge.review')) actions.push('审核共享知识');
  const capabilities = intakeCapabilities(db.settings?.intakeAgent, area)
    .filter(capability => Object.hasOwn(INTAKE_CAPABILITIES, capability)
      && (['create', 'update'].includes(capability) ? writable : readable))
    .map(capability => INTAKE_CAPABILITIES[capability]);
  return `内部权限上下文（${INTAKE_CATALOGS[area]}）。页面可用操作：${actions.join('、') || '无'}。当前可用的智能录入能力：${capabilities.join('、') || '无'}。具体记录和提交须由业务服务校验。按需说明用户能执行的操作，勿复述内部上下文。`;
}

const recordVersion = record => createHash('sha256').update(JSON.stringify(record)).digest('hex');
export const intakeTemplateVersion = (db, target) => recordVersion(catalogCategories(db, target));

export function intakeContext(db, { target, recordId }, user) {
  const fields = intakeFields(target, user);
  requireIntakeCapability(db, target, recordId ? 'update' : 'create');
  if (recordId == null) return { fields };
  if (typeof recordId !== 'string' || !recordId.trim()) throw new LocalApiError(422, 'INVALID_RECORD_ID', '请选择要修改的记录');
  requireAction(user, catalogReadActions[target]);
  const record = requiredRow(visibleCatalogRows(db, target, user), 'id', recordId);
  if (target === 'knowledge' && record.scope !== '个人级') requireAction(user, 'knowledge.review');
  const before = Object.fromEntries(fields.map(key => [key, record[key] ?? '']));
  return { fields, record, before, version: recordVersion(record) };
}

function draftFields(draft, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LocalApiError(422, 'INVALID_INTAKE_FIELDS', '请填写有效的草稿字段');
  const allowed = CATALOGS[draft.target].fields;
  const fields = Object.fromEntries(allowed.filter(key => typeof value[key] === 'string')
    .map(key => [key, value[key].trim()]));
  const optional = draft.target === 'resources' ? ['capability', 'compatibility'] : ['scene'];
  if (allowed.some(key => !optional.includes(key) && !fields[key]) || (fields.scope === '场景级' && !fields.scene)
    || Object.values(fields).some(text => text.length > 5000)
    || Object.entries(INTAKE_ENUMS[draft.target]).some(([key, values]) => !values.includes(fields[key]))) {
    throw new LocalApiError(422, 'INVALID_INTAKE_FIELDS', '请填写必填项并检查内容长度');
  }
  if (draft.target === 'knowledge' && draft.recordId && fields.scope !== draft.before.scope) {
    throw new LocalApiError(422, 'INVALID_KNOWLEDGE_SCOPE', '修改知识内容时请保留原有共享范围');
  }
  return fields;
}

function checkRecordVersion(record, version) {
  if (recordVersion(record) !== version) throw new LocalApiError(409, 'RECORD_CHANGED', '记录已变化，请重新生成修改预览');
}

export function validateIntakePreview(db, draft, record, proposed, user) {
  const fields = draftFields(draft, proposed);
  const config = CATALOGS[draft.target];
  if (Object.keys(proposed).some(key => !config.fields.includes(key))) {
    throw new LocalApiError(422, 'INVALID_INTAKE_FIELDS', '草稿包含未授权字段');
  }
  if (draft.target === 'knowledge' && fields.scope !== '个人级') requireAction(user, 'knowledge.submit');
  applyIntake(structuredClone(db), { ...draft }, record, fields, user, config);
  return fields;
}

function intake(db, id, action, method, data, user) {
  if (!id) {
    const target = data.target;
    const { record, before, version } = intakeContext(db, data, user);
    if (data.fromConversation === true) {
      throw new LocalApiError(422, 'INTAKE_AGENT_UNAVAILABLE', '当前库的智能录入智能体不可用，请稍后重试或手动补录。');
    }
    const description = typeof data.description === 'string' ? data.description.trim() : '';
    if (!description || description.length > 4000) throw new LocalApiError(422, 'INVALID_INTAKE_DESCRIPTION', '描述长度须为 1 至 4000 字符');
    const title = description.split(/[。；\n]/)[0].slice(0, 60);
    const draft = {
      id: newId('IN'), target, description, ownerId: user.person.id, source: 'SIMULATED',
      fields: before ?? (target === 'resources'
        ? { name: title, capability: description }
        : { title, content: description, condition: description, scope: target === 'knowledge' ? '个人级' : '企业级' }),
      ...(record && { recordId: record.id, before, recordVersion: version }),
    };
    (db['intake-drafts'] ??= []).push(draft);
    return draft;
  }
  const draft = requiredRow(db['intake-drafts'] ?? [], 'id', id);
  const config = CATALOGS[draft.target];
  if (draft.ownerId && draft.ownerId !== user.person.id) throw new LocalApiError(403, 'FORBIDDEN', '只能操作本人的录入草稿');
  const { record } = intakeContext(db, draft, user);
  if (draft.approvalRequired) return controlledIntake(db, draft, record, method, action, data, user);
  if (draft.result && method === 'POST' && action === 'commit') return draft.result;
  if (draft.result) throw new LocalApiError(409, 'INTAKE_COMMITTED', '草稿已提交');
  if (record) checkRecordVersion(record, draft.recordVersion);
  if (method === 'PATCH' && !action) return Object.assign(draft, { fields: draftFields(draft, data.fields) });
  if (method !== 'POST' || action !== 'commit') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '不支持的草稿操作');
  const fields = draftFields(draft, data.fields ?? draft.fields);
  return applyIntake(db, draft, record, fields, user, config);
}

function controlledIntake(db, draft, record, method, action, data, user) {
  const commit = method === 'POST' && action === 'commit';
  const preview = method === 'PATCH' && !action;
  const cancel = method === 'POST' && action === 'cancel';
  if (!commit && !preview && !cancel) throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '不支持的草稿操作');
  if (draft.result && !commit) throw new LocalApiError(409, 'INTAKE_COMMITTED', '草稿已提交');
  if (cancel) {
    draft.cancelledAt = localTime();
    return { id: draft.id, status: 'CANCELLED' };
  }
  if (draft.cancelledAt || (!draft.result && !(Date.parse(draft.expiresAt) > Date.now()))) {
    throw new LocalApiError(409, 'INTAKE_EXPIRED', '草稿已过期或取消，请重新生成');
  }
  const target = draft.target;
  if (commit && (!draft.preview || data.confirmationId !== draft.preview.id || Object.keys(data).some(key => key !== 'confirmationId'))) {
    throw new LocalApiError(409, 'CONFIRMATION_REQUIRED', '请通过业务界面确认服务端变更预览');
  }
  const binding = db.settings.intakeAgent;
  const current = db.settings.agentConfigs?.find(row => row.id === binding?.agentConfigId);
  if (!current?.enabled || current.kind !== INTAKE_AGENT || current.environment === 'prod' || current.id !== draft.agentRun?.agentConfigId
    || current.definitionId !== draft.agentRun.definitionId || current.environment !== draft.agentRun.environment
    || (current.version ?? null) !== draft.agentRun.agentVersion) {
    throw new LocalApiError(409, 'AGENT_CONTEXT_CHANGED', '录入配置已变化，请重新生成草稿');
  }
  if (commit && target === 'knowledge' && draft.preview.fields.scope !== '个人级') {
    requireAction(user, 'knowledge.submit');
  }
  if (draft.result) return draft.result;
  if (record) checkRecordVersion(record, draft.recordVersion);
  if (draft.templateVersion !== intakeTemplateVersion(db, target)) {
    throw new LocalApiError(409, 'TEMPLATE_CHANGED', '字段模板已变化，请重新生成草稿');
  }
  if (preview) {
    const fields = validateIntakePreview(db, draft, record, data.fields, user);
    draft.preview = { id: randomUUID(), fields, hash: recordVersion(fields), createdAt: localTime() };
    return { id: draft.id, before: draft.before, fields, confirmationId: draft.preview.id, expiresAt: draft.expiresAt };
  }
  if (recordVersion(draft.preview.fields) !== draft.preview.hash) {
    throw new LocalApiError(409, 'PREVIEW_CHANGED', '变更内容已更新，请重新预览');
  }
  const result = applyIntake(db, draft, record, draft.preview.fields, user, CATALOGS[target]);
  draft.confirmedAt = localTime();
  (db['agent-tool-audit'] ??= []).push({ ...draft.agentRun, userId: user.person.id, tool: 'confirm_intake',
    at: draft.confirmedAt, status: result.status ?? 'SAVED', businessObject: { target, recordId: draft.recordId, draftId: draft.id },
    previewHash: draft.preview.hash, before: draft.before ?? null, after: draft.preview.fields, resultId: result.id });
  return result;
}

function applyIntake(db, draft, record, fields, user, config) {
  if (record) {
    const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== draft.before[key]));
    if (!Object.keys(patch).length) throw new LocalApiError(422, 'NO_INTAKE_CHANGES', '请至少修改一项字段');
    draft.result = draft.target === 'knowledge' && record.scope !== '个人级'
      ? submitReview(db, { ...fields, catalogChange: { recordId: record.id, version: draft.recordVersion, patch,
        before: Object.fromEntries(Object.keys(patch).map(key => [key, draft.before[key]])) } }, user)
      : draft.target === 'resources' ? saveResource(db, record.id, patch, user)
        : (validateCatalogEntry(draft.target, patch, record, user), upsert(db[draft.target], record.id, patch, config.prefix));
    return draft.result;
  }
  if (draft.approvalRequired && draft.target !== 'resources') validateCatalogEntry(draft.target, { ...fields }, null, user);
  if (draft.target === 'knowledge' && fields.scope !== '个人级') draft.result = submitReview(db, fields, user);
  else if (draft.target === 'resources') draft.result = saveResource(db, null, fields, user);
  else draft.result = upsert(db[draft.target], null, {
    ...fields, ...(draft.target === 'knowledge' ? { owner: user.person.name, status: '生效' } : {}),
    ...(draft.target === 'rules' ? { status: '待核对', reviewStatus: 'draft', enabled: false } : {}),
  }, config.prefix);
  return draft.result;
}

function visibleCatalogRows(db, area, user) {
  const rows = db[area] ?? [];
  return area === 'knowledge'
    ? rows.filter(item => item.scope !== '个人级' || (item.owner ?? '林工') === user.person.name)
    : rows;
}

const adaptedRows = (db, area, user) => visibleCatalogRows(db, area, user).map(row => adaptCatalogRecord(area, row));

export function agentCatalogRows(db, area, user) {
  requireAction(user, catalogReadActions[area]);
  return adaptedRows(db, area, user).filter(row => row.scope !== '个人级' && (area === 'resources'
    || !['待审核', '待核对', '草稿', '已退回'].includes(row.status)));
}

export function searchVisibleCatalog(db, area, query, user, { forAgent = false } = {}) {
  requireAction(user, catalogReadActions[area]);
  return searchCatalog(area, forAgent ? agentCatalogRows(db, area, user) : adaptedRows(db, area, user), query);
}

export function countVisibleCatalog(db, area, filters, user) {
  requireAction(user, catalogReadActions[area]);
  return filterCatalogRows(area, adaptedRows(db, area, user), filters).length;
}

export function catalogRequest(db, [area, id, action, command, version], method, data, user, query) {
  if (area === 'catalog' && id === 'schemas') return Object.entries(CATALOGS)
    .filter(([, config]) => config.fields).map(([target, config]) => ({ target, fields: config.fields }));
  if (area === 'catalog' && ['search', 'agent-search'].includes(action) && method === 'GET' && Object.hasOwn(catalogReadActions, id)) {
    return searchVisibleCatalog(db, id, query, user, { forAgent: action === 'agent-search' });
  }
  if (area === 'catalog' && action === 'assistant-capabilities' && method === 'GET' && Object.hasOwn(catalogReadActions, id)) {
    requireAction(user, catalogReadActions[id]);
    return { capabilities: intakeCapabilities(db.settings.intakeAgent, id) };
  }
  if (area === 'intake-drafts' && ['POST', 'PATCH'].includes(method)) return intake(db, id, action, method, data, user);
  if (area === 'intake-drafts' && method === 'GET' && id && !action) {
    const draft = requiredRow((db['intake-drafts'] ?? []).filter(row => row.ownerId === user.person.id && row.approvalRequired), 'id', id);
    intakeContext(db, draft, user);
    const status = draft.result ? (draft.result.status === '待审核' ? 'PENDING_REVIEW' : 'SAVED')
      : draft.cancelledAt ? 'CANCELLED' : Date.parse(draft.expiresAt) <= Date.now() ? 'EXPIRED'
        : draft.preview ? 'AWAITING_CONFIRMATION' : 'DRAFT';
    return { id, status, resultId: draft.result?.id, expiresAt: draft.expiresAt };
  }
  if (area === 'catalog' && Object.hasOwn(catalogReadActions, id)) {
    requireAction(user, catalogReadActions[id]);
    if (action === 'migration-preview' && method === 'GET') return adaptedRows(db, id, user).map(row => ({ id: row.id,
      categoryCode: row.categoryCode, ...(id === 'resources' && { typeCode: row.typeCode }),
      warnings: id === 'resources' ? resourceWarnings(row) : row.categoryCode ? [] : ['分类待核'] }));
    if (action === 'categories') {
      if (method === 'GET' && !command) return catalogCategories(db, id);
      if (method === 'GET' && version === 'references') {
        requiredRow(catalogCategories(db, id), 'code', command);
        const references = row => [row.categoryCode, row.typeCode].includes(command);
        return { records: adaptedRows(db, id, user).filter(references).map(row => ({ id: row.id, name: row.name ?? row.title })),
          versions: id === 'resources' ? (db['resource-versions'] ?? []).filter(references).map(row => ({ id: row.id, version: row.version })) : [] };
      }
      if (id === 'resources' && !version && method === (command ? 'PATCH' : 'POST')) return changeResourceCategory(db, command, data, user);
    }
  }

  if (area === 'knowledge-reviews') {
    requireAction(user, 'knowledge.review');
    if (method === 'GET') return db[area];
    const row = requiredRow(db[area], 'id', id);
    if (row.status !== '待审核') throw new Error('该申请已处理');
    if (method !== 'POST' || action !== 'decision' || !['APPROVED', 'REJECTED'].includes(data.decision)) throw new LocalApiError(422, 'INVALID_REVIEW_DECISION', '请选择有效的审核结果');
    const approved = data.decision === 'APPROVED';
    if (approved) requireAction(user, 'knowledge.write');
    if (!approved && !data.reason?.trim()) throw new Error('请填写退回理由');
    const conflicts = row.conflicts ?? [];
    if (approved && conflicts.length && data.cfDecision !== 'replace') {
      throw new LocalApiError(422, 'CONFLICT_DECISION_REQUIRED', '存在冲突条款，通过前请选择替代既有条款');
    }
    const replacements = approved ? conflicts.map(conflict => {
      const isRule = conflict.id.startsWith('R-');
      if (isRule) requireAction(user, 'rule.write');
      return requiredRow(isRule ? db.rules : db.knowledge, 'id', conflict.id);
    }) : [];
    let replacement;
    if (approved && row.catalogChange) {
      const change = row.catalogChange;
      const entry = requiredRow(db.knowledge, 'id', change.recordId);
      checkRecordVersion(entry, change.version);
      replacement = upsert(db.knowledge, entry.id, change.patch, 'K');
    }
    if (approved && !row.catalogChange) replacement = upsert(db.knowledge, null, {
      title: row.title, table: row.table ?? '场景要求', categoryCode: row.categoryCode, scope: row.scope, scene: row.scene,
      applicableFeatureCodes: row.applicableFeatureCodes, candidateMethods: row.candidateMethods,
      source: row.id, status: '生效', content: row.content, refs: row.refs ?? [],
      conditions: row.conditions, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo, counterExample: row.counterExample,
    }, 'K');
    for (const record of replacements.filter(entry => entry.id !== replacement?.id)) {
      Object.assign(record, { status: '已失效', replacedBy: replacement.id, updatedAt: localTime() });
    }
    Object.assign(row, { status: approved ? '已通过' : '已退回', memo: data.reason, reviewedBy: user.person.name, reviewedAt: localTime(),
      ...(conflicts.length && { cfDecision: approved ? '替代既有条款' : '保留既有条款并退回' }) });
    return row;
  }

  const config = CATALOGS[area];
  if (!config) throw new LocalApiError(404, 'NOT_FOUND', '接口不存在');
  const rows = db[area];
  if (!(['scenes', 'part-types'].includes(area) && method === 'GET' && user.allowedActions.includes('task.read'))) requireAction(user, READ_ACTIONS[area]);
  if (area === 'resources') {
    if (id === 'imports') return importResources(db, action, command, method, data, user);
    if (id === 'matches' && method === 'POST') return matchResources(db, data);
    if (id && action === 'versions' && method === 'GET') return resourceVersions(db, id, command);
    if (method === 'GET' && !action) {
      const visible = adaptedRows(db, area, user);
      return id ? requiredRow(visible, 'id', id) : filterCatalogRows(area, visible, Object.fromEntries(query ?? []));
    }
    requireAction(user, config.write);
    if (!action && (method === (id ? 'PATCH' : 'POST') || id && method === 'DELETE')) {
      return saveResource(db, id, method === 'DELETE' ? { availabilityStatus: 'unavailable' } : data, user);
    }
    throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
  }
  if (method === 'GET') {
    const visible = Object.hasOwn(catalogReadActions, area) ? adaptedRows(db, area, user) : visibleCatalogRows(db, area, user);
    if (area === 'tools' && action === 'references') return requiredRow(visible, 'id', id).refNodes ?? [];
    if (area === 'skills') {
      const nodes = [
        ...(db['workflow-versions'] ?? []).flatMap(version => version.nodes ?? []),
        ...(db['workflow-nodes'] ?? []),
      ];
      const labels = new Map(nodes.filter(node => node.label).map(node => [node.key, node.label]));
      const displaySkill = skill => ({
        ...skill,
        refNodeLabels: Object.fromEntries((skill.refNodes ?? []).filter(key => labels.has(key)).map(key => [key, labels.get(key)])),
      });
      return id ? displaySkill(requiredRow(visible, 'id', id)) : visible.map(displaySkill);
    }
    return id ? requiredRow(visible, 'id', id) : Object.hasOwn(catalogReadActions, area)
      ? filterCatalogRows(area, visible, Object.fromEntries(query ?? [])) : visible;
  }
  if (area === 'knowledge' && action === 'review-requests') {
    requireAction(user, 'knowledge.submit');
    const item = requiredRow(rows, 'id', id);
    if ((item.owner ?? '林工') !== user.person.name || item.scope !== '个人级') throw new Error('只能提交本人的个人知识');
    if (db['knowledge-reviews'].some(review => review.knowledgeId === id && review.status === '待审核')) throw new Error('该记录已有待审核申请');
    return submitReview(db, { title: item.title, table: item.table, content: item.content,
      categoryCode: adaptCatalogRecord(area, item).categoryCode, applicableFeatureCodes: item.applicableFeatureCodes,
      candidateMethods: item.candidateMethods, ...data, knowledgeId: id }, user);
  }
  requireAction(user, config.write);
  if (area === 'tools' && action === 'trials') {
    const tool = requiredRow(rows, 'id', id);
    return { status: 'SUCCEEDED', output: { sample: data.input, schema: tool.outputSchema, simulated: true } };
  }
  if (id && catalogReadActions[area]) {
    const record = requiredRow(visibleCatalogRows(db, area, user), 'id', id);
    if (area === 'knowledge' && record.scope !== '个人级') requireAction(user, 'knowledge.review');
    if (method === 'DELETE') {
      rows.splice(rows.indexOf(record), 1);
      return { id, deleted: true };
    }
    if (area === 'knowledge' && (data.scope && data.scope !== record.scope || Object.hasOwn(data, 'owner'))) {
      throw new LocalApiError(422, 'INVALID_KNOWLEDGE_SCOPE', '编辑时请保留知识范围与所有人');
    }
  }
  if (method !== (id ? 'PATCH' : 'POST') || action) throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
  const { id: proposedId, ...values } = data;
  if (['knowledge', 'rules'].includes(area)) validateCatalogEntry(area, values, id ? requiredRow(rows, 'id', id) : null, user);
  if (area === 'knowledge') {
    const from = values.effectiveFrom;
    const to = values.effectiveTo;
    const validDate = value => !value || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
    if (!validDate(from) || !validDate(to) || (from && to && to < from)) {
      throw new LocalApiError(422, 'INVALID_KNOWLEDGE_DATES', '请填写有效的知识起止日期');
    }
  }
  if (area === 'rules' && values.ruleType === 'order' && (!values.order?.before?.trim() || !values.order?.after?.trim()
    || values.order.before.trim() === values.order.after.trim())) {
    throw new LocalApiError(422, 'INVALID_RULE_ORDER', '顺序约束须填写不同的前置和后置工序');
  }
  if (!id && area === 'knowledge') {
    values.scope ??= '个人级';
    values.owner = user.person.name;
    values.status = '生效';
    if (values.scope !== '个人级') return submitReview(db, values, user);
  }
  if (!id && proposedId) {
    if (rows.some(row => row.id.toLowerCase() === proposedId.toLowerCase())) throw new Error('资源编号已存在');
    const record = { ...values, id: proposedId, updatedAt: localTime() };
    rows.unshift(record);
    return record;
  }
  return upsert(rows, id, values, config.prefix);
}

