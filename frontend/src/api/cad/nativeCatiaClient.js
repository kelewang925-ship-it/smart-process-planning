// CATIA 原生解析服务客户端：提交 parse 任务、轮询、把原生模型与导出的 STEP 落进工作目录。
// 分析链路与三维预览链路共用，避免各自维护一套。
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export function createNativeCatiaClient(baseUrl) {
  if (!baseUrl) return null;
  const base = String(baseUrl).replace(/\/+$/, '');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  return async (folder, onStage) => {
    const sourcePath = join(folder, 'source.CATPart');
    const outDir = join(folder, 'native');
    await mkdir(outDir, { recursive: true });
    const submit = await fetch(`${base}/v1/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'parse', sourcePath, outDir }),
    });
    if (!submit.ok) throw new Error(`提交原生解析任务失败：HTTP ${submit.status}`);
    const submitted = await submit.json();
    const id = submitted.id;
    if (!id) throw new Error('原生解析服务未返回任务 id');
    onStage?.('CONVERTING');
    const deadline = Date.now() + 360_000;
    let view = submitted;
    while (Date.now() < deadline) {
      const response = await fetch(`${base}/v1/jobs/${id}`);
      if (!response.ok) throw new Error(`查询原生解析任务失败：HTTP ${response.status}`);
      view = await response.json();
      if (view.state === 'succeeded') break;
      if (['failed', 'timeout', 'cancelled'].includes(view.state)) {
        throw new Error(view.error?.message || `原生解析任务${view.state}`);
      }
      await sleep(500);
    }
    if (view.state !== 'succeeded') throw new Error('原生解析超时');
    const native = JSON.parse(await readFile(join(outDir, 'native-model.json'), 'utf8'));
    await copyFile(join(outDir, 'input.step'), join(folder, 'input.step'));
    await copyFile(join(outDir, 'native-model.json'), join(folder, 'native-model.json'));
    return native;
  };
}
