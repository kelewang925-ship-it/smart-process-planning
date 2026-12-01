import { useState } from 'react';
import { Button, Drawer, Space, Tag } from 'antd';
import { endpoints } from '../../api/endpoints';
import { permissions } from '../../api/permissions';
import RecordForm, { fieldDef } from '../shared/RecordForm';
import { DataTable, fields, listOf, PageCard, Resource, StateTag, useCommand, useResource } from '../shared/business';

const actionOptions = Object.entries(permissions).map(([value, label]) => ({ value, label }));

export default function Accounts({ api, editable, refreshIdentity }) {
  const users = useResource(endpoints.users, api);
  const roles = useResource(endpoints.roles, api);
  const [editor, setEditor] = useState(null);
  const { run, busy } = useCommand();
  const roleOptions = listOf(roles).map(item => ({ value: item.key, label: item.name }));
  const roleField = fieldDef('角色', 'roleId', { options: roleOptions });
  const isRole = editor?.kind === 'role';
  const row = editor?.row;
  const title = isRole ? row ? '编辑角色权限' : '创建角色' : row ? '调整账号角色' : '创建用户';
  return <>
    <Resource resource={users}>{() => <PageCard title="用户账号" actions={editable &&
      <Button type="primary" disabled={!roleOptions.length} onClick={() => setEditor({ kind: 'user' })}>创建用户</Button>}>
      <DataTable rows={listOf(users)} columns={[
        ...fields(['姓名', 'name'], ['账号', 'account'], ['角色', 'role'], ['访问范围', 'scope'], ['状态', 'status', value => <StateTag value={value} />]),
        ...(editable ? [{ title: '操作', render: (_, user) => <Button type="link" disabled={!roleOptions.length}
          onClick={() => setEditor({ kind: 'user', row: user })}>调整角色</Button> }] : []),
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
    <Drawer title={title} open={Boolean(editor)} onClose={() => setEditor(null)} width="min(540px, 100vw)" destroyOnHidden>
      {editor && <RecordForm busy={busy} initialValues={row} definition={isRole ? [
        fieldDef('角色名称', 'name'), fieldDef('角色权限', 'actions', { options: actionOptions, multiple: true, required: false }),
      ] : row ? [roleField] : [fieldDef('姓名', 'name'), fieldDef('账号', 'account'), roleField]}
      onSave={values => run(async () => {
        const endpoint = isRole ? endpoints.saveRole(row?.key) : row ? endpoints.updateRole(row.id) : endpoints.createUser;
        await api(endpoint, { data: isRole ? { ...values, actions: values.actions ?? [] } : values });
        setEditor(null);
        users.refresh();
        roles.refresh();
        refreshIdentity?.();
      }, '账号与授权已保存')} />}
    </Drawer>
  </>;
}
