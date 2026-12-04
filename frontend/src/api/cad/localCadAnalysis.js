import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { LocalApiError, requireAction } from '../demoTransport.js';
import { localIdentity } from '../localAccounts.js';
import { CAD_FEATURE_CONFIRM_ALL } from '../permissions.js';
import { createCatpartConverter } from './catpartConverter.js';
import { maxCadBytes } from './localCadPreview.js';
import { readRecognitionFolder } from './recognitionFolder.js';
import { reviewPmiFrames } from './pmiFrameAssist.js';
import { pmiSymbolLibrary } from './pmiSymbolLibrary.js';
import { recognitionChecksumFile, recognitionFolderFiles, recognitionStepFile } from './recognitionFolderFiles.js';
import { enabledFeatureSettings } from '../localFeatureLibrary.js';
import { featureDefinitions } from './featureDefinitions.js';
import { requireCadResultSave, saveCadResult } from './localCadResults.js';
import { reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { activeCadFeatures, bindFeatureRoles, isManufacturingFeature, isPartFeature } from './manufacturingFeatures.js';
import { automaticPmiRows, createPmiRecognition, pmiAgentConfig, PMI_BATCH_SIZE } from './pmiRecognition.js';
import { needsGraphicRecognition } from './manufacturingValues.js';
import { linkedStepPmi } from '../../features/cad-analysis/stepPmiSummary.js';
import { addCustomPartFeature, addPartGrooves, customFeatureInput, invalidCustomFeature, invalidPartGroove, partFaceEvidence, partGrooveGroups, reattachPartFeatures } from './partGrooves.js';

const worker = fileURLToPath(new URL('../../../../backend/cad-analysis/analyze.py', import.meta.url));
const failureMessages = {
  ENGINE_UNAVAILABLE: 'Open CASCADE Python 环境不可用，请检查 CAD_ANALYSIS_PYTHON 与依赖配置。',
  CATIA_SESSION_UNAVAILABLE: 'PyCATIA 无法连接 CATIA V5。请在解析服务的 Windows 会话中启动已授权的 CATIA。',
  CATIA_CONVERSION_FAILED: 'CATPart 转换失败，请检查 CATIA V5 会话或独立转换器、许可和输入文件。',
  INVALID_STEP: '文件不是可被 OCCT 导入的 STEP 模型。',
  UNSUPPORTED_MODEL: '仅支持一个有效闭合实体，请检查装配、多实体或曲面模型。',
  MODEL_LIMIT: '模型超过解析大小或网格限制。',
  INVALID_FACE_MAP: '几何面和三维网格无法建立完整映射。',
  TIMEOUT: 'CAD 解析超时。',
  PARSE_FAILED: 'CAD 服务未能完成此文件的解析。',
  INTERRUPTED: '解析被服务重启打断，请重新解析。',
};
const stages = ['QUEUED', 'CONVERTING', 'IMPORTING', 'RECOGNIZING', 'MESHING', 'VALIDATING', 'RECOGNIZING_PMI'];
const featureTypes = new Set(['plane', 'external_cylinder', 'cylinder', 'through_hole', 'blind_hole', 'hole_candidate',
  'groove', 'pocket', 'chamfer', 'fillet', 'other', ...featureDefinitions.map(definition => definition.type)]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

async function saveJson(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
  await rename(temporary, path);
}

export async function cadArtifactHashes(folder, job) {
  const files = { original: job.inputKind === 'CATPART' ? 'source.CATPart' : 'input.step',
    step: 'input.step', result: 'result.json', model: 'model.glb',
    ...(job.inputKind === 'CATIA_FOLDER' && { recognitionFolder: 'recognition-folder.json' }) };
  try {
    const digests = new Map(await Promise.all([...new Set(Object.values(files))].map(async name =>
      [name, createHash('sha256').update(await readFile(join(folder, name))).digest('hex')])));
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
    return Object.fromEntries(Object.entries(files).map(([key, name]) => [key, digests.get(name)]));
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
    const assets = entry.payload.manufacturingModel.assets;
    const digests = await cadArtifactHashes(folder, { inputKind: entry.payload.manufacturingModel.source.format });
    const expected = { original: assets.source?.sha256, step: assets.step?.sha256, result: assets.result?.sha256,
      model: assets.model?.sha256, recognitionFolder: assets.recognitionFolder?.sha256,
      recognitionChecksums: assets.recognitionChecksums?.sha256 };
    if (Object.entries(digests).some(([key, digest]) => expected[key] !== digest)) {
      throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', 'CAD 作业的原始证据或解析产物校验失败。');
    }
  };
}

function serviceError(status, code, message) {
  return new LocalApiError(status, code, message);
}

function runPython(python, directory, inputKind, onStage, environment) {
  return new Promise(resolve => {
    const child = spawn(python, ['-B', worker, directory, inputKind], {
      env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let failure;
    const timeoutMs = environment.CAD_PMI_OCR_WEIGHTS_DIR ? 420_000 : 180_000;
    const timeout = setTimeout(() => { failure = 'TIMEOUT'; child.kill(); }, timeoutMs);
    const output = createInterface({ input: child.stdout });
    output.on('line', line => {
      try {
        const message = JSON.parse(line);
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

export function createLocalCadAnalysis({ directory, store, python = 'python', catiaEnabled, executable, pmiGateway, pmiOcrPython, pmiOcrWeights, pmiOcrWeightsDir, pmiAgentGateway, pmiAgentDefinitionId }) {
  const environment = { ...process.env, ...(pmiOcrPython && { CAD_PMI_OCR_PYTHON: pmiOcrPython }),
    ...(pmiOcrWeightsDir && { CAD_PMI_OCR_WEIGHTS_DIR: pmiOcrWeightsDir }) };
  const externalConverter = createCatpartConverter({ executable });
  const recognize = createPmiRecognition({ gateway: pmiGateway, python, ocrPython: pmiOcrPython, weights: pmiOcrWeights,
    ocrCache: join(directory, 'pmi-ocr-cache') });
  const catpartEnabled = Boolean(catiaEnabled || externalConverter);
  let running;
  let queue = Promise.resolve();

  async function execute(folder, job, inputKind, carry, pmiConfig, canOperate) {
    const advance = name => {
      if (job.status === name) return;
      const time = Date.now();
      job.stages.at(-1).elapsedMs = time - job.stages.at(-1).startedAt;
      job.status = name;
      job.stages.push({ name, startedAt: time });
    };
    let failure;
    try {
      if (inputKind === 'CATPART' && externalConverter) {
        advance('CONVERTING');
        try { await externalConverter(folder, { windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 }); }
        catch { failure = 'CATIA_CONVERSION_FAILED'; }
      }
      if (!failure) failure = await runPython(python, folder, inputKind === 'CATPART' && !externalConverter ? 'CATPART' : 'STEP',
        advance, environment);
      const result = !failure && await readJson(join(folder, 'result.json'));
      if (!failure && !result) failure = 'PARSE_FAILED';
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
      if (!failure) job.artifactHashes = await cadArtifactHashes(folder, job);
    } catch {
      failure = 'PARSE_FAILED';
    }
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

  async function handle({ user, method, jobId, action, data, definitions, pmiConfig, pmiSymbols }) {
    const owner = join(directory, createHash('sha256').update(user.person.id).digest('hex'));
    const currentPath = join(owner, 'current.json');
    if (!jobId && method === 'GET') {
      return { catpartEnabled };
    }
    let folder = null;
    let job = null;
    if (jobId) {
      if (!uuid.test(jobId)) throw serviceError(404, 'CAD_JOB_NOT_FOUND', '解析作业不存在。');
      folder = join(owner, jobId);
      job = running?.folder === folder ? running.job : await readJson(join(folder, 'job.json'));
      if (!job) throw serviceError(404, 'CAD_JOB_NOT_FOUND', '解析作业不存在。');
      if (job.status === 'QUEUED' && running?.folder !== folder) {
        job = { ...job, status: 'FAILED', error: { code: 'INTERRUPTED', message: failureMessages.INTERRUPTED } };
      }
      if (method === 'GET') {
        if (action === 'model' && job.status === 'SUCCEEDED') return readFile(join(folder, 'model.glb'));
        if (!action) {
          const result = job.status === 'SUCCEEDED' ? await readJson(join(folder, 'result.json')) : null;
          return { ...job, result, review: result ? await readJson(join(folder, 'review.json')) : null,
            ...(job.inputKind === 'CATIA_FOLDER' && { recognitionFolder: await readJson(join(folder, 'recognition-folder.json')) }) };
        }
      }
    }

    if (method !== 'POST') throw serviceError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
    if (job && action === 'define-custom-feature') {
      // Only the CAD assistant can dispatch this action for an owned analysis job.
      return review(folder, job, { ...data, operation: 'addCustomPartFeature' }, 'review', user);
    }
    if (job && action === 'save-result') {
      requireCadResultSave(user);
      const { result, current } = await reviewState(folder, job, data);
      const recognition = job.inputKind === 'CATIA_FOLDER' ? await readJson(join(folder, 'recognition-folder.json')) : null;
      const artifactHashes = await cadArtifactHashes(folder, job);
      if (job.artifactHashes && Object.entries(artifactHashes).some(([key, value]) => job.artifactHashes[key] !== value)) {
        throw serviceError(409, 'CAD_ASSET_HASH_MISMATCH', 'CAD 作业证据已变化，请重新解析并核对。');
      }
      return store.transaction(db => saveCadResult(db, user, { ...job, artifactHashes }, result, current, recognition, { draft: data.draft === true }), true);
    }
    if (job && (action === 'review' || action === 'snapshot')) {
      if (action === 'review' && data?.operation === 'confirmAllManufacturing') {
        if (!user.allowedActions.includes('task.operate')) requireAction(user, CAD_FEATURE_CONFIRM_ALL);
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
    if (job && action !== 'retry') throw serviceError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
    if (running) throw serviceError(409, 'CAD_BUSY', 'CAD 服务正在解析文件，请稍后重试。');
    const inputFolder = !job && (data?.has?.('folderName') || data?.has?.('folderFiles')) ? await readRecognitionFolder(data) : null;
    const folderMode = Boolean(inputFolder || job?.inputKind === 'CATIA_FOLDER');
    const file = !job && !folderMode && data?.get?.('file');
    const name = job?.fileName ?? inputFolder?.name ?? (typeof file?.name === 'string' ? basename(file.name) : '');
    const kind = extname(name).toLowerCase();
    const bytes = job?.fileSize ?? inputFolder?.size ?? file?.size;
    if ((!folderMode && !['.catpart', '.step', '.stp'].includes(kind)) || !bytes || bytes > maxCadBytes) {
      throw serviceError(422, 'CAD_INVALID_UPLOAD', '请选择不超过 24 MB 的 CATPart 或 STEP 单零件。');
    }
    const id = randomUUID();
    const destination = join(owner, id);
    const inputKind = folderMode ? 'CATIA_FOLDER' : kind === '.catpart' ? 'CATPART' : 'STEP';
    const sourceName = inputKind === 'CATPART' ? 'source.CATPart' : 'input.step';
    const next = { jobId: id, fileName: name, fileSize: bytes, inputKind, status: 'QUEUED',
      ...(job && { analysisLineageId: job.analysisLineageId ?? job.jobId }),
      stages: [{ name: 'QUEUED', startedAt: Date.now() }] };
    let carry;
    if (job) {
      const previousReview = await readJson(join(folder, 'review.json'));
      const features = previousReview?.features.filter(isPartFeature) ?? [];
      if (job.status === 'SUCCEEDED' && features.length) {
        const previous = await readJson(join(folder, 'result.json'));
        if (previous) carry = { features, evidence: partFaceEvidence(features, previous.geometry) };
      } else if (job.status !== 'SUCCEEDED') {
        carry = await readJson(join(folder, 'part-features.json'));
      }
    }
    if (kind === '.catpart' && !catpartEnabled && !carry) {
      throw serviceError(503, 'CATIA_UNAVAILABLE', '服务端尚未配置 PyCATIA / CATIA V5 或独立转换器。');
    }
    await mkdir(destination, { recursive: true });
    if (job) {
      await copyFile(join(folder, sourceName), join(destination, sourceName));
      if (folderMode) {
        await copyFile(join(folder, 'recognition-folder.json'), join(destination, 'recognition-folder.json'));
        const pack = await readJson(join(folder, 'recognition-folder.json'));
        if (pack?.checksums) {
          const original = join(destination, 'recognition-original');
          await mkdir(original);
          const files = Object.keys(pack.checksums).filter(name => recognitionFolderFiles.includes(name));
          await Promise.all([...files, recognitionChecksumFile].map(name =>
            copyFile(join(folder, 'recognition-original', name), join(original, name))));
        }
      }
      if (carry) {
        // Reuse the same STEP conversion so job-local face IDs stay tied to the original topology.
        if (inputKind === 'CATPART') await copyFile(join(folder, 'input.step'), join(destination, 'input.step'));
        await saveJson(join(destination, 'part-features.json'), carry);
      }
    } else {
      await writeFile(join(destination, sourceName), inputFolder?.step ?? new Uint8Array(await file.arrayBuffer()), { flag: 'wx' });
      if (inputFolder) {
        const original = join(destination, 'recognition-original');
        await mkdir(original);
        await Promise.all(inputFolder.files.map(([name, bytes]) => writeFile(join(original, name), bytes, { flag: 'wx' })));
        await saveJson(join(destination, 'recognition-folder.json'), inputFolder.summary);
      }
    }
    await saveJson(join(destination, 'feature-definitions.json'), { definitions });
    if (environment.CAD_PMI_OCR_WEIGHTS_DIR) await saveJson(join(destination, 'pmi-symbol-library.json'), pmiSymbols);
    await saveJson(join(destination, 'job.json'), next);
    const previousId = job?.status === 'SUCCEEDED' ? job.jobId : null;
    await saveJson(currentPath, previousId ? { jobId: previousId, reparseJobId: id } : { jobId: id });
    running = { folder: destination, job: next };
    void execute(destination, next, carry && inputKind === 'CATPART' ? 'STEP' : inputKind, carry, pmiConfig, user.allowedActions.includes('task.operate'))
      .then(completed => previousId && saveJson(currentPath, { jobId: completed.status === 'SUCCEEDED' ? id : previousId }))
      .catch(error => console.error('CAD analysis failed to save job:', error.code))
      .finally(() => { running = null; });
    return next;
  }

  return async args => {
    const { user, definitions, pmiConfig, pmiSymbols } = await store.transaction(db => ({
      user: localIdentity(db, args.role), definitions: enabledFeatureSettings(db), pmiConfig: pmiAgentConfig(db.settings),
      ...(args.method === 'POST' && environment.CAD_PMI_OCR_WEIGHTS_DIR && { pmiSymbols: pmiSymbolLibrary(db.settings) }),
    }));
    requireAction(user, 'task.read');
    if (args.jobId === 'current' && args.method === 'GET' && !args.action) {
      const owner = join(directory, createHash('sha256').update(user.person.id).digest('hex'));
      const saved = await readJson(join(owner, 'current.json'));
      if (!saved) return null;
      if (!saved.reparseJobId) return handle({ ...args, user, jobId: saved.jobId });
      const reparse = await handle({ ...args, user, jobId: saved.reparseJobId });
      if (reparse.status === 'SUCCEEDED') return reparse;
      const previous = await handle({ ...args, user, jobId: saved.jobId });
      return reparse.status === 'FAILED' ? previous : { ...previous, reparseJob: reparse };
    }
    const run = () => handle({ ...args, user, definitions, pmiConfig, pmiSymbols });
    return args.method === 'GET' ? run() : transact(run);
  };
}

async function reviewState(folder, job, input) {
  if (job.status !== 'SUCCEEDED') throw serviceError(409, 'CAD_NOT_READY', '解析完成后才能审核。');
  const result = await readJson(join(folder, 'result.json'));
  const current = await readJson(join(folder, 'review.json')) ?? { revision: 0, features: result.features, ignored: [] };
  if (input?.expectedRevision !== current.revision) throw serviceError(409, 'CAD_REVIEW_CONFLICT', '审核结果已更新，请刷新后重试。');
  return { result, current };
}

async function review(folder, job, input, action, user) {
  const { result, current } = await reviewState(folder, job, input);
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
  if (operation === 'reviewManufacturingRequirement') {
    requireAction(user, 'task.operate');
    const recognition = job.inputKind === 'CATIA_FOLDER' ? await readJson(join(folder, 'recognition-folder.json')) : null;
    const next = reviewManufacturingRequirement(result, current, user, input, recognition, job.jobId);
    await saveJson(join(folder, 'review.json'), next);
    return next;
  }
  const invalid = () => serviceError(422, 'CAD_INVALID_REVIEW', '审核数据无效，请检查面号、特征类型或必填依据。');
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
    if (operation === 'edit' && (!featureTypes.has(type) || !reason)) throw invalid();
    if (operation === 'reject' && !reason) throw invalid();
    const marked = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
    const resetCombination = type !== existing.type && (existing.definition || existing.faceRoles)
      ? { definition: undefined, faceRoles: undefined, roleBindingSource: undefined, parameters: {} } : {};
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
