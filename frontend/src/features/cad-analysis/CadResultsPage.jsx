import { Alert, Button, Descriptions, Popconfirm, Space, Tag } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { endpoints } from '../../api/endpoints';
import { canSaveCadResult } from '../../api/permissions';
import { requirementLabels } from '../../api/cad/cadRequirements';
import { isManufacturingFeature } from '../../api/cad/manufacturingFeatures';
import { DataTable, PageCard, Resource, useBusiness, useCommand, useResource } from '../shared/business';
import Modal from '../shared/ViewportModal';
import { CreateTask } from '../tasks/TaskList';
import './cad-analysis.css';

const AnalysisViewer = lazy(() => import('./AnalysisViewer'));
const noRows = [];
const noRoles = {};

const resultPath = id => `/cad-results/${encodeURIComponent(id)}`;
const taskPath = id => `/tasks/${encodeURIComponent(id)}`;
const statuses = { pending: '待核对', confirmed: '已确认', not_applicable: '不适用' };
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const stateTag = row => <Tag color={row.status === 'published' ? 'green' : 'blue'}>
  {row.status === 'published' ? '已发布' : '已保存'}
</Tag>;

function downloadResult(record) {
  const { payload, ...recordInfo } = record;
  const url = window.URL.createObjectURL(new window.Blob([JSON.stringify({ ...recordInfo, ...payload }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${record.id}-V${record.version}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

const scopeLabels = { part: '零件级', face: '几何面', feature: '单特征', multi_feature: '跨特征', unresolved: '待关联' };

function ManufacturingValidation({ model }) {
  const { validation, coverage } = model;
  return <details>
    <summary>{validation.readiness === 'draft' ? '草稿 · 存在阻断项' : '可准备候选工艺'} · {coverage.unresolvedFaceIds.length} 个未覆盖面
      · {coverage.unresolvedAnnotationIds.length} 项待核或待关联</summary>
    <ul>{validation.issues.map((issue, index) =>
      <li key={issue.code + ':' + index}><Tag color={issue.severity === 'error' ? 'red' : 'default'}>{issue.severity}</Tag>
        {issue.code}{issue.ref && ' · ' + issue.ref}</li>)}</ul>
  </details>;
}

export default function CadResultsPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { api, can, user } = useBusiness();
  const results = useResource(id ? endpoints.cadResult(id) : endpoints.cadResults, api);
  const options = useResource(can('task.create') ? endpoints.taskOptions : null, api);
  const { run, busy } = useCommand();
  const [publishing, setPublishing] = useState(null);
  const [viewed, setViewed] = useState(() => params.get('view') === 'model' ? id : null);
  const [picked, setPicked] = useState([]);
  const publish = row => row.taskId ? <Link to={taskPath(row.taskId)}>打开工艺任务</Link>
    : can('task.create') && can('task.operate') && <Button type="primary" size="small" disabled={Boolean(row.blockingIssueCount || row.blockingRequirements || !row.modelSha256)}
      onClick={() => setPublishing(row)}>发布并创建任务</Button>;
  const remove = row => canSaveCadResult(user.allowedActions) && row.status !== 'published' && !row.taskId && <Popconfirm
    title="删除解析档案？" description={`${row.partNumber ?? row.fileName} · V${row.version}，删除后无法恢复。`}
    okText="确认删除" cancelText="取消" okButtonProps={{ danger: true }}
    onConfirm={() => run(async () => {
      await api(endpoints.deleteCadResult(row.id));
      results.refresh();
    }, '解析档案已删除')}>
    <Button size="small" type="link" danger disabled={busy}>删除</Button>
  </Popconfirm>;
  const renderList = data => <PageCard title="零件解析档案" actions={<Link to="/cad-analysis">三维模型解析</Link>}>
    <DataTable rows={data} columns={[
      { title: '零件', render: (_, row) => <Link to={resultPath(row.id)}>{row.partNumber ?? row.fileName}</Link> },
      { title: '版本', render: (_, row) => `V${row.version}` },
      { title: '已确认特征', dataIndex: 'confirmedFeatures' },
      { title: '待核制造要求', render: (_, row) => <>{row.pendingRequirements}{row.blockingRequirements > 0 &&
        <Tag color="orange">{row.blockingRequirements} 项发布前必核</Tag>}</> },
      { title: '状态', render: (_, row) => stateTag(row) },
      { title: '保存时间', render: (_, row) => dateTime.format(new Date(row.createdAt)) },
      { title: '操作', render: (_, row) => <Space wrap><Link to={resultPath(row.id)}>查看</Link>{publish(row)}{remove(row)}</Space> },
    ]} />
  </PageCard>;

  const renderDetail = record => <Space direction="vertical" className="business-stack">
    <PageCard title={`${record.partNumber ?? record.fileName} · V${record.version}`} actions={<Space wrap>
      <Link to="/cad-results">返回档案列表</Link>
      <Link to={`/cad-analysis?job=${encodeURIComponent(record.jobId)}`}>打开原解析作业</Link>
      <Button size="small" onClick={() => downloadResult(record)}>导出档案 JSON</Button>{publish(record)}
    </Space>}>
      <Descriptions size="small" items={[
        { key: 'id', label: '档案编号', children: record.id },
        { key: 'status', label: '状态', children: stateTag(record) },
        { key: 'source', label: '源模型', children: record.fileName },
        { key: 'confirmed', label: '已确认加工特征', children: record.confirmedFeatures },
        { key: 'pending', label: '待核制造要求', children: record.pendingRequirements },
        { key: 'saved', label: '保存时间', children: dateTime.format(new Date(record.createdAt)) },
      ]} />
      {record.payload.manufacturingModel && <ManufacturingValidation model={record.payload.manufacturingModel} />}
      {!record.modelSha256 && <Alert showIcon type="info" message="历史档案" description="发布前请打开原解析作业复核并保存新版。" />}
      {record.blockingRequirements > 0 && <Alert showIcon type="warning" message={`发布前须核对 ${record.blockingRequirements} 项制造要求`}
        description="打开原解析作业完成核对并保存新版本。" />}
    </PageCard>
    <PageCard title="加工特征" actions={<Button size="small" onClick={() => { setPicked([]); setViewed(viewed === record.id ? null : record.id); }}>
      {viewed === record.id ? '收起三维模型' : '查看三维模型'}</Button>}>
      <DataTable rows={record.payload.features.filter(row => row.status === 'confirmed' && isManufacturingFeature(row))} columns={[
        { title: '特征编号', dataIndex: 'id' }, { title: '名称', render: (_, row) => row.name ?? row.definition?.name ?? row.type },
        { title: '关联面数', render: (_, row) => row.faceIds.length },
      ]} />
      {viewed === record.id && <div className="cad-analysis cad-analysis-result-model">
        <Suspense fallback={<p role="status">正在加载三维查看器</p>}>
          <AnalysisViewer key={record.id} api={api} endpoint={`GET /cad-analysis/jobs/${encodeURIComponent(record.jobId)}/model`}
            faces={record.payload.geometry} picked={picked} featureFaces={noRows} roleFaces={noRows} roleColors={noRoles} assistantFaces={noRows}
            pmiAnnotations={noRows} onPick={faceId => setPicked(faceId ? [faceId] : [])} onClear={() => setPicked([])} />
        </Suspense>
      </div>}
    </PageCard>
    <PageCard title="制造要求">
      <DataTable rows={record.payload.requirements} columns={[
        { title: '要求', dataIndex: 'name' }, { title: '类型', render: (_, row) => requirementLabels[row.kind] },
        { title: '来源', dataIndex: 'source' }, { title: '状态', render: (_, row) => <Tag>{statuses[row.status]}</Tag> },
        { title: '适用范围', render: (_, row) => scopeLabels[row.scopeType] ?? '—' },
        { title: '确认值', render: (_, row) => row.value ?? '—' },
        { title: '结构化值', render: (_, row) => row.normalizedValue ? <code>{JSON.stringify(row.normalizedValue)}</code> : '—' },
        { title: '核对依据', render: (_, row) => row.reason ?? '—' },
      ]} />
    </PageCard>
    <PageCard title="档案 JSON"><pre className="cad-analysis-json">{JSON.stringify(record.payload, null, 2)}</pre></PageCard>
  </Space>;

  return <>
    <Resource resource={results}>{data => id ? renderDetail(data) : renderList(data)}</Resource>
    {publishing && <Modal title="发布档案版本" open onCancel={() => setPublishing(null)} footer={null} destroyOnHidden>
      <CreateTask analysisResult={publishing} sizeBands={options.data?.sizeBands} close={() => setPublishing(null)} />
    </Modal>}
  </>;
}
