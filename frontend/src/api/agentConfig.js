export const PROCESS_AGENT = 'PROCESS_REASONING';
export const INTAKE_AGENT = 'CATALOG_INTAKE';
export const CAD_ANALYSIS_AGENT = 'CAD_ANALYSIS';
export const PMI_RECOGNITION_AGENT = 'PMI_RECOGNITION';

export const AGENT_KINDS = {
  [PROCESS_AGENT]: '工艺推理',
  [INTAKE_AGENT]: '智能录入',
  [CAD_ANALYSIS_AGENT]: '解析助手',
  [PMI_RECOGNITION_AGENT]: 'PMI识别助手',
};

export const AGENT_ENVIRONMENTS = {
  dev: '开发',
  test: '测试',
  prod: '生产',
};

export const INTAKE_CATALOGS = {
  knowledge: '知识库',
  rules: '规则库',
  resources: '资源台账',
  'master-data': '工艺基础数据',
};

export const INTAKE_CAPABILITIES = {
  search: '查询条目',
  count: '统计条数',
  create: '生成新增草稿',
  update: '生成修改预览',
};

export const INTAKE_ENUMS = {
  knowledge: { scope: ['企业级', '场景级', '个人级'], table: ['检验与质量', '工艺路线', '特征分析', '资源选用', '场景要求'] },
  rules: { scope: ['企业级', '场景级'], requirementLevel: ['强制', '建议', '参考'] },
  resources: { kind: ['设备', '刀具', '工装夹具', '量具'] },
};

export function intakeCapabilities(binding, area) {
  if (!binding?.agentConfigId) return ['search', 'count', 'create'];
  if (!binding.catalogs?.includes(area)) return [];
  return binding.capabilities ? binding.capabilities[area] ?? [] : ['search', 'count', 'create'];
}

export function isAgentConnection(connection) {
  return connection.protocol === 'AGENT_API';
}

