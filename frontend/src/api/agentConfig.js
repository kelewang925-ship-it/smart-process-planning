export const PROCESS_AGENT = 'PROCESS_REASONING';
export const INTAKE_AGENT = 'CATALOG_INTAKE';

export const AGENT_KINDS = {
  [PROCESS_AGENT]: '工艺推理',
  [INTAKE_AGENT]: '智能录入',
};

export const AGENT_ENVIRONMENTS = {
  dev: '开发',
  test: '测试',
  prod: '生产',
};

export const INTAKE_CATALOGS = {
  knowledge: '知识库',
  rules: '规则库',
  resources: '工艺资源库',
};

export function isAgentConnection(connection) {
  return connection.protocol === 'AGENT_API';
}

