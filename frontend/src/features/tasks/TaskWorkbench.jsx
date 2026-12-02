import { endpoints } from '../../api/endpoints';
import { useRef, useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, Progress, Select, Space, Tag, Timeline } from 'antd';
import Modal from '../shared/ViewportModal';
import { Link, Navigate, useParams } from 'react-router-dom';
import AgentConversation from './AgentConversation';
import CadPreview from './CadPreview';
import { DataTable, fields, listOf, PageCard, Resource, segment, StateTag, stateLabel, useBusiness, useCommand, useResource } from '../shared/business';
import './task-workbench.css';

const ROUTE_COLS = fields(['工序号', 'code'], ['工序', 'name'], ['类型', 'type'], ['依据', 'basis']);
const OPERATIONS_COLS = fields(['工序号', 'code'], ['工序', 'name'], ['设备', 'device'], ['刀具', 'tool'], ['工装', 'fixture'], ['参数', 'parameters']);
const FEATURE_COLS = fields(['特征', 'id'], ['类型', 'type'], ['名称与要求', 'label', (label, feature) =>
  <div className="workbench-feature-name"><strong>{label}</strong><small>{feature.requirement}</small></div>]);
function CheckTag({ check }) {
  if (!check) return '—';
  return <Tag color={check.status === 'pass' ? 'green' : 'orange'}>{check.status === 'pass' ? '通过' : '超限'}</Tag>;
}

function QuotaSummary({ summary }) {
  if (!summary) return null;
  if (summary.missing?.length) return <Alert type="warning" showIcon message="以下工序缺少相应的定额"
    description={summary.missing.join('、')} />;
  return <PageCard title="定额工时与成本">
    <Descriptions column={2} items={[
      { key: 'minutes', label: '定额工时', children: `${summary.minutes.toFixed(1)} min` },
      { key: 'cost', label: '单件成本', children: `¥${summary.cost.toFixed(1)}` },
    ]} />
    {summary.items?.length > 0 && <p>{summary.items.map(item =>
      `${item.operation} ${item.minutes.toFixed(1)} + 准终摊销 ${item.setup.toFixed(2)} min（${item.version}）`).join('；')}</p>}
    <p className="muted">{summary.note ?? `按 ${summary.batchSize} 件摊销准终工时，综合工时费率 ${summary.rate} 元/小时。`}</p>
  </PageCard>;
}

const PARAMETER_RESOLUTIONS = { adopt: 'ACCEPT_SUGGESTION', manual: 'MANUAL_VALUE', accept: 'ACCEPT_SPEC', wait: 'WAIT_FOR_RESOURCE' };

function RouteComparison({ original, proposed }) {
  const originalCodes = new Set(original.map(item => item.code));
  return <div className="business-compare">
    <PageCard title="原确认路线"><ol>{original.map(item => <li key={item.code}>{item.code} {item.name}</li>)}</ol></PageCard>
    <PageCard title="建议调整"><ol>{proposed.map(item => <li key={item.code}>
      {item.code} {item.name} {!originalCodes.has(item.code) && <Tag color="green">新增</Tag>}
    </li>)}</ol></PageCard>
  </div>;
}

function NodeActions({ task, node, api, onUpdate, editable, canSend }) {
  const id = task.id ?? task.taskId;
  const current = node.key === (task.currentNodeKey ?? task.nodeKey);
  const [action, setAction] = useState(null);
  const [edit, setEdit] = useState(null);
  const [preview, setPreview] = useState(null);
  const [instructionOpen, setInstructionOpen] = useState(false);
  const [form] = Form.useForm();
  const { busy, run } = useCommand();
  const canAct = current && editable && task.status !== 'COMPLETED';
  const route = node.route ?? node.output?.route ?? [];
  const proposedRoute = node.proposedRoute ?? node.output?.proposedRoute ?? route;
  const features = node.features ?? node.output?.features ?? [];
  const operations = node.operations ?? node.output?.operations ?? [];
  const suggestions = node.suggestions ?? node.output?.suggestions ?? [];
  const exceeded = suggestions.filter(item => item.check?.status === 'warn');
  const missing = node.missing ?? node.items ?? [];

  function send(endpoint, data, message) {
    run(async () => {
      await api(endpoint, { data: { expectedRevision: task.revision, ...data } });
      setAction(null);
      onUpdate();
    }, message);
  }
  const continueNode = answers => send(endpoints.submitNode(id, node.key), { runId: node.runId, answers }, '已提交当前节点');
  const delivery = <Space direction="vertical">
    <StateTag value={task.deliveryStatus} />
    {task.deliveries?.at(-1)?.receipt && <span>回执 {task.deliveries.at(-1).receipt}</span>}
    {canSend && ['NOT_SENT', 'FAILED'].includes(task.deliveryStatus) && (
      <Button type="primary" loading={busy} onClick={() => send(endpoints.sendTask(id), { finalSnapshotId: task.finalSnapshotId },
        task.deliveryStatus === 'FAILED' ? '已提交重试，请查看回执' : '已记录发送结果')}>
        {task.deliveryStatus === 'FAILED' ? '重试发送' : '发送到工艺系统'}
      </Button>
    )}
  </Space>;

  let result;
  switch (node.viewKey) {
    case 'features': {
      const sources = [...new Set(features.map(item => item.sourceRef).filter(Boolean))];
      const parsingRecord = (node.decisions ?? task.decisions ?? []).find(item => item.title === '特征解析完成');
      const steps = [
        ...(sources.length ? [`图纸来源：${sources.length} 条引用`] : []),
        `已识别 ${features.length} 项特征`,
        ...(task.scene ? [`当前装配场景：${task.scene}`] : []),
        ...(missing.length ? [`待补录 ${missing.length} 项：${missing.map(item => item.label ?? item.title).join('、')}`] : []),
      ];
      result = <>
        {current && !task.analysisResultId && <CadPreview api={api} taskId={id} editable={canAct} />}
        <details className="workbench-process-summary" open>
          <summary>处理步骤 · {steps.length} 项</summary>
          <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
        </details>
        <p className="workbench-node-summary">{parsingRecord?.desc ?? (task.analysisResultId
          ? `已载入发布版本的 ${features.length} 项加工特征。` : `已识别 ${features.length} 项图纸特征。`)}</p>
        <section className="workbench-result-card">
          <header><strong>{task.analysisResultId ? '档案中的加工特征' : '图纸解析结果'}</strong><Tag>特征清单</Tag></header>
          <DataTable rows={features} columns={FEATURE_COLS} size="small" pagination={false} />
          {sources.length > 0 && <details className="workbench-result-sources"><summary>图纸引用 · {sources.length} 条</summary>
            <ul>{sources.map(source => <li key={source}>{source}</li>)}</ul>
          </details>}
        </section>
        {task.planningInput && <Alert showIcon type={task.planningInput.validation.blockingIssues.length ? 'warning' : 'info'}
          message={'工艺输入 V' + task.planningInput.version}
          description={['材料 ' + (task.planningInput.material ?? '未知'), '毛坯 ' + (task.planningInput.blank ?? '未知'),
            '生产批量 ' + (task.planningInput.batchSize ?? '未知'), ...task.planningInput.validation.assumptions].join(' · ')} />}
        {missing.length > 0 && <section className="workbench-result-card workbench-await" tabIndex={-1} data-workbench-todo>
          <header><strong>补录生产条件</strong><Tag color="orange">待补录 · {missing.length} 项</Tag></header>
          <Form layout="vertical" className="workbench-await-form" disabled={!canAct} onFinish={values => {
            if (canAct) continueNode(missing.map(item => ({
              itemKey: item.itemKey, resolution: 'PROVIDE_VALUE', value: values[item.itemKey],
            })));
          }}>
          {missing.map(item => <Form.Item key={item.itemKey} name={item.itemKey} label={item.label ?? item.title}
            extra={item.hint} rules={[{ required: !item.optional, whitespace: true }]}><Input
              inputMode={item.itemKey === 'batchSize' ? 'numeric' : undefined} placeholder={item.optional ? '可留空' : '填写依据图纸或技术文件的值'} /></Form.Item>)}
          {canAct ? <Button type="primary" htmlType="submit" loading={busy}>补齐并继续</Button>
            : <span className="muted">补录由具有操作权限的任务创建人处理。</span>}
          </Form>
        </section>}
        {!missing.length && canAct && <Button loading={busy} onClick={() => continueNode([])}>进入候选路线</Button>}
      </>;
      break;
    }
    case 'routeProposal':
    case 'routeReview':
      result = <Space direction="vertical" className="business-stack">
        {task.analysisResultId && !route.length && <Alert type="info" showIcon message="候选路线待编制"
          description="可使用工艺推理对话中的「根据发布结果拟定工艺路线」，核对建议后在路线确认时录入工序。" />}
        {node.recheck && <Alert type="warning" showIcon message="后续补录影响已确认路线，请核对变更后重新确认" />}
        {node.recheck ? <RouteComparison original={route} proposed={proposedRoute} /> : <DataTable rows={route} columns={ROUTE_COLS} rowKey="code" />}
        {canAct && (node.viewKey === 'routeReview'
          ? <Button type="primary" onClick={() => setAction('route')}>{node.recheck ? '确认新版路线' : '确认或调整路线'}</Button>
          : <Button type="primary" loading={busy} onClick={() => continueNode([])}>进入路线确认</Button>)}
      </Space>;
      break;
    case 'operations':
      result = <>
        <DataTable rows={operations} rowKey="code" columns={canAct ? [...OPERATIONS_COLS, {
          title: '操作', render: (_, item) => <Button type="link" onClick={() => { setEdit(item); setPreview(null); }}>编辑工序</Button>,
        }] : OPERATIONS_COLS} expandable={{ expandedRowRender: item => (
          <Descriptions size="small" column={1} items={[
            { key: 'steps', label: '工步', children: item.steps?.map(step => step.description).join('；') || '—' },
            { key: 'inspection', label: '检验', children: item.inspectionItems?.map(check => check.item).join('；') || '—' },
          ]} />
        ) }} />
        {canAct && <Space className="business-form" wrap>
          <Button type="primary" loading={busy} onClick={() => continueNode([])}>进入参数与检验</Button>
          <Button onClick={() => setInstructionOpen(true)}>对话修改</Button>
        </Space>}
      </>;
      break;
    case 'parameters':
    case 'parametersAndInspection':
      result = <Space direction="vertical" className="business-stack">
      <DataTable size="small" rowKey="key" rows={suggestions} columns={fields(['参数项', 'title'], ['工序', 'operation'],
        ['建议值', 'suggestedValue'], ['能力校核', 'check', check => <CheckTag check={check} />])} />
      {exceeded.length > 0 && <Alert type="warning" showIcon message={`能力校核发现 ${exceeded.length} 项超限`}
        description={exceeded.map(item => <div key={item.key}>{item.title} · {item.check.text}。{item.check.advice}</div>)} />}
      {!!node.cuttingParameters?.length && <PageCard title="适用切削参数区间">
        <DataTable rows={node.cuttingParameters} columns={fields(['记录', 'id'], ['工序类型', 'operation'], ['刀具材质', 'tool'],
          ['切削速度 (m/min)', 'vc'], ['进给 (mm/r)', 'feed'], ['切深 (mm)', 'ap'], ['版本', 'version'])} />
      </PageCard>}
      <Form layout="vertical" initialValues={Object.fromEntries((node.answers ?? []).flatMap(answer => [
        [answer.itemKey, answer.choiceId], [`${answer.itemKey}-manual`, answer.value],
      ]))} onFinish={values => continueNode(suggestions.map(item => {
        const choice = values[item.key];
        return { itemKey: item.key, resolution: PARAMETER_RESOLUTIONS[choice], choiceId: choice,
          value: choice === 'manual' ? values[`${item.key}-manual`] : choice === 'wait' ? undefined : item.suggestedValue };
      }))}>
        {suggestions.map(item => <PageCard key={item.key} title={item.title}>
          <p>{item.operation} · 建议 {item.suggestedValue}</p>
          <p className="muted">{item.basis}</p>
          {item.check && <p><CheckTag check={item.check} />{item.check.text} {item.check.advice}</p>}
          {!canAct && (node.answers ?? []).find(answer => answer.itemKey === item.key)?.value &&
            <Tag color="blue">采用值 {(node.answers ?? []).find(answer => answer.itemKey === item.key).value}</Tag>}
          {canAct && <>
            <Form.Item name={item.key} label="处理方式" rules={[{ required: true }]}>
              <Select options={(item.choices ?? [{ id: 'adopt', label: '采纳建议' }, { id: 'manual', label: '人工填写' }])
                .map(choice => ({ value: choice.id, label: choice.label }))} />
            </Form.Item>
            <Form.Item noStyle dependencies={[item.key]}>
              {({ getFieldValue }) => getFieldValue(item.key) === 'manual' && (
                <Form.Item name={`${item.key}-manual`} label="采用值" rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>
              )}
            </Form.Item>
          </>}
        </PageCard>)}
        {canAct && <Button type="primary" htmlType="submit" loading={busy}>提交参数与检验</Button>}
      </Form></Space>;
      break;
    default:
      result = <Space direction="vertical" className="business-stack">
        <DataTable rows={operations} columns={OPERATIONS_COLS} rowKey="code" />
        {node.viewKey === 'finalReview' && <QuotaSummary summary={node.summary ?? task.summary} />}
        {task.analysisResultId && task.status !== 'COMPLETED' && node.viewKey === 'finalReview' && <Alert showIcon type="info"
          message="正式工艺待完成工艺校验、三库版本确认和审批" />}
        {task.status === 'COMPLETED' && !task.analysisResultId ? delivery : canAct && !task.analysisResultId && node.viewKey === 'finalReview' && (
          <Button type="primary" onClick={() => setAction('final')}>最终确认并锁定</Button>
        )}
      </Space>;
  }

  return <>
    {!!node.orderWarnings?.length && <Alert type="warning" showIcon message="工序顺序校核提示"
      description={node.orderWarnings.map(item => `${item.id} ${item.title}`).join('；')} />}
    {current && task.status === 'FAILED' ? <Alert type="error" showIcon message="当前节点执行失败"
      action={canAct && <Button loading={busy} onClick={() => send(endpoints.retryNode(id, node.key), {}, '已重试')}>重试节点</Button>} /> : result}
    <Modal title="确认工艺路线" open={action === 'route'} onCancel={() => setAction(null)} onOk={form.submit}
      okText="确认路线" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" preserve={false} initialValues={{ operations: proposedRoute.map(item => item.name).join('\n') }} onFinish={values => send(endpoints.reviewRoute(id), {
        routeRevisionId: node.routeRevisionId,
        operations: values.operations.split('\n').map(name => name.trim()).filter(Boolean).map((name, index) => ({
          ...(proposedRoute.find(item => item.name === name) ?? { code: `NEW-${index + 1}`, type: '加工' }), name, sequence: index + 1,
        })), reason: values.reason,
      }, '路线已确认')}>
        <Form.Item name="operations" label="工序顺序（每行一道工序）" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea rows={6} />
        </Form.Item>
        <Form.Item name="reason" label="确认或调整依据" rules={[{ required: true, whitespace: true }]}><Input.TextArea /></Form.Item>
      </Form>
    </Modal>
    <Modal title="确认并锁定工艺" open={action === 'final'} onCancel={() => setAction(null)} confirmLoading={busy}
      onOk={() => send(endpoints.finalizeTask(id), {}, '工艺已确认')} okText="确认并锁定">
      工艺确认后进入只读状态，并保存用于发送的工艺快照。
    </Modal>
    <Modal footer={null} title={preview ? '工序修改预览' : '编辑工序'} open={Boolean(edit)} onCancel={() => setEdit(null)} destroyOnHidden>
      {edit && (preview ? <Form layout="vertical" onFinish={values => run(async () => {
        await api(endpoints.applyPatch(id), { data: { expectedRevision: task.revision, previewId: preview.previewId, reason: values.reason } });
        setEdit(null);
        onUpdate();
      }, '工序已更新')}>
        <Descriptions column={1} items={[...['device', 'tool', 'fixture', 'parameters'].map((key, index) => ({
          key, label: ['设备', '刀具', '工装', '参数'][index], children: preview.patch[key] === undefined ? (edit[key] ?? '—') : `${edit[key] ?? '—'} → ${preview.patch[key]}`,
        })), ...(preview.patch.steps ? [{ key: 'steps', label: '拟采用工步', children: preview.patch.steps.map(step => step.description).join('；') }] : [])]} />
        <Form.Item name="reason" label="修改依据" rules={[{ required: true, whitespace: true }]}><Input.TextArea /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>应用修改</Button>
      </Form> : <Form layout="vertical" initialValues={{ ...edit, stepText: edit.steps?.map(step => step.description).join('\n') }} onFinish={values => run(async () => {
        const { stepText, ...fields } = values;
        const steps = (stepText ?? '').split('\n').map(text => text.trim()).filter(Boolean).map((description, index) => ({
          ...(edit.steps?.[index] ?? { id: `${edit.code}-${index + 1}` }), description,
        }));
        const patch = { code: edit.code, ...fields, steps };
        const response = await api(endpoints.previewPatch(id), { data: { expectedRevision: task.revision, patch } });
        setPreview({ ...response, patch });
      })}>
        <Form.Item name="stepText" label="工步描述（每行一项）"><Input.TextArea rows={4} /></Form.Item>
        {fields(['设备', 'device'], ['刀具', 'tool'], ['工装', 'fixture'], ['参数', 'parameters']).map(field => (
          <Form.Item key={field.dataIndex} name={field.dataIndex} label={field.title} rules={[{ required: true }]}><Input /></Form.Item>
        ))}
        <Button type="primary" htmlType="submit" loading={busy}>预览修改</Button>
      </Form>)}
    </Modal>
    <Modal footer={null} title="对话修改" open={instructionOpen} onCancel={() => setInstructionOpen(false)} destroyOnHidden>
      <Form layout="vertical" onFinish={values => run(async () => {
        const response = await api(endpoints.previewPatch(id), { data: { expectedRevision: task.revision, instruction: values.instruction } });
        const operation = operations.find(item => item.code === response.patch?.code);
        if (!operation) throw new Error('未找到建议涉及的工序');
        setEdit(operation);
        setPreview(response);
        setInstructionOpen(false);
      })}>
        <Form.Item label="希望如何修改" name="instruction" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea rows={4} placeholder="例如：把工序 40 的进给量调整为 0.08 mm/r" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>生成改动预览</Button>
      </Form>
    </Modal>
  </>;
}

const ARTIFACTS = {
  features: '图纸解析结果',
  routeProposal: '候选路线',
  routeReview: '路线差异',
  operations: '工序及工步明细',
  parameters: '参数与检验',
  parametersAndInspection: '参数与检验',
  finalReview: '最终快照',
};

function Workbench({ task, api, refresh, can }) {
  const [selected, setSelected] = useState(null);
  const [evidence, setEvidence] = useState(false);
  const [cadOpen, setCadOpen] = useState(false);
  const currentSection = useRef(null);
  const currentNode = task.currentNodeKey ?? task.nodeKey;
  const currentIndex = (task.nodes ?? []).findIndex(node => node.key === currentNode);
  const nodes = (task.nodes ?? []).map((item, index) => ({
    ...item,
    phase: item.status === 'SKIPPED' ? 'skipped'
      : task.status === 'COMPLETED' || index < currentIndex ? 'done'
        : item.key === currentNode ? 'current' : 'pending',
  }));
  const current = nodes.find(item => item.key === currentNode);
  const cadNode = nodes.find(item => item.viewKey === 'features');
  const completed = nodes.filter(item => item.phase === 'done').length;
  const skipped = nodes.filter(item => item.phase === 'skipped').length;
  const artifacts = nodes.filter(item => ARTIFACTS[item.viewKey]);
  const finishedArtifacts = artifacts.filter(item => item.phase === 'done').length;
  const activeStep = Math.min(completed + skipped + (current?.phase === 'current' ? 1 : 0), nodes.length);
  const id = task.id ?? task.taskId;
  const node = useResource(currentNode ? endpoints.taskNode(id, currentNode) : null, api);
  const historicalNode = useResource(selected ? endpoints.taskNode(id, selected.key) : null, api);
  const history = useResource(evidence ? endpoints.taskDiagnostics(id) : null, api);
  const taskOptions = useResource(endpoints.tasks, api);
  const allowed = task.allowedActions;
  const canOperate = can('task.operate', 'task.write') && (!allowed || allowed.some(action => ['task.operate', 'task.write'].includes(action)));
  const canSend = can('task.send') && (!allowed || allowed.includes('task.send'));
  const focusSection = target => {
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  };
  const openNode = item => item.key === currentNode ? focusSection(currentSection.current) : setSelected(item);
  const openCad = () => {
    const inline = currentSection.current?.querySelector('[data-workbench-cad]');
    if (inline) focusSection(inline);
    else setCadOpen(true);
  };
  const quickPrompts = [
    ...(task.analysisResultId && ['routeProposal', 'routeReview'].includes(node.data?.viewKey) ? ['根据发布结果拟定工艺路线'] : []),
    ...(node.data?.viewKey === 'features' && node.data.missing?.length
      ? ['为什么需要补录这些信息？', ...node.data.missing.slice(0, 2).map(item => `如何核对${item.label ?? item.title}？`)] : []),
  ];

  return <div className="workbench-grid">
    <aside className="workbench-side" aria-label="任务概况和列表">
      <PageCard>
        <div className="workbench-task-meta"><span className="muted">{id}</span><StateTag value={task.status} /></div>
        <div className="workbench-task-name">{task.part ?? task.partName ?? id}</div>
        <p className="muted">{[task.code, task.scene].filter(Boolean).join(' · ')}</p>
        <div className="workbench-task-tags">
          {task.workflow && <Tag>{[task.workflow, task.workflowVersion].filter(Boolean).join(' ')}</Tag>}
          {task.owner && <Tag>{task.owner}</Tag>}
          {task.taskMode === 'DEMO' && <Tag>演示任务</Tag>}
          {task.referenceInstanceId && <Tag color="blue">参考实例 {task.referenceInstanceId}</Tag>}
          {task.analysisResultId && <Link to={`/cad-results/${encodeURIComponent(task.analysisResultId)}`}>
            零件解析档案 V{task.analysisResultVersion}</Link>}
        </div>
      </PageCard>
      <PageCard>
        <div className="workbench-task-meta"><span className="muted">节点进度</span><strong>{activeStep}/{nodes.length}</strong></div>
        <Progress percent={nodes.length ? Math.round(activeStep / nodes.length * 100) : 0} showInfo={false} size="small" />
        {(task.todoText || task.todoCount > 0) && <p className="workbench-progress-label">◉ {task.todoText || `有 ${task.todoCount} 项待处理`}</p>}
        {current?.viewKey === 'features' && task.status === 'WAITING_INPUT' && <p className="workbench-progress-label muted">{task.analysisResultId ? '补录后冻结工艺输入' : '补录后生成候选路线'}</p>}
      </PageCard>
      <PageCard title="任务列表" actions={<span className="muted">{listOf(taskOptions).length} 项</span>}>
        <Resource resource={taskOptions}>{() => <ul className="workbench-list workbench-task-list">
          {listOf(taskOptions).map(item => {
            const itemId = item.id ?? item.taskId;
            return <li key={itemId}>
              <Link to={`/tasks/${segment(itemId)}`} aria-current={itemId === id ? 'page' : undefined}>
                <strong>{item.part ?? item.partName ?? itemId}</strong>
                <small>{itemId}</small>
                <small className="workbench-task-list-status"><StateTag value={item.status} />{item.updatedAt && <span>{item.updatedAt}</span>}</small>
              </Link>
            </li>;
          })}
        </ul>}</Resource>
      </PageCard>
    </aside>
    <section className="workbench-main" aria-label="当前推理展示">
      <AgentConversation taskId={id} nodeKey={currentNode} nodeLabel={current?.label} api={api} quickPrompts={quickPrompts}
        subtitle={[task.part ?? task.partName, id, task.scene].filter(Boolean).join(' · ')} actions={<>
        <StateTag value={task.status} />
        {task.analysisResultId ? <Link to={'/cad-results/' + segment(task.analysisResultId) + '?view=model'}>CAD 三维预览</Link>
          : (cadNode || node.data?.viewKey === 'features') && <Button size="small" type="primary" onClick={openCad}>CAD 三维预览</Button>}
        <Button size="small" onClick={() => setEvidence(true)}>依据与诊断</Button>
        {currentNode && task.status !== 'COMPLETED' && <Button size="small" type="link"
          onClick={() => focusSection(currentSection.current?.querySelector('[data-workbench-todo]') ?? currentSection.current)}>跳到待处理 ↓</Button>}
      </>}>
        <ul className="workbench-list workbench-history">
          {nodes.filter(item => item.key !== currentNode && ['done', 'skipped'].includes(item.phase)).map(item => <li key={item.key}>
            {item.phase === 'skipped' ? <div className="workbench-history-row"><span>{item.label}</span><Tag>已跳过</Tag></div>
              : <button type="button" className="workbench-history-row" onClick={() => openNode(item)}>
                <span>{item.label}</span><Tag color="green">已完成</Tag><span className="workbench-history-open">查看历史 ›</span>
              </button>}
          </li>)}
        </ul>
        {currentNode && <section ref={currentSection} tabIndex={-1} className="workbench-current">
          <header className="workbench-current-heading">
            <span className="workbench-agent-mark" aria-hidden="true">智</span>
            <strong>工艺智能体</strong><span className="muted">· {current?.label ?? task.currentNode ?? '当前节点'}</span>
          </header>
          <Resource resource={node}>{result => <NodeActions key={`${currentNode}-${task.revision}`}
            task={{ ...task, stage: task.stage ?? currentIndex }} node={{ key: currentNode, ...result }}
            api={api} editable={canOperate} canSend={canSend} onUpdate={refresh} />}
          </Resource>
        </section>}
      </AgentConversation>
    </section>
    <aside className="workbench-side" aria-label="成果物和工作流">
      <PageCard title="成果物列表" actions={<span className="muted">{finishedArtifacts} / {artifacts.length}</span>}>
        {artifacts.length ? <ul className="workbench-list workbench-artifacts">
          {artifacts.map(item => {
            const available = item.phase === 'done' || (item.phase === 'current' && item.viewKey !== 'finalReview' && task.status !== 'FAILED');
            const status = item.phase === 'done' ? '已生成' : item.phase === 'skipped' ? '已跳过' : available ? '当前' : '未生成';
            const count = item.key === currentNode && item.viewKey === 'features' ? node.data?.features?.length : undefined;
            return <li key={item.key} data-phase={item.phase}>
              {available ? <Button type="link" onClick={() => openNode(item)}>{ARTIFACTS[item.viewKey]}</Button>
                : <strong>{ARTIFACTS[item.viewKey]}</strong>}
              <Tag color={status === '当前' ? 'blue' : undefined}>{status}</Tag>
              <small className="muted">{count !== undefined ? `${count} 项特征` : item.phase === 'current' ? stateLabel(task.status) : item.label}</small>
            </li>;
          })}
        </ul> : <p className="muted">暂无可查看的节点成果</p>}
      </PageCard>
      <PageCard title="机加工作流" actions={task.workflowVersion && <Tag color="blue">{[task.workflow, task.workflowVersion].filter(Boolean).join(' ')}</Tag>}>
        <ol className="workbench-list workbench-flow">
          {nodes.map((item, index) => <li key={item.key} data-phase={item.phase}>
            <span className="workbench-flow-index" aria-hidden="true" />
            {['done', 'current'].includes(item.phase)
              ? <button type="button" onClick={() => openNode(item)} aria-current={item.key === currentNode ? 'step' : undefined}>{item.label}</button>
              : <span>{item.label}</span>}
            <small>{index + 1} · {item.phase === 'done' ? '已完成' : item.phase === 'skipped' ? '已跳过' : item.phase === 'current' ? '进行中' : '未到达'}</small>
          </li>)}
        </ol>
      </PageCard>
    </aside>
    <Modal footer={null} title="CAD 三维预览" open={cadOpen} onCancel={() => setCadOpen(false)} width={840} destroyOnHidden>
      {cadOpen && <CadPreview api={api} taskId={id} editable={canOperate && cadNode?.phase === 'current' && task.status !== 'COMPLETED'} />}
    </Modal>
    <Modal footer={null} title={selected ? `节点历史 · ${selected.label}` : '节点历史'} open={Boolean(selected)}
      onCancel={() => setSelected(null)} width={840} destroyOnHidden>
      {selected && <>
        <Resource resource={historicalNode}>{result => <PageCard title={ARTIFACTS[result.viewKey] ?? '节点成果'}>
          <NodeActions key={selected.key} task={task} node={{ key: selected.key, ...result }}
            api={api} editable={false} canSend={false} />
        </PageCard>}</Resource>
        <AgentConversation key={selected.key} taskId={id} nodeKey={selected.key}
          nodeLabel={selected.label} api={api} readOnly />
      </>}
    </Modal>
    <Modal footer={null} title="依据与运行记录" open={evidence} onCancel={() => setEvidence(false)} destroyOnHidden>
      <Resource resource={history}>{data => <Timeline items={(Array.isArray(data) ? data : data?.items ?? []).map(item => ({
        children: <><strong>{item.title}</strong><p>{item.desc}</p><span className="muted">{item.at} {item.ref}</span></>,
      }))} />}</Resource>
    </Modal>
  </div>;
}

export function WorkbenchEntry() {
  const { api } = useBusiness();
  const tasks = useResource(endpoints.tasks, api);
  return <Resource resource={tasks}>{() => {
    const task = listOf(tasks).find(item => item.id ?? item.taskId);
    if (task) return <Navigate to={`/tasks/${segment(task.id ?? task.taskId)}`} replace />;
    return <Alert type="info" showIcon message="暂无可打开的工艺任务"
      action={<Link to="/tasks">打开任务列表</Link>} />;
  }}</Resource>;
}

export default function TaskWorkbench() {
  const { taskId } = useParams();
  const { api, can } = useBusiness();
  const task = useResource(endpoints.task(taskId), api);
  return <Resource resource={task}>{data => <Workbench key={taskId} task={data} api={api} can={can} refresh={task.refresh} />}</Resource>;
}

