import { mkdir, mkdtemp, writeFile, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { validatePath } from './policy.mjs';

// 只在指定工作目录内新建随机私有导出目录；文件名校验，正文不进入工具返回。
export async function saveWorkspaceExport(config, files) {
  await mkdir(config.workspaceDir, { recursive: true });
  const root = await realpath(config.workspaceDir);
  const folder = await mkdtemp(join(root, '.platform-export-'));
  for (const file of files) {
    validatePath(file.name);
    const path = join(folder, ...file.name.split('/'));
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, file.content, { flag: 'wx', mode: 0o600 });
  }
  return folder;
}
