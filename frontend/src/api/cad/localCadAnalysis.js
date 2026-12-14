import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { LocalApiError, localTime, requireAction } from '../demoTransport.js';
import { localIdentity } from '../localAccounts.js';
import { CAD_FEATURE_CONFIRM_ALL } from '../permissions.js';
import { resolveFeatureFusionConflict } from './manufacturingModel.js';
import { createCatpartConverter } from './catpartConverter.js';
import { createCadProviders } from './cadProvider.js';
import { cadEvidenceFiles, fusionAssetFiles, loadCadEvidence, loadVerifiedCadFusion } from './cadEvidence.js';
import { nativeRecognition } from './nativeRecognition.js';
import { maxCadBytes } from './localCadPreview.js';
import { readRecognitionFolder } from './recognitionFolder.js';
import { reviewPmiFrames } from './pmiFrameAssist.js';
import { pmiSymbolLibrary } from './pmiSymbolLibrary.js';
import { recognitionChecksumFile, recognitionFolderFiles, recognitionStepFile } from './recognitionFolderFiles.js';
import { enabledFeatureSettings } from '../localFeatureLibrary.js';
import { activeFeaturePlan } from '../featureGovernance.js';
import { featureDefinitions } from './featureDefinitions.js';
import { cadResultsRequest, requireCadResultSave, saveCadResult } from './localCadResults.js';
import { confirmAllStepPmi, reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { activeCadFeatures, bindFeatureRoles, isManufacturingFeature, isPartFeature } from './manufacturingFeatures.js';
import { automaticPmiRows, createPmiRecognition, pmiAgentConfig, PMI_BATCH_SIZE } from './pmiRecognition.js';
import { readPmiPreviews } from './pmiPreviews.js';
import { needsGraphicRecognition } from './manufacturingValues.js';
import { linkedStepPmi } from '../../features/cad-analysis/stepPmiSummary.js';
import { addCustomPartFeature, addPartGrooves, customFeatureInput, invalidCustomFeature, invalidPartGroove, partFaceEvidence, partGrooveGroups, reattachPartFeatures } from './partGrooves.js';

const worker = fileURLToPath(new URL('../../../../backend/cad-analysis/analyze.py', import.meta.url));
const failureMessages = {
  ENGINE_UNAVAILABLE: 'Open CASCADE Python 环境不可用，请检查 CAD_ANALYSIS_PYTHON 与依赖配置。',
  CATIA_NATIVE_FAILED: 'CATIA 原生解析服务不可用或未能在时限内完成，请检查 8710 服务与 CATIA 会话。',
  CATIA_SESSION_UNAVAILABLE: 'PyCATIA 无法连接 CATIA V5。请在解析服务的 Windows 会话中启动已授权的 CATIA。',
  CATIA_CONVERSION_FAILED: 'CATPart 转换失败，请检查 CATIA V5 会话或独立转换器、许可和输入文件。',
  CATIA_STEP_EXPORT_FAILED: 'CATIA 原生数据已采集并保留，但 STEP 导出失败，无法进行几何解析与审核；请修复导出后重新解析。',
  INVALID_STEP: '文件不是可被 OCCT 导入的 STEP 模型。',
  UNSUPPORTED_MODEL: '仅支持一个有效闭合实体，请检查装配、多实体或曲面模型。',
  MODEL_LIMIT: '模型超过解析大小或网格限制。',
  INVALID_FACE_MAP: '几何面和三维网格无法建立完整映射。',
  NATIVE_FUSION_INVALID: '原生融合的作业、来源或产物摘要校验失败，作业结果未登记。',
  TIMEOUT: 'CAD 解析超时。',
  PARSE_FAILED: 'CAD 服务未能完成此文件的解析。',
  INTERRUPTED: '解析被服务重启打断，请重新解析。',
};
const stages = ['QUEUED', 'CONVERTING', 'CAPTURING_NATIVE_GEOMETRY', 'IMPORTING', 'EXTRACTING_GEOMETRY',
  'GEOMETRY_CONTEXT', 'FUSING', 'RECOGNIZING', 'MESHING', 'VALIDATING', 'RECOGNIZING_PMI', 'SHADOW_RECOGNITION'];
const featureTypes = new Set(['plane', 'external_cylinder', 'cylinder', 'through_hole', 'blind_hole', 'hole_candidate',
  'groove', 'pocket', 'chamfer', 'fillet', 'other', ...featureDefinitions.map(definition => definition.type)]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const pendingStatus = 'PENDING_ANALYSIS';
const intakeStatuses = { [pendingStatus]: 'pending_analysis', SUCCEEDED: 'ready_to_archive', FAILED: 'analysis_failed' };
const ownerDirectory = (directory, ownerId) => join(directory, createHash('sha256').update(ownerId).digest('hex'));
const sourceFileName = inputKind => inputKind === 'CATPART' ? 'source.CATPart' : 'input.step';

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

async function saveJson(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
  await rename(temporary, path);
}

// 作业证据清单：原件、派生 STEP、解析结果、显示网格，以及引擎专属证据（原生模型/识别包）。
function artifactFiles(job) {
  return { original: job.inputKind === 'CATPART' ? 'source.CATPart' : 'input.step',
    step: 'input.step', result: 'result.json', model: 'model.glb', geometryContext: 'geometry-context.json',
    ...cadEvidenceFiles(job) };
}

export async function cadArtifactHashes(folder, job, { keys, requireAll = true, fusion, registerNewResult = false } = {}) {
  const files = artifactFiles(job);
  // 引擎专属证据（原生模型/识别包）允许缺失：STEP 上传、纯几何降级作业本来就没有，
  // 但原件、STEP、结果、网格缺失必须报错，不能被静默跳过。
  const optional = new Set(['native-model.json', 'recognition-folder.json', 'geometry-context.json']);
  const digest = async name => {
    try { return createHash('sha256').update(await readFile(join(folder, name))).digest('hex'); }
    catch (error) {
      if (error.code === 'ENOENT' && (!requireAll || optional.has(name))) return null;
      throw error;
    }
  };
  try {
    const wantsFusion = keys ? keys.some(key => Object.hasOwn(fusionAssetFiles, key)) : job.fusionStatus === 'VERIFIED';
    const graph = wantsFusion
      ? fusion ?? await loadVerifiedCadFusion(folder, job, await readVerifiedResult(folder, job), { registerNewResult }) : null;
    const verifiedHashes = graph?.hashes ?? {};
    const byPath = new Map(Object.entries(files).map(([key, name]) => [name, verifiedHashes[key]]));
    const digests = new Map(await Promise.all([...byPath].map(async ([name, verified]) =>
      [name, verified ?? await digest(name)])));
    if (job.inputKind === 'CATIA_FOLDER') {
      const pack = await readJson(join(folder, 'recognition-folder.json'));
      if (pack?.checksums) {
        const checksumBytes = await readFile(join(folder, 'recognition-original', recognitionChecksumFile));
        files.recognitionChecksums = recognitionChecksumFile;
        digests.set(recognitionChecksumFile, createHash('sha256').update(checksumBytes).digest('hex'));
      }
      for (const [name, expected] of Object.entries(pack?.checksums ?? {})) {
        if (!recognitionFolderFiles.includes(name) || name === recognitionChecksumFile) {
          throw serviceError(409, 'CAD_INVALID_SOURCE', '识别包包含未知证据引用。');
        }
        const bytes = await readFile(join(folder, 'recognition-original', name));
        if (createHash('sha256').update(bytes).digest('hex') !== expected
          || name === recognitionStepFile && expected !== digests.get('input.step')) {
          throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', '识别包原始文件与校验清单不一致。');
        }
      }
    }
    const allHashes = { ...Object.fromEntries(Object.entries(files).map(([key, name]) => [key, digests.get(name)])), ...verifiedHashes };
    return Object.fromEntries(Object.entries(allHashes).filter(([key, value]) => (!keys || keys.includes(key)) && value != null));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw serviceError(409, 'CAD_ASSET_MISSING', 'CAD 作业的原始证据或解析产物已缺失。');
  }
}

export function createCadAssetVerifier(directory) {
  return async entry => {
    if (entry.payload?.schemaVersion !== 2) return;
    if (!uuid.test(entry.jobId)) throw serviceError(409, 'CAD_INVALID_SOURCE', 'CAD 档案含无效作业引用。');
    const folder = join(directory, createHash('sha256').update(entry.ownerId).digest('hex'), entry.jobId);
    const { assets, source } = entry.payload.manufacturingModel;
    const assetNames = { original: 'source', step: 'step', result: 'result', model: 'model', native: 'native',
      recognitionFolder: 'recognitionFolder', recognitionChecksums: 'recognitionChecksums', geometryContext: 'geometryContext',
      ...Object.fromEntries(Object.keys(fusionAssetFiles).map(key => [key, key])) };
    const expected = Object.fromEntries(Object.entries(assetNames)
      .filter(([, name]) => assets[name]?.sha256 != null && assets[name].hashMode !== 'canonical_json')
      .map(([key, name]) => [key, assets[name].sha256]));
    // 只校验档案自己声明过证据的文件：旧档案没有登记原生证据时不会被误判为篡改。
    const declared = Object.entries(expected).filter(([, hash]) => hash != null).map(([key]) => key);
    const digests = await cadArtifactHashes(folder, { inputKind: source.format, jobId: entry.jobId,
      fusionStatus: source.fusionStatus, artifactHashes: expected }, { keys: declared });
    if (declared.some(key => expected[key] !== digests[key])) {
      throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', 'CAD 作业的原始证据或解析产物校验失败。');
    }
  };
}

function serviceError(status, code, message) {
  return new LocalApiError(status, code, message);
}

// 作业登记过的证据文件必须"存在且摘要一致"。判定只看登记，不看能否解析出内容：
// 文件被删除、被改写、被截断成非法 JSON，都不能因为"读不出证据"而跳过校验。
async function verifiedEvidenceBytes(folder, job, key, name) {
  const registered = job?.artifactHashes?.[key] ?? null;
  const bytes = await readFile(join(folder, name)).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (registered == null) {
    // 旧作业没有登记该证据：存在就按未校验读取，不存在就是真的没有，不能因此报篡改。
    return { bytes, registered: null };
  }
  if (!bytes) throw serviceError(409, 'CAD_ASSET_MISSING', `解析作业登记的证据文件 ${name} 已缺失，请重新解析。`);
  if (createHash('sha256').update(bytes).digest('hex') !== registered) {
    throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', `解析作业的证据文件 ${name} 已变化，请重新解析并核对。`);
  }
  return { bytes, registered };
}

// 唯一证据入口：查询、审核、快照、归档、重解析都经这里，CATPart 与识别文件夹不再各走一套。
async function evidenceFor(folder, job, result, fusion = null) {
  const mustVerifyFusion = result && (result.nativeFusion?.status === 'VERIFIED' || job.fusionStatus === 'VERIFIED');
  if (mustVerifyFusion) {
    const { nativeModel, associations, semantic, identity, manifestSha256, scope } =
      fusion ?? await loadVerifiedCadFusion(folder, job, result);
    const rows = associations.rows.map(({ nativeId, nativeType, status, reasons, conflict, confirmedGeometryIds, candidateGeometryIds }) =>
      ({ nativeId, nativeType, status, reasons, conflict, confirmedGeometryIds, candidateGeometryIds }));
    return { ...nativeRecognition(nativeModel),
      nativePmiFusion: { associations: { rows }, semantic, identity, manifestSha256, scope } };
  }
  if (job.artifactHashes?.geometryContext) await verifiedEvidenceBytes(folder, job, 'geometryContext', 'geometry-context.json');
  const files = cadEvidenceFiles(job);
  const unverified = [];
  const evidenceBytes = new Map();
  for (const [key, name] of Object.entries(files)) {
    const { bytes, registered } = await verifiedEvidenceBytes(folder, job, key, name);
    evidenceBytes.set(join(folder, name), bytes);
    if (!registered) unverified.push(key);
  }
  const evidence = await loadCadEvidence(folder, job, { bytesByPath: evidenceBytes });
  // 登记过却解析不出内容：说明文件已被损坏，不能当成"无证据"继续。
  if (evidence === null && job?.artifactHashes?.[Object.keys(files)[0]] != null) {
    throw serviceError(409, 'CAD_EVIDENCE_INVALID', '解析作业的证据文件已损坏，无法解析，请重新解析。');
  }
  return evidence && unverified.length ? { ...evidence, evidenceUnverified: unverified } : evidence;
}

// 重解析携带证据：先按旧作业登记的摘要校验，再把"已校验的那份字节"写进新作业。
// 不允许先复制再让新作业重算摘要——那会把被篡改的证据洗成合法。
async function copyVerifiedEvidence(folder, destination, job) {
  for (const [key, name] of Object.entries(cadEvidenceFiles(job))) {
    const { bytes, registered } = await verifiedEvidenceBytes(folder, job, key, name);
    if (!bytes || !registered) continue;
    await writeFile(join(destination, name), bytes, { flag: 'wx' });
  }
}

function intakeText(data, field, label, maxLength) {
  const value = data?.get?.(field);
  if (value == null) return undefined;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw serviceError(422, 'CAD_INVALID_INTAKE_FIELD', `${label}须为不超过 ${maxLength} 个字符的文本。`);
  }
  return value.trim() || undefined;
}

function runPython(python, directory, inputKind, onStage, environment, publishedAlgorithmCount, acquisition) {
  return new Promise(resolve => {
    const child = spawn(python, ['-B', worker, directory, inputKind, ...(acquisition ? [JSON.stringify(acquisition)] : [])], {
      env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let failure;
    // Cold-start diagnostics reserve a separate handshake budget before each algorithm.
    const coldStart = environment.CAD_FEATURE_SESSION === 'cold' ? 45_000 : 0;
    const timeoutMs = (environment.CAD_PMI_OCR_WEIGHTS_DIR ? 420_000 : 180_000) + publishedAlgorithmCount * (16_000 + coldStart)
      + (environment.CAD_QUIDDITY_PYTHON ? 95_000 : 0);
    // Only cold diagnostics separate the host Python/OCCT import from the analysis.
    // The first progress message consumes this allowance. Later messages cannot renew it.
    let awaitingImport = coldStart > 0;
    const expire = () => { failure = 'TIMEOUT'; child.kill(); };
    let timeout = setTimeout(expire, awaitingImport ? 900_000 : timeoutMs);
    const output = createInterface({ input: child.stdout });
    output.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (awaitingImport && stages.includes(message?.stage)) {
          awaitingImport = false;
          clearTimeout(timeout);
          timeout = setTimeout(expire, timeoutMs);
        }
        if (stages.includes(message.stage)) onStage(message.stage);
        if (message.stage === 'FAILED' && Object.hasOwn(failureMessages, message.code)) failure ??= message.code;
      } catch { /* OCCT may also write import diagnostics to stdout. */ }
    });
    child.on('error', () => { failure = 'ENGINE_UNAVAILABLE'; });
    child.on('close', code => {
      clearTimeout(timeout);
      resolve(failure ?? (code ? 'PARSE_FAILED' : null));
    });
  });
}

export function createLocalCadAnalysis({ directory, store, python = 'python', catiaEnabled, executable, nativeCatiaUrl, remoteCadTransport, nativeFusionEnabled, pmiGateway, pmiOcrPython,
  pmiOcrWeights, pmiOcrWeightsDir, pmiAgentGateway, pmiAgentDefinitionId, featureDocker, featureImage, engineAdmission, quiddityPython }) {
  const environment = { ...process.env, ...(pmiOcrPython && { CAD_PMI_OCR_PYTHON: pmiOcrPython }),
    ...(quiddityPython && { CAD_QUIDDITY_PYTHON: quiddityPython }),
    ...(pmiOcrWeightsDir && { CAD_PMI_OCR_WEIGHTS_DIR: pmiOcrWeightsDir }),
    ...(featureDocker && { CAD_FEATURE_DOCKER: featureDocker }), ...(featureImage && { CAD_FEATURE_IMAGE: featureImage }) };
  const externalConverter = createCatpartConverter({ executable });
  const provider = createCadProviders({ nativeCatiaUrl, remoteCadTransport });
  const recognize = createPmiRecognition({ gateway: pmiGateway, python, ocrPython: pmiOcrPython, weights: pmiOcrWeights,
    ocrCache: join(directory, 'pmi-ocr-cache') });
  const catpartEnabled = Boolean(catiaEnabled || externalConverter || provider('CATPART'));
  let running;
  let queue = Promise.resolve();

  async function execute(folder, job, inputKind, carry, pmiConfig, canOperate, replay, shadowEnabled) {
    const advance = name => {
      if (job.status === name) return;
      const time = Date.now();
      job.stages.at(-1).elapsedMs = time - job.stages.at(-1).startedAt;
      job.status = name;
      job.stages.push({ name, startedAt: time });
    };
    let failure;
    let native = null;
    let acquisition = replay?.acquisition;
    let stepAvailable = Boolean(replay) || inputKind !== 'CATPART';
    let stepSource = replay ? replay.stepSource : inputKind === 'CATPART' ? null : 'UPLOAD';
    let nativeError = null;
    const diagnostics = [];
    try {
      if (acquisition) job.nativeAcquisition = acquisition.parse;
      if (replay?.fusionStatus === 'UNAVAILABLE') job.fusionStatus = 'UNAVAILABLE';
      if (inputKind === 'CATPART' && !replay) {
        const nativeClient = provider(inputKind);
        if (nativeClient) {
          advance('CONVERTING');
          try {
            const parsed = await nativeClient.parse(folder, advance, job.jobId);
            native = parsed.native;
            job.nativeAcquisition = parsed.artifactManifest;
            stepAvailable = parsed.stepExported;
            if (stepAvailable) stepSource = 'CATIA_EXPORT';
            else diagnostics.push({ code: 'STEP_EXPORT_FAILED', engine: 'CATIA_COM',
              message: 'CATIA 原生采集成功但 STEP 导出失败：原生证据保留，几何链路不可用。' });
          } catch (error) {
            nativeError = error;
            console.warn('native CATIA parse failed:', error?.message);
            diagnostics.push({ code: 'NATIVE_PARSE_FAILED', engine: 'CATIA_COM', message: String(error?.message ?? error) });
          }
          if (nativeFusionEnabled && native && stepAvailable) {
            advance('CAPTURING_NATIVE_GEOMETRY');
            try {
              const geometry = await nativeClient.geometry(folder, job.nativeAcquisition.sourceSha256, undefined, job.jobId);
              acquisition = { jobId: job.jobId, parse: job.nativeAcquisition, geometry: geometry.artifactManifest };
            } catch (error) {
              job.fusionStatus = 'UNAVAILABLE';
              diagnostics.push({ code: 'NATIVE_GEOMETRY_UNAVAILABLE', engine: 'CATIA_COM', message: String(error?.message ?? error) });
            }
          }
        }
        // 原生服务不可用，或原生成功但未导出 STEP 时，只有另一个真实可用的转换器才能降级为几何模式。
        if (!stepAvailable && externalConverter) {
          advance('CONVERTING');
          try {
            await externalConverter(folder, { windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 });
            stepAvailable = true;
            stepSource = stepSource ?? 'EXTERNAL_CONVERTER';
            diagnostics.push({ code: 'GEOMETRY_DEGRADED', engine: 'CATPart_CONVERTER',
              message: '本次几何来自独立转换器导出的 STEP，不包含 CATIA 原生语义。' });
          } catch (error) {
            diagnostics.push({ code: 'CONVERTER_FAILED', engine: 'CATPart_CONVERTER', message: String(error?.message ?? error) });
          }
        }
        if (!stepAvailable) {
          // 没有几何就不能进入几何依赖流程；原生成功时按"部分完成"保留证据，但不冒充成功。
          failure = native ? 'CATIA_STEP_EXPORT_FAILED'
            : nativeError ? 'CATIA_NATIVE_FAILED' : 'CATIA_CONVERSION_FAILED';
          job.engineMode = native ? 'NATIVE_ONLY' : 'FAILED';
          job.fusionStatus = 'NOT_APPLICABLE';
          job.completion = native ? 'PARTIAL' : 'FAILED';
          job.dataReadiness = native ? 'NATIVE_ONLY' : 'UNAVAILABLE';
        }
      }
      // 重解析时输入已是 STEP，复用作业目录里已存的原生模型，避免二次调用 CATIA。
      if (!failure && !native) {
        native = await readJson(join(folder, 'native-model.json')).catch(() => null);
      }
      if (!failure) failure = await runPython(python, folder, stepAvailable ? 'STEP' : inputKind,
        advance, shadowEnabled ? environment : { ...environment, CAD_QUIDDITY_PYTHON: '' },
        job.publishedAlgorithmCount ?? 0, acquisition);
      const result = !failure && await readJson(join(folder, 'result.json'));
      if (!failure && !result) failure = 'PARSE_FAILED';
      if (!failure && acquisition && result.nativeFusion?.status !== 'VERIFIED') failure = 'NATIVE_FUSION_INVALID';
      if (!failure && canOperate && pmiAgentDefinitionId && result.pmi) {
        try {
          const assisted = await reviewPmiFrames(result.pmi, job.jobId, pmiAgentGateway, pmiAgentDefinitionId);
          if (assisted.length) {
            result.pmi.frameAssistance = assisted;
            await saveJson(join(folder, 'result.json'), result);
          }
        } catch (error) { console.warn('PMI assistant review unavailable:', error.name); }
      }
      if (!failure && carry) {
        const carried = reattachPartFeatures(carry, result);
        if (carried.length) {
          await saveJson(join(folder, 'review.json'), { revision: 1, features: [...result.features, ...carried], ignored: [] });
        }
        job.partFeatureCarry = { restored: carried.length, skipped: carry.features.length - carried.length };
      }
      if (!failure) {
        const rows = automaticPmiRows(result, result.features.filter(isManufacturingFeature));
        if (rows.length) {
          advance('RECOGNIZING_PMI');
          try {
            const recognized = await recognize({ folder, result, job, rows, config: pmiConfig });
            if (recognized.length) {
              result.pmi.recognition = recognized;
              await saveJson(join(folder, 'result.json'), result);
            }
          } catch { job.pmiIssue = 'PROGRAM_UNAVAILABLE'; }
        }
      }
      // 原生证据不复制进 result.json：单一来源留在 native-model.json，
      // 查询/审核/归档统一经 cadEvidence 读取，避免两套事实。
      if (!failure) {
        job.engineMode = native ? 'DUAL_SOURCE' : inputKind === 'CATPART' ? 'GEOMETRY_ONLY' : 'STEP_ONLY';
        job.fusionStatus = result.nativeFusion?.status ?? job.fusionStatus ?? (native ? 'NOT_STARTED' : 'NOT_APPLICABLE');
        if (result.featureFusion?.quiddity) job.quiddityStatus = result.featureFusion.quiddity.status;
        job.completion = job.fusionStatus === 'UNAVAILABLE' ? 'PARTIAL' : 'COMPLETE';
        job.dataReadiness = native ? 'NATIVE_AND_GEOMETRY' : 'GEOMETRY_ONLY';
        job.artifactHashes = await cadArtifactHashes(folder, job, { registerNewResult: true });
        job.nativeEvidence = { available: Boolean(native), sha256: job.artifactHashes.native ?? null,
          originalSha256: native?.source?.sha256 ?? null, stepSource };
      }
    } catch {
      failure = 'PARSE_FAILED';
    }
    if (failure) {
      if (failure === 'NATIVE_FUSION_INVALID') job.fusionStatus = 'FAILED';
      job.engineMode ??= 'FAILED';
      job.fusionStatus ??= 'NOT_APPLICABLE';
      job.completion ??= 'FAILED';
      job.dataReadiness ??= native ? 'NATIVE_ONLY' : 'UNAVAILABLE';
      // 失败也要留下已产出文件的摘要，证明哪些原生证据还在、哪些缺失。
      job.artifactHashes ??= await cadArtifactHashes(folder, job, { requireAll: false }).catch(() => null);
      job.nativeEvidence ??= { available: Boolean(native), sha256: job.artifactHashes?.native ?? null,
        originalSha256: native?.source?.sha256 ?? null, stepSource };
    }
    if (diagnostics.length) job.diagnostics = [...(job.diagnostics ?? []), ...diagnostics];
    const time = Date.now();
    job.stages.at(-1).elapsedMs = time - job.stages.at(-1).startedAt;
    const metadata = { ...job, status: failure ? 'FAILED' : 'SUCCEEDED', elapsedMs: time - job.stages[0].startedAt };
    if (failure) metadata.error = { code: failure, message: failureMessages[failure] };
    await saveJson(join(folder, 'job.json'), metadata);
    return metadata;
  }

  function transact(operation) {
    const pending = queue.then(operation);
    queue = pending.catch(() => {});
    return pending;
  }

  async function readJob(folder) {
    if (running?.folder === folder) return running.job;
    const job = await readJson(join(folder, 'job.json'));
    if (!job) return job;
    // 旧作业把"双源都在"写成了 FUSED，容易让人以为已经融合；读出来时按新口径归一。
    const normalized = {
      ...job,
      ...(job.engineMode === 'FUSED' && { engineMode: 'DUAL_SOURCE' }),
      ...(job.fusionStatus === 'UNAVAILABLE' && job.completion === 'COMPLETE' && { completion: 'PARTIAL' }),
    };
    return normalized.status === 'QUEUED'
      ? { ...normalized, status: 'FAILED', error: { code: 'INTERRUPTED', message: failureMessages.INTERRUPTED } }
      : normalized;
  }

  function updateIntake(job, user, previousJobId) {
    return store.transaction(db => {
      const entry = db['cad-analysis-intakes']?.find(row => row.ownerId === user.person.id && row.id === job.intakeId);
      if (entry?.jobId === previousJobId) entry.jobId = job.jobId;
    }, true);
  }

  async function requireEnabledEngines(inputKind, replay) {
    const enabled = await engineAdmission?.();
    if (enabled?.step === false || enabled?.catia === false && inputKind === 'CATPART' && !replay) {
      throw serviceError(409, 'CAD_ENGINE_DISABLED', '所需 CAD 引擎已停用。已开始的作业可继续；新作业请稍后重试。');
    }
    return enabled?.quiddity !== false;
  }

  async function launch({ folder, next, previous, owner, carry, replay, user, definitions, pmiConfig, pmiSymbols, publishedPlan, shadowEnabled }) {
    await saveJson(join(folder, 'feature-definitions.json'), { definitions });
    if (publishedPlan?.length) next.publishedAlgorithmCount = publishedPlan.length;
    else delete next.publishedAlgorithmCount;
    if (publishedPlan?.length) await saveJson(join(folder, 'published-feature-plan.json'), publishedPlan);
    if (environment.CAD_PMI_OCR_WEIGHTS_DIR) await saveJson(join(folder, 'pmi-symbol-library.json'), pmiSymbols);
    await saveJson(join(folder, 'job.json'), next);
    const previousId = previous?.status === 'SUCCEEDED' ? previous.jobId : null;
    const currentPath = join(owner, 'current.json');
    await saveJson(currentPath, previousId ? { jobId: previousId, reparseJobId: next.jobId } : { jobId: next.jobId });
    if (next.intakeId && previous && !previousId) await updateIntake(next, user, previous.jobId);
    running = { folder, job: next };
    void execute(folder, next, next.inputKind, carry, pmiConfig,
      user.allowedActions.includes('task.operate'), replay, shadowEnabled).then(async completed => {
      if (!previousId) return;
      await saveJson(currentPath, { jobId: completed.status === 'SUCCEEDED' ? next.jobId : previousId });
      if (next.intakeId && completed.status === 'SUCCEEDED') await updateIntake(next, user, previousId);
    }).catch(error => console.error('CAD analysis failed to save job:', error.code)).finally(() => { running = null; });
    return next;
  }

  async function handle({ user, method, jobId, action, data, definitions, pmiConfig, pmiSymbols, publishedPlan }) {
    const owner = ownerDirectory(directory, user.person.id);
    if (!jobId && method === 'GET') {
      return { catpartEnabled };
    }
    let folder = null;
    let job = null;
    if (jobId) {
      if (!uuid.test(jobId)) throw serviceError(404, 'CAD_JOB_NOT_FOUND', '解析作业不存在。');
      folder = join(owner, jobId);
      job = await readJob(folder);
      if (!job) throw serviceError(404, 'CAD_JOB_NOT_FOUND', '解析作业不存在。');
      if (method === 'GET') {
        if (action === 'model' && job.status === 'SUCCEEDED') {
          const { bytes } = await verifiedEvidenceBytes(folder, job, 'model', 'model.glb');
          if (!bytes) throw serviceError(409, 'CAD_ASSET_MISSING', '解析显示网格已缺失，请重新解析。');
          return bytes;
        }
        if (action === 'pmi-previews' && job.status === 'SUCCEEDED') {
          const result = await readVerifiedResult(folder, job);
          await verifiedEvidenceBytes(folder, job, 'step', 'input.step');
          try { return await readPmiPreviews(python, folder, result?.pmi); }
          catch { throw serviceError(503, 'PMI_PREVIEW_UNAVAILABLE', '当前无法生成 STEP PMI 二维预览。'); }
        }
        if (!action || action === 'feature-evidence') {
          // 证据包与解析结果分开：即使几何失败（NATIVE_ONLY），已采集的原生证据仍要能看到，
          // 但 result 为空，界面不能把它当成可审核作业。
          const result = job.status === 'SUCCEEDED' ? await readVerifiedResult(folder, job) : null;
          const evidence = await evidenceFor(folder, job, result);
          return { ...job, result, review: result ? await readJson(join(folder, 'review.json')) : null,
            ...(evidence && { recognitionFolder: evidence }) };
        }
      }
    }

    if (method !== 'POST') throw serviceError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
    const intake = !job && action === 'intake';
    if (intake || action === 'start' || job?.intakeId && action === 'retry') requireCadResultSave(user);
    const launchConfig = { owner, user, definitions, pmiConfig, pmiSymbols, publishedPlan };
    if (job && action === 'start') {
      if (job.intakeId !== jobId) throw serviceError(409, 'CAD_NOT_PENDING', '请选择档案中的待解析任务。');
      if (job.status !== pendingStatus) return job;
      if (running) throw serviceError(409, 'CAD_BUSY', 'CAD 服务正在解析文件，请稍后重试。');
      if (job.inputKind === 'CATPART' && !catpartEnabled) {
        throw serviceError(503, 'CATIA_UNAVAILABLE', '服务端尚未配置 CATIA 原生解析服务（PYCATIA / CATIA V5）或独立转换器。');
      }
      const source = await stat(join(folder, sourceFileName(job.inputKind))).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (!source?.isFile() || source.size !== job.fileSize) {
        throw serviceError(409, 'CAD_ASSET_MISSING', '待解析文件已缺失或大小发生变化，请重新上传文件。');
      }
      launchConfig.shadowEnabled = await requireEnabledEngines(job.inputKind);
      return launch({ ...launchConfig, folder, next: { ...job, status: 'QUEUED', stages: [{ name: 'QUEUED', startedAt: Date.now() }] } });
    }
    if (job && action === 'define-custom-feature') {
      // Only the CAD assistant can dispatch this action for an owned analysis job.
      return review(folder, job, { ...data, operation: 'addCustomPartFeature' }, 'review', user);
    }
    if (job && action === 'save-result') {
      requireCadResultSave(user);
      const { result, current, recognition, fusion } = await reviewState(folder, job, data);
      if (result.manufacturingPlan?.dynamic?.reviewRequired) {
        throw serviceError(409, 'FEATURE_RECOGNITION_INCOMPLETE', '动态加工特征识别存在异常或面归属冲突，请处理后重新解析再归档。');
      }
      const artifactHashes = await cadArtifactHashes(folder, job, { fusion });
      // A legacy registry without a job hash or a verified graph is not registered retroactively.
      if (!job.artifactHashes?.geometryContext && !fusion) delete artifactHashes.geometryContext;
      if (job.artifactHashes && Object.entries(artifactHashes).some(([key, value]) => job.artifactHashes[key] !== value
        && (job.artifactHashes[key] != null || !Object.hasOwn(fusion?.hashes ?? {}, key)))) {
        throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', 'CAD 作业证据已变化，请重新解析并核对。');
      }
      return store.transaction(db => saveCadResult(db, user, { ...job, artifactHashes }, result, current, recognition,
        { draft: data.draft === true, archiveId: data.archiveId }), true);
    }
    if (job && (action === 'review' || action === 'snapshot')) {
      if (action === 'review' && data?.operation === 'confirmAllManufacturing') {
        if (!user.allowedActions.includes('task.operate')) requireAction(user, CAD_FEATURE_CONFIRM_ALL);
      } else if (action === 'review' && ['reviewManufacturingRequirement', 'confirmAllStepPmi', 'resolveFeatureFusionConflict'].includes(data?.operation)) {
        requireCadResultSave(user);
      } else {
        requireAction(user, 'task.operate');
      }
      if (action === 'review' && data?.operation === 'recognizePmi') {
        const { result, current } = await reviewState(folder, job, data);
        const feature = activeCadFeatures(result, current).find(row => row.id === data.featureId && isManufacturingFeature(row) && row.status !== 'rejected');
        if (!feature) throw serviceError(422, 'CAD_INVALID_PMI_FEATURE', '请选择当前作业中有效的加工特征。');
        const reviewed = new Set((current.requirementReviews ?? []).filter(row => row.status !== 'pending').map(row => row.id));
        const eligible = linkedStepPmi(result.pmi?.annotations ?? [], feature.faceIds).filter(row =>
          needsGraphicRecognition(row) && !reviewed.has(row.annotationId));
        if (data.annotationId && !eligible.some(row => row.annotationId === data.annotationId)) {
          throw serviceError(422, 'CAD_INVALID_PMI_ANNOTATION', '请选择该特征关联的待核图形标注。');
        }
        const attempted = new Set((current.pmiRecognition ?? []).map(row => row.annotationId));
        const rows = (data.annotationId ? eligible.filter(row => row.annotationId === data.annotationId)
          : [...eligible.filter(row => !attempted.has(row.annotationId)), ...eligible.filter(row => attempted.has(row.annotationId))]).slice(0, PMI_BATCH_SIZE);
        if (!rows.length) return current;
        const assets = await cadArtifactHashes(folder, job);
        if (assets.step !== result.pmi?.stepSha256 || job.artifactHashes && assets.result !== job.artifactHashes.result) {
          throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', 'CAD 作业证据已变化，请重新解析并核对。');
        }
        const recognized = await recognize({ folder, result, job, rows, config: pmiConfig });
        if (!recognized.length) return current;
        const merged = new Map((current.pmiRecognition ?? []).map(row => [row.annotationId, row]));
        for (const row of recognized) merged.set(row.annotationId, row);
        const next = { ...current, revision: current.revision + 1, snapshot: null, pmiRecognition: [...merged.values()] };
        await saveJson(join(folder, 'review.json'), next);
        return next;
      }
      return review(folder, job, data, action, user);
    }
    if (job ? action !== 'retry' : action && !intake) throw serviceError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
    if (job?.status === pendingStatus) throw serviceError(409, 'CAD_NOT_STARTED', '请先开始解析该任务。');
    if (running && !intake) throw serviceError(409, 'CAD_BUSY', 'CAD 服务正在解析文件，请稍后重试。');
    if (job?.intakeId) {
      const latestId = await store.transaction(db => db['cad-analysis-intakes']?.find(row =>
        row.ownerId === user.person.id && row.id === job.intakeId)?.jobId);
      if (latestId !== jobId) throw serviceError(409, 'CAD_JOB_SUPERSEDED', '任务已有更新的解析作业，请从档案列表打开。');
    }
    const inputFolder = !job && !intake && (data?.has?.('folderName') || data?.has?.('folderFiles')) ? await readRecognitionFolder(data) : null;
    const folderMode = Boolean(inputFolder || job?.inputKind === 'CATIA_FOLDER');
    const file = !job && !folderMode && data?.get?.('file');
    const name = job?.fileName ?? inputFolder?.name ?? (typeof file?.name === 'string' ? basename(file.name) : '');
    const kind = extname(name).toLowerCase();
    const bytes = job?.fileSize ?? inputFolder?.size ?? file?.size;
    if ((!folderMode && !['.catpart', '.step', '.stp'].includes(kind)) || !bytes || bytes > maxCadBytes) {
      throw serviceError(422, 'CAD_INVALID_UPLOAD', '请选择不超过 24 MB 的 CATPart 或 STEP 单零件。');
    }
    const partName = intake ? intakeText(data, 'partName', '零件名称', 80) : job?.partName;
    const partNumber = intake ? intakeText(data, 'partNumber', '零件编号', 64) : job?.partNumber;
    const id = randomUUID();
    const destination = join(owner, id);
    const inputKind = folderMode ? 'CATIA_FOLDER' : kind === '.catpart' ? 'CATPART' : 'STEP';
    const sourceName = sourceFileName(inputKind);
    const next = { jobId: id, fileName: name, fileSize: bytes, inputKind, status: 'QUEUED',
      ...(job && { analysisLineageId: job.analysisLineageId ?? job.jobId }),
      ...(job?.intakeId && { intakeId: job.intakeId }),
      ...(partName && { partName }), ...(partNumber && { partNumber }),
      stages: [{ name: 'QUEUED', startedAt: Date.now() }] };
    let carry, replay, sourceBytes, stepBytes, recognitionBytes;
    const recognitionOriginals = new Map();
    if (job) {
      const sourceEvidence = await verifiedEvidenceBytes(folder, job, 'original', sourceName);
      const stepEvidence = await verifiedEvidenceBytes(folder, job, 'step', 'input.step');
      sourceBytes = sourceEvidence.bytes;
      stepBytes = stepEvidence.bytes;
      if (!sourceBytes) throw serviceError(409, 'CAD_ASSET_MISSING', 'CAD 作业原件已缺失。');
      if (inputKind === 'CATPART' && job.status === 'SUCCEEDED' && sourceEvidence.registered && stepEvidence.registered) {
        replay = { stepSource: job.nativeEvidence?.stepSource ?? null, fusionStatus: job.fusionStatus };
        next.evidenceReplay = { fromJobId: job.jobId, stepSha256: stepEvidence.registered };
        const result = await readVerifiedResult(folder, job);
        if (job.fusionStatus === 'VERIFIED' || result?.nativeFusion?.status === 'VERIFIED') {
          if (!job.artifactHashes.result) {
            throw serviceError(409, 'CAD_EVIDENCE_INVALID', '旧融合结果没有登记摘要，请重新采集原生证据。');
          }
          const fused = await loadVerifiedCadFusion(folder, job, result);
          if (!fused) throw serviceError(409, 'CAD_EVIDENCE_INVALID', '旧作业的融合证据不完整。');
          const { bytes } = await verifiedEvidenceBytes(folder, { artifactHashes: fused.hashes }, 'nativeGeometry', 'native-geometry.json');
          replay.nativeGeometry = bytes;
          replay.acquisition = { ...fused.acquisition, jobId: id };
          next.evidenceReplay.fusionManifestSha256 = result.nativeFusion.manifestSha256;
        }
      }
      if (folderMode) {
        ({ bytes: recognitionBytes } = await verifiedEvidenceBytes(folder, job, 'recognitionFolder', 'recognition-folder.json'));
        if (!recognitionBytes) throw serviceError(409, 'CAD_ASSET_MISSING', 'CAD 原始识别包摘要已缺失。');
        const pack = await loadCadEvidence(folder, job, {
          bytesByPath: new Map([[join(folder, 'recognition-folder.json'), recognitionBytes]]),
        });
        const originals = join(folder, 'recognition-original');
        const { bytes: manifest } = await verifiedEvidenceBytes(originals, job, 'recognitionChecksums', recognitionChecksumFile);
        if (pack?.checksums) {
          if (!manifest) throw serviceError(409, 'CAD_ASSET_MISSING', '识别包校验清单已缺失。');
          recognitionOriginals.set(recognitionChecksumFile, manifest);
          for (const [name, expected] of Object.entries(pack.checksums)) {
            if (!recognitionFolderFiles.includes(name) || name === recognitionChecksumFile) {
              throw serviceError(409, 'CAD_INVALID_SOURCE', '识别包包含未知证据引用。');
            }
            const { bytes } = await verifiedEvidenceBytes(originals, { artifactHashes: { [name]: expected } }, name, name);
            if (!bytes || name === recognitionStepFile && !bytes.equals(sourceBytes)) {
              throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', '识别包派生 STEP 与作业原件不一致。');
            }
            recognitionOriginals.set(name, bytes);
          }
        }
      }
      const previousReview = await readJson(join(folder, 'review.json'));
      const features = previousReview?.features.filter(isPartFeature) ?? [];
      if (job.status === 'SUCCEEDED' && features.length) {
        const previous = await readVerifiedResult(folder, job);
        if (previous) carry = { features, evidence: partFaceEvidence(features, previous.geometry),
          sourceJobId: job.jobId, stepSha256: stepEvidence.registered };
      } else if (job.status !== 'SUCCEEDED') {
        carry = await readJson(join(folder, 'part-features.json'));
      }
    }
    if (!intake && kind === '.catpart' && !catpartEnabled && !replay) {
      throw serviceError(503, 'CATIA_UNAVAILABLE', '服务端尚未配置 CATIA 原生解析服务（PYCATIA / CATIA V5）或独立转换器。');
    }
    if (!intake) launchConfig.shadowEnabled = await requireEnabledEngines(inputKind, replay);
    await mkdir(destination, { recursive: true });
    if (job) {
      await writeFile(join(destination, sourceName), sourceBytes, { flag: 'wx' });
      if (folderMode) {
        await writeFile(join(destination, 'recognition-folder.json'), recognitionBytes, { flag: 'wx' });
        if (recognitionOriginals.size) {
          const original = join(destination, 'recognition-original');
          await mkdir(original);
          await Promise.all([...recognitionOriginals].map(([name, bytes]) =>
            writeFile(join(original, name), bytes, { flag: 'wx' })));
        }
      }
      if (replay) await writeFile(join(destination, 'input.step'), stepBytes, { flag: 'wx' });
      if (replay?.nativeGeometry) await writeFile(join(destination, 'native-geometry.json'), replay.nativeGeometry, { flag: 'wx' });
      if (carry) await saveJson(join(destination, 'part-features.json'), carry);
      // History replay preserves its pinned native model. Fresh acquisition writes its own
      // files in an empty destination and cannot inherit an earlier partial attempt.
      if (replay) await copyVerifiedEvidence(folder, destination, job);
    } else {
      await writeFile(join(destination, sourceName), inputFolder?.step ?? new Uint8Array(await file.arrayBuffer()), { flag: 'wx' });
      if (inputFolder) {
        const original = join(destination, 'recognition-original');
        await mkdir(original);
        await Promise.all(inputFolder.files.map(([name, bytes]) => writeFile(join(original, name), bytes, { flag: 'wx' })));
        await saveJson(join(destination, 'recognition-folder.json'), inputFolder.summary);
      }
    }
    if (intake) {
      const pending = { ...next, intakeId: id, status: pendingStatus, stages: [] };
      await saveJson(join(destination, 'job.json'), pending);
      await store.transaction(db => (db['cad-analysis-intakes'] ??= []).push({ id, jobId: id, fileName: name, inputKind,
        ownerId: user.person.id, owner: user.person.name, createdAt: localTime() }), true);
      return pending;
    }
    return launch({ ...launchConfig, folder: destination, next, previous: job, carry, replay });
  }

  return async args => {
    if (args.method === 'GET' && args.action === 'archive-list') {
      const { user, archives, intakes } = await store.transaction(db => {
        const owner = localIdentity(db, args.role);
        const archives = cadResultsRequest(db, owner, 'GET', undefined, undefined, { includeVersions: args.includeVersions });
        const archived = new Set((db['cad-results'] ?? []).filter(row => row.ownerId === owner.person.id)
          .map(row => row.lineageId ?? row.jobId));
        const intakes = (db['cad-analysis-intakes'] ?? []).filter(row => row.ownerId === owner.person.id && !archived.has(row.id));
        return { user: owner, archives, intakes };
      });
      const owner = ownerDirectory(directory, user.person.id);
      const tasks = await Promise.all(intakes.map(async ({ id, jobId, fileName, inputKind, owner: name, createdAt }) => {
        const job = await readJob(join(owner, jobId));
        const status = job ? intakeStatuses[job.status] ?? 'analyzing' : 'analysis_failed';
        return { id, jobId, fileName, owner: name, createdAt, status, analysisTask: true, partNumber: job?.partNumber,
          preview: { format: inputKind, partName: job?.partName },
          ...(job?.error && { analysisError: job.error.message }) };
      }));
      return [...tasks, ...archives];
    }
    const { user, definitions, pmiConfig, pmiSymbols, publishedPlan } = await store.transaction(db => ({
      user: localIdentity(db, args.role), definitions: enabledFeatureSettings(db), pmiConfig: pmiAgentConfig(db.settings),
      ...(args.method === 'POST' && { publishedPlan: activeFeaturePlan(db) }),
      ...(args.method === 'POST' && environment.CAD_PMI_OCR_WEIGHTS_DIR && { pmiSymbols: pmiSymbolLibrary(db.settings) }),
    }));
    requireAction(user, 'task.read');
    if (args.jobId === 'current' && args.method === 'GET' && !args.action) {
      const owner = ownerDirectory(directory, user.person.id);
      const saved = await readJson(join(owner, 'current.json'));
      if (!saved) return null;
      if (!saved.reparseJobId) return handle({ ...args, user, jobId: saved.jobId });
      const reparse = await handle({ ...args, user, jobId: saved.reparseJobId });
      if (reparse.status === 'SUCCEEDED') return reparse;
      const previous = await handle({ ...args, user, jobId: saved.jobId });
      return reparse.status === 'FAILED' ? previous : { ...previous, reparseJob: reparse };
    }
    const run = () => handle({ ...args, user, definitions, pmiConfig, pmiSymbols, publishedPlan });
    return args.method === 'GET' ? run() : transact(run);
  };
}

// result.json 是审核与归档的事实来源，登记过摘要就必须逐字节对上，不能只在某一条路径校验。
async function readVerifiedResult(folder, job) {
  const registered = job?.artifactHashes?.result ?? null;
  if (!registered) return readJson(join(folder, 'result.json'));
  const bytes = await readFile(join(folder, 'result.json')).catch(error => {
    if (error.code === 'ENOENT') throw serviceError(409, 'CAD_ASSET_MISSING', '解析结果文件已缺失，请重新解析。');
    throw error;
  });
  if (createHash('sha256').update(bytes).digest('hex') !== registered) {
    throw serviceError(409, 'CAD_INVALID_SOURCE', '解析结果摘要已变化，请使用已校验的解析作业。');
  }
  return JSON.parse(bytes.toString('utf8'));
}

async function reviewState(folder, job, input) {
  if (job.status !== 'SUCCEEDED') throw serviceError(409, 'CAD_NOT_READY', '解析完成后才能审核。');
  const result = await readVerifiedResult(folder, job);
  const current = await readJson(join(folder, 'review.json')) ?? { revision: 0, features: result.features, ignored: [] };
  if (input?.expectedRevision !== current.revision) throw serviceError(409, 'CAD_REVIEW_CONFLICT', '审核结果已更新，请刷新后重试。');
  const fusion = await loadVerifiedCadFusion(folder, job, result);
  const recognition = await evidenceFor(folder, job, result, fusion);
  return { result, current, recognition, fusion };
}

async function review(folder, job, input, action, user) {
  const { result, current, recognition } = await reviewState(folder, job, input);
  if (action === 'snapshot') {
    const snapshot = { id: `SN-${randomUUID()}`, jobId: job.jobId, revision: current.revision, createdAt: new Date().toISOString(),
      features: activeCadFeatures(result, current), ignored: current.ignored,
      ...(result.featureDefinitions && { featureDefinitions: result.featureDefinitions }) };
    await writeFile(join(folder, `${snapshot.id}.json`), JSON.stringify(snapshot), { flag: 'wx' });
    const next = { ...current, revision: current.revision + 1, snapshot: { id: snapshot.id, createdAt: snapshot.createdAt } };
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  const { operation, featureId, faceIds, type, note, tolerance, roughness } = input;
  if (operation === 'reviewManufacturingRequirement' || operation === 'confirmAllStepPmi') {
    requireCadResultSave(user);
    if (operation === 'confirmAllStepPmi') {
      const outcome = confirmAllStepPmi(result, current, user, recognition, job.jobId);
      if (outcome.confirmedCount) await saveJson(join(folder, 'review.json'), outcome.review);
      return outcome;
    }
    const next = reviewManufacturingRequirement(result, current, user, input, recognition, job.jobId);
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  const invalid = () => serviceError(422, 'CAD_INVALID_REVIEW', '审核数据无效，请检查面号、特征类型或必填依据。');
  if (operation === 'resolveFeatureFusionConflict') {
    const next = resolveFeatureFusionConflict(job, result, current, user, input.differenceIndex, note);
    if (!next) throw invalid();
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  if (operation === 'addCustomPartFeature') {
    const feature = customFeatureInput(input.name, faceIds, result);
    if (!feature) throw serviceError(422, 'CAD_INVALID_CUSTOM_FEATURE', invalidCustomFeature);
    const update = addCustomPartFeature(current, feature);
    if (update.createdCount) await saveJson(join(folder, 'review.json'), update.review);
    return update;
  }
  if (operation === 'addLocalGrooves') {
    const groups = partGrooveGroups(input.faceGroups, result);
    if (!groups) throw serviceError(422, 'CAD_INVALID_GROOVE', invalidPartGroove);
    const { changed, ...update } = addPartGrooves(current, groups, result);
    if (changed) await saveJson(join(folder, 'review.json'), update.review);
    return update;
  }
  if (operation === 'generateManufacturing') {
    const ids = input.manufacturingIds;
    const currentIds = new Set(current.features.filter(isManufacturingFeature).map(row => row.id));
    const matches = new Set(result.features.filter(row => isManufacturingFeature(row) && currentIds.has(row.id)).map(row => row.id));
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || !ids.every(id => matches.has(id))) throw invalid();
    const next = { ...current, revision: current.revision + 1, manufacturingIds: ids, snapshot: null };
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  if (operation === 'confirmAllManufacturing') {
    const pending = new Set(activeCadFeatures(result, current)
      .filter(row => row.status === 'pending' && isManufacturingFeature(row)).map(row => row.id));
    if (!pending.size) return current;
    const record = { reviewerId: user.person.id, reviewedAt: new Date().toISOString(), revision: current.revision + 1, operation };
    const features = current.features.map(row => pending.has(row.id) ? { ...row, status: 'confirmed', manufacturingReview: record } : row);
    const next = { ...current, revision: current.revision + 1, features, snapshot: null };
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  const known = new Set(result.geometry.map(face => face.id));
  const validFaces = Array.isArray(faceIds) && faceIds.length && new Set(faceIds).size === faceIds.length && faceIds.every(id => known.has(id));
  const reason = typeof note === 'string' ? note.trim().slice(0, 400) : '';
  const existing = activeCadFeatures(result, current).find(feature => feature.id === featureId);
  let { features, ignored } = current;
  if (operation === 'add' && validFaces && featureTypes.has(type)) {
    features = [...features, { id: `M-${randomUUID().slice(0, 8)}`, type, faceIds, source: 'manual', status: 'pending',
      parameters: {}, requirements: { tolerance: null, roughness: null }, note: reason }];
  } else if (operation === 'bindRoles' && existing && !isPartFeature(existing) && isManufacturingFeature(existing)) {
    const bound = bindFeatureRoles(existing, result.geometry, input.faceRoles);
    if (!bound || !reason) throw serviceError(422, 'CAD_INVALID_ROLE_BINDING', '请为必需角色选择不同的有效几何面，并填写修改依据。');
    const roles = new Set([...Object.keys(bound.faceRoles), ...Object.keys(existing.faceRoles ?? {})]);
    const changed = [...roles].some(role =>
      (bound.faceRoles[role] ?? []).join() !== [...(existing.faceRoles?.[role] ?? [])].sort().join());
    if (changed) features = features.map(row => row.id === existing.id ? {
      ...row, ...bound, status: 'pending', roleBindingSource: 'manual', parameters: {}, note: reason,
    } : row);
  } else if (operation === 'ignore' && validFaces && reason && !features.some(feature => feature.faceIds.some(id => faceIds.includes(id)))) {
    ignored = [...ignored.filter(row => !faceIds.includes(row.id)), ...faceIds.map(id => ({ id, reason, reviewerId: user.person.id, reviewedAt: new Date().toISOString() }))];
  } else if (existing && ['confirm', 'reject', 'edit', 'restore'].includes(operation)) {
    if (operation === 'restore' && existing.status !== 'rejected') throw invalid();
    const preservesDynamicType = existing.featureKind === 'MANUFACTURING' && type === existing.type;
    if (operation === 'edit' && ((!featureTypes.has(type) && !preservesDynamicType) || !reason)) throw invalid();
    if (operation === 'reject' && !reason) throw invalid();
    const marked = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
    const resetCombination = type !== existing.type && (existing.definition || existing.faceRoles)
      ? { definition: undefined, faceRoles: undefined, supportFaceIds: undefined, roleBindingSource: undefined,
        featureKind: undefined, recognition: undefined, subFeatureIds: undefined, parameters: {} } : {};
    const next = operation === 'edit' ? { ...existing, ...resetCombination, type, note: reason, status: 'pending',
      requirements: { tolerance: marked(tolerance), roughness: marked(roughness) }, reviewedManually: true } :
      { ...existing, status: operation === 'confirm' ? 'confirmed' : operation === 'restore' ? 'pending' : 'rejected', ...(reason ? { note: reason } : {}) };
    const manufacturingReview = { reviewerId: user.person.id, reviewedAt: new Date().toISOString(),
      revision: current.revision + 1, operation, reason: reason || null };
    features = features.map(feature => feature.id === existing.id ? { ...next, manufacturingReview } : feature);
  } else throw invalid();
  const next = { ...current, revision: current.revision + 1, features, ignored, snapshot: null };
  await saveJson(join(folder, 'review.json'), next);
  return next;
}
