// @vitest-environment node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test, vi } from 'vitest';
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

test.skipIf(Object.values(runtime).some(value => !value)).each([
  { title: 'runs selected CAD faces and distinct STEP samples, publishes new and revised algorithms, and preserves older jobs' },
  ...(conflictStep ? [{ title: 'blocks submission when a historical STEP exposes ownership conflicts', historicalStep: conflictStep }] : []),
])('$title', async ({ historicalStep }) => {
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
          definitionId: 'fixture-agent', connectionKey: 'agent' }], connections: [{ key: 'agent', protocol: 'AGENT_API' }] }, users };
      await Promise.all(tables.map(name => writeFile(join(dataDir, name + '.json'), JSON.stringify(defaults[name] ?? []))));
      const store = createLocalDataStore(dataDir);
      const quiddityPython = process.env.CAD_QUIDDITY_TEST_PYTHON;
      let shadowEnabled = true;
      const analysis = createLocalCadAnalysis({ directory, store, ...runtime, quiddityPython,
        engineAdmission: async () => ({ step: true, quiddity: shadowEnabled }) });
      const governance = createFeatureGovernance({ store, ...createLocalFeatureRuntime(directory, runtime) });
      const request = (method, path, data, role = 'author') => governance({ method, path: '/feature-governance' + path, data, role });
      const routes = createLocalAgentRoutes(store, { baseUrl: 'http://127.0.0.1:1234', token: 'fixture' }, analysis, governance);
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
      await exec(runtime.python, ['-B', '-c',
        'import cadquery as q, sys; q.exporters.export(q.Workplane("XY").box(20,20,5),sys.argv[1]); q.exporters.export(q.Workplane("XY").box(5,5,5),sys.argv[2])',
        positive, negative]);
      const positiveJob = await uploaded(positive);
      if (quiddityPython) {
        expect(positiveJob.result.featureFusion).toMatchObject({ jobId: positiveJob.jobId,
          stepSha256: positiveJob.artifactHashes.step, quiddity: { status: 'SUCCESS' } });
      }
      const positiveSample = await uploaded(positive, 'reviewer');
      const negativeSample = await uploaded(negative, 'reviewer');
      const definition = { code: 'FIXTURE_WIDE_PLANAR_FACE', type: 'wide_planar_face', name: '宽幅平面',
        recognitionMode: 'AUTO', config: { minArea: 200 },
        roles: [{ key: 'surface', acceptedKinds: ['plane'], minCount: 1, maxCount: 1, ownership: 'PRIMARY' }],
        outputs: [{ key: 'sizeMm2', type: 'number', required: true }],
        algorithm: { source: 'function recognize(ctx, config) { return {candidates: ctx.faces("plane").filter(row => row.areaMm2 >= config.minArea).map(row => ({faceRoles:{surface:[row.id]},parameters:{sizeMm2:row.areaMm2}}))}; }' },
      };
      const proposedSource = minArea => JSON.stringify({ source: definition.algorithm.source,
        explanation: 'Fixture: classify large planar faces and exclude smaller faces.', config: { minArea }, outputs: definition.outputs });
      const upstream = vi.fn().mockImplementation(async () => new Response(
        `data: ${JSON.stringify({ type: 'TEXT_BLOCK_DELTA', delta: proposedSource(upstream.mock.calls.length === 1 ? 200 : 220) })}\n\ndata: {"type":"AGENT_END"}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      ));
      vi.stubGlobal('fetch', upstream);
      const selection = positiveJob.result.geometry.find(row => row.areaMm2 === 400).id;
      const input = { faceIds: [selection], code: definition.code, name: definition.name, intent: '宽幅承载面，输出面积',
        roles: { [selection]: 'surface' }, confirmDistinct: true };
      const expected = positiveSample.result.geometry.filter(row => row.areaMm2 === 400)
        .map(row => ({ faceRoles: { surface: [row.id] }, parameters: { sizeMm2: 400 } }));
      expect(expected).toHaveLength(2);
      async function publish(job, form, version) {
        if (quiddityPython) {
          const remote = createLocalAgentRoutes(store, { baseUrl: 'http://127.0.0.1:1234', token: 'fixture',
            proxyTarget: 'https://example.invalid' }, analysis, governance);
          const url = new URL(`/cad-analysis/jobs/${job.jobId}/feature-assistant/generate`, 'http://local.invalid');
          const calls = upstream.mock.calls.length;
          await expect(remote.match(url.pathname, 'POST')({ url, role: 'author',
            data: { ...form, expectedRevision: job.review?.revision ?? 0, resultHash: job.artifactHashes.result } },
          new EventEmitter())).rejects.toMatchObject({ code: 'CAD_FEATURE_LOCAL_AGENT_REQUIRED' });
          expect(upstream).toHaveBeenCalledTimes(calls);
        }
        const suggestion = await assistant(job, 'generate', form);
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
          expect(JSON.parse(upstream.mock.calls.at(-1)[1].body).prompt).toContain('shadowEvidence');
        }
        const path = '/drafts/' + draft.id;
        const revision = { expectedRevision: 1 };
        await request('POST', path + '/validate', revision);
        const cases = await Promise.all([[positiveSample, 'POSITIVE', expected], [negativeSample, 'NEGATIVE', []]]
          .map(([sample, polarity, rows]) => request('POST', '/samples', { code: definition.code,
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
      const revised = { ...input, targetCode: definition.code, baseVersion: 1, revise: true, intent: '收紧幅面下限' };
      expect(await assistant(next, 'inspect', revised)).toMatchObject({ classification: 'EXISTING_NEEDS_REVISION' });
      await publish(next, revised, 2);
      const afterRevision = await uploaded(positive);
      expect(afterRevision.result.features.filter(row => row.definition?.code === definition.code))
        .toMatchObject([{ recognition: { algorithmVersion: 2 } }, { recognition: { algorithmVersion: 2 } }]);
      expect(JSON.parse(upstream.mock.calls[0][1].body).prompt).not.toMatch(/fixture\.step|S001-F\d+|"areaMm2":400/);
      await request('POST', '/versions/' + definition.code + '/disable', { expectedVersion: 2, note: '暂停' }, 'reviewer');
      const preserved = await analysis({ method: 'GET', jobId: next.jobId, role: 'author' });
      expect(preserved.result).toEqual(next.result);
      expect((await request('GET', '')).versions[0].active).toBe(false);
      shadowEnabled = false;
      const afterDisable = await uploaded(positive);
      expect(afterDisable.result.features.some(row => row.definition?.code === definition.code)).toBe(false);
      expect(afterDisable.result.featureFusion?.quiddity).toBeUndefined();
      expect(afterDisable.result.geometry).toHaveLength(6);
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  }, conflictStep ? 1_200_000 : 360_000,
);
