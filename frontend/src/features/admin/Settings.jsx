import { endpoints } from '../../api/endpoints';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Descriptions, Space, Tabs, Tag } from 'antd';
import Modal from '../shared/ViewportModal';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import AgentSettings from './AgentSettings';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, useBusiness, useCommand, useResource } from '../shared/business';

import AlgorithmSettings from './AlgorithmSettings';
import Accounts from './Accounts';
import PmiSymbols from './PmiSymbols';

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
    <Modal footer={null} title={selected?.name ?? '连接配置'} open={Boolean(selected)} onCancel={() => setSelected(null)}
      width={378} destroyOnHidden>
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
    </Modal>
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
    <Modal footer={null} title={selected?.name ?? '字段映射'} open={Boolean(selected)} onCancel={() => setSelected(null)}
      width={570} destroyOnHidden>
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
    </Modal>
  </>}</Resource>;
}

export default function Settings() {
  const { api, can, refreshIdentity } = useBusiness();
  const location = useLocation();
  const navigate = useNavigate();
  const props = { api, editable: can('settings.write') };
  const section = new URLSearchParams(location.search).get('section');
  const activeKey = location.pathname === '/settings/agents' ? 'agents'
    : ['connections', 'mappings', 'algorithms', 'pmi-symbols'].includes(section) ? section : 'users';
  return <Tabs activeKey={activeKey} onChange={key => navigate(key === 'agents' ? '/settings/agents'
    : key === 'users' ? '/settings' : `/settings?section=${key}`)} items={[
    { key: 'users', label: '用户与权限', children: <Accounts {...props} refreshIdentity={refreshIdentity} /> },
    { key: 'connections', label: '接口连接', children: <Integrations {...props} /> },
    { key: 'mappings', label: '字段映射', children: <Mappings {...props} /> },
    { key: 'algorithms', label: '算法与阈值', children: <AlgorithmSettings {...props} /> },
    { key: 'pmi-symbols', label: '机械加工符号', children: <PmiSymbols {...props} /> },
    { key: 'agents', label: '智能体配置', children: <AgentSettings {...props} /> },
  ]} />;
}

