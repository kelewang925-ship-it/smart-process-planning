// @vitest-environment node
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { createAgentGateway } from './agentGateway.js';
import { createFeatureGovernance } from './featureGovernance.js';
import { createLocalDataStore } from './localDataStore.js';
import { createLocalCadAnalysis } from './cad/localCadAnalysis.js';
import { createLocalFeatureRuntime } from './cad/localFeatureRuntime.js';
import { assembleManufacturingModel } from './cad/manufacturingModel.js';
import { createLocalAgentRoutes } from './localAgentRoutes.js';

const runtime = { python: process.env.CAD_GOV_TEST_PYTHON, featureDocker: process.env.CAD_GOV_TEST_DOCKER,
  featureImage: process.env.CAD_GOV_TEST_IMAGE };
const exec = promisify(execFile);
const conflictStep = process.env.CAD_GOV_TEST_CONFLICT_STEP;
const live = process.env.CAD_GOV_TEST_LIVE === '1';
const syntheticAgent = process.env.CAD_GOV_TEST_SYNTHETIC_AGENT === '1';

async function configuredAgent(localOnly) {
  const { loadEnv } = await import('vite');
  const env = loadEnv('development', process.cwd(), 'AGENT_DEV_');
  const options = { baseUrl: env.AGENT_DEV_BASE_URL, token: env.AGENT_DEV_TOKEN, proxyTarget: env.AGENT_DEV_PROXY_TARGET };
  const gateway = createAgentGateway(options);
  if (!gateway.ready) throw new Error('未配置本机智能体地址或访问令牌。');
  if (localOnly && !gateway.localOnly) throw new Error('智能体代理上游不在本机，已阻断真实联调。');
  const settings = JSON.parse(await readFile(join(process.cwd(), 'src/api/data/settings.json'), 'utf8'));
  const agent = settings.agentConfigs?.find(row => row.id === settings.cadAnalysisAgent?.agentConfigId);
  const connection = settings.connections?.find(row => row.key === agent?.connectionKey && row.protocol === 'AGENT_API');
  if (!agent?.enabled || !agent.definitionId?.trim() || agent.kind !== 'CAD_ANALYSIS' ||
      agent.environment === 'prod' || !connection) throw new Error('请绑定已启用的非生产解析助手。');
  if (localOnly && !createAgentGateway({ ...options, proxyTarget: connection.endpoint }).localOnly) {
    throw new Error('已绑定的解析助手连接地址不在本机。');
  }
  return { options, definitionId: agent.definitionId, endpoint: connection.endpoint };
}

// Isolate this probe from all job data. Only these two fixed exercises can reach the configured gateway.
async function syntheticReplies() {
  const { options, definitionId, endpoint } = await configuredAgent(false);
  const gateway = createAgentGateway(options);
  const replies = new Map();
  for (const limit of [200, 220]) {
    const prompt = [
      '合成练习。请编写通用 JavaScript 平面识别函数。请勿调用工具，只返回 JSON 对象，不加 Markdown。',
      '字段 source 是完整的 function recognize(ctx, config) 源码字符串，explanation 是含条件与反例的中文说明。',
      '唯一几何接口 ctx.faces("plane") 返回含 id 和 areaMm2 的平面数组。每个面积大于等于 config.minArea 的平面独立输出一个候选。',
      '函数返回 {candidates:[{faceRoles:{surface:[面id]},parameters:{sizeMm2:面积数值}}]}，没有匹配时返回空候选数组。禁止外部依赖。',
      '还需返回如下两个顶层字段：config 为 {"minArea":' + limit + '}，outputs 为 [{"key":"sizeMm2","label":"面积","type":"number","required":true}]。',
    ].join('\n');
    let answer = '';
    for await (const event of gateway.execute({ definitionId, connection: { endpoint }, sessionId: randomUUID(), prompt })) {
      if (event.type === 'delta') answer += event.text;
      if (event.type === 'final') answer = event.text;
    }
    if (!answer.trim()) throw new Error('解析助手未返回合成题回复。');
    replies.set(limit, answer);
  }
  return limit => replies.get(limit);
}

async function fixtureAgent(prompts, generate) {
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/agent/executions' ||
        req.headers.authorization !== 'Bearer fixture' || req.headers.accept !== 'text/event-stream') {
      return res.writeHead(403).end();
    }
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) body += chunk;
      const { agentId, sessionId, prompt } = JSON.parse(body);
      if (agentId !== 'fixture-agent' || !sessionId || !prompt) return res.writeHead(400).end();
      prompts.push(prompt);
      const answer = generate(prompts.length === 1 ? 200 : 220);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const delta of [answer.slice(0, 30), answer.slice(30)]) {
        res.write('data: ' + JSON.stringify({ type: 'TEXT_BLOCK_DELTA', delta }) + '\n\n');
      }
      res.end('data: {"type":"AGENT_END"}\n\n');
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

test.skipIf(!live && !syntheticAgent && Object.values(runtime).some(value => !value)).each(syntheticAgent ? [
  { title: 'replays real configured agent answers for two fixed synthetic exercises through R5 governance' },
] : live ? [
  { title: 'runs the configured local agent on synthetic STEP samples through Docker governance' },
] : [
  { title: 'runs selected CAD faces and distinct STEP samples, publishes new and revised algorithms, and preserves older jobs' },
  ...(conflictStep ? [{ title: 'blocks submission when a historical STEP exposes ownership conflicts', historicalStep: conflictStep }] : []),
])('$title', async ({ historicalStep }) => {
    if (live && syntheticAgent) throw new Error('请选择一种智能体验证模式。');
    if ((live || syntheticAgent) && (conflictStep || !process.env.CAD_QUIDDITY_TEST_PYTHON || Object.values(runtime).some(value => !value))) {
      throw new Error('真实联调仅接受合成件，请移除历史样件路径并配置 Quiddity 和 Docker 运行环境。');
    }
    const agent = live ? await configuredAgent(true) : undefined;
    const replay = syntheticAgent ? await syntheticReplies() : null;
    let server;
    const root = await mkdtemp(join(tmpdir(), 'feature-p3-'));
    try {
      const dataDir = join(root, 'data');
      const directory = join(root, 'analysis');
      await mkdir(dataDir);
      const tables = ['features', 'knowledge-reviews', 'knowledge', 'operation-details', 'parameter-suggestions', 'part-types',
        'resources', 'route-operations', 'rules', 'scenes', 'settings', 'skills', 'task-details', 'tasks',
        'tools', 'users', 'workflow-nodes', 'workflow-versions', 'workflows'];
      const actions = ['task.read', 'task.operate', 'master-data.read'];
      const users = ['author', 'reviewer', 'viewer'].map(id => ({ id, name: id, roleId: id, status: '启用' }));
      const defaults = { settings: { roles: [{ key: 'author', actions }, { key: 'viewer', actions: ['task.read', 'master-data.read'] },
        { key: 'reviewer', actions: [...actions, 'feature.samples.confirm', 'feature.review', 'feature.release'] }],
        cadAnalysisAgent: { agentConfigId: 'cad' },
        agentConfigs: [{ id: 'cad', enabled: true, kind: 'CAD_ANALYSIS', version: '1', environment: 'dev',
          definitionId: agent?.definitionId ?? 'fixture-agent', connectionKey: 'agent' }],
        connections: [{ key: 'agent', protocol: 'AGENT_API', endpoint: agent?.endpoint }] }, users };
      await Promise.all(tables.map(name => writeFile(join(dataDir, name + '.json'), JSON.stringify(defaults[name] ?? []))));
      const store = createLocalDataStore(dataDir);
      const quiddityPython = process.env.CAD_QUIDDITY_TEST_PYTHON;
      let shadowEnabled = true;
      const analysis = createLocalCadAnalysis({ directory, store, ...runtime, quiddityPython,
        engineAdmission: async () => ({ step: true, quiddity: shadowEnabled }) });
      const governance = createFeatureGovernance({ store, ...createLocalFeatureRuntime(directory, runtime) });
      const request = (method, path, data, role = 'author') => governance({ method, path: '/feature-governance' + path, data, role });
      const assistant = (job, action, data, role = 'author') => {
        const url = new URL(`/cad-analysis/jobs/${job.jobId}/feature-assistant/${action}`, 'http://local.invalid');
        return routes.match(url.pathname, 'POST')({ url, role, data: { expectedRevision: job.review?.revision ?? 0,
          resultHash: job.artifactHashes.result, ...data } }, new EventEmitter());
      };
      async function uploaded(file, role = 'author', expectedHash) {
        const bytes = await readFile(file);
        if (expectedHash) expect(createHash('sha256').update(bytes).digest('hex')).toBe(expectedHash);
        const input = new FormData();
        input.append('file', new Blob([bytes]), 'fixture.step');
        const intake = await analysis({ method: 'POST', action: 'intake', data: input, role });
        await analysis({ method: 'POST', action: 'start', jobId: intake.jobId, role });
        const get = () => analysis({ method: 'GET', jobId: intake.jobId, role });
        await expect.poll(async () => (await get()).status, { timeout: expectedHash ? 240_000 : 90_000 }).toBe('SUCCEEDED');
        return get();
      }
      const positive = join(root, 'positive.step');
      const negative = join(root, 'negative.step');
      const boundary = join(root, 'boundary.step');
      await exec(runtime.python, ['-B', '-c',
        'import cadquery as q, sys\nfor path, size in zip(sys.argv[1:], [(20,20,5),(5,5,5),(15,14,5)]):\n q.exporters.export(q.Workplane("XY").box(*size),path)',
        positive, negative, boundary]);
      const positiveJob = await uploaded(positive);
      if (quiddityPython) {
        expect(positiveJob.result.featureFusion).toMatchObject({ jobId: positiveJob.jobId,
          stepSha256: positiveJob.artifactHashes.step, quiddity: { status: 'SUCCESS' } });
      }
      const positiveSample = await uploaded(positive, 'reviewer');
      const negativeSample = await uploaded(negative, 'reviewer');
      const boundarySample = historicalStep ? null : await uploaded(boundary, 'reviewer');
      const definition = { code: 'FIXTURE_WIDE_PLANAR_FACE', type: 'wide_planar_face', name: '宽幅平面',
        recognitionMode: 'AUTO', config: { minArea: 200 },
        roles: [{ key: 'surface', acceptedKinds: ['plane'], minCount: 1, maxCount: 1, ownership: 'PRIMARY' }],
        outputs: [{ key: 'sizeMm2', type: 'number', required: true }],
        algorithm: { source: 'function recognize(ctx, config) { return {candidates: ctx.faces("plane").filter(row => row.areaMm2 >= config.minArea).map(row => ({faceRoles:{surface:[row.id]},parameters:{sizeMm2:row.areaMm2}}))}; }' },
      };
      const proposedSource = minArea => JSON.stringify({ source: definition.algorithm.source,
        explanation: 'Fixture: classify large planar faces and exclude smaller faces.', config: { minArea }, outputs: definition.outputs });
      const prompts = [];
      if (!live) server = await fixtureAgent(prompts, replay ?? proposedSource);
      const routes = createLocalAgentRoutes(store, agent?.options ?? {
        baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'fixture',
      }, analysis, governance);
      const selection = positiveJob.result.geometry.find(row => row.areaMm2 === 400).id;
      const intent = limit => `每个面积至少为 config.minArea（默认 ${limit} mm²）的平面独立形成一个实例，角色 surface，仅输出数值面积 sizeMm2。排除较小平面和曲面。`;
      const input = { faceIds: [selection], code: definition.code, name: definition.name, intent: intent(200),
        roles: { [selection]: 'surface' }, confirmDistinct: true };
      const expected = positiveSample.result.geometry.filter(row => row.areaMm2 === 400)
        .map(row => ({ faceRoles: { surface: [row.id] }, parameters: { sizeMm2: 400 } }));
      expect(expected).toHaveLength(2);
      async function checkRemoteBlocked(job, form) {
        const remote = createLocalAgentRoutes(store, { baseUrl: 'http://127.0.0.1:' + server.address().port,
          token: 'fixture', proxyTarget: 'https://example.invalid' }, analysis, governance);
        const url = new URL(`/cad-analysis/jobs/${job.jobId}/feature-assistant/generate`, 'http://local.invalid');
        const calls = prompts.length;
        await expect(remote.match(url.pathname, 'POST')({ url, role: 'author',
          data: { ...form, expectedRevision: job.review?.revision ?? 0, resultHash: job.artifactHashes.result } },
        new EventEmitter())).rejects.toMatchObject({ code: 'CAD_FEATURE_LOCAL_AGENT_REQUIRED' });
        expect(prompts).toHaveLength(calls);
      }
      async function publish(job, form, version) {
        if (!live) await checkRemoteBlocked(job, form);
        const suggestion = await assistant(job, 'generate', form);
        expect(suggestion.definition.config.minArea).toBe(version === 1 ? 200 : 220);
        await expect(assistant(job, 'draft', { ...form, proposalId: suggestion.proposalId, intent: 'changed' }))
          .rejects.toMatchObject({ status: 409 });
        const draft = await assistant(job, 'draft', { ...form, proposalId: suggestion.proposalId, definition: {
          ...suggestion.definition, name: '伪造内容',
        } });
        expect(draft).toMatchObject({ definition: { name: definition.name }, baseVersion: version === 1 ? null : 1,
          assistantOrigin: { modelHash: job.artifactHashes.step, faceRoles: form.roles ? { surface: form.faceIds } : {} } });
        if (quiddityPython) {
          expect(draft.assistantOrigin.fusion).toMatchObject({
            uncoveredFaceCount: form.faceIds.filter(id => job.result.featureFusion.uncoveredGeometryIds.includes(id)).length,
          });
          if (!live) expect(prompts.at(-1)).toContain('shadowEvidence');
        }
        const path = '/drafts/' + draft.id;
        const revision = { expectedRevision: 1 };
        await request('POST', path + '/validate', revision);
        const samples = [[positiveSample, 'POSITIVE', expected], [negativeSample, 'NEGATIVE', []]];
        if (boundarySample) {
          const pair = boundarySample.result.geometry.filter(row => row.areaMm2 === 210)
            .map(row => ({ faceRoles: { surface: [row.id] }, parameters: { sizeMm2: 210 } }));
          expect(pair).toHaveLength(2);
          samples.push(version === 1 ? [boundarySample, 'POSITIVE', pair] : [boundarySample, 'NEGATIVE', []]);
        }
        const cases = await Promise.all(samples.map(([sample, polarity, rows]) => request('POST', '/samples', { code: definition.code,
            assignedDraftId: draft.id, jobId: sample.jobId, polarity, expected: rows }, 'reviewer')));
        expect((await request('GET', '', undefined, 'viewer')).samples).toEqual([]);
        const batch = await request('POST', path + '/tests', { ...revision, sampleIds: cases.map(row => row.id) });
        async function waitForTest(id, expectedStatus = 'PASSED') {
          const poll = async () => (await request('GET', '')).tests.find(row => row.id === id);
          await expect.poll(async () => (await poll()).status, { timeout: historicalStep ? 480_000 : 110_000 }).not.toBe('RUNNING');
          const record = await poll();
          expect(record.status).toBe(expectedStatus);
          return record;
        }
        await waitForTest(batch.id);
        await expect(request('POST', path + '/submit', { ...revision, note: '核对' })).rejects.toMatchObject({ status: 409 });
        const trial = await request('POST', path + '/selection-test', revision);
        expect(await waitForTest(trial.id)).toMatchObject({ results: [{ actual: expected }] });
        if (historicalStep) {
          // Exercise the ownership gate only. A reviewer has not labeled manufacturing truth for this model.
          const digest = process.env.CAD_GOV_TEST_CONFLICT_SHA256;
          expect(digest).toMatch(/^[a-f0-9]{64}$/);
          const historical = await uploaded(historicalStep, 'reviewer', digest);
          expect(historical.artifactHashes.step).toBe(digest);
          const planes = historical.result.geometry.filter(face => face.kind === 'plane' && face.areaMm2 >= 200);
          expect(planes.length).toBeGreaterThan(0);
          expect(planes.every(face => historical.result.features.some(feature =>
            feature.definition?.code && feature.faceIds.includes(face.id)))).toBe(true);
          const sample = await request('POST', '/samples', { code: definition.code, assignedDraftId: draft.id,
            jobId: historical.jobId, polarity: 'NEGATIVE', expected: [] }, 'reviewer');
          const rerun = await request('POST', path + '/tests', { ...revision, sampleIds: [...cases.map(row => row.id), sample.id] });
          const failed = await waitForTest(rerun.id, 'FAILED');
          expect(failed.results.map(row => row.passed)).toEqual([true, true, false]);
          const historicalResult = failed.results.find(row => row.sampleId === sample.id);
          expect(historicalResult).toMatchObject({ passed: false, worker: 'docker/' + runtime.featureImage,
            reviewRequired: true, actual: [], execution: { status: 'REQUIRE_REVIEW', candidateCount: planes.length } });
          expect(historicalResult.conflictCount).toBeGreaterThanOrEqual(planes.length);
          await expect(request('POST', path + '/submit', { ...revision, note: '历史冲突' })).rejects.toMatchObject({ status: 409 });
          const subset = await request('POST', path + '/tests', { ...revision, sampleIds: cases.map(row => row.id) });
          await waitForTest(subset.id);
          await expect(request('POST', path + '/submit', { ...revision, note: '仅重跑合成件' }))
            .rejects.toThrow('历史样件');
          expect((await request('GET', '')).versions).toEqual([]);
          return;
        }
        const review = await request('POST', path + '/submit', { ...revision, note: '核对' });
        expect(await request('POST', path + '/submit', { ...revision, note: '核对' })).toEqual(review);
        await expect(request('POST', '/reviews/' + review.id + '/approve', { ...revision, note: '确认' }))
          .rejects.toMatchObject({ status: 403 });
        const released = await request('POST', '/reviews/' + review.id + '/approve', { ...revision, note: '确认' }, 'reviewer');
        expect(released.version).toBe(version);
      }
      await expect(assistant(positiveJob, 'inspect', input, 'viewer')).rejects.toMatchObject({ status: 403 });
      await expect(assistant(positiveSample, 'inspect', input)).rejects.toMatchObject({ status: 404 });
      await expect(assistant(positiveJob, 'inspect', { ...input, expectedRevision: -1 })).rejects.toMatchObject({ status: 409 });
      expect(await assistant(positiveJob, 'inspect', input)).toMatchObject({ classification: 'NEW_FEATURE' });
      await publish(positiveJob, input, 1);
      if (historicalStep) return;
      const next = await uploaded(positive);
      const recognized = next.result.features.filter(row => row.definition?.code === definition.code);
      expect(recognized).toHaveLength(2);
      expect(recognized[0]).toMatchObject({ featureKind: 'MANUFACTURING', recognition: { algorithmVersion: 1 } });
      expect(next.result.manufacturingPlan.dynamic.reviewRequired).toBe(false);
      const manufacturing = assembleManufacturingModel(next, next.result, { revision: 0, ignored: [] },
        recognized.map(row => ({ ...row, status: 'confirmed' })), [], null);
      expect(manufacturing.features).toHaveLength(2);
      expect(manufacturing.features[0]).toMatchObject({ code: definition.code, recognition: { algorithmVersion: 1 } });
      expect(await assistant(next, 'inspect', input)).toMatchObject({ classification: 'EXISTING_MATCH' });
      const revised = { ...input, targetCode: definition.code, baseVersion: 1, revise: true, intent: intent(220) };
      expect(await assistant(next, 'inspect', revised)).toMatchObject({ classification: 'EXISTING_NEEDS_REVISION' });
      await publish(next, revised, 2);
      const afterRevision = await uploaded(positive);
      expect(afterRevision.result.features.filter(row => row.definition?.code === definition.code))
        .toMatchObject([{ recognition: { algorithmVersion: 2 } }, { recognition: { algorithmVersion: 2 } }]);
      if (!live) expect(prompts[0]).not.toMatch(/fixture\.step|S001-F\d+|"areaMm2":400/);
      // The same 210 mm² faces must cross the decision threshold when rolling back from 220 to 200.
      const beforeRollback = await uploaded(boundary);
      const checkExecution = (job, version, status) => {
        expect(job.artifactHashes.step).toBe(boundarySample.artifactHashes.step);
        expect(job.result.manufacturingPlan.dynamic).toMatchObject({ reviewRequired: false,
          worker: 'docker/' + runtime.featureImage, executions: [{ code: definition.code, version, status }] });
      };
      checkExecution(beforeRollback, 2, 'NO_MATCH');
      const matches = job => job.result.features.filter(row => row.definition?.code === definition.code);
      expect(matches(beforeRollback)).toHaveLength(0);
      const versionsPath = '/versions/' + definition.code;
      const rollback = { expectedVersion: 2, version: 1, note: '回归核验' };
      await expect(request('POST', versionsPath + '/rollback', rollback)).rejects.toMatchObject({ status: 403 });
      await expect(request('POST', versionsPath + '/rollback', rollback, 'reviewer'))
        .resolves.toMatchObject({ version: 1, enabled: true });
      await expect(request('POST', versionsPath + '/rollback', rollback, 'reviewer')).rejects.toMatchObject({ status: 409 });
      const restored = await uploaded(boundary);
      checkExecution(restored, 1, 'SUCCESS');
      expect(matches(restored)).toHaveLength(2);
      for (const row of matches(restored)) {
        expect(row).toMatchObject({ recognition: { algorithmVersion: 1 }, parameters: { sizeMm2: 210 } });
      }
      expect((await analysis({ method: 'GET', jobId: beforeRollback.jobId, role: 'author' })).result)
        .toEqual(beforeRollback.result);
      await request('POST', versionsPath + '/disable', { expectedVersion: 1, note: '暂停' }, 'reviewer');
      const preserved = await analysis({ method: 'GET', jobId: next.jobId, role: 'author' });
      expect(preserved.result).toEqual(next.result);
      expect((await request('GET', '')).versions).toMatchObject([{ version: 1, active: false }, { version: 2, active: false }]);
      shadowEnabled = false;
      const afterDisable = await uploaded(positive);
      expect(afterDisable.result.features.some(row => row.definition?.code === definition.code)).toBe(false);
      expect(afterDisable.result.featureFusion?.quiddity).toBeUndefined();
      expect(afterDisable.result.geometry).toHaveLength(6);
      if (!live) await checkRemoteBlocked(afterDisable, { ...input, code: 'FIXTURE_SECOND_PLANAR_FACE', name: '另一类平面' });
    } finally {
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await rm(root, { recursive: true, force: true });
    }
  }, conflictStep || live || syntheticAgent ? 1_200_000 : 360_000,
);
