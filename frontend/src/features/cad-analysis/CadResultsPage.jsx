import { Alert, Button, Descriptions, Popconfirm, Space, Tag, Tooltip } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useHref, useLinkClickHandler, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { endpoints } from '../../api/endpoints';
import { itemsOf } from '../../api/business';
import { canPublishCadResult, canSaveCadResult } from '../../api/permissions';
import { cadPublicationDecision, publicationPercent, requirementCompletionText } from '../../api/cad/cadPublication';
import { issueText } from '../../api/issueText';
import { requirementLabels } from '../../api/cad/cadRequirements';
import { isManufacturingFeature } from '../../api/cad/manufacturingFeatures';
import { DataTable, PageCard, Resource, useBusiness, useCommand, useResource } from '../shared/business';
import Modal from '../shared/ViewportModal';
import { CreateTask } from '../tasks/TaskList';
import CadArchiveList from './CadArchiveList';
import { formatCadDimensions } from './formatCadDimensions';
import './cad-analysis.css';

const AnalysisViewer = lazy(() => import('./AnalysisViewer'));
const noRows = [];
const noRoles = {};

const resultPath = id => `/cad-results/${encodeURIComponent(id)}`;
const taskPath = id => `/tasks/${encodeURIComponent(id)}`;
const analysisPath = (id, archiveId) => `/cad-analysis?${new URLSearchParams({ job: id, ...(archiveId && { archive: archiveId }) })}`;

function ArchiveActionLink({ to, children }) {
  const href = useHref(to);
  const onClick = useLinkClickHandler(to);
  return <Button size="small" href={href} onClick={onClick}>{children}</Button>;
}

const statuses = { pending: '待核对', confirmed: '已确认', not_applicable: '不适用' };
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const stateTag = row => <Tag color={row.status === 'published' ? 'green' : 'blue'}>
  {row.status === 'published' ? '已发布' : '已保存'}
</Tag>;
const savedTime = row => {
  const value = Date.parse(row.updatedAt ?? row.createdAt);
  return Number.isFinite(value) ? dateTime.format(value) : '—';
};

function downloadResult(record) {
  const { payload, ...recordInfo } = record;
  downloadCadJson({ ...recordInfo, ...payload }, `${record.id}-V${record.version}.json`);
}

function downloadCadJson(data, fileName) {
  const url = window.URL.createObjectURL(new window.Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

const archiveJsonPreviewLimit = 16000;

function ArchiveJson({ payload }) {
  const [preview, setPreview] = useState(null);
  const togglePreview = () => {
    if (preview) {
      setPreview(null);
      return;
    }
    const json = JSON.stringify(payload, null, 2);
    setPreview({ text: json.slice(0, archiveJsonPreviewLimit), truncated: json.length > archiveJsonPreviewLimit });
  };

  return <PageCard title="档案 JSON" actions={<Button size="small" aria-expanded={Boolean(preview)} onClick={togglePreview}>
    {preview ? '收起 JSON 预览' : '查看 JSON 预览'}
  </Button>}>
    {preview ? <>
      {preview.truncated && <p>此处仅预览前 {archiveJsonPreviewLimit.toLocaleString('zh-CN')} 个字符。完整内容可通过「导出档案 JSON」下载。</p>}
      <pre className="cad-analysis-json">{preview.text}</pre>
    </> : <p>可预览档案 JSON，或通过页首的「导出档案 JSON」下载完整内容。</p>}
  </PageCard>;
}

function ArchiveHistory({ id, api }) {
  const [open, setOpen] = useState(false);
  const versions = useResource(open ? endpoints.cadResultVersions(id) : null, api);
  return <PageCard title="版本历史" actions={<Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>
    {open ? '收起版本历史' : '查看版本历史'}
  </Button>}>
    {open ? <Resource resource={versions}>{data => <DataTable rows={itemsOf(data)} columns={[
      { title: '版本', render: (_, row) => row.id === id ? <span>V{row.version} · 当前查看</span>
        : <Link to={resultPath(row.id)}>打开 V{row.version}</Link> },
      { title: '源模型', dataIndex: 'fileName' },
      { title: '状态', render: (_, row) => stateTag(row) },
      { title: '保存时间', render: (_, row) => savedTime(row) },
    ]} />}</Resource> : <p>查看该零件已保存的各个版本。</p>}
  </PageCard>;
}

const scopeLabels = { part: '零件级', face: '几何面', feature: '单特征', multi_feature: '跨特征', unresolved: '待关联' };

function ManufacturingValidation({ model }) {
  const { validation, coverage } = model;
  return <details>
    <summary>{validation.readiness === 'draft' ? '草稿 · 存在阻断项' : '可准备候选工艺'} · {coverage.unresolvedFaceIds.length} 个未覆盖面
      · {coverage.unresolvedAnnotationIds.length} 项待核或待关联</summary>
    <ul>{validation.issues.map((issue, index) =>
      <li key={issue.code + ':' + index}><Tag color={issue.severity === 'error' ? 'red' : 'default'}>
        {{ error: '需要处理', warning: '提醒', info: '核对记录' }[issue.severity] ?? '校验记录'}</Tag>
        {issueText(issue)}{issue.ref && <small> 相关编号 {issue.ref}</small>}</li>)}</ul>
  </details>;
}

export default function CadResultsPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { api, user } = useBusiness();
  const canManageIntake = canSaveCadResult(user.allowedActions);
  const canPublish = canPublishCadResult(user.allowedActions);
  const results = useResource(id ? endpoints.cadResult(id) : endpoints.cadResultsAllVersions, api, { keepDataOnRefresh: !id });
  const { refresh } = results;
  const analyzing = !id && itemsOf(results.data).some(row => row.status === 'analyzing');
  const options = useResource(canPublish ? endpoints.taskOptions : null, api);
  const { run, busy, error: commandError } = useCommand({ inlineErrors: true });
  const [publishing, setPublishing] = useState(null);
  const [viewed, setViewed] = useState(() => params.get('view') === 'model' ? id : null);
  const [picked, setPicked] = useState([]);
  const [starting, setStarting] = useState(null);
  useEffect(() => {
    if (!analyzing) return;
    const timer = window.setTimeout(refresh, 2000);
    return () => window.clearTimeout(timer);
  }, [analyzing, refresh, results.data]);

  async function createIntake(data) {
    await api(endpoints.createCadIntake, { data });
    refresh();
  }

  async function startIntake(row) {
    if (starting) return;
    setStarting(row.id);
    try {
      await run(async () => {
        const job = await api(endpoints.startCadIntake(row.jobId));
        navigate(analysisPath(job.jobId));
      });
    } finally {
      setStarting(null);
    }
  }

  function intakeAction(row) {
    if (row.status !== 'pending_analysis') return <Link className="cad-archive-link" to={analysisPath(row.jobId)}>
      {row.status === 'ready_to_archive' ? '继续核对' : '查看解析'}
    </Link>;
    if (canManageIntake) return <Button type="primary" size="small" loading={starting === row.id}
      disabled={busy && starting !== row.id} onClick={() => startIntake(row)}>开始解析</Button>;
  }
  function publish(row) {
    if (row.taskId) return <Link to={taskPath(row.taskId)}>打开工艺任务</Link>;
    if (!canPublish) return null;
    const { mode, reason } = cadPublicationDecision(row.publicationMetrics);
    const button = <Button type="primary" size="small" disabled={mode === 'blocked'} danger={mode === 'forced'}
      onClick={() => setPublishing(row)}>{mode === 'forced' ? '强制发布并创建任务' : '发布并创建任务'}</Button>;
    return reason ? <Tooltip title={reason}><span>{button}</span></Tooltip> : button;
  }
  const remove = row => canSaveCadResult(user.allowedActions) && row.status !== 'published' && !row.taskId && <Popconfirm
    title="删除解析档案？" description={`${row.partNumber ?? row.fileName} · V${row.version}，删除后无法恢复。`}
    okText="确认删除" cancelText="取消" okButtonProps={{ danger: true }}
    onConfirm={() => run(async () => {
      await api(endpoints.deleteCadResult(row.id));
      results.refresh();
    }, '解析档案已删除')}>
    <Button size="small" type="link" danger disabled={busy}>删除</Button>
  </Popconfirm>;
  const renderList = data => <CadArchiveList key={user.person.id} rows={itemsOf(data)} api={api}
    onCreate={canManageIntake ? createIntake : undefined} resultPath={resultPath}
    renderActions={row => row.analysisTask ? intakeAction(row) : <>{publish(row)}{remove(row)}</>}
    onExport={rows => downloadCadJson(rows, '零件解析档案清单.json')} />;

  const renderDetail = record => <Space direction="vertical" className="business-stack">
    <PageCard title={`${record.partNumber ?? record.fileName} · V${record.version}`} actions={<Space wrap>
      <ArchiveActionLink to="/cad-results">返回档案列表</ArchiveActionLink>
      {record.isLatestVersion !== false && <ArchiveActionLink to={analysisPath(record.jobId, record.id)}>打开原解析作业</ArchiveActionLink>}
      {canManageIntake && record.isLatestVersion !== false && <Popconfirm title="升版零件档案？"
        description="新版本继承当前档案，可在新版本中继续更新。" okText="确认升版" cancelText="取消"
        onConfirm={() => run(async () => {
          const next = await api(endpoints.upgradeCadResult(record.id));
          navigate(resultPath(next.id));
        }, '已创建新版本')}>
        <Button size="small" loading={busy}>升版</Button>
      </Popconfirm>}
      <Button size="small" onClick={() => downloadResult(record)}>导出档案 JSON</Button>
      {record.taskId ? <ArchiveActionLink to={taskPath(record.taskId)}>打开工艺任务</ArchiveActionLink> : publish(record)}
    </Space>}>
      <Descriptions size="small" items={[
        { key: 'id', label: '档案编号', children: record.id },
        { key: 'status', label: '状态', children: <>{stateTag(record)}{record.isLatestVersion === false && <Tag>历史版本</Tag>}
          {record.publication?.mode === 'forced' && <Tag color="warning">强制发布</Tag>}</> },
        { key: 'source', label: '源模型', children: record.fileName },
        { key: 'size', label: '外形尺寸（X × Y × Z）',
          children: formatCadDimensions(record.payload.manufacturingModel?.geometrySummary?.sizeMm)
            ?? (record.payload.unit === 'mm' ? formatCadDimensions(record.payload.sizeMm) : null) ?? '未记录' },
        ...(record.payload.manufacturingModel?.part?.partName ? [{ key: 'part-name', label: '零件名称',
          children: record.payload.manufacturingModel.part.partName }] : []),
        ...(record.partNumber ? [{ key: 'part-number', label: '零件编号', children: record.partNumber }] : []),
        { key: 'confirmed', label: '已确认加工特征', children: record.confirmedFeatures },
        { key: 'pending', label: '待核制造要求', children: record.pendingRequirements },
        ...(record.publicationMetrics ? [{
          key: 'required-completion', label: '必核制造要求完成率',
          children: requirementCompletionText(record.publicationMetrics.requirements),
        }, {
          key: 'area-coverage', label: '面覆盖率（面积加权）', children: publicationPercent(record.publicationMetrics.areaCoverage, 0.7),
        }] : []),
        { key: 'saved', label: '保存时间', children: savedTime(record) },
      ]} />
      {record.payload.manufacturingModel && <ManufacturingValidation model={record.payload.manufacturingModel} />}
      {!record.taskId && cadPublicationDecision(record.publicationMetrics).reason && <Alert showIcon type="warning" message="档案待核对"
        description={cadPublicationDecision(record.publicationMetrics).reason} />}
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
            faces={record.payload.geometry} picked={picked}
            featureFaces={record.payload.features.find(row => row.id === params.get('feature') && row.status === 'confirmed')?.faceIds ?? noRows}
            roleFaces={noRows} roleColors={noRoles} assistantFaces={noRows}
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
    <ArchiveHistory id={record.id} api={api} />
    <ArchiveJson key={record.id} payload={record.payload} />
  </Space>;

  return <>
    {commandError && <Alert type="error" showIcon message="档案操作未完成" description={commandError} />}
    <Resource resource={results}>{data => id ? renderDetail(data) : renderList(data)}</Resource>
    {publishing && <Modal title={cadPublicationDecision(publishing.publicationMetrics).mode === 'forced' ? '强制发布档案版本' : '发布档案版本'}
      open onCancel={() => setPublishing(null)} footer={null} destroyOnHidden>
      <CreateTask analysisResult={publishing} sizeBands={options.data?.sizeBands} close={() => setPublishing(null)} />
    </Modal>}
  </>;
}
