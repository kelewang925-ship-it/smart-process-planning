
export default async function renderSettings({ main, db, ui, role, query }) {
  if (query.get('section') === 'agents') {
    location.replace('./agent-settings.html');
    return;
  }
  const { users, roles, part_types, connections, field_mappings } = await db.read(
    'users', 'roles', 'part_types', 'connections', 'field_mappings',
  );
  const { esc, title, panel, table, tag, button, link, open, field, notify } = ui;
  const pages = [
    ['access', '账号与权限'],
    ['parts', '零件类型'],
    ['connections', '连接配置'],
    ['mappings', '字段映射'],
  ];
  const canEdit = role === 'maintainer';
  const selected = pages.find(([key]) => key === query.get('section'))?.[0] ?? 'access';

  function contents() {
    switch (selected) {
      case 'parts':
        return table(['编号', '零件类型'], part_types.map(item => [esc(item.code), esc(item.name)]));
      case 'connections':
        return table(['连接项', '状态', '操作'], connections.map(item => [
          esc(item.name), tag(item.status, 'orange'), button('查看连接', 'connection', 'link', item.id),
        ]));
      case 'mappings':
        return table(['场景', '来源字段', '目标字段', '操作'], field_mappings.map(item => [
          esc(item.kind), esc(item.sourceField), esc(item.targetField),
          canEdit ? button('编辑映射', 'mapping', 'link', item.id) : '—',
        ]));
      default:
        return table(['账号', '角色', '操作权限'], users.map(user => {
          const assigned = roles.find(entry => entry.id === user.roleId);
          return [esc(user.name), esc(assigned?.name), `<div class="toolbar">${(assigned?.permissions ?? []).map(permission => tag(permission)).join('')}</div>`];
        }));
    }
  }

  function render() {
    const tabs = pages.map(([key, label]) => link(label, `./settings.html?section=${key}`,
      key === selected ? 'primary' : 'default')).join('')
      + (canEdit ? link('智能体配置', './agent-settings.html', 'default') : '');
    main.innerHTML = title('系统管理')
      + `<nav class="toolbar settings-tabs" aria-label="系统管理分区">${tabs}</nav>`
      + panel(pages.find(([key]) => key === selected)[1], contents());
  }

  main.onclick = event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    const { action, value } = control.dataset;
    if (action === 'connection') {
      const connection = connections.find(item => item.id === value);
      if (connection) open(connection.name, `<p>联调状态 ${tag(connection.status, 'orange')}</p><p class="muted">正式连接地址和凭据由服务端维护。</p>`, { drawer: true });
    }
    if (action === 'mapping' && canEdit) {
      const mapping = field_mappings.find(item => item.id === value);
      if (!mapping) return;
      open(`编辑${mapping.kind}映射`,
        field('来源字段', `<input name="sourceField" required value="${esc(mapping.sourceField)}">`)
        + field('目标字段', `<input name="targetField" required value="${esc(mapping.targetField)}">`), {
          drawer: true,
          submitLabel: '保存映射',
          onSubmit(values) {
            const sourceField = values.get('sourceField').trim();
            const targetField = values.get('targetField').trim();
            if (!sourceField || !targetField) throw new Error('请填写来源字段和目标字段。');
            Object.assign(mapping, { sourceField, targetField });
            db.save('field_mappings', field_mappings);
            render();
            notify('字段映射已保存。');
          },
        });
    }
  };

  render();
}

