import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { Alert, Button, Descriptions, Drawer, Form, Input, Modal, Select, Space, Steps, Tag, Timeline } from 'antd';
import { Link, useNavigate, useParams } from 'react-router-dom';
import AgentConversation from './AgentConversation';
import { DataTable, fields, listOf, PageCard, Resource, segment, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

const ROUTE_COLS = fields(['工序号', 'code'], ['工序', 'name'], ['类型', 'type'], ['依据', 'basis']);
const OPERATIONS_COLS = fields(['工序号', 'code'], ['工序', 'name'], ['设备', 'device'], ['刀具', 'tool'], ['工装', 'fixture'], ['参数', 'parameters']);
const FEATURE_COLS = fields(['特征号', 'id'], ['名称', 'label'], ['类型', 'type'], ['技术要求', 'requirement'], ['来源', 'sourceRef']);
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
    case 'features':
      result = <>
        <DataTable rows={features} columns={FEATURE_COLS} />
        {missing.length > 0 && canAct && <Form layout="vertical" className="business-form" onFinish={values => continueNode(
          missing.map(item => ({ itemKey: item.itemKey, resolution: 'PROVIDE_VALUE', value: values[item.itemKey] })),
        )}>
          <h3>本轮待办</h3>
          {missing.map(item => <Form.Item key={item.itemKey} name={item.itemKey} label={item.label ?? item.title}
            extra={item.hint} rules={[{ required: true, whitespace: true }]}><Input /></Form.Item>)}
          <Button type="primary" htmlType="submit" loading={busy}>补齐并继续</Button>
        </Form>}
        {!missing.length && canAct && <Button loading={busy} onClick={() => continueNode([])}>进入候选路线</Button>}
      </>;
      break;
    case 'routeProposal':
    case 'routeReview':
      result = <Space direction="vertical" className="business-stack">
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
      result = <Form layout="vertical" initialValues={Object.fromEntries((node.answers ?? []).flatMap(answer => [
        [answer.itemKey, answer.choiceId], [`${answer.itemKey}-manual`, answer.value],
      ]))} onFinish={values => continueNode(suggestions.map(item => {
        const choice = values[item.key];
        return { itemKey: item.key, resolution: PARAMETER_RESOLUTIONS[choice], choiceId: choice,
          value: choice === 'manual' ? values[`${item.key}-manual`] : choice === 'wait' ? undefined : item.suggestedValue };
      }))}>
        {suggestions.map(item => <PageCard key={item.key} title={item.title}>
          <p>{item.operation} · 建议 {item.suggestedValue}</p>
          <p className="muted">{item.basis}</p>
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
      </Form>;
      break;
    default:
      result = <Space direction="vertical" className="business-stack">
        <DataTable rows={operations} columns={OPERATIONS_COLS} rowKey="code" />
        {task.status === 'COMPLETED' ? delivery : canAct && node.viewKey === 'finalReview' && (
          <Button type="primary" onClick={() => setAction('final')}>最终确认并锁定</Button>
        )}
      </Space>;
  }

  return <>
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
    <Drawer title={preview ? '工序修改预览' : '编辑工序'} open={Boolean(edit)} onClose={() => setEdit(null)} destroyOnHidden>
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
    </Drawer>
    <Drawer title="对话修改" open={instructionOpen} onClose={() => setInstructionOpen(false)} destroyOnHidden>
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
    </Drawer>
  </>;
}

function Workbench({ task, api, refresh, can }) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState(null);
  const [evidence, setEvidence] = useState(false);
  const nodes = task.nodes ?? [];
  const currentNode = task.currentNodeKey ?? task.nodeKey;
  const currentIndex = Math.max(0, nodes.findIndex(node => node.key === currentNode));
  const active = selected ?? currentNode;
  const id = task.id ?? task.taskId;
  const node = useResource(active ? endpoints.taskNode(id, active) : null, api);
  const history = useResource(evidence ? endpoints.taskDiagnostics(id) : null, api);
  const taskOptions = useResource(endpoints.tasks, api);
  const allowed = task.allowedActions;
  const canOperate = can('task.operate', 'task.write') && (!allowed || allowed.some(action => ['task.operate', 'task.write'].includes(action)));
  const canSend = can('task.send') && (!allowed || allowed.includes('task.send'));
  return <>
    <PageCard title={`${task.id ?? task.taskId} · ${task.part ?? task.partName ?? ''}`}
      actions={<><StateTag value={task.status} />
        <Select aria-label="切换任务" value={task.id ?? task.taskId} className="business-task-picker"
          options={listOf(taskOptions).map(item => ({ value: item.id ?? item.taskId, label: item.id ?? item.taskId }))}
          onChange={value => navigate(`/tasks/${segment(value)}`)} />
        <Button href="#agent-conversation">智能体对话</Button>
        <Button onClick={() => setEvidence(true)}>查看依据与运行记录</Button></>}>
      <Descriptions size="small" column={{ xs: 1, sm: 2, xl: 4 }} items={[
        { key: 'code', label: '零件编号', children: task.code },
        { key: 'scene', label: '装配场景', children: task.scene },
        { key: 'version', label: '工作流', children: `${task.workflow ?? ''} ${task.workflowVersion ?? ''}` },
        { key: 'owner', label: '创建人', children: task.owner },
      ]} />
      {!!nodes.length && <Steps className="business-flow" size="small" current={nodes.findIndex(item => item.key === active)}
        onChange={index => setSelected(nodes[index].key)} items={nodes.map((item, index) => ({
          title: item.label, disabled: task.status !== 'COMPLETED' && index > currentIndex,
          status: index < currentIndex || task.status === 'COMPLETED' ? 'finish' : index > currentIndex ? 'wait' : 'process',
        }))} />}
    </PageCard>
    {active && <Resource resource={node}>{result =>
      <PageCard title={result.label ?? task.currentNode} actions={selected && selected !== currentNode && <Tag>历史节点</Tag>}>
        <NodeActions key={`${active}-${task.revision}`} task={{ ...task, stage: task.stage ?? currentIndex }}
          node={{ key: active, ...result }} api={api} editable={canOperate} canSend={canSend}
          onUpdate={() => { setSelected(null); refresh(); node.refresh(); }} />
      </PageCard>}
    </Resource>}
    <section id="agent-conversation" className="business-form">
      <AgentConversation taskId={id} nodeKey={active} nodeLabel={nodes.find(item => item.key === active)?.label} api={api} />
    </section>
    <Drawer title="依据与运行记录" open={evidence} onClose={() => setEvidence(false)}>
      <Resource resource={history}>{data => <Timeline items={(Array.isArray(data) ? data : data?.items ?? []).map(item => ({
        children: <><strong>{item.title}</strong><p>{item.desc}</p><span className="muted">{item.at} {item.ref}</span></>,
      }))} />}</Resource>
    </Drawer>
  </>;
}

export default function TaskWorkbench() {
  const { taskId } = useParams();
  const { api, can } = useBusiness();
  const task = useResource(endpoints.task(taskId), api);
  return <><Link className="business-back" to="/tasks">返回工艺任务</Link>
    <Resource resource={task}>{data => <Workbench key={taskId} task={data} api={api} can={can} refresh={task.refresh} />}</Resource>
  </>;
}

