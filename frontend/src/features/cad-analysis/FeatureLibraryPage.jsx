import { useRef, useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, InputNumber, Popconfirm, Space, Table, Tag } from 'antd';
import { DownloadOutlined, EditOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { Resource, useBusiness, useCommand, useResource } from '../shared/business';
import { activeCadFeatures, isManufacturingFeature } from '../../api/cad/manufacturingFeatures';
import './feature-library.css';

const endpoint = '/feature-library';
const roles = [
  ['槽底', 'bottom', '与主轴同轴的完整外圆柱面'],
  ['左槽壁', 'leftWall', '连接槽底和左侧较大外圆的径向平面'],
  ['右槽壁', 'rightWall', '连接槽底和右侧较大外圆的径向平面'],
];
const outputs = [
  ['槽宽', '两侧槽壁的轴向距离'], ['槽底直径', '槽底圆柱半径 × 2'],
  ['左槽深', '左侧外圆半径 − 槽底半径'], ['右槽深', '右侧外圆半径 − 槽底半径'],
  ['轴向起止', '相对 STEP 主轮廓起点的槽壁位置'],
];

function Status({ enabled }) {
  return <Tag color={enabled ? 'green' : undefined}>{enabled ? '已启用' : '已停用'}</Tag>;
}

function Panel({ title, extra, className = '', children }) {
  return <section className={`feature-library-panel ${className}`}>
    <header className="feature-library-panel-head"><h2>{title}</h2>{extra}</header>
    {children}
  </section>;
}

function Categories({ enabled, category, onChange }) {
  const groups = [
    ['', [['all', '全部特征', true]]],
    ['零件族', [['shaft', '轴类', true]]],
    ['使用状态', [['enabled', '已启用', enabled], ['disabled', '已停用', !enabled]]],
    ['识别方式', [['auto', '自动识别', true]]],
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

function DefinitionDetail({ entry, editable, busy, onChange }) {
  return <Panel title="定义详情">
    <div className="feature-library-detail-body">
      <h3>{entry.name}</h3>
      <code>{entry.code}</code>
      <div className="feature-library-tags"><Status enabled={entry.enabled} /><Tag color="blue">自动识别</Tag><Tag>轴类</Tag></div>
      <p>轴外圆上的整周凹槽，由槽底和两侧径向槽壁组成。</p>

      <h4>基本信息</h4>
      <dl className="feature-library-facts">
        <div><dt>适用零件族</dt><dd>轴类</dd></div>
        <div><dt>最小槽宽</dt><dd>{entry.minimumWidthMm} mm</dd></div>
        <div><dt>最小槽深</dt><dd>{entry.minimumDepthMm} mm</dd></div>
      </dl>

      <h4>组成面及角色</h4>
      <table className="feature-library-mini-table">
        <thead><tr><th>角色</th><th>曲面类型与说明</th><th>要求</th></tr></thead>
        <tbody>{roles.map(([label, key, description]) => <tr key={key}>
          <th scope="row">{label}<code>{key}</code></th><td>{description}</td><td>必需</td>
        </tr>)}</tbody>
      </table>
      <p className="feature-library-muted">每个角色可由多个 STEP 分片组成。</p>

      <h4>组合条件</h4>
      <ul className="feature-library-conditions">
        <li>槽底为完整同轴圆柱面。</li>
        <li>两端通过完整圆边连接径向槽壁，槽壁外侧连接更大的外圆。</li>
        <li>槽宽 ≥ {entry.minimumWidthMm} mm，两侧槽深均 ≥ {entry.minimumDepthMm} mm。</li>
      </ul>

      <h4>输出参数</h4>
      <table className="feature-library-mini-table">
        <thead><tr><th>参数</th><th>单位</th><th>测量来源</th></tr></thead>
        <tbody>{outputs.map(([label, source]) => <tr key={label}><th scope="row">{label}</th><td>mm</td><td>{source}</td></tr>)}</tbody>
      </table>

      <h4>验证样件</h4>
      <p>D002_1-3001B 用于核对直壁环槽。带过渡圆角、斜壁或周向中断的槽需在解析页人工核对。</p>
      {editable && <div className="feature-library-definition-actions">
        {entry.enabled ? <Popconfirm title="停用后，新解析将跳过外圆环槽识别" okText="确认停用" cancelText="取消" onConfirm={() => onChange(false)}>
          <Button size="small" disabled={busy}>停用识别</Button>
        </Popconfirm> : <Button size="small" disabled={busy} onClick={() => onChange(true)}>启用识别</Button>}
      </div>}
    </div>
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
      const definition = job.result?.featureDefinitions?.ringGroove;
      const showNumber = value => typeof value === 'number' ? `${Number(value.toFixed(4))} mm` : '—';
      const columns = [
        { title: '解析特征', dataIndex: 'id', render: (id, row) => <><strong>{row.definition?.name ?? '外圆环槽'}</strong> <code>{id}</code></> },
        { title: '匹配定义', render: (_, row) => row.definition ? <code>{row.definition.code}</code> : '人工录入' },
        { title: '角色覆盖', render: (_, row) => row.faceRoles ? `${roles.filter(([, key]) => row.faceRoles[key]?.length).length}/${roles.length}` : '—' },
        { title: '结论', dataIndex: 'status', render: status => <Tag color={{ confirmed: 'green', rejected: 'red', pending: 'orange' }[status]}>
          {{ confirmed: '已确认', rejected: '已驳回', pending: '待确认' }[status]}
        </Tag> },
        { title: '槽宽', render: (_, row) => showNumber(row.parameters?.widthMm) },
        { title: '操作', render: (_, row) => <Space wrap>
          <Link to={`/cad-analysis?${new URLSearchParams({ job: job.jobId, feature: row.id })}`}>查看面组</Link>
          {row.status === 'pending' && <Button type="link" size="small" disabled={busy} onClick={() => run(async () => {
            try {
              await api(`POST /cad-analysis/jobs/${encodeURIComponent(job.jobId)}/review`, { data: {
                operation: 'confirm', featureId: row.id, expectedRevision: job.review?.revision ?? 0,
              } });
            } finally { resource.refresh(); }
          }, '环槽已确认')}>确认</Button>}
        </Space> },
      ];
      return <>
        <div className="feature-library-review-meta">
          <strong>{job.fileName}</strong><span>环槽 {rows.length} 条</span><span>几何面 {job.result?.geometry?.length ?? '—'}</span>
          <span>{definition ? `识别条件：槽宽 ≥ ${definition.minimumWidthMm} mm · 槽深 ≥ ${definition.minimumDepthMm} mm` : '本次作业未引用环槽定义'}</span>
        </div>
        <Table size="small" rowKey="id" columns={columns} dataSource={rows} pagination={false} scroll={{ x: 720 }}
          locale={{ emptyText: '本次解析未命中外圆环槽' }} />
      </>;
    }}</Resource> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前账号没有三维解析权限" />}
  </Panel>;
}

function FeatureLibrary({ entry, api, editable, refresh }) {
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const importInput = useRef(null);
  const detail = useRef(null);
  const { run, busy } = useCommand();
  const path = `${endpoint}/${entry.code}`;
  const matches = (category !== 'enabled' || entry.enabled) && (category !== 'disabled' || !entry.enabled)
    && `${entry.name} ${entry.code}`.toLowerCase().includes(query.trim().toLowerCase());
  const change = enabled => run(async () => {
    await api(`PATCH ${path}`, { data: { enabled } });
    refresh();
  }, enabled ? '环槽识别已启用' : '环槽识别已停用');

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
    void run(async () => {
      let data;
      try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
      catch { throw new Error('无法读取定义包，请选择从本页导出的 JSON 文件。'); }
      if (data?.code !== entry.code) throw new Error('请选择外圆环槽定义的 JSON 文件。');
      const { name, minimumWidthMm, minimumDepthMm, enabled } = data;
      await api(`PATCH ${path}`, { data: { name, minimumWidthMm, minimumDepthMm, enabled } });
      setCategory('all');
      setQuery('');
      refresh();
    }, '定义已导入并保存');
  }

  return <>
    <header className="feature-library-heading">
      <div><h1>加工特征库</h1><p>维护特征的组成面、识别条件和输出参数，核对三维解析结果。</p></div>
      <Space wrap>
        {editable && <>
          <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importDefinition} />
          <Button icon={<UploadOutlined />} disabled={busy} onClick={() => importInput.current?.click()}>导入定义包</Button>
        </>}
        <Button icon={<DownloadOutlined />} onClick={exportDefinition}>导出定义</Button>
        {editable && <Button type="primary" icon={<EditOutlined />} disabled={busy} onClick={() => setEditing(true)}>编辑定义</Button>}
      </Space>
    </header>

    <div className="feature-library-layout">
      <Categories enabled={entry.enabled} category={category} onChange={setCategory} />
      <Panel title="特征定义" className="feature-library-list"
        extra={<Input size="small" allowClear prefix={<SearchOutlined />} aria-label="按编码或名称搜索" placeholder="编码或名称"
          value={query} onChange={event => setQuery(event.target.value)} />}>
        <Table size="small" rowKey="code" pagination={false} scroll={{ x: 370 }}
          rowClassName={() => 'feature-library-selected-row'}
          dataSource={matches ? [entry] : []} locale={{ emptyText: '没有符合条件的定义' }}
          columns={[
            { title: '特征', render: (_, row) => <button className="feature-library-row-button" type="button" onClick={() => detail.current?.scrollIntoView({ block: 'nearest' })}>
              <strong>{row.name}</strong><code>{row.code}</code></button> },
            { title: '零件族', render: () => '轴类' }, { title: '识别方式', render: () => '自动识别' },
            { title: '状态', dataIndex: 'enabled', render: enabled => <Status enabled={enabled} /> },
          ]} />
        <footer className="feature-library-list-foot"><span>{matches ? 1 : 0} 条定义</span><span>启用的定义用于新解析</span></footer>
      </Panel>
      <div className="feature-library-detail" ref={detail}>
        {matches ? <DefinitionDetail entry={entry} editable={editable} busy={busy} onChange={change} /> :
          <Panel title="定义详情"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有可查看的定义" /></Panel>}
      </div>
    </div>

    {editing && <Drawer open width={440} title="编辑定义" onClose={() => setEditing(false)}>
      <Form layout="vertical" initialValues={entry} onFinish={values => run(async () => {
        await api(`PATCH ${path}`, { data: values });
        setEditing(false);
        setCategory('all');
        setQuery('');
        refresh();
      }, '定义已保存')}>
        <Form.Item label="特征编码"><code>{entry.code}</code></Form.Item>
        <Form.Item name="name" label="特征名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="minimumWidthMm" label="最小槽宽 mm" rules={[{ required: true }]}><InputNumber min={0.000001} step={0.1} /></Form.Item>
        <Form.Item name="minimumDepthMm" label="最小槽深 mm" rules={[{ required: true }]}><InputNumber min={0.000001} step={0.1} /></Form.Item>
        <Space><Button type="primary" htmlType="submit" loading={busy}>保存</Button><Button onClick={() => setEditing(false)}>取消</Button></Space>
      </Form>
    </Drawer>}
  </>;
}

export default function FeatureLibraryPage() {
  const { api, can, user } = useBusiness();
  const resource = useResource(`GET ${endpoint}`, api);
  return <div className="feature-library-page">
    <Resource resource={resource}>{entries => entries.length ? entries.map(entry =>
      <FeatureLibrary key={entry.code} entry={entry} api={api} editable={can('master-data.write')} refresh={resource.refresh} />
    ) : <Empty description="暂无加工特征定义" />}</Resource>
    <LatestReview key={user.person.id} api={api} available={can('task.read')} />
  </div>;
}
