// S2 实机业务链路回归（手动执行，不进 vitest 默认套件）。
// 前提：CATIA V5 已启动并已登录；8710 原生解析服务在线；.venv-cad 内 OCP 可用。
// 运行：
//   node frontend/tests/e2e/cad-s2-e2e.mjs <CATPart 路径> [输出报告路径]
// 只使用传入文件的工作副本路径：本脚本不写回源文件，只把文件字节上传给本地服务。
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalCadAnalysis } from '../../src/api/cad/localCadAnalysis.js';
import { manufacturingPlanningFacts } from '../../src/api/cad/manufacturingModel.js';

const partPath = process.argv[2];
const reportPath = process.argv[3];
if (!partPath) {
  console.error('usage: node cad-s2-e2e.mjs <part.CATPart> [report.json]');
  process.exit(2);
}
const python = process.env.CAD_PYTHON ?? '.venv-cad/Scripts/python.exe';
const nativeCatiaUrl = process.env.CAD_NATIVE_URL ?? 'http://127.0.0.1:8710';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const db = { settings: {} };
const store = { transaction: operation => operation(db) };
const directory = await mkdtemp(join(tmpdir(), 'cad-e2e-'));
const analysis = createLocalCadAnalysis({ directory, store, python, catiaEnabled: true, nativeCatiaUrl });

const report = { part: partPath, python, nativeCatiaUrl, startedAt: new Date().toISOString(), steps: [] };
const step = (name, value) => {
  report.steps.push({ name, at: new Date().toISOString(), value });
  console.log(name, JSON.stringify(value));
};

async function waitFor(jobId, timeoutMs = 480_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await analysis({ method: 'GET', jobId, role: 'planner' });
    if (['SUCCEEDED', 'FAILED'].includes(last.status)) return last;
    await sleep(3000);
  }
  return last;
}

const source = await readFile(partPath);
const sourceHash = sha256(source);
step('source', { bytes: source.length, sha256: sourceHash });

const form = new FormData();
form.set('file', new File([source], partPath.split(/[\\/]/).pop()));
form.set('partName', 'S2 实机回归样件');
const intake = await analysis({ method: 'POST', role: 'planner', action: 'intake', data: form });
step('intake', { jobId: intake.jobId, status: intake.status, inputKind: intake.inputKind });

await analysis({ method: 'POST', jobId: intake.jobId, action: 'start', role: 'planner', data: {} });
const done = await waitFor(intake.jobId);
step('analysis', { status: done.status, engineMode: done.engineMode, fusionStatus: done.fusionStatus,
  completion: done.completion, dataReadiness: done.dataReadiness, error: done.error?.code ?? null,
  diagnostics: done.diagnostics ?? [], nativeEvidence: done.nativeEvidence ?? null });

const view = await analysis({ method: 'GET', jobId: intake.jobId, role: 'planner' });
step('view', { status: view.status, pmiRows: view.recognitionFolder?.pmi?.length ?? 0,
  pmiNativeIds: (view.recognitionFolder?.pmi ?? []).slice(0, 3).map(row => row.nativeId),
  evidenceUnverified: view.recognitionFolder?.evidenceUnverified ?? null,
  stepFaces: view.result?.geometry?.length ?? 0, stepPmi: view.result?.pmi?.annotations?.length ?? 0,
  artifactHashes: Object.keys(view.artifactHashes ?? {}) });

if (view.status !== 'SUCCEEDED') {
  console.error('解析未成功，停止后续链路');
  if (reportPath) await (await import('node:fs/promises')).writeFile(reportPath, JSON.stringify(report, null, 2));
  process.exit(1);
}

// 审核一条原生尺寸与材料，再归档，验证"归档 → 规划输入"一致性。
const { manufacturingRequirements } = await import('../../src/api/cad/cadRequirements.js');
const requirements = manufacturingRequirements(view.result, view.review,
  view.recognitionFolder, intake.jobId);
const dimension = requirements.find(row => row.canonicalKind === 'dimensional_size' && row.source === 'CATIA_COM');
const material = requirements.find(row => row.canonicalKind === 'material');
step('requirements', { total: requirements.length, pmi: view.recognitionFolder.pmi.length,
  dimensionId: dimension?.id ?? null, dimensionRaw: dimension?.rawText ?? null,
  hasStructuredCandidate: Boolean(dimension?.candidates?.[0]?.normalizedValue), materialId: material?.id ?? null });

let revision = view.review?.revision ?? 0;
if (material) {
  const confirmed = await analysis({ method: 'POST', jobId: intake.jobId, action: 'review', role: 'planner',
    data: { operation: 'reviewManufacturingRequirement', requirementId: material.id, status: 'confirmed',
      value: material.rawText, reason: 'S2 实机回归：核对材料标注', expectedRevision: revision,
      normalizedValue: { grade: material.rawText } } });
  revision = confirmed.revision;
  step('review.material', { requirementId: material.id, value: material.rawText, revision });
}
if (dimension) {
  // 原生尺寸没有单位与尺寸类别，按人工核对路径录入结构化值（不采用未声明的默认 mm）。
  const nominal = Number.parseFloat(String(dimension.rawText).match(/-?\d+(\.\d+)?/)?.[0] ?? 'NaN');
  const faceId = view.result.geometry?.[0]?.id;
  const feature = (view.result.features ?? []).find(row => row.faceIds?.length);
  // 先留证据：未核对适用范围时，必核要求必须被阻断（不是静默通过）。
  try {
    await analysis({ method: 'POST', jobId: intake.jobId, action: 'review', role: 'planner',
      data: { operation: 'reviewManufacturingRequirement', requirementId: dimension.id, status: 'confirmed',
        value: dimension.rawText, reason: 'S2 实机回归：故意不填适用范围', expectedRevision: revision,
        normalizedValue: { dimensionType: 'linear', nominalValue: nominal, unit: 'mm' } } });
    step('review.dimension.blocked', { blocked: false, note: '未按预期阻断' });
  } catch (error) {
    step('review.dimension.blocked', { blocked: true, code: error.code ?? null, message: error.message });
  }
  if (Number.isFinite(nominal) && faceId) {
    const reviewed = await analysis({ method: 'POST', jobId: intake.jobId, action: 'review', role: 'planner',
      data: { operation: 'reviewManufacturingRequirement', requirementId: dimension.id, status: 'confirmed',
        value: dimension.rawText, reason: 'S2 实机回归：按原图核对尺寸', expectedRevision: revision,
        normalizedValue: { dimensionType: 'linear', nominalValue: nominal, unit: 'mm' },
        target: { scopeType: 'face', faceIds: [faceId], featureIds: [] } } });
    revision = reviewed.revision;
    step('review.dimension', { requirementId: dimension.id, nominal, faceId, revision,
      featureCount: view.result.features?.length ?? 0,
      feature: feature ? { id: feature.id, type: feature.type, status: feature.status } : null });
  }
}

// 归档前置：加工特征必须经人工确认。这里逐个确认（不做一次性"全部确认"）。
const pendingFeatures = (view.result.features ?? []).filter(row => row.status === 'pending');
step('features.pending', { count: pendingFeatures.length,
  types: [...new Set(pendingFeatures.map(row => row.type))] });
for (const row of pendingFeatures) {
  const next = await analysis({ method: 'POST', jobId: intake.jobId, action: 'review', role: 'planner',
    data: { operation: 'confirm', featureId: row.id, type: row.type, expectedRevision: revision,
      note: 'S2 实机回归：确认几何特征归属' } });
  revision = next.revision;
}

// save-result 返回的是档案摘要（不含 payload）：payload 落在 db['cad-results']，这里按 id 取回。
const archived = await analysis({ method: 'POST', jobId: intake.jobId, action: 'save-result', role: 'planner',
  data: { draft: false, expectedRevision: revision } });
const stored = (db['cad-results'] ?? []).find(row => row.id === archived.id);
if (!stored?.payload?.manufacturingModel) {
  throw new Error(`归档未落库 payload：${archived.id}`);
}
const model = stored.payload.manufacturingModel;
const facts = manufacturingPlanningFacts(model);
const storedMaterial = facts.requirements.find(row => row.kind === 'material') ?? null;
step('archive', { id: archived.id, version: archived.version, readiness: archived.readiness,
  source: model.source, requirements: model.requirements.length, facts: facts.requirements.length,
  material: storedMaterial?.normalizedValue ?? null, nativeSha256: model.assets.native?.sha256 ?? null,
  engineMode: model.source.engineMode, fusionStatus: model.source.fusionStatus,
  s2Dimension: facts.requirements.find(row => row.id === dimension?.id) ?? null });

// 重解析：原生证据必须随作业携带，且摘要不变。
const reparsed = await analysis({ method: 'POST', jobId: intake.jobId, action: 'retry', role: 'planner' });
const reparsedDone = await waitFor(reparsed.jobId);
const owner = sha256('U-01');
const copyFolder = join(directory, owner, reparsed.jobId);
const files = await readdir(copyFolder);
const nativeCopy = files.includes('native-model.json') ? await stat(join(copyFolder, 'native-model.json')) : null;
step('reparse', { jobId: reparsed.jobId, status: reparsedDone.status, engineMode: reparsedDone.engineMode,
  nativeEvidence: reparsedDone.nativeEvidence ?? null, files,
  nativeCopyBytes: nativeCopy?.size ?? null,
  nativeHashKept: reparsedDone.artifactHashes?.native === done.artifactHashes?.native });

report.finishedAt = new Date().toISOString();
if (reportPath) await (await import('node:fs/promises')).writeFile(reportPath, JSON.stringify(report, null, 2));
console.log('done', reportPath ?? '(no report path)');
