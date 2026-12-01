import { execFile } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { access } from 'node:fs/promises';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const automationScript = fileURLToPath(new URL('./exportCatpart.ps1', import.meta.url));

export function createCatpartConverter({ automationEnabled, executable }) {
  if (executable && !isAbsolute(executable)) throw new Error('CAD_CATPART_CONVERTER 须为转换程序的绝对路径');
  if (!executable && !automationEnabled) return null;
  return async (directory, options) => {
    const input = join(directory, 'source.CATPart');
    const output = join(directory, 'input.step');
    if (executable) await runFile(executable, [input, output], options);
    else await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-File', automationScript, input, output], options);
    await access(output);
  };
}
