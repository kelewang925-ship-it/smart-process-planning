import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('toggles historical archive cards without clearing an active search', async ({ page }) => {
  const base = { fileName: 'shaft.step', status: 'saved', createdAt: '2026-12-04T07:00:00Z' };
  await page.route('**/api/v1/auth/me', route => route.fulfill({
    json: { person: { id: 'planner', name: '工艺员' }, allowedActions: ['task.read'] },
  }));
  await page.route(/\/api\/v1\/cad-results\?versions=all$/, route => route.fulfill({ json: [
    { ...base, id: 'CAD-V2', version: 2, isLatestVersion: true },
    { ...base, id: 'CAD-V1', version: 1, isLatestVersion: false },
    { ...base, id: 'CAD-OTHER', fileName: 'other.step', version: 1, isLatestVersion: true },
  ] }));

  await page.goto('/cad-results');
  const search = page.getByRole('searchbox', { name: '搜索' });
  const latest = page.getByRole('checkbox', { name: '仅显示最新版本' });
  const cards = page.locator('.cad-archive-card');
  await expect(latest).toBeChecked();
  await search.fill('shaft');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('V2');

  await latest.uncheck();
  await expect(search).toHaveValue('shaft');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'V1' }).getByRole('link', { name: '打开档案' })).toHaveAttribute('href', '/cad-results/CAD-V1');
  await latest.check();
  await expect(cards).toHaveCount(1);
  await expect(search).toHaveValue('shaft');
});

test('opens a large CAD archive before rendering its bounded JSON preview', async ({ page }) => {
  const evidence = 'cad-evidence '.repeat(130_000);
  const record = {
    id: 'CAD-LARGE', jobId: 'job-large', fileName: 'large.step', version: 1, status: 'saved',
    createdAt: '2026-12-04T07:00:00Z', modelSha256: 'model', confirmedFeatures: 0, pendingRequirements: 0,
    payload: { features: [], geometry: [], requirements: [], evidence },
  };
  await page.route('**/api/v1/auth/me', route => route.fulfill({
    json: { person: { id: 'planner', name: '工艺员' }, allowedActions: ['task.read'] },
  }));
  await page.route('**/api/v1/cad-results/CAD-LARGE', route => route.fulfill({ json: record }));

  await page.goto('/cad-results/CAD-LARGE');
  const preview = page.locator('.cad-analysis-json');
  await expect(page.getByText('large.step · V1', { exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.getByRole('button', { name: '查看 JSON 预览' }).click();
  await expect(preview).toBeVisible();
  expect((await preview.textContent()).length).toBe(16000);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出档案 JSON' }).click();
  const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(exported.evidence).toBe(evidence);
  await page.getByRole('button', { name: '收起 JSON 预览' }).click();
  await expect(preview).toHaveCount(0);
});
