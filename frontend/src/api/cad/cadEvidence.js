// 单一 CAD 证据入口。
// 查询、审核、快照、归档、重解析都必须走这里，禁止各分支自行判断"证据在哪"：
// - CATPart：作业目录下的 native-model.json（CATIA COM 原始采集）；
// - 既有 CATIA 识别文件夹：recognition-folder.json；
// - STEP：没有额外证据包。
import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalApiError } from '../demoTransport.js';
import { nativeRecognition } from './nativeRecognition.js';

export const cadEvidenceFiles = job => ({
  ...(job?.inputKind === 'CATPART' ? { native: 'native-model.json' } : {}),
  ...(job?.inputKind === 'CATIA_FOLDER' ? { recognitionFolder: 'recognition-folder.json' } : {}),
});

async function readJson(path, bytesByPath) {
  try {
    const bytes = bytesByPath?.has(path) ? bytesByPath.get(path) : await readFile(path);
    return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
  }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new LocalApiError(409, 'CAD_EVIDENCE_INVALID', 'CAD 证据文件无法解析，请重新解析该作业。');
    throw error;
  }
}

// 返回与"识别文件夹"同构的证据视图；没有证据返回 null，不伪造空包冒充完整。
export async function loadCadEvidence(directory, job, { bytesByPath, read = path => readJson(path, bytesByPath) } = {}) {
  if (job?.inputKind === 'CATIA_FOLDER') return read(join(directory, 'recognition-folder.json')).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (job?.inputKind !== 'CATPART') return null;
  const native = await read(join(directory, 'native-model.json'));
  return native ? nativeRecognition(native) : null;
}

// 重解析携带作业时，把整套原生证据一起搬过去；缺文件按 ENOENT 交给调用方决定。
export async function copyCadEvidence(source, destination, job) {
  const names = Object.values(cadEvidenceFiles(job));
  for (const name of names) await copyFile(join(source, name), join(destination, name));
  return names;
}
