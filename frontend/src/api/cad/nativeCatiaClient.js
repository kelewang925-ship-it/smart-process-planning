// CATIA 原生解析服务客户端：提交 parse 任务、轮询、把原生模型与导出的 STEP 落进工作目录。
// 分析链路与三维预览链路共用，避免各自维护一套。
// 关键契约：原生采集成功但 STEP 导出失败时，原生证据必须留下，且明确告知几何不可用。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const REQUEST_TIMEOUT_MS = 20_000;
const JOB_DEADLINE_MS = 360_000;
const transientSocketErrors = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

async function fetchJson(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`原生解析服务请求失败：HTTP ${response.status}`);
  return response.json();
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function createNativeCatiaClient(baseUrl) {
  if (!baseUrl) return null;
  const base = String(baseUrl).replace(/\/+$/, '');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function acquire(folder, onStage, kind, expectedSource) {
    const sourcePath = join(folder, 'source.CATPart');
    const sourceSha256 = sha256(await readFile(sourcePath));
    if (expectedSource && sourceSha256 !== expectedSource) throw new Error('CATIA 采集之间的原件摘要发生变化。');
    const outDir = join(folder, kind === 'geometry' ? 'native-geometry' : 'native');
    await mkdir(outDir, { recursive: true });
    const submitted = await fetchJson(`${base}/v1/jobs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, sourcePath, outDir }),
    });
    const id = submitted.id;
    if (!id) throw new Error('原生解析服务未返回任务 id');
    onStage?.('CONVERTING');
    const queueDeadline = Date.now() + JOB_DEADLINE_MS;
    let executionDeadline = submitted.state === 'running' ? queueDeadline : null;
    let view = submitted;
    while (true) {
      const remaining = (executionDeadline ?? queueDeadline) - Date.now();
      if (remaining <= 0) break;
      try {
        view = await fetchJson(`${base}/v1/jobs/${id}`, {}, Math.min(REQUEST_TIMEOUT_MS, remaining));
      } catch (error) {
        // Retry only the status read. Submitting again could start a second COM job.
        if (error?.name !== 'TimeoutError' && !transientSocketErrors.has(error?.cause?.code)) throw error;
        await sleep(500);
        continue;
      }
      if (view.id !== id || (view.kind !== undefined && view.kind !== kind)) {
        throw new Error('原生解析服务返回了不匹配的作业。');
      }
      if (view.state === 'succeeded') break;
      if (['failed', 'timeout', 'cancelled'].includes(view.state)) {
        throw new Error(view.error?.message || `原生解析任务${view.state}`);
      }
      if (view.state === 'running') executionDeadline ??= Date.now() + JOB_DEADLINE_MS;
      await sleep(500);
    }
    if (view.state !== 'succeeded') {
      await fetchJson(`${base}/v1/jobs/${id}/cancel`, { method: 'POST' }).catch(() => {});
      throw new Error(executionDeadline === null ? '原生解析排队超时' : '原生解析执行超时');
    }
    const { artifactManifest, stepExported } = view.result ?? {};
    if (artifactManifest?.schemaVersion !== 'langworld.catia-acquisition/v1'
        || artifactManifest.jobId !== id || !Number.isSafeInteger(view.attempts) || view.attempts < 1
        || artifactManifest.attemptId !== view.attempts || artifactManifest.sourceSha256 !== sourceSha256
        || sha256(await readFile(sourcePath)) !== sourceSha256 || (kind === 'parse' && typeof stepExported !== 'boolean')) {
      throw new Error('原生解析证据的作业、尝试或原件摘要不匹配。');
    }
    const modelName = kind === 'geometry' ? 'native-geometry.json' : 'native-model.json';
    const artifacts = stepExported && kind === 'parse' ? [modelName, 'input.step'] : [modelName];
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
    const native = JSON.parse(verified.get(modelName).toString('utf8'));
    const schema = kind === 'geometry' ? 'langworld.native-geometry/v1' : 'langworld.catia-native-model/v1';
    const digest = native.source?.sha256 ?? (kind === 'geometry' ? native.source?.partSha256 : undefined);
    if (native.schemaVersion !== schema || digest !== sourceSha256
        || (kind === 'geometry' && native.source?.partSha256 !== undefined && native.source.partSha256 !== sourceSha256)) {
      throw new Error(`${modelName} 的版本或源文件摘要不匹配。`);
    }
    for (const [name, bytes] of verified) await writeFile(join(folder, name), bytes);
    return { native, stepExported, artifacts, artifactManifest };
  }
  const parse = (folder, onStage) => acquire(folder, onStage, 'parse');
  parse.geometry = (folder, sourceSha256, onStage) => acquire(folder, onStage, 'geometry', sourceSha256);
  return parse;
}
