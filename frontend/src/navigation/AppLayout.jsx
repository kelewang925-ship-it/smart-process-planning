import { endpoints } from '../api/endpoints';
import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Layout, Menu, Select, Space, Spin, Tag, Typography } from 'antd';
import { LeftOutlined, MenuOutlined, RightOutlined } from '@ant-design/icons';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { businessRequest, localDataMode } from '../api/business';
import { routes, resolveRoute, canAccess } from '../routes';
import { navIcon } from './icons';
import { useMenuCounts } from './useMenuCounts';

const selectableAccount = import.meta.env.DEV || localDataMode;

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const change = () => setNarrow(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return narrow;
}

export default function AppLayout() {
  const [role, setRole] = useState(() => {
    if (!selectableAccount) return null;
    const saved = sessionStorage.getItem('demoRole');
    return saved && (localDataMode || ['planner', 'maintainer'].includes(saved)) ? saved : 'planner';
  });
  const [user, setUser] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('navCollapsed') === 'true');
  const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const location = useLocation();
  const route = resolveRoute(location.pathname);
  const workspace = route?.workspace && !loading && !error && canAccess(route, user);
  const title = route?.title || (location.pathname === '/' ? '智能工艺任务' : '页面不存在');
  const group = route?.group ?? routes.find(item => item.path === route?.menuKey)?.group ?? '工艺编制';
  const menuCounts = useMenuCounts(user, role);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setUser(null);
    businessRequest(endpoints.identity, { role })
      .then(value => { if (active) { setUser(value); if (value.accounts) setAccounts(value.accounts); } })
      .catch(reason => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [role, reload]);

  useEffect(() => { setOpen(false); }, [location.pathname]);

  function changeRole(value) {
    sessionStorage.setItem('demoRole', value);
    setUser(null);
    setLoading(true);
    setRole(value);
  }

  function toggleSidebar() {
    setCollapsed(value => {
      localStorage.setItem('navCollapsed', String(!value));
      return !value;
    });
  }

  const grouped = routes
    .filter(item => !item.hidden && canAccess(item, user))
    .reduce((groups, item) => {
      let group = groups.find(entry => entry.label === item.group);
      if (!group) {
        group = { type: 'group', label: item.group, children: [] };
        groups.push(group);
      }
      const count = menuCounts[item.path];
      const countLabel = count ? `${count} 项${item.path === '/knowledge-reviews' ? '待审核' : '待办'}` : undefined;
      group.children.push({
        key: item.path,
        title: item.title,
        icon: navIcon(item.icon),
        label: <Link className="nav-menu-link" to={item.path} aria-label={item.title} aria-description={countLabel}>
          <span>{item.title}</span>
          {count > 0 && <span className="nav-count" aria-hidden="true" title={countLabel}>{count > 99 ? '99+' : count}</span>}
        </Link>,
      });
      return groups;
    }, []);

  const menu = (
    <nav id="system-navigation" aria-label="系统导航">
      <Menu
        mode="inline"
        inlineCollapsed={!narrow && collapsed}
        selectedKeys={route ? [route.menuKey || route.path] : []}
        items={grouped}
      />
    </nav>
  );
  const brand = (
    <div className={'brand' + (!narrow && collapsed ? ' brand-collapsed' : '')}>
      <span className="brandMark" aria-hidden="true">智</span>
      {(narrow || !collapsed) && <span>智能工艺系统</span>}
    </div>
  );

  return (
    <Layout className={workspace ? 'shell workbench-shell' : 'shell'}>
      {narrow ? (
        <Drawer title="系统导航" placement="left" open={open} onClose={() => setOpen(false)} width={260} styles={{ body: { padding: 0 } }}>
          {brand}{menu}
        </Drawer>
      ) : (
        <Layout.Sider width={232} collapsedWidth={64} collapsed={collapsed} theme="light" className="sidebar">
          {brand}{menu}
          <Button
            className="sidebar-toggle"
            shape="circle"
            aria-controls="system-navigation"
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开菜单' : '折叠菜单'}
            icon={collapsed ? <RightOutlined /> : <LeftOutlined />}
            onClick={toggleSidebar}
          />
        </Layout.Sider>
      )}
      <Layout>
        <Layout.Header className="header">
          <Space>
            {narrow && <Button
              type="text"
              aria-label="打开菜单"
              icon={<MenuOutlined />}
              onClick={() => setOpen(true)}
            />}
            {workspace ? <span>{group} / <h1 className="workspace-header-title">{title}</h1></span>
              : <span>{group} / <strong>{title}</strong></span>}
          </Space>
          <Space wrap>
            {workspace && !localDataMode && <Tag>{user.accessScope}</Tag>}
            {selectableAccount && <>
              <Tag color={localDataMode ? 'orange' : undefined}>{localDataMode ? '本地样例数据' : '开发联调账号'}</Tag>
              <Select
                aria-label="开发联调账号"
                value={role}
                onChange={changeRole}
                options={localDataMode
                  ? accounts
                  : [{ value: 'planner', label: '模拟工艺员' }, { value: 'maintainer', label: '模拟维护人员' }]}
                style={{ width: 136 }}
              />
            </>}
            {user?.person?.name && (localDataMode || !selectableAccount) && <span className="header-account">{user.person.name}</span>}
          </Space>
        </Layout.Header>
        <Layout.Content className={workspace ? 'content workbench-content' : 'content'}>
          {!workspace && !(route?.ownHeading && !loading && !error && canAccess(route, user)) && (
            <div className="heading"><Typography.Title level={2}>{title}</Typography.Title></div>
          )}
          {loading ? (
            <div className="panel"><Spin tip="正在获取账号与授权"><div className="loading-space" /></Spin></div>
          ) : error ? (
            <div className="panel">
              <Alert type="error" showIcon message="无法获取账号与授权" description={error}
                action={<Button onClick={() => setReload(n => n + 1)}>重试</Button>} />
            </div>
          ) : (
            <>
              {!localDataMode && !workspace && <div className="panel">
                <h2>当前账号与授权</h2>
                <Space wrap>
                  <strong>{user.person.name}</strong><Tag>{user.accessScope}</Tag>
                  {user.simulated && <Tag color="orange">模拟身份</Tag>}
                </Space>
                <p className="muted">接口返回的授权操作</p>
                <Space wrap>{user.allowedActions.map(action => <Tag key={action} color="blue">{action}</Tag>)}</Space>
              </div>}
              <div className="page-region">
                <Outlet context={{ user, role, refreshIdentity: () => setReload(n => n + 1) }} />
              </div>
            </>
          )}
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
