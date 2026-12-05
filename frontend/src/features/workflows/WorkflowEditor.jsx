import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { Alert, Button, Descriptions, Empty, Form, Input, Select, Space, Switch, Tag } from 'antd';
import Modal from '../shared/ViewportModal';
import { Link, useParams } from 'react-router-dom';
import { AGENT_ENVIRONMENTS, PROCESS_AGENT } from '../../api/agentConfig';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

const EXECUTORS = ['SYSTEM', 'AI', 'TOOL', 'HUMAN'];
const VIEWS = ['features', 'routeProposal', 'routeReview', 'operations', 'parameters', 'parametersAndInspection', 'finalReview'];
const CAD_GEOMETRY_POLICIES = [
  { value: 'OPTIONAL', label: '允许选择结构化或三维试验' },
  { value: 'REQUIRED', label: '工序级三维必需' },
  { value: 'STRUCTURED_ONLY', label: '仅结构化试验' },
];

function Editor({ version, versionId, api, can, refresh }) {
  const nodes = version.nodes ?? [];
  const [editing, setEditing] = useState(null);
  const [remove, setRemove] = useState(null);
  const [trial, setTrial] = useState(null);
  const [publish, setPublish] = useState(false);
  const { run, busy } = useCommand();
  const tools = useResource(endpoints.records('tools'), api);
  const skills = useResource(endpoints.records('skills'), api);
  const agents = useResource(endpoints.availableAgents(PROCESS_AGENT), api);
  const agentOptions = listOf(agents).map(agent => ({
    value: agent.id, label: `${agent.name} · ${agent.version} · ${AGENT_ENVIRONMENTS[agent.environment] ?? agent.environment}`,
  }));
  const writable = version.status === 'DRAFT' && can('workflow.edit');
  const creating = Boolean(editing?.isNew);
  const closeNode = () => setEditing(null);
  function save(values) {
    run(async () => {
      const output = JSON.parse(values.outputSchema);
      if (!output || Array.isArray(output) || typeof output !== 'object') throw new Error('输出定义须为 JSON 对象');
      const transitions = JSON.parse(values.transitions || '[]');
      if (!Array.isArray(transitions) || transitions.some(edge => !edge?.to)) throw new Error('流转定义须包含目标节点');
      const out = { ...values, transitions,
        agentConfigId: values.executor === 'AI' ? values.agentConfigId ?? null : null,
        inputRefs: (values.inputRefs ?? '').split(',').map(value => value.trim()).filter(Boolean) };
      if (editing.isNew && nodes.some(node => node.key === out.key)) throw new Error('节点键已存在');
      await api(endpoints.saveWorkflowVersion(versionId), { data: { nodes: editing.isNew ? [...nodes, out] : nodes.map(node => node.key === out.key ? out : node) } });
      setEditing(null);
      refresh();
    }, '节点已保存');
  }

  function move(index, offset) {
    const updated = [...nodes];
    [updated[index + offset], updated[index]] = [updated[index], updated[index + offset]];
    run(async () => {
      await api(endpoints.saveWorkflowVersion(versionId), { data: { nodes: updated } });
      refresh();
    }, '节点顺序已更新');
  }

  const columns = fields(['节点', 'label'], ['节点键', 'key'], ['执行方', 'executor'],
    ['产物视图', 'viewKey'], ['节点智能体', 'agentConfigId', value => agentOptions.find(item => item.value === value)?.label ?? value ?? '—'],
    ['确认点', 'confirmPoint', value => value ? <Tag color="blue">人工确认</Tag> : '—']);
  return <>
    <PageCard title={`工作流版本 ${version.version ?? ''}`} actions={<>
      <StateTag value={version.status} />
      <Button loading={busy} onClick={() => run(async () => setTrial(await api(endpoints.workflowTrial(versionId), { data: {} })))}>模拟试跑</Button>
      {writable && can('workflow.publish') && <Button type="primary" onClick={() => setPublish(true)}>发布版本</Button>}
    </>}>
      {version.status === 'PUBLISHED' && <Alert showIcon type="info" message="已发布版本只读。通过版本列表创建草稿后编辑。" />}
      <Space wrap>
        <span>任务主会话智能体</span>
        {writable ? <Select aria-label="任务主会话智能体" style={{ minWidth: 220 }} placeholder="选择工艺推理智能体"
          allowClear value={version.taskAgentId ?? undefined} options={agentOptions} loading={agents.loading}
          disabled={busy || Boolean(agents.error)} onChange={value => run(async () => {
            await api(endpoints.saveWorkflowVersion(versionId), { data: { taskAgentId: value ?? null } });
            refresh();
          }, '主会话绑定已保存')} />
          : <span>{agentOptions.find(item => item.value === version.taskAgentId)?.label ?? version.taskAgentId ?? '未绑定'}</span>}
        {agents.error && <span className="muted">{agents.error.message}</span>}
      </Space>
      <Space wrap style={{ marginTop: 12 }}>
        <span>CAD 工序几何</span>
        {writable ? <Select aria-label="CAD 工序几何" style={{ minWidth: 220 }}
          value={version.inferenceExecution?.geometryPolicy ?? 'OPTIONAL'} options={CAD_GEOMETRY_POLICIES}
          disabled={busy} onChange={geometryPolicy => run(async () => {
            await api(endpoints.saveWorkflowVersion(versionId), { data: { inferenceExecution: { geometryPolicy } } });
            refresh();
          }, 'CAD 执行配置已保存')} />
          : <span>{CAD_GEOMETRY_POLICIES.find(row => row.value === (version.inferenceExecution?.geometryPolicy ?? 'OPTIONAL'))?.label}</span>}
      </Space>
    </PageCard>
    <PageCard title="节点顺序与配置" actions={writable && <Button type="primary" onClick={() => setEditing({
      isNew: true, executor: 'HUMAN', viewKey: 'features', outputSchema: '{}', transitions: [],
    })}>添加节点</Button>}>
      <DataTable rows={nodes} rowKey="key" pagination={false} columns={[...columns, {
        title: '操作', render: (_, node, index) => <Space>
          <Button type="link" onClick={() => setEditing(node)}>{writable ? '编辑' : '查看'}</Button>
          {writable && <><Button type="link" disabled={busy || index === 0} onClick={() => move(index, -1)}>上移</Button>
            <Button type="link" disabled={busy || index === nodes.length - 1} onClick={() => move(index, 1)}>下移</Button>
            <Button type="link" danger onClick={() => setRemove(node)}>移除</Button></>}
        </Space>,
      }]} />
    </PageCard>
    <Modal title={creating ? '添加节点' : writable ? '节点配置' : '查看节点配置'} open={Boolean(editing)}
      onCancel={closeNode} footer={null} width={creating ? 640 : 550} destroyOnHidden>
      {editing && <Form layout="vertical" disabled={!writable} onFinish={save} initialValues={{
        ...editing, inputRefs: editing.inputRefs?.join(', '),
        outputSchema: typeof editing.outputSchema === 'string' ? editing.outputSchema : JSON.stringify(editing.outputSchema ?? {}, null, 2),
        transitions: JSON.stringify(editing.transitions ?? [], null, 2),
      }}>
        <Form.Item label="节点键" name="key" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]*$/ }]}><Input readOnly={!editing.isNew} /></Form.Item>
        <Form.Item label="节点名称" name="label" rules={[{ required: true }]}><Input /></Form.Item>
        <Form.Item label="执行方式" name="executor" rules={[{ required: true }]}>
          <Select options={EXECUTORS.map(value => ({ value }))} />
        </Form.Item>
        <Form.Item noStyle dependencies={['executor']}>
          {({ getFieldValue }) => getFieldValue('executor') === 'AI' && (
            <Form.Item label="节点智能体" name="agentConfigId" extra="可为此节点选择专用工艺推理智能体。">
              <Select aria-label="节点智能体" allowClear options={agentOptions} loading={agents.loading}
                disabled={Boolean(agents.error) || !writable} />
            </Form.Item>
          )}
        </Form.Item>
        <Form.Item label="成果视图" name="viewKey" rules={[{ required: true }]}>
          <Select options={VIEWS.map(value => ({ value }))} />
        </Form.Item>
        <Form.Item label="输入引用（逗号分隔）" name="inputRefs"><Input /></Form.Item>
        <Form.Item label="工具" name="toolIds">
          <Select mode="multiple" options={listOf(tools).map(item => ({ value: item.id, label: item.name }))} />
        </Form.Item>
        <Form.Item label="技能" name="skillIds">
          <Select mode="multiple" options={listOf(skills).map(item => ({ value: item.id, label: item.name }))} />
        </Form.Item>
        <Form.Item label="可查询的业务库" name="allowedCatalogs">
          <Select mode="multiple" options={['knowledge', 'rules', 'resources'].map(value => ({ value }))} />
        </Form.Item>
        <Form.Item label="人工确认点" name="confirmPoint" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item label="输出结构（JSON）" name="outputSchema" rules={[{ required: true }]}><Input.TextArea rows={5} /></Form.Item>
        <Form.Item label="流转分支（JSON）" name="transitions"><Input.TextArea rows={5} /></Form.Item>
        {writable && <Button type="primary" htmlType="submit" loading={busy}>保存节点</Button>}
      </Form>}
    </Modal>
    <Modal title="发布工作流版本" open={publish} onCancel={() => setPublish(false)} confirmLoading={busy} onOk={() => run(async () => {
      await api(endpoints.publishWorkflow(versionId), { data: {} });
      setPublish(false);
      refresh();
    }, '版本已发布')}>发布后可被工艺任务引用，节点配置将锁定。</Modal>
    <Modal title="移除节点" open={Boolean(remove)} onCancel={() => setRemove(null)} confirmLoading={busy} onOk={() => run(async () => {
      await api(endpoints.saveWorkflowVersion(versionId), { data: { nodes: nodes.filter(node => node.key !== remove.key).map(node => ({
        ...node, transitions: node.transitions?.filter(edge => edge.to !== remove.key),
      })) } });
      setRemove(null);
      refresh();
    }, '节点已移除')}>移除 {remove?.label}，并清理指向该节点的分支。</Modal>
    <Modal title="模拟试跑结果" open={Boolean(trial)} onCancel={() => setTrial(null)} footer={null}>
      {trial ? <Descriptions column={1} items={[
        { key: 'status', label: '状态', children: <StateTag value={trial.status} /> },
        { key: 'result', label: '结果', children: trial.message },
      ]} /> : <Empty />}
    </Modal>
  </>;
}

export default function WorkflowEditor() {
  const { versionId } = useParams();
  const { api, can } = useBusiness();
  const version = useResource(endpoints.workflowVersion(versionId), api);
  return <><Link className="business-back" to="/workflows">返回工作流管理</Link>
    <Resource resource={version}>{data => <Editor version={data} versionId={versionId} api={api} can={can} refresh={version.refresh} />}</Resource>
  </>;
}

