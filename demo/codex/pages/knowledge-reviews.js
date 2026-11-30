import {labels, scopes, textArea, valueFrom} from './catalog-intake.js';

const STATES = { PENDING: ['待审核', 'orange'], APPROVED: ['已通过', 'green'], REJECTED: ['已退回', 'red'] };

export default async function renderReviews({main, db, ui, role, user}) {
  const {esc, title, panel, table, tag, button, field, open, notify, id} = ui;
  const {knowledge_entries, knowledge_reviews, scenes, users} = await db.read('knowledge_entries', 'knowledge_reviews', 'scenes', 'users');
  const entries = knowledge_entries;
  const reviews = knowledge_reviews;
  let selected = 'PENDING';
  const entryBy = (id) => entries.find(record => record.id === id);
  const sceneName = (id) => scenes.find(record => record.id === id)?.name || '—';
  const userName = (id) => users.find(record => record.id === id)?.name || '—';
  const visible = () => reviews.filter(record => role === 'maintainer' || record.requestedBy === user.id);
  function render() {
    const records = visible();
    const tabs = `<div class="toolbar filters" aria-label="审核状态">${Object.entries(STATES).map(([key, [label]]) =>
      `<button type="button" class="btn ${selected === key ? 'primary' : ''}" data-action="tab" data-value="${key}" aria-pressed="${selected === key}">${label} ${records.filter(record => record.status === key).length}</button>`
    ).join('')}</div>`;
    const rows = records.filter(record => record.status === selected).map(record => {
      const entry = entryBy(record.knowledgeEntryId);
      return [
        `<strong>${esc(entry?.title || '知识资料缺失')}</strong><div class="muted mini">${esc(record.id)}</div>`,
        esc(scopes[record.targetScope] + (record.sceneId ? ' · ' + sceneName(record.sceneId) : '')),
        esc(record.sourceTaskId || entry?.source || '—'),
        esc(userName(record.requestedBy)), tag(...STATES[record.status]),
        button(role === 'maintainer' && selected === 'PENDING' ? '审核' : '查看', 'detail', 'link', record.id)
      ];
    });
    main.innerHTML = title('知识审核', role === 'maintainer' ? '核对知识来源、内容与共享范围，再决定是否生效。' : '查看我提交的知识共享申请和处理结果。')
      + panel('', tabs + table(['审核事项', '共享范围', '来源', '申请人', '状态', '操作'], rows, '该状态暂无审核记录'));
  }

  function inspect(record) {
    const entry = entryBy(record.knowledgeEntryId);
    const reviewable = role === 'maintainer' && record.status === 'PENDING' && Boolean(entry);
    const body = labels(ui, [
      ['申请编号',record.id], ['申请人',userName(record.requestedBy)], ['目标范围',scopes[record.targetScope]],
      ['装配场景',sceneName(record.sceneId)], ['来源任务',record.sourceTaskId], ['知识来源',entry?.source],
      ['知识内容与适用条件',entry?.content], ['审核人',userName(record.reviewerId)], ['审核时间',record.reviewedAt ? ui.date(record.reviewedAt) : '—'], ['审核说明',record.reason]
    ]);
    open(entry?.title || '知识审核详情', body + (reviewable ? `<div class="stack">
      <fieldset><legend>审核结论</legend>
        <label><input type="radio" name="decision" value="APPROVED" checked> 通过并生效</label>
        <label><input type="radio" name="decision" value="REJECTED"> 退回补充</label>
      </fieldset>${field('审核说明（退回必填）', textArea(ui, 'reason', '', false))}
    </div>` : ''), reviewable ? {
      drawer: true, submitLabel: '提交结论',
      onSubmit: (form) => {
        if (record.status !== 'PENDING') return false;
        const status = valueFrom(form, 'decision');
        const reason = valueFrom(form, 'reason');
        if (status === 'REJECTED' && !reason) {
          throw new Error('请填写退回原因');
        }
        Object.assign(record, {status, reason: reason || null, reviewerId: user.id, reviewedAt: new Date().toISOString()});
        if (status === 'APPROVED') {
          const published = {
            ...entry, id: id('KE'), scope: record.targetScope, sceneId: record.sceneId, ownerId: null, sourceEntryId: entry.id
          };
          record.publishedEntryId = published.id;
          entries.unshift(published);
          db.save('knowledge_entries', entries);
        }
        db.save('knowledge_reviews', reviews);
        selected = status;
        render();
        notify(status === 'APPROVED' ? '审核通过，知识已在共享范围内生效' : '已退回共享申请');
      }
    } : { drawer: true });
  }
  main.onclick = (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const {action, value} = trigger.dataset;
    if (action === 'tab') {
      selected = value;
      render();
    }
    if (action === 'detail') {
      const record = visible().find(item => item.id === value);
      if (record) inspect(record);
    }
  };
  render();
}
