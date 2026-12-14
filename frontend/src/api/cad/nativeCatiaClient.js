// CATIA 原生解析服务客户端：提交 parse 任务、轮询、把原生模型与导出的 STEP 落进工作目录。
// 分析链路与三维预览链路共用，避免各自维护一套。
// 关键契约：原生采集成功但 STEP 导出失败时，原生证据必须留下，且明确告知几何不可用。
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { acquisitionSchema, materializeCadAcquisition, sha256 } from './cadAcquisition.js';

const REQUEST_TIMEOUT_MS = 20_000;
const JOB_DEADLINE_MS = 360_000;
const transientSocketErrors = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

async function fetchJson(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`原生解析服务请求失败：HTTP ${response.status}`);
  return response.json();
}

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
    const configured = kind === 'geometry' && process.env.CAD_NATIVE_GEOMETRY_TIMEOUT_SEC?.trim();
    const timeoutSec = configured ? Number(configured) : undefined;
    if (configured && (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 3600)) {
      throw new Error('CAD_NATIVE_GEOMETRY_TIMEOUT_SEC 必须是 1 到 3600 的整数。');
    }
    // Keep the queue budget independent. Allow the service to close its work copy before cancellation.
    const executionMs = timeoutSec ? (timeoutSec + 60) * 1000 : JOB_DEADLINE_MS;
    const submitted = await fetchJson(`${base}/v1/jobs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, sourcePath, outDir, timeoutSec }),
    });
    const id = submitted.id;
    if (!id) throw new Error('原生解析服务未返回任务 id');
    onStage?.('CONVERTING');
    const queueDeadline = Date.now() + JOB_DEADLINE_MS;
    let executionDeadline = submitted.state === 'running' ? Date.now() + executionMs : null;
    const maxAttempts = Number.isInteger(submitted.maxAttempts) && submitted.maxAttempts <= 5
      ? submitted.maxAttempts : 1;
    let attempt = 1;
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
      if (view.state === 'running') {
        executionDeadline ??= Date.now() + executionMs;
        // The service reuses the job ID but starts a new timer on each retry.
        if (Number.isInteger(view.attempts) && view.attempts > attempt && view.attempts <= maxAttempts) {
          attempt = view.attempts;
          executionDeadline = Date.now() + executionMs;
        }
      }
      await sleep(500);
    }
    if (view.state !== 'succeeded') {
      await fetchJson(`${base}/v1/jobs/${id}/cancel`, { method: 'POST' }).catch(() => {});
      throw new Error(executionDeadline === null ? '原生解析排队超时' : '原生解析执行超时');
    }
    const { artifactManifest, stepExported } = view.result ?? {};
    if (artifactManifest?.schemaVersion !== acquisitionSchema
        || artifactManifest.jobId !== id || !Number.isSafeInteger(view.attempts) || view.attempts < 1
        || artifactManifest.attemptId !== view.attempts || artifactManifest.sourceSha256 !== sourceSha256
        || (kind === 'parse' && typeof stepExported !== 'boolean')) {
      throw new Error('原生解析证据的作业、尝试或原件摘要不匹配。');
    }
    return materializeCadAcquisition(folder, kind, sourceSha256, artifactManifest, stepExported,
      name => readFile(join(outDir, name)));
  }
  const parse = (folder, onStage) => acquire(folder, onStage, 'parse');
  parse.geometry = (folder, sourceSha256, onStage) => acquire(folder, onStage, 'geometry', sourceSha256);
  return parse;
}
