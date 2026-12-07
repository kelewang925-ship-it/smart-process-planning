import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LocalApiError, demoRequest } from '../demoTransport.js';
import { createNativeCatiaClient } from './nativeCatiaClient.js';

const runFile = promisify(execFile);
const stepWorker = fileURLToPath(new URL('./stepPreview.js', import.meta.url));
export const maxCadBytes = 24 * 1024 * 1024;
const messages = {
  CAD_INVALID_STEP: '文件不是可读取的 STEP 模型',
  CAD_UNSUPPORTED_MODEL: '首版预览支持单零件模型，请检查装配或多几何体输入',
  CAD_MESH_LIMIT: '模型的面数或三角形数超出预览范围',
  CAD_STEP_LIMIT: '中间 STEP 文件超过预览大小限制',
  CAD_INVALID_FACE_MAP: '三维网格与 CAD 面映射校验失败',
  CAD_INVALID_MESH: '模型包含无效网格',
  CAD_PARSE_FAILED: 'OCCT 解析失败，请检查模型后重试',
  CAD_CONVERSION_FAILED: 'CATPart 转换器未生成 STEP，请检查转换程序、许可证及零件文件',
  CATIA_NATIVE_FAILED: 'CATIA 原生服务未返回可用模型，请检查 8710 服务与 CATIA 会话',
  CAD_TIMEOUT: 'CAD 处理超时，请检查解析环境后重试',
};

async function loadState(directory) {
  try { return JSON.parse(await readFile(join(directory, 'current.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function saveState(directory, state) {
  const pending = join(directory, `${state.jobId}.json`);
  await writeFile(pending, JSON.stringify(state), { flag: 'wx' });
  await rename(pending, join(directory, 'current.json'));
}

async function processModel(directory, kind, state, convertCatpart, nativeClient) {
  const options = { timeout: 360_000, windowsHide: true, maxBuffer: 256 * 1024 };
  const catpart = kind === '.catpart';
  let stage = null;
  try {
    if (catpart) {
      stage = convertCatpart ? 'converter' : 'native';
      if (convertCatpart) await convertCatpart(directory, options);
      else if (!(await nativeClient(directory)).stepExported) {
        throw new Error('CATIA 原生采集成功但 STEP 导出失败，无法生成三维预览。');
      }
      stage = null;
      state.status = 'PARSING';
    }
    await runFile(process.execPath, ['--max-old-space-size=512', stepWorker, directory], options);
    const stats = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
    return { ...state, status: 'SUCCEEDED', stats };
  } catch (error) {
    const reported = error.stderr?.trim();
    const code = error.killed ? 'CAD_TIMEOUT'
      : stage === 'native' ? 'CATIA_NATIVE_FAILED'
        : stage === 'converter' ? 'CAD_CONVERSION_FAILED'
          : Object.hasOwn(messages, reported) ? reported : 'CAD_PARSE_FAILED';
    return { ...state, status: 'FAILED', error: { code, message: messages[code] } };
  }
}

export function createLocalCadPreview({ directory, store, convertCatpart, nativeCatiaUrl }) {
  let active = null;
  const nativeClient = createNativeCatiaClient(nativeCatiaUrl);
  const canParseCatpart = Boolean(convertCatpart || nativeClient);
  const accepted = canParseCatpart ? ['.CATPart', '.step', '.stp'] : ['.step', '.stp'];

  return async ({ taskId, jobId, role, method, data }) => {
    const task = await store.transaction(db => demoRequest(db, new URL(`http://local.invalid/tasks/${encodeURIComponent(taskId)}`), {
      method: 'GET', role,
    }));
    const canUpload = task.allowedActions.includes('task.operate') &&
      task.nodes.some(node => node.key === task.currentNodeKey && node.viewKey === 'features');
    const taskDirectory = join(directory, createHash('sha256').update(taskId).digest('hex'));
    const state = active?.taskId === taskId ? active.state : await loadState(taskDirectory);
    if (method === 'GET') {
      if (!jobId) return { accepted, canUpload, job: state };
      if (state?.jobId !== jobId || state.status !== 'SUCCEEDED') {
        throw new LocalApiError(404, 'CAD_MODEL_NOT_FOUND', '当前三维模型不可用');
      }
      return readFile(join(taskDirectory, state.jobId, 'model.glb'));
    }
    if (method !== 'POST' || jobId) throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
    if (!canUpload) throw new LocalApiError(403, 'FORBIDDEN', '当前账号不能上传此任务的 CAD 文件');
    const file = data?.get?.('file');
    const kind = typeof file?.name === 'string' ? extname(file.name).toLowerCase() : '';
    if (kind === '.catpart' && !canParseCatpart) {
      throw new LocalApiError(503, 'CATIA_UNAVAILABLE', '当前解析服务尚未配置 CATIA 原生服务或 CATPart 转换器');
    }
    if (!accepted.some(extension => extension.toLowerCase() === kind) || !file.size || file.size > maxCadBytes) {
      throw new LocalApiError(422, 'CAD_INVALID_UPLOAD', '请选择非空且不超过 24 MB 的受支持 CAD 文件');
    }
    if (active) throw new LocalApiError(409, 'CAD_BUSY', 'CAD 解析服务正在处理文件，请稍后重试');

    const bytes = new Uint8Array(await file.arrayBuffer());
    const newState = {
      jobId: randomUUID(), fileName: file.name, inputKind: kind === '.catpart' ? 'CATPART' : 'STEP',
      sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      status: kind === '.catpart' ? 'CONVERTING' : 'PARSING',
    };
    if (active) throw new LocalApiError(409, 'CAD_BUSY', 'CAD 解析服务正在处理文件，请稍后重试');
    const jobDirectory = join(taskDirectory, newState.jobId);
    active = { taskId, state: newState };
    try {
      await mkdir(jobDirectory, { recursive: true });
      await writeFile(join(jobDirectory, kind === '.catpart' ? 'source.CATPart' : 'input.step'), bytes, { flag: 'wx' });
    } catch (error) {
      active = null;
      throw error;
    }
    void (async () => {
      try {
        const finished = await processModel(jobDirectory, kind, newState, convertCatpart, nativeClient);
        await saveState(taskDirectory, finished);
      } catch {
        active.state = { ...newState, status: 'FAILED', error: { code: 'CAD_STORAGE_FAILED', message: '无法保存三维预览结果' } };
        try { await saveState(taskDirectory, active.state); }
        catch (error) { console.error('CAD preview storage failed:', error.code); }
      } finally {
        // Store the original upload and final model. The intermediate files are no longer needed by this preview.
        await Promise.allSettled(['result.json', ...(kind === '.catpart' ? ['input.step'] : [])].map(name => unlink(join(jobDirectory, name))));
        active = null;
      }
    })();
    return { accepted, canUpload, job: newState };
  };
}
