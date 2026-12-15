import { Buffer } from 'node:buffer';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { localDataPlugin } from '../../src/api/localDataPlugin.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const parts = ['A092-0003', 'A095-0007'];
let directory, server, url;
test.use({ actionTimeout: 15_000, navigationTimeout: 90_000 });

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'planning-e2e-'));
  const dataDir = join(directory, 'data');
  await cp(join(root, 'src/api/data'), dataDir, { recursive: true });
  const config = Object.fromEntries(['catia', 'step', 'quiddity'].map(key => [key, { enabled: false }]));
  await writeFile(join(dataDir, 'cad-engine-admin.json'), JSON.stringify({ config }));
  for (const table of ['tasks', 'task-details', 'cad-results']) await writeFile(join(dataDir, table + '.json'), '[]');
  server = await createServer({
    root, configFile: false, envFile: false, mode: 'test', cacheDir: join(root, 'node_modules/.vite-planning'),
    define: { 'import.meta.env.VITE_DATA_SOURCE': JSON.stringify('local') },
    plugins: [react(), localDataPlugin({ dataDir, cadAnalysisOptions: {
      python: 'disabled-in-structured-tests', quiddityPython: 'disabled-in-structured-tests',
    } })],
    server: { host: '127.0.0.1', port: 0, fs: { deny: ['.env*', '**/src/api/data/**'] } },
  });
  await server.listen();
  url = 'http://127.0.0.1:' + server.httpServer.address().port;
});

test.afterAll(async () => {
  await server?.close();
  if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

async function choose(page, field, value) {
  await field.press('Enter');
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: value }).first().click();
}

const getInput = async (page, id) => {
  const response = await page.request.get(url + '/api/v1/tasks/' + encodeURIComponent(id) + '/planning-input');
  expect(response.ok()).toBeTruthy();
  return response.json();
};

test('standard inputs stay isolated across selection, freezing, trial, reload and history', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.url() + ' ' + response.status());
  });
  page.on('request', request => {
    const path = request.url();
    if (path.includes('/api/v1/') && /\/cad-analysis\/|\/agent|\/cad-preview|\/inference\/ai-|\/cad\/engines/.test(path)) errors.push(path);
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(url + '/tasks');
  const records = [];
  for (const [index, number] of parts.entries()) {
    await page.getByRole('button', { name: '创建任务', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '创建工艺任务' });
    await dialog.getByRole('tab', { name: '标准样本' }).click();
    const select = dialog.getByRole('combobox', { name: '标准零件' });
    const summary = dialog.getByRole('region', { name: '制造数据摘要' });
    await choose(page, select, parts[1 - index]);
    await expect(summary).toContainText(parts[1 - index]);
    await choose(page, select, number);
    await expect(summary).toContainText(number);
    await expect(summary).not.toContainText(parts[1 - index]);
    await page.screenshot({ path: testInfo.outputPath(number + '-source.png'), animations: 'disabled' });
    await summary.getByRole('button', { name: /加工特征/ }).click();
    const drawer = page.getByRole('dialog', { name: '制造数据明细 · ' + number });
    await drawer.locator('.ant-table-row-expand-icon').first().click();
    await expect(drawer.locator('pre').first()).toContainText('faceIds');
    await drawer.getByRole('tab', { name: /制造要求/ }).click();
    const requirements = drawer.getByRole('tabpanel', { name: /制造要求/ });
    await requirements.locator('.ant-table-row-expand-icon').first().click();
    await expect(requirements.locator('pre').first()).toContainText('normalizedValue');
    await drawer.getByRole('tab', { name: '基准与关系' }).click();
    await expect(drawer).toContainText('不可用于定位');
    await drawer.getByRole('tab', { name: /待核/ }).click();
    await expect(drawer).toContainText('不参与路线推理');
    await drawer.locator('.ant-drawer-close').click();
    await dialog.getByRole('button', { name: '选择推理条件' }).click();
    await choose(page, dialog.getByRole('combobox', { name: '装配场景' }), '航空装配');
    await choose(page, dialog.getByRole('combobox', { name: '已发布版本' }), 'V1.2');
    await dialog.getByRole('spinbutton', { name: /生产批量/ }).fill(String(8 + index));
    await dialog.getByRole('button', { name: '检查推理条件' }).click();
    await expect(dialog.getByText('候选路线推理').locator('..').getByText('可用', { exact: true })).toBeVisible();
    await expect(dialog.getByText('正式发布', { exact: true }).locator('..')).toContainText('不可用');
    await dialog.getByRole('button', { name: '创建任务并冻结输入' }).click();
    await expect(page.getByRole('heading', { name: '制造信息与毛坯条件' })).toBeVisible();
    const id = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1));
    const input = await getInput(page, id);
    expect(input.part.partNumber).toBe(number);
    expect(input.production.batchSize).toBe(8 + index);
    expect(input.features.length).toBeGreaterThan(0);
    expect(input.requirements.length).toBeGreaterThan(0);
    expect(input.assumptions.some(item => item.key === 'batchSize')).toBe(false);
    await page.getByRole('button', { name: '进入工艺路线' }).click();
    const result = page.waitForResponse(response => response.url().endsWith('/inference/draft'));
    await page.getByRole('button', { name: '试运行候选路线' }).click();
    const run = await (await result).json();
    expect(run.inputSha256).toBe(input.sha256);
    expect(run.geometryMode).toBe('STRUCTURED');
    const used = field => [...new Set(run.route.operations.flatMap(row => row[field]))];
    const roots = input.features.filter(row => row.machiningRoot);
    expect(run.context.relations).toEqual(input.relations);
    expect(run.context.requirements).toEqual(input.requirements);
    expect(run.context.features.map(row => row.parameters)).toEqual(input.features.map(row => row.parameters));
    expect(run.route.issues).toEqual([]);
    for (const [field, rows] of [['featureIds', roots], ['requirementIds', input.requirements]]) {
      expect(used(field).length).toBeGreaterThan(0);
      expect(used(field).sort()).toEqual(rows.map(row => row.id).sort());
    }
    await expect(page.getByRole('heading', { name: '候选工艺路线' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(number + '-route.png'), animations: 'disabled' });
    await page.getByText('特征与制造要求覆盖矩阵').click();
    await expect(page.getByText(new RegExp(input.features[0].id))).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: '候选工艺路线' })).toBeVisible();
    await expect(page.getByText('开发测试 · 禁止下发')).toBeVisible();
    await expect(page.getByRole('complementary', { name: '工艺推理对话' })).toHaveCount(0);
    await page.getByRole('link', { name: '返回任务列表' }).click();
    records.push({ id, number, inputId: input.inputId, sha256: input.sha256, createdAt: input.createdAt,
      sourceSha256: input.planningSource.sourceSha256, baselineSha256: input.planningSource.sha256,
      workflowVersionId: input.workflowVersionId, workflowSha256: input.workflowSha256, resourceLedger: input.resourceLedger,
      catalogVersions: input.catalogVersions, batchSize: input.production.batchSize, assumptions: input.assumptions.map(row => row.key),
      roots: roots.length, references: input.features.length - roots.length, requirements: input.requirements.length,
      relations: input.relations.length, datums: input.datums.length, productionBlockers: input.productionValidation.blockingIssues.length,
      runId: run.id, runInputSha256: run.inputSha256, geometryMode: run.geometryMode, status: run.status,
      operations: run.route.operations.map(({ method, featureIds, requirementIds }) => ({ method, featureIds, requirementIds })),
      issues: run.route.issues });
  }
  expect(records[0].sha256).not.toBe(records[1].sha256);
  for (const { id, number, sha256 } of records) {
    await page.getByRole('link', { name: id, exact: true }).click();
    await page.getByRole('button', { name: '查看冻结输入' }).click();
    const snapshot = page.getByRole('dialog', { name: '冻结输入' });
    await expect(snapshot).toContainText(sha256);
    await expect(snapshot).toContainText(number);
    await page.screenshot({ path: testInfo.outputPath(number + '-frozen.png'), animations: 'disabled' });
    expect((await getInput(page, id)).sha256).toBe(sha256);
    await snapshot.locator('.ant-drawer-close').click();
    await page.getByRole('button', { name: /制造信息.*已冻结/ }).click();
    await page.getByRole('button', { name: '变更生产条件' }).click();
    await page.getByRole('spinbutton', { name: /生产批量/ }).fill('20');
    await page.getByRole('button', { name: '冻结新版输入' }).click();
    await expect(page.getByText('20 件', { exact: true })).toBeVisible();
    const next = await getInput(page, id);
    expect(next.inputVersion).toBe(2);
    expect(next.change.previousSha256).toBe(sha256);
    records.find(record => record.id === id).revision = { inputId: next.inputId, sha256: next.sha256,
      batchSize: next.production.batchSize, change: next.change };
    await page.getByRole('button', { name: '查看冻结输入' }).click();
    await expect(snapshot).toContainText(next.sha256);
    await choose(page, snapshot.getByRole('combobox', { name: '制造输入版本' }), '制造输入 V1');
    await expect(snapshot).toContainText(sha256);
    await snapshot.locator('.ant-drawer-close').click();
    await page.getByRole('link', { name: '返回任务列表' }).click();
  }
  expect(errors).toEqual([]);
  await writeFile(testInfo.outputPath('planning-acceptance.json'), JSON.stringify({ records, errors }, null, 2) + '\n');
});

test('import validates file content and resolves only registered data to an actionable preview', async ({ page }) => {
  await page.goto(url + '/tasks');
  await page.getByRole('button', { name: '创建任务', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '创建工艺任务' });
  await dialog.getByRole('tab', { name: '导入制造数据' }).click();
  const field = dialog.getByLabel('制造数据文件');
  await field.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(dialog.getByText('制造数据校验失败')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '选择推理条件' })).toHaveCount(0);
  await field.setInputFiles(join(root, '../standard-manufacturing-data/samples', parts[0] + '.manufacturing.json'));
  await expect(dialog.getByRole('region', { name: '制造数据摘要' })).toContainText(parts[0]);
  await expect(dialog.getByRole('button', { name: '选择推理条件' })).toBeEnabled();
  const model = dialog.getByRole('button', { name: '查看三维模型' });
  if (await model.isVisible()) {
    await model.click();
    await expect(dialog.getByRole('button', { name: '复位视角' })).toBeEnabled();
  }
});
