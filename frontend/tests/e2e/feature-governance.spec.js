import { expect, test } from '@playwright/test';

test('shows the checked-in outer cylinder JavaScript in its definition details', async ({ page }) => {
  await page.goto('/feature-library');
  await page.getByRole('button', { name: /外圆\s+SHAFT_EXTERNAL_CYLINDER$/ }).click();
  await expect(page.getByText('待迁移脚本', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看 JavaScript 源码' }).click();
  const drawer = page.getByRole('dialog', { name: '外圆 · JavaScript 源码' });
  await expect(drawer.getByText('external-cylinder.js', { exact: true })).toHaveCount(0);
  await expect(drawer.locator('pre')).toContainText('function recognize');
  await expect(drawer.getByText('当前正式识别使用 Python 兼容算法。', { exact: false })).toBeVisible();
});

test('saves one code-bound script draft and reopens its stored text', async ({ page }) => {
  test.skip(process.env.CAD_SCRIPT_TEST_ISOLATED !== '1', 'Requires a dedicated local JSON test directory');
  await page.addInitScript(() => sessionStorage.setItem('demoRole', 'maintainer'));
  await page.goto('/feature-library');
  await page.getByRole('button', { name: /外圆\s+SHAFT_EXTERNAL_CYLINDER$/ }).click();
  await page.getByRole('button', { name: '编辑识别脚本', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '算法与审核' });
  const source = editor.getByRole('textbox', { name: 'JavaScript 算法' });
  const updated = (await source.inputValue()) + '\n// 独立验收草稿';
  await source.fill(updated);
  const savedRequest = page.waitForRequest(request => request.method() === 'POST'
    && request.url().endsWith('/scripts/SHAFT_EXTERNAL_CYLINDER'));
  await editor.getByRole('button', { name: '保存草稿' }).click();
  const payload = (await savedRequest).postDataJSON();
  expect(payload).toMatchObject({ currentHash: null, definition: { algorithm: { source: updated } } });
  expect(payload.baseVersion).toBeUndefined();
  await expect(editor.getByText('迁移试验脚本', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /外圆\s+SHAFT_EXTERNAL_CYLINDER$/ }).click();
  await page.getByRole('button', { name: '编辑识别脚本', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'JavaScript 算法' })).toHaveValue(updated);
});

test('opens the algorithm workspace without changing the legacy definitions', async ({ page }) => {
  test.setTimeout(90_000);
  const definition = { code: 'SHAFT_DYNAMIC_END', name: '端面环带候选', type: 'shaft_dynamic_end',
    family: '轴类', recognitionMode: 'AUTO', roles: [], outputs: [], config: {}, execution: {},
    algorithm: { source: 'function recognize(ctx, config) { return { candidates: [] }; }' } };
  await page.route('**/api/v1/**', route => {
    const { pathname } = new URL(route.request().url());
    const responses = {
      '/api/v1/auth/me': { person: { id: 'maintainer', name: '开发联调账号', role: 'maintainer' },
        allowedActions: ['master-data.read', 'master-data.write'] },
      '/api/v1/feature-library': [{ code: 'SHAFT_LEGACY', name: '既有外圆', family: '轴类',
        referenceOnly: true, basicInfo: [], roles: [], conditions: [], outputs: [] }],
      '/api/v1/feature-governance': { drafts: [{ id: 'draft-test', revision: 2, status: 'VALIDATED',
        ownerId: 'maintainer', definition }], reviews: [], versions: [], tests: [], samples: [] },
    };
    return route.fulfill({ json: responses[pathname] ?? [] });
  });
  await page.goto('/feature-library');
  await expect(page.getByRole('heading', { name: '加工特征库' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '既有外圆' })).toBeVisible();
  await page.getByRole('button', { name: '算法与审核' }).click();
  const drawer = page.getByRole('dialog', { name: '算法与审核' });
  await drawer.getByRole('button', { name: '打开草稿' }).click();
  await expect(drawer.getByRole('button', { name: '提交审核' })).toBeDisabled();
  await drawer.getByRole('button', { name: '编辑草稿' }).click();
  await expect(drawer.getByRole('textbox', { name: 'JavaScript 算法' })).toHaveValue(definition.algorithm.source);
});

test('uses the submitted revision and audit note to approve another user’s draft', async ({ page }) => {
  test.setTimeout(90_000);
  const makeDraft = (id, ownerId, name) => ({ id, ownerId, revision: 4, status: 'SUBMITTED',
    definition: { code: id, name, recognitionMode: 'MANUAL_REFERENCE', roles: [], outputs: [] } });
  const drafts = [makeDraft('SHAFT_REFERENCE', 'maintainer', '待审轴端'), makeDraft('SHAFT_OWN', 'reviewer', '本人的轴端')];
  const reviews = drafts.map(row => ({ id: row.id, draftId: row.id, revision: 4, status: 'SUBMITTED', submittedBy: row.ownerId }));
  await page.route('**/api/v1/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/reviews/SHAFT_REFERENCE/approve')) {
      reviews[0].status = 'APPROVED';
      return route.fulfill({ json: { code: drafts[0].id, version: 1, active: true, definition: drafts[0].definition } });
    }
    const responses = {
      '/api/v1/auth/me': { person: { id: 'reviewer', name: '审核员' }, allowedActions: ['master-data.read', 'feature.review'] },
      '/api/v1/feature-library': [],
      '/api/v1/feature-governance': { drafts, reviews, versions: [], tests: [], samples: [] },
    };
    return route.fulfill({ json: responses[pathname] ?? [] });
  });
  await page.goto('/feature-library');
  await page.getByRole('button', { name: '算法与审核' }).click();
  const drawer = page.getByRole('dialog', { name: '算法与审核' });
  await drawer.getByRole('tab', { name: '审核', exact: true }).click();
  const own = drawer.getByRole('row', { name: /本人的轴端/ });
  await expect(own.getByRole('button', { name: '查看提交内容' })).toBeVisible();
  await expect(own.getByRole('button', { name: '批准并发布' })).toHaveCount(0);
  await drawer.getByRole('row', { name: /待审轴端/ }).getByRole('button', { name: '批准并发布' }).click();
  const dialog = page.getByRole('dialog', { name: '批准并发布' });
  await expect(dialog.getByRole('button', { name: '确认操作' })).toBeDisabled();
  await dialog.getByRole('textbox', { name: '操作理由' }).fill('已核对发布依据');
  const sent = page.waitForRequest(request => request.url().endsWith('/reviews/SHAFT_REFERENCE/approve'));
  await dialog.getByRole('button', { name: '确认操作' }).click();
  expect((await sent).postDataJSON()).toEqual({ expectedRevision: 4, note: '已核对发布依据' });
});
