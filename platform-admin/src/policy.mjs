import { realpath } from 'node:fs/promises';
import { relative, isAbsolute, resolve, sep } from 'node:path';

export const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
// 拒绝跨平台路径歧义、Windows保留名及大小写别名，上传/备份在其他系统解压仍安全。
export function validatePath(value) {
  if (typeof value !== 'string' || !value || /[\\:%\x00-\x1f\x7f]/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) || /[<>"|?*]/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('文件路径须为安全原始相对路径，不允许穿越、预编码或系统保留名');
}
export function allowAgentWrite(config, agentId) {
  if (!validId(agentId) || !config.allowedAgentIds?.includes(agentId)) throw new Error('目标智能体不在配置允许维护的ID范围内');
}
export function allowToolWrite(config, serverId, name) {
  const scopes = config.toolScopes ?? {};
  const scope = Object.hasOwn(scopes, serverId) ? scopes[serverId] : undefined;
  if (!validId(serverId) || !validId(name) || name.length > 64 || !(scope?.names?.includes(name) || scope?.prefixes?.some(prefix => typeof prefix === 'string' && prefix.length > 0 && name.startsWith(prefix)))) throw new Error('目标工具不在此动态服务的配置允许范围内');
}
export async function resolveScript(config, scriptPath) {
  if (typeof scriptPath !== 'string' || !scriptPath.toLowerCase().endsWith('.js')) throw new Error('scriptPath须为工作目录内JS文件');
  const root = await realpath(config.workspaceDir), path = await realpath(resolve(root, scriptPath));
  const rel = relative(root, path);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error('脚本路径须位于配置工作目录内，包括符号链接目标');
  return path;
}
export const redact = (value, token) => {
  const secret = String(token ?? '').replace(/^Bearer\s+/i, '').trim();
  return secret ? JSON.parse(JSON.stringify(value).replaceAll(secret, '[REDACTED]')) : value;
};
