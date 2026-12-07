export const CAD_RESULT_SAVE = 'task.cad.save';
export const CAD_RESULT_PUBLISH = 'task.cad.publish';
export const CAD_FEATURE_CONFIRM_ALL = 'task.cad.confirm-all';

export function canSaveCadResult(actions) {
  return actions.includes(CAD_RESULT_SAVE) || actions.includes('task.operate');
}

export function canPublishCadResult(actions) {
  return actions.includes(CAD_RESULT_PUBLISH) || actions.includes('task.create') && actions.includes('task.operate');
}

export const permissions = {
  'task.read': '查看本人任务', 'task.read.all': '查看全部工艺任务', 'task.create': '创建工艺任务', 'task.operate': '处理工艺任务', 'task.send': '发送工艺任务',
  [CAD_RESULT_SAVE]: '保存 CAD 解析档案',
  [CAD_RESULT_PUBLISH]: '发布本人 CAD 解析档案并编制对应任务',
  [CAD_FEATURE_CONFIRM_ALL]: '批量确认 CAD 加工特征',
  'workflow.edit': '查看与编辑工作流', 'workflow.publish': '发布工作流',
  'knowledge.read': '查看知识库', 'knowledge.write': '变更知识库', 'knowledge.submit': '提交知识共享申请',
  'knowledge.review': '审核共享知识', 'rule.read': '查看规则库', 'rule.write': '变更规则库',
  'resource.read': '查看资源台账', 'resource.write': '变更资源台账',
  'master-data.read': '查看工艺基础数据', 'master-data.write': '变更工艺基础数据',
  'feature.review': '审核并发布加工特征算法',
  'feature.release': '停用或回滚加工特征算法',
  'feature.samples.confirm': '确认加工特征测试样件预期',
  'instance.read': '查看工艺实例库', 'tool.read': '查看工具', 'tool.write': '变更工具',
  'skill.read': '查看技能', 'skill.write': '变更技能', 'scene.read': '查看工艺场景', 'scene.write': '变更工艺场景',
  'settings.read': '查看系统管理', 'settings.write': '变更系统配置与授权',
};

export const defaultRoles = [
  { key: 'planner', name: '工艺员', actions: ['task.read', 'task.create', 'task.operate', 'task.send',
    'knowledge.read', 'knowledge.write', 'knowledge.submit', 'resource.read', 'rule.read', 'master-data.read', 'instance.read'] },
  { key: 'maintainer', name: '维护人员', actions: Object.keys(permissions).filter(action =>
    !['task.create', 'task.operate', 'task.send'].includes(action) && !action.startsWith('feature.')) },
  // 维护人员被排除在 feature.* 之外，因此算法审核与发布必须由单独角色承担，
  // 否则治理链上没有可审批的账号，已发布版本永远无法产生。
  { key: 'feature-admin', name: '特征算法管理员', actions: ['task.read', 'instance.read', 'master-data.read',
    'master-data.write', 'feature.review', 'feature.release', 'feature.samples.confirm'] },
  { key: 'viewer', name: '查看者', actions: ['task.read', 'knowledge.read', 'resource.read', 'rule.read', 'master-data.read', 'instance.read'] },
];
