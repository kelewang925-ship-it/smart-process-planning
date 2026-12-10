import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { acquisitionSchema, materializeCadAcquisition, sha256 } from './cadAcquisition.js';
import { createNativeCatiaClient } from './nativeCatiaClient.js';

const transferSchema = 'cad-evidence-manifest/v1';
const transferLimit = 64 * 1024 * 1024;
const artifactNames = { NATIVE_MODEL: 'native-model.json', STEP: 'input.step', NATIVE_GEOMETRY: 'native-geometry.json' };
const scopeFields = ['jobId', 'taskId', 'attemptId', 'leaseId', 'sourceSha256', 'kind'];
const id = value => typeof value === 'string' && /^[a-z\d_-]{1,128}$/i.test(value);
const digest = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const remoteErrors = {
  AGENT_OFFLINE: '授权的 CATIA 连接器离线。',
  CATIA_NOT_RUNNING: '工艺员本机的 CATIA 会话尚未启动。',
  CATIA_LICENSE_BLOCKED: '工艺员本机的 CATIA 会话需要许可。',
  COM_HUNG: '工艺员本机的 CATIA 调用未返回。',
  LEASE_EXPIRED: '远程 CAD 任务租约已过期。',
  CANCELLED: '远程 CAD 任务已取消。',
  UPLOAD_INCOMPLETE: '远程 CAD 证据传输未完成。',
  REMOTE_CAD_ACQUISITION_FAILED: '远程 CAD 采集未完成。',
  REMOTE_CAD_TRANSPORT_FAILED: '无法完成远程 CAD 任务通信。',
};

function remoteError(code, fallback) {
  const safeCode = typeof code === 'string' && Object.hasOwn(remoteErrors, code) ? code : fallback;
  return Object.assign(new Error(remoteErrors[safeCode]), { code: safeCode });
}

async function callTransport(call) {
  try {
    return await call();
  } catch (error) {
    // Broker exception messages may contain workstation paths or transitory access details.
    throw remoteError(error?.code, 'REMOTE_CAD_TRANSPORT_FAILED');
  }
}

function verifyRemoteManifest(manifest, scope) {
  if (manifest?.schemaVersion !== transferSchema || scopeFields.some(field => manifest[field] !== scope[field])) {
    throw new Error('远程 CAD 证据的作业、任务、尝试、租约或原件摘要不匹配。');
  }
  const { completion, artifacts } = manifest;
  if (completion === 'FAILED' || completion === 'UNAVAILABLE') {
    throw remoteError(manifest.error?.code, 'REMOTE_CAD_ACQUISITION_FAILED');
  }
  const allowed = scope.kind === 'parse'
    ? completion === 'COMPLETE' ? ['NATIVE_MODEL', 'STEP'] : completion === 'PARTIAL' ? ['NATIVE_MODEL'] : []
    : completion === 'COMPLETE' ? ['NATIVE_GEOMETRY'] : [];
  if (!allowed.length || !Array.isArray(artifacts) || artifacts.length !== allowed.length) {
    throw new Error('远程 CAD 采集未返回可登记的完整或部分结果。');
  }
  const entries = new Map();
  const identifiers = new Set();
  for (const artifact of artifacts) {
    const { kind, artifactId, sha256, size, status, parents } = artifact ?? {};
    if (!allowed.includes(kind) || entries.has(artifactNames[kind]) || identifiers.has(artifactId)
        || !id(artifactId) || !digest(sha256) || !Number.isSafeInteger(size) || size <= 0 || size > transferLimit
        || status !== 'AVAILABLE' || Object.keys(parents ?? {}).length !== 1
        || parents['source.CATPart'] !== scope.sourceSha256) {
      throw new Error('远程 CAD 产物清单的身份、大小或父摘要无效。');
    }
    identifiers.add(artifactId);
    entries.set(artifactNames[kind], { artifactId, size, sha256, parents: { 'source.CATPart': scope.sourceSha256 } });
  }
  return entries;
}

function createRemoteAgent(transport) {
  if (['submit', 'wait', 'download'].some(name => typeof transport[name] !== 'function')) {
    throw new TypeError('Remote CAD transport requires submit, wait and download');
  }
  async function acquire(folder, kind, jobId, onStage, expectedSource) {
    if (!id(jobId)) throw new Error('远程 CAD 作业身份无效。');
    const source = await readFile(join(folder, 'source.CATPart'));
    const sourceSha256 = sha256(source);
    if (expectedSource && expectedSource !== sourceSha256) {
      throw new Error('Remote CATIA source changed between acquisitions');
    }
    // The transport is a trusted server-side broker adapter. Only bytes and opaque identities cross this boundary.
    const submit = Object.freeze({ jobId, kind, sourceSha256 });
    const { taskId, attemptId, leaseId } = await callTransport(() => transport.submit(submit, source)) ?? {};
    if (!id(taskId) || !Number.isSafeInteger(attemptId) || attemptId < 1 || !id(leaseId)) {
      throw new Error('远程 CAD 任务或租约无效。');
    }
    if (kind === 'parse') onStage?.('CONVERTING');
    const scope = Object.freeze({ ...submit, taskId, attemptId, leaseId });
    const files = verifyRemoteManifest(await callTransport(() => transport.wait(scope)), scope);
    const artifactManifest = { schemaVersion: acquisitionSchema, jobId: taskId, attemptId, sourceSha256,
      artifacts: Object.fromEntries([...files].map(([name, { sha256, parents }]) => [name, { sha256, parents }])) };
    return materializeCadAcquisition(folder, kind, sourceSha256, artifactManifest, files.has('input.step'), async name => {
      const { artifactId, size, sha256 } = files.get(name);
      const bytes = await callTransport(() => transport.download(scope, { artifactId, size, sha256 }));
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== size) {
        throw new Error(`远程 CAD 证据 ${name} 的字节数不匹配。`);
      }
      return Buffer.from(bytes);
    });
  }
  return {
    mode: 'REMOTE_AGENT',
    parse: (folder, onStage, jobId) => acquire(folder, 'parse', jobId, onStage),
    geometry: (folder, sourceSha256, onStage, jobId) => acquire(folder, 'geometry', jobId, onStage, sourceSha256),
  };
}

export function createCadProviders({ nativeCatiaUrl, remoteCadTransport } = {}) {
  const local = createNativeCatiaClient(nativeCatiaUrl);
  const catia = remoteCadTransport ? createRemoteAgent(remoteCadTransport)
    : local ? { mode: 'LOCAL_CATIA', parse: local, geometry: local.geometry } : null;
  const providers = { STEP: { mode: 'STEP_ONLY' }, CATIA_FOLDER: { mode: 'CATIA_FOLDER' }, CATPART: catia };
  return inputKind => Object.hasOwn(providers, inputKind) ? providers[inputKind] : null;
}
