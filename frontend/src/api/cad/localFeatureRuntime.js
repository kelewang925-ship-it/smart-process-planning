import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalApiError } from '../demoTransport.js';

const trial = fileURLToPath(new URL('../../../../backend/cad-analysis/run_recognition_trial.py', import.meta.url));
const acceptance = fileURLToPath(new URL('../../../../backend/cad-analysis/migration_acceptance.py', import.meta.url));
const schema = new URL('../../../../backend/cad-analysis/recognition-worker/geometry-api.json', import.meta.url);
const shadowManifest = new URL('../../../../backend/cad-analysis/shadow-algorithms/manifest.json', import.meta.url);
const validId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const hash = input => createHash('sha256').update(input).digest('hex');
const issue = (status, code, message) => new LocalApiError(status, code, message);

function run(python, args, milliseconds = 420_000) {
  return new Promise((resolve, reject) => {
    // 保留 stderr：否则引擎侧失败只剩一个笼统的 FEATURE_TEST_FAILED，无法判断是容器、
    // 参数还是算法本身的问题。
    const child = spawn(python, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const timeout = setTimeout(() => child.kill(), milliseconds);
    let stderr = '';
    child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += chunk.toString(); });
    child.once('error', () => reject(issue(503, 'FEATURE_RUNTIME_UNAVAILABLE', '无法启动 CAD Python 环境。')));
    child.once('close', code => {
      clearTimeout(timeout);
      if (code === 0 || code === 2) resolve();
      else reject(issue(503, 'FEATURE_TEST_FAILED', `容器试运行未生成有效报告${stderr ? `：${stderr.trim().split('\n').at(-1).slice(0, 300)}` : '。'}`));
    });
  });
}

export function createLocalFeatureRuntime(directory, { python = 'python', featureDocker, featureImage } = {}) {
  const configured = Boolean(featureDocker && isAbsolute(featureDocker) && /^sha256:[0-9a-f]{64}$/.test(featureImage ?? ''));
  async function readShadowSource(code) {
    const manifest = JSON.parse(await readFile(shadowManifest, 'utf8'));
    const entry = manifest.find(row => row.code === code);
    if (!entry) return null;
    if (!/^[a-z0-9-]+\.js$/.test(entry.file)) throw issue(503, 'SHADOW_SOURCE_UNAVAILABLE', '影子算法目录无效。');
    const source = await readFile(new URL(entry.file, shadowManifest), 'utf8');
    const { file, ...settings } = entry;
    return { source, file, definition: { ...settings, family: '轴类', recognitionMode: 'AUTO', algorithm: { source } } };
  }

  async function jobFolder(ownerId, jobId) {
    if (typeof jobId !== 'string' || !validId.test(jobId)) throw issue(404, 'FEATURE_SAMPLE_JOB', '未找到本人的已解析 CAD 作业。');
    const folder = join(directory, hash(ownerId), jobId);
    const job = await readFile(join(folder, 'job.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (!job || job.jobId !== jobId || job.status !== 'SUCCEEDED') {
      throw issue(404, 'FEATURE_SAMPLE_JOB', '未找到本人的已解析 CAD 作业。');
    }
    return folder;
  }
  async function resolveSample(ownerId, jobId) {
    const folder = await jobFolder(ownerId, jobId);
    const [step, result, settings] = await Promise.all([readFile(join(folder, 'input.step')),
      readFile(join(folder, 'result.json')), readFile(join(folder, 'feature-definitions.json'))]);
    return { modelHash: hash(step), resultHash: hash(result), settingsHash: hash(settings),
      faceIds: JSON.parse(result.toString('utf8')).geometry.map(row => row.id) };
  }
  async function runTest(sample, plan, _code, { migrationPreview = false } = {}) {
    const folder = await jobFolder(sample.ownerId, sample.jobId);
    const base = join(directory, 'feature-tests');
    await mkdir(base, { recursive: true });
    const scratch = await mkdtemp(join(base, 'run-'));
    try {
      await copyFile(join(folder, 'input.step'), join(scratch, 'input.step'));
      await copyFile(join(folder, 'feature-definitions.json'), join(scratch, 'feature-definitions.json'));
      const [input, settings] = await Promise.all([readFile(join(scratch, 'input.step')), readFile(join(scratch, 'feature-definitions.json'))]);
      if (hash(input) !== sample.modelHash || hash(settings) !== sample.settingsHash) {
        throw issue(409, 'FEATURE_SAMPLE_CHANGED', '样件几何或旧识别设置已变化。');
      }
      const planPath = join(scratch, 'trial-definitions.json');
      await writeFile(planPath, JSON.stringify(plan), { flag: 'wx' });
      await run(python, ['-B', trial, scratch, planPath, ...(!migrationPreview ? ['--release-test'] : []),
        '--docker', featureDocker, '--image', featureImage]);
      return await readFile(join(scratch, 'recognition-trial.json'), 'utf8').then(JSON.parse);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  async function runAcceptance(sample, plan, code) {
    const folder = await jobFolder(sample.ownerId, sample.jobId);
    await mkdir(join(directory, 'feature-tests'), { recursive: true });
    const scratch = await mkdtemp(join(directory, 'feature-tests', 'accept-'));
    try {
      const [input, settings] = await Promise.all([readFile(join(folder, 'input.step')),
        readFile(join(folder, 'feature-definitions.json'))]);
      if (hash(input) !== sample.modelHash || hash(settings) !== sample.settingsHash) {
        throw issue(409, 'FEATURE_SAMPLE_CHANGED', '样件几何或旧识别设置已变化。');
      }
      await Promise.all([writeFile(join(scratch, 'input.step'), input), writeFile(join(scratch, 'feature-definitions.json'), settings)]);
      const planPath = join(scratch, 'cutover-plan.json');
      const reportPath = join(scratch, 'migration-acceptance.json');
      await writeFile(planPath, JSON.stringify(plan), { flag: 'wx' });
      await run(python, ['-B', acceptance, scratch, planPath, '--code', code, '--docker', featureDocker,
        '--image', featureImage, '--report', reportPath], 1_800_000);
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      return { ...report, modelHash: sample.modelHash, settingsHash: sample.settingsHash };
    } catch (cause) {
      if (cause instanceof LocalApiError) throw cause;
      throw issue(503, 'FEATURE_ACCEPTANCE_FAILED', '切换验收未生成有效报告。');
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  return { resolveSample, readShadowSource, runTest: configured ? runTest : undefined,
    runAcceptance: configured ? runAcceptance : undefined, runtimeId: configured ? featureImage : null,
    schema: () => readFile(schema, 'utf8').then(JSON.parse) };
}
