import { useState } from 'react';
import { Alert, Button, Descriptions, Space, Tag } from 'antd';
import Modal from '../shared/ViewportModal';
import { AGENT_ENVIRONMENTS, AGENT_KINDS, CAD_ANALYSIS_AGENT, INTAKE_AGENT, INTAKE_CAPABILITIES, INTAKE_CATALOGS, PROCESS_AGENT, intakeCapabilities, isAgentConnection } from '../../api/agentConfig';
import { endpoints } from '../../api/endpoints';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, listOf, PageCard, Resource, useCommand, useResource } from '../shared/business';

const optionsFor = labels => Object.entries(labels).map(([value, label]) => ({ value, label }));

export default function AgentSettings({ api, editable }) {
  const agents = useResource(endpoints.agentConfigs, api);
  const connections = useResource(endpoints.connections, api);
  const intake = useResource(endpoints.intakeAgent, api);
  const cadAssistant = useResource(endpoints.cadAnalysisAgent, api);
  const [editing, setEditing] = useState(null);
  const [editingIntake, setEditingIntake] = useState(false);
  const [editingCadAssistant, setEditingCadAssistant] = useState(false);
  const { run, busy } = useCommand();

  const rows = listOf(agents);
  const availableConnections = listOf(connections).filter(isAgentConnection);
  const binding = intake.data;
  const intakeOptions = rows.filter(item => item.enabled && item.kind === INTAKE_AGENT)
    .map(item => ({ value: item.id, label: `${item.name} · ${item.version}` }));
  const cadOptions = rows.filter(item => item.enabled && item.kind === CAD_ANALYSIS_AGENT)
    .map(item => ({ value: item.id, label: `${item.name} · ${item.version}` }));
  const definition = [
    fieldDef('名称', 'name'),
    fieldDef('业务类型', 'kind', { options: optionsFor(AGENT_KINDS) }),
    fieldDef('运行环境', 'environment', { options: optionsFor(AGENT_ENVIRONMENTS) }),
    fieldDef('智能体平台连接', 'connectionKey', { options: availableConnections.map(item => ({
      value: item.key, label: item.endpoint ? item.name : `${item.name}（待填写服务地址）`,
    })) }),
    fieldDef('上游智能体定义 ID（definitionId）', 'definitionId'),
    fieldDef('配置版本', 'version'),
    fieldDef('启用状态', 'status', { options: [{ value: 'enabled', label: '启用' }, { value: 'disabled', label: '停用' }] }),
  ];

  return <div className="agent-settings">
    <Alert type="info" showIcon message="智能体定义由管理员配置。会话标识由后端按任务和节点管理，连接凭据由服务端管理。"
      description="本地开发模式可连接已配置的智能体平台。智能录入和三维模型解析使用下方绑定的配置。"
      className="business-filters" />
    <Resource resource={agents}>{() => <PageCard title="智能体定义" actions={editable &&
      <Button type="primary" onClick={() => setEditing({ kind: PROCESS_AGENT, environment: 'dev',
        connectionKey: availableConnections[0]?.key, version: '1', status: 'disabled' })}>新建智能体配置</Button>}>
      <DataTable rows={rows} columns={[
        ...fields(['名称', 'name'], ['业务类型', 'kind', value => AGENT_KINDS[value] ?? value],
          ['运行环境', 'environment', value => AGENT_ENVIRONMENTS[value] ?? value],
          ['连接', 'connectionKey', value => availableConnections.find(item => item.key === value)?.name ?? value],
          ['定义 ID', 'definitionId', value => value || '待填写'], ['配置版本', 'version'],
          ['状态', 'enabled', value => <Tag color={value ? 'green' : undefined}>{value ? '启用' : '停用'}</Tag>]),
        ...(editable ? [{ title: '操作', render: (_, row) =>
          <Button type="link" onClick={() => setEditing({ ...row, status: row.enabled ? 'enabled' : 'disabled' })}>编辑</Button>,
        }] : []),
      ]} />
    </PageCard>}</Resource>
    <Resource resource={cadAssistant}>{binding => <PageCard title="解析助手绑定" actions={editable &&
      <Button onClick={() => setEditingCadAssistant(true)}>配置解析助手</Button>}>
      <Descriptions column={1} size="small" items={[
        { key: 'agent', label: '三维模型解析', children: rows.find(item => item.id === binding.agentConfigId)?.name ?? '未绑定' },
      ]} />
    </PageCard>}</Resource>
    <Resource resource={intake}>{() => <PageCard title="智能录入绑定" actions={editable &&
      <Button onClick={() => setEditingIntake(true)}>配置智能录入</Button>}>
      <Descriptions column={1} size="small" items={[
        { key: 'agent', label: '录入智能体', children: rows.find(item => item.id === binding.agentConfigId)?.name ?? '未绑定' },
        { key: 'catalogs', label: '允许接入的业务库', children: binding.catalogs?.map(key => INTAKE_CATALOGS[key] ?? key).join('、') || '—' },
      ]} />
      {binding.catalogs?.length > 0 && <DataTable size="small" rows={binding.catalogs.map(area => ({ area, capabilities: intakeCapabilities(binding, area) }))}
        rowKey="area" columns={fields(['业务库', 'area', area => INTAKE_CATALOGS[area]],
          ['已授权能力', 'capabilities', values => values.length
            ? <Space wrap>{values.map(value => <Tag key={value}>{INTAKE_CAPABILITIES[value]}</Tag>)}</Space> : '—'])} />}
    </PageCard>}</Resource>
    <Modal title={editing?.id ? '编辑智能体配置' : '新建智能体配置'} open={Boolean(editing)} onCancel={() => setEditing(null)}
      footer={null} destroyOnHidden width={560}>
      {editing && <RecordForm definition={definition} initialValues={editing} busy={busy}
        onSave={({ status, ...values }) => run(async () => {
          await api(endpoints.saveAgentConfig(editing.id), { data: { ...values, enabled: status === 'enabled' } });
          setEditing(null);
          agents.refresh();
        }, '智能体配置已保存')} />}
    </Modal>
    <Modal title="配置智能录入" open={editingIntake} onCancel={() => setEditingIntake(false)} footer={null} destroyOnHidden width={640}>
      {editingIntake && <RecordForm initialValues={{
        ...binding, agentConfigId: binding.agentConfigId ?? '',
        ...Object.fromEntries(Object.keys(INTAKE_CATALOGS).map(area => [area,
          binding.catalogs?.includes(area) ? intakeCapabilities(binding, area) : ['search', 'count', 'create']])),
      }} busy={busy}
        definition={[
          fieldDef('录入智能体', 'agentConfigId', { required: false, options: [{ value: '', label: '解除绑定' }, ...intakeOptions] }),
          fieldDef('可接入业务库', 'catalogs', { required: false, multiple: true, options: optionsFor(INTAKE_CATALOGS) }),
          ...Object.entries(INTAKE_CATALOGS).map(([area, label]) =>
            fieldDef(`${label}能力`, area, { required: false, multiple: true, options: optionsFor(INTAKE_CAPABILITIES) })),
        ]} onSave={values => run(async () => {
          const catalogs = values.catalogs ?? [];
          const capabilities = Object.fromEntries(catalogs.map(area => [area, values[area] ?? []]));
          await api(endpoints.saveIntakeAgent, { data: { agentConfigId: values.agentConfigId || null, catalogs, capabilities } });
          setEditingIntake(false);
          intake.refresh();
        }, '智能录入绑定已保存')} />}
    </Modal>
    <Modal title="配置解析助手" open={editingCadAssistant} onCancel={() => setEditingCadAssistant(false)} footer={null} destroyOnHidden width={480}>
      {editingCadAssistant && <RecordForm initialValues={{ agentConfigId: cadAssistant.data?.agentConfigId ?? '' }} busy={busy}
        definition={[fieldDef('解析助手', 'agentConfigId', { required: false,
          options: [{ value: '', label: '解除绑定' }, ...cadOptions] })]}
        onSave={values => run(async () => {
          await api(endpoints.saveCadAnalysisAgent, { data: { agentConfigId: values.agentConfigId || null } });
          setEditingCadAssistant(false);
          cadAssistant.refresh();
        }, '解析助手绑定已保存')} />}
    </Modal>
  </div>;
}

