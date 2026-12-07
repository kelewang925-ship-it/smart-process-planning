// 端到端验收：前端本地上传链路 → 8710 CATIA 原生服务 → OCCT 几何解析
// 前置：8710 服务在线（--launch 模式）；项目 venv 已装 cadquery/OCP。
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalCadAnalysis } from '../../../frontend/src/api/cad/localCadAnalysis.js';
import { recognitionOverview } from '../../../frontend/src/features/cad-analysis/recognitionOverview.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PYTHON = join(ROOT, '.venv-cad/Scripts/python.exe');
const PART = join(ROOT, 'CATPart/A092-0003huosaigan.CATPart');
const NATIVE_URL = process.env.CAD_NATIVE_CATIA_URL || 'http://127.0.0.1:8710';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail); }
};

const directory = await mkdtemp(join(tmpdir(), 'cad-upload-e2e-'));
const db = { settings: {}, 'cad-results': [] };
const analysis = createLocalCadAnalysis({
  directory, store: { transaction: handler => handler(db) }, python: PYTHON, nativeCatiaUrl: NATIVE_URL,
});

try {
  const caps = await analysis({ method: 'GET' });
  check('CATPart 上传开关已打开', caps.catpartEnabled === true, JSON.stringify(caps));

  const data = new FormData();
  data.append('file', new Blob([await readFile(PART)]), 'A092-0003huosaigan.CATPart');
  data.set('partNumber', 'A092-0003');
  data.set('partName', '活塞杆');
  const { jobId } = await analysis({ method: 'POST', action: 'intake', data });
  check('CATPart 建档成功（原报错已消除）', typeof jobId === 'string' && jobId.length === 36, String(jobId));

  const pending = await analysis({ method: 'GET', jobId });
  check('建档后处于待解析', pending.status === 'PENDING_ANALYSIS', pending.status);

  const started = await analysis({ method: 'POST', action: 'start', jobId });
  check('解析任务已启动', ['QUEUED', 'CONVERTING'].includes(started.status), started.status);

  let job;
  const deadline = Date.now() + 480_000;
  while (Date.now() < deadline) {
    job = await analysis({ method: 'GET', jobId });
    if (job.status === 'SUCCEEDED' || job.status === 'FAILED') break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  check('解析到达终态', job?.status === 'SUCCEEDED', JSON.stringify({ status: job?.status, error: job?.error }));

  let folder = null;
  for (const owner of await readdir(directory)) {
    const candidate = join(directory, owner, jobId);
    if (await stat(candidate).then(s => s.isDirectory()).catch(() => false)) { folder = candidate; break; }
  }
  check('作业目录已建立', Boolean(folder), String(folder));

  if (folder && job?.status === 'SUCCEEDED') {
    const step = await readFile(join(folder, 'input.step'), 'utf8');
    check('原生服务导出的 STEP 已落到作业目录', step.startsWith('ISO-10303-21;'), step.slice(0, 40));
    const native = JSON.parse(await readFile(join(folder, 'native-model.json'), 'utf8'));
    check('原生模型已落盘', native?.schemaVersion !== undefined, JSON.stringify(Object.keys(native ?? {})));
    const result = JSON.parse(await readFile(join(folder, 'result.json'), 'utf8'));
    check('结果挂载 catiaNative', result?.catiaNative !== undefined, JSON.stringify(Object.keys(result ?? {}).slice(-6)));
    check('原生 PMI 随结果返回', (result?.catiaNative?.pmi?.counts?.annotations ?? 0) > 0,
      JSON.stringify(result?.catiaNative?.pmi?.counts));
    check('原生制造语义随结果返回', (result?.catiaNative?.manufacturingSemantics?.entities?.length ?? 0) > 0,
      String(result?.catiaNative?.manufacturingSemantics?.entities?.length));
    check('OCCT 几何链路仍然产出', (result?.geometry?.length ?? 0) > 0 && (result?.features?.length ?? 0) > 0,
      `geometry=${result?.geometry?.length} features=${result?.features?.length}`);
    const glb = await stat(join(folder, 'model.glb'));
    check('三维模型产物正常', glb.size > 0, String(glb.size));
    check('结果哈希已记录', Boolean(job.artifactHashes?.result), JSON.stringify(job.artifactHashes));

    // 审核页读取的是 job.recognitionFolder，这里验证原生 PMI 真的接到了页面契约上
    const folderData = job.recognitionFolder;
    check('审核页能读到原生 PMI', (folderData?.pmi?.length ?? 0) === 40, String(folderData?.pmi?.length));
    check('审核页能读到零件号/名称', folderData?.partNumber === 'A092-0003' && folderData?.partName === '活塞杆',
      `${folderData?.partNumber}/${folderData?.partName}`);
    check('审核页能读到原生特征树', (folderData?.features?.length ?? 0) === 26, String(folderData?.features?.length));
    check('技术要求已映射', (folderData?.requirements?.technical_notes?.length ?? 0) > 0,
      String(folderData?.requirements?.technical_notes?.length));
    const overview = recognitionOverview(folderData, result.features);
    check('识别概览可消费（页面不崩）', overview.catia.length === 26 && overview.profile.length === 0,
      `catia=${overview.catia.length} profile=${overview.profile.length}`);
    check('原生特征能关联到 PMI', overview.catia.filter(row => row.annotations.length).length > 0,
      String(overview.catia.filter(row => row.annotations.length).length));
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
