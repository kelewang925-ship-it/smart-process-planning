import { useState } from 'react';
import { Button, Form, Space, Tag, Tree } from 'antd';
import { endpoints } from '../../api/endpoints';
import { permissions } from '../../api/permissions';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import Modal from '../shared/ViewportModal';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, useCommand, useResource } from '../shared/business';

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
  const { run, busy } = useCommand();
  const roleOptions = listOf(roles).map(item => ({ value: item.key, label: item.name }));
  const roleField = fieldDef('角色', 'roleId', { options: roleOptions });
  const isRole = editor?.kind === 'role';
  const row = editor?.row;
  const title = isRole ? row ? '编辑角色权限' : '创建角色' : row ? '调整账号角色' : '创建用户';
  const statusAction = statusUser?.status === '启用' ? '停用' : '启用';
  return <>
    <Resource resource={users}>{() => <PageCard title="用户账号" actions={editable &&
      <Button type="primary" disabled={!roleOptions.length} onClick={() => setEditor({ kind: 'user' })}>创建用户</Button>}>
      <DataTable rows={listOf(users)} columns={[
        ...fields(['姓名', 'name'], ['账号', 'account'], ['角色', 'role'], ['访问范围', 'scope'], ['状态', 'status', value => <StateTag value={value} />]),
        ...(editable ? [{ title: '操作', render: (_, user) => <Space wrap>
          <Button type="link" disabled={!roleOptions.length}
            onClick={() => setEditor({ kind: 'user', row: user })}>调整角色</Button>
          <Button type="link" danger={user.status === '启用'} onClick={() => setStatusUser(user)}>
            {user.status === '启用' ? '停用' : '启用'}
          </Button>
        </Space> }] : []),
      ]} />
    </PageCard>}</Resource>
    <Resource resource={roles}>{() => <PageCard title="角色授权" actions={editable &&
      <Button type="primary" onClick={() => setEditor({ kind: 'role' })}>创建角色</Button>}>
      <DataTable rows={listOf(roles)} rowKey="key" columns={[
        ...fields(['角色', 'name'], ['权限', 'actions', value => <Space wrap>
          {value?.map(action => <Tag key={action} title={action}>{permissions[action] ?? action}</Tag>)}
        </Space>]),
        ...(editable ? [{ title: '操作', render: (_, role) => <Button type="link"
          onClick={() => setEditor({ kind: 'role', row: role })}>编辑权限</Button> }] : []),
      ]} />
    </PageCard>}</Resource>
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
