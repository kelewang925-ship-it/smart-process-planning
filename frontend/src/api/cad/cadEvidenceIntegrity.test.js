// @vitest-environment node
// S1.1 补验收：证据被删除/改写/损坏、重解析继承、状态口径、旧识别包来源、原生标识稳定性。
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { cadArtifactHashes, createCadAssetVerifier, createLocalCadAnalysis } from './localCadAnalysis.js';
import { loadCadEvidence } from './cadEvidence.js';
import { manufacturingRequirements } from './cadRequirements.js';
import { nativeRecognition } from './nativeRecognition.js';
import { catpartResultFixture, nativeModelFixture } from '../../../tests/fixtures/nativeModel.js';
import { writeFusionFixture } from '../../../tests/fixtures/cadFusion.js';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const ownerDir = directory => join(directory, sha256('U-01'));
const jobId = '44444444-4444-4444-8444-444444444444';

async function writeJob(directory, { engineMode = 'DUAL_SOURCE', fusionStatus = 'NOT_STARTED' } = {}) {
  const folder = join(ownerDir(directory), jobId);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'source.CATPart'), 'catpart-bytes');
  await writeFile(join(folder, 'input.step'), 'step-bytes');
  await writeFile(join(folder, 'model.glb'), 'glb-bytes');
  await writeFile(join(folder, 'result.json'), JSON.stringify(catpartResultFixture()));
  await writeFile(join(folder, 'native-model.json'), JSON.stringify(nativeModelFixture()));
  const job = { jobId, fileName: 'DEMO-001.CATPart', fileSize: 13, inputKind: 'CATPART', status: 'SUCCEEDED',
    engineMode, fusionStatus, completion: 'COMPLETE', dataReadiness: 'NATIVE_AND_GEOMETRY',
    stages: [{ name: 'QUEUED', startedAt: Date.now() }] };
  job.artifactHashes = await cadArtifactHashes(folder, job);
  await writeFile(join(folder, 'job.json'), JSON.stringify(job));
  return { folder, job };
}

const analysisFor = (directory, db = { settings: {} }) => createLocalCadAnalysis({
  directory, store: { transaction: operation => operation(db) }, python: 'python', catiaEnabled: true,
});

async function writeFusedJob(directory, options) {
  const { folder, job } = await writeJob(directory);
  const model = nativeModelFixture();
  model.schemaVersion = 'langworld.catia-native-model/v1';
  model.source.sha256 = sha256('catpart-bytes');
  await writeFile(join(folder, 'native-model.json'), JSON.stringify(model));
  const { metadata } = await writeFusionFixture(folder, job.jobId, options);
  const result = { ...catpartResultFixture(), nativeFusion: metadata };
  await writeFile(join(folder, 'result.json'), JSON.stringify(result));
  job.fusionStatus = 'VERIFIED';
  delete job.artifactHashes;
  return { folder, job, result };
}

test('archives the exact fusion graph and exposes only verified same-job PMI evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-fused-'));
  const { folder, job } = await writeFusedJob(directory);
  job.artifactHashes = await cadArtifactHashes(folder, job, { registerNewResult: true });
  await writeFile(join(folder, 'job.json'), JSON.stringify(job));
  const db = { settings: {} };
  const api = analysisFor(directory, db);
  const view = await api({ method: 'GET', jobId, role: 'planner' });
  expect(view.recognitionFolder.nativePmiFusion).toMatchObject({
    associations: { rows: [{ confirmedGeometryIds: [], candidateGeometryIds: ['S001-F000001'] }] },
    semantic: { entities: [{ nativeId: 'N-001' }] },
  });
  const saved = await api({ method: 'POST', jobId, action: 'save-result', role: 'planner',
    data: { draft: true, expectedRevision: 0 } });
  const entry = db['cad-results'].find(row => row.id === saved.id);
  const { payload } = entry;
  expect(payload.manufacturingModel.assets).toMatchObject({
    geometryContext: { ref: 'geometry-context.json', hashMode: 'file', sha256: job.artifactHashes.geometryContext },
    pmiAssociations: { ref: 'fusion/pmi-associations.json', hashMode: 'file', sha256: job.artifactHashes.pmiAssociations },
    evidenceIdentity: { ref: 'fusion/evidence-identity.json', hashMode: 'file', sha256: job.artifactHashes.evidenceIdentity },
  });
  expect(payload.manufacturingModel.source).toMatchObject({ semanticDigest: 'c'.repeat(64),
    evidenceIntegrityDigest: 'b'.repeat(64), partScopeKey: 'd'.repeat(64) });
  expect(payload.catia.nativePmiFusion).toBeUndefined();
  const verifyArchive = createCadAssetVerifier(directory);
  await expect(verifyArchive(entry)).resolves.toBeUndefined();
  await writeFile(join(folder, 'fusion/semantic-model.json'), '{"tampered":true}');
  await expect(api({ method: 'GET', jobId, role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
  await expect(api({ method: 'POST', action: 'save-result', jobId, role: 'planner', data: { draft: true, expectedRevision: 0 } }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
  await expect(verifyArchive(entry)).rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
});

test('refuses a foreign or altered fusion parent even when the outer pins agree', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-fused-forged-'));
  const { folder, job } = await writeFusedJob(directory, { transformAssociation: row => ({
    ...row, provenance: { ...row.provenance, parents: { ...row.provenance.parents, 'geometry-mappings.json': 'f'.repeat(64) } },
  }) });
  await expect(cadArtifactHashes(folder, job, { registerNewResult: true })).rejects.toMatchObject({ code: 'CAD_EVIDENCE_INVALID' });
});

test('keeps a verified historical fusion readable without promoting unregistered identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-fused-legacy-'));
  const { folder, job } = await writeFusedJob(directory, { legacy: true });
  await expect(cadArtifactHashes(folder, job)).rejects.toMatchObject({ code: 'CAD_EVIDENCE_INVALID' });
  job.artifactHashes = await cadArtifactHashes(folder, job, { registerNewResult: true });
  expect(job.artifactHashes.evidenceIdentity).toBeUndefined();
  await writeFile(join(folder, 'job.json'), JSON.stringify(job));
  const view = await analysisFor(directory)({ method: 'GET', jobId, role: 'planner' });
  expect(view.recognitionFolder.nativePmiFusion.associations.rows).toHaveLength(1);
  await rm(join(folder, 'fusion/geometry-mappings.json'));
  await expect(analysisFor(directory)({ method: 'GET', jobId, role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_MISSING' });
});

test('does not accept inferred fusion evidence embedded in a legacy CATIA folder', async () => {
  const pack = { source: 'CATIA_COM', schemaVersion: 'CATIA_COM_NATIVE', pmi: [{ id: 'legacy-1' }],
    nativePmiFusion: { associations: { rows: [{ status: 'VERIFIED' }] } } };
  const loaded = await loadCadEvidence('.', { inputKind: 'CATIA_FOLDER' }, { read: async () => pack });
  expect(loaded.nativePmiFusion).toBeUndefined();
  expect(loaded.source).toBe('CATIA_FOLDER');
  expect(loaded.schemaVersion).not.toBe('CATIA_COM_NATIVE');
  expect(loaded.pmi).toEqual(pack.pmi);
});

test('refuses to read a registered evidence file that was deleted', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-missing-'));
  const { folder } = await writeJob(directory);
  // 复现 S1.1-1：过去只有"能读出证据"时才校验，文件删掉反而跳过校验、当成没有原生数据。
  await rm(join(folder, 'native-model.json'));
  await expect(analysisFor(directory)({ method: 'GET', jobId, role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_MISSING' });
});

test('refuses to read a registered evidence file that was rewritten or corrupted', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-tamper-'));
  const { folder } = await writeJob(directory);
  const original = JSON.stringify(nativeModelFixture());
  await writeFile(join(folder, 'native-model.json'), original.replace('15', '150'));
  await expect(analysisFor(directory)({ method: 'GET', jobId, role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });

  await writeFile(join(folder, 'native-model.json'), '{"pmi": ');
  await expect(analysisFor(directory)({ method: 'GET', jobId, role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
});

test('keeps legacy jobs readable but marks unregistered evidence as unverified', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-legacy-'));
  const { folder, job } = await writeJob(directory);
  // 旧作业没有登记原生摘要：允许继续读，但必须显式标记未校验，不能假装已验证。
  await writeFile(join(folder, 'job.json'), JSON.stringify({ ...job, artifactHashes: { ...job.artifactHashes, native: undefined } }));
  const view = await analysisFor(directory)({ method: 'GET', jobId, role: 'planner' });
  expect(view.recognitionFolder.evidenceUnverified).toEqual(['native']);
  expect(view.recognitionFolder.pmi).toHaveLength(7);
});

test('refuses to carry tampered native evidence into a reparse job', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-reparse-'));
  const { folder, job } = await writeJob(directory);
  await writeFile(join(folder, 'native-model.json'), JSON.stringify({ ...nativeModelFixture(), pmi: { annotations: [] } }));
  // 复现 S1.1-1 的第二半：先复制再让新作业重算摘要，会把篡改洗成合法。
  await expect(analysisFor(directory)({ method: 'POST', jobId, action: 'retry', role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
  expect(job.artifactHashes.native).toBeTruthy();
});

test('carries verified native evidence into the reparse job with matching hashes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-reparse-ok-'));
  const { job } = await writeJob(directory);
  const analysis = analysisFor(directory);
  const next = await analysis({ method: 'POST', jobId, action: 'retry', role: 'planner' });
  const copy = join(ownerDir(directory), next.jobId);
  const copied = JSON.parse(await readFile(join(copy, 'native-model.json'), 'utf8'));
  expect(copied.pmi.annotations).toHaveLength(7);
  // 重解析作业在测试环境没有跑 Python，几何产物不存在；只核对被搬运的证据本身。
  const hashes = await cadArtifactHashes(copy, { ...next, inputKind: 'CATPART' },
    { keys: ['original', 'native'], requireAll: false });
  expect(hashes.native).toBe(job.artifactHashes.native);
  expect(next.jobId).not.toBe(jobId);
  expect(next.analysisLineageId ?? next.jobId).toBeTruthy();
});

test('rejects a changed original before creating a CATPart reparse job', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-reparse-source-'));
  const { folder } = await writeJob(directory);
  await writeFile(join(folder, 'source.CATPart'), 'other-catpart');
  await expect(analysisFor(directory)({ method: 'POST', jobId, action: 'retry', role: 'planner' }))
    .rejects.toMatchObject({ code: 'CAD_ASSET_HASH_MISMATCH' });
});

test('records dual source as NOT_STARTED fusion instead of claiming FUSED', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-status-'));
  const { folder, job } = await writeJob(directory, { engineMode: 'FUSED' });
  // 旧作业写的是 FUSED，读出来必须归一为"双源已获取、融合未开始"。
  const view = await analysisFor(directory)({ method: 'GET', jobId, role: 'planner' });
  expect(view.engineMode).toBe('DUAL_SOURCE');
  expect(view.fusionStatus ?? 'NOT_STARTED').toBe('NOT_STARTED');
  expect(view.completion).toBe('COMPLETE');
  expect(job.status).toBe('SUCCEEDED');
  expect(folder).toBeTruthy();
});

test('reports unavailable native geometry as partial and preserves the existing evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cad-partial-'));
  const { folder, job } = await writeJob(directory, { fusionStatus: 'UNAVAILABLE' });
  const view = await analysisFor(directory)({ method: 'GET', jobId, role: 'planner' });
  expect(view).toMatchObject({ status: 'SUCCEEDED', completion: 'PARTIAL', fusionStatus: 'UNAVAILABLE',
    dataReadiness: 'NATIVE_AND_GEOMETRY' });
  expect(view.recognitionFolder.pmi).toHaveLength(7);
  expect(JSON.parse(await readFile(join(folder, 'job.json'), 'utf8'))).toEqual(job);
});

test('keeps old CATIA recognition folder source, evidence reference and raw fields', async () => {
  // 结构与 零件解析文件/A092-0003.catia-recognition/pmi.json 一致（脱敏数值）。
  const folder = {
    partNumber: 'A092-0003', schemaVersion: 'langworld.catia-recognition/v1', pluginVersion: '1.1.3',
    checksums: { pmi_json: 'b'.repeat(64) }, requirements: {},
    pmi: [{ id: 'PMI001', name: '尺寸.3', kind: 'dimension', type: 'FTA_NonSemanticDimension', text: '尺寸.3',
      value: 15, tolerance: { mode: 0, type: null, fit: null, upper: 0, lower: 0, unspecified: true,
        fallback_standard: 'GB/T 1804' },
      prefix_suffix: '0.1', associated_feature_ids: ['Part/旋转体.1'], association_method: 'annotation_surface_feature',
      geometry_link: '确定', is_diameter: false, placement: { origin_mm: [0, 1291.5, 0] }, view: { name: '正视图' } }],
  };
  const result = catpartResultFixture();
  const [row] = manufacturingRequirements(result, { revision: 0, features: result.features, ignored: [] }, folder, 'JOB-1');
  expect(row).toMatchObject({ id: 'catia:PMI001', source: 'CATIA_FOLDER', canonicalKind: 'dimensional_size',
    sourceFeatureIds: ['Part/旋转体.1'] });
  // 证据必须指向识别包自己的 pmi.json，不能冒充 native-model.json。
  expect(row.evidence[0]).toMatchObject({ source: 'CATIA_FOLDER', ref: 'pmi.json', method: 'CATIA_FOLDER_PMI',
    pluginVersion: '1.1.3', pmiSha256: 'b'.repeat(64) });
  expect(row.rawText).toContain('GB/T 1804');
  // 原始字段必须保留：未注公差标准、配合、放置信息都不能因为统一契约被丢掉。
  expect(row.candidates[0].recognizedFields).toMatchObject({
    nominalValue: 15, unit: null, dimensionType: null,
    toleranceRaw: { upper: 0, lower: 0, unspecified: true, fallbackStandard: 'GB/T 1804' },
  });
  // 识别包没有声明单位与尺寸类别，不得生成可确认的结构化值。
  expect(row.candidates[0].normalizedValue).toBeUndefined();
  expect(row.evidence[0].raw.placement.origin_mm).toEqual([0, 1291.5, 0]);
});

test('keeps native annotation identity stable when enumeration order changes', async () => {
  const native = nativeModelFixture();
  const forward = nativeRecognition(native);
  const reversed = nativeRecognition({ ...native, pmi: { ...native.pmi, annotations: [...native.pmi.annotations].reverse() } });
  const ids = rows => rows.pmi.map(row => row.nativeId).sort();
  // 复现 S1.1-4：序号（N-001）会随枚举顺序整体平移，业务身份不能跟着动。
  expect(ids(forward)).toEqual(ids(reversed));
  expect(forward.pmi[0].id).not.toBe(reversed.pmi.at(-1).id);
  expect(forward.pmi.every(row => row.identityStability === 'STABLE')).toBe(true);
  expect(forward.pmi[0].ordinal).toBe(1);
  const requirements = folder => manufacturingRequirements(catpartResultFixture(),
    { revision: 0, features: catpartResultFixture().features, ignored: [] }, folder, 'JOB-1')
    .map(row => row.id).filter(id => id.startsWith('catia:')).sort();
  expect(requirements(forward)).toEqual(requirements(reversed));
});
