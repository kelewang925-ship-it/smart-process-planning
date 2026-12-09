// CATIA 原生解析服务客户端：提交 parse 任务、轮询、把原生模型与导出的 STEP 落进工作目录。
// 分析链路与三维预览链路共用，避免各自维护一套。
// 关键契约：原生采集成功但 STEP 导出失败时，原生证据必须留下，且明确告知几何不可用。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const REQUEST_TIMEOUT_MS = 20_000;
const JOB_DEADLINE_MS = 360_000;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`原生解析服务请求失败：HTTP ${response.status}`);
  return response.json();
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function createNativeCatiaClient(baseUrl) {
  if (!baseUrl) return null;
  const base = String(baseUrl).replace(/\/+$/, '');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // STEP 导出失败时，仍可返回已经验证的原生证据和采集清单。
  return async (folder, onStage) => {
    const sourcePath = join(folder, 'source.CATPart');
    const sourceSha256 = sha256(await readFile(sourcePath));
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
      if (view.id !== id) throw new Error('原生解析服务返回了不匹配的作业。');
      if (view.state === 'succeeded') break;
      if (['failed', 'timeout', 'cancelled'].includes(view.state)) {
        throw new Error(view.error?.message || `原生解析任务${view.state}`);
      }
      await sleep(500);
    }
    if (view.state !== 'succeeded') throw new Error('原生解析超时');
    const { artifactManifest, stepExported } = view.result ?? {};
    if (artifactManifest?.schemaVersion !== 'langworld.catia-acquisition/v1'
        || artifactManifest.jobId !== id || !Number.isSafeInteger(view.attempts) || view.attempts < 1
        || artifactManifest.attemptId !== view.attempts || artifactManifest.sourceSha256 !== sourceSha256
        || sha256(await readFile(sourcePath)) !== sourceSha256 || typeof stepExported !== 'boolean') {
      throw new Error('原生解析证据的作业、尝试或原件摘要不匹配。');
    }
    const artifacts = stepExported ? ['native-model.json', 'input.step'] : ['native-model.json'];
    if (Object.keys(artifactManifest.artifacts ?? {}).length !== artifacts.length) {
      throw new Error('原生解析证据清单与已完成阶段不一致。');
    }
    const verified = new Map();
    for (const name of artifacts) {
      const entry = artifactManifest.artifacts[name];
      const bytes = await readFile(join(outDir, name));
      if (entry?.sha256 !== sha256(bytes)
          || Object.keys(entry.parents ?? {}).length !== 1 || entry.parents['source.CATPart'] !== sourceSha256) {
        throw new Error(`原生解析证据 ${name} 的字节或父摘要不匹配。`);
      }
      verified.set(name, bytes);
    }
    const native = JSON.parse(verified.get('native-model.json').toString('utf8'));
    if (native.schemaVersion !== 'langworld.catia-native-model/v1' || native.source?.sha256 !== sourceSha256) {
      throw new Error('native-model.json 的版本或源文件摘要不匹配。');
    }
    for (const [name, bytes] of verified) await writeFile(join(folder, name), bytes);
    return { native, stepExported, artifacts, artifactManifest };
  };
}
