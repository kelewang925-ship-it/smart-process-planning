import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const fields = new Set(['baseUrl', 'timeoutMs', 'workspaceDir', 'stateDir', 'allowedAgentIds', 'toolScopes']);

// 配置与相对路径均锚定配置文件，客户端cwd不影响工作目录；凭据只从进程环境读取。
export async function loadConfig({ configPath, env = process.env } = {}) {
  const path = resolve(configPath ?? env.PLATFORM_ADMIN_CONFIG ?? resolve(packageRoot, 'config/local.json'));
  let local;
  try { local = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { throw new Error('管理配置无法读取，请创建config/local.json或设置PLATFORM_ADMIN_CONFIG；不输出配置正文'); }
  if (!local || typeof local !== 'object' || Array.isArray(local) || Object.keys(local).some(key => !fields.has(key))) throw new Error('配置存在未知字段或不是对象；token请使用PLATFORM_ADMIN_TOKEN环境变量');
  const config = { ...local, token: env.PLATFORM_ADMIN_TOKEN ?? '', timeoutMs: Number(local.timeoutMs ?? 10000), configPath: path };
  for (const name of ['workspaceDir', 'stateDir']) {
    if (typeof local[name] !== 'string' || !local[name].trim()) throw new Error(`配置缺少${name}`);
    config[name] = resolve(dirname(path), local[name]);
  }
  const ids = local.allowedAgentIds ?? [];
  const scopes = local.toolScopes ?? {};
  const identifiers = value => Array.isArray(value) && value.every(item => typeof item === 'string' && /^[A-Za-z0-9_-]+$/.test(item)) && new Set(value).size === value.length;
  if (!identifiers(ids)) throw new Error('allowedAgentIds须为唯一ID数组');
  if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) throw new Error('toolScopes须为服务ID到工具范围的对象');
  for (const [serverId, scope] of Object.entries(scopes)) {
    if (!identifiers([serverId]) || !scope || typeof scope !== 'object' || Array.isArray(scope) || Object.keys(scope).some(key => !['names', 'prefixes'].includes(key)) || !identifiers(scope.names ?? []) || !identifiers(scope.prefixes ?? [])) throw new Error('toolScopes配置无效；请为每个服务填写names或prefixes数组');
  }
  config.allowedAgentIds = ids;
  config.toolScopes = scopes;
  let base;
  try { base = new URL(local.baseUrl); } catch { throw new Error('配置baseUrl须为平台HTTP/HTTPS源地址'); }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('配置baseUrl不能包含凭据、路径或查询参数');
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 30000) throw new Error('timeoutMs须为1至30000毫秒');
  return config;
}
