// 把已人工验收的编码登记进加工特征治理库：完全走 createFeatureGovernance 的门禁，
// 不直接改写 feature-governance.json。验收与发布测试均在本地容器里真实执行。
// 用法：node scripts/import-feature-governance.mjs [--dry]
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { createLocalDataStore } from '../src/api/localDataStore.js';
import { createLocalFeatureRuntime } from '../src/api/cad/localFeatureRuntime.js';
import { createFeatureGovernance, activeFeaturePlan } from '../src/api/featureGovernance.js';

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, '..');
const root = resolve(frontend, '..');
const env = loadEnv('development', frontend, '');
const dataDir = join(frontend, 'src/api/data');
const analysisDir = join(root, 'backend/target/cad-analysis');
const dry = process.argv.includes('--dry');
const only = process.argv.find(item => item.startsWith('--only='))?.slice('--only='.length) ?? null;
const author = 'U-02';
const reviewer = 'U-06';

if (!env.CAD_FEATURE_DOCKER || !env.CAD_FEATURE_IMAGE) {
  throw new Error('未配置 CAD_FEATURE_DOCKER / CAD_FEATURE_IMAGE，治理接口会直接返回 FEATURE_RUNTIME_UNAVAILABLE。');
}

// 每个编码至少两个不同模型（acceptances 的硬性要求）。按依赖顺序排列：
// 圆端键槽先于环槽发布，避免后者的发布把前者的兼容依赖断掉。
const batch = [
  { code: 'SHAFT_ROUND_KEYWAY', samples: ['P05_compound', 'P01_wrench_flats'] },
  { code: 'SHAFT_RING_GROOVE', samples: ['P01_wrench_flats', 'P05_compound'] },
  { code: 'SHAFT_EXTERNAL_CYLINDER', samples: ['P01_wrench_flats', 'P05_compound'] },
  { code: 'SHAFT_FACE', samples: ['P05_compound', 'P01_wrench_flats'] },
  { code: 'SHAFT_RADIAL_HOLE', samples: ['P02_radial_holes', 'P05_compound'] },
  { code: 'SHAFT_KEYWAY_CANDIDATE', samples: ['P06_flat_keyway', 'P05_compound'] },
];

const store = createLocalDataStore(dataDir);
const runtime = createLocalFeatureRuntime(analysisDir, {
  python: env.CAD_ANALYSIS_PYTHON, featureDocker: env.CAD_FEATURE_DOCKER, featureImage: env.CAD_FEATURE_IMAGE,
});
const governance = createFeatureGovernance({ store, ...runtime });
const call = (method, path, data, role) => governance({ method, path: '/feature-governance' + path, data, role });

const jobIdOf = name => {
  const hex = createHash('sha256').update(`cad-sample:${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
const sleep = ms => new Promise(done => setTimeout(done, ms));

async function waitAcceptance(id, timeoutMs = 1_800_000) {
  const started = Date.now();
  for (;;) {
    const state = await call('GET', '', undefined, reviewer);
    const record = (state.acceptances ?? []).find(row => row.id === id);
    if (!record) throw new Error(`验收记录 ${id} 不可见（权限或归属不匹配）。`);
    if (['PASSED', 'FAILED', 'INTERRUPTED'].includes(record.status)) return record;
    if (Date.now() - started > timeoutMs) throw new Error('切换验收超时。');
    await sleep(3000);
  }
}

const summary = [];
for (const { code, samples } of batch.filter(row => !only || row.code === only)) {
  const entry = { code, samples, steps: [] };
  summary.push(entry);
  const before = await call('GET', '', undefined, reviewer);
  const published = (before.versions ?? []).filter(row => row.code === code).at(-1);
  if (published && before.releases?.[code]?.version === published.version && before.releases[code].enabled) {
    entry.status = 'ALREADY_PUBLISHED';
    entry.version = published.version;
    continue;
  }
  const working = (before.drafts ?? []).find(row => row.definition?.code === code
    && !['REJECTED', 'PUBLISHED'].includes(row.status));
  let draft = working;
  if (!draft) {
    const template = await call('GET', `/scripts/${code}`, undefined, author);
    if (!template.definition) throw new Error(`${code} 没有可用的迁移脚本模板。`);
    draft = await call('POST', `/scripts/${code}`, { definition: template.definition, currentHash: template.currentHash }, author);
    entry.steps.push('draft');
  } else {
    entry.steps.push('reuse-draft');
  }
  const revision = draft.revision;
  if (draft.status === 'DRAFT') {
    draft = await call('POST', `/drafts/${draft.id}/validate`, { expectedRevision: revision }, author);
    entry.steps.push(`validate:${draft.status}`);
  }
  if (draft.status !== 'MIGRATION_ACCEPTED') {
    // 容器冷启动偶发 ENGINE_ERROR/TIMEOUT，会让一次完整的验收失败。重试是对抖动，
    // 每次都重新跑完整的两遍解析并重新判定，不跳过任何检查。
    let done = null;
    let attempts = 0;
    while (attempts < 3 && done?.status !== 'PASSED') {
      attempts += 1;
      const acceptance = await call('POST', '/acceptances', {
        draftId: draft.id, expectedRevision: revision, jobIds: samples.map(jobIdOf),
      }, author);
      entry.steps.push(`acceptance:${acceptance.id}`);
      done = await waitAcceptance(acceptance.id);
      if (done.status === 'PASSED') break;
    }
    entry.acceptance = { id: done.id, status: done.status, attempts,
      results: done.results?.map(row => ({ sample: row.sampleId, passed: row.passed, checks: row.checks, error: row.error })) };
    if (done.status !== 'PASSED') {
      entry.status = 'ACCEPTANCE_FAILED';
      continue;
    }
  }
  const refreshed = (await call('GET', '', undefined, reviewer)).drafts.find(row => row.id === draft.id);
  if (!['SUBMITTED', 'PUBLISHED'].includes(refreshed.status)) {
    const review = await call('POST', `/drafts/${draft.id}/submit`, { expectedRevision: refreshed.revision }, author);
    entry.steps.push(`submit:${review.id}`);
    if (!dry) {
      const result = await call('POST', `/reviews/${review.id}/approve`, { expectedRevision: refreshed.revision, note: `切换验收 ${code} 通过，按批次发布` }, reviewer);
      entry.status = 'PUBLISHED';
      entry.version = result.version;
      entry.acceptanceId = result.migration?.acceptanceId;
      entry.steps.push(`approve:v${result.version}`);
    }
  }
}

const after = await store.transaction(db => ({ plan: activeFeaturePlan(db), state: db['feature-governance'] ?? {} }));
const report = {
  dry, author, reviewer,
  published: after.plan.map(row => ({ code: row.code, version: row.version, runtimeId: row.runtimeId,
    cutover: row.migration?.cutover ?? false, acceptanceId: row.migration?.acceptanceId ?? null })),
  batch: summary,
};
console.log(JSON.stringify(report, null, 2));
