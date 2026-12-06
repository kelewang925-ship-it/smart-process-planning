import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { localDataPlugin } from '../src/api/localDataPlugin.js';
import { createLocalDataStore } from '../src/api/localDataStore.js';
import { localIdentity } from '../src/api/localAccounts.js';
import { cadArtifactHashes } from '../src/api/cad/localCadAnalysis.js';
import { jsonSha256 } from '../src/api/cad/manufacturingModel.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const python = process.argv[2] ? resolve(process.argv[2]) : 'python';
const sandbox = await mkdtemp(join(tmpdir(), 'process-inference-http-'));
const dataDir = join(sandbox, 'data');
await cp(join(root, 'frontend/src/api/data'), dataDir, { recursive: true });
const store = createLocalDataStore(dataDir);
const owner = await store.transaction(db => localIdentity(db, 'planner').person);
const jobId = randomUUID();
const ownerSegment = createHash('sha256').update(owner.id).digest('hex');
const source = join(root, 'backend/target/cad-analysis', ownerSegment, jobId);
const generated = new Set();
const taskId = 'smoke-' + jobId;
const archiveId = 'archive-' + jobId;
let server;

async function publishedFixture() {
  await mkdir(source, { recursive: true });
  await cp(join(root, 'piston_rod_samples/P02_radial_holes/model.step'), join(source, 'input.step'));
  const definitions = JSON.parse(await readFile(join(root, 'frontend/src/api/data/feature-library.json'), 'utf8'));
  await writeFile(join(source, 'feature-definitions.json'), JSON.stringify({ definitions }));
  execFileSync(python, ['-B', join(root, 'backend/cad-analysis/analyze.py'), source, 'STEP']);
  const analysis = JSON.parse(await readFile(join(source, 'result.json'), 'utf8'));
  const sha = await cadArtifactHashes(source, { inputKind: 'STEP' });
  const model = { schemaVersion: 2, source: { jobId, lineageId: jobId, reviewRevision: 1, format: 'STEP' }, part: { material: '45' },
    validation: { blockingIssues: [], issues: [] }, requirements: [], relations: [], datums: [], globalRequirements: [],
    assets: { source: { sha256: sha.original }, step: { sha256: sha.step }, result: { sha256: sha.result }, model: { sha256: sha.model } },
    features: analysis.features.filter(row => row.definition).map(row => ({ ...row, code: row.definition.code,
      name: row.definition.name, status: 'confirmed', childFeatureIds: [] })) };
  const payload = { schemaVersion: 2, manufacturingModel: model };
  await store.transaction(db => {
    const workflow = db['workflow-versions'].find(row => row.status === 'PUBLISHED');
    db.tasks.push({ id: taskId, owner: owner.name, ownerId: owner.id, analysisResultId: archiveId, analysisResultVersion: 1, revision: 1,
      scene: 'HTTP smoke', part: '轴类', taskMode: 'CAD', workflowVersionId: workflow.id ?? workflow.workflowId + ':' + workflow.version,
      nodeKey: (workflow.nodes ?? db['workflow-nodes'])[0].key });
    db['task-details'].push({ taskId });
    (db['cad-results'] ??= []).push({ id: archiveId, taskId, ownerId: owner.id, version: 1, status: 'published', jobId, lineageId: jobId,
      reviewRevision: 1, payload, modelSha256: jsonSha256(model), payloadSha256: jsonSha256(payload) });
    db.users.push({ id: 'smoke-viewer', name: 'Viewer fixture', roleId: 'viewer', status: '启用' });
    db.knowledge = [{ id: 'K-SMOKE', title: 'Testing only', scope: '企业级', status: '生效', reviewStatus: 'approved' }];
    db.rules = [{ id: 'R-SMOKE', title: 'Testing only', scope: '企业级', partType: '全部', status: '生效', reviewStatus: 'approved',
      enabled: true, ruleType: 'order', requirementLevel: '强制', order: { before: 'FACE', after: 'TURN' } }];
    db.resources = [['EQ', 'EQ-CNC-LATHE'], ['CT', 'CT-TURNING'], ['FX', 'FX-CHUCK'], ['MG', 'MG-MICROMETER']].map(([categoryCode, typeCode]) => ({
      id: 'FIXTURE-' + categoryCode, name: 'Testing only', categoryCode, typeCode, version: 1, recordLevel: 'asset', availabilityStatus: 'available',
      reviewStatus: 'approved', attributes: categoryCode === 'MG' ? { calibrationStatus: 'valid', calibrationDueDate: '2099-01-01',
        calibrationCertificate: 'fixture' } : {}, verifiedCapabilities: [{ result: 'matched', sourceRef: 'fixture',
        methodCodes: ['FACE', 'TURN', 'DRILL', 'INSPECT'], featureCodes: model.features.map(row => row.code), materialCodes: ['45'],
        specification: ({ EQ: { maxMachiningDiameterMm: 60, maxMachiningLengthMm: 200 }, CT: { diameterMm: { min: 5, max: 12 }, maxHoleDepthMm: 80 },
          FX: { clampDiameterMm: { min: 20, max: 60 }, workpieceLengthMm: { min: 20, max: 200 } }, MG: { rangeMm: { min: 0, max: 150 } } })[categoryCode] }],
    }));
  }, true);
}

try {
  await publishedFixture();
  const approvalKey = randomUUID() + randomUUID();
  const sent = [];
  const releaseOptions = { targetId: 'smoke-target', url: 'https://receiver.example.test/release', approvalKey, token: 'fixture',
    async send(target, options) {
      assert.equal(target.host, 'receiver.example.test');
      const body = JSON.parse(options.body);
      assert.ok(body.artifacts.every(row => row.stepBase64.length > 100 && row.drawingSvg.includes('<svg')));
      sent.push(options.headers['Idempotency-Key']);
      return sent.length === 1 ? new Response(null, { status: 503 }) : Response.json({ snapshotId: body.snapshot.id, receiptId: 'FIXTURE-RECEIPT' });
    } };
  server = await createServer({ configFile: false, root: join(root, 'frontend'),
    plugins: [localDataPlugin({ dataDir, cadAnalysisOptions: { python }, releaseOptions })], server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}/api/v1/tasks/${taskId}`;
  const request = (route, data, role = 'planner') => fetch(base + route, { method: data ? 'POST' : 'GET',
    headers: { 'X-Demo-Role': role, ...(data ? { 'Content-Type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
  async function json(route, data) {
    const response = await request(route, data);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  }
  const action = async (name, data) => json('/inference/' + name, { ...data, expectedRevision: (await json('/inference')).revision });
  const freeze = async diameter => json('/planning-input', { expectedRevision: (await json('/inference')).revision,
    conditions: { blank: '棒料', blankSource: 'HTTP test', blankDimensionsMm: [diameter, 170], batchSize: 1 } });
  await freeze(39);
  const undersized = await action('draft', { geometryMode: 'L2' });
  const rejected = (await action('review', { routeRevisionId: undersized.route.id })).route;
  const stagedFailure = await action('execute', { routeRevisionId: rejected.id, operationId: rejected.operations[0].id });
  await action('geometry', { routeRevisionId: rejected.id, checkpointId: stagedFailure.checkpoints[0].id });
  const failedGeometry = (await json('/inference')).run.checkpoints[0].geometry;
  assert.equal(failedGeometry.status, 'PENDING');
  assert.equal(failedGeometry.attempts, 1);
  assert.equal(failedGeometry.lastError.code, 'WORKPIECE_CALCULATION_FAILED');
  const input = await freeze(48);
  assert.equal(input.validation.readiness, 'ready_for_final_planning');
  const draft = await action('draft', { geometryMode: 'L2' });
  const { route } = await action('review', { routeRevisionId: draft.route.id });
  let run = await action('execute-all', { routeRevisionId: route.id });
  assert.deepEqual(run.checkpoints.map(row => row.operationId), route.operations.map(row => row.id));
  assert.ok(run.checkpoints.every(row => row.geometry.status === 'PENDING'));
  const outOfOrder = await request('/inference/geometry', { routeRevisionId: route.id,
    checkpointId: run.checkpoints[1].id, expectedRevision: (await json('/inference')).revision });
  assert.equal(outOfOrder.status, 409);
  for (const checkpoint of run.checkpoints) {
    run = await action('geometry', { routeRevisionId: route.id, checkpointId: checkpoint.id });
    const { geometry } = run.checkpoints.find(row => row.id === checkpoint.id);
    assert.equal(geometry.status, 'READY', JSON.stringify(geometry.lastError));
    generated.add(geometry.id);
  }
  assert.deepEqual((await json('/inference')).release.issues, []);
  assert.equal(run.report.verifiedScope, 'L2_TRIAL');
  const asset = `/inference/assets/${run.checkpoints[0].geometry.id}`;
  assert.match((await json(asset + '/drawing')).svg, /<svg/);
  const glb = await request(asset + '/after');
  assert.equal(glb.status, 200);
  assert.equal(Buffer.from(await glb.arrayBuffer()).subarray(0, 4).toString(), 'glTF');
  assert.equal((await request(asset + '/after', undefined, 'smoke-viewer')).status, 403);
  const selections = Object.fromEntries(route.operations.map(row => [row.id,
    (row.method === 'INSPECT' ? ['MG'] : ['EQ', 'CT', 'FX']).map(category => 'FIXTURE-' + category)]));
  const approval = { action: 'APPROVE', actorId: owner.id, approvalId: 'HTTP-APPROVAL', reviewedBy: 'fixture-reviewer', targetId: releaseOptions.targetId,
    expiresAt: new Date(Date.now() + 3600000).toISOString(), inputSha256: input.sha256, routeRevisionId: route.id, reportId: run.report.id,
    evidenceRef: 'fixture-only-evidence', selections };
  function sign(proof) {
    const encoded = Buffer.from(JSON.stringify(proof)).toString('base64url');
    return encoded + '.' + createHmac('sha256', approvalKey).update(encoded).digest('base64url');
  }
  const locked = await action('finalize', { reportId: run.report.id, purpose: 'FORMAL', approvalToken: sign(approval) });
  assert.equal(locked.snapshot.purpose, 'FORMAL');
  assert.deepEqual(sent, []);
  const command = { expectedRevision: (await json('')).revision, finalSnapshotId: locked.snapshot.id };
  assert.equal((await request('/deliveries', command)).status, 409);
  assert.deepEqual(sent, []);
  command.deliveryToken = sign({ action: 'DELIVER', actorId: owner.id, authorizationId: 'HTTP-SEND', targetId: releaseOptions.targetId,
    snapshotId: locked.snapshot.id, inputSha256: input.sha256, reportId: run.report.id, expiresAt: approval.expiresAt });
  assert.equal((await json('/deliveries', command)).status, 'FAILED');
  const delivered = await json('/deliveries', command);
  assert.equal(delivered.receipt, 'FIXTURE-RECEIPT');
  assert.equal((await json('/deliveries', command)).receipt, delivered.receipt);
  assert.deepEqual(sent, [delivered.idempotencyKey, delivered.idempotencyKey]);
  const superseded = await action('supersede', { snapshotId: locked.snapshot.id, authorizationToken: sign({ action: 'SUPERSEDE',
    actorId: owner.id, authorizationId: 'HTTP-SUPERSEDE', targetId: releaseOptions.targetId, snapshotId: locked.snapshot.id,
    inputSha256: input.sha256, reportId: locked.snapshot.reportId, expiresAt: approval.expiresAt }) });
  assert.equal(superseded.inputVersion, input.inputVersion + 1);
  assert.equal((await json('/inference')).run, null);
  assert.equal((await json('/deliveries'))[0].receipt, delivered.receipt);
  assert.match((await json(asset + '/drawing')).svg, /<svg/);
  process.stdout.write(`P02 HTTP complete: ${route.operations.length} OCCT states, authorization, signed snapshot, same-key retry and receipt replay\n`);
} finally {
  if (server) await server.close();
  for (const id of generated) await rm(join(root, 'backend/target/workpiece', ownerSegment, id), { force: true, recursive: true });
  await rm(source, { force: true, recursive: true });
  await rm(sandbox, { force: true, recursive: true });
}
