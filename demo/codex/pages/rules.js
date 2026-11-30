import {input, labels, matches, openIntake, scopes, select, valueFrom} from './catalog-intake.js';

export default async function renderRules(context) {
  const {main, db, ui, role} = context;
  const {esc, title, panel, table, tag, button, field, open, notify} = ui;
  const {rules, scenes, part_types} = await db.read('rules', 'scenes', 'part_types');
  let records = rules;
  const filters = { search: '', scope: '', sceneId: '' };
  const sceneName = (id) => scenes.find(record => record.id === id)?.name || '—';
  const partName = (id) => part_types.find(record => record.id === id)?.name || '—';
  function render() {
    const filtered = records.filter(record => (!filters.scope || record.scope === filters.scope)
      && (!filters.sceneId || record.sceneId === filters.sceneId)
      && matches(filters.search, record.id, record.title, record.source, record.condition));
    main.innerHTML = title('规则库', '查看工艺推理时可引用的厂内规则与适用条件。',
      role === 'maintainer' ? button('智能录入', 'intake', 'primary') : '')
      + panel('', `<form id="rules-filter" class="filters">
        ${field('关键词', input(ui, 'search', filters.search, { placeholder:'规则名称、编号或条款' }))}
        ${field('适用范围', select(ui, 'scope', [['', '全部范围'], ['ENTERPRISE', scopes.ENTERPRISE], ['SCENE', scopes.SCENE]], filters.scope))}
        ${field('装配场景', select(ui, 'sceneId', [['', '全部场景'], ...scenes.map(record => [record.id, record.name])], filters.sceneId))}
        <button class="btn primary" type="submit">查询</button>
        ${button('重置', 'clear')}
      </form>${table(['规则名称', '适用范围', '适用条件', '来源条款', '要求程度', '操作'], filtered.map(record => [
        `<strong>${esc(record.title)}</strong><div class="muted mini">${esc(record.id)}</div>`,
        esc(scopes[record.scope] + (record.sceneId ? ' · ' + sceneName(record.sceneId) : '')),
        esc(record.condition),
        esc(record.source),
        tag(record.strength, record.strength === '必须' ? 'orange' : 'neutral'),
        button('查看', 'detail', 'link', record.id)
      ]), '没有符合筛选条件的规则')}`);
  }
  main.onsubmit = (event) => {
    if (event.target.id !== 'rules-filter') return;
    event.preventDefault();
    const form = new FormData(event.target);
    for (const key of Object.keys(filters)) filters[key] = valueFrom(form, key);
    render();
  };
  main.onclick = (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const {action, value} = trigger.dataset;
    if (action === 'clear') {
      Object.assign(filters, { search: '', scope: '', sceneId: '' });
      render();
    }
    if (action === 'intake' && role === 'maintainer') {
      openIntake(context, 'rules', (rows, target) => {
        if (target === 'rules') records = rows;
        render();
      }).catch(error => notify(error.message || '智能录入加载失败'));
    }
    if (action === 'detail') {
      const record = records.find(item => item.id === value);
      if (!record) return;
      open(record.title, labels(ui, [
        ['规则编号',record.id],['零件类型',partName(record.partTypeId)],['适用范围',scopes[record.scope]],
        ['装配场景',sceneName(record.sceneId)],['来源条款',record.source],['要求程度',record.strength],['适用条件',record.condition]
      ]), { drawer:true });
    }
  };
  render();
}
