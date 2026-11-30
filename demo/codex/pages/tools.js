const TOOL_KINDS = { PLATFORM: '平台功能', EXTERNAL_API: '外部 API', SCRIPT: '自定义脚本' };

export default async function mountTools({ main, db, ui, role }) {
  const { esc, title, panel, table, button, link, tag, field, open, notify, id } = ui;
  const { tools, workflows, workflow_nodes: nodes, workflow_versions: versions } =
    await db.read('tools', 'workflows', 'workflow_nodes', 'workflow_versions');
  const canEdit = role === 'maintainer';
  let kind = '';

  function render() {
    const rows = tools.filter(tool => !kind || tool.kind === kind).map(tool => [
      esc(tool.id),
      `<strong>${esc(tool.name)}</strong>`,
      esc(TOOL_KINDS[tool.kind] ?? tool.kind),
      esc(tool.inputSchema),
      esc(tool.outputSchema),
      tag(tool.enabled ? '已启用' : '未启用', tool.enabled ? 'green' : 'neutral'),
      `<div class="toolbar">${button('查看引用', 'refs', 'link', tool.id)}
        ${tool.enabled ? button('模拟试跑', 'trial', 'link', tool.id) : ''}
        ${canEdit ? button('编辑', 'edit', 'link', tool.id) : ''}</div>`
    ]);
    main.innerHTML = title('工具管理', '维护工艺节点可调用的平台能力、外部接口和脚本。', canEdit ? button('新增工具', 'new', 'primary') : '') +
      panel('工具列表', `<div class="filters">${field('工具类型', `<select name="kind"><option value="">全部类型</option>
        ${Object.entries(TOOL_KINDS).map(([value, label]) => `<option value="${value}" ${kind === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`)}</div>
        ${table(['编号', '工具名称', '类型', '输入', '输出', '状态', '操作'], rows, '没有符合条件的工具')}`);
  }

  function showReferences(tool) {
    const rows = nodes.filter(node => node.toolIds.includes(tool.id)).map(node => {
      const version = versions.find(item => item.id === node.workflowVersionId);
      const workflow = workflows.find(item => item.id === version?.workflowId);
      return [
        esc(workflow?.name ?? '—'), esc(version?.version ?? '—'),
        esc(node.name), link('查看节点', `workflow-editor.html?id=${encodeURIComponent(node.workflowVersionId)}&node=${encodeURIComponent(node.nodeKey)}`)
      ];
    });
    open(`${tool.name} · 引用节点`, table(['工作流', '版本', '节点', '操作'], rows, '暂无工作流节点引用'), { drawer: true });
  }

  function showTrial(tool) {
    open('工具模拟试跑', `<p class="muted">输入要求　${esc(tool.inputSchema)}<br>返回结构　${esc(tool.outputSchema)}</p>
      ${field('样例输入', '<textarea name="payload" rows="4" required></textarea>')}
      <div class="notice" data-trial-result role="status" hidden></div>`, {
      submitLabel: '运行',
      onSubmit(form) {
        const result = document.querySelector('[data-trial-result]');
        const payload = String(form.get('payload') ?? '').trim();
        result.hidden = false;
        result.textContent = payload
          ? `模拟运行成功。已收到样例输入，预计返回「${tool.outputSchema}」。`
          : '请输入样例数据。';
        return false;
      }
    });
  }

  function editTool(tool) {
    const config = tool ?? { name: '', kind: 'PLATFORM', inputSchema: '', outputSchema: '', enabled: false };
    open(tool ? '编辑工具' : '新增工具', `<div class="fields">
      ${field('工具名称', `<input name="name" value="${esc(config.name)}" maxlength="60" required>`)}
      ${field('工具类型', `<select name="kind">${Object.entries(TOOL_KINDS).map(([value, label]) =>
        `<option value="${value}" ${config.kind === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`)}
      ${field('输入要求', `<input name="inputSchema" value="${esc(config.inputSchema)}" required>`)}
      ${field('输出结构', `<input name="outputSchema" value="${esc(config.outputSchema)}" required>`)}
      ${field('状态', `<select name="enabled"><option value="true" ${config.enabled ? 'selected' : ''}>已启用</option>
        <option value="false" ${config.enabled ? '' : 'selected'}>未启用</option></select>`)}
      </div>`, {
      drawer: true,
      submitLabel: '保存工具',
      onSubmit(form) {
        const name = String(form.get('name')).trim();
        const inputSchema = String(form.get('inputSchema')).trim();
        const outputSchema = String(form.get('outputSchema')).trim();
        if (!name || !inputSchema || !outputSchema) {
          notify('请填写名称、输入要求和输出结构。');
          return false;
        }
        const enabled = form.get('enabled') === 'true';
        if (tool?.enabled && !enabled && nodes.some(node => node.toolIds.includes(tool.id) &&
          versions.some(version => version.id === node.workflowVersionId && version.status === 'PUBLISHED'))) {
          notify('该工具被已发布工作流引用。请先处理相关引用。');
          return false;
        }
        const record = { id: tool?.id ?? id('TOOL'), name, kind: form.get('kind'), inputSchema, outputSchema, enabled };
        if (tool) Object.assign(tool, record);
        else tools.push(record);
        db.save('tools', tools);
        render();
        notify('工具配置已保存。');
      }
    });
  }

  main.onchange = event => {
    if (event.target.name !== 'kind') return;
    kind = event.target.value;
    render();
    main.querySelector('[name="kind"]')?.focus();
  };
  main.onclick = event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    const tool = tools.find(item => item.id === value);
    if (action === 'refs' && tool) showReferences(tool);
    if (action === 'trial' && tool?.enabled) showTrial(tool);
    if (canEdit && (action === 'new' || (action === 'edit' && tool))) editTool(tool);
  };
  render();
}

