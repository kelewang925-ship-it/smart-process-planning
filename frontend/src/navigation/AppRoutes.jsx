import { Navigate, Route, Routes, useOutletContext } from 'react-router-dom';
import { Alert } from 'antd';
import { routes, firstAccessible } from '../routes';
import AppLayout from './AppLayout';
import ProtectedPage from './ProtectedPage';

function Home() {
  const { user } = useOutletContext();
  const target = firstAccessible(user);
  if (target) return <Navigate to={target.path} replace />;
  return (
    <div className="panel">
      <Alert type="info" message="暂无可访问入口" description="当前账号没有可用的页面授权，请联系管理员。" />
    </div>
  );
}

function NotFound() {
  return (
    <div className="panel">
      <Alert type="info" message="页面不存在" description="请从左侧导航选择可访问的页面。" />
    </div>
  );
}

function Placeholder() {
  return (
    <div className="panel">
      <h2>功能待接入</h2>
      <p>该页面为后续开发预留，当前没有业务数据或操作。</p>
    </div>
  );
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Home />} />
        {routes.map(route => (
          <Route key={route.path} path={route.path} element={
            <ProtectedPage route={route}><Placeholder /></ProtectedPage>
          } />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
