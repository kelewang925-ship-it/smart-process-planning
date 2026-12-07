import { useState } from 'react';
import { Button, Form, Space, Tag, Tree } from 'antd';
import { endpoints } from '../../api/endpoints';
import { permissions } from '../../api/permissions';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import Modal from '../shared/ViewportModal';
import { DataTable, PageCard, Resource, StateTag, listOf, useCommand, useResource } from '../shared/business';

const permissionGroups = {
  task: '工艺任务', workflow: '工作流', knowledge: '知识库', rule: '规则库',
  resource: '资源台账', 'master-data': '工艺基础数据', feature: '加工特征治理', instance: '工艺实例库',
  tool: '工具管理', skill: '技能管理', scene: '工艺场景', settings: '系统管理',
};
const permissionTree = Object.entries(permissionGroups).map(([group, title]) => ({
  title,
  key: group,
  children: Object.entries(permissions).filter(([action]) => action.startsWith(`${group}.`))
    .map(([key, title]) => ({ key, title })),
}));

function PermissionTree({ value = [], onChange, id }) {
  return <Tree id={id} aria-label="角色权限" treeData={permissionTree} checkedKeys={value}
    checkable selectable={false} virtual={false}
    onCheck={keys => onChange(keys.filter(key => Object.hasOwn(permissions, key)))} />;
}

export default function Accounts({ api, editable, refreshIdentity }) {
  const users = useResource(endpoints.users, api);
  const roles = useResource(endpoints.roles, api);
  const [editor, setEditor] = useState(null);
  const [statusUser, setStatusUser] = useState(null);
  const [expandedRoles, setExpandedRoles] = useState(() => new Set());
  const { run, busy } = useCommand();
  const toggleRole = key => setExpandedRoles(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const roleOptions = listOf(roles).map(item => ({ value: item.key, label: item.name }));
  const roleField = fieldDef('角色', 'roleId', { options: roleOptions });
  const isRole = editor?.kind === 'role';
  const row = editor?.row;
  const title = isRole ? row ? '编辑角色权限' : '创建角色' : row ? '调整账号角色' : '创建用户';
  const statusAction = statusUser?.status === '启用' ? '停用' : '启用';
  return <>
    <div className="accounts-columns">
      <Resource resource={users}>{() => <PageCard title="用户账号" actions={editable &&
        <Button type="primary" disabled={!roleOptions.length} onClick={() => setEditor({ kind: 'user' })}>创建用户</Button>}>
        <DataTable rows={listOf(users)} size="small" tableLayout="fixed" scroll={{}} columns={[
          { title: '用户', dataIndex: 'name', width: 152, render: (value, user) => <div className="accounts-user-cell">
            <strong>{value ?? '—'}</strong>
            <span className="accounts-user-scope accounts-mono">{user.account ?? '—'}</span>
          </div> },
          { title: '角色', dataIndex: 'role', render: (value, user) => <div className="accounts-role-cell">
            <strong>{value ?? '未分配'}</strong>
            <span className="accounts-role-count">{user.scope ?? '未限定范围'}</span>
          </div> },
          { title: '状态', dataIndex: 'status', width: 64, render: value => <StateTag value={value} /> },
          ...(editable ? [{ title: '操作', width: 124, render: (_, user) => <Space size={6} wrap={false}>
            <Button type="link" size="small" disabled={!roleOptions.length}
              onClick={() => setEditor({ kind: 'user', row: user })}>调整角色</Button>
            <Button type="link" size="small" danger={user.status === '启用'} onClick={() => setStatusUser(user)}>
              {user.status === '启用' ? '停用' : '启用'}
            </Button>
          </Space> }] : []),
        ]} />
      </PageCard>}</Resource>
      <Resource resource={roles}>{() => <PageCard title="角色授权" actions={editable &&
        <Button type="primary" onClick={() => setEditor({ kind: 'role' })}>创建角色</Button>}>
        <DataTable rows={listOf(roles)} rowKey="key" size="small" tableLayout="fixed" scroll={{}} columns={[
          { title: '角色', dataIndex: 'name', width: 148, render: (value, role) => <div className="accounts-role-cell">
            <strong>{value ?? '—'}</strong>
            <span className="accounts-role-count">{role.actions?.length ?? 0} 项权限</span>
          </div> },
          { title: '权限', dataIndex: 'actions', render: (value, role) => {
            const actions = value ?? [];
            const open = expandedRoles.has(role.key);
            // 收起时最多 6 项；只剩 1 项时直接展示，避免出现「还有 1 项」这种多余的一次点击。
            const preview = actions.length === 7 ? 7 : 6;
            const shown = open ? actions : actions.slice(0, preview);
            const hidden = actions.length - shown.length;
            return <div className="accounts-permissions">
              {shown.map(action => <Tag key={action} title={action}>{permissions[action] ?? action}</Tag>)}
              {!actions.length && <span className="accounts-empty">未授权</span>}
              {hidden > 0 && <Button type="link" size="small" onClick={() => toggleRole(role.key)}>还有 {hidden} 项</Button>}
              {open && actions.length > preview && <Button type="link" size="small" onClick={() => toggleRole(role.key)}>收起</Button>}
            </div>;
          } },
          ...(editable ? [{ title: '操作', width: 84, render: (_, role) => <Button type="link" size="small"
            onClick={() => setEditor({ kind: 'role', row: role })}>编辑权限</Button> }] : []),
        ]} />
      </PageCard>}</Resource>
    </div>
    <Modal title={title} open={Boolean(editor)} onCancel={() => setEditor(null)} width={540} footer={null} destroyOnHidden>
      {editor && <RecordForm busy={busy} initialValues={row} definition={isRole ? [
        fieldDef('角色名称', 'name'),
      ] : row ? [roleField] : [fieldDef('姓名', 'name'), fieldDef('账号', 'account'), roleField]}
      onSave={values => run(async () => {
        const endpoint = isRole ? endpoints.saveRole(row?.key) : row ? endpoints.updateRole(row.id) : endpoints.createUser;
        await api(endpoint, { data: isRole ? { ...values, actions: values.actions ?? [] } : values });
        setEditor(null);
        users.refresh();
        roles.refresh();
        refreshIdentity?.();
      }, '账号与授权已保存')}>
        {isRole && <Form.Item name="actions" label="角色权限"><PermissionTree /></Form.Item>}
      </RecordForm>}
    </Modal>
    <Modal title={`${statusAction}账号`} open={Boolean(statusUser)} onCancel={() => setStatusUser(null)}
      okText={statusAction} okButtonProps={{ danger: statusAction === '停用' }} confirmLoading={busy}
      onOk={() => run(async () => {
        await api(endpoints.updateUserStatus(statusUser.id), { data: { status: statusAction } });
        setStatusUser(null);
        users.refresh();
        refreshIdentity?.();
      }, '账号状态已更新')}>
      {statusUser && <p>确认{statusAction}账号 {statusUser.account || statusUser.name}？</p>}
    </Modal>
  </>;
}
