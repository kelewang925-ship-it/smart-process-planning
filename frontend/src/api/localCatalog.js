import { LocalApiError, localTime, newId, requireAction, requiredRow, upsert } from './demoTransport.js';
import { catalogReadActions, searchCatalog } from './catalogSearch.js';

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
  requireAction(user, config.write);
  return config.fields;
}

function intake(db, id, action, method, data, user) {
  if (!id) {
    const target = data.target;
    intakeFields(target, user);
    if (!data.description?.trim()) throw new Error('请输入要录入的内容');
    const title = data.description.split(/[。；\n]/)[0].slice(0, 60);
    const draft = {
      id: newId('IN'), target, description: data.description, source: 'SIMULATED', fields: target === 'resources'
        ? { name: title, capability: data.description, kind: '设备' }
        : { title, content: data.description, condition: data.description, scope: target === 'knowledge' ? '个人级' : '企业级' },
    };
    (db['intake-drafts'] ??= []).push(draft);
    return draft;
  }
  const draft = requiredRow(db['intake-drafts'] ?? [], 'id', id);
  const config = CATALOGS[draft.target];
  requireAction(user, config.write);
  if (action !== 'commit' && method === 'PATCH') return Object.assign(draft, { fields: data.fields });
  if (draft.result) return draft.result;
  const fields = draft.fields;
  if (draft.target === 'knowledge' && fields.scope !== '个人级') draft.result = submitReview(db, fields, user);
  else draft.result = upsert(db[draft.target], null, {
    ...fields, ...(draft.target === 'knowledge' ? { owner: user.person.name, status: '生效' } : {}),
    ...(draft.target === 'rules' ? { status: '生效' } : {}),
    ...(draft.target === 'resources' ? { status: '可用' } : {}),
  }, config.prefix);
  return draft.result;
}

function importResources(db, child, action, method, data, user) {
  requireAction(user, 'resource.write');
  if (!child) {
    if (!Array.isArray(data.rows) || !data.rows.length) throw new Error('台账必须是非空 JSON 数组');
    const seen = new Set(db.resources.map(item => item.id.toLowerCase()));
    const rows = data.rows.map((item, index) => {
      const code = typeof item?.id === 'string' ? item.id.trim() : '';
      let error;
      if (!code || !item.name || !item.kind || !item.spec) error = '缺少编号、名称、类别或规格';
      else if (seen.has(code.toLowerCase())) error = '资源编号重复';
      if (code) seen.add(code.toLowerCase());
      return { index: index + 1, id: code, name: item?.name, error, values: item };
    });
    const batch = { id: newId('IM'), rows };
    (db.imports ??= []).push(batch);
    return batch;
  }
  const batch = requiredRow(db.imports ?? [], 'id', child);
  if (method === 'GET') return batch;
  if (action !== 'commit') throw new Error('未知导入操作');
  if (batch.committed) return batch;
  const valid = batch.rows.filter(row => !row.error);
  if (valid.some(row => db.resources.some(item => item.id.toLowerCase() === row.id.toLowerCase()))) {
    throw new Error('资源已变化，请重新预览');
  }
  db.resources.unshift(...valid.map(row => ({ ...row.values, id: row.id, status: '可用', updatedAt: localTime() })));
  return Object.assign(batch, { committed: true, importedCount: valid.length });
}

function visibleCatalogRows(db, area, user) {
  const rows = db[area];
  return area === 'knowledge'
    ? rows.filter(item => item.scope !== '个人级' || (item.owner ?? '林工') === user.person.name)
    : rows;
}

export function catalogRequest(db, [area, id, action, command], method, data, user, query) {
  if (area === 'catalog' && id === 'schemas') return Object.entries(CATALOGS)
    .filter(([, config]) => config.fields).map(([target, config]) => ({ target, fields: config.fields }));
  if (area === 'catalog' && action === 'search' && method === 'GET' && Object.hasOwn(catalogReadActions, id)) {
    requireAction(user, catalogReadActions[id]);
    return searchCatalog(id, visibleCatalogRows(db, id, user), query);
  }
  if (area === 'intake-drafts') return intake(db, id, action, method, data, user);
  if (area === 'resources' && id === 'imports') return importResources(db, action, command, method, data, user);

  if (area === 'knowledge-reviews') {
    requireAction(user, 'knowledge.review');
    if (method === 'GET') return db[area];
    const row = requiredRow(db[area], 'id', id);
    if (row.status !== '待审核') throw new Error('该申请已处理');
    const approved = data.decision === 'APPROVED';
    if (!approved && !data.reason?.trim()) throw new Error('请填写退回理由');
    Object.assign(row, { status: approved ? '已通过' : '已退回', memo: data.reason, reviewedBy: user.person.name, reviewedAt: localTime() });
    if (approved) upsert(db.knowledge, null, {
      title: row.title, table: row.table ?? '场景要求', scope: row.scope, scene: row.scene,
      source: row.id, status: '生效', content: row.content, refs: row.refs ?? [],
    }, 'K');
    return row;
  }

  const config = CATALOGS[area];
  if (!config) throw new LocalApiError(404, 'NOT_FOUND', '接口不存在');
  const rows = db[area];
  if (method === 'GET') {
    const visible = visibleCatalogRows(db, area, user);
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
    return id ? requiredRow(visible, 'id', id) : visible;
  }
  if (area === 'knowledge' && action === 'review-requests') {
    requireAction(user, 'knowledge.submit');
    const item = requiredRow(rows, 'id', id);
    if ((item.owner ?? '林工') !== user.person.name || item.scope !== '个人级') throw new Error('只能提交本人的个人知识');
    if (db['knowledge-reviews'].some(review => review.knowledgeId === id && review.status === '待审核')) throw new Error('该记录已有待审核申请');
    return submitReview(db, { title: item.title, table: item.table, content: item.content, ...data, knowledgeId: id }, user);
  }
  requireAction(user, config.write);
  if (area === 'tools' && action === 'trials') {
    const tool = requiredRow(rows, 'id', id);
    return { status: 'SUCCEEDED', output: { sample: data.input, schema: tool.outputSchema, simulated: true } };
  }
  const { id: proposedId, ...values } = data;
  if (!id && proposedId) {
    if (rows.some(row => row.id.toLowerCase() === proposedId.toLowerCase())) throw new Error('资源编号已存在');
    const record = { ...values, id: proposedId, updatedAt: localTime() };
    rows.unshift(record);
    return record;
  }
  return upsert(rows, id, values, config.prefix);
}

