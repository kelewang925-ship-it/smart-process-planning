import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { redact } from './policy.mjs';

export const sha256 = value => createHash('sha256').update(value).digest('hex');
// 私有备份保留真实原文；仅把路径与指纹返回给调用者。
export async function saveBackup(config, kind, value) {
  const folder = resolve(config.stateDir, 'backups', kind);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${Date.now()}-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return path;
}
// 在请求前建立记录；失败/不明不自动重试。操作记录不含正文、Schema或凭据。
export async function beginOperation(config, action, target, extra = {}) {
  const folder = resolve(config.stateDir, 'operations');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${Date.now()}-${randomUUID()}.json`);
  const record = redact({ action, target, ...extra, status: 'needs_verification', startedAt: new Date().toISOString() }, config.token);
  await writeFile(path, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { path, record };
}
export async function finishOperation(config, operation, result) {
  try {
    const record = redact({ ...operation.record, status: result.status ?? 'needs_verification', verified: result.verified ?? false, finishedAt: new Date().toISOString() }, config.token);
    await writeFile(operation.path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
    return { ...result, operationPath: operation.path };
  } catch { return { ...result, operationPath: operation.path, auditStatus: 'needs_verification' }; }
}
