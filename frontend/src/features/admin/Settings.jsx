import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Descriptions, Drawer, Space, Tabs, Tag } from 'antd';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import AgentSettings from './AgentSettings';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

function Accounts({ api, editable }) {
  const users = useResource(endpoints.users, api);
  const roles = useResource(endpoints.roles, api);
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  return <>
    <Resource resource={users}>{() => <PageCard title="用户账号">
      <DataTable rows={listOf(users)} columns={[
        ...fields(['姓名', 'name'], ['账号', 'account'], ['角色', 'role'], ['访问范围', 'scope'], ['状态', 'status', value => <StateTag value={value} />]),
        ...(editable ? [{ title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>调整角色</Button> }] : []),
      ]} />
    </PageCard>}</Resource>
    <Resource resource={roles}>{() => <PageCard title="角色授权">
      <DataTable rows={listOf(roles)} rowKey="key" columns={fields(['角色', 'name'], ['授权操作', 'actions', value => (
        <Space wrap>{value?.map(action => <Tag key={action}>{action}</Tag>)}</Space>
      )])} />
    </PageCard>}</Resource>
    <Drawer title="调整账号角色" open={Boolean(selected)} onClose={() => setSelected(null)} width="min(378px, 100vw)" destroyOnHidden>
      {selected && <RecordForm busy={busy} initialValues={{ role: listOf(roles).find(item => item.name === selected.role)?.key ?? selected.role }}
        definition={[fieldDef('角色', 'role', { options: listOf(roles).map(item => ({ value: item.key, label: item.name })) })]} onSave={values => run(async () => {
          await api(endpoints.updateRole(selected.id), { data: { roleId: values.role } });
          setSelected(null);
          users.refresh();
        }, '角色已保存')} />}
    </Drawer>
  </>;
}

function Integrations({ api, editable }) {
  const connections = useResource(endpoints.connections, api);
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  return <Resource resource={connections}>{() => <>
    <PageCard title="厂内接口连接">
      <DataTable rows={listOf(connections)} rowKey="key" columns={[
        ...fields(['连接名称', 'name'], ['接口类型', 'type'], ['凭据状态', 'auth'],
          ['连接状态', 'status', value => <StateTag value={value} />], ['检查时间', 'checkedAt']),
        { title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>查看连接</Button> },
      ]} />
    </PageCard>
    <Drawer title={selected?.name ?? '连接配置'} open={Boolean(selected)} onClose={() => setSelected(null)}
      width="min(378px, 100vw)" destroyOnHidden>
      {selected && (editable ? <RecordForm initialValues={selected} busy={busy} definition={[
        fieldDef('连接名称', 'name'),
        fieldDef(selected.protocol === 'AGENT_API' ? '智能体平台基础地址' : '端点地址', 'endpoint',
          selected.protocol === 'AGENT_API' ? { required: !selected.defaultEndpoint, placeholder: selected.defaultEndpoint } : {}),
      ]} onSave={values => run(async () => {
        await api(endpoints.updateConnection(selected.key), { data: values });
        setSelected(null);
        connections.refresh();
      }, '连接配置已保存')}>
        {selected.defaultEndpoint && <p className="muted">地址留空时使用服务端已配置的智能体平台地址。凭据由服务端管理。</p>}
      </RecordForm> : <Descriptions column={1} items={[
        { key: 'type', label: '接口类型', children: selected.type }, { key: 'status', label: '连接状态', children: selected.status },
      ]} />)}
    </Drawer>
  </>}</Resource>;
}

function Mappings({ api, editable }) {
  const mappings = useResource(endpoints.mappings, api);
  const [selected, setSelected] = useState(null);
  const { run, busy } = useCommand();
  return <Resource resource={mappings}>{() => <>
    <PageCard title="字段映射"><DataTable rows={listOf(mappings)} rowKey="key" columns={[
      ...fields(['映射名称', 'name'], ['方向', 'direction'], ['字段数量', 'rows', value => value?.length ?? 0]),
      { title: '操作', render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>查看映射</Button> },
    ]} /></PageCard>
    <Drawer title={selected?.name ?? '字段映射'} open={Boolean(selected)} onClose={() => setSelected(null)}
      width="min(570px, 100vw)" destroyOnHidden>
      {selected && <>
        <DataTable rowKey="source" rows={selected.rows ?? []} columns={fields(['来源字段', 'source'], ['目标字段', 'target'],
          ['类型', 'type'], ['单位', 'unit'], ['必填', 'required', value => value ? '是' : '否'])} />
        {editable && <div className="business-form"><RecordForm
          initialValues={{ rows: JSON.stringify(selected.rows ?? [], null, 2) }} busy={busy} definition={[
            fieldDef('映射规则（JSON）', 'rows', { multiline: true }),
          ]} onSave={values => run(async () => {
            const rows = JSON.parse(values.rows);
            if (!Array.isArray(rows) || rows.some(row => !row?.source || !row.target || !row.type)) throw new Error('每项映射必须包含来源、目标和类型');
            await api(endpoints.updateMapping(selected.key), { data: { rows } });
            setSelected(null);
            mappings.refresh();
          }, '字段映射已保存')} /></div>}
      </>}
    </Drawer>
  </>}</Resource>;
}

export default function Settings() {
  const { api, can } = useBusiness();
  const location = useLocation();
  const navigate = useNavigate();
  const props = { api, editable: can('settings.write') };
  const section = new URLSearchParams(location.search).get('section');
  const activeKey = location.pathname === '/settings/agents' ? 'agents' : ['connections', 'mappings'].includes(section) ? section : 'users';
  return <Tabs activeKey={activeKey} onChange={key => navigate(key === 'agents' ? '/settings/agents'
    : key === 'users' ? '/settings' : `/settings?section=${key}`)} items={[
    { key: 'users', label: '用户与权限', children: <Accounts {...props} /> },
    { key: 'connections', label: '接口连接', children: <Integrations {...props} /> },
    { key: 'mappings', label: '字段映射', children: <Mappings {...props} /> },
    { key: 'agents', label: '智能体配置', children: <AgentSettings {...props} /> },
  ]} />;
}

