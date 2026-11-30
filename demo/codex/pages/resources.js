import {input, labels, matches, openIntake, resourceKinds, textArea, valueFrom} from './catalog-intake.js';

export default async function renderResources(context) {
  const {main, db, ui, role} = context;
  const {esc, title, panel, table, tag, button, field, open, notify, id, status} = ui;
  const {resources, resource_compatibilities, resource_import_samples, data_schemas} = await db.read(
    'resources', 'resource_compatibilities', 'resource_import_samples', 'data_schemas'
  );
  const requiredFields = data_schemas.find(item => item.table === 'resources').required;
  let records = resources;
  let kind = '';
  let search = '';

  function render() {
    const visible = records.filter(record => (!kind || record.kind === kind) &&
      matches(search, record.code, record.name, record.spec, record.capability));
    main.innerHTML = title('工艺资源库', '按设备、刀具、工装夹具和量具查看规格、能力与配套关系。', role === 'maintainer'
      ? button('导入台账', 'import') + button('智能录入', 'intake', 'primary') : '')
      + panel('', `<div class="toolbar filters" aria-label="资源类别">
        ${['', ...resourceKinds].map(value => `<button type="button" class="btn ${kind === value ? 'primary' : ''}"
          data-action="kind" data-value="${esc(value)}" aria-pressed="${kind === value}">${esc(value || '全部资源')}</button>`).join('')}
      </div><form id="resources-filter" class="filters">
        ${field('关键词', input(ui, 'search', search, {placeholder:'资源编号、名称或规格'}))}
        <button type="submit" class="btn primary">查询</button>
        ${button('重置', 'clear')}
      </form>${table(['资源名称', '类别', '型号规格', '适用能力', '状态', '操作'], visible.map(record => [
        `<strong>${esc(record.name)}</strong><div class="muted mini">${esc(record.code)}</div>`,
        esc(record.kind), esc(record.spec), esc(record.capability),
        record.status === 'AVAILABLE' ? tag('可用','green') : status(record.status),
        button('查看', 'detail', 'link', record.id)
      ]), '没有符合筛选条件的资源')}`);
  }

  function inspect(record) {
    const relations = resource_compatibilities.filter(item => item.resourceId === record.id || item.compatibleResourceId === record.id);
    const related = relations.map(item => {
      const otherId = item.resourceId === record.id ? item.compatibleResourceId : item.resourceId;
      const other = records.find(resource => resource.id === otherId);
      return [esc(other?.name || otherId), esc(other?.code || '—'), esc(item.condition)];
    });
    open(record.name, labels(ui, [
      ['资源编号',record.code],['资源类别',record.kind],['型号规格',record.spec],['适用能力',record.capability]
    ]) + `<h3>配套资源</h3>${table(['名称','编号','配套条件'],related,'当前资源暂无已登记的配套关系')}`, { drawer:true });
  }

  function assessImport(raw, current) {
    const codes = new Set(current.map(item => item.code.toLowerCase()));
    return raw.map((row, index) => {
      const values = Object.fromEntries(requiredFields.map(key => [key, typeof row?.[key] === 'string' ? row[key].trim() : '']));
      const messages = [];
      if (requiredFields.some(key => !values[key])) messages.push('缺少必填字段');
      if (values.kind && !resourceKinds.includes(values.kind)) messages.push('资源类别无效');
      if (values.code && codes.has(values.code.toLowerCase())) messages.push('资源编号重复');
      if (values.code && !messages.length) codes.add(values.code.toLowerCase());
      return {index, values, messages};
    });
  }

  function previewImport(raw) {
    const preview = assessImport(raw, records);
    const valid = preview.filter(item => item.messages.length === 0);
    const rows = preview.map(({index, values, messages}) => [
      esc(index + 1), esc(values.code || '—'), esc(values.name || '—'), esc(values.kind || '—'),
      messages.length ? tag(messages.join('、'), 'red') : tag('可导入', 'green')
    ]);
    open('核对台账导入预览', `<p class="notice">共 ${preview.length} 条，可导入 ${valid.length} 条，跳过 ${preview.length - valid.length} 条。</p>
      ${table(['行','资源编号','名称','类别','校验结果'],rows)}`, valid.length ? {
      drawer: true, submitLabel: '确认导入有效记录',
      onSubmit: async () => {
        const latest = await db.read('resources');
        const verified = assessImport(raw, latest.resources).filter(item => item.messages.length === 0);
        if (verified.length !== valid.length) {
          throw new Error('资源列表已更新，请关闭预览后重新导入');
        }
        records = [...verified.map(({values}) => ({ id:id('RS'), ...values, status:'AVAILABLE' })), ...latest.resources];
        db.save('resources', records);
        kind = '';
        search = '';
        render();
        notify('已导入 ' + verified.length + ' 条资源');
      }
    } : {drawer:true});
  }

  function startImport() {
    open('导入资源台账', `<p class="muted">支持 JSON 数组。可修改示例，也可选择本地文件后查看逐行校验结果。</p>
      ${field('选择 JSON 文件', '<input class="control" type="file" name="ledgerFile" accept=".json,application/json">')}
      ${field('台账数据', textArea(ui, 'ledger', JSON.stringify(resource_import_samples, null, 2), false))}`, {
      drawer:true, submitLabel:'预览校验',
      onSubmit: async (form) => {
        const file = form.get('ledgerFile');
        const text = file?.size ? await file.text() : valueFrom(form, 'ledger');
        let rows;
        try {
          rows = JSON.parse(text.replace(/^\uFEFF/, ''));
        } catch {
          throw new Error('无法解析台账，请检查 JSON 格式');
        }
        if (!Array.isArray(rows) || rows.length === 0) throw new Error('请输入非空的 JSON 数组');
        previewImport(rows);
      }
    });
  }

  main.onsubmit = (event) => {
    if (event.target.id !== 'resources-filter') return;
    event.preventDefault();
    search = valueFrom(new FormData(event.target), 'search');
    render();
  };
  main.onclick = (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const {action, value} = trigger.dataset;
    if (action === 'clear' || action === 'kind') {
      kind = action === 'kind' ? value : '';
      if (action === 'clear') search = '';
      render();
    }
    if (action === 'detail') {
      const item = records.find(record => record.id === value);
      if (item) inspect(item);
    }
    if (action === 'import' && role === 'maintainer') startImport();
    if (action === 'intake' && role === 'maintainer') {
      openIntake(context, 'resources', (rows, target) => {
        if (target === 'resources') records = rows;
        render();
      }).catch(error => notify(error.message || '智能录入加载失败'));
    }
  };
  render();
}
