// 为切换验收准备「已解析作业」：按 resolveSample 的目录约定落盘，并真实跑一次解析。
// 用法：node scripts/prepare-governance-samples.mjs [ownerId]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const analysis = join(root, 'backend/cad-analysis');
const target = join(root, 'backend/target/cad-analysis');
const accept = join(root, 'backend/target/migration-accept');
const python = process.env.CAD_ANALYSIS_PYTHON || join(root, '.venv-cad/Scripts/python.exe');
const ownerId = process.argv[2] || 'U-02';
const owner = createHash('sha256').update(ownerId).digest('hex');

// 固定 UUID：同一模型重复运行落在同一作业目录，便于复现。
const jobId = name => {
  const hex = createHash('sha256').update(`cad-sample:${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

// P06 是 P2 阶段新增的样件，当时的旧识别设置只开了键槽相关定义；验收拿它与全开的
// 特征库比较时，legacy 侧根本不产出外圆/端面，JS 侧却产出，会被误判成"其余编码有变化"。
// 因此统一用 P01 的全开设置重建，让两侧在同一组开关下比较。
const samples = {
  P01_wrench_flats: { folder: 'P01' },
  P02_radial_holes: { folder: 'P02' },
  P05_compound: { folder: 'P05' },
  P06_flat_keyway: { folder: 'P06', definitionsFrom: 'P01' },
};

function analyze(folder) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(python, ['-B', join(analysis, 'analyze.py'), folder, 'STEP'], { cwd: analysis, stdio: 'ignore' });
    child.once('error', reject);
    child.once('close', code => (code === 0 ? resolveRun() : reject(new Error(`analyze.py exit ${code}`))));
  });
}

const result = {};
for (const [name, spec] of Object.entries(samples)) {
  const folder = spec.folder;
  const id = jobId(name);
  const job = join(target, owner, id);
  await mkdir(job, { recursive: true });
  await copyFile(join(accept, folder, 'input.step'), join(job, 'input.step'));
  const definitionsSource = join(accept, spec.definitionsFrom ?? folder, 'feature-definitions.json');
  const settings = await readFile(definitionsSource, 'utf8');
  const previous = await readFile(join(job, 'feature-definitions.json'), 'utf8').catch(() => null);
  const settingsChanged = previous !== null && previous !== settings;
  if (settingsChanged) await writeFile(join(job, 'feature-definitions.json'), settings);
  else if (previous === null) await writeFile(join(job, 'feature-definitions.json'), settings);
  const existing = await readFile(join(job, 'result.json'), 'utf8').then(JSON.parse).catch(() => null);
  if (!existing || settingsChanged || process.env.FORCE === '1') await analyze(job);
  const step = await readFile(join(job, 'input.step'));
  const parsed = await readFile(join(job, 'result.json'), 'utf8').then(JSON.parse);
  const size = (await stat(join(job, 'input.step'))).size;
  await writeFile(join(job, 'job.json'), JSON.stringify({
    jobId: id, intakeId: null, fileName: `${name}.step`, fileSize: size, inputKind: 'STEP',
    status: 'SUCCEEDED', elapsedMs: 0, stages: [{ name: 'VALIDATING', startedAt: Date.now(), elapsedMs: 0 }],
  }, null, 2));
  result[name] = { jobId: id, modelHash: createHash('sha256').update(step).digest('hex'),
    faceCount: parsed.geometry.length, featureCount: parsed.features.length };
}
console.log(JSON.stringify({ ownerId, owner, result }, null, 2));
