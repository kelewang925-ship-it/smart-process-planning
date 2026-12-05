import { PlusOutlined } from '@ant-design/icons';
import { localDataMode } from '../../api/business';
import { endpoints } from '../../api/endpoints';
import { cadPublicationDecision, publicationPercent } from '../../api/cad/cadPublication';
import { CAD_RESULT_PUBLISH } from '../../api/permissions';
import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Tag, Typography } from 'antd';
import Modal from '../shared/ViewportModal';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DataTable, fields, listOf, Resource, selectOptions, StateTag, stateLabel, useBusiness, useCommand, useResource } from '../shared/business';

export function CreateTask({ close, reference, sizeBands, analysisResult }) {
  const { api } = useBusiness();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [file, setFile] = useState(null);
  const publication = analysisResult?.publicationMetrics;
  const publishMode = analysisResult ? cadPublicationDecision(publication).mode : null;
  const forcePublish = publishMode === 'forced';
  const partTypeId = Form.useWatch('partTypeId', form);
  const types = useResource(endpoints.partTypes, api);
  const scenes = useResource(endpoints.scenes, api);
  const workflows = useResource(partTypeId ? endpoints.availableWorkflows(partTypeId) : null, api);
  const { run, busy, error } = useCommand({ inlineErrors: true });
  const versionOptions = listOf(workflows).flatMap(item => (item.versions ?? item.publishedVersions ?? []).map(version => ({
    label: `${item.name} · ${version.version}`, value: version.id,
  })));

  function save(values) {
    if ((!file && !analysisResult) || publishMode === 'blocked') return;
    run(async () => {
      let task;
      if (analysisResult) {
        task = await api(endpoints.publishCadResult(analysisResult.id), { data: { ...values, ...(forcePublish && { forcePublish: true }) } });
      } else {
        const body = new window.FormData();
        body.append('file', file);
        const uploaded = await api(endpoints.uploadFile, { data: body });
        task = await api(endpoints.createTask, { data: { ...values, fileId: uploaded.fileId, ...(localDataMode && { taskMode: 'DEMO' }), ...(reference && { referenceId: reference.id }) } });
      }
      close();
      navigate(`/tasks/${encodeURIComponent(task.taskId ?? task.id)}`);
    }, '任务已创建');
  }

  return <Form form={form} layout="vertical" onFinish={save} initialValues={analysisResult ? {
    code: analysisResult.partNumber ?? analysisResult.fileName.replace(/\.[^.]+$/, '').slice(0, 80),
  } : undefined}>
    {analysisResult && <p>{analysisResult.fileName} · V{analysisResult.version} · {analysisResult.confirmedFeatures} 项已确认加工特征</p>}
    {error && <Alert type="error" showIcon message="创建任务未完成" description={error} />}
    {forcePublish && <Alert showIcon type="warning" message="仍有必核制造要求待处理"
      description={`已完成 ${publication.requirements.completed}/${publication.requirements.total} 项必核制造要求，面积加权覆盖率为 ${publicationPercent(publication.areaCoverage, 0.7)}。创建任务后，未完成项仍需在正式工艺下发前核对。`} />}
    {reference && <p>参考实例 {reference.id} · {reference.part} · {reference.route?.map(step => step.name).join(' → ')}</p>}
    <Form.Item name="code" label="零件编号" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
    <Form.Item name="partTypeId" label="零件类型" rules={[{ required: true }]}>
      <Select aria-label="零件类型" loading={types.loading} options={listOf(types).filter(item => item.status !== '停用' && (!reference || item.name === reference.part)).map(item => ({ label: item.name, value: item.id }))}
        onChange={() => form.setFieldValue('workflowVersionId', undefined)} />
    </Form.Item>
    <Form.Item name="sceneId" label="装配场景" rules={[{ required: true }]}>
      <Select aria-label="装配场景" loading={scenes.loading} options={listOf(scenes).filter(item => item.status !== '停用').map(item => ({ label: item.name, value: item.id }))} />
    </Form.Item>
    <Form.Item name="workflowVersionId" label="已发布版本" rules={[{ required: true }]}>
      <Select aria-label="已发布版本" disabled={!partTypeId} loading={workflows.loading} options={versionOptions}
        notFoundContent={workflows.error?.message ?? '暂无可用的已发布版本'} />
    </Form.Item>
    {sizeBands?.length > 0 && <Form.Item name="sizeBand" label="定额尺寸档">
      <Select allowClear options={selectOptions(sizeBands)} />
    </Form.Item>}
    {!analysisResult && localDataMode && <p>此入口创建演示任务。真实零件请从零件解析档案发布。</p>}
    {!analysisResult && <Form.Item label="解析文件" required>
      <Input type="file" aria-label="解析文件" accept=".json,application/json" onChange={event => setFile(event.target.files[0] ?? null)} />
    </Form.Item>}
    <Button type="primary" danger={forcePublish} htmlType="submit" disabled={(!file && !analysisResult) || publishMode === 'blocked'} loading={busy}>
      {forcePublish ? '强制发布并创建任务' : analysisResult ? '发布并创建任务' : '创建任务'}</Button>
  </Form>;
}

const EMPTY_FILTERS = { search: '', scene: '', status: '', version: '' };
const TASK_METRICS = [
  { label: '全部任务', value: '', color: 'neutral' },
  { label: '待我处理', value: 'todo', color: 'orange', states: ['WAITING_INPUT', 'WAITING_ROUTE_REVIEW', 'WAITING_FINAL_CONFIRMATION'] },
  { label: '编制中', value: 'doing', color: 'blue', states: ['RUNNING', 'QUEUED'] },
  { label: '已完成', value: 'COMPLETED', color: 'green', states: ['COMPLETED', 'TRIAL_CONFIRMED'] },
];

const taskId = row => row.id ?? row.taskId;
const taskPath = row => `/tasks/${encodeURIComponent(taskId(row))}`;
const taskStatus = status => ({ RUNNING: '编制中', FAILED: '节点失败' })[status] ?? stateLabel(status);

function matchesStatus(status, filter) {
  if (!filter) return true;
  return TASK_METRICS.find(metric => metric.value === filter)?.states.includes(status) ?? status === filter;
}

function exportTasks(rows) {
  const headers = ['任务编号', '创建人', '零件', '零件编号', '工作流版本', '装配场景', '当前节点', '状态', '待办', '更新时间'];
  const records = rows.map(row => [taskId(row), row.owner, row.part, row.code, row.workflowVersion, row.scene,
    row.currentNode, taskStatus(row.status), row.todoText, row.updatedAt]);
  const csv = [headers, ...records].map(record => record.map(value => {
    const field = String(value ?? '');
    const safe = /^(?:\s*[=+\-@]|[\t\r\n])/.test(field) ? "'" + field : field;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(',')).join('\r\n');
  const url = window.URL.createObjectURL(new window.Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const download = document.createElement('a');
  download.href = url;
  download.download = '工艺任务清单.csv';
  download.click();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export default function TaskList() {
  const { api, can } = useBusiness();
  const navigate = useNavigate();
  const resource = useResource(endpoints.tasks, api);
  const scenes = useResource(endpoints.scenes, api);
  const [form] = Form.useForm();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [open, setOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const referenceId = can('task.create') && can('instance.read') ? params.get('reference') : null;
  const reference = useResource(referenceId ? endpoints.instance(referenceId) : null, api);
  const taskOptions = useResource(localDataMode && can('task.create') ? endpoints.taskOptions : null, api);
  const close = () => {
    setOpen(false);
    if (referenceId) setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('reference');
      return next;
    }, { replace: true });
  };
  const rows = listOf(resource);
  const search = filters.search?.trim().toLowerCase();
  const visible = rows.filter(row => (!filters.scene || row.scene === filters.scene)
    && (!filters.version || row.workflowVersion === filters.version) && matchesStatus(row.status, filters.status)
    && (!search || [taskId(row), row.code, row.part].some(value => value?.toLowerCase().includes(search))));
  const stateOptions = [
    ...TASK_METRICS.filter(metric => metric.value === 'todo' || metric.value === 'doing')
      .map(metric => ({ value: metric.value, label: metric.label })),
    ...[...new Set(rows.map(row => row.status).filter(Boolean))].map(value => ({ value, label: taskStatus(value) })),
  ];

  function selectMetric(value) {
    const selected = filters.status === value ? '' : value;
    form.setFieldValue('status', selected || undefined);
    setFilters({ ...form.getFieldsValue(), status: selected });
  }

  function reset() {
    form.resetFields();
    setFilters(EMPTY_FILTERS);
  }

  const columns = [
    ...fields(['任务编号', 'id', (_, row) => <>
      <Link className="task-cell-title" to={taskPath(row)}>{taskId(row)}</Link>
      <div className="task-cell-sub">创建人 {row.owner ?? '—'}</div>
    </>], ['零件 / 工作流版本', 'part', (value, row) => <>
      <strong className="task-cell-title">{value}</strong>
      <div className="task-cell-sub" title={row.workflow}>{row.code} · 工作流 {row.workflowVersion}</div>
    </>], ['装配场景', 'scene'], ['当前节点', 'currentNode'], ['状态', 'status', value =>
      <StateTag value={value} label={taskStatus(value)} className="task-status" />],
    ['待办', 'todoCount', (value, row) => value ? <Link to={taskPath(row)} aria-label={`${taskId(row)} 待办 ${row.todoText || value}`}>
      <Tag color="orange" className="task-status">{row.todoText || `${value} 项`}</Tag>
    </Link> : '—'], ['更新时间', 'updatedAt', value => <span className="task-cell-sub">{value ?? '—'}</span>]),
    { title: '操作', key: 'actions', width: 128, fixed: 'right', render: (_, row) => <Space>
      <Link to={taskPath(row)}>{['COMPLETED', 'TRIAL_CONFIRMED'].includes(row.status) ? '查看' : '打开'}</Link>
      {can('instance.read') && row.similarInstances > 0 && <Link to={'/instances?' + new URLSearchParams({
        part: row.part, scene: row.scene, exclude: taskId(row),
      })}>实例 {row.similarInstances}</Link>}
    </Space> },
  ];

  return <section className="task-list-page">
    <div className="heading task-heading">
      <div><Typography.Title level={2}>智能工艺任务</Typography.Title>
        <p>按任务编号、零件和装配场景查询。点击待办可进入对应任务节点。</p></div>
      <Space wrap>
        <Button disabled={!visible.length} onClick={() => exportTasks(visible)}>导出清单</Button>
        {localDataMode && (can(CAD_RESULT_PUBLISH) || can('task.create') && can('task.operate')) &&
          <Button type="primary" onClick={() => navigate('/cad-results')}>从解析档案发布</Button>}
        {can('task.create') && <Button type={localDataMode ? 'default' : 'primary'} icon={<PlusOutlined aria-hidden="true" />} onClick={() => setOpen(true)}>创建任务</Button>}
      </Space>
    </div>
    <Resource resource={resource}>{() => <>
      <div className="business-metrics" aria-label="任务概览">
        {TASK_METRICS.map(({ label, value, color }) => <Button key={label} className="business-metric"
          aria-pressed={(filters.status ?? '') === value} onClick={() => selectMetric(value)}>
          <span className="task-metric-caption"><i className={`task-metric-dot task-dot-${color}`} />{label}</span>
          <strong>{rows.filter(row => matchesStatus(row.status, value)).length}</strong>
        </Button>)}
      </div>
      <Card className="task-results" styles={{ body: { padding: 0 } }}>
        <Form form={form} className="task-filters" layout="vertical" onFinish={setFilters}>
          <Form.Item label="任务搜索" name="search">
            <Input placeholder="输入任务编号或零件编号" allowClear />
          </Form.Item>
          <Form.Item label="装配场景" name="scene">
            <Select aria-label="装配场景" placeholder="全部场景" allowClear options={selectOptions([...listOf(scenes).map(item => item.name), ...rows.map(row => row.scene)])} />
          </Form.Item>
          <Form.Item label="任务状态" name="status">
            <Select aria-label="任务状态" placeholder="全部状态" allowClear options={stateOptions} />
          </Form.Item>
          <Form.Item label="工作流版本" name="version">
            <Select aria-label="工作流版本" placeholder="全部版本" allowClear options={selectOptions(rows.map(row => row.workflowVersion))} />
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit" autoInsertSpace={false}>查询</Button>
            <Button autoInsertSpace={false} onClick={reset}>重置</Button>
          </Space>
        </Form>
        <DataTable rows={visible} columns={columns} rowKey={taskId} locale={{ emptyText: '没有符合条件的任务' }}
          footer={() => <div className="task-results-footer"><span>共 {visible.length} 条任务</span>
            {localDataMode && <span>样例数据 · 不作为车间工艺依据</span>}</div>} />
      </Card>
    </>}</Resource>
    <Modal title="创建工艺任务" open={open || Boolean(referenceId)} onCancel={close} footer={null} destroyOnHidden>
      {referenceId ? <Resource resource={reference}>{data => <CreateTask close={close} reference={data} sizeBands={taskOptions.data?.sizeBands} />}</Resource>
        : <CreateTask close={close} sizeBands={taskOptions.data?.sizeBands} />}
    </Modal>
  </section>;
}
