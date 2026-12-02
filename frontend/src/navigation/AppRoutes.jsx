import MasterData from '../features/process/MasterData';
import Instances from '../features/process/Instances';
import { Navigate, Route, Routes, useOutletContext } from 'react-router-dom';
import { Alert } from 'antd';
import { routes, firstAccessible } from '../routes';
import AppLayout from './AppLayout';
import ProtectedPage from './ProtectedPage';
import TaskList from '../features/tasks/TaskList';
import TaskWorkbench, { WorkbenchEntry } from '../features/tasks/TaskWorkbench';
import Workflows from '../features/workflows/Workflows';
import WorkflowEditor from '../features/workflows/WorkflowEditor';
import { Knowledge, Resources, Rules } from '../features/catalog/Catalogs';
import KnowledgeReviews from '../features/catalog/KnowledgeReviews';
import { Scenes, Skills, Tools } from '../features/admin/Management';
import Settings from '../features/admin/Settings';
import CadAnalysisPage from '../features/cad-analysis/CadAnalysisPage';
import CadResultsPage from '../features/cad-analysis/CadResultsPage';
import FeatureLibraryPage from '../features/cad-analysis/FeatureLibraryPage';

const pages = {
  '/tasks': TaskList,
  '/workbench': WorkbenchEntry,
  '/cad-analysis': CadAnalysisPage,
  '/cad-results': CadResultsPage,
  '/cad-results/:id': CadResultsPage,
  '/tasks/:taskId': TaskWorkbench,
  '/workflows': Workflows,
  '/workflows/:id/versions/:versionId': WorkflowEditor,
  '/knowledge': Knowledge,
  '/knowledge-reviews': KnowledgeReviews,
  '/rules': Rules,
  '/resources': Resources,
  '/master-data': MasterData,
  '/feature-library': FeatureLibraryPage,
  '/instances': Instances,
  '/tools': Tools,
  '/skills': Skills,
  '/scenes': Scenes,
  '/settings': Settings,
  '/settings/agents': Settings,
};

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

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Home />} />
        {routes.map(route => {
          const Page = pages[route.path];
          return <Route key={route.path} path={route.path} element={
            <ProtectedPage route={route}><Page /></ProtectedPage>
          } />;
        })}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
