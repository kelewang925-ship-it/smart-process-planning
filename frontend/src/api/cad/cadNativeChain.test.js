// @vitest-environment node
// S1 复现与回归：CATPart 原生证据必须进入查询/审核/归档/重解析同一条链路。
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import { cadArtifactHashes, createLocalCadAnalysis } from './localCadAnalysis.js';
import { cadEvidenceFiles, copyCadEvidence, loadCadEvidence } from './cadEvidence.js';
import { createNativeCatiaClient } from './nativeCatiaClient.js';
import { manufacturingPlanningFacts } from './manufacturingModel.js';
import { catpartResultFixture, nativeModelFixture } from '../../../tests/fixtures/nativeModel.js';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const ownerDir = directory => join(directory, sha256('U-01'));

async function writeFixtureJob(directory, { jobId, native, result }) {
  const folder = join(ownerDir(directory), jobId);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'source.CATPart'), 'catpart-bytes');
  await writeFile(join(folder, 'input.step'), 'step-bytes');
  await writeFile(join(folder, 'model.glb'), 'glb-bytes');
  await writeFile(join(folder, 'result.json'), JSON.stringify(result));
  if (native) await writeFile(join(folder, 'native-model.json'), JSON.stringify(native));
  const job = { jobId, fileName: 'DEMO-001.CATPart', fileSize: 13, inputKind: 'CATPART', status: 'SUCCEEDED',
    stages: [{ name: 'QUEUED', startedAt: Date.now() }] };
  job.artifactHashes = await cadArtifactHashes(folder, job);
  await writeFile(join(folder, 'job.json'), JSON.stringify(job));
  return { folder, job };
}

test('loads CATPart native evidence through the same entry used by query, review and archive', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-evidence-'));
  const { folder, job } = await writeFixtureJob(directory, {
    jobId: '11111111-1111-4111-8111-111111111111', native: nativeModelFixture(), result: catpartResultFixture(),
  });
  // 复现：CATPart 作业过去在审核/保存分支被当作"没有识别包"处理。
  expect(cadEvidenceFiles(job)).toEqual({ native: 'native-model.json' });
  const evidence = await loadCadEvidence(folder, job);
  expect(evidence.pmi).toHaveLength(7);
  expect(evidence.source).toBe('CATIA_COM');
  // STEP 作业与缺失证据都返回 null，不伪造空包。
  expect(await loadCadEvidence(folder, { ...job, inputKind: 'STEP' })).toBe(null);
  expect(await loadCadEvidence(join(folder, 'missing'), job)).toBe(null);
});

test('registers native-model.json in the evidence hashes and rejects tampering', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-hash-'));
  const jobId = '22222222-2222-4222-8222-222222222222';
  const { folder, job } = await writeFixtureJob(directory, { jobId, native: nativeModelFixture(), result: catpartResultFixture() });
  expect(job.artifactHashes.native).toBe(sha256(JSON.stringify(nativeModelFixture())));
  // 原生证据被改写后必须被判定为证据变化。
  await writeFile(join(folder, 'native-model.json'), JSON.stringify({ ...nativeModelFixture(), issues: [{ kind: 'TAMPERED' }] }));
  await expect(cadArtifactHashes(folder, job).then(next =>
    Object.entries(next).filter(([key, digest]) => job.artifactHashes[key] !== digest))).resolves.not.toHaveLength(0);
  expect(await stat(join(folder, 'native-model.json'))).toBeTruthy();
});

test('copies the whole CATPart evidence set into a reparse job', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cad-copy-'));
  const source = join(root, 'source');
  const target = join(root, 'target');
  await mkdir(source, { recursive: true });
  await mkdir(target, { recursive: true });
  await writeFile(join(source, 'source.CATPart'), 'catpart-bytes');
  await writeFile(join(source, 'input.step'), 'step-bytes');
  await writeFile(join(source, 'native-model.json'), JSON.stringify(nativeModelFixture()));
  const copied = await copyCadEvidence(source, target, { inputKind: 'CATPART' });
  expect(copied).toEqual(['native-model.json']);
  // 关键：重解析不得丢失原生证据，否则 PMI 与材料在第二次解析后消失。
  expect(JSON.parse(await readFile(join(target, 'native-model.json'), 'utf8')).pmi.annotations).toHaveLength(7);
});

test('keeps native evidence and reports step export failure instead of discarding the job', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cad-client-'));
  const folder = join(root, 'job');
  const outDir = join(folder, 'native');
  await mkdir(outDir, { recursive: true });
  const source = 'catpart-bytes';
  const sourceSha256 = sha256(source);
  const nativeModel = JSON.stringify({ ...nativeModelFixture(), schemaVersion: 'langworld.catia-native-model/v1',
    source: { sha256: sourceSha256 } });
  await writeFile(join(folder, 'source.CATPart'), source);
  await writeFile(join(outDir, 'native-model.json'), nativeModel);
  const result = { artifacts: ['native-model.json'], stepExported: false, artifactManifest: {
    schemaVersion: 'langworld.catia-acquisition/v1', jobId: 'job-1', attemptId: 1, sourceSha256,
    artifacts: { 'native-model.json': { sha256: sha256(nativeModel), parents: { 'source.CATPart': sourceSha256 } } },
  } };
  const responses = [
    { id: 'job-1', state: 'queued' },
    // 服务端采集成功但 STEP 导出失败：artifacts 只有 native-model.json。
    { id: 'job-1', attempts: 1, state: 'succeeded', result },
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => responses.shift() });
  try {
    const client = createNativeCatiaClient('http://127.0.0.1:8710');
    const parsed = await client(folder, () => {});
    expect(parsed.stepExported).toBe(false);
    expect(parsed.artifactManifest).toEqual(result.artifactManifest);
    expect(parsed.native.pmi.annotations).toHaveLength(7);
    expect(JSON.parse(await readFile(join(folder, 'native-model.json'), 'utf8')).pmi.annotations).toHaveLength(7);
    await expect(stat(join(folder, 'input.step'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test.each([
  { timeout: undefined, finish: 410_000, attempt: 1 },
  { timeout: 900, finish: 850_000, attempt: 1 },
  { timeout: undefined, finish: 787_000, attempt: 2 },
])('gives queued geometry a deadline per CATIA attempt ($timeout, $attempt)', async ({ timeout, finish, attempt }) => {
  if (timeout) vi.stubEnv('CAD_NATIVE_GEOMETRY_TIMEOUT_SEC', String(timeout));
  else vi.stubEnv('CAD_NATIVE_GEOMETRY_TIMEOUT_SEC', '');
  const folder = await mkdtemp(join(tmpdir(), 'cad-geometry-queue-'));
  const outDir = join(folder, 'native-geometry');
  await mkdir(outDir);
  const source = 'catpart-bytes';
  const sourceSha256 = sha256(source);
  const native = JSON.stringify({ schemaVersion: 'langworld.native-geometry/v1', source: { sha256: sourceSha256 } });
  await writeFile(join(folder, 'source.CATPart'), source);
  await writeFile(join(outDir, 'native-geometry.json'), native);
  const id = 'geo-job';
  const views = [
    { now: 0, state: 'queued', maxAttempts: 2 },
    { now: 200_000, state: 'running', attempts: 1 },
    ...(attempt === 2 ? [{ now: 503_000, state: 'running', attempts: 2 }] : []),
    { now: finish - 10_000, state: 'running', attempts: attempt },
    { now: finish, state: 'succeeded', attempts: attempt, result: { artifactManifest: {
      schemaVersion: 'langworld.catia-acquisition/v1', jobId: id, attemptId: attempt, sourceSha256,
      artifacts: { 'native-geometry.json': { sha256: sha256(native), parents: { 'source.CATPart': sourceSha256 } } },
    } } },
  ];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const { now, ...view } = views.shift();
    vi.setSystemTime(now);
    return { ok: true, json: async () => ({ id, kind: 'geometry', ...view }) };
  });
  try {
    const result = await createNativeCatiaClient('http://127.0.0.1:8710').geometry(folder, sourceSha256);
    expect(result.artifactManifest.jobId).toBe(id);
    expect(request).toHaveBeenCalledTimes(3 + attempt);
    expect(JSON.parse(request.mock.calls[0][1].body).timeoutSec).toBe(timeout);
  } finally {
    vi.unstubAllEnvs();
    request.mockRestore();
    vi.useRealTimers();
  }
});

test('repeated updates from the same CATIA attempt cannot prolong the deadline', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cad-geometry-limit-'));
  await writeFile(join(folder, 'source.CATPart'), 'part');
  vi.stubEnv('CAD_NATIVE_GEOMETRY_TIMEOUT_SEC', '');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
  const times = [0, 300_000, 361_000];
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (url.endsWith('/cancel')) return { ok: true, json: async () => ({}) };
    if (!times.length) throw new Error('Unexpected poll after deadline');
    vi.setSystemTime(times.shift());
    return { ok: true, json: async () => ({ id: 'job', state: 'running', attempts: 1, maxAttempts: 2 }) };
  });
  try {
    await expect(createNativeCatiaClient('http://127.0.0.1:8710').geometry(folder, sha256('part')))
      .rejects.toThrow('原生解析执行超时');
    expect(request.mock.calls.at(-1)[0]).toMatch(/\/job\/cancel$/);
  } finally {
    request.mockRestore();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

test.each([
  ['request timeout', new DOMException('Poll interrupted', 'TimeoutError')],
  ['socket reset', new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } })],
])('resumes CATIA polling after a %s without submitting another job', async (_label, pollError) => {
  const folder = await mkdtemp(join(tmpdir(), 'cad-geometry-poll-'));
  const outDir = join(folder, 'native-geometry');
  await mkdir(outDir);
  const source = 'catpart-bytes';
  const sourceSha256 = sha256(source);
  const native = JSON.stringify({ schemaVersion: 'langworld.native-geometry/v1', source: { sha256: sourceSha256 } });
  await writeFile(join(folder, 'source.CATPart'), source);
  await writeFile(join(outDir, 'native-geometry.json'), native);
  const id = 'geometry-once';
  const response = view => ({ ok: true, json: async () => ({ id, kind: 'geometry', ...view }) });
  const request = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response({ state: 'queued' }))
    .mockRejectedValueOnce(pollError)
    .mockResolvedValueOnce(response({ state: 'succeeded', attempts: 1, result: { artifactManifest: {
      schemaVersion: 'langworld.catia-acquisition/v1', jobId: id, attemptId: 1, sourceSha256,
      artifacts: { 'native-geometry.json': { sha256: sha256(native), parents: { 'source.CATPart': sourceSha256 } } },
    } } }));
  try {
    const result = await createNativeCatiaClient('http://127.0.0.1:8710').geometry(folder, sourceSha256);
    expect(result.artifactManifest.jobId).toBe(id);
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/v1/jobs', '/v1/jobs/geometry-once', '/v1/jobs/geometry-once',
    ]);
  } finally {
    request.mockRestore();
  }
});

test('rejects a STEP whose bytes differ from the CATIA attempt manifest', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'cad-client-mixed-'));
  const outDir = join(folder, 'native');
  await mkdir(outDir);
  const source = 'catpart-bytes';
  const sourceSha256 = sha256(source);
  const native = JSON.stringify({ ...nativeModelFixture(), schemaVersion: 'langworld.catia-native-model/v1',
    source: { sha256: sourceSha256 } });
  await writeFile(join(folder, 'source.CATPart'), source);
  await writeFile(join(outDir, 'native-model.json'), native);
  await writeFile(join(outDir, 'input.step'), 'different-step');
  const view = { id: 'job-1', attempts: 1, state: 'succeeded', result: {
    stepExported: true, artifacts: ['native-model.json', 'input.step'], artifactManifest: {
      schemaVersion: 'langworld.catia-acquisition/v1', jobId: 'job-1', attemptId: 1, sourceSha256,
      artifacts: {
        'native-model.json': { sha256: sha256(native), parents: { 'source.CATPart': sourceSha256 } },
        'input.step': { sha256: sha256('registered-step'), parents: { 'source.CATPart': sourceSha256 } },
      },
    },
  } };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => view });
  try {
    await expect(createNativeCatiaClient('http://127.0.0.1:8710')(folder))
      .rejects.toThrow(/input.step/);
    await expect(stat(join(folder, 'input.step'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('lets query, review and archive see the same CATPart manufacturing requirements', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-chain-'));
  const jobId = '33333333-3333-4333-8333-333333333333';
  const db = { settings: {} };
  const store = { transaction: operation => operation(db) };
  const { folder, job } = await writeFixtureJob(directory, { jobId, native: nativeModelFixture(), result: catpartResultFixture() });
  const analysis = createLocalCadAnalysis({ directory, store, python: 'python' });

  const view = await analysis({ method: 'GET', jobId, role: 'planner' });
  expect(view.recognitionFolder?.pmi).toHaveLength(7);
  expect(view.result).not.toBeNull();

  // 复现 AUD-06：页面能看到的原生要求，审核接口过去返回"要求不存在"。
  const reviewed = await analysis({ method: 'POST', jobId, action: 'review', role: 'planner', data: {
    operation: 'reviewManufacturingRequirement', requirementId: 'catia:标注集.1/尺寸.3', status: 'confirmed',
    value: '⌀15 +0.14/0 mm', reason: '核对设计图纸', expectedRevision: 0,
    normalizedValue: { dimensionType: 'diameter', nominalValue: 15, unit: 'mm', upperDeviation: 0.14, lowerDeviation: 0 },
    target: { scopeType: 'face', faceIds: ['F1'], featureIds: ['M-1'] },
  } });
  const afterMaterial = await analysis({ method: 'POST', jobId, action: 'review', role: 'planner', data: {
    operation: 'reviewManufacturingRequirement', requirementId: 'catia:requirements:material:0', status: 'confirmed',
    value: '40Cr/GJB-0000', reason: '核对材料标注', expectedRevision: reviewed.revision,
    normalizedValue: { grade: '40Cr/GJB-0000' },
  } });

  const saved = await analysis({ method: 'POST', jobId, action: 'save-result', role: 'planner',
    data: { draft: false, expectedRevision: afterMaterial.revision } });
  const [archive] = db['cad-results'];
  expect(archive.id).toBe(saved.id);
  const model = archive.payload.manufacturingModel;
  // 复现 AUD-06/AUD-07：归档过去对 CATPart 丢掉整套原生证据。
  expect(archive.payload.catia.pmi).toHaveLength(7);
  expect(model.source).toMatchObject({ format: 'CATPART', pmiSource: 'CATIA_COM' });
  expect(model.assets.native.sha256).toBe(job.artifactHashes.native);
  expect(model.part.material).toBe('40Cr/GJB-0000');
  // 复现 AUD-08 数据一致性：已确认的原生制造要求必须进入工艺推理事实。
  const facts = manufacturingPlanningFacts(model);
  expect(facts.requirements.find(row => row.id === 'catia:标注集.1/尺寸.3')).toMatchObject({
    kind: 'dimensional_size', featureIds: ['M-1'],
    normalizedValue: { dimensionType: 'diameter', nominalValue: 15, unit: 'mm', upperDeviation: 0.14, lowerDeviation: 0 },
  });
  expect(facts.requirements.map(row => row.id)).toContain('catia:requirements:material:0');
  expect(await readFile(join(folder, 'review.json'), 'utf8')).toContain('catia:标注集.1/尺寸.3');
});

test('refuses to archive a job whose geometry never parsed (native-only partial result)', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-partial-'));
  const jobId = '44444444-4444-4444-8444-444444444444';
  const folder = join(ownerDir(directory), jobId);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'source.CATPart'), 'catpart-bytes');
  await writeFile(join(folder, 'native-model.json'), JSON.stringify(nativeModelFixture()));
  const job = { jobId, fileName: 'DEMO-001.CATPart', fileSize: 13, inputKind: 'CATPART', status: 'FAILED',
    completion: 'PARTIAL', engineMode: 'NATIVE_ONLY', artifactHashes: { native: sha256(JSON.stringify(nativeModelFixture())) },
    error: { code: 'CATIA_STEP_EXPORT_FAILED', message: '原生证据已保留' }, stages: [] };
  await writeFile(join(folder, 'job.json'), JSON.stringify(job));
  const analysis = createLocalCadAnalysis({ directory, store: { transaction: operation => operation({ settings: {} }) }, python: 'python' });
  const view = await analysis({ method: 'GET', jobId, role: 'planner' });
  expect(view.completion).toBe('PARTIAL');
  expect(view.recognitionFolder.pmi).toHaveLength(7);
  await expect(analysis({ method: 'POST', jobId, action: 'save-result', role: 'planner', data: { draft: true } }))
    .rejects.toMatchObject({ code: 'CAD_NOT_READY' });
});
