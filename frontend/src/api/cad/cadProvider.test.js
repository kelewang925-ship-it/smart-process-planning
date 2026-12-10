// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { createCadProviders } from './cadProvider.js';
import { createLocalCadAnalysis } from './localCadAnalysis.js';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const source = Buffer.from('synthetic CATPart');
const sourceSha256 = sha256(source);
const folders = [];
const jobId = 'cad-development-job';

async function createFolder() {
  const folder = await mkdtemp(join(tmpdir(), 'cad-provider-'));
  folders.push(folder);
  await writeFile(join(folder, 'source.CATPart'), source);
  return folder;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

function transportFixture(kind = 'parse', completion = 'COMPLETE') {
  const task = { taskId: kind + '-task', attemptId: 2, leaseId: 'local-lease' };
  const files = {
    [kind === 'parse' ? 'MODEL' : 'GEOMETRY']: Buffer.from(JSON.stringify({
      schemaVersion: kind === 'parse' ? 'langworld.catia-native-model/v1' : 'langworld.native-geometry/v1',
      source: { sha256: sourceSha256 },
    })),
    ...(kind === 'parse' && completion === 'COMPLETE' ? { STEP: Buffer.from('ISO-10303-21;') } : {}),
  };
  const artifactKinds = { MODEL: 'NATIVE_MODEL', GEOMETRY: 'NATIVE_GEOMETRY', STEP: 'STEP' };
  const manifest = {
    schemaVersion: 'cad-evidence-manifest/v1', ...task, kind, jobId, sourceSha256, completion,
    artifacts: Object.entries(files).map(([name, bytes]) => ({
      kind: artifactKinds[name], artifactId: name + '-artifact', sha256: sha256(bytes),
      size: bytes.byteLength, status: 'AVAILABLE', parents: { 'source.CATPart': sourceSha256 },
    })),
  };
  const transport = {
    submit: vi.fn().mockResolvedValue(task),
    wait: vi.fn().mockResolvedValue(manifest),
    download: vi.fn(async (_ref, artifact) => files[artifact.artifactId.split('-')[0]]),
  };
  return { files, manifest, task, transport };
}

test('selects local or remote CATIA while STEP and legacy bundle bypass CATIA', async () => {
  const local = createCadProviders({ nativeCatiaUrl: 'http://127.0.0.1:8710' });
  expect(local('CATPART').mode).toBe('LOCAL_CATIA');
  expect(local('CATPART').parse).toBeTypeOf('function');
  expect(local('STEP')).toEqual({ mode: 'STEP_ONLY' });
  expect(local('CATIA_FOLDER')).toEqual({ mode: 'CATIA_FOLDER' });
  expect(createCadProviders()('CATPART')).toBeNull();
  const { transport } = transportFixture();
  const remote = createCadProviders({ remoteCadTransport: transport });
  expect(remote('CATPART').mode).toBe('REMOTE_AGENT');
  expect(remote('STEP')).toEqual({ mode: 'STEP_ONLY' });
  expect(remote('CATIA_FOLDER')).toEqual({ mode: 'CATIA_FOLDER' });
  expect(transport.submit).not.toHaveBeenCalled();
});

test('transfers source bytes and pins downloads to a job, task, attempt and lease without shared paths', async () => {
  const folder = await createFolder();
  const { transport, task, files } = transportFixture();
  const parsed = await createCadProviders({ remoteCadTransport: transport })('CATPART').parse(folder, undefined, jobId);
  expect(transport.submit.mock.calls).toEqual([[{ jobId, kind: 'parse', sourceSha256 }, source]]);
  expect(transport.wait.mock.calls).toEqual([[{ ...task, jobId, kind: 'parse', sourceSha256 }]]);
  expect(transport.download).toHaveBeenCalledTimes(2);
  expect(transport.download.mock.calls[1]).toEqual([
    { ...task, jobId, kind: 'parse', sourceSha256 },
    { artifactId: 'STEP-artifact', size: files.STEP.byteLength, sha256: sha256(files.STEP) },
  ]);
  expect(parsed.stepExported).toBe(true);
  expect(parsed.artifactManifest).toMatchObject({ schemaVersion: 'langworld.catia-acquisition/v1',
    jobId: task.taskId, attemptId: task.attemptId, sourceSha256 });
  await expect(readFile(join(folder, 'native-model.json'))).resolves.toEqual(files.MODEL);
  await expect(readFile(join(folder, 'input.step'))).resolves.toEqual(files.STEP);
});

test('keeps remote native evidence on a partial result and separately pins geometry to that source', async () => {
  const folder = await createFolder();
  const partial = transportFixture('parse', 'PARTIAL');
  const geometry = transportFixture('geometry');
  const partialClient = createCadProviders({ remoteCadTransport: partial.transport })('CATPART');
  expect(await partialClient.parse(folder, undefined, jobId)).toMatchObject({ stepExported: false });
  await expect(readFile(join(folder, 'input.step'))).rejects.toMatchObject({ code: 'ENOENT' });
  const geometryClient = createCadProviders({ remoteCadTransport: geometry.transport })('CATPART');
  await expect(geometryClient.geometry(folder, '0'.repeat(64), undefined, jobId)).rejects.toThrow(/source/i);
  expect(geometry.transport.submit).not.toHaveBeenCalled();
  const output = await geometryClient.geometry(folder, sourceSha256, undefined, jobId);
  expect(output.artifactManifest.jobId).toBe('geometry-task');
  await expect(readFile(join(folder, 'native-geometry.json'))).resolves.toEqual(geometry.files.GEOMETRY);
});

test.each(['jobId', 'taskId', 'attemptId', 'leaseId', 'sourceSha256', 'kind', 'parent', 'bytes', 'size', 'artifactId'])(
  'rejects unverified remote %s without publishing partial evidence',
  async field => {
    const folder = await createFolder();
    const { transport, manifest } = transportFixture();
    if (field === 'parent') manifest.artifacts[1].parents['source.CATPart'] = '0'.repeat(64);
    else if (field === 'bytes') transport.download.mockResolvedValueOnce(Buffer.from('changed'));
    else if (field === 'size') manifest.artifacts[1].size++;
    else if (field === 'artifactId') manifest.artifacts[1].artifactId = 'D:\\CATPart\\input.step';
    else manifest[field] = 'elsewhere';
    await expect(createCadProviders({ remoteCadTransport: transport })('CATPART').parse(folder, undefined, jobId))
      .rejects.toThrow();
    await expect(readFile(join(folder, 'native-model.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(folder, 'input.step'))).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

test('rejects a changed original while transferring a remote result', async () => {
  const folder = await createFolder();
  const { transport, files } = transportFixture();
  transport.download.mockImplementationOnce(async () => {
    await writeFile(join(folder, 'source.CATPart'), 'changed during transfer');
    return files.MODEL;
  });
  await expect(createCadProviders({ remoteCadTransport: transport })('CATPART').parse(folder, undefined, jobId))
    .rejects.toThrow(/源文件摘要/);
  await expect(readFile(join(folder, 'native-model.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('retains established evidence when a later transfer would overwrite it', async () => {
  const folder = await createFolder();
  await writeFile(join(folder, 'input.step'), 'existing geometry');
  const { transport } = transportFixture();
  await expect(createCadProviders({ remoteCadTransport: transport })('CATPART').parse(folder, undefined, jobId))
    .rejects.toMatchObject({ code: 'EEXIST' });
  await expect(readFile(join(folder, 'input.step'), 'utf8')).resolves.toBe('existing geometry');
  await expect(readFile(join(folder, 'native-model.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('reports a scoped lease failure without reading artifacts or revealing broker paths', async () => {
  const folder = await createFolder();
  const { transport, manifest } = transportFixture();
  const client = createCadProviders({ remoteCadTransport: transport })('CATPART');
  transport.wait.mockResolvedValueOnce({ ...manifest, completion: 'FAILED', artifacts: [],
    error: { code: 'LEASE_EXPIRED', message: 'private local file path' } });
  await expect(client.parse(folder, undefined, jobId)).rejects.toMatchObject({ code: 'LEASE_EXPIRED' });
  expect(transport.download).not.toHaveBeenCalled();
  transport.submit.mockRejectedValueOnce(new Error('private local file path'));
  const failure = await client.parse(folder, undefined, jobId).catch(error => error);
  expect(failure).toMatchObject({ code: 'REMOTE_CAD_TRANSPORT_FAILED' });
  expect(failure.message).not.toContain('private local file path');
});

test('routes CATPart intake and fresh retry through the injected transport and preserves each partial result', async () => {
  const directory = await createFolder();
  const { transport, task, manifest } = transportFixture('parse', 'PARTIAL');
  transport.submit.mockImplementation(async request => {
    const receipt = { ...task, taskId: request.jobId + '-parse' };
    Object.assign(manifest, receipt, { jobId: request.jobId });
    return receipt;
  });
  const mockDb = { settings: {}, 'cad-results': [] };
  const analysis = createLocalCadAnalysis({ directory, remoteCadTransport: transport, nativeFusionEnabled: true,
    store: { transaction: handler => handler(mockDb) }, python: join(directory, 'not-invoked') });
  const data = new FormData();
  data.set('file', new Blob([source]), 'synthetic.CATPart');
  const { jobId } = await analysis({ method: 'POST', action: 'intake', data });
  expect(transport.submit).not.toHaveBeenCalled();
  await analysis({ method: 'POST', action: 'start', jobId });
  const checkPartial = id => vi.waitFor(async () => {
    const result = await analysis({ method: 'GET', jobId: id });
    expect(result).toMatchObject({ status: 'FAILED', completion: 'PARTIAL', engineMode: 'NATIVE_ONLY',
      fusionStatus: 'NOT_APPLICABLE', dataReadiness: 'NATIVE_ONLY', nativeEvidence: { available: true },
      error: { code: 'CATIA_STEP_EXPORT_FAILED' } });
  });
  await checkPartial(jobId);
  const retry = await analysis({ method: 'POST', action: 'retry', jobId });
  expect(retry.jobId).not.toBe(jobId);
  await checkPartial(retry.jobId);
  await checkPartial(jobId);
  expect(transport.submit.mock.calls).toEqual([jobId, retry.jobId].map(jobId =>
    [{ jobId, kind: 'parse', sourceSha256 }, source]));
});
