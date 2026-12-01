import { useState } from 'react';
import { Alert, Button, Descriptions, Drawer, Input, Select, Space } from 'antd';
import { endpoints } from '../../api/endpoints';
import { effectiveMasterStatus, masterFields, masterTables } from '../../api/masterData';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, listOf, Resource, selectOptions, StateTag, useBusiness, useCommand, useResource } from '../shared/business';
import './process.css';

function template(kind, config) {
  const header = ['id', ...masterFields(config).map(([key]) => key)];
  const url = URL.createObjectURL(new Blob(['\uFEFF', header.join(','), '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${kind}-template.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\n|\r|$)/gy;
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new Error('CSV 格式有误，请检查引号与列数');
    const [, value, delimiter] = match;
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value.trim());
    if (delimiter === ',') {
      if (field.lastIndex === text.length) rows.push([...row, '']);
    } else {
      if (row.some(Boolean)) rows.push(row);
      row = [];
    }
  }
  const [header, ...records] = rows;
  if (!header?.length || new Set(header).size !== header.length || header.some(key => !key)) {
    throw new Error('CSV 首行须填写唯一的字段名，可下载模板');
  }
  return records.map((values, index) => {
    if (values.length > header.length) throw new Error(`CSV 第 ${index + 2} 行列数超出表头`);
    return Object.fromEntries(header.map((key, column) => [key, values[column] ?? '']));
  });
}

function ImportRecords({ api, kind, onSave }) {
  const [file, setFile] = useState(null);
  const [batch, setBatch] = useState(null);
  const { run, busy } = useCommand();
  if (batch) return <>
    <DataTable rows={batch.rows} rowKey="index" columns={fields(['行号', 'index'], ['编号', 'id'], ['预检', 'state'], ['原因', 'error'])} />
    <Space className="business-form">
      <Button onClick={() => setBatch(null)} disabled={busy}>重新选择</Button>
      <Button type="primary" loading={busy} disabled={batch.rows.every(row => row.error)} onClick={() => run(async () => {
        await api(endpoints.masterImport(kind, batch.id), { data: {} });
        onSave();
      }, '已导入预检通过的记录')}>确认导入通过项</Button>
    </Space>
  </>;
  return <Space direction="vertical" className="business-stack">
    <Input type="file" aria-label="导入文件" accept=".csv,.json,text/csv,application/json" onChange={event => setFile(event.target.files[0])} />
    <Button type="primary" loading={busy} disabled={!file} onClick={() => run(async () => {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const rows = file.name.toLowerCase().endsWith('.csv') ? parseCSV(text) : JSON.parse(text);
      setBatch(await api(endpoints.masterImport(kind), { data: { rows } }));
    })}>开始预检</Button>
  </Space>;
}

function MasterTable({ kind, api, editable, resource }) {
  const config = masterTables[kind];
  const rows = listOf(resource);
  const [selectedId, setSelectedId] = useState(null);
  const [filters, setFilters] = useState({});
  const [dialog, setDialog] = useState(null);
  const [draft, setDraft] = useState(null);
  const { run, busy } = useCommand();
  const updateFilter = (key, value) => setFilters(previous => ({ ...previous, [key]: value }));
  const displayRows = rows.map(row => ({ ...row, effectiveStatus: effectiveMasterStatus(row) }));
  const visible = displayRows.filter(row => Object.entries(filters).every(([key, value]) => !value ||
    (key === 'search' ? [row.id, ...config.fields.map(([field]) => row[field])].join(' ').toLowerCase().includes(value.trim().toLowerCase()) : row[key] === value)));
  const selected = visible.find(row => row.id === selectedId) ?? visible[0];
  const close = () => { setDialog(null); setDraft(null); };
  const refresh = () => { close(); resource.refresh(); };
  const definition = [
    ...(dialog === 'edit' ? [] : [fieldDef('记录编号', 'id', { required: false })]),
    ...masterFields(config).map(([key, label, type]) => fieldDef(label, key, {
      options: Array.isArray(type) ? type : undefined, required: !['optional', 'optional-range'].includes(type),
      placeholder: ['range', 'optional-range'].includes(type) ? '例如 120-160' : key.startsWith('effective') ? 'YYYY-MM-DD' : undefined,
    })),
  ];
  const statusAction = selected?.status === '停用' ? '启用' : '停用';
  return <Resource resource={resource}>{() => <>
    <section className="process-box">
      <div className="process-heading"><h3>{config.name} <small>{rows.length} 条</small></h3>
        {editable && <Space wrap>
          <Button onClick={() => template(kind, config)}>导出模板</Button>
          <Button onClick={() => setDialog('import')}>批量导入</Button>
          <Button onClick={() => setDialog('intake')}>智能录入</Button>
          <Button type="primary" onClick={() => setDialog('create')}>新增记录</Button>
        </Space>}
      </div>
      <Space wrap className="process-filters">
        <Input allowClear aria-label="搜索基础数据" placeholder="搜索记录" value={filters.search ?? ''} onChange={event => updateFilter('search', event.target.value)} />
        {[['grade', '全部材料'], ['operation', '全部工序'], ['effectiveStatus', '全部状态']].filter(([key]) => displayRows.some(row => row[key])).map(([key, label]) =>
          <Select key={key} aria-label={label} placeholder={label} allowClear value={filters[key]} options={selectOptions(displayRows.map(row => row[key]))}
            onChange={value => updateFilter(key, value)} />)}
        <Button onClick={() => setFilters({})}>重置</Button>
      </Space>
      <DataTable rows={visible} columns={[
        ...fields(['记录编号', 'id', (id, row) => <Button type="link" aria-current={selected?.id === id} onClick={() => setSelectedId(row.id)}>{id}</Button>]),
        ...fields(...config.fields.slice(0, 3).map(([key, label]) => [label, key])).map((column, index) =>
          index === 2 ? { ...column, className: 'process-secondary' } : column),
        ...fields(['状态', 'effectiveStatus', value => <StateTag value={value} />]),
      ]} />
    </section>
    <section className="process-box process-details">
      <h3>记录详情</h3>
      {selected ? <>
        <Descriptions column={1} size="small" bordered items={[
          ...[['id', '编号'], ...masterFields(config), ['effectiveStatus', '状态'], ['previousId', '上一版本'], ['replacedBy', '替代记录']]
            .filter(([key]) => !['previousId', 'replacedBy'].includes(key) || selected[key])
            .map(([key, label]) => ({ key, label, children: selected[key] || (selected[key] === 0 ? 0 : '—') })),
        ]} />
        {editable && !selected.replacedBy && <Space wrap className="business-form">
          <Button onClick={() => setDialog('edit')}>{config.versioned ? '建立新版本' : '编辑记录'}</Button>
          <Button onClick={() => setDialog('status')}>{statusAction}</Button>
        </Space>}
        <h4>变更记录</h4>
        {selected.history?.length ? <ul>{selected.history.map((entry, index) =>
          <li key={index}>{entry.at} · {entry.by} · {entry.action}</li>)}</ul> : <p className="muted">暂无变更记录</p>}
      </> : <p className="muted">暂无匹配记录</p>}
    </section>
    <Drawer title={{ import: '批量导入', intake: '智能录入', create: '新增记录', edit: config.versioned ? '建立新版本' : '编辑记录', status: `${statusAction}记录` }[dialog]}
      open={Boolean(dialog)} onClose={close} width="min(660px, 100vw)" destroyOnHidden>
      {dialog === 'import' && <ImportRecords api={api} kind={kind} onSave={refresh} />}
      {dialog === 'status' && <>
        <p>确认{statusAction}记录 {selected?.id}？</p>
        <Button type="primary" loading={busy} onClick={() => run(async () => {
          await api(endpoints.masterStatus(kind, selected.id), { data: { status: statusAction } });
          refresh();
        }, '记录状态已更新')}>确认{statusAction}</Button>
      </>}
      {dialog === 'intake' && !draft && <RecordForm busy={busy} submit="提取字段" definition={[
        fieldDef('描述要录入的记录', 'description', { multiline: true, placeholder: `${config.fields[0][1]}：内容` }),
      ]} onSave={values => run(async () => {
        const result = await api(endpoints.masterIntake(kind), { data: values });
        if (!Object.keys(result).length) throw new Error('未识别到字段，请用“字段名：内容”的格式填写');
        setDraft(result);
      })} />}
      {['create', 'edit'].includes(dialog) || (dialog === 'intake' && draft) ? <>
        {dialog === 'edit' && config.versioned && <Alert type="info" message="填写更晚的生效日期和新版本号，旧版本将保留供历史任务查询。" />}
        <RecordForm className="business-form" busy={busy} definition={definition}
          initialValues={dialog === 'edit' ? selected : draft} onSave={values => run(async () => {
            const saved = await api(endpoints.saveMasterData(kind, dialog === 'edit' ? selected.id : undefined), { data: values });
            setSelectedId(saved.id);
            setFilters({});
            refresh();
          }, '基础数据已保存')} />
      </> : null}
    </Drawer>
  </>}</Resource>;
}

export default function MasterData() {
  const { api, can } = useBusiness();
  const [kind, setKind] = useState('blanks');
  const blanks = useResource(endpoints.masterData('blanks'), api);
  const cutting = useResource(endpoints.masterData('cutting-params'), api);
  const quotas = useResource(endpoints.masterData('time-quotas'), api);
  const capabilities = useResource(endpoints.masterData('feature-capabilities'), api);
  const resources = { blanks, 'cutting-params': cutting, 'time-quotas': quotas, 'feature-capabilities': capabilities };
  return <div className="process-grid">
    <nav className="process-box process-nav" aria-label="基础数据目录">
      <h3>数据表</h3>
      {Object.entries(masterTables).map(([key, config]) => {
        const rows = listOf(resources[key]);
        const updated = rows.map(row => row.updatedAt).filter(Boolean).sort().at(-1);
        return <Button key={key} type={key === kind ? 'primary' : 'text'} aria-pressed={key === kind} onClick={() => setKind(key)}>
          {config.name} · {rows.length}{updated && <small>{updated.slice(0, 10)}</small>}
        </Button>;
      })}
    </nav>
    <MasterTable key={kind} kind={kind} api={api} editable={can('master-data.write')} resource={resources[kind]} />
  </div>;
}
