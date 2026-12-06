import { expect, test } from '@playwright/test';

test('renders an unregistered script result with its roles and parameters', async ({ page }) => {
  const faceId = 'S001-F000004';
  const feature = {
    id: 'F099', type: 'measured_end_sample', featureKind: 'MANUFACTURING', source: 'geometry', status: 'pending',
    definition: { code: 'TEST_MEASURED_END', name: '实测端部', version: 2,
      roles: [{ key: 'end', label: '端部平面', acceptedKinds: ['plane'], minCount: 1, maxCount: 1, ownership: 'PRIMARY' }],
      outputs: [{ key: 'surfaceAreaMm2', label: '实测面积', unit: 'mm²', type: 'number' }] },
    faceIds: [faceId], faceRoles: { end: [faceId] }, parameters: { surfaceAreaMm2: 1256.637061436 },
    requirements: { tolerance: null, roughness: null }, recognition: { algorithmVersion: 2 },
  };
  await page.route('**/api/v1/auth/me', route => route.fulfill({
    json: { person: { id: 'planner', name: '工艺员' }, allowedActions: ['task.read'] },
  }));
  await page.route('**/api/v1/tasks', route => route.fulfill({ json: [] }));
  await page.route('**/api/v1/cad-analysis/jobs', route => route.fulfill({ json: {} }));
  await page.route('**/api/v1/cad-analysis/jobs/p2-result', route => route.fulfill({
    json: { jobId: 'p2-result', status: 'SUCCEEDED', fileName: 'sample.step', stages: [],
      result: { unit: 'mm', geometry: [{ id: faceId, kind: 'plane', areaMm2: 1256.637061436 }],
        features: [feature], warnings: [] } },
  }));
  await page.route('**/api/v1/cad-analysis/jobs/p2-result/model', route => route.fulfill({ status: 404 }));
  await page.goto('/cad-analysis?job=p2-result&feature=F099');
  await expect(page.locator('.cad-analysis-tree').getByText('F099 · TEST_MEASURED_END')).toBeVisible();
  await expect(page.getByText('JavaScript 识别脚本')).toBeVisible();
  await expect(page.getByRole('button', { name: '端部平面', exact: true })).toBeVisible();
  await expect(page.getByText('实测面积 mm²')).toBeVisible();
  await expect(page.getByRole('button', { name: faceId, exact: true })).toBeVisible();
});
