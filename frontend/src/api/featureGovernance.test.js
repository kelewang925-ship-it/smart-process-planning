// @vitest-environment node
import { expect, test } from 'vitest';
import { createFeatureGovernance, activeFeaturePlan } from './featureGovernance.js';
import { createLocalFeatureRuntime } from './cad/localFeatureRuntime.js';

const definition = {
  code: 'NEW_MANUAL', name: '基准复核', type: 'reference_check', recognitionMode: 'MANUAL_REFERENCE',
  roles: [], outputs: [], config: {},
};

function fixture(options) {
  const actions = ['master-data.read', 'master-data.write', 'feature.review', 'feature.release'];
  const db = { users: ['author', 'reviewer'].map(id => ({ id, name: id, roleId: 'feature-admin', status: '启用' })),
    settings: { roles: [{ key: 'feature-admin', actions }] } };
  const store = { transaction: async handler => handler(db) };
  const governance = createFeatureGovernance({ store, ...options });
  const request = (method, path, data, role = 'author') =>
    governance({ method, path: '/feature-governance' + path, data, role });
  return { db, request };
}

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
