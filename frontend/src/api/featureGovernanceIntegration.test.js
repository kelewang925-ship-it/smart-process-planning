// @vitest-environment node
import { execFile } from 'node:child_process';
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

test.skipIf(Object.values(runtime).some(value => !value))(
  'runs selected CAD faces and distinct STEP samples, publishes new and revised algorithms, and preserves older jobs', async () => {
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
      const analysis = createLocalCadAnalysis({ directory, store, ...runtime });
      const governance = createFeatureGovernance({ store, ...createLocalFeatureRuntime(directory, runtime) });
      const request = (method, path, data, role = 'author') => governance({ method, path: '/feature-governance' + path, data, role });
      const routes = createLocalAgentRoutes(store, { baseUrl: 'http://127.0.0.1:1234', token: 'fixture' }, analysis, governance);
      const assistant = (job, action, data, role = 'author') => {
        const url = new URL(`/cad-analysis/jobs/${job.jobId}/feature-assistant/${action}`, 'http://local.invalid');
        return routes.match(url.pathname, 'POST')({ url, role, data: { expectedRevision: job.review?.revision ?? 0,
          resultHash: job.artifactHashes.result, ...data } }, new EventEmitter());
      };
      async function uploaded(file, role = 'author') {
        const input = new FormData();
        input.append('file', new Blob([await readFile(file)]), 'fixture.step');
        const intake = await analysis({ method: 'POST', action: 'intake', data: input, role });
        await analysis({ method: 'POST', action: 'start', jobId: intake.jobId, role });
        const get = () => analysis({ method: 'GET', jobId: intake.jobId, role });
        await expect.poll(async () => (await get()).status, { timeout: 90_000 }).toBe('SUCCEEDED');
        return get();
      }
      const positive = join(root, 'positive.step');
      const negative = join(root, 'negative.step');
      await exec(runtime.python, ['-B', '-c',
        'import cadquery as q, sys; q.exporters.export(q.Workplane("XY").box(20,20,5),sys.argv[1]); q.exporters.export(q.Workplane("XY").box(5,5,5),sys.argv[2])',
        positive, negative]);
      const positiveJob = await uploaded(positive);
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
        const suggestion = await assistant(job, 'generate', form);
        await expect(assistant(job, 'draft', { ...form, proposalId: suggestion.proposalId, intent: 'changed' }))
          .rejects.toMatchObject({ status: 409 });
        const draft = await assistant(job, 'draft', { ...form, proposalId: suggestion.proposalId, definition: {
          ...suggestion.definition, name: '伪造内容',
        } });
        expect(draft).toMatchObject({ definition: { name: definition.name }, baseVersion: version === 1 ? null : 1,
          assistantOrigin: { modelHash: job.artifactHashes.step, faceRoles: form.roles ? { surface: form.faceIds } : {} } });
        const path = '/drafts/' + draft.id;
        const revision = { expectedRevision: 1 };
        await request('POST', path + '/validate', revision);
        const cases = await Promise.all([[positiveSample, 'POSITIVE', expected], [negativeSample, 'NEGATIVE', []]]
          .map(([sample, polarity, rows]) => request('POST', '/samples', { code: definition.code,
            assignedDraftId: draft.id, jobId: sample.jobId, polarity, expected: rows }, 'reviewer')));
        expect((await request('GET', '', undefined, 'viewer')).samples).toEqual([]);
        const batch = await request('POST', path + '/tests', { ...revision, sampleIds: cases.map(row => row.id) });
        async function waitForTest(id) {
          const poll = async () => (await request('GET', '')).tests.find(row => row.id === id);
          await expect.poll(async () => (await poll()).status, { timeout: 110_000 }).not.toBe('RUNNING');
          const record = await poll();
          expect(record, JSON.stringify(record.results)).toMatchObject({ status: 'PASSED' });
          return record;
        }
        await waitForTest(batch.id);
        await expect(request('POST', path + '/submit', { ...revision, note: '核对' })).rejects.toMatchObject({ status: 409 });
        const trial = await request('POST', path + '/selection-test', revision);
        expect(await waitForTest(trial.id)).toMatchObject({ results: [{ actual: expected }] });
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
      expect((await uploaded(positive)).result.features.some(row => row.definition?.code === definition.code)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  }, 360_000,
);
