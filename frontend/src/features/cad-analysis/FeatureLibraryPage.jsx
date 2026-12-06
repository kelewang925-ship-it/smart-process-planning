import { useRef, useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, InputNumber, Popconfirm, Space, Table, Tag } from 'antd';
import { DownloadOutlined, EditOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { Link, useSearchParams } from 'react-router-dom';
import { localDataMode } from '../../api/business';
import { Resource, useBusiness, useCommand, useResource } from '../shared/business';
import { activeCadFeatures, isManufacturingFeature, jobFeatureDefinitions } from '../../api/cad/manufacturingFeatures';
import { featureSchema } from '../../api/cad/featureDefinitions';
import AdvancedDefinitionDrawer from './AdvancedDefinitionDrawer';
import DynamicFeatureGovernance from './DynamicFeatureGovernance';
import './feature-library.css';

const endpoint = '/feature-library';
const definitionPageSize = 10;

function Status({ enabled }) {
  return <Tag color={enabled ? 'green' : undefined}>{enabled ? '已启用' : '已停用'}</Tag>;
}

const recognitionLabel = entry => entry.referenceOnly ? '图纸核对' : '自动识别';

function Panel({ title, extra, className = '', children }) {
  return <section className={`feature-library-panel ${className}`}>
    <header className="feature-library-panel-head"><h2>{title}</h2>{extra}</header>
    {children}
  </section>;
}

function Categories({ entries, category, onChange }) {
  const automatic = entries.filter(row => !row.referenceOnly);
  const groups = [
    ['', [['all', '全部特征', entries.length]]],
    ['零件族', [...new Set(entries.map(row => row.family))].map(family =>
      [family, family, entries.filter(row => row.family === family).length])],
    ['使用状态', [['enabled', '已启用', automatic.filter(row => row.enabled).length],
      ['disabled', '已停用', automatic.filter(row => !row.enabled).length]]],
    ['识别方式', [['auto', '自动识别', automatic.length], ['reference', '图纸核对', entries.length - automatic.length]]],
  ];
  return <Panel title="分类" className="feature-library-categories">
    <nav aria-label="特征分类">
      {groups.map(([label, items]) => <div key={label} className="feature-library-category-group">
        {label && <div className="feature-library-category-label">{label}</div>}
        {items.map(([key, name, found]) => <button key={key} type="button" aria-pressed={category === key} onClick={() => onChange(key)}>
          <span>{name}</span><span>{Number(found)}</span>
        </button>)}
      </div>)}
    </nav>
  </Panel>;
}

function DefinitionDetail({ entry, api, editable, canReadScript, canEditScript, busy, onChange, onAdvanced, openGovernance }) {
  const scriptResource = useResource(canReadScript && !entry.referenceOnly
    ? `GET /feature-governance/scripts/${encodeURIComponent(entry.code)}` : null, api);
  const [showSource, setShowSource] = useState(false);
  const script = scriptResource.data;
  const source = script?.definition?.algorithm?.source;
  const preview = script?.status === 'TEMPLATE' || script?.draft?.migrationPreview;
  const sources = Array.isArray(entry.sources) ? entry.sources.filter(source => typeof source?.title === 'string'
    && typeof source.url === 'string' && /^https:\/\/[^/]/i.test(source.url)) : [];
  return <Panel title="定义详情" extra={!entry.referenceOnly && <Button size="small" onClick={onAdvanced}>高级定义</Button>}>
    <div className="feature-library-detail-body">
      <h3>{entry.name}</h3>
      <code>{entry.code}</code>
      <div className="feature-library-tags">{!entry.referenceOnly && <Status enabled={entry.enabled} />}
        <Tag color="blue">{recognitionLabel(entry)}</Tag><Tag>{entry.family}</Tag></div>
      <p>{entry.description}</p>
      {source && <Space wrap>
        <Tag color={preview ? 'gold' : 'blue'}>{preview ? '待迁移脚本' : script.draft ? '脚本草稿' : '识别脚本'}</Tag>
        <Button size="small" onClick={() => setShowSource(true)}>查看 JavaScript 源码</Button>
        {canEditScript && <Button size="small" onClick={() => openGovernance({
          ...(script.draft && { draftId: script.draft.id }),
          ...(!script.draft || script.draft.status !== 'SUBMITTED' ? { editor: {
            draft: script.draft, imported: script.definition, script: { code: entry.code, currentHash: script.currentHash },
          } } : {}),
        })}>{script.draft?.status === 'SUBMITTED' ? '查看审核中的脚本' : '编辑识别脚本'}</Button>}
      </Space>}
      {scriptResource.error && <Alert type="warning" showIcon message="暂时无法读取识别脚本"
        action={<Button size="small" onClick={scriptResource.refresh}>重试</Button>} />}

      <h4>基本信息</h4>
      <dl className="feature-library-facts">
        <div><dt>适用零件族</dt><dd>{entry.family}</dd></div>
        {[...(featureSchema(entry)?.specification ?? []), ...entry.basicInfo].map(field => <div key={field.key}><dt>{field.title}</dt>
          <dd>{field.value == null ? '不限' : [field.value, field.unit].join(' ')}</dd></div>)}
      </dl>

      <h4>组成面及角色</h4>
      <table className="feature-library-mini-table">
        <thead><tr><th>角色</th><th>曲面类型与说明</th><th>要求</th></tr></thead>
        <tbody>{entry.roles.map(({ label, key, description, optional }) => <tr key={key}>
          <th scope="row">{label}<code>{key}</code></th><td>{description}</td><td>{optional ? '可选' : '必需'}</td>
        </tr>)}</tbody>
      </table>
      {!entry.referenceOnly && <p className="feature-library-muted">每个角色可由多个 STEP 分片组成。</p>}

      <h4>组合条件</h4>
      <ul className="feature-library-conditions">
        {entry.conditions.map((condition, index) => <li key={index}>{condition.description}</li>)}
      </ul>

      <h4>输出参数</h4>
      <table className="feature-library-mini-table">
        <thead><tr><th>参数</th><th>单位</th><th>测量来源</th></tr></thead>
        <tbody>{entry.outputs.map(({ key, label, source, unit }) => <tr key={key}><th scope="row">{label}</th><td>{unit || '—'}</td><td>{source}</td></tr>)}</tbody>
      </table>

      <h4>{entry.referenceOnly ? '核对依据' : '验证样件'}</h4>
      <p>{entry.samples}</p>
      {sources.length > 0 && <>
        <h4>公开资料</h4>
        <ul className="feature-library-conditions">
          {sources.map(({ title, url }) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{title}</a></li>)}
        </ul>
      </>}
      {editable && <div className="feature-library-definition-actions">
        {entry.enabled ? <Popconfirm title={`停用后，新解析将跳过${entry.name}识别`} okText="确认停用" cancelText="取消" onConfirm={() => onChange(false)}>
          <Button size="small" disabled={busy}>停用识别</Button>
        </Popconfirm> : <Button size="small" disabled={busy} onClick={() => onChange(true)}>启用识别</Button>}
      </div>}
    </div>
    {showSource && source && <Drawer open title={`${entry.name} · JavaScript 源码`} width="min(900px, 100vw)"
      onClose={() => setShowSource(false)}>
      {preview && <Alert showIcon type="info" message="待迁移脚本" description="当前正式识别使用 Python 兼容算法。" />}
      {script.draft && !preview && <Alert showIcon type="info" message="当前查看的是草稿，发布后应用于新解析作业。" />}
      <pre className="feature-governance-json"><code>{source}</code></pre>
    </Drawer>}
  </Panel>;
}

function LatestReview({ api, available }) {
  const resource = useResource(available ? 'GET /cad-analysis/jobs/current' : null, api);
  const { run, busy } = useCommand();
  return <Panel title="本次解析核对" className="feature-library-review"
    extra={available && <Link to="/cad-analysis">打开三维模型解析</Link>}>
    {available ? <Resource resource={resource}>{job => {
      if (!job) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无解析作业" />;
      if (job.status !== 'SUCCEEDED') return <div className="feature-library-review-message">
        {job.status === 'FAILED' ? <Alert type="error" showIcon message={job.error?.message ?? '最近一次作业解析失败'} /> : <span>最近一次作业正在解析，完成后可在此查看结果。</span>}
        <Button size="small" onClick={resource.refresh}>刷新</Button>
      </div>;
      const rows = activeCadFeatures(job.result, job.review).filter(isManufacturingFeature);
      const settings = jobFeatureDefinitions(job.result);
      const columns = [
        { title: '解析特征', dataIndex: 'id', render: (id, row) => <><strong>{row.definition?.name ?? featureSchema(row)?.name}</strong> <code>{id}</code></> },
        { title: '匹配定义', render: (_, row) => row.definition ? <code>{row.definition.code}</code> : '人工录入' },
        { title: '角色覆盖', render: (_, row) => {
          const required = featureSchema(row)?.roles.filter(role => !role.optional) ?? [];
          return row.faceRoles ? `${required.filter(role => row.faceRoles[role.key]?.length).length}/${required.length}` : '—';
        } },
        { title: '结论', dataIndex: 'status', render: status => <Tag color={{ confirmed: 'green', rejected: 'red', pending: 'orange' }[status]}>
          {{ confirmed: '已确认', rejected: '已驳回', pending: '待确认' }[status]}
        </Tag> },
        { title: '主要参数', render: (_, row) => (featureSchema(row)?.outputs ?? []).filter(field => typeof row.parameters?.[field.key] === 'number')
          .slice(0, 2).map(field => [field.label, Number(row.parameters[field.key].toFixed(4)), field.unit].join(' ')).join(' · ') || '—' },
        { title: '操作', render: (_, row) => <Space wrap>
          <Link to={`/cad-analysis?${new URLSearchParams({ job: job.jobId, feature: row.id })}`}>查看面组</Link>
          {row.status === 'pending' && <Button type="link" size="small" disabled={busy} onClick={() => run(async () => {
            try {
              await api(`POST /cad-analysis/jobs/${encodeURIComponent(job.jobId)}/review`, { data: {
                operation: 'confirm', featureId: row.id, expectedRevision: job.review?.revision ?? 0,
              } });
            } finally { resource.refresh(); }
          }, '加工特征已确认')}>确认</Button>}
        </Space> },
      ];
      return <>
        <div className="feature-library-review-meta">
          <strong>{job.fileName}</strong><span>加工特征 {rows.length} 条</span><span>几何面 {job.result?.geometry?.length ?? '—'}</span>
          <span>{settings ? '本次启用：' + (Object.values(settings).filter(Boolean).map(item => item.name).join('、') || '无') : '本次作业未记录特征定义'}</span>
        </div>
        <Table size="small" rowKey="id" columns={columns} dataSource={rows} pagination={false} scroll={{ x: 720 }}
          locale={{ emptyText: '本次解析未命中加工特征' }} />
      </>;
    }}</Resource> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前账号没有三维解析权限" />}
  </Panel>;
}

function FeatureLibrary({ entries, api, editable, createDraft, canReadScript, canEditScript, refresh,
  selectedCode, setSelectedCode, openGovernance, scriptsRefresh }) {
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [requestedPage, setRequestedPage] = useState(null);
  const [editing, setEditing] = useState(false);
  const [advanced, setAdvanced] = useState(null);
  const importInput = useRef(null);
  const { run, busy } = useCommand();
  const matches = entries.filter(entry => (category === 'all' || category === entry.family
    || (entry.referenceOnly ? category === 'reference' : category === 'auto'
      || (category === 'enabled' && entry.enabled) || (category === 'disabled' && !entry.enabled)))
    && `${entry.name} ${entry.code}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedIndex = matches.findIndex(row => row.code === selectedCode);
  const selectedPage = Math.floor(Math.max(0, selectedIndex) / definitionPageSize) + 1;
  const lastPage = Math.max(1, Math.ceil(matches.length / definitionPageSize));
  const page = Math.min(requestedPage ?? selectedPage, lastPage);
  const firstIndex = (page - 1) * definitionPageSize;
  const entry = selectedPage === page && selectedIndex >= 0 ? matches[selectedIndex] : matches[firstIndex];
  const registered = featureSchema(entry);
  const editableFields = entry?.basicInfo.filter(field => registered?.basicInfo.some(registered => registered.key === field.key));
  const path = entry && `${endpoint}/${entry.code}`;
  const change = enabled => run(async () => {
    await api(`PATCH ${path}`, { data: { enabled } });
    setSelectedCode(entry.code);
    refresh();
  }, enabled ? '特征识别已启用' : '特征识别已停用');

  function revealDefinition(code) {
    setSelectedCode(code);
    setCategory('all');
    setQuery('');
    setRequestedPage(null);
    refresh();
  }

  function exportDefinition() {
    const blob = new window.Blob([JSON.stringify(entry, null, 2)], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${entry.code}.json`;
    link.click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
  }

  function importDefinition(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 256 * 1024) {
      void run(() => { throw new Error('定义包不能超过 256 KB。'); });
      return;
    }
    void run(async () => {
      let data;
      try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
      catch { throw new Error('无法读取定义包，请选择从本页导出的 JSON 文件。'); }
      if (data?.recognitionMode || data?.algorithm) {
        if (!createDraft) throw new Error('当前账号不能创建算法草稿。');
        openGovernance({ editor: { imported: data } });
        return;
      }
      if (!editable) throw new Error('当前账号不能编辑兼容特征定义。');
      const target = entries.find(row => row.code === data?.code);
      if (!target) throw new Error('该定义编码尚未注册。');
      if (target.referenceOnly) throw new Error('图纸核对条目由特征库提供。');
      const hasSections = ['basicInfo', 'roles', 'conditions', 'outputs'].every(key => Array.isArray(data[key]));
      const fields = featureSchema(target).basicInfo;
      const basicInfo = data.basicInfo ?? fields.filter(field => data[field.key] !== undefined || field.optional)
        .map(field => ({ key: field.key, value: data[field.key] ?? null }));
      await api(`PATCH ${endpoint}/${target.code}`, { data: hasSections
        ? { definition: data } : { basicInfo, name: data.name, enabled: data.enabled } });
      revealDefinition(target.code);
    });
  }

  return <>
    <header className="feature-library-heading">
      <div><h1>加工特征库</h1><p>维护特征的组成面、识别条件和输出参数，核对三维解析结果。</p></div>
      <Space wrap>
        <Button onClick={() => openGovernance({})}>算法与审核</Button>
        {createDraft && <Button onClick={() => openGovernance({ editor: {} })}>新建特征</Button>}
        {(editable || createDraft) && <>
          <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importDefinition} />
          <Button icon={<UploadOutlined />} disabled={busy} onClick={() => importInput.current?.click()}>导入定义包</Button>
        </>}
        <Button icon={<DownloadOutlined />} disabled={!entry} onClick={exportDefinition}>导出定义</Button>
        {editable && <Button type="primary" icon={<EditOutlined />} disabled={busy || !entry || entry.referenceOnly} onClick={() => setEditing(true)}>编辑定义</Button>}
      </Space>
    </header>

    <div className="feature-library-layout">
      <Categories entries={entries} category={category} onChange={value => {
        setCategory(value);
        setRequestedPage(1);
      }} />
      <Panel title="特征定义" className="feature-library-list"
        extra={<Input size="small" allowClear prefix={<SearchOutlined />} aria-label="按编码或名称搜索" placeholder="编码或名称"
          value={query} onChange={event => {
            setQuery(event.target.value);
            setRequestedPage(1);
          }} />}>
        <Table size="small" rowKey="code" scroll={{ x: 370 }}
          pagination={{ current: page, pageSize: definitionPageSize, hideOnSinglePage: true,
            showSizeChanger: false, onChange: setRequestedPage }}
          rowClassName={row => row.code === entry?.code ? 'feature-library-selectable-row feature-library-selected-row' : 'feature-library-selectable-row'}
          onRow={row => ({ onClick: () => setSelectedCode(row.code) })}
          dataSource={matches} locale={{ emptyText: '没有符合条件的定义' }}
          columns={[
            { title: '特征', render: (_, row) => <button className="feature-library-row-button" type="button" aria-pressed={row.code === entry?.code}>
              <strong>{row.name}</strong><code>{row.code}</code></button> },
            { title: '零件族', dataIndex: 'family' }, { title: '识别方式', render: (_, row) => recognitionLabel(row) },
            { title: '状态', dataIndex: 'enabled', render: (enabled, row) => row.referenceOnly ? '—' : <Status enabled={enabled} /> },
          ]} />
        <footer className="feature-library-list-foot"><span>{matches.length} 条定义</span><span>启用的定义用于新解析</span></footer>
      </Panel>
      <div className="feature-library-detail">
        {entry ? <DefinitionDetail key={`${entry.code}:${scriptsRefresh}`} entry={entry} api={api} editable={editable && !entry.referenceOnly}
          canReadScript={canReadScript} canEditScript={canEditScript} openGovernance={openGovernance}
          busy={busy} onChange={change} onAdvanced={() => setAdvanced(entry)} /> :
          <Panel title="定义详情"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可查看的定义" /></Panel>}
      </div>
    </div>

    {editing && entry && !entry.referenceOnly && <Drawer open width={440} title="编辑定义" onClose={() => setEditing(false)}>
      <Form key={entry.code} layout="vertical" initialValues={{
        name: entry.name, ...Object.fromEntries(editableFields.map(field => [field.key, field.value])),
      }} onFinish={values => run(async () => {
        const basicInfo = editableFields.map(field => ({ key: field.key, value: values[field.key] ?? null }));
        await api(`PATCH ${path}`, { data: { basicInfo, name: values.name } });
        setEditing(false);
        revealDefinition(entry.code);
      }, '定义已保存')}>
        <Form.Item label="特征编码"><code>{entry.code}</code></Form.Item>
        <Form.Item name="name" label="特征名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
        {editableFields.map(field => <Form.Item key={field.key} name={field.key} label={field.title + ' ' + field.unit}
          extra={field.optional ? '留空表示不限。' : undefined}
          rules={[{ type: 'number', min: field.min, max: field.max, required: !field.optional }]}>
          <InputNumber min={field.min} max={field.max} step={0.1} />
        </Form.Item>)}
        <Space><Button type="primary" htmlType="submit" loading={busy}>保存</Button><Button onClick={() => setEditing(false)}>取消</Button></Space>
      </Form>
    </Drawer>}
    {advanced && <AdvancedDefinitionDrawer definition={advanced} editable={editable} onClose={() => setAdvanced(null)}
      onSave={async definition => {
        await api(`PATCH ${endpoint}/${advanced.code}`, { data: { definition } });
        setSelectedCode(advanced.code);
        setAdvanced(null);
        refresh();
      }} />}
  </>;
}

export default function FeatureLibraryPage() {
  const { api, can, user } = useBusiness();
  const [selectedCode, setSelectedCode] = useState(null);
  const [governance, setGovernance] = useState(null);
  const [scriptsRefresh, setScriptsRefresh] = useState(0);
  const [params, setParams] = useSearchParams();
  const draftId = params.get('draft');
  const createDraft = can('master-data.write', 'feature.draft.create');
  const canReadScript = localDataMode ? can('master-data.read') : can('feature.algorithm.read');
  const canEditScript = localDataMode ? can('master-data.write') : createDraft && can('feature.draft.edit');
  const resource = useResource(`GET ${endpoint}`, api, { keepDataOnRefresh: true });
  return <div className="feature-library-page">
    <Resource resource={resource}>{entries => entries.length ?
      <FeatureLibrary scriptsRefresh={scriptsRefresh} entries={entries} api={api} editable={can('master-data.write')} createDraft={createDraft}
        canReadScript={canReadScript} canEditScript={canEditScript} refresh={resource.refresh}
        selectedCode={selectedCode} setSelectedCode={setSelectedCode} openGovernance={setGovernance} />
      : <Empty description="暂无加工特征定义"><Button onClick={() => setGovernance({})}>算法与审核</Button></Empty>}</Resource>
    {resource.error && <Button onClick={() => setGovernance({})}>算法与审核</Button>}
    {(governance || draftId) && <DynamicFeatureGovernance key={`${user.person.id}:${draftId ?? ''}`} api={api}
      initial={governance ?? { draftId }}
      capabilities={{ creator: createDraft, editable: can('master-data.write', 'feature.draft.edit'),
        assistantAuthor: can('task.operate'),
        runner: can('master-data.write', 'feature.test.run'), submitter: can('master-data.write', 'feature.review.submit'),
        reviewer: can('feature.review', 'feature.review.approve'),
        approver: can('feature.review') || can('feature.review.approve') && can('feature.publish'),
        disabler: can('feature.release', 'feature.disable'), rollbacker: can('feature.release', 'feature.rollback'),
        sampleConfirmer: can('feature.samples.confirm'), userId: user.person.id }}
      onClose={() => { setGovernance(null); setScriptsRefresh(value => value + 1); resource.refresh();
        if (draftId) setParams({}, { replace: true }); }} />}
    <LatestReview key={user.person.id} api={api} available={can('task.read')} />
  </div>;
}
