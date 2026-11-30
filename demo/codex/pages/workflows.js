export default async function mountWorkflows({ main, db, ui, role }) {
  const { esc, title, panel, table, status, link, field, open, button, id, date, notify } = ui;
  const { workflows, workflow_versions: versions, workflow_nodes: nodes, part_types: partTypes } =
    await db.read('workflows', 'workflow_versions', 'workflow_nodes', 'part_types');
  const canEdit = role === 'maintainer';
  const filters = { partTypeId: '', status: '' };

  function render() {
    const rows = versions.flatMap(version => {
      const workflow = workflows.find(item => item.id === version.workflowId);
      if (!workflow || (filters.partTypeId && workflow.partTypeId !== filters.partTypeId) ||
          (filters.status && version.status !== filters.status)) return [];
      const partType = partTypes.find(item => item.id === workflow.partTypeId);
      const nodeCount = nodes.filter(node => node.workflowVersionId === version.id).length;
      const editorUrl = `workflow-editor.html?id=${encodeURIComponent(version.id)}`;
      return [[
        `<strong>${esc(workflow.name)}</strong><div class="muted mini">${esc(workflow.description)}</div>`,
        esc(partType?.name ?? workflow.partTypeId),
        esc(version.version),
        status(version.status),
        esc(nodeCount),
        esc(date(version.updatedAt)),
        `<div class="toolbar">${link(version.status === 'DRAFT' && canEdit ? '编排' : '查看', editorUrl)}
          ${canEdit ? button('复制为草稿', 'copy', 'link', version.id) : ''}</div>`
      ]];
    });
    main.innerHTML = title('工作流管理', '按零件类型管理工艺流程及发布版本。') +
      panel('工作流版本', `<div class="filters">
        ${field('适用零件', `<select name="partTypeId"><option value="">全部零件</option>
          ${partTypes.map(partType => `<option value="${esc(partType.id)}" ${filters.partTypeId === partType.id ? 'selected' : ''}>${esc(partType.name)}</option>`).join('')}
        </select>`)}
        ${field('发布状态', `<select name="status"><option value="">全部状态</option>
          <option value="DRAFT" ${filters.status === 'DRAFT' ? 'selected' : ''}>草稿</option>
          <option value="PUBLISHED" ${filters.status === 'PUBLISHED' ? 'selected' : ''}>已发布</option></select>`)}
      </div>${table(['工作流', '适用零件', '版本', '状态', '节点数', '更新时间', '操作'], rows, '没有符合条件的工作流版本')}`);
  }

  main.onchange = event => {
    const { name, value } = event.target;
    if (!Object.hasOwn(filters, name)) return;
    filters[name] = value;
    render();
    main.querySelector(`[name="${name}"]`)?.focus();
  };

  main.onclick = event => {
    const action = event.target.closest('[data-action="copy"]');
    if (!action || !canEdit) return;
    const source = versions.find(version => version.id === action.dataset.value);
    if (!source) return;
    open('复制为草稿', `<p class="muted">复制 ${esc(source.version)} 的节点、分支和引用配置。</p>
      ${field('新版本号', '<input name="version" placeholder="例如 V1.2" maxlength="20" required>')}`, {
      submitLabel: '创建草稿',
      onSubmit(form) {
        const version = String(form.get('version') ?? '').trim();
        if (!version) {
          notify('请输入新版本号。');
          return false;
        }
        if (versions.some(item => item.workflowId === source.workflowId && item.version.toLowerCase() === version.toLowerCase())) {
          notify('该工作流已有同名版本。');
          return false;
        }
        const versionId = id('WV');
        const copies = nodes.filter(node => node.workflowVersionId === source.id).map(node =>
          ({ ...structuredClone(node), id: id('NODE'), workflowVersionId: versionId }));
        db.save('workflow_nodes', [...nodes, ...copies]);
        db.save('workflow_versions', [
          ...versions, { ...source, id: versionId, version, status: 'DRAFT', updatedAt: new Date().toISOString() }
        ]);
        window.location.assign(`workflow-editor.html?id=${encodeURIComponent(versionId)}`);
      }
    });
  };

  render();
}

