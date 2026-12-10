// @vitest-environment node
import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import { cadResultsRequest, saveCadResult } from './localCadResults.js';
import { taskRequest } from '../localTasks.js';
import { reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { createLocalAgentRoutes } from '../localAgentRoutes.js';

const planner = { person: { id: 'U1', name: '工艺员' }, allowedActions: ['task.read', 'task.create', 'task.operate'] };
const job = { jobId: 'job-1', fileName: 'A092.stp', inputKind: 'STEP' };
const feature = { id: 'M-1', name: '环槽', type: 'groove', scope: 'part', status: 'confirmed', faceIds: ['F1'] };
const result = { features: [feature], geometry: [{ id: 'F1', areaMm2: 100 }], pmi: { annotations: [] } };

function database() {
  return { tasks: [], 'task-details': [], 'parameter-suggestions': [], features: [{ id: 'demo' }], 'route-operations': [{ code: 'DEMO' }],
    scenes: [{ id: 'SC', name: '航空装配' }], 'part-types': [{ id: 'PT', name: '轴类' }], workflows: [{ id: 'WF', name: '编制', partType: '轴类' }],
    'workflow-versions': [{ id: 'V', workflowId: 'WF', version: 'V1', status: 'PUBLISHED', nodes: [{ key: 'features', label: '特征', viewKey: 'features' }] }] };
}

const upgrade = (db, id) => cadResultsRequest(db, planner, 'POST', id, 'upgrade');

test('lets the archive owner publish and operate its CAD task with scoped permission only', () => {
  const db = database();
  const owner = { ...planner, allowedActions: ['task.read', 'task.cad.save', 'task.cad.publish'] };
  const archive = saveCadResult(db, owner, job, result, { revision: 0, features: [feature], ignored: [] });
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const publish = account => cadResultsRequest(db, account, 'POST', archive.id, 'publish', form);
  expect(() => publish({ ...owner, person: { id: 'different-owner' } })).toThrow();
  const published = publish(owner);
  expect(publish(owner)).toEqual(published);
  expect(taskRequest(db, ['tasks'], 'GET', undefined, owner)).toMatchObject([
    { id: published.taskId, analysisResultId: archive.id, taskMode: 'CAD' },
  ]);
  expect(taskRequest(db, ['tasks', published.taskId, 'planning-input'], 'POST', {
    expectedRevision: 1, conditions: { material: '45', materialEvidence: '试验材料证明' },
  }, owner).material.grade).toBe('45');
  expect(() => taskRequest(db, ['tasks'], 'POST', { taskMode: 'DEMO' }, owner)).toThrow('没有该操作的权限');
});

test('freezes selected material and matching stock records for a CAD task', () => {
  const db = database();
  db.materials = [{ id: 'MAT-40CR', grade: '40Cr', standard: '内部材料规范', status: '启用' }];
  db.blanks = [
    { id: 'BL-SHAFT', type: '棒料', grade: '40Cr', spec: 'φ85 × 650', status: '启用' },
    { id: 'BL-OTHER', type: '棒料', grade: '45', spec: 'φ85 × 650', status: '启用' },
  ];
  const archive = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  const { taskId } = cadResultsRequest(db, planner, 'POST', archive.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });
  const options = taskRequest(db, ['tasks', taskId, 'planning-catalog'], 'GET', undefined, planner);
  expect(options.materials[0]).toMatchObject({ id: 'MAT-40CR', grade: '40Cr' });
  expect(options.blanks[0]).toMatchObject({ id: 'BL-SHAFT', dimensionsMm: [85, 650] });
  const freeze = conditions => taskRequest(db, ['tasks', taskId, 'planning-input'], 'POST', { expectedRevision: 1, conditions }, planner);
  expect(() => freeze({ materialId: 'MAT-40CR', blankId: 'BL-OTHER' })).toThrow('牌号');
  const input = freeze({ materialId: 'MAT-40CR', blankId: 'BL-SHAFT' });
  expect(input.material).toMatchObject({ grade: '40Cr', masterRecord: { id: 'MAT-40CR', standard: '内部材料规范' } });
  expect(input.blank).toMatchObject({ type: '棒料', dimensionsMm: [85, 650], masterRecord: { id: 'BL-SHAFT', spec: 'φ85 × 650' } });
  db.blanks[0].spec = 'φ90 × 700';
  expect(taskRequest(db, ['tasks', taskId, 'planning-input', input.inputId], 'GET', undefined, planner).blank).toEqual(input.blank);
});

test('saves a frozen version and publishes it to a single task using real CAD features', () => {
  const db = database();
  const base = { revision: 0, features: [feature], ignored: [] };
  const saved = saveCadResult(db, planner, job, result, base);
  expect(saveCadResult(db, planner, job, result, base).id).toBe(saved.id);
  const reviewed = reviewManufacturingRequirement(result, base, planner, { requirementId: 'feature:M-1:roughness',
    status: 'confirmed', value: 'Ra 1.6 μm', reason: '技术文件 §3' }, undefined, job.jobId);
  const successor = upgrade(db, saved.id);
  expect(upgrade(db, saved.id).id).toBe(successor.id);
  const newer = saveCadResult(db, planner, job, result, reviewed, undefined, { archiveId: successor.id });
  expect(newer.id).toBe(successor.id);
  expect(newer.version).toBe(2);
  expect(cadResultsRequest(db, planner, 'GET', saved.id).payload.requirements).toEqual([]);
  expect(cadResultsRequest(db, planner, 'GET').map(row => row.id)).toEqual([newer.id]);
  expect(cadResultsRequest(db, planner, 'GET', undefined, undefined, { includeVersions: true })).toMatchObject([
    { id: newer.id, jobId: job.jobId, isLatestVersion: true }, { id: saved.id, jobId: job.jobId, isLatestVersion: false },
  ]);
  expect(cadResultsRequest(db, planner, 'GET', newer.id, 'versions').map(row => row.id)).toEqual([newer.id, saved.id]);
  expect(cadResultsRequest(db, planner, 'GET')[0]).not.toHaveProperty('payload');
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const task = cadResultsRequest(db, planner, 'POST', newer.id, 'publish', form);
  expect(cadResultsRequest(db, planner, 'POST', newer.id, 'publish', form)).toEqual(task);
  expect(db.tasks).toHaveLength(1);
  const node = taskRequest(db, ['tasks', task.taskId, 'nodes', 'features'], 'GET', undefined, planner);
  expect(node.features[0]).toMatchObject({ id: 'M-1', requirement: expect.stringContaining('Ra 1.6 μm') });
  expect(node.route).toEqual([]);
  expect(cadResultsRequest(db, { ...planner, person: { id: 'U2' } }, 'GET')).toEqual([]);
});

test('keeps the same draft ID and version when the same job is edited or saved again', () => {
  const db = database();
  const base = { revision: 0, features: [feature] };
  const first = saveCadResult(db, planner, job, result, base);
  const update = saveCadResult(db, planner, job, result, { ...base, revision: 1 });
  expect(update).toMatchObject({ id: first.id, version: 1, reviewRevision: 1, createdAt: first.createdAt });
  expect(update.updatedAt).toBeTruthy();
  expect(saveCadResult(db, planner, job, result, { ...base, revision: 1 }, undefined, { archiveId: first.id })).toEqual(update);
  expect(db['cad-results']).toHaveLength(1);
});

test('checks the sealed model and payload before returning archived details', () => {
  const db = database();
  const base = { revision: 0, features: [feature] };
  const entry = saveCadResult(db, planner, job, result, base);
  expect(cadResultsRequest(db, planner, 'GET', entry.id).payload.manufacturingModel.source.jobId).toBe(job.jobId);
  db['cad-results'][0].payload.manufacturingModel.features[0].status = 'pending';
  expect(() => cadResultsRequest(db, planner, 'GET', entry.id))
    .toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_INTEGRITY' }));
  expect(() => upgrade(db, entry.id)).toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_INTEGRITY' }));
});

test('opens a new editable version without changing history even when both versions start with the same review', () => {
  const db = database();
  const base = { revision: 0, features: [feature] };
  const first = saveCadResult(db, planner, job, result, base);
  const next = upgrade(db, first.id);
  expect(saveCadResult(db, planner, job, result, base, undefined, { archiveId: next.id }).id).toBe(next.id);
  expect(() => saveCadResult(db, planner, job, result, { ...base, revision: 1 }, undefined, { archiveId: first.id }))
    .toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_SUPERSEDED' }));
  expect(cadResultsRequest(db, planner, 'GET', first.id)).toMatchObject({ reviewRevision: 0, isLatestVersion: false });
  expect(cadResultsRequest(db, planner, 'GET', next.id)).toMatchObject({ version: 2, isLatestVersion: true });
  expect(db['cad-results']).toHaveLength(2);
});

test('groups jobs by part number, preserves published versions, and leaves unrelated unnumbered files separate', () => {
  const db = database();
  const base = { revision: 0, features: [feature] };
  const numbered = { ...job, partNumber: 'A095-01' };
  const reuploaded = { ...numbered, jobId: 'reuploaded', partNumber: 'a095-01' };
  const first = saveCadResult(db, planner, numbered, result, base);
  expect(() => saveCadResult(db, planner, reuploaded, result, base))
    .toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_UPGRADE_REQUIRED' }));
  const task = cadResultsRequest(db, planner, 'POST', first.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });
  expect(saveCadResult(db, planner, numbered, result, base).id).toBe(first.id);
  expect(() => saveCadResult(db, planner, numbered, result, { ...base, revision: 1 }))
    .toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_UPGRADE_REQUIRED' }));
  const second = upgrade(db, first.id);
  expect(second).toMatchObject({ version: 2, status: 'saved' });
  expect(second.taskId).toBeUndefined();
  expect(cadResultsRequest(db, planner, 'GET', first.id)).toMatchObject({ reviewRevision: 0, status: 'published', taskId: task.taskId });
  const third = saveCadResult(db, planner, reuploaded, result, base);
  expect(third).toMatchObject({ id: second.id, version: 2, jobId: 'reuploaded' });
  const unnumbered = saveCadResult(db, planner, { ...job, jobId: 'unnumbered' }, result, base);
  expect(new Set(cadResultsRequest(db, planner, 'GET').map(row => row.id))).toEqual(new Set([third.id, unnumbered.id]));
  expect(cadResultsRequest(db, planner, 'GET', first.id, 'versions').map(row => row.id)).toEqual([second.id, first.id]);
});

test('requires half of mandatory requirements and 70% area coverage for forced publication', () => {
  const db = database();
  expect(() => saveCadResult(db, planner, job, result, { revision: 0, features: [{ ...feature, status: 'pending' }] })).toThrow();
  const save = (id, covered, completed, allReviewed = false) => {
    const archivedJob = { ...job, jobId: id };
    const source = { ...result, geometry: [{ id: 'F1', areaMm2: covered }, { id: 'F2', areaMm2: 100 - covered }] };
    const roughness = reviewManufacturingRequirement(source, { revision: 0, features: [feature] }, planner, {
      requirementId: 'feature:M-1:roughness', status: completed ? 'confirmed' : 'pending', required: true,
      value: 'Ra 1.6 μm', reason: '工艺员已核对',
    }, undefined, id);
    const review = reviewManufacturingRequirement(source, roughness, planner, {
      requirementId: 'feature:M-1:tolerance', status: allReviewed ? 'not_applicable' : 'pending',
      required: true, reason: '原图未要求额外形位公差',
    }, undefined, id);
    return saveCadResult(db, planner, archivedJob, source, review);
  };
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const publish = (archive, data = form) => cadResultsRequest(db, planner, 'POST', archive.id, 'publish', data);
  const below = save('below-review', 100, false);
  expect(() => publish(below, { ...form, forcePublish: true })).toThrow(expect.objectContaining({ code: 'CAD_PUBLISH_REVIEW_TOO_LOW' }));
  const belowArea = save('below-area', 69.99, true);
  expect(() => publish(belowArea, { ...form, forcePublish: true })).toThrow(expect.objectContaining({ code: 'CAD_PUBLISH_COVERAGE_TOO_LOW' }));
  expect(db.tasks).toHaveLength(0);
  expect(db.files).toBeUndefined();
  for (const covered of [70, 96.8, 100]) {
    const saved = save(`area-${covered}`, covered, true);
    expect(saved.publicationMetrics.requirements).toEqual({ completed: 1, total: 2 });
    expect(() => publish(saved)).toThrow(expect.objectContaining({ code: 'CAD_FORCE_PUBLISH_REQUIRED' }));
    const published = publish(saved, { ...form, forcePublish: true });
    expect(publish(saved)).toEqual(published);
    const archive = cadResultsRequest(db, planner, 'GET', saved.id);
    expect(archive.publication).toMatchObject({ mode: 'forced', areaCoverage: covered / 100, requirements: { completed: 1, total: 2 } });
    expect(archive.payload.manufacturingModel.validation.blockingIssues.map(issue => issue.code)).toContain('REQUIREMENT_PENDING');
    if (covered === 70) {
      const input = taskRequest(db, ['tasks', published.taskId, 'planning-input'], 'POST', {
        expectedRevision: 1, conditions: {},
      }, planner);
      expect(input.validation.readiness).toBe('draft');
      expect(input.validation.blockingIssues).toContain('MATERIAL_UNKNOWN');
      expect(input.validation.finalBlockingIssues).toContain('LOW_FACE_COVERAGE');
      expect(() => taskRequest(db, ['tasks', published.taskId, 'inference', 'draft'], 'POST', {
        expectedRevision: 2, geometryMode: 'STRUCTURED',
      }, planner)).toThrow(expect.objectContaining({ code: 'PLANNING_INPUT_BLOCKED' }));
    }
    if (covered === 96.8) {
      const input = taskRequest(db, ['tasks', published.taskId, 'planning-input'], 'POST', {
        expectedRevision: 1, conditions: { material: '45', materialEvidence: '试验材料证明' },
      }, planner);
      expect(input.validation.readiness).toBe('ready_for_candidate_planning');
      expect(input.validation.blockingIssues).toEqual([]);
      expect(input.validation.finalBlockingIssues).toContain('REQUIREMENT_PENDING');
      expect(input.validation.trialReviewItems).toContainEqual({
        code: 'REQUIREMENT_PENDING', ref: 'feature:M-1:tolerance', featureIds: ['M-1'],
      });
      const frozen = db['task-details'].find(row => row.taskId === published.taskId).planningInputs.at(-1);
      expect(frozen.validation.readiness).toBe('draft');
      expect(taskRequest(db, ['tasks', published.taskId, 'inference'], 'GET', undefined, planner).input.validation)
        .toEqual(input.validation);
      const run = taskRequest(db, ['tasks', published.taskId, 'inference', 'draft'], 'POST', {
        expectedRevision: 2, geometryMode: 'STRUCTURED',
      }, planner);
      expect(run.status).toBe('WAITING_ROUTE_REVIEW');
      expect(run.context.requirements.map(row => row.id)).toEqual(['feature:M-1:roughness']);
      expect(run.context.trialReviewItems).toEqual(input.validation.trialReviewItems);
      const action = (command, data) => taskRequest(db, ['tasks', published.taskId, 'inference', command], 'POST', {
        expectedRevision: db.tasks.find(task => task.id === published.taskId).revision, ...data,
      }, planner);
      let reviewed = action('review', { routeRevisionId: run.route.id });
      for (const operation of reviewed.route.operations) {
        reviewed = action('execute', { routeRevisionId: reviewed.route.id, operationId: operation.id });
      }
      expect(reviewed.status).toBe('WAITING_FINAL_REVIEW');
      expect(reviewed.report.formalIssues).toContain('REQUIREMENT_PENDING');
      const final = { reportId: reviewed.report.id };
      expect(() => action('finalize', { ...final, purpose: 'FORMAL' })).toThrow(expect.objectContaining({ code: 'FINAL_PLANNING_BLOCKED' }));
      expect(action('finalize', { ...final, purpose: 'TRIAL' }).snapshot.purpose).toBe('TRIAL');
    }
  }
  const complete = save('complete', 96.8, true, true);
  expect(publish(complete)).toHaveProperty('taskId');
  expect(cadResultsRequest(db, planner, 'GET', complete.id).publication).toMatchObject({
    mode: 'normal', areaCoverage: 0.968, requirements: { completed: 2, total: 2 },
  });
  expect(db.tasks).toHaveLength(4);
});

test('refuses even forced publication when area coverage cannot be established', () => {
  const db = database();
  const source = { ...result, geometry: [...result.geometry, { id: 'F2' }] };
  const roughness = reviewManufacturingRequirement(source, { revision: 0, features: [feature] }, planner, {
    requirementId: 'feature:M-1:roughness', status: 'confirmed', required: true, value: 'Ra 1.6 μm', reason: '已核对',
  }, undefined, job.jobId);
  const review = reviewManufacturingRequirement(source, roughness, planner, {
    requirementId: 'feature:M-1:tolerance', status: 'pending', required: true,
  }, undefined, job.jobId);
  const saved = saveCadResult(db, planner, job, source, review);
  expect(() => cadResultsRequest(db, planner, 'POST', saved.id, 'publish', {
    partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V', forcePublish: true,
  })).toThrow(expect.objectContaining({ code: 'CAD_PUBLISH_COVERAGE_UNKNOWN' }));
  expect(db.tasks).toHaveLength(0);
});

test('projects archived geometry and area coverage into the list without returning the snapshot', () => {
  const db = database();
  const saved = saveCadResult(db, planner, { ...job, partName: '阶梯轴', partNumber: 'A095-01' }, {
    ...result, unit: 'mm', sizeMm: [44, 44, 158], engine: 'Open CASCADE (OCP)',
    geometry: [{ id: 'F1', areaMm2: 90 }, { id: 'F2', areaMm2: 10 }],
  }, { revision: 0, features: [feature] });
  db['cad-results'].push({ id: 'legacy', ownerId: 'U1', payload: { geometry: [{ id: 'F1' }] } });

  const [current, legacy] = cadResultsRequest(db, planner, 'GET');
  expect(current).toMatchObject({ id: saved.id, partNumber: 'A095-01', preview: { partName: '阶梯轴', format: 'STEP', faceCount: 2, areaCoverage: 0.9,
    sizeMm: [44, 44, 158], engine: 'Open CASCADE (OCP)' } });
  expect(current).not.toHaveProperty('payload');
  expect(legacy.preview).toMatchObject({ faceCount: 1, areaCoverage: null });
  expect(cadResultsRequest(db, planner, 'GET', saved.id)).not.toHaveProperty('preview');
});

test('deletes only the owner’s archived version and never reuses its version number', () => {
  const db = database();
  const review = { revision: 0, features: [feature], ignored: [] };
  const older = saveCadResult(db, planner, job, result, review);
  const saved = upgrade(db, older.id);
  const readOnly = { ...planner, allowedActions: ['task.read'] };
  const otherOwner = { ...planner, person: { id: 'U2' } };
  const archiveWriter = { ...planner, allowedActions: ['task.read', 'task.cad.save'] };

  expect(() => cadResultsRequest(db, readOnly, 'DELETE', saved.id)).toThrow(expect.objectContaining({ status: 403 }));
  expect(() => cadResultsRequest(db, otherOwner, 'DELETE', saved.id)).toThrow(expect.objectContaining({ status: 404 }));
  expect(cadResultsRequest(db, archiveWriter, 'DELETE', saved.id)).toEqual({ id: saved.id });
  expect(cadResultsRequest(db, planner, 'GET').map(row => row.id)).toEqual([older.id]);
  expect(() => cadResultsRequest(db, planner, 'GET', saved.id)).toThrow(expect.objectContaining({ status: 404 }));
  expect(db['cad-results'].find(row => row.id === saved.id)).not.toHaveProperty('payload');
  expect(upgrade(db, older.id)).toMatchObject({ version: 3 });
});

test('keeps a CAD archive referenced by a published task', () => {
  const db = database();
  const saved = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  const task = cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });

  expect(() => cadResultsRequest(db, planner, 'DELETE', saved.id)).toThrow(expect.objectContaining({ code: 'CAD_ARCHIVE_IN_USE' }));
  expect(cadResultsRequest(db, planner, 'GET', saved.id)).toMatchObject({ status: 'published', taskId: task.taskId });
});

test('delivers published evidence to the task reasoning gateway', async () => {
  const db = database();
  db.users = [{ ...planner.person, roleId: 'planner', status: '启用' }];
  db.settings = { agentConfigs: [{ id: 'reasoner', kind: 'PROCESS_REASONING', name: '推理', enabled: true,
    environment: 'dev', connectionKey: 'gateway', definitionId: 'cad-process' }],
  connections: [{ key: 'gateway', protocol: 'AGENT_API' }] };
  db['workflow-versions'][0].taskAgentId = 'reasoner';
  const original = { revision: 0, features: [{ ...feature, requirements: { tolerance: '待核猜测' } }] };
  const review = reviewManufacturingRequirement(result, original, planner, {
    requirementId: 'feature:M-1:roughness', status: 'confirmed', value: 'Ra 1.6 μm', reason: '技术文件 §3',
  }, undefined, job.jobId);
  const saved = saveCadResult(db, planner, job, result, review);
  const task = cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' });
  const fetchMock = vi.fn().mockResolvedValue(new Response('data: {"type":"AGENT_END"}\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    const routes = createLocalAgentRoutes({ transaction: handler => handler(db) }, { baseUrl: 'http://localhost:33000', token: 'test' });
    const url = new URL(`/tasks/${task.taskId}/agent-conversation`, 'http://local.invalid');
    const res = Object.assign(new EventEmitter(), { writeHead: vi.fn(), write: vi.fn(), end: vi.fn() });
    const send = () => routes.match(url.pathname, 'POST')({ method: 'POST', role: 'U1', url, data: { message: '拟定工艺路线' } }, res);
    await expect(send()).rejects.toMatchObject({ code: 'PLANNING_INPUT_NOT_FOUND' });
    const frozen = taskRequest(db, ['tasks', task.taskId, 'planning-input'], 'POST', {
      expectedRevision: 1, conditions: { material: '试验牌号', materialEvidence: '测试证据', batchSize: 3 },
    }, planner);
    await send();
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.prompt).toContain(saved.id);
    expect(request.prompt).toContain('"parameter":"Ra","value":1.6,"unit":"um"');
    expect(request.prompt).toContain(frozen.sha256);
    expect(db['agent-conversations'][0].planningRun.inputId).toBe(frozen.inputId);
    expect(request.prompt).toContain('M-1');
    expect(request.prompt).not.toContain('待核猜测');
  } finally { vi.unstubAllGlobals(); }
});

test('freezes isolated inputs, preserves prior versions and checks owner and archive integrity', () => {
  const db = database();
  db['workflow-versions'][0].nodes.push({ key: 'candidate', label: '候选', viewKey: 'routeProposal' });
  const form = { partTypeId: 'PT', sceneId: 'SC', workflowVersionId: 'V' };
  const makeTask = (key, code) => {
    const partFeature = { ...feature, id: key, code };
    const source = { ...result, features: [partFeature] };
    const review = { revision: 1, features: [partFeature] };
    const saved = saveCadResult(db, planner, { ...job, jobId: key }, source, review);
    return cadResultsRequest(db, planner, 'POST', saved.id, 'publish', form);
  };
  const first = makeTask('rod-1', 'SHAFT_RING_GROOVE');
  const second = makeTask('rod-2', 'SHAFT_EXTERNAL_CYLINDER');
  const answers = [{ itemKey: 'material', value: '40Cr' }, { itemKey: 'materialEvidence', value: '样件测试依据' },
    { itemKey: 'batchSize', value: '8' }];
  taskRequest(db, ['tasks', first.taskId, 'nodes', 'features', 'actions'], 'POST', { expectedRevision: 1, answers }, planner);
  const current = (id, inputId) => taskRequest(db, ['tasks', id, 'planning-input', inputId], 'GET', undefined, planner);
  const revised = (id, expectedRevision, batchSize) => taskRequest(db, ['tasks', id, 'planning-input'], 'POST', {
    expectedRevision, conditions: { material: '40Cr', materialEvidence: '样件测试依据', batchSize },
  }, planner);
  const firstInput = current(first.taskId);
  expect(firstInput.features.map(row => row.code)).toEqual(['SHAFT_RING_GROOVE']);
  expect(() => revised(first.taskId, 1, 9)).toThrow();
  const secondInput = revised(first.taskId, 2, 12);
  expect(secondInput.inputVersion).toBe(2);
  expect(secondInput.sha256).not.toBe(firstInput.sha256);
  expect(current(first.taskId, firstInput.inputId)).toEqual(firstInput);
  expect(revised(first.taskId, 3, 12).inputVersion).toBe(2);
  expect(revised(second.taskId, 1, 3).features.map(row => row.code)).toEqual(['SHAFT_EXTERNAL_CYLINDER']);
  expect(() => taskRequest(db, ['tasks', first.taskId, 'planning-input'], 'GET', undefined, {
    ...planner, person: { ...planner.person, id: 'U2' },
  })).toThrow();
  const entry = db['cad-results'].find(row => row.id === first.analysisResultId);
  entry.payload.manufacturingModel.features[0].code = 'changed';
  expect(() => current(first.taskId)).toThrow();
  db['cad-results'] = db['cad-results'].filter(row => row.id !== first.analysisResultId);
  expect(() => taskRequest(db, ['tasks', first.taskId, 'nodes', 'features'], 'GET', undefined, planner)).toThrow();
});

test('keeps historical archive records readable and prevents legacy text from becoming planning facts', () => {
  const db = database();
  const { id } = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  const current = db['cad-results'][0];
  const { manufacturingModel: MODEL, ...legacy } = current.payload;
  current.payload = { ...legacy, schemaVersion: 1 };
  delete current.modelSha256;
  delete current.payloadSha256;
  expect(cadResultsRequest(db, planner, 'GET', id).payload.schemaVersion).toBe(1);
  expect(() => cadResultsRequest(db, planner, 'POST', id, 'publish', {})).toThrow('复核');
  const ready = upgrade(db, id);
  const next = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] }, undefined, { archiveId: ready.id });
  expect(next).toMatchObject({ id: ready.id, version: 2 });
  expect(cadResultsRequest(db, planner, 'GET', id).payload.schemaVersion).toBe(1);
});

test('leaves files and tasks unchanged when publish validation fails', () => {
  const db = database();
  const saved = saveCadResult(db, planner, job, result, { revision: 0, features: [feature] });
  expect(() => cadResultsRequest(db, planner, 'POST', saved.id, 'publish', { partTypeId: 'missing' })).toThrow();
  expect(db.tasks).toEqual([]);
  expect(db.files).toBeUndefined();
  expect(db['cad-results'][0].status).toBe('saved');
});
