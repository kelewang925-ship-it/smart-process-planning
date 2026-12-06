import { expect, test } from '@playwright/test';

test('takes a selected CAD face through confirmation, proposal and the draft test workspace', async ({ page }) => {
  const id = '11111111-1111-4111-8111-111111111111';
  const faceId = 'S001-F000004';
  const resultHash = 'a'.repeat(64);
  const feature = { id: 'F001', type: 'plane', name: '平面', faceIds: [faceId], parameters: {}, status: 'pending' };
  const job = { jobId: id, status: 'SUCCEEDED', fileName: 'fixture.step', stages: [], artifactHashes: { result: resultHash },
    result: { unit: 'mm', geometry: [{ id: faceId, kind: 'plane', areaMm2: 100 }], features: [feature], warnings: [] } };
  const definition = { code: 'TEST_PLANE', name: '支承面', type: 'test_plane', recognitionMode: 'AUTO',
    roles: [], outputs: [], algorithm: { source: 'function recognize(ctx, config) { return {candidates: []}; }' } };
  const draft = { id: 'fixture-draft', ownerId: 'planner', revision: 1, status: 'VALIDATED', definition,
    assistantOrigin: { jobId: id, faceIds: [faceId] } };
  const seen = [];
  let testStarted = false;
  await page.route('**/api/v1/**', route => {
    const { pathname } = new URL(route.request().url());
    const operation = pathname.split('/').at(-1);
    if (pathname.includes('/feature-assistant/')) {
      seen.push([operation, route.request().postDataJSON()]);
      if (operation === 'inspect') return route.fulfill({ json: { classification: 'NEW_FEATURE', definitions: [],
        candidates: [], pmiKinds: [], faces: [{ id: faceId, kind: 'plane', neighborKinds: ['plane'] }] } });
      if (operation === 'generate') return route.fulfill({ json: { proposalId: 'proposal', definition, explanation: '根据曲面类别定位支承面。' } });
      return route.fulfill({ json: draft });
    }
    if (operation === 'selection-test') {
      testStarted = true;
      seen.push([operation, route.request().postDataJSON()]);
      return route.fulfill({ status: 202, json: { id: 'trial' } });
    }
    if (operation === 'model') return route.fulfill({ status: 404 });
    const responses = {
      '/api/v1/auth/me': { person: { id: 'planner', name: '工艺员' }, allowedActions: ['task.read', 'task.operate', 'master-data.read'] },
      '/api/v1/cad-analysis/jobs': {},
      [`/api/v1/cad-analysis/jobs/${id}`]: job,
      '/api/v1/feature-governance': { drafts: [draft], tests: testStarted ? [{ id: 'trial', draftId: draft.id, revision: 1,
        status: 'PASSED', kind: 'SELECTION', results: [] }] : [] },
    };
    return route.fulfill({ json: responses[pathname] ?? [] });
  });
  await page.goto(`/cad-analysis?job=${id}&feature=F001`);
  await page.getByRole('button', { name: '用所选面生成或修订识别算法' }).click();
  const dialog = page.getByRole('dialog', { name: '解析助手 · 生成或修订识别算法' });
  await dialog.getByRole('button', { name: '读取几何证据并匹配' }).click();
  await expect(dialog.getByText('新特征候选')).toBeVisible();
  await dialog.getByLabel('新特征编码').fill('TEST_PLANE');
  await dialog.getByLabel('确认的特征语义').fill('支承面');
  await dialog.getByLabel('用途、问题及预期输出').fill('识别支承面并输出面积');
  await dialog.getByLabel(`几何角色 ${faceId}`).fill('surface');
  await dialog.getByRole('button', { name: '确认语义并生成 JavaScript' }).click();
  await expect(dialog.getByText('根据曲面类别定位支承面。')).toBeVisible();
  await dialog.getByRole('button', { name: '保存草稿并进入测试' }).click();
  await expect(page).toHaveURL(/\/feature-library\?draft=fixture-draft$/);
  const workspace = page.getByRole('dialog', { name: '算法与审核' });
  await expect(workspace.getByRole('button', { name: '提交审核' })).toBeDisabled();
  await workspace.getByRole('button', { name: '运行原模型选面测试' }).click();
  await expect(workspace.getByText('原模型选面', { exact: true })).toBeVisible();
  expect(seen).toEqual([
    ['inspect', expect.objectContaining({ faceIds: [faceId], resultHash, expectedRevision: 0 })],
    ['generate', expect.objectContaining({ code: 'TEST_PLANE', name: '支承面', roles: { [faceId]: 'surface' } })],
    ['draft', expect.objectContaining({ proposalId: 'proposal' })],
    ['selection-test', { expectedRevision: 1 }],
  ]);
});
