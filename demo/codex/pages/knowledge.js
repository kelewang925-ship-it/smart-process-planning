import {input, labels, matches, requestReview, scopes, select, valueFrom, openIntake} from './catalog-intake.js';

export default async function renderKnowledge(context) {
  const {main, db, ui, user} = context;
  const {esc, title, panel, table, tag, button, field, open, notify} = ui;
  const {knowledge_categories, knowledge_entries, knowledge_reviews, scenes} = await db.read(
    'knowledge_categories', 'knowledge_entries', 'knowledge_reviews', 'scenes'
  );
  let entries = knowledge_entries;
  let reviews = knowledge_reviews;
  const filter = { categoryId: '', scope: '', search: '' };
  const categoryName = (id) => knowledge_categories.find(record => record.id === id)?.name || '未分类';
  const sceneName = (id) => scenes.find(record => record.id === id)?.name || '—';
  const pending = (id) => reviews.some(record => record.knowledgeEntryId === id && record.status === 'PENDING');
  function render() {
    const rows = entries.filter(record => (record.scope !== 'PERSONAL' || record.ownerId === user.id)
      && (!filter.categoryId || record.categoryId === filter.categoryId)
      && (!filter.scope || record.scope === filter.scope)
      && matches(filter.search, record.id, record.title, record.source, record.content));
    const categories = [['', '全部知识'], ...knowledge_categories.map(record => [record.id, record.name])];
    main.innerHTML = title('知识库', '按知识分类、适用范围和来源查找工艺知识。', button('智能录入', 'intake', 'primary'))
      + `<div class="catalog-layout">
        ${panel('知识分类', `<div class="stack">${categories.map(([id, name]) =>
          `<button type="button" class="btn ${id === filter.categoryId ? 'primary' : ''}" data-action="category" data-value="${esc(id)}" aria-pressed="${id === filter.categoryId}">${esc(name)}</button>`
        ).join('')}</div>`)}
        ${panel('', `<form class="filters" id="knowledge-filter">
          ${field('关键词', input(ui, 'search', filter.search, { placeholder: '知识标题、编号或来源' }))}
          ${field('适用范围', select(ui, 'scope', [['', '全部范围'], ...Object.entries(scopes)], filter.scope))}
          <button type="submit" class="btn primary">查询</button>
          ${button('重置', 'clear')}
        </form>${table(['知识标题', '知识分类', '适用范围', '来源', '操作'], rows.map(record => [
          `<strong>${esc(record.title)}</strong><div class="muted mini">${esc(record.id)}</div>`,
          esc(categoryName(record.categoryId)),
          tag(scopes[record.scope] || record.scope, record.scope === 'PERSONAL' ? 'neutral' : 'blue')
            + (record.sceneId ? `<div class="mini muted">${esc(sceneName(record.sceneId))}</div>` : ''),
          esc(record.source),
          button('查看', 'detail', 'link', record.id)
        ]), '没有符合筛选条件的知识')}`)}
      </div>`;
  }

  function request(entry) {
    open('申请共享知识',
      `<p class="notice">${esc(entry.title)}</p>${field('目标范围', select(ui, 'scope', [['SCENE','场景级'],['ENTERPRISE','企业级']], 'SCENE'))}
      ${field('装配场景（场景级必填）', select(ui,'sceneId',[['','选择装配场景'], ...scenes.map(scene => [scene.id,scene.name])]))}`,
      {
        drawer: true, submitLabel: '提交审核',
        onSubmit: (form) => {
          if (entry.scope !== 'PERSONAL' || entry.ownerId !== user.id || pending(entry.id)) return false;
          const scope = valueFrom(form, 'scope');
          const scene = scope === 'SCENE' ? valueFrom(form, 'sceneId') : '';
          if (scope === 'SCENE' && !scene) {
            throw new Error('请选择适用装配场景');
          }
          if (reviews.some(record => record.knowledgeEntryId === entry.id && record.status === 'APPROVED'
            && record.targetScope === scope && (record.sceneId || '') === scene)) {
            throw new Error('该范围的共享申请已通过');
          }
          requestReview(ui, reviews, { entryId: entry.id, userId: user.id, scope, sceneId: scene, sourceTaskId: entry.sourceTaskId });
          db.save('knowledge_reviews', reviews);
          render();
          notify('已提交知识共享审核');
        }
      });
  }

  main.onclick = (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const {action, value} = trigger.dataset;
    if (action === 'category') {
      filter.categoryId = value;
      render();
    }
    if (action === 'clear') {
      Object.assign(filter, {categoryId: '', scope: '', search: ''});
      render();
    }
    if (action === 'intake') {
      openIntake(context, 'knowledge_entries', (records, target, nextReviews) => {
        if (target === 'knowledge_entries') entries = records;
        reviews = nextReviews;
        render();
      }).catch(error => notify(error.message || '智能录入加载失败'));
    }
    if (action === 'detail') {
      const entry = entries.find(record => record.id === value);
      if (!entry || (entry.scope === 'PERSONAL' && entry.ownerId !== user.id)) return;
      const waiting = pending(entry.id);
      const canShare = entry.scope === 'PERSONAL' && entry.ownerId === user.id && !waiting;
      open(entry.title, labels(ui, [
        ['知识编号',entry.id],['知识分类',categoryName(entry.categoryId)],['适用范围',scopes[entry.scope]],
        ['装配场景',sceneName(entry.sceneId)],['来源',entry.source],['知识内容',entry.content]
      ]) + (waiting ? '<p class="notice">此知识的共享申请待审核。</p>' : ''), canShare ? {
        drawer: true, submitLabel: '申请共享',
        onSubmit: () => request(entry)
      } : { drawer: true });
    }
  };
  main.onsubmit = (event) => {
    if (event.target.id !== 'knowledge-filter') return;
    event.preventDefault();
    const form = new FormData(event.target);
    filter.search = valueFrom(form, 'search');
    filter.scope = valueFrom(form, 'scope');
    render();
  };
  render();
}
