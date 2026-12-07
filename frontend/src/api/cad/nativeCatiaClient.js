// CATIA 原生解析服务客户端：提交 parse 任务、轮询、把原生模型与导出的 STEP 落进工作目录。
// 分析链路与三维预览链路共用，避免各自维护一套。
// 关键契约：原生采集成功但 STEP 导出失败时，原生证据必须留下，且明确告知几何不可用。
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const REQUEST_TIMEOUT_MS = 20_000;
const JOB_DEADLINE_MS = 360_000;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`原生解析服务请求失败：HTTP ${response.status}`);
  return response.json();
}

const exists = async path => {
  try { return (await stat(path)).isFile(); } catch { return false; }
};

export function createNativeCatiaClient(baseUrl) {
  if (!baseUrl) return null;
  const base = String(baseUrl).replace(/\/+$/, '');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // 返回 { native, stepExported, artifacts }；不再在 STEP 缺失时整体抛错丢掉原生数据。
  return async (folder, onStage) => {
    const sourcePath = join(folder, 'source.CATPart');
    const outDir = join(folder, 'native');
    await mkdir(outDir, { recursive: true });
    const submitted = await fetchJson(`${base}/v1/jobs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'parse', sourcePath, outDir }),
    });
    const id = submitted.id;
    if (!id) throw new Error('原生解析服务未返回任务 id');
    onStage?.('CONVERTING');
    const deadline = Date.now() + JOB_DEADLINE_MS;
    let view = submitted;
    while (Date.now() < deadline) {
      view = await fetchJson(`${base}/v1/jobs/${id}`);
      if (view.state === 'succeeded') break;
      if (['failed', 'timeout', 'cancelled'].includes(view.state)) {
        throw new Error(view.error?.message || `原生解析任务${view.state}`);
      }
      await sleep(500);
    }
    if (view.state !== 'succeeded') throw new Error('原生解析超时');
    const nativePath = join(outDir, 'native-model.json');
    if (!await exists(nativePath)) throw new Error('原生解析任务成功但未产出 native-model.json');
    // 先落原生证据，再处理 STEP：后续任何失败都不会让已采集的原生数据丢失。
    await copyFile(nativePath, join(folder, 'native-model.json'));
    const native = JSON.parse(await readFile(nativePath, 'utf8'));
    const stepExported = view.result?.stepExported !== false && await exists(join(outDir, 'input.step'));
    if (stepExported) await copyFile(join(outDir, 'input.step'), join(folder, 'input.step'));
    return { native, stepExported, artifacts: view.result?.artifacts ?? [] };
  };
}
