// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { createFeatureGovernance, activeFeaturePlan } from './featureGovernance.js';
import { createLocalFeatureRuntime } from './cad/localFeatureRuntime.js';

const definition = {
  code: 'NEW_MANUAL', name: '基准复核', type: 'reference_check', recognitionMode: 'MANUAL_REFERENCE',
  roles: [], outputs: [], config: {},
};

function fixture(options) {
  const actions = ['master-data.read', 'master-data.write', 'task.read', 'feature.review', 'feature.release'];
  const db = { users: ['author', 'reviewer'].map(id => ({ id, name: id, roleId: 'feature-admin', status: '启用' })),
    settings: { roles: [{ key: 'feature-admin', actions }] } };
  const store = { transaction: async handler => handler(db) };
  const governance = createFeatureGovernance({ store, ...options });
  const request = (method, path, data, role = 'author') =>
    governance({ method, path: '/feature-governance' + path, data, role });
  return { db, request };
}

test('a smaller passing batch cannot clear an unresolved historical ownership conflict', async () => {
  const runtimeId = 'sha256:' + 'a'.repeat(64);
  const code = 'HISTORY_TEST';
  let disputed = true;
  const runTest = async sample => {
    const blocked = disputed && sample.id === 'history';
    return { modelHash: sample.modelHash, worker: 'docker/' + runtimeId, reviewRequired: blocked,
      features: sample.expected.map(row => ({ ...row, definition: { code } })),
      executions: [{ code, status: blocked ? 'REQUIRE_REVIEW' : sample.expected.length ? 'SUCCESS' : 'NO_MATCH' }],
      conflicts: blocked ? [{ code, status: 'REQUIRE_REVIEW' }] : [] };
  };
  const { db, request } = fixture({ runTest, runtimeId });
  const draft = await request('POST', '/drafts', { definition: { ...definition, code, recognitionMode: 'AUTO',
    algorithm: { source: 'function recognize() { return { candidates: [] }; }' } } });
  const path = '/drafts/' + draft.id;
  const revision = { expectedRevision: 1 };
  await request('POST', path + '/validate', revision);
  db['feature-governance'].samples = ['positive', 'negative', 'history'].map(id => ({
    id, code, ownerId: 'author', modelHash: id, polarity: id === 'positive' ? 'POSITIVE' : 'NEGATIVE',
    expected: id === 'positive' ? [{ faceRoles: { surface: ['F1'] }, parameters: {} }] : [],
  }));
  async function batch(sampleIds, status) {
    const record = await request('POST', path + '/tests', { ...revision, sampleIds });
    await vi.waitFor(() => expect(db['feature-governance'].tests.find(item => item.id === record.id).status).toBe(status));
  }
  await batch(['positive', 'negative', 'history'], 'FAILED');
  await batch(['positive', 'negative'], 'PASSED');
  await expect(request('POST', path + '/submit', revision)).rejects.toMatchObject({ status: 409 });
  disputed = false;
  await batch(['positive', 'negative', 'history'], 'PASSED');
  const state = db['feature-governance'];
  const resolved = state.tests.at(-1);
  state.drafts[0].assistantOrigin = { ownerId: 'author' };
  db.settings.roles[0].actions.push('task.operate');
  const selection = { ...resolved, kind: 'SELECTION', results: [], sampleIds: [] };
  state.tests.push({ ...selection, id: 'first' }, { ...selection, id: 'retry', status: 'FAILED' });
  const submission = { ...revision, note: '核对' };
  await expect(request('POST', path + '/submit', submission)).rejects.toThrow('原模型选面');
  state.tests.push({ ...selection, id: 'latest' });
  const review = await request('POST', path + '/submit', submission);
  expect(review.status).toBe('SUBMITTED');
  // Recreate an older submission where the conflict was only resolved under obsolete dependencies.
  state.tests.splice(state.tests.indexOf(resolved), 0, { ...resolved, id: 'obsolete', dependenciesHash: 'old' });
  resolved.results = resolved.results.filter(row => row.sampleId !== 'history');
  resolved.sampleIds = ['positive', 'negative'];
  const decision = { ...revision, note: '核查历史样件' };
  await expect(request('POST', '/reviews/' + review.id + '/approve', decision, 'reviewer'))
    .rejects.toThrow('历史样件');
  expect(state.versions).toHaveLength(0);
  await expect(request('POST', '/reviews/' + review.id + '/reject', decision, 'reviewer'))
    .resolves.toMatchObject({ status: 'REJECTED' });
});

test('reads checked-in shadow source for a legacy feature without creating an active version', async () => {
  const { db, request } = fixture(createLocalFeatureRuntime('.'));
  const result = await request('GET', '/shadow-source/SHAFT_EXTERNAL_CYLINDER');
  expect(result).toMatchObject({ code: 'SHAFT_EXTERNAL_CYLINDER',
    shadow: { file: 'external-cylinder.js', source: expect.stringContaining('function recognize') } });
  expect(await request('GET', '/shadow-source/SHAFT_RADIAL_BLIND_HOLE')).toMatchObject({ shadow: null });
  expect(activeFeaturePlan(db)).toEqual([]);
  expect(db['feature-governance']).toBeUndefined();
  db.settings.roles[0].actions = [];
  await expect(request('GET', '/shadow-source/SHAFT_EXTERNAL_CYLINDER')).rejects.toMatchObject({ status: 403 });
});

test('maintains a draft by feature code and stores the source as text without a supplied version', async () => {
  const { db, request } = fixture(createLocalFeatureRuntime('.'));
  const code = 'SHAFT_EXTERNAL_CYLINDER';
  const path = '/scripts/' + code;
  const template = await request('GET', path);
  expect(template).toMatchObject({ code, status: 'TEMPLATE', currentHash: null, draft: null });
  const source = template.definition.algorithm.source + '\n// 识别参数核对';
  const definition = { ...template.definition, algorithm: { source } };
  const saved = await request('POST', path, { definition, currentHash: null });
  expect(saved).toMatchObject({ status: 'DRAFT', migrationPreview: true, definition: { algorithm: { source } } });
  expect((await request('GET', path)).draft.id).toBe(saved.id);
  expect((await request('GET', path, undefined, 'reviewer')).status).toBe('TEMPLATE');
  expect(activeFeaturePlan(db)).toEqual([]);
  await expect(request('POST', path, { definition, currentHash: null })).rejects.toMatchObject({ status: 409 });
  await expect(request('POST', `/drafts/${saved.id}/validate`, { expectedRevision: 1 })).resolves.toMatchObject({ status: 'VALIDATED' });
  await expect(request('POST', `/drafts/${saved.id}/submit`, { expectedRevision: 1 })).rejects.toMatchObject({ status: 409 });
});

test('separates authors and reviewers, publishes snapshots, and rejects stale release changes', async () => {
  const { db, request } = fixture();
  const draft = await request('POST', '/drafts', { definition });
  expect(draft.status).toBe('DRAFT');
  await request('POST', `/drafts/${draft.id}/validate`, { expectedRevision: 1 });
  const review = await request('POST', `/drafts/${draft.id}/submit`, { expectedRevision: 1 });
  await expect(request('POST', `/reviews/${review.id}/approve`, { expectedRevision: 1, note: '核对' }))
    .rejects.toMatchObject({ status: 403 });
  const version = await request('POST', `/reviews/${review.id}/approve`, { expectedRevision: 1, note: '核对' }, 'reviewer');
  expect(version).toMatchObject({ version: 1, active: true });
  expect(activeFeaturePlan(db)).toEqual([]);
  await expect(request('POST', '/versions/NEW_MANUAL/disable', { expectedVersion: 9, note: '停用' }))
    .rejects.toMatchObject({ status: 409 });
  await request('POST', '/versions/NEW_MANUAL/disable', { expectedVersion: 1, note: '停用' });
  const state = await request('GET', '');
  expect(state.versions[0]).toMatchObject({ version: 1, definition, active: false });
});

test('editing a validated draft invalidates the validation and rejects stale revisions', async () => {
  const { request } = fixture();
  const draft = await request('POST', '/drafts', { definition });
  const path = `/drafts/${draft.id}`;
  await request('POST', path + '/validate', { expectedRevision: 1 });
  const revised = await request('PATCH', path, { expectedRevision: 1, definition: { ...definition, name: '新版本' } });
  expect(revised).toMatchObject({ status: 'DRAFT', revision: 2 });
  await expect(request('POST', path + '/submit', { expectedRevision: 1 })).rejects.toMatchObject({ status: 409 });
  await expect(request('POST', path + '/submit', { expectedRevision: 2 })).rejects.toMatchObject({ status: 409 });
});

test('static validation rejects a source with a forbidden host capability', async () => {
  const { request } = fixture();
  const row = await request('POST', '/drafts', { definition: { ...definition, code: 'NEW_AUTO',
    recognitionMode: 'AUTO', algorithm: { source: 'function recognize() { return process; }' } } });
  await expect(request('POST', '/drafts/' + row.id + '/validate', { expectedRevision: 1 }))
    .rejects.toMatchObject({ code: 'FEATURE_INVALID' });
  expect((await request('GET', '')).drafts[0].status).toBe('DRAFT');
});

test('rollback changes the active pointer and preserves both reviewed versions', async () => {
  const { request } = fixture();
  async function publish(input, baseVersion) {
    const row = await request('POST', '/drafts', { definition: input, baseVersion });
    const path = '/drafts/' + row.id;
    await request('POST', path + '/validate', { expectedRevision: 1 });
    const review = await request('POST', path + '/submit', { expectedRevision: 1 });
    return request('POST', '/reviews/' + review.id + '/approve', { expectedRevision: 1, note: '通过' }, 'reviewer');
  }
  await publish(definition, null);
  await publish({ ...definition, name: '新版基准复核' }, 1);
  await request('POST', '/versions/NEW_MANUAL/rollback', { expectedVersion: 2, version: 1, note: '恢复原版' });
  const state = await request('GET', '');
  expect(state.releases.NEW_MANUAL).toEqual({ version: 1, enabled: true });
  expect(state.versions.map(row => [row.version, row.active, row.definition.name]))
    .toEqual([[1, true, definition.name], [2, false, '新版基准复核']]);
});

test('rejects an automatic draft that overrides a legacy claim without cross-definition regression', async () => {
  const { request } = fixture();
  const row = await request('POST', '/drafts', { definition: { ...definition, code: 'NEW_EXCLUSIVE',
    recognitionMode: 'AUTO', ownership: { excludes: ['SHAFT_FACE'] },
    algorithm: { source: 'function recognize() { return {candidates:[]}; }' } } });
  await expect(request('POST', '/drafts/' + row.id + '/validate', { expectedRevision: 1 }))
    .rejects.toMatchObject({ code: 'FEATURE_CONFLICT' });
});

test('publishes an accepted cutover only after equivalence evidence covers two models', async () => {
  const runtimeId = `sha256:${'a'.repeat(64)}`;
  const runs = [];
  const runAcceptance = async (sample, plan, code) => {
    const entry = plan.find(row => row.code === code);
    runs.push({ model: sample.modelHash, cutover: entry.migration?.cutover, acceptanceId: entry.migration?.acceptanceId });
    return { passed: true, code, runtimeId, legacyCandidateCount: 2, cutoverCandidateCount: 2,
      checks: { candidateMatchesLegacy: true, candidatePresentAfterCutover: true, otherCodesUnchanged: true, noReviewRequired: true },
      candidateDifference: { missing: [], extra: [], different: [] }, otherCodeChanges: {} };
  };
  const resolveSample = async (owner, jobId) => ({ modelHash: `model-${jobId}`, settingsHash: `settings-${jobId}`,
    resultHash: `result-${jobId}`, faceIds: [] });
  const { db, request } = fixture({ ...createLocalFeatureRuntime('.'), runAcceptance, runtimeId, resolveSample });
  const code = 'SHAFT_EXTERNAL_CYLINDER';
  const template = await request('GET', '/scripts/' + code);
  const draft = await request('POST', '/scripts/' + code, { definition: template.definition, currentHash: null });
  await request('POST', `/drafts/${draft.id}/validate`, { expectedRevision: 1 });
  await expect(request('POST', '/acceptances', { draftId: draft.id, expectedRevision: 1, jobIds: ['job-1'] }))
    .rejects.toMatchObject({ code: 'FEATURE_INVALID' });
  const acceptance = await request('POST', '/acceptances', { draftId: draft.id, expectedRevision: 1,
    jobIds: ['job-1', 'job-2'] });
  expect(acceptance).toMatchObject({ code, status: 'RUNNING', revision: 1 });
  for (let index = 0; index < 40; index += 1) await new Promise(resolve => setTimeout(resolve, 0));
  expect((await request('GET', '')).drafts[0]).toMatchObject({ status: 'MIGRATION_ACCEPTED', acceptanceId: acceptance.id });
  expect(runs.map(row => row.cutover)).toEqual([true, true]);
  const review = await request('POST', `/drafts/${draft.id}/submit`, { expectedRevision: 1 });
  const published = await request('POST', `/reviews/${review.id}/approve`, { expectedRevision: 1, note: '验收通过' }, 'reviewer');
  expect(published).toMatchObject({ code, version: 1, migration: { cutover: true, acceptanceId: acceptance.id } });
  const plan = activeFeaturePlan(db);
  expect(plan).toHaveLength(1);
  expect(plan[0]).toMatchObject({ code, status: 'PUBLISHED', migration: { cutover: true, acceptanceId: acceptance.id } });
});
