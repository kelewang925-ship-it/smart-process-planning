import { createHash, randomUUID } from 'node:crypto';
import { parse } from 'acorn';
import { validateRecognitionSource } from '../../../backend/cad-analysis/recognition-worker/source-validation.mjs';
import { LocalApiError, requireAction } from './demoTransport.js';
import { localIdentity } from './localAccounts.js';
import { featureSettings } from './localFeatureLibrary.js';
import { featureDefinitions, referenceFeatureDefinitions } from './cad/featureDefinitions.js';
import { pendingConflictSamples } from './cad/featureTrialEvidence.js';

const area = 'feature-governance';
const codes = /^[A-Z][A-Z0-9_]{0,79}$/;
const keys = /^[a-zA-Z][a-zA-Z0-9_]{0,79}$/;
const usableKey = value => typeof value === 'string' && keys.test(value)
  && !['constructor', 'prototype', 'toJSON'].includes(value);
const legacyCodes = new Set([...featureDefinitions, ...referenceFeatureDefinitions].map(row => row.code));
const modes = ['AUTO', 'MANUAL_REFERENCE', 'EVIDENCE_REQUIRED'];
const now = () => new Date().toISOString();
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const fingerprint = value => digest(JSON.stringify(value));
const blank = () => ({ drafts: [], versions: [], releases: {}, reviews: [], samples: [], tests: [], acceptances: [], audit: [] });
const stateOf = db => db[area] ?? blank();
const error = (status, code, message) => new LocalApiError(status, code, message);
const invalid = message => error(422, 'FEATURE_INVALID', message);
const conflict = message => error(409, 'FEATURE_CONFLICT', message);
function requireResolvedTrials(state, draft, test) {
  if (pendingConflictSamples(state.tests, draft).size) {
    throw conflict('仍有历史样件的面归属待复核，请在当前修订中重新测试相关样件。');
  }
  if (!draft.assistantOrigin) return;
  const selection = state.tests.findLast(row => row.draftId === draft.id && row.kind === 'SELECTION'
    && row.revision === draft.revision);
  if (selection?.status !== 'PASSED' || selection.snapshotHash !== test.snapshotHash ||
      selection.runtimeId !== test.runtimeId || selection.candidateVersion !== test.candidateVersion ||
      selection.dependenciesHash !== test.dependenciesHash) {
    throw conflict('请先通过当前修订的原模型选面试运行。');
  }
}
const unavailable = () => error(503, 'FEATURE_RUNTIME_UNAVAILABLE', '未配置本地容器试运行或对应 CAD 作业。');
function jsonSafe(value, depth = 0) {
  if (depth > 12) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 1024 && value.every(item => jsonSafe(item, depth + 1));
  return object(value) && Object.entries(value).every(([key, item]) =>
    !['__proto__', 'constructor', 'prototype'].includes(key) && jsonSafe(item, depth + 1));
}

function text(value, label, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw invalid(label);
  return value.trim();
}

function find(rows, id) {
  const row = rows.find(value => value.id === id);
  if (!row) throw error(404, 'FEATURE_NOT_FOUND', '未找到加工特征治理记录。');
  return row;
}

function snapshot(input) {
  if (!object(input) || typeof input.code !== 'string' || !codes.test(input.code)
      || typeof input.type !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(input.type)
      || (!modes.includes(input.recognitionMode))) throw invalid('请填写有效的编码、类型和识别方式。');
  const source = input.algorithm?.source;
  const family = typeof input.family === 'string' ? input.family.slice(0, 80).trim() : '';
  const config = input.config ?? {};
  const execution = input.execution ?? {};
  const ownership = input.ownership ?? {};
  if (!object(config) || !jsonSafe(config) || !object(execution) || !object(ownership) ||
      JSON.stringify({ config, execution, ownership }).length > 24_000) throw invalid('配置和执行规则须为有限 JSON 对象。');
  if (!Array.isArray(input.roles) || input.roles.length > 32 || !Array.isArray(input.outputs) || input.outputs.length > 32) {
    throw invalid('角色和输出须为不超过 32 项的数组。');
  }
  const roles = input.roles.map(role => {
    if (!object(role) || !usableKey(role.key) || !Array.isArray(role.acceptedKinds) || !role.acceptedKinds.length ||
        role.acceptedKinds.length > 16 || !role.acceptedKinds.every(usableKey) ||
        !Number.isInteger(role.minCount) || !Number.isInteger(role.maxCount) ||
        role.minCount < 0 || role.maxCount < role.minCount || role.maxCount > 128 ||
        !['PRIMARY', 'SUPPORT', 'CHILD_REFERENCE'].includes(role.ownership)) throw invalid('几何角色格式或数量范围不正确。');
    return { key: role.key, label: text(role.label ?? role.key, '请填写角色名。'), acceptedKinds: [...new Set(role.acceptedKinds)],
      minCount: role.minCount, maxCount: role.maxCount, ownership: role.ownership };
  });
  const outputs = input.outputs.map(output => {
    if (!object(output) || !usableKey(output.key) ||
        !['number', 'number[]', 'string', 'string[]', 'boolean', 'vector3', 'vector3[]', 'featureId', 'featureId[]'].includes(output.type) ||
        typeof (output.required ?? false) !== 'boolean' || typeof (output.nullable ?? false) !== 'boolean') {
      throw invalid('输出参数的名称或数据类型不正确。');
    }
    return { key: output.key, label: text(output.label ?? output.key, '请填写输出参数名称。'), type: output.type,
      unit: typeof output.unit === 'string' ? output.unit.slice(0, 24) : '', required: output.required === true, nullable: output.nullable === true };
  });
  for (const fields of [roles, outputs]) {
    if (new Set(fields.map(row => row.key)).size !== fields.length) throw invalid('角色和输出键不得重复。');
  }
  const dependencies = execution.dependencies ?? [];
  const excludes = ownership.excludes ?? [];
  if (!Array.isArray(dependencies) || dependencies.length > 32 || !Array.isArray(excludes) || excludes.length > 32 ||
      !excludes.every(code => typeof code === 'string' && codes.test(code) && code !== input.code) ||
      (execution.priority != null && !Number.isInteger(execution.priority)) ||
      (execution.requiresMainAxis != null && typeof execution.requiresMainAxis !== 'boolean') ||
      !['SPECIALIZED', 'BASE', 'RESIDUAL', 'COMPOSITE'].includes(execution.stage ?? 'BASE')) throw invalid('执行及冲突规则无效。');
  if (dependencies.some(dep => !object(dep) || typeof dep.code !== 'string' || !codes.test(dep.code) || dep.code === input.code ||
      (dep.optional != null && typeof dep.optional !== 'boolean') ||
      !['javascript', 'legacy'].includes(dep.implementation ?? 'javascript') ||
      (dep.version != null && (!Number.isInteger(dep.version) || dep.version < 1 || dep.implementation === 'legacy'))) ||
      new Set(dependencies.map(dep => dep.code)).size !== dependencies.length) throw invalid('依赖声明无效或重复。');
  if (input.recognitionMode === 'AUTO' &&
      (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > 64 * 1024)) throw invalid('请输入不超过 64 KiB 的 JavaScript 源码。');
  return { code: input.code, type: input.type, name: text(input.name, '请填写特征名称。', 80), family,
    recognitionMode: input.recognitionMode, roles, outputs, config: structuredClone(config),
    execution: { stage: execution.stage ?? 'BASE', priority: execution.priority ?? 0, requiresMainAxis: execution.requiresMainAxis ?? false,
      dependencies: dependencies.map(({ code, optional, implementation, version }) => ({ code, optional: optional ?? false,
        implementation: implementation ?? 'javascript', ...(version != null && { version }) })) },
    ownership: { excludes: [...new Set(excludes)] },
    ...(input.recognitionMode === 'AUTO' && { algorithm: { language: 'javascript', entry: 'recognize',
      geometryApiVersion: '1.0', source, sourceHash: digest(source) } }) };
}

function validateSource(definition) {
  if (definition.recognitionMode !== 'AUTO') return;
  try {
    if (validateRecognitionSource(parse, definition.algorithm.source)) return;
  } catch (cause) {
    throw invalid(`JavaScript 语法检查未通过（第 ${cause.loc?.line ?? '?'} 行）。`);
  }
  throw invalid('脚本须声明唯一的 recognize 入口，并使用受控语法和能力。');
}

export function validateFeatureProposal(input) {
  const definition = snapshot(input);
  validateSource(definition);
  if (!validAssistantSource(definition)) throw invalid('算法及配置不可引用样件文件名或面号。');
  return definition;
}

function validAssistantSource(definition) {
  return !/S\d+-[FE]\d+|\.(?:step|stp|catpart)\b/i.test(definition.algorithm?.source + JSON.stringify(definition.config));
}

const releaseOf = (state, code) => Object.hasOwn(state.releases, code) ? state.releases[code] : null;
const active = (state, row) => releaseOf(state, row.code)?.version === row.version && releaseOf(state, row.code).enabled;
const engineDefinition = (row, status) => ({ ...row.definition, version: row.version, enabled: true, status,
  ...(row.runtimeId && { runtimeId: row.runtimeId }), ...(row.migration && { migration: row.migration }) });
export const activeFeaturePlan = db => stateOf(db).versions.filter(row => active(stateOf(db), row)
  && row.definition.recognitionMode === 'AUTO').map(row => engineDefinition(row, 'PUBLISHED'));

function checkDependencies(plan) {
  if (plan.length > 32) throw conflict('本地识别计划最多启用 32 条动态算法。');
  const byCode = new Map(plan.map(row => [row.code, row]));
  if (plan.some(row => row.ownership.excludes.some(code => byCode.has(code) || legacyCodes.has(code)))) {
    throw conflict('排除其他已启用算法需要跨定义回归证据，当前发布计划不允许该覆盖。');
  }
  for (const row of plan) {
    if (!row.migration?.cutover) continue;
    const consumers = plan.filter(other => other.code !== row.code && other.execution.dependencies
      .some(dep => dep.implementation === 'legacy' && dep.code === row.code));
    if (consumers.length) {
      throw conflict(`${row.code} 切换后将停用原兼容识别器，${consumers.map(other => other.code).join('、')} `
        + '仍以兼容结果作为输入，请先迁移这些消费方或改为算法依赖。');
    }
  }
  const pending = new Set();
  const done = new Set();
  function visit(row) {
    if (done.has(row.code)) return;
    if (pending.has(row.code)) throw conflict('识别依赖存在循环。');
    pending.add(row.code);
    for (const dep of row.execution.dependencies) {
      if (dep.implementation === 'legacy') {
        if (!legacyCodes.has(dep.code)) throw conflict('兼容依赖不是仓库内已登记的旧识别器。');
      } else {
        const target = byCode.get(dep.code);
        if ((!target || dep.version && target.version !== dep.version) && !dep.optional) throw conflict('必需算法依赖或版本不可用。');
        if (target && (!dep.version || target.version === dep.version)) visit(target);
      }
    }
    pending.delete(row.code);
    done.add(row.code);
  }
  plan.forEach(visit);
}

const audit = (state, action, user, data) => state.audit.push({ action, by: user.person.id, at: now(), ...data });
const activeVersion = (state, code) => releaseOf(state, code)?.version ?? null;
function expectedRevision(row, data) {
  if (data.expectedRevision !== row.revision) throw conflict('记录已更新，请刷新后重试。');
}

function matchPayload(rows) {
  return rows.map(value => ({
    faceRoles: Object.fromEntries(Object.entries(value.faceRoles).filter(([, ids]) => ids.length)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, ids]) => [key, [...ids].sort()])),
    parameters: Object.fromEntries(Object.entries(value.parameters).sort(([a], [b]) => a.localeCompare(b))),
  })).sort((a, b) => JSON.stringify(a.faceRoles).localeCompare(JSON.stringify(b.faceRoles)));
}

function matchValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(1e-5, 1e-8 * Math.max(Math.abs(a), Math.abs(b)));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => matchValue(item, b[i]));
  if (object(a) && object(b)) return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && matchValue(a[key], b[key]));
  return a === b;
}

const canReadSample = (sample, user, draft) => sample.ownerId === user.person.id || user.allowedActions.includes('feature.review')
  || (draft && sample.assignedDraftId === draft.id && draft.ownerId === user.person.id);

function reviewedSamples(state, draft, sampleIds, user) {
  if (!Array.isArray(sampleIds) || sampleIds.length < 1 || sampleIds.length > 12 ||
      new Set(sampleIds).size !== sampleIds.length) throw invalid('请选择 1 到 12 个互异样件。');
  return sampleIds.map(id => {
    const sample = find(state.samples, id);
    if (!canReadSample(sample, user, draft)) throw error(403, 'FORBIDDEN', '当前账号没有访问该样件的权限。');
    if (sample.code !== draft.definition.code) throw invalid('样件属于其他特征。');
    return sample;
  });
}

export function createFeatureGovernance({ store, resolveSample, readShadowSource, runTest, runAcceptance, runtimeId, schema }) {
  const running = new Set();
  const accepting = new Set();

  async function completeTest(test, samples, plan) {
    const results = [];
    for (const sample of samples) {
      try {
        const report = await runTest(sample, plan, test.code, { migrationPreview: test.kind === 'MIGRATION' });
        const actual = matchPayload(report.features.filter(row => row.definition.code === test.code));
        const execution = report.executions.find(row => row.code === test.code);
        results.push({ sampleId: sample.id, polarity: sample.polarity, expected: sample.expected, actual, execution,
          planHash: report.planHash, snapshotId: report.snapshotId, worker: report.worker,
          reviewRequired: Boolean(report.reviewRequired),
          conflictCount: (report.conflicts ?? []).filter(row => row.code === test.code && row.status === 'REQUIRE_REVIEW').length,
          passed: report.modelHash === sample.modelHash && !report.reviewRequired &&
            report.worker?.endsWith('/' + test.runtimeId) &&
            ['SUCCESS', 'NO_MATCH'].includes(execution?.status) && (test.kind === 'SELECTION'
              ? actual.some(row => matchValue(sample.expected[0].faceRoles, row.faceRoles))
              : matchValue(sample.expected, actual)) });
      } catch (cause) {
        results.push({ sampleId: sample.id, polarity: sample.polarity, passed: false,
          error: cause instanceof LocalApiError ? cause.code : 'FEATURE_TEST_FAILED' });
      }
    }
    try {
      await store.transaction(db => {
        const state = stateOf(db);
        const record = find(state.tests, test.id);
        const draft = find(state.drafts, test.draftId);
        record.status = results.every(row => row.passed) ? 'PASSED' : 'FAILED';
        record.results = results;
        record.completedAt = now();
        if (test.kind !== 'MIGRATION' && draft.revision === test.revision && ['VALIDATED', 'TESTED'].includes(draft.status) && record.status === 'PASSED'
          && new Set(samples.map(row => row.polarity)).size === 2 && new Set(samples.map(row => row.modelHash)).size >= 2) {
          draft.status = 'TESTED';
          draft.testId = record.id;
        }
      }, true);
    } finally {
      running.delete(test.id);
    }
  }

  async function acceptanceSamples(state, draft, data, user) {
    if (Array.isArray(data.jobIds) && data.jobIds.length) {
      if (!resolveSample) throw unavailable();
      if (data.jobIds.length > 8 || new Set(data.jobIds).size !== data.jobIds.length) {
        throw invalid('请选择不超过 8 个互不相同的已解析作业。');
      }
      requireAction(user, 'task.read');
      return Promise.all(data.jobIds.map(async jobId => {
        const evidence = await resolveSample(user.person.id, jobId);
        return { id: jobId, jobId, ownerId: user.person.id,
          modelHash: evidence.modelHash, settingsHash: evidence.settingsHash };
      }));
    }
    return reviewedSamples(state, draft, data.sampleIds, user);
  }

  async function completeAcceptance(record, draft, samples, plan) {
    const results = [];
    for (const sample of samples) {
      try {
        const report = await runAcceptance(sample, plan, draft.definition.code);
        results.push({ sampleId: sample.id, jobId: sample.jobId, modelHash: sample.modelHash,
          passed: report.passed === true && report.code === draft.definition.code && report.runtimeId === runtimeId,
          checks: report.checks, candidateDifference: report.candidateDifference,
          otherCodeChanges: report.otherCodeChanges, legacyCandidateCount: report.legacyCandidateCount,
          cutoverCandidateCount: report.cutoverCandidateCount, performance: report.performance });
      } catch (cause) {
        results.push({ sampleId: sample.id, jobId: sample.jobId, modelHash: sample.modelHash, passed: false,
          error: cause instanceof LocalApiError ? cause.code : 'FEATURE_ACCEPTANCE_FAILED' });
      }
    }
    try {
      await store.transaction(db => {
        const state = stateOf(db);
        const target = find(state.acceptances, record.id);
        const owner = find(state.drafts, record.draftId);
        target.status = results.every(row => row.passed) ? 'PASSED' : 'FAILED';
        target.results = results;
        target.completedAt = now();
        if (target.status === 'PASSED' && owner.revision === target.revision
          && owner.validationHash === target.snapshotHash) {
          owner.status = 'MIGRATION_ACCEPTED';
          owner.acceptanceId = target.id;
        }
      }, true);
    } finally {
      accepting.delete(record.id);
    }
  }

  return async ({ method, path, role, data = {}, assistantOrigin }) => {
    const [, resource, id, action] = path.split('/').filter(Boolean);
    let deferred;
    const response = await store.transaction(async db => {
      const user = localIdentity(db, role);
      requireAction(user, 'master-data.read');
      const state = stateOf(db);
      const writable = method !== 'GET';
      if (writable) { state.acceptances ??= []; db[area] = state; }
      const edit = origin => requireAction(user, origin ? 'task.operate' : 'master-data.write');
      const own = draft => {
        if (draft.ownerId !== user.person.id) throw error(403, 'FORBIDDEN', '仅草稿所有人可以编辑和提交。');
      };
      const planFor = (definition, version, status, migration = null, dependencyShape = status) => {
        const activePlan = activeFeaturePlan(db).filter(row => row.code !== definition.code);
        if (definition.recognitionMode !== 'AUTO') return activePlan;
        // 验收要模拟「候选已发布」的正式计划，因此状态取 PUBLISHED；但依赖形状仍按草稿处理：
        // 尚未发布的兼容编码必须降级为 legacy 依赖，运行时才会从旧识别器结果取值。
        if (dependencyShape === 'DRAFT' && legacyCodes.has(definition.code)) {
          const dependencies = definition.execution.dependencies.map(dep =>
            dep.version == null && dep.implementation === 'javascript' && legacyCodes.has(dep.code)
              && !activePlan.some(row => row.code === dep.code) ? { ...dep, implementation: 'legacy' } : dep);
          definition = { ...definition, execution: { ...definition.execution, dependencies } };
        }
        return [...activePlan, engineDefinition({ definition, version, migration }, status)];
      };
      const workingDraft = code => state.drafts.find(row => row.ownerId === user.person.id && row.definition.code === code
        && !['REJECTED', 'PUBLISHED'].includes(row.status));
      const currentScript = code => state.versions.find(row => row.code === code && row.version === activeVersion(state, code));
      if (method === 'GET' && resource === 'scripts' && codes.test(id ?? '') && !action) {
        const current = currentScript(id);
        const draft = workingDraft(id);
        const seed = !current && !draft && legacyCodes.has(id) ? (await readShadowSource?.(id))?.definition : null;
        const settings = seed && featureSettings(db)[id];
        const template = seed && settings ? {
          ...seed, name: settings.name, family: settings.family,
          config: { ...seed.config, ...Object.fromEntries(settings.basicInfo.map(({ key, value }) => [key, value])) },
        } : seed;
        return { code: id, draft: draft ?? null, definition: draft?.definition ?? current?.definition ?? template ?? null,
          currentHash: current?.snapshotHash ?? null, status: draft?.status ?? (current
            ? releaseOf(state, id).enabled ? 'PUBLISHED' : 'DISABLED' : template ? 'TEMPLATE' : null) };
      }
      if (method === 'GET') {
        if (resource === 'schema' && !id) return schema?.() ?? {};
        if (resource === 'shadow-source' && codes.test(id ?? '') && !action) {
          return { code: id, shadow: legacyCodes.has(id) ? await readShadowSource?.(id) ?? null : null };
        }
        if (resource) throw error(404, 'FEATURE_NOT_FOUND', '未找到加工特征治理接口。');
        const reviewer = user.allowedActions.includes('feature.review');
        const drafts = state.drafts.filter(row => reviewer || row.ownerId === user.person.id);
        const visibleDrafts = new Set(drafts.map(row => row.id));
        return { drafts, versions: state.versions.map(row => ({ ...row, active: Boolean(active(state, row)) })), releases: state.releases,
          reviews: state.reviews.filter(row => visibleDrafts.has(row.draftId)),
          samples: state.samples.filter(sample => canReadSample(sample, user, drafts.find(row => row.id === sample.assignedDraftId))),
          acceptances: (state.acceptances ?? []).filter(row => visibleDrafts.has(row.draftId))
            .map(row => ({ ...row, status: row.status === 'RUNNING' && !accepting.has(row.id) ? 'INTERRUPTED' : row.status })),
          tests: state.tests.filter(row => visibleDrafts.has(row.draftId)).map(row => ({
            ...row, status: row.status === 'RUNNING' && !running.has(row.id) ? 'INTERRUPTED' : row.status,
          })) };
      }
      const codeEdit = resource === 'scripts' && codes.test(id ?? '') && !action;
      if (method === 'POST' && ((resource === 'drafts' && !id) || codeEdit)) {
        if (codeEdit) requireAction(user, 'master-data.write');
        edit(assistantOrigin);
        if (assistantOrigin && assistantOrigin.ownerId !== user.person.id) throw error(403, 'FORBIDDEN', '选面草稿的账号上下文已变化。');
        const definition = assistantOrigin ? validateFeatureProposal(data.definition) : snapshot(data.definition);
        if (codeEdit && definition.code !== id) throw invalid('特征编码应与所选脚本一致。');
        const migrationPreview = legacyCodes.has(definition.code);
        if (codeEdit && !migrationPreview && !currentScript(id)) throw conflict('请先登记该特征。');
        if (migrationPreview && (!codeEdit || !(await readShadowSource?.(id))?.definition || definition.recognitionMode !== 'AUTO')) {
          throw conflict('既有兼容编码须通过已登记的迁移脚本入口维护。');
        }
        const baseVersion = activeVersion(state, definition.code);
        if (codeEdit ? (data.currentHash ?? null) !== (currentScript(id)?.snapshotHash ?? null)
          : (data.baseVersion ?? null) !== baseVersion) throw conflict('当前识别脚本已更新，请重新打开草稿。');
        const duplicate = workingDraft(definition.code);
        if (duplicate) throw conflict('该编码已有本人的在办草稿。');
        const draft = { id: randomUUID(), revision: 1, version: 1, baseVersion, status: 'DRAFT',
          ownerId: user.person.id, definition, updatedAt: now(),
          ...(assistantOrigin && { assistantOrigin }), ...(migrationPreview && { migrationPreview }) };
        state.drafts.push(draft);
        audit(state, 'CREATE', user, { draftId: draft.id });
        return draft;
      }
      if (resource === 'drafts' && id) {
        const draft = find(state.drafts, id);
        if (draft.assistantOrigin && !role) throw error(403, 'FORBIDDEN', '请先选择选面草稿所属的操作账号。');
        edit(draft.assistantOrigin);
        own(draft);
        expectedRevision(draft, data);
        if (draft.assistantOrigin && method === 'POST' && action === 'submit' && ['SUBMITTED', 'PUBLISHED'].includes(draft.status)) {
          const previous = state.reviews.find(row => row.draftId === draft.id && row.revision === draft.revision);
          if (previous && typeof data.note === 'string' && previous.submissionNote === data.note.trim()) return previous;
        }
        if (['SUBMITTED', 'PUBLISHED'].includes(draft.status)) throw conflict('该修订已经锁定。');
        if (method === 'PATCH' && !action) {
          const definition = snapshot(data.definition);
          if (definition.code !== draft.definition.code) throw invalid('保存后的特征编码不可修改。');
          if (draft.migrationPreview && definition.recognitionMode !== 'AUTO') throw invalid('迁移脚本须保留自动识别方式。');
          if (draft.assistantOrigin && (definition.recognitionMode !== 'AUTO' || !validAssistantSource(definition))) {
            throw invalid('选面草稿须保留自动识别方式，算法与配置不可引用样件文件名或面号。');
          }
          Object.assign(draft, { definition, status: 'DRAFT', revision: draft.revision + 1,
            validationHash: null, testId: null, updatedAt: now() });
          audit(state, 'EDIT', user, { draftId: id, revision: draft.revision });
          return draft;
        }
        if (method === 'POST' && action === 'validate') {
          if (draft.status === 'REJECTED') throw conflict('请先修改被驳回的草稿。');
          validateSource(draft.definition);
          checkDependencies(planFor(draft.definition, Math.max(0, ...state.versions.filter(row =>
            row.code === draft.definition.code).map(row => row.version)) + 1, 'DRAFT'));
          draft.validationHash = fingerprint(draft.definition);
          if (draft.status !== 'TESTED') draft.status = 'VALIDATED';
          return draft;
        }
        if (method === 'POST' && ['tests', 'selection-test'].includes(action)) {
          if (!runTest || !runtimeId) throw unavailable();
          if (draft.definition.recognitionMode !== 'AUTO' || !['VALIDATED', 'TESTED'].includes(draft.status)) {
            throw conflict('自动算法须完成静态校验后运行。');
          }
          if (running.size >= 1) throw error(429, 'FEATURE_TEST_BUSY', '已有一个回归作业运行中。');
          const selection = action === 'selection-test';
          let samples;
          if (selection) {
            const origin = draft.assistantOrigin;
            if (!origin || !resolveSample) throw conflict('该草稿没有可试运行的原始三维选面。');
            requireAction(user, 'task.read');
            const evidence = await resolveSample(user.person.id, origin.jobId);
            if (evidence.modelHash !== origin.modelHash || evidence.resultHash !== origin.resultHash ||
                origin.faceIds.some(face => !evidence.faceIds.includes(face))) throw conflict('选面来源模型已变化。');
            samples = [{ id: origin.jobId, jobId: origin.jobId, ownerId: user.person.id, modelHash: evidence.modelHash,
              settingsHash: evidence.settingsHash, polarity: 'SELECTION', expected: matchPayload([{ faceRoles: origin.faceRoles, parameters: {} }]) }];
          } else {
            samples = reviewedSamples(state, draft, data.sampleIds, user);
          }
          const plan = planFor(draft.definition, Math.max(0, ...state.versions.filter(row =>
            row.code === draft.definition.code).map(row => row.version)) + 1, 'DRAFT');
          checkDependencies(plan);
          const record = { id: randomUUID(), code: draft.definition.code, draftId: id, revision: draft.revision,
            ...(selection && { kind: 'SELECTION' }),
            ...(draft.migrationPreview && { kind: 'MIGRATION' }),
            candidateVersion: plan.find(row => row.code === draft.definition.code).version,
            runtimeId,
            snapshotHash: fingerprint(draft.definition), dependenciesHash: fingerprint(plan.filter(row => row.code !== draft.definition.code)),
            sampleIds: samples.map(row => row.id), status: 'RUNNING', results: [], createdAt: now() };
          state.tests.push(record);
          if (!selection) {
            draft.status = 'VALIDATED';
            draft.testId = null;
          }
          deferred = { record, samples, plan };
          return record;
        }
        if (method === 'POST' && action === 'submit') {
          if (draft.migrationPreview) {
            const acceptance = (state.acceptances ?? []).find(row => row.id === draft.acceptanceId);
            if (draft.status !== 'MIGRATION_ACCEPTED' || !acceptance || acceptance.status !== 'PASSED'
              || acceptance.revision !== draft.revision || acceptance.snapshotHash !== draft.validationHash
              || acceptance.runtimeId !== runtimeId) {
              throw conflict('既有编码须完成当前修订的切换验收后才能提交正式切换。');
            }
          }
          const automatic = draft.definition.recognitionMode === 'AUTO';
          if (draft.baseVersion !== activeVersion(state, draft.definition.code)) throw conflict('正式基准已变化，请重新创建修订。');
          const expectedStatus = draft.migrationPreview ? 'MIGRATION_ACCEPTED'
            : automatic ? 'TESTED' : 'VALIDATED';
          if (draft.validationHash !== fingerprint(draft.definition) || draft.status !== expectedStatus) {
            throw conflict('请先完成当前修订的校验及所需的正反例回归。');
          }
          if (automatic && !draft.migrationPreview) {
            const test = find(state.tests, draft.testId);
            if (test.status !== 'PASSED' || test.revision !== draft.revision || test.snapshotHash !== draft.validationHash ||
              test.runtimeId !== runtimeId ||
              test.dependenciesHash !== fingerprint(activeFeaturePlan(db).filter(row => row.code !== draft.definition.code))) {
              throw conflict('测试证据或依赖版本已过期，请重新运行。');
            }
            requireResolvedTrials(state, draft, test);
          }
          const review = { id: randomUUID(), draftId: id, revision: draft.revision, snapshotHash: draft.validationHash,
            testId: draft.testId ?? null, status: 'SUBMITTED', submittedBy: user.person.id, submittedAt: now(),
            ...(draft.assistantOrigin && { submissionNote: text(data.note, '请填写选面算法提交说明。', 1000) }) };
          draft.status = 'SUBMITTED';
          state.reviews.push(review);
          audit(state, 'SUBMIT', user, { reviewId: review.id });
          return review;
        }
      }
      if (method === 'POST' && resource === 'acceptances' && !id) {
        requireAction(user, 'master-data.write');
        if (!runAcceptance || !runtimeId) throw unavailable();
        const draft = find(state.drafts, data.draftId);
        if (draft.ownerId !== user.person.id && !user.allowedActions.includes('feature.review')) {
          throw error(403, 'FORBIDDEN', '仅草稿所有人或审核人可以发起切换验收。');
        }
        expectedRevision(draft, data);
        if (!draft.migrationPreview || !legacyCodes.has(draft.definition.code)) {
          throw conflict('只有既有编码的迁移草稿需要切换验收。');
        }
        if (draft.definition.recognitionMode !== 'AUTO') throw invalid('迁移草稿须保留自动识别方式。');
        if (draft.validationHash !== fingerprint(draft.definition)
          || !['VALIDATED', 'TESTED', 'MIGRATION_ACCEPTED'].includes(draft.status)) {
          throw conflict('请先校验当前修订再发起切换验收。');
        }
        if (accepting.size >= 1) throw error(429, 'FEATURE_ACCEPTANCE_BUSY', '已有一个切换验收作业运行中。');
        // 只有真正在跑的作业和已通过的记录才阻挡重发；进程中断留下的 RUNNING 记录必须放行，
        // 否则同一修订再也无法重新验收（GET 已把这类记录显示为 INTERRUPTED）。
        if ((state.acceptances ?? []).some(row => row.draftId === draft.id && row.revision === draft.revision
          && (row.status === 'PASSED' || row.status === 'RUNNING' && accepting.has(row.id)))) {
          throw conflict('当前修订已有进行中或已通过的切换验收。');
        }
        const samples = await acceptanceSamples(state, draft, data, user);
        if (samples.length < 2 || new Set(samples.map(row => row.modelHash)).size < 2) {
          throw invalid('切换验收至少需要两个不同模型的已解析作业。');
        }
        const version = Math.max(0, ...state.versions.filter(row => row.code === draft.definition.code).map(row => row.version)) + 1;
        const record = { id: randomUUID(), code: draft.definition.code, draftId: draft.id, revision: draft.revision,
          snapshotHash: draft.validationHash, version, runtimeId, sampleIds: samples.map(row => row.id),
          status: 'RUNNING', results: [], createdAt: now() };
        const plan = planFor(draft.definition, version, 'PUBLISHED',
          { cutover: true, acceptanceId: record.id, acceptedAt: now() }, 'DRAFT')
          // 验收工具要求候选行带当前镜像，否则无法证明这次验收针对的运行时。
          .map(row => (row.code === draft.definition.code ? { ...row, runtimeId } : row));
        checkDependencies(plan);
        state.acceptances.push(record);
        audit(state, 'ACCEPTANCE_START', user, { acceptanceId: record.id, code: record.code });
        deferred = { acceptance: record, draft, samples, plan };
        return record;
      }
      if (method === 'POST' && resource === 'samples' && !id) {
        requireAction(user, 'feature.samples.confirm');
        requireAction(user, 'task.read');
        if (!resolveSample) throw unavailable();
        if (typeof data.code !== 'string' || !codes.test(data.code) || !['POSITIVE', 'NEGATIVE'].includes(data.polarity) ||
          !Array.isArray(data.expected) || data.expected.length > 256 ||
          (data.polarity === 'POSITIVE') !== Boolean(data.expected.length)) throw invalid('样件须标明正反例及对应预期结果。');
        const evidence = await resolveSample(user.person.id, data.jobId);
        const faceIds = new Set(evidence.faceIds);
        for (const item of data.expected) {
          if (!object(item?.faceRoles) || !object(item.parameters) || !jsonSafe(item.parameters) ||
              Object.keys(item.faceRoles).length > 32 || !Object.keys(item.faceRoles).length ||
              Object.entries(item.faceRoles).some(([key, ids]) => !usableKey(key) ||
                !Array.isArray(ids) || ids.length > 128 || ids.some(face => !faceIds.has(face)) ||
                new Set(ids).size !== ids.length)) throw invalid('样件预期包含无效角色或面号。');
        }
        const assigned = data.assignedDraftId ? find(state.drafts, data.assignedDraftId) : null;
        if (assigned && (!assigned.assistantOrigin || assigned.definition.code !== data.code ||
            ['REJECTED', 'PUBLISHED', 'SUBMITTED'].includes(assigned.status))) throw invalid('样件须授权给对应编码的在办选面草稿。');
        const sample = { id: randomUUID(), code: data.code, polarity: data.polarity, expected: matchPayload(data.expected),
          ...(assigned && { assignedDraftId: assigned.id }),
          ownerId: user.person.id, jobId: data.jobId, modelHash: evidence.modelHash, settingsHash: evidence.settingsHash, confirmedAt: now() };
        state.samples.push(sample);
        audit(state, 'CONFIRM_SAMPLE', user, { sampleId: sample.id });
        return sample;
      }
      if (method === 'POST' && resource === 'reviews' && id && ['approve', 'reject'].includes(action)) {
        requireAction(user, 'feature.review');
        const review = find(state.reviews, id);
        const draft = find(state.drafts, review.draftId);
        expectedRevision(draft, data);
        if (review.submittedBy === user.person.id) throw error(403, 'FEATURE_SELF_REVIEW', '审核人须与提交人不同。');
        if (review.status !== 'SUBMITTED' || draft.status !== 'SUBMITTED' || review.revision !== draft.revision ||
            review.snapshotHash !== fingerprint(draft.definition)) throw conflict('审核修订已过期。');
        const note = text(data.note, '请填写审核意见。', 1000);
        if (action === 'reject') {
          Object.assign(review, { status: 'REJECTED', reviewedBy: user.person.id, reviewedAt: now(), note });
          draft.status = 'REJECTED';
          audit(state, 'REJECT', user, { reviewId: id });
          return review;
        }
        const code = draft.definition.code;
        let migration = null;
        if (legacyCodes.has(code)) {
          if (!draft.migrationPreview) throw conflict('既有编码只能通过迁移草稿替换兼容识别器。');
          const acceptance = (state.acceptances ?? []).find(row => row.id === draft.acceptanceId);
          if (!acceptance || acceptance.status !== 'PASSED' || acceptance.revision !== draft.revision ||
            acceptance.snapshotHash !== review.snapshotHash || acceptance.runtimeId !== runtimeId) {
            throw conflict('切换验收记录对当前修订已失效，请重新运行迁移验收。');
          }
          migration = { cutover: true, acceptanceId: acceptance.id, acceptedAt: acceptance.completedAt };
        }
        if (draft.baseVersion !== activeVersion(state, code)) throw conflict('正式基准已变化，请重新创建修订。');
        const version = Math.max(0, ...state.versions.filter(row => row.code === code).map(row => row.version)) + 1;
        validateSource(draft.definition);
        const plan = planFor(draft.definition, version, 'PUBLISHED', migration);
        checkDependencies(plan);
        if (draft.definition.recognitionMode === 'AUTO' && !migration) {
          if (!runTest || !runtimeId) throw unavailable();
          const test = find(state.tests, review.testId);
          if (test.status !== 'PASSED' || test.revision !== draft.revision || test.candidateVersion !== version ||
            test.snapshotHash !== review.snapshotHash || test.runtimeId !== runtimeId ||
            test.dependenciesHash !== fingerprint(plan.filter(row => row.code !== code))) throw conflict('发布测试证据已失效。');
          requireResolvedTrials(state, draft, test);
        }
        const published = { code, version, definition: structuredClone(draft.definition), snapshotHash: review.snapshotHash,
          reviewId: id, testId: review.testId, publishedAt: now(), publishedBy: user.person.id,
          ...(migration && { migration }), ...(draft.definition.recognitionMode === 'AUTO' && { runtimeId }) };
        state.versions.push(published);
        state.releases[code] = { version, enabled: true };
        Object.assign(review, { status: 'APPROVED', reviewedBy: user.person.id, reviewedAt: now(), note });
        draft.status = 'PUBLISHED';
        audit(state, 'PUBLISH', user, { code, version, reviewId: id, note });
        return { ...published, active: true };
      }
      if (method === 'POST' && resource === 'versions' && id && ['rollback', 'disable'].includes(action)) {
        requireAction(user, 'feature.release');
        const release = releaseOf(state, id);
        if (!release || data.expectedVersion !== release.version) throw conflict('正式版本指针已变化。');
        const note = text(data.note, '请填写停用或回滚原因。', 1000);
        const target = action === 'rollback' ? state.versions.find(row => row.code === id && row.version === data.version) : null;
        if (action === 'rollback' && !target) throw invalid('指定版本不存在。');
        if (target) {
          validateSource(target.definition);
          if (target.definition.recognitionMode === 'AUTO' && (!runTest || target.runtimeId !== runtimeId)) throw unavailable();
        }
        const plan = target ? planFor(target.definition, target.version, 'PUBLISHED', target.migration ?? null)
          : activeFeaturePlan(db).filter(row => row.code !== id);
        checkDependencies(plan);
        if (target?.definition.recognitionMode === 'AUTO') {
          const test = find(state.tests, target.testId);
          if (test.dependenciesHash !== fingerprint(plan.filter(row => row.code !== id))) throw conflict('回滚版本的依赖证据已过期。');
        }
        state.releases[id] = { version: target?.version ?? release.version, enabled: Boolean(target) };
        audit(state, action.toUpperCase(), user, { code: id, version: state.releases[id].version, note });
        return state.releases[id];
      }
      throw error(405, 'FEATURE_METHOD', '不支持该特征治理操作。');
    }, method !== 'GET');
    if (deferred?.acceptance) {
      accepting.add(deferred.acceptance.id);
      void completeAcceptance(deferred.acceptance, deferred.draft, deferred.samples, deferred.plan).catch(() => {});
    }
    if (deferred?.record) {
      running.add(deferred.record.id);
      void completeTest(deferred.record, deferred.samples, deferred.plan).catch(() => {});
    }
    return response;
  };
}
