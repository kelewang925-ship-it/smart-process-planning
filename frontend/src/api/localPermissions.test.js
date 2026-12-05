// @vitest-environment node

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { demoRequest } from './demoTransport';
import { saveCadResult } from './cad/localCadResults';
import { createLocalCadAnalysis } from './cad/localCadAnalysis';
import { createLocalAgentRoutes } from './localAgentRoutes';
import { canPublishCadResult, canSaveCadResult } from './permissions';

function setup() {
  const db = Object.fromEntries(['settings', 'users', 'knowledge', 'rules', 'resources', 'materials', 'cutting-params',
    'knowledge-reviews', 'algorithm-settings'].map(table => [table, JSON.parse(
    readFileSync(new URL(`./data/${table}.json`, import.meta.url), 'utf8').replace(/^\uFEFF/, ''),
  )]));
  const send = (method, path, data, role = 'maintainer') =>
    demoRequest(db, new URL(path, 'http://local.test'), { method, data, role });
  const createRole = actions => send('POST', '/admin/roles', { name: '试验权限', actions });
  const createUser = roleId => send('POST', '/admin/users', { account: 'test-user', name: '试验用户', roleId });
  return { db, send, createRole, createUser };
}

it('uses the assigned role for reads, writes and current intake authorization', () => {
  const { db, send, createRole, createUser } = setup();
  const reads = ['knowledge.read', 'rule.read', 'resource.read', 'master-data.read'];
  const role = createRole(reads);
  const user = createUser(role.key);
  expect(send('GET', '/auth/me', undefined, user.id).allowedActions).toEqual(reads);
  for (const area of ['knowledge', 'rules', 'resources']) {
    const items = send('GET', `/${area}`, undefined, user.id);
    expect(items.length).toBeGreaterThan(0);
    expect(() => send('POST', `/${area}`, {}, user.id)).toThrow('没有该操作的权限');
    expect(() => send('PATCH', `/${area}/${items[0].id}`, {}, user.id)).toThrow('没有该操作的权限');
    expect(() => send('DELETE', `/${area}/${items[0].id}`, undefined, user.id)).toThrow('没有该操作的权限');
    expect(() => send('POST', '/intake-drafts', { target: area, description: '测试' }, user.id)).toThrow('没有该操作的权限');
  }
  expect(() => send('POST', '/master-data/cutting-params/intake', { description: '材料牌号：45' }, user.id))
    .toThrow('没有该操作的权限');
  expect(() => send('POST', '/resources/imports', { rows: [] }, user.id)).toThrow('没有该操作的权限');
  expect(() => send('POST', '/admin/roles', { name: '越权', actions: ['settings.write'] }, user.id)).toThrow('没有该操作的权限');
  send('PATCH', `/admin/roles/${role.key}`, { actions: [...reads, 'resource.write'] });
  const before = db.resources.length;
  const draft = send('POST', '/intake-drafts', { target: 'resources', description: '试验设备' }, user.id);
  send('PATCH', `/admin/roles/${role.key}`, { actions: reads });
  expect(() => send('POST', `/intake-drafts/${draft.id}/commit`, { fields: draft.fields }, user.id)).toThrow('没有该操作的权限');
  expect(db.resources.length).toBe(before);
  send('PATCH', `/admin/users/${user.id}/roles`, { roleId: 'planner' });
  expect(send('GET', '/auth/me', undefined, user.id).allowedActions).toContain('task.create');
  expect(() => send('GET', '/auth/me', undefined, 'unknown')).toThrow('请选择已启用的本地样例账号');
});

it('grants CAD archive saving to all maintenance accounts with owner isolation', () => {
  const { db, send, createUser } = setup();
  const newMaintainer = createUser('maintainer');
  const job = { jobId: 'cad-permission-job', fileName: 'part.step', inputKind: 'STEP' };
  const result = { unit: 'mm', geometry: [], features: [] };
  const review = { revision: 0, features: [] };
  const archives = ['U-02', 'U-03', newMaintainer.id].map(account => {
    const user = send('GET', '/auth/me', undefined, account);
    expect(canSaveCadResult(user.allowedActions)).toBe(true);
    expect(canPublishCadResult(user.allowedActions)).toBe(true);
    expect(user.allowedActions).not.toContain('task.operate');
    const archive = saveCadResult(db, user, job, result, review, null, { draft: true });
    expect(archive).toMatchObject({ ownerId: account, status: 'saved' });
    expect(send('GET', '/cad-results', undefined, account).map(row => row.id)).toEqual([archive.id]);
    expect(() => send('POST', '/tasks', { taskMode: 'DEMO' }, account)).toThrow('没有该操作的权限');
    return archive.id;
  });
  expect(new Set(archives).size).toBe(3);
  const viewerAccount = send('POST', '/admin/users', { account: 'test-viewer', name: '试验查看者', roleId: 'viewer' });
  const viewer = send('GET', '/auth/me', undefined, viewerAccount.id);
  expect(canSaveCadResult(viewer.allowedActions)).toBe(false);
  expect(canPublishCadResult(viewer.allowedActions)).toBe(false);
  expect(() => saveCadResult(db, viewer, job, result, review, null, { draft: true })).toThrow('没有该操作的权限');
});

it('lets maintenance accounts confirm features in bulk and define a feature through their own CAD assistant', async () => {
  const { db } = setup();
  db.settings.cadAnalysisAgent = { agentConfigId: 'cad-test' };
  db.settings.agentConfigs = [{ id: 'cad-test', enabled: true, kind: 'CAD_ANALYSIS', environment: 'dev',
    definitionId: 'cad-definition', connectionKey: 'agent' }];
  const directory = await mkdtemp(join(tmpdir(), 'cad-review-test-'));
  const owner = join(directory, createHash('sha256').update('U-02').digest('hex'));
  const jobId = randomUUID();
  const folder = join(owner, jobId);
  const store = { transaction: callback => callback(db) };
  const analysis = createLocalCadAnalysis({ directory, store });
  const assistantUrl = new URL(`/cad-analysis/jobs/${jobId}/assistant`, 'http://local.test');
  const assistant = createLocalAgentRoutes(store, { baseUrl: 'http://localhost:33000', token: 'test' }, analysis)
    .match(assistantUrl.pathname, 'POST');
  const faceIds = ['S1', 'S2'];
  const define = role => assistant({ role, url: assistantUrl, data: { question: '强制定义为检验组合', faceIds } }, new EventEmitter());
  const post = (role, operation, expectedRevision) => analysis({ role, jobId, method: 'POST', action: 'review',
    data: { operation, expectedRevision } });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'job.json'), JSON.stringify({ jobId, status: 'SUCCEEDED', inputKind: 'STEP' }));
  const geometry = faceIds.map(id => ({ id, kind: 'plane', meshKey: id, triangleCount: 4 }));
  await writeFile(join(folder, 'result.json'), JSON.stringify({ geometry, features: [
    { id: 'pending', scope: 'part', status: 'pending', faceIds: ['S1'] },
    { id: 'rejected', scope: 'part', status: 'rejected', faceIds: ['S2'] },
    { id: 'geometry', type: 'plane', status: 'pending', faceIds: ['S1'] },
  ], pmi: { annotations: [
    { annotationId: 'PMI:#1', annotationType: 'dimension', references: [{ mappingStatus: 'exact', faceIds: ['S1'] }],
      dimension: { type: 'Size_Diameter', nominalValue: 15, unit: 'mm' } },
    { annotationId: 'PMI:#2', annotationType: 'graphic', references: [] },
  ] } }));
  try {
    await expect(post('U-03', 'confirmAllManufacturing', 0)).rejects.toMatchObject({ status: 404 });
    await expect(post('U-02', 'generateManufacturing', 0)).rejects.toMatchObject({ status: 403 });
    const reviewed = await post('U-02', 'confirmAllManufacturing', 0);
    expect(reviewed.revision).toBe(1);
    expect(reviewed.features).toMatchObject([
      { id: 'pending', status: 'confirmed', manufacturingReview: { reviewerId: 'U-02' } },
      { id: 'rejected', status: 'rejected' },
      { id: 'geometry', status: 'pending' },
    ]);
    await expect(post('U-02', 'confirmAllManufacturing', 0)).rejects.toMatchObject({ code: 'CAD_REVIEW_CONFLICT' });
    await expect(post('U-02', 'confirmAllManufacturing', 1)).resolves.toMatchObject({ revision: 1 });
    await expect(analysis({ role: 'U-02', jobId, method: 'POST', action: 'review', data: {
      operation: 'addCustomPartFeature', name: '检验组合', faceIds, expectedRevision: 1,
    } })).rejects.toMatchObject({ status: 403 });
    await expect(define('U-03')).rejects.toMatchObject({ status: 404 });
    await expect(define('U-02')).resolves.toMatchObject({
      answer: expect.stringContaining('待人工确认'), partUpdate: { createdCount: 1, review: { revision: 2 } },
    });
    const updated = await analysis({ role: 'U-02', jobId, method: 'GET' });
    expect(updated.review.features).toContainEqual(expect.objectContaining({ faceIds, status: 'pending' }));
    await expect(post('U-03', 'confirmAllStepPmi', 2)).rejects.toMatchObject({ status: 404 });
    await expect(post('U-02', 'confirmAllStepPmi', 2)).resolves.toMatchObject({ confirmedCount: 1, pendingCount: 1,
      review: { revision: 3, requirementReviews: [{ id: 'PMI:#1', status: 'confirmed', value: '⌀15 mm' }] } });
    await expect(post('U-02', 'confirmAllStepPmi', 2)).rejects.toMatchObject({ code: 'CAD_REVIEW_CONFLICT' });
    await expect(post('U-02', 'confirmAllStepPmi', 3)).resolves.toMatchObject({ confirmedCount: 0, pendingCount: 1, review: { revision: 3 } });
  } finally {
    for (const file of ['job.json', 'result.json', 'review.json']) {
      await unlink(join(folder, file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(folder);
    await rmdir(owner);
    await rmdir(directory);
  }
});

it('blocks conflicting effective ranges and retains the version predated by an edit', () => {
  const { send } = setup();
  const kind = '/master-data/cutting-params';
  const original = send('GET', kind)[0];
  const { id: originalId, ...values } = original;
  expect(() => send('POST', kind, values)).toThrow(originalId);
  const next = send('PATCH', `${kind}/${originalId}`, { version: 'V2027.1', effectiveFrom: '2027-01-01', vc: '100-140' });
  expect(next.id).not.toBe(originalId);
  expect(send('GET', kind).find(item => item.id === originalId)).toMatchObject({
    status: '停用', replacedBy: next.id, effectiveTo: '2026-12-31', vc: values.vc,
  });
  const batch = send('POST', `${kind}/imports`, { rows: [{ ...values, id: 'CP-CONFLICT' }, { id: 'CP-MISSING' }] });
  expect(batch.rows.map(row => row.state)).toEqual(['冲突', '字段有误']);
});

it('maintains unique material grades and uses them for blank records', () => {
  const { send } = setup();
  const material = send('POST', '/master-data/materials', { grade: 'TEST-GRADE', standard: '工厂材料规范', category: '试验材料' });
  expect(send('GET', '/master-data/materials')).toContainEqual(material);
  expect(() => send('POST', '/master-data/materials', { grade: 'test-grade' })).toThrow('牌号');
  const blank = { type: '棒料', grade: 'test-grade', spec: 'φ85 × 650', weight: 30,
    radialAllowance: 2, faceAllowance: 3, supply: '外购' };
  expect(send('POST', '/master-data/blanks', blank).grade).toBe(material.grade);
  expect(() => send('PATCH', `/master-data/materials/${material.id}`, { grade: 'RENAMED-GRADE' })).toThrow('引用');
  send('PATCH', `/master-data/materials/${material.id}/status`, { status: '停用' });
  expect(() => send('POST', '/master-data/blanks', blank)).toThrow('启用');
});

it('updates account status, revokes local access and protects the last enabled administrator', () => {
  const { send, createUser } = setup();
  const user = createUser('planner');
  const statusPath = `/admin/users/${user.id}/status`;
  expect(() => send('PATCH', statusPath, { status: '停用' }, 'planner')).toThrow('没有该操作的权限');
  expect(() => send('PATCH', statusPath, { status: '无效' })).toThrow('请选择启用或停用');
  expect(send('PATCH', statusPath, { status: '停用' })).toMatchObject({ status: '停用', roleId: 'planner' });
  expect(() => send('GET', '/auth/me', undefined, user.id)).toThrow('请选择已启用的本地样例账号');
  expect(send('GET', '/auth/me').accounts.some(account => account.value === user.id)).toBe(false);
  expect(send('PATCH', statusPath, { status: '启用' })).toMatchObject({ status: '启用', roleId: 'planner' });
  expect(send('GET', '/auth/me', undefined, user.id).accounts.some(account => account.value === user.id)).toBe(true);
  send('PATCH', '/admin/users/U-03/status', { status: '停用' });
  expect(() => send('PATCH', '/admin/users/U-02/status', { status: '停用' })).toThrow('须保留至少一个');
  expect(send('GET', '/admin/users').find(account => account.id === 'U-02').status).toBe('启用');
});

it('requires explicit handling before activating a review that conflicts with current records', () => {
  const { db, send } = setup();
  const priorKnowledge = { id: 'K-REVIEW-BASE', title: '既有检验知识', status: '生效' };
  const priorRule = { id: 'R-REVIEW-BASE', title: '既有检验规则', status: '生效' };
  const review = { id: 'A-REVIEW-FIXTURE', title: '替代检验要求', scope: '企业级', status: '待审核',
    content: '核对适用范围后替代旧条款。', conflicts: [{ id: priorKnowledge.id }, { id: priorRule.id }] };
  db.knowledge.push(priorKnowledge);
  db.rules.push(priorRule);
  db['knowledge-reviews'].push(review);
  const path = `/knowledge-reviews/${review.id}/decision`;
  expect(() => send('POST', path, { decision: 'APPROVED' })).toThrow('请选择替代既有条款');
  expect(review.status).toBe('待审核');
  send('POST', path, { decision: 'APPROVED', cfDecision: 'replace' });
  expect(review.status).toBe('已通过');
  for (const conflict of review.conflicts) {
    const rows = conflict.id.startsWith('R-') ? db.rules : db.knowledge;
    expect(rows.find(row => row.id === conflict.id)).toMatchObject({ status: '已失效', replacedBy: db.knowledge[0].id });
  }
});
