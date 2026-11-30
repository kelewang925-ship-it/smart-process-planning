import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Layout, Menu, Select, Space, Spin, Tag, Typography } from 'antd';
import { MenuFoldOutlined, MenuUnfoldOutlined, MenuOutlined } from '@ant-design/icons';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { request } from '../api/client';
import { routes, resolveRoute, canAccess } from '../routes';
import { navIcon } from './icons';

const dev = import.meta.env.DEV;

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
    if (!dev) return null;
    const saved = sessionStorage.getItem('demoRole');
    return ['planner', 'maintainer'].includes(saved) ? saved : 'planner';
  });
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('navCollapsed') === 'true');
  const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const location = useLocation();
  const route = resolveRoute(location.pathname);
  const title = route?.title || (location.pathname === '/' ? '智能工艺任务' : '页面不存在');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setUser(null);
    request('/auth/me', { role })
      .then(value => { if (active) setUser(value); })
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

  function toggle() {
    if (narrow) {
      setOpen(true);
      return;
    }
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
      group.children.push({
        key: item.path,
        title: item.title,
        icon: navIcon(item.icon),
        label: <Link to={item.path} aria-label={item.title}>{item.title}</Link>,
      });
      return groups;
    }, []);

  const menu = (
    <nav aria-label="系统导航">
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
      <span className="brandMark">工</span>
      {(narrow || !collapsed) && <div>智能工艺系统<small>SMART PROCESS</small></div>}
    </div>
  );

  return (
    <Layout className="shell">
      {narrow ? (
        <Drawer title="系统导航" placement="left" open={open} onClose={() => setOpen(false)} width={260}>
          {brand}{menu}
        </Drawer>
      ) : (
        <Layout.Sider width={230} collapsedWidth={64} collapsed={collapsed} theme="light" className="sidebar">
          {brand}{menu}
        </Layout.Sider>
      )}
      <Layout>
        <Layout.Header className="header">
          <Space>
            <Button
              type="text"
              aria-label={narrow ? '打开菜单' : collapsed ? '展开菜单' : '折叠菜单'}
              icon={narrow ? <MenuOutlined /> : collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={toggle}
            />
            <span>工作台 / {title}</span>
          </Space>
          <Space wrap>
            {dev && <>
              <Tag>开发联调账号</Tag>
              <Select
                aria-label="开发联调账号"
                value={role}
                onChange={changeRole}
                options={[{ value: 'planner', label: '模拟工艺员' }, { value: 'maintainer', label: '模拟维护人员' }]}
                style={{ width: 150 }}
              />
            </>}
            {!dev && user?.person?.name}
          </Space>
        </Layout.Header>
        <Layout.Content className="content">
          <div className="heading">
            <div><Typography.Title level={2}>{title}</Typography.Title><p>统一的工艺编制与数据管理工作台</p></div>
          </div>
          {loading ? (
            <div className="panel"><Spin tip="正在获取账号与授权"><div className="loading-space" /></Spin></div>
          ) : error ? (
            <div className="panel">
              <Alert type="error" showIcon message="无法获取账号与授权" description={error}
                action={<Button onClick={() => setReload(n => n + 1)}>重试</Button>} />
            </div>
          ) : (
            <>
              <div className="panel">
                <h2>当前账号与授权</h2>
                <Space wrap>
                  <strong>{user.person.name}</strong><Tag>{user.accessScope}</Tag>
                  {user.simulated && <Tag color="orange">模拟身份</Tag>}
                </Space>
                <p className="muted">接口返回的授权操作</p>
                <Space wrap>{user.allowedActions.map(action => <Tag key={action} color="blue">{action}</Tag>)}</Space>
              </div>
              <Outlet context={{ user }} />
            </>
          )}
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
