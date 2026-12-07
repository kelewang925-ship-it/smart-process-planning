import { matchPath } from 'react-router-dom';

// Permission names reflect the current /auth/me contract; unknown grants fail closed.
export const routes = [
  { path: '/tasks', title: '智能工艺任务', group: '工艺编制', icon: 'UnorderedListOutlined', permission: 'task.read', ownHeading: true },
  { path: '/workbench', title: '工艺编制工作台', group: '工艺编制', icon: 'LayoutOutlined', permission: 'task.read', workspace: true },
  { path: '/cad-analysis', title: '三维模型解析', group: '工艺编制', icon: 'AppstoreOutlined', permission: 'task.read', workspace: true },
  { path: '/cad-results', title: '零件解析档案', group: '工艺编制', icon: 'AuditOutlined', permission: 'task.read', ownHeading: true },
  { path: '/cad-results/:id', title: '解析档案详情', menuKey: '/cad-results', permission: 'task.read', hidden: true },
  { path: '/tasks/:taskId', title: '工艺编制工作台', permission: 'task.read', hidden: true, menuKey: '/workbench', workspace: true },
  { path: '/workflows', title: '工作流管理', group: '工艺编制', icon: 'ApartmentOutlined', permission: 'workflow.edit' },
  { path: '/workflows/:id/versions/:versionId', title: '工作流编排', permission: 'workflow.edit', hidden: true, menuKey: '/workflows' },
  { path: '/knowledge', title: '知识库', group: '工艺数据', icon: 'BookOutlined', permission: 'knowledge.read', ownHeading: true },
  { path: '/knowledge-reviews', title: '审核中心', group: '工艺数据', icon: 'AuditOutlined', permission: 'knowledge.review', ownHeading: true },
  { path: '/rules', title: '规则库', group: '工艺数据', icon: 'SafetyCertificateOutlined', permission: 'rule.read', ownHeading: true },
  { path: '/resources', title: '资源台账', group: '工艺数据', icon: 'DatabaseOutlined', permission: 'resource.read', ownHeading: true },
  { path: '/master-data', title: '工艺基础数据', group: '工艺数据', icon: 'DatabaseOutlined', permission: 'master-data.read' },
  { path: '/feature-library', title: '加工特征库', group: '工艺数据', icon: 'AppstoreOutlined',
    permission: 'master-data.read', alternatePermission: 'feature.read', ownHeading: true },
  { path: '/instances', title: '工艺实例库', group: '工艺数据', icon: 'BookOutlined', permission: 'instance.read' },
  { path: '/tools', title: '工具管理', group: '系统配置', icon: 'ToolOutlined', permission: 'tool.read' },
  { path: '/skills', title: '技能管理', group: '系统配置', icon: 'BulbOutlined', permission: 'skill.read' },
  { path: '/scenes', title: '工艺场景', group: '系统配置', icon: 'AppstoreOutlined', permission: 'scene.read' },
  { path: '/settings', title: '系统管理', group: '系统配置', icon: 'SettingOutlined', permission: 'settings.read' },
  { path: '/settings/agents', title: '智能体配置', permission: 'settings.read', hidden: true, menuKey: '/settings' },
];

export function resolveRoute(path) {
  return routes.find(route => matchPath({ path: route.path, end: true }, path)) || null;
}

export function canAccess(route, user) {
  return Boolean(route && Array.isArray(user?.allowedActions) &&
    (user.allowedActions.includes(route.permission) ||
      route.alternatePermission && user.allowedActions.includes(route.alternatePermission)));
}

export function firstAccessible(user) {
  return routes.find(route => !route.hidden && canAccess(route, user)) || null;
}
