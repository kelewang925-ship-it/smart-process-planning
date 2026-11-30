const EXECUTORS = { TOOL: '工具', AI: 'AI 推理', HUMAN: '人工确认' };
const VIEWS = {
  features: '特征与来源',
  routeProposal: '候选路线',
  routeReview: '路线复核',
  operations: '工序明细',
  parametersAndInspection: '参数与检验',
  finalReview: '最终确认'
};

function validateVersion(nodes, tools, skills) {
  if (!nodes.length) return ['至少需要一个节点。'];

  const byKey = new Map(nodes.map(node => [node.nodeKey, node]));
  const errors = [];
  if (byKey.size !== nodes.length) errors.push('节点键必须唯一。');

  for (const node of nodes) {
    const allowedInputs = new Set(nodes.slice(0, node.position - 1).map(item => item.nodeKey));
    if (node.inputRefs.some(ref => !ref.startsWith('task.') && !allowedInputs.has(ref))) {
      errors.push(`「${node.name}」的输入需来自任务或前序节点。`);
    }
    if (node.executor === 'TOOL' && !node.toolIds.length) errors.push(`「${node.name}」需要指定执行工具。`);
    if (node.toolIds.some(ref => !tools.some(tool => tool.id === ref && tool.enabled))) {
      errors.push(`「${node.name}」引用了未启用或不存在的工具。`);
    }
    if (node.skillIds.some(ref => !skills.some(skill => skill.id === ref))) {
      errors.push(`「${node.name}」引用了不存在的技能。`);
    }
    if (node.transitions.some(edge => !byKey.has(edge.toNodeKey))) errors.push(`「${node.name}」的分支指向不存在的节点。`);
    if (node.transitions.length && (node.transitions.at(-1).condition ||
        node.transitions.slice(0, -1).some(edge => !edge.condition))) {
      errors.push(`「${node.name}」需将唯一的默认分支放在末尾。`);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(key) {
    if (visiting.has(key)) {
      errors.push('工作流包含循环分支。');
      return;
    }
    const node = byKey.get(key);
    if (!node || visited.has(key)) return;
    visiting.add(key);
    node.transitions.forEach(edge => visit(edge.toNodeKey));
    visiting.delete(key);
    visited.add(key);
  }
  visit(nodes[0].nodeKey);
  if (visited.size !== nodes.length) errors.push('存在从首节点无法到达的节点。');
  return Array.from(new Set(errors));
}

export default async function mountWorkflowEditor({ main, db, ui, role, query }) {
  const { esc, title, panel, table, button, link, tag, field, open, notify, status, date } = ui;
  const data = await db.read('workflows', 'workflow_versions', 'workflow_nodes', 'part_types', 'tools', 'skills', 'files');
  const versions = data.workflow_versions;
  const version = versions.find(item => item.id === (query.get('id') ?? versions[0]?.id));
  const workflow = data.workflows.find(item => item.id === version?.workflowId);
  const back = `<div class="back">${link('← 返回工作流管理', 'workflows.html')}</div>`;
  if (!version || !workflow) {
    main.innerHTML = back + title('工作流编排') + panel('未找到流程版本', '<p class="muted">请从工作流管理选择要查看的版本。</p>');
    return;
  }

  const { tools, skills } = data;
  const partType = data.part_types.find(item => item.id === workflow.partTypeId);
  const nodes = data.workflow_nodes.filter(node => node.workflowVersionId === version.id).sort((a, b) => a.position - b.position);
  let selected = nodes.find(node => node.nodeKey === query.get('node')) ?? nodes[0];
  const canEdit = () => role === 'maintainer' && version.status === 'DRAFT';
  const findNames = (records, keys) => keys.map(key => records.find(item => item.id === key)?.name ?? key).join('、') || '—';

  function details(node) {
    if (!node) return panel('节点配置', '<p class="muted">当前版本没有节点。</p>');
    const properties = [
      ['节点标识', esc(node.nodeKey)], ['执行方式', esc(EXECUTORS[node.executor] ?? node.executor)],
      ['节点视图', esc(VIEWS[node.viewKey] ?? node.viewKey)],
      ['输入引用', esc(node.inputRefs.join('、') || '—')], ['输出结构键', esc(node.outputSchemaKey)],
      ['工具引用', esc(findNames(tools, node.toolIds))], ['技能引用', esc(findNames(skills, node.skillIds))]
    ];
    const transitions = node.transitions.map(edge => [
      esc(nodes.find(item => item.nodeKey === edge.toNodeKey)?.name ?? edge.toNodeKey),
      esc(edge.condition || '默认')
    ]);
    return panel(node.name, `${table(['配置项', '值'], properties)}
      <h3>出站分支</h3>${table(['下一节点', '转移条件'], transitions, '终点节点')}`,
    canEdit() ? button('编辑节点', 'edit', 'default', node.id) : '');
  }

  function render() {
    const actions = `${button('模拟试跑', 'trial')}${canEdit() ? button('发布版本', 'publish', 'primary') : ''}`;
    const steps = nodes.map(node => `<button type="button" class="step ${selected?.id === node.id ? 'active' : ''}" aria-pressed="${selected?.id === node.id}" data-action="select" data-value="${esc(node.id)}">
      <span class="mini">节点 ${esc(node.position)} · ${esc(EXECUTORS[node.executor] ?? node.executor)}</span><br><strong>${esc(node.name)}</strong></button>`).join('');
    main.innerHTML = back + title('工作流编排', workflow.name, actions) +
      `<div class="stack">
        ${panel('版本信息', `<div class="summary"><span>当前版本　<strong>${esc(version.version)}</strong>　${status(version.status)}</span>
        <span>适用零件　<strong>${esc(partType?.name ?? workflow.partTypeId)}</strong></span>
        <span class="muted">更新于 ${esc(date(version.updatedAt))}</span></div>`)}
        ${panel('执行顺序', `<div class="flow">${steps || '<p class="muted">当前没有节点。</p>'}</div>`)}
        ${details(selected)}
      </div>`;
  }

  function showIssues(errors) {
    open('流程校验未通过', `<ul>${errors.map(error => `<li>${esc(error)}</li>`).join('')}</ul>`);
  }

  function editNode(node) {
    const options = Object.entries(EXECUTORS).map(([key, text]) =>
      `<option value="${key}" ${key === node.executor ? 'selected' : ''}>${text}</option>`
    ).join('');
    const viewOptions = Object.entries(VIEWS).map(([key, text]) =>
      `<option value="${key}" ${key === node.viewKey ? 'selected' : ''}>${text}</option>`
    ).join('');
    const pickReferences = (name, records, selectedIds) =>
      records.map(item => `<label><input name="${name}" type="checkbox" value="${esc(item.id)}" ${selectedIds.includes(item.id) ? 'checked' : ''}>
        ${esc(item.name)}${item.enabled === false ? '（未启用）' : ''}</label>`).join(' ');
    const branches = node.transitions.map(edge => edge.condition ? `${edge.toNodeKey} | ${edge.condition}` : edge.toNodeKey).join('\n');
    open('编辑节点', `<p class="muted">节点标识 ${esc(node.nodeKey)}</p>
      <div class="fields">
        ${field('节点名称', `<input name="name" value="${esc(node.name)}" required maxlength="40">`)}
        ${field('执行方式', `<select name="executor">${options}</select>`)}
        ${field('成果视图', `<select name="viewKey">${viewOptions}</select>`)}
        ${field('输出结构键', `<input name="outputSchemaKey" value="${esc(node.outputSchemaKey)}" required>`)}
      </div>
      ${field('输入引用（半角逗号分隔）', `<input name="inputRefs" value="${esc(node.inputRefs.join(', '))}">`)}
      <fieldset><legend>工具引用</legend>${pickReferences('toolIds', tools, node.toolIds)}</fieldset>
      <fieldset><legend>技能引用</legend>${pickReferences('skillIds', skills, node.skillIds)}</fieldset>
      ${field('转移分支（每行一个节点键，可用 | 附加条件）', `<textarea name="transitions" rows="4">${esc(branches)}</textarea>`)}
      <div class="notice" data-editor-error role="alert" hidden></div>`, {
      drawer: true,
      submitLabel: '保存节点',
      onSubmit(form) {
        const name = String(form.get('name')).trim();
        const outputSchemaKey = String(form.get('outputSchemaKey')).trim();
        const transitions = String(form.get('transitions')).split('\n').map(line => line.trim()).filter(Boolean).map(line => {
          const [target, ...condition] = line.split('|');
          return { toNodeKey: target.trim(), condition: condition.join('|').trim() || null };
        });
        const unknown = transitions.find(edge => !nodes.some(item => item.nodeKey === edge.toNodeKey));
        const input = String(form.get('inputRefs')).split(',').map(ref => ref.trim()).filter(Boolean);
        const inputError = input.find(ref => !ref.startsWith('task.') &&
          !nodes.some(item => item.nodeKey === ref && item.position < node.position));
        const message = !name || !outputSchemaKey ? '请填写名称及输出结构键。'
          : unknown ? `未找到下一节点「${unknown.toNodeKey}」。`
          : inputError ? `输入引用「${inputError}」必须来自任务或前序节点。` : '';
        if (message) {
          const error = document.querySelector('[data-editor-error]');
          error.hidden = false;
          error.textContent = message;
          return false;
        }
        Object.assign(node, {
          name, outputSchemaKey,
          executor: form.get('executor'), viewKey: form.get('viewKey'), inputRefs: input,
          transitions, toolIds: form.getAll('toolIds'), skillIds: form.getAll('skillIds')
        });
        version.updatedAt = new Date().toISOString();
        db.save('workflow_nodes', data.workflow_nodes);
        db.save('workflow_versions', versions);
        render();
        notify('节点配置已保存。');
      }
    });
  }

  function startTrial() {
    const errors = validateVersion(nodes, tools, skills);
    if (errors.length) return showIssues(errors);
    const files = data.files.map(file => `<option value="${esc(file.id)}">${esc(file.name)}</option>`).join('');
    open('模拟试跑', `${field('样例解析文件', `<select name="file" required><option value="">请选择样例</option>${files}</select>`)}
      <div data-trial-result role="status"></div>`, {
      submitLabel: '开始试跑',
      onSubmit(form) {
        const file = data.files.find(item => item.id === form.get('file'));
        if (!file) return false;
        const byKey = new Map(nodes.map(node => [node.nodeKey, node]));
        const rows = [];
        let current = nodes[0];
        while (current) {
          rows.push([esc(current.name), esc(EXECUTORS[current.executor] ?? current.executor), tag('样例通过', 'green')]);
          const next = current.transitions.find(edge => !edge.condition);
          current = byKey.get(next?.toNodeKey);
        }
        document.querySelector('[data-trial-result]').innerHTML = `<p>已按默认分支试跑 ${esc(file.name)}。</p>
          ${table(['节点', '执行方式', '模拟结果'], rows)}`;
        return false;
      }
    });
  }

  function publish() {
    const errors = validateVersion(nodes, tools, skills);
    if (errors.length) return showIssues(errors);
    open('发布工作流版本', `<p>发布 ${esc(version.version)} 后，工艺员可以在创建任务时选择此版本。</p>`, {
      submitLabel: '确认发布',
      onSubmit() {
        version.status = 'PUBLISHED';
        version.updatedAt = new Date().toISOString();
        db.save('workflow_versions', versions);
        render();
        notify('版本已发布。');
      }
    });
  }

  main.onclick = event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    const node = nodes.find(item => item.id === value);
    if (action === 'select' && node) {
      selected = node;
      render();
      Array.from(main.querySelectorAll('[data-action="select"]')).find(item => item.dataset.value === node.id)?.focus();
    }
    if (action === 'edit' && node && canEdit()) editNode(node);
    if (action === 'trial') startTrial();
    if (action === 'publish' && canEdit()) publish();
  };
  render();
}

