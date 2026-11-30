
export default async function renderScenes({ main, db, ui, role }) {
  const { scenes, tasks } = await db.read('scenes', 'tasks');
  const { esc, title, panel, table, tag, button, field, open, notify, id } = ui;
  const canEdit = role === 'maintainer';
  const form = scene => `<div class="fields">
    ${field('场景编码', `<input name="code" required maxlength="40" value="${esc(scene?.code)}">`)}
    ${field('场景名称', `<input name="name" required maxlength="60" value="${esc(scene?.name)}">`)}
    ${field('装配要求', `<textarea name="description" rows="3" required>${esc(scene?.description)}</textarea>`)}
    ${field('状态', `<select name="enabled"><option value="true">启用</option><option value="false" ${scene?.enabled === false ? 'selected' : ''}>停用</option></select>`)}
  </div>`;

  function render() {
    const rows = scenes.map(scene => [
      esc(scene.code), `<strong>${esc(scene.name)}</strong>`, esc(scene.description),
      tag(scene.enabled ? '启用' : '停用', scene.enabled ? 'green' : 'neutral'),
      String(tasks.filter(task => task.sceneId === scene.id).length),
      button(canEdit ? '编辑' : '查看', 'scene', 'link', scene.id),
    ]);
    main.innerHTML = title('工艺场景', '按装配用途管理场景，让工作流检索适用的知识、规则与检验要求。',
      canEdit ? button('新建场景', 'scene', 'primary') : '')
      + panel('场景列表', table(['编码', '装配场景', '装配要求', '状态', '关联任务', '操作'], rows));
  }

  main.onclick = event => {
    const control = event.target.closest('[data-action="scene"]');
    if (!control) return;
    const scene = scenes.find(item => item.id === control.dataset.value);
    if (!canEdit) {
      if (scene) open(scene.name, `<p class="muted">${esc(scene.code)}</p><p>${esc(scene.description)}</p>`, { drawer: true });
      return;
    }
    open(scene ? '编辑工艺场景' : '新建工艺场景', form(scene), {
      drawer: true,
      submitLabel: '保存场景',
      onSubmit(values) {
        const code = values.get('code').trim();
        const name = values.get('name').trim();
        const description = values.get('description').trim();
        if (!code || !name || !description) throw new Error('请填写场景编码、名称与装配要求。');
        if (scenes.some(item => item.id !== scene?.id && item.code.toUpperCase() === code.toUpperCase())) {
          throw new Error('场景编码已存在。');
        }
        const updated = { id: scene?.id ?? id('SC'), code, name, description, enabled: values.get('enabled') === 'true' };
        if (scene) Object.assign(scene, updated);
        else scenes.push(updated);
        db.save('scenes', scenes);
        render();
        notify('场景已保存。');
      },
    });
  };

  render();
}

