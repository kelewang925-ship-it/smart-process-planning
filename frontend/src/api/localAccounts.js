import { LocalApiError, newId, requiredRow } from './demoTransport.js';
import { defaultRoles, permissions } from './permissions.js';

const seedUsers = [
  { id: 'U-01', name: '林工', roleId: 'planner', scope: '本人任务', status: '启用' },
  { id: 'U-02', name: '陈工', roleId: 'maintainer', scope: '授权管理范围', status: '启用' },
];
const selectedRole = (roles, user) => roles.find(role => role.key === user.roleId
  || (!user.roleId && role.name === user.role));
const rolesOf = db => db.settings?.roles ?? defaultRoles;
const usersOf = db => db.users ?? seedUsers;

export function localIdentity(db, account = 'planner') {
  const users = usersOf(db);
  const id = { planner: 'U-01', maintainer: 'U-02' }[account] ?? account;
  const user = users.find(item => item.id === id && item.status === '启用');
  if (!user) throw new LocalApiError(401, 'UNAUTHENTICATED', '请选择已启用的本地样例账号');
  const roles = rolesOf(db);
  const role = selectedRole(roles, user);
  return {
    person: { id: user.id, name: user.name, role: role?.key },
    allowedActions: role?.actions ?? [], accessScope: user.scope, simulated: true,
    accounts: users.filter(item => item.status === '启用').map(item => ({
      value: item.id === 'U-01' ? 'planner' : item.id === 'U-02' ? 'maintainer' : item.id,
      label: [item.name, selectedRole(roles, item)?.name].filter(Boolean).join(' · '),
    })),
  };
}

function validatedText(value, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 80) throw new LocalApiError(422, 'INVALID_ACCOUNT_FIELD', `${label}须填写且不超过 80 字符`);
  return text;
}

function checkAdministrator(users, roles) {
  if (!users.some(user => {
    const actions = selectedRole(roles, user)?.actions;
    return user.status === '启用' && actions?.includes('settings.read') && actions.includes('settings.write');
  })) throw new LocalApiError(409, 'LAST_ADMIN', '须保留至少一个可管理权限的启用账号');
}

export function accountsRequest(db, group, key, method, data, action) {
  const roles = rolesOf(db);
  const users = usersOf(db);
  if (group === 'roles') {
    if (method === 'GET') return roles;
    const existing = key && requiredRow(roles, 'key', key);
    const name = validatedText(data.name ?? existing?.name, '角色名称');
    if (roles.some(role => role.key !== key && role.name === name)) {
      throw new LocalApiError(409, 'DUPLICATE_ROLE', '该角色名称已存在');
    }
    if (!Array.isArray(data.actions) || data.actions.some(action => !Object.hasOwn(permissions, action))) {
      throw new LocalApiError(422, 'INVALID_ACTIONS', '包含未知权限，请重新选择');
    }
    const role = { key: key || newId('ROLE'), name, actions: [...new Set(data.actions)] };
    const updated = key ? roles.map(row => row.key === key ? role : row) : [...roles, role];
    checkAdministrator(users, updated.map(row => row.key === key ? { ...row, name: existing.name } : row));
    if (existing) {
      for (const user of users) {
        if (selectedRole(roles, user)?.key === key) Object.assign(user, { roleId: key, role: name });
      }
    }
    db.settings.roles = updated;
    return role;
  }
  const display = row => ({ ...row, roleId: selectedRole(roles, row)?.key, role: selectedRole(roles, row)?.name ?? row.role });
  if (method === 'GET') return users.map(display);
  if (key) {
    const user = requiredRow(users, 'id', key);
    const updated = { ...user };
    if (action === 'status') {
      if (!['启用', '停用'].includes(data?.status)) {
        throw new LocalApiError(422, 'INVALID_ACCOUNT_STATUS', '请选择启用或停用');
      }
      updated.status = data.status;
    } else {
      const role = requiredRow(roles, 'key', data.roleId);
      Object.assign(updated, { roleId: role.key, role: role.name });
    }
    checkAdministrator(users.map(row => row.id === key ? updated : row), roles);
    return display(Object.assign(user, updated));
  }
  const role = requiredRow(roles, 'key', data.roleId);
  const account = validatedText(data.account, '账号');
  if (users.some(row => row.account?.toLowerCase() === account.toLowerCase())) {
    throw new LocalApiError(409, 'DUPLICATE_ACCOUNT', '该账号已存在');
  }
  const name = validatedText(data.name, '姓名');
  if (users.some(row => row.name === name)) throw new LocalApiError(409, 'DUPLICATE_NAME', '该姓名已被样例账号使用');
  const user = { id: newId('U'), account, name,
    roleId: role.key, role: role.name, scope: '按角色授权', status: '启用' };
  users.push(user);
  return user;
}
