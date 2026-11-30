export const scopes = { PERSONAL: '个人级', SCENE: '场景级', ENTERPRISE: '企业级' };
export const resourceKinds = ['设备', '刀具', '工装夹具', '量具'];
const TARGETS = { knowledge_entries: '知识库', rules: '规则库', resources: '工艺资源库' };
const PREFIX = { knowledge_entries: 'KE', rules: 'RL', resources: 'RS' };

export function options(ui, entries, current = '') {
  return entries.map(([value, label]) =>
    `<option value="${ui.esc(value)}" ${value === current ? 'selected' : ''}>${ui.esc(label)}</option>`
  ).join('');
}

export function select(ui, name, entries, current, required = false) {
  return `<select class="control" name="${name}" ${required ? 'required' : ''}>${options(ui, entries, current)}</select>`;
}

export function input(ui, name, value = '', { required = false, placeholder = '' } = {}) {
  return `<input class="control" name="${name}" value="${ui.esc(value)}" placeholder="${ui.esc(placeholder)}" ${required ? 'required' : ''}>`;
}

export function textArea(ui, name, value = '', required = true) {
  return `<textarea class="control" name="${name}" rows="4" ${required ? 'required' : ''}>${ui.esc(value)}</textarea>`;
}

export function labels(ui, values) {
  return `<dl class="catalog-facts">${values.map(([label, value]) =>
    `<div><dt class="muted">${ui.esc(label)}</dt><dd>${ui.esc(value || '—')}</dd></div>`
  ).join('')}</dl>`;
}

export function valueFrom(form, name) {
  return String(form.get(name) ?? '').trim();
}

export function matches(query, ...values) {
  return values.join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

export function requestReview(ui, reviews, request) {
  reviews.unshift({
    id: ui.id('KR'),
    knowledgeEntryId: request.entryId,
    requestedBy: request.userId,
    targetScope: request.scope,
    sceneId: request.sceneId || null,
    sourceTaskId: request.sourceTaskId || null,
    status: 'PENDING',
    reviewerId: null,
    reason: null
  });
}

function draftFields(ui, target, description, data, required) {
  const text = (name, label, proposed = '') => ui.field(label,
    input(ui, name, proposed, { required: required.includes(name) }));
  const pick = (name, label, entries, proposed) => ui.field(label,
    select(ui, name, entries, proposed, required.includes(name)));
  const area = (name, label, proposed = '') => ui.field(label,
    textArea(ui, name, proposed, required.includes(name)));
  const hint = (name) => description.match(new RegExp(`(?:^|[；;，,\\n])\\s*${name}\\s*[:：]\\s*([^；;，,\\n]+)`))?.[1]?.trim();
  const headline = description.split(/[。；;\n]/)[0].slice(0, 46);
  const scene = data.scenes.find(record => description.includes(record.name));
  const sceneChoices = [['', '选择装配场景'], ...data.scenes.map(record => [record.id, record.name])];
  if (target === 'knowledge_entries') {
    return [
      text('title', '知识标题', hint('标题') || headline),
      pick('categoryId', '知识分类', data.knowledge_categories.map(record => [record.id, record.name]),
        data.knowledge_categories.find(record => description.includes(record.name))?.id
          || data.knowledge_categories.find(record => /检验/.test(description) && /检验/.test(record.name))?.id),
      pick('scope', '适用范围', Object.entries(scopes), scene ? 'SCENE' : 'PERSONAL'),
      pick('sceneId', '装配场景（场景级必填）', sceneChoices, scene?.id),
      text('source', '来源', hint('来源')),
      area('content', '知识内容', hint('内容') || description)
    ].join('');
  }
  if (target === 'rules') {
    return [
      text('title', '规则名称', hint('名称') || headline),
      pick('scope', '适用范围', Object.entries(scopes).filter(([key]) => key !== 'PERSONAL'), scene ? 'SCENE' : 'ENTERPRISE'),
      pick('sceneId', '装配场景（场景级必填）', sceneChoices, scene?.id),
      pick('partTypeId', '零件类型', data.part_types.map(record => [record.id, record.name])),
      text('source', '来源条款', hint('来源')),
      pick('strength', '要求程度', [['条件要求', '条件要求'], ['必须', '必须'], ['建议', '建议']]),
      area('condition', '适用条件', hint('适用条件') || description)
    ].join('');
  }
  const kind = resourceKinds.find(value => description.includes(value));
  return [
    text('code', '资源编号', hint('编号')),
    pick('kind', '资源类别', resourceKinds.map(value => [value, value]), kind),
    text('name', '资源名称', hint('名称') || headline),
    text('spec', '型号规格', hint('规格')),
    area('capability', '适用能力', hint('能力') || description)
  ].join('');
}

export async function openIntake(context, initialTarget, onSaved) {
  const {db, ui, user, role} = context;
  const data = await db.read('data_schemas', 'scenes', 'part_types', 'knowledge_categories', 'knowledge_entries', 'knowledge_reviews', 'rules', 'resources');
  const allowed = role === 'maintainer' ? Object.entries(TARGETS) : [['knowledge_entries', TARGETS.knowledge_entries]];
  function preview(target, description) {
    let required = data.data_schemas.find(record => record.table === target).required;
    const previewBody = () => draftFields(ui, target, description, data, required);
    ui.open('核对录入草稿', `<p class="notice">模拟识别结果。请核对目标、来源和必填内容。</p>
      ${ui.field('目标库', select(ui, 'target', allowed, target, true))}
      <div id="intake-fields" class="catalog-form">${previewBody()}</div>`, {
      submitLabel: '确认录入',
      drawer: true,
      onSubmit: async (form) => {
        const fields = Object.fromEntries(required.map(name => [name, valueFrom(form, name)]));
        if (required.some(name => !fields[name])) {
          throw new Error('请填写全部必填字段');
        }
        const sceneId = fields.scope === 'SCENE' ? valueFrom(form, 'sceneId') : '';
        if (fields.scope === 'SCENE' && !sceneId) {
          throw new Error('请选择适用装配场景');
        }
        const fresh = await db.read(target, 'knowledge_reviews');
        const rows = fresh[target];
        if (rows.some(record => target === 'resources'
          ? record.code.toLowerCase() === fields.code.toLowerCase()
          : record.title === fields.title && (record.scope !== 'PERSONAL' || record.ownerId === user.id))) {
          throw new Error(target === 'resources' ? '该资源编号已存在' : '该标题已存在，请先核对已有记录');
        }
        const requestedScope = fields.scope;
        const record = { id: ui.id(PREFIX[target]), ...fields };
        if (target === 'knowledge_entries') {
          Object.assign(record, { scope: 'PERSONAL', ownerId: user.id, sceneId: null });
          if (requestedScope !== 'PERSONAL') {
            requestReview(ui, fresh.knowledge_reviews, { entryId: record.id, userId: user.id, scope: requestedScope, sceneId });
            db.save('knowledge_reviews', fresh.knowledge_reviews);
          }
        } else if (target === 'rules') {
          record.sceneId = sceneId || null;
        } else {
          record.status = 'AVAILABLE';
        }
        rows.unshift(record);
        db.save(target, rows);
        await onSaved(rows, target, fresh.knowledge_reviews);
        ui.notify(target === 'knowledge_entries' && requestedScope !== 'PERSONAL' ? '已保存个人知识并提交共享审核' : '已保存到' + TARGETS[target]);
      }
    });
    document.querySelector('#dialog select[name="target"]')?.addEventListener('change', (event) => {
      target = event.currentTarget.value;
      required = data.data_schemas.find(record => record.table === target).required;
      document.getElementById('intake-fields').innerHTML = previewBody();
    });
  }
  ui.open('智能录入', `${ui.field('描述要录入的内容', textArea(ui, 'description'))}
    <p class="muted">可写明来源、适用场景或资源规格，例如“精加工后按航空装配要求独立检验；来源：演示规程”。</p>`, {
    submitLabel: '生成草稿',
    drawer: true,
    onSubmit: (form) => {
      const description = valueFrom(form, 'description');
      if (!description) return false;
      const recommendation = /(?:编号|规格|量具|工装夹具)/.test(description) ? 'resources'
        : /(?:规则|制度|条款)/.test(description) ? 'rules' : initialTarget;
      const target = allowed.some(([key]) => key === recommendation) ? recommendation : initialTarget;
      preview(target, description);
    }
  });
}
