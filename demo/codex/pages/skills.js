export default async function mountSkills({ main, db, ui, role }) {
  const { esc, title, panel, table, button, link, field, open, notify, id } = ui;
  const { skills, workflow_nodes: nodes, workflow_versions: versions, workflows } =
    await db.read('skills', 'workflow_nodes', 'workflow_versions', 'workflows');
  const canEdit = role === 'maintainer';
  let search = '';

  function render() {
    const key = search.trim().toLowerCase();
    const rows = skills.filter(skill => `${skill.id} ${skill.name}`.toLowerCase().includes(key)).map(skill => [
      esc(skill.id), `<strong>${esc(skill.name)}</strong>`, esc(skill.inputSchema), esc(skill.outputSchema),
      esc(nodes.filter(node => node.skillIds.includes(skill.id)).length),
      `<div class="toolbar">${button('查看详情', 'detail', 'link', skill.id)}
        ${canEdit ? button('编辑', 'edit', 'link', skill.id) : ''}</div>`
    ]);
    main.innerHTML = title('技能管理', '维护工作流节点引用的工艺分析指引及成果格式。', canEdit ? button('新增技能', 'new', 'primary') : '') +
      panel('技能列表', `<form class="filters" data-filter>
        ${field('名称或编号', `<input name="search" value="${esc(search)}" placeholder="输入技能名称或编号">`)}
        <button type="submit" class="btn">查询</button>
      </form>${table(['编号', '技能名称', '输入要求', '成果格式', '引用节点数', '操作'], rows, '没有符合条件的技能')}`);
  }

  function showSkill(skill) {
    const rows = nodes.filter(node => node.skillIds.includes(skill.id)).map(node => {
      const version = versions.find(item => item.id === node.workflowVersionId);
      const workflow = workflows.find(item => item.id === version?.workflowId);
      return [esc(workflow?.name ?? '—'), esc(version?.version ?? '—'), link(node.name,
        `workflow-editor.html?id=${encodeURIComponent(node.workflowVersionId)}&node=${encodeURIComponent(node.nodeKey)}`)];
    });
    open(skill.name, `<dl><dt>输入要求</dt><dd>${esc(skill.inputSchema)}</dd>
      <dt>成果格式</dt><dd>${esc(skill.outputSchema)}</dd><dt>判断指引</dt><dd>${esc(skill.guidance)}</dd></dl>
      <h3>工作流引用</h3>${table(['工作流', '版本', '节点'], rows, '暂无引用节点')}`, { drawer: true });
  }

  function editSkill(skill) {
    const config = skill ?? {};
    open(skill ? '编辑技能' : '新增技能', `
      ${field('技能名称', `<input name="name" value="${esc(config.name ?? '')}" maxlength="60" required>`)}
      ${field('输入要求', `<input name="inputSchema" value="${esc(config.inputSchema ?? '')}" required>`)}
      ${field('成果格式', `<input name="outputSchema" value="${esc(config.outputSchema ?? '')}" required>`)}
      ${field('判断指引', `<textarea name="guidance" rows="5" required>${esc(config.guidance ?? '')}</textarea>`)}`, {
      drawer: true,
      submitLabel: '保存技能',
      onSubmit(form) {
        const fields = Object.fromEntries(Array.from(form, ([key, value]) => [key, String(value).trim()]));
        if (!fields.name || !fields.inputSchema || !fields.outputSchema || !fields.guidance) {
          notify('请填写名称、输入要求、成果格式和判断指引。');
          return false;
        }
        if (skill) Object.assign(skill, fields);
        else skills.push({ id: id('SK'), ...fields });
        db.save('skills', skills);
        render();
        notify('技能配置已保存。');
      }
    });
  }

  main.onsubmit = event => {
    if (!event.target.matches('[data-filter]')) return;
    event.preventDefault();
    search = String(new FormData(event.target).get('search'));
    render();
    main.querySelector('[name="search"]')?.focus();
  };
  main.onclick = event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    const skill = skills.find(item => item.id === value);
    if (action === 'detail' && skill) showSkill(skill);
    if (canEdit && (action === 'new' || (action === 'edit' && skill))) editSkill(skill);
  };
  render();
}

