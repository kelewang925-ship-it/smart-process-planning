// 端到端验证：用治理库当前的发布计划跑真实解析，确认引擎生效且结果可归档。
// 用法：node scripts/verify-governance.mjs
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, '..');
const root = resolve(frontend, '..');
const env = loadEnv('development', frontend, '');
const analysis = join(root, 'backend/cad-analysis');
const owner = createHash('sha256').update('U-02').digest('hex');
const jobIdOf = name => {
  const hex = createHash('sha256').update(`cad-sample:${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

const state = JSON.parse(await readFile(join(frontend, 'src/api/data/feature-governance.json'), 'utf8'));
const plan = state.versions
  .filter(row => state.releases?.[row.code]?.version === row.version && state.releases[row.code].enabled)
  .map(row => ({ ...row.definition, version: row.version, enabled: true, status: 'PUBLISHED',
    ...(row.runtimeId && { runtimeId: row.runtimeId }), ...(row.migration && { migration: row.migration }) }));

const samples = { P01_wrench_flats: 'P01', P02_radial_holes: 'P02', P05_compound: 'P05', P06_flat_keyway: 'P06' };
const scratch = join(root, 'backend/target/governance-verify');
const rows = [];

for (const name of Object.keys(samples)) {
  const job = join(root, 'backend/target/cad-analysis', owner, jobIdOf(name));
  await mkdir(scratch, { recursive: true });
  for (const variant of ['baseline', 'planned']) {
    const folder = join(scratch, `${name}-${variant}`);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await copyFile(join(job, 'input.step'), join(folder, 'input.step'));
    await copyFile(join(job, 'feature-definitions.json'), join(folder, 'feature-definitions.json'));
    if (variant === 'planned') {
      await writeFile(join(folder, 'published-feature-plan.json'), JSON.stringify(plan));
    }
    await new Promise((done, fail) => {
      const child = spawn(env.CAD_ANALYSIS_PYTHON, ['-B', join(analysis, 'analyze.py'), folder, 'STEP'], {
        cwd: analysis, stdio: 'ignore',
        env: { ...process.env, CAD_FEATURE_DOCKER: env.CAD_FEATURE_DOCKER, CAD_FEATURE_IMAGE: env.CAD_FEATURE_IMAGE },
      });
      child.once('error', fail);
      child.once('close', code => (code === 0 ? done() : fail(new Error(`analyze.py ${variant} exit ${code}`))));
    });
    const result = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8'));
    const dynamic = result.manufacturingPlan?.dynamic;
    rows.push({ sample: name, variant, engineReady: dynamic?.engineReady ?? null,
      reviewRequired: dynamic?.reviewRequired ?? null, features: result.features.length,
      executions: dynamic?.executions?.map(row => `${row.code}:${row.status}`) ?? [] });
  }
}

const failures = rows.filter(row => row.variant === 'planned'
  && (row.engineReady !== true || row.reviewRequired !== false
    || row.executions.some(item => !/:(SUCCESS|NO_MATCH)$/.test(item))));
console.log(JSON.stringify({ plan: plan.map(row => `${row.code}@v${row.version}`), rows, failures: failures.length }, null, 2));
process.exitCode = failures.length ? 1 : 0;
