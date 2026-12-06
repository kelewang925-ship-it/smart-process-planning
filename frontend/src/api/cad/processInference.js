import { LocalApiError, localTime } from '../demoTransport.js';
import { matchResources } from '../localResources.js';
import { jsonSha256 } from './manufacturingModel.js';
import { releaseIssues, verifyReleaseApproval } from './processRelease.js';
import { inferenceConfig } from './processExecutionConfig.js';

const methods = {
  FACE: ['端面加工', 10], TURN: ['车削外圆与台阶', 20], BORE: ['内孔加工', 30],
  MILL: ['铣削平面与槽', 40], DRILL: ['钻孔', 50], GROOVE: ['切槽', 60],
  CHAMFER: ['倒角', 70], THREAD: ['螺纹加工', 80], MANUAL: ['待定加工方法', 90],
  HEAT: ['热处理', 95], SURFACE: ['表面处理', 96], INSPECT: ['检验', 100],
};

const fail = (code, message, status = 409) => new LocalApiError(status, code, message);
const key = (prefix, value) => `${prefix}-${jsonSha256(value).slice(0, 24)}`;
const text = value => typeof value === 'string' ? value.trim().slice(0, 400) : '';
const cleanIds = values => Array.isArray(values) && values.every(value => typeof value === 'string') ? [...new Set(values)] : [];
const issue = (code, message, ref, severity = 'error') => ({ code, message, ref, severity });
const equipmentFamilies = { FACE: '车床', TURN: '车床', BORE: '镗削设备', MILL: '铣削设备', DRILL: '钻削设备',
  GROOVE: '切槽设备', CHAMFER: '倒角设备', THREAD: '螺纹加工设备', INSPECT: '检验设备' };

function candidateMethods(feature) {
  const token = [feature.code, feature.type, feature.name].filter(Boolean).join(' ').toUpperCase();
  if (/THREAD|螺纹/.test(token)) return ['THREAD'];
  if (/CHAMFER|倒角/.test(token)) return ['CHAMFER'];
  if (/GROOVE|环槽|退刀槽/.test(token)) return ['GROOVE'];
  if (/FLAT|KEYWAY|SLOT|POCKET|扁方|键槽|平面/.test(token)) return ['MILL'];
  if (/RADIAL|径向孔|BLIND_HOLE/.test(token)) return ['DRILL'];
  if (/BORE|INNER|内孔/.test(token)) return ['BORE', 'DRILL'];
  if (/HOLE|钻孔/.test(token)) return ['DRILL'];
  if (/SHOULDER_FACE|台阶肩面/.test(token)) return ['TURN'];
  if (/END_FACE|SHAFT_FACE|端面/.test(token)) return ['FACE'];
  if (/OUTER|CYLINDER|STEP|TAPER|外圆|台阶|锥/.test(token)) return ['TURN'];
  return [];
}

function manufacturingRequirements(input) {
  const features = input.facts.features;
  return {
    features: features.map(feature => ({ ...feature, methods: candidateMethods(feature) })),
    requirements: input.facts.requirements,
    datums: input.facts.datums,
    unresolved: input.facts.unresolved,
    ...(input.validation.trialReviewItems?.length && { trialReviewItems: input.validation.trialReviewItems }),
  };
}

function buildRoute(input, context) {
  const groups = new Map();
  const add = (method, featureIds, requirementIds) => {
    const group = groups.get(method) ?? { method, featureIds: [], requirementIds: [] };
    group.featureIds.push(...featureIds);
    group.requirementIds.push(...requirementIds);
    groups.set(method, group);
  };
  for (const feature of context.features.filter(row => row.machiningRoot)) {
    const method = feature.methods.find(code => !input.constraints.excludedMethodCodes.includes(code)) ?? 'MANUAL';
    add(method, [feature.id], []);
  }
  for (const requirement of context.requirements) {
    if (['heat_treatment', 'surface_treatment'].includes(requirement.kind)) {
      add(requirement.kind === 'heat_treatment' ? 'HEAT' : 'SURFACE', requirement.featureIds, [requirement.id]);
    }
  }
  add('INSPECT', context.features.filter(row => row.machiningRoot).map(row => row.id), context.requirements.map(row => row.id));
  const rows = [...groups.values()].sort((left, right) => methods[left.method][1] - methods[right.method][1])
    .map(row => ({ ...row, id: `OP-${row.method}`, name: methods[row.method][0],
      stage: row.method === 'INSPECT' ? 'INSPECTION' : 'FINAL_FORM',
      featureIds: [...new Set(row.featureIds)], requirementIds: [...new Set(row.requirementIds)],
      datumIds: [], retainedFeatureIds: [] }));
  const dependencies = ruleDependencies(context.rules, rows).filter(edge => edge.rule.requirementLevel === '强制');
  const pending = [...rows];
  const ordered = [];
  while (pending.length) {
    const index = pending.findIndex(row => !dependencies.some(edge => edge.after === row.id && pending.some(other => other.id === edge.before)));
    if (index < 0) break;
    ordered.push(...pending.splice(index, 1));
  }
  return [...ordered, ...pending].map((row, index) => ({ ...row, number: String((index + 1) * 10) }));
}

function ruleDependencies(rules = [], rows) {
  const find = term => {
    const value = term.trim().replace(/^\d+\s+/, '');
    return rows.filter(row => value && (row.method === value || row.name.includes(value) || methods[row.method][0].includes(value)));
  };
  return rules.flatMap(rule => find(rule.order.before).flatMap(before =>
    find(rule.order.after).filter(after => before.id !== after.id).map(after => ({ before: before.id, after: after.id, rule }))));
}

function normalizedRoute(operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 200) throw fail('INVALID_ROUTE', '请提供有效的工序清单。', 422);
  const rows = operations.map(row => {
    if (!row || typeof row.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(row.id) || !Object.hasOwn(methods, row.method) || !text(row.name)
      || !['INTERMEDIATE', 'FINAL_FORM', 'INSPECTION'].includes(row.stage) || (row.method === 'INSPECT') !== (row.stage === 'INSPECTION')) {
      throw fail('INVALID_OPERATION', '工序标识、方法、名称或阶段无效。', 422);
    }
    return { id: row.id, number: text(row.number), name: text(row.name), method: row.method, stage: row.stage,
      featureIds: cleanIds(row.featureIds), requirementIds: cleanIds(row.requirementIds),
      datumIds: cleanIds(row.datumIds), retainedFeatureIds: cleanIds(row.retainedFeatureIds) };
  });
  if (rows.some(row => !row.number) || new Set(rows.map(row => row.id)).size !== rows.length
    || new Set(rows.map(row => row.number)).size !== rows.length) throw fail('INVALID_OPERATION', '工序标识和显示编号必须唯一。', 422);
  return rows;
}

function inspectRoute(run, rows, dependencies = run.route?.orderBindings ?? []) {
  const { features, requirements, datums } = run.context;
  const featuresById = new Map(features.map(row => [row.id, row]));
  const issueList = [];
  const covered = new Set();
  const inspected = new Set();
  const assigned = new Set();
  const indexes = new Map(rows.map((row, index) => [row.id, index]));
  for (const edge of dependencies) {
    if (indexes.get(edge.before) > indexes.get(edge.after)) issueList.push(issue('PROCESS_ORDER_RULE', edge.rule.title, edge.rule.id,
      edge.rule.requirementLevel === '强制' ? 'error' : 'warning'));
  }
  if (!features.some(row => row.machiningRoot)) issueList.push(issue('NO_MANUFACTURING_FEATURES', '当前冻结输入没有已确认可加工特征。'));
  for (const row of rows) {
    if (run.constraints.excludedMethodCodes.includes(row.method)) issueList.push(issue('METHOD_EXCLUDED', '使用了任务排除的加工方法。', row.id));
    if (row.featureIds.some(id => !featuresById.has(id)) || row.retainedFeatureIds.some(id => !featuresById.has(id))
      || row.requirementIds.some(id => !requirements.some(requirement => requirement.id === id))
      || row.datumIds.some(id => !datums.some(datum => datum.id === id))) {
      issueList.push(issue('INVALID_REFERENCE', '工序引用必须存在于冻结输入。', row.id));
    }
    if (row.stage === 'FINAL_FORM' && !['HEAT', 'SURFACE'].includes(row.method)) row.featureIds.forEach(id => covered.add(id));
    if (!['HEAT', 'SURFACE', 'INSPECT'].includes(row.method)) {
      const later = rows.slice(indexes.get(row.id) + 1);
      for (const featureId of row.featureIds.filter(id => later.some(next => next.retainedFeatureIds.includes(id)))) {
        issueList.push(issue('RETAINED_FEATURE_MODIFIED', `后续工序要求保留特征 ${featureId}，本工序的分配存在冲突。`, row.id));
      }
    }
    if (row.method === 'MANUAL') issueList.push(issue('METHOD_PENDING', '加工方法待工艺人员确认。', row.id, 'warning'));
    if (row.method === 'INSPECT') {
      row.requirementIds.forEach(id => inspected.add(id));
      if (rows.slice(rows.indexOf(row) + 1).some(later => later.featureIds.some(id => row.featureIds.includes(id)) && later.method !== 'INSPECT')) {
        issueList.push(issue('INSPECTION_BEFORE_FORM', '检验之后仍有同一特征的加工任务。', row.id));
      }
    }
    if (['HEAT', 'SURFACE'].includes(row.method)) row.requirementIds.forEach(id => assigned.add(id));
  }
  for (const feature of features.filter(row => row.machiningRoot && !covered.has(row.id))) {
    issueList.push(issue('FEATURE_NOT_COVERED', `${feature.name} 缺少最终成形工序。`, feature.id));
  }
  for (const requirement of requirements) {
    const treatment = ['heat_treatment', 'surface_treatment'].includes(requirement.kind);
    if (!inspected.has(requirement.id) || (treatment && !assigned.has(requirement.id))) {
      issueList.push(issue('REQUIREMENT_NOT_COVERED', '制造要求缺少对应处理或检验任务。', requirement.id));
    }
  }
  for (const method of run.constraints.requiredMethodCodes.filter(code => !rows.some(row => row.method === code))) {
    issueList.push(issue('REQUIRED_METHOD_MISSING', `缺少任务要求的加工方法 ${method}。`, method));
  }
  if (!rows.some(row => row.method === 'INSPECT')) issueList.push(issue('NO_INSPECTION', '路线缺少检验工序。'));
  return issueList;
}

function makeRoute(run, operations, actor = null) {
  const sequence = run.routes.length + 1;
  const ids = new Set(operations.map(row => row.id));
  const links = [...(run.route?.orderBindings ?? []).filter(edge => ids.has(edge.before) && ids.has(edge.after)),
    ...ruleDependencies(run.context.rules, operations)];
  const orderBindings = [...new Map(links.map(edge => [`${edge.rule.id}:${edge.before}:${edge.after}`, edge])).values()];
  return { id: key('route', [run.id, sequence, operations, orderBindings]), sequence, operations, orderBindings,
    issues: inspectRoute(run, operations, orderBindings),
    confirmedBy: actor, createdAt: localTime() };
}

function start(input, previous, geometryMode) {
  if (input.validation.readiness === 'draft') throw fail('PLANNING_INPUT_BLOCKED', '请先处理制造输入阻断项。');
  if (geometryMode === 'L2' && (!Array.isArray(input.blank.dimensionsMm) || input.blank.dimensionsMm.length !== 2
    || !/棒料|bar|round.?stock/i.test(input.blank.type ?? ''))) throw fail('ROUND_STOCK_REQUIRED', '工序级三维试验需要有依据的棒料直径和长度。');
  const context = manufacturingRequirements(input);
  const catalogKnowledge = input.catalogVersions.knowledge?.snapshot ?? [];
  context.features = context.features.map(feature => ({ ...feature,
    knowledgeRefs: feature.code ? catalogKnowledge.filter(row => row.applicableFeatureCodes?.includes(feature.code))
      .map(({ id, title, source, updatedAt }) => ({ id, title, source, updatedAt })) : [],
  }));
  context.rules = (input.catalogVersions.rules?.snapshot ?? []).filter(rule =>
    rule.ruleType === 'order' && text(rule.order?.before) && text(rule.order?.after))
    .map(({ id, title, order, requirementLevel, sourceClause }) => ({ id, title, order, requirementLevel, sourceClause }));
  const run = { id: key('run', [input.inputId, previous?.id]), inputId: input.inputId, inputSha256: input.sha256,
    workflowVersionId: input.workflowVersionId, purpose: 'TRIAL', geometryMode, status: 'WAITING_ROUTE_REVIEW', context,
    constraints: input.constraints, finalBlockingIssues: input.validation.finalBlockingIssues, blank: input.blank,
    startState: { id: key('stock', input.sha256), material: input.material, blank: input.blank, features: {} },
    routes: [], checkpoints: [], checkpointHistory: [], amendments: {}, changes: [], report: null, snapshot: null };
  run.route = makeRoute(run, buildRoute(input, context));
  run.routes.push(run.route);
  return run;
}

function checkpoint(run, operation, input) {
  const before = run.checkpoints.at(-1)?.state ?? run.startState;
  const amendment = run.amendments[operation.id] ?? {};
  const assigned = run.context.features.filter(feature => operation.featureIds.includes(feature.id));
  const manufacturing = !['INSPECT', 'HEAT', 'SURFACE'].includes(operation.method);
  const inputs = { ...before.features };
  const steps = (assigned.length ? assigned : [null]).map((feature, index) => ({
    id: `${operation.id}-${index + 1}`, featureId: feature?.id ?? null, method: operation.method,
    target: manufacturing && operation.stage === 'FINAL_FORM' ? { ...feature?.parameters, ...amendment.targets?.[feature?.id] }
      : manufacturing ? amendment.targets?.[feature?.id] ?? {} : {},
    status: operation.method === 'MANUAL' ? 'PENDING_METHOD' : 'PLANNED',
  }));
  if (operation.stage === 'INTERMEDIATE' && steps.some(step => !Object.keys(step.target).length &&
    !assigned.some(feature => feature.id === step.featureId && feature.code === 'SHAFT_SHOULDER_FACE'))) {
    throw fail('INTERMEDIATE_TARGET_REQUIRED', '中间加工工序须逐个特征明确计划尺寸或加工余量。');
  }
  if (manufacturing) for (const step of steps.filter(row => row.featureId)) {
    inputs[step.featureId] = { operationId: operation.id, stage: operation.stage, targets: step.target };
  }
  const basis = [run.inputId, run.route.id, operation.id, before.id, amendment];
  const state = { ...before, id: key('state', basis), features: inputs,
    ...(operation.method === 'HEAT' ? { heatTreatmentRequirementIds: operation.requirementIds } : {}),
    ...(operation.method === 'SURFACE' ? { surfaceTreatmentRequirementIds: operation.requirementIds } : {}) };
  const after = run.route.operations.slice(run.checkpoints.length + 1);
  const resources = input.catalogVersions.resources?.snapshot ?? [];
  const matches = resources.length && operation.method !== 'MANUAL' ? (assigned.length ? assigned : [null]).map(feature => matchResources({ resources }, {
    methodCode: operation.method, featureCode: feature?.code ?? undefined, materialCode: input.material.grade ?? undefined,
    resourceIds: input.production.equipmentScopeIds.length ? input.production.equipmentScopeIds : undefined,
    availabilityStatus: 'available',
  }).filter(result => result.status === 'matched' && resources.find(row => row.id === result.id)?.recordLevel === 'asset')) : [];
  const refs = [...new Map(matches.flat().map(result => [result.id, result])).values()]
    .map(({ id, name, categoryCode, version }) => ({ id, name, categoryCode, version }));
  const lookupOperations = operation.method === 'TURN' ? (operation.stage === 'INTERMEDIATE' ? ['粗车', '半精车'] : ['精车'])
    : ({ DRILL: ['钻孔'], MILL: ['铣削'], FACE: ['端面车削'] }[operation.method] ?? []);
  const parameterCandidates = (input.catalogVersions.masterData?.snapshot.tables?.['cutting-params'] ?? [])
    .filter(row => row.grade?.toLowerCase() === input.material.grade?.toLowerCase() && lookupOperations.includes(row.operation))
    .map(({ id, version, operation: type, source, hardness, tool, vc, feed, ap, coolant }) =>
      ({ id, version, type, source, hardness, tool, vc, feed, ap, coolant }));
  return { id: key('checkpoint', basis), operationId: operation.id, routeRevisionId: run.route.id, inputStateId: before.id,
    setup: { datumIds: operation.datumIds, retainedFeatureIds: [...new Set(after.flatMap(row => row.retainedFeatureIds))], status: 'PENDING_REVIEW' },
    steps, state, resources: { status: refs.length ? 'MATCHED_CANDIDATES' : 'PENDING_CONFIRMATION', refs,
      selectedRefs: refs.filter(row => amendment.resourceIds?.includes(row.id)),
      requiredEquipment: equipmentFamilies[operation.method] ?? null }, parameterCandidates, note: amendment.note,
    inspectionRequirementIds: operation.method === 'INSPECT' ? operation.requirementIds : [],
    decisions: assigned.map(feature => ({ featureId: feature.id, candidateMethods: feature.methods, selected: operation.method,
      evidence: feature.evidence ?? [], knowledgeRefs: feature.knowledgeRefs ?? [], source: 'CONFIRMED_ROUTE' })),
    geometry: { status: run.geometryMode === 'L2' ? 'PENDING' : 'NOT_CALCULATED' },
  };
}

function finishOperations(run, input, release, liveResources) {
  if (run.checkpoints.length !== run.route.operations.length) return;
  if (run.geometryMode === 'L2' && run.checkpoints.some(row => row.geometry.status !== 'READY')) return;
  const issues = inspectRoute(run, run.route.operations);
  run.report = { id: key('report', [run.route.id, run.checkpoints.map(row => [row.id, row.geometry.hashes]), run.changes]), routeRevisionId: run.route.id,
    blockerCount: issues.filter(row => row.severity === 'error').length, issues, verifiedScope: run.geometryMode === 'L2' ? 'L2_TRIAL' : 'STRUCTURED_TRIAL' };
  run.report.formalIssues = releaseIssues(run, input, release, liveResources).map(issue => issue.code);
  run.status = run.report.blockerCount ? 'BLOCKED' : 'WAITING_FINAL_REVIEW';
}

function requireRoute(run, routeRevisionId) {
  if (!run.route.confirmedBy) throw fail('ROUTE_NOT_CONFIRMED', '请先确认工艺路线及特征分配。');
  if (routeRevisionId !== run.route.id) throw fail('STALE_ROUTE', '当前路线版本已变化。');
}

function reuseRoutePrefix(run, route, previous) {
  if (!previous) return [];
  const eligible = new Set(run.reopenCheckpointIds ?? []);
  const prior = new Map(run.checkpointHistory.filter(row => row.routeRevisionId === previous.id && eligible.has(row.id)).map(row => [row.operationId, row]));
  const retained = (rows, index) => [...new Set(rows.slice(index + 1).flatMap(row => row.retainedFeatureIds))].sort();
  const reuse = [];
  for (const [index, row] of route.operations.entries()) {
    const checkpoint = prior.get(row.id);
    if (!checkpoint || checkpoint.geometry.status === 'PENDING' || jsonSha256(row) !== jsonSha256(previous.operations[index] ?? null)
      || jsonSha256(retained(route.operations, index)) !== jsonSha256(retained(previous.operations, index))) break;
    reuse.push({ ...checkpoint, id: key('checkpoint', [route.id, checkpoint.id]), routeRevisionId: route.id, reusedFromCheckpointId: checkpoint.id });
  }
  return reuse;
}

export function previewInference(run, input, data, revision) {
  if (!run || run.inputSha256 !== input.sha256 || run.snapshot) throw fail('INFERENCE_REVIEW_REQUIRED', '请在当前未锁定的推理版本预览修改。');
  requireRoute(run, data.routeRevisionId);
  const index = run.route.operations.findIndex(row => row.id === data.operationId);
  const operation = run.route.operations[index];
  if (!operation) throw fail('OPERATION_NOT_FOUND', '工序不存在。', 404);
  const note = text(data.note);
  const targets = data.targets ?? {};
  const checkpoint = run.checkpoints.find(row => row.operationId === operation.id);
  const resourceIds = data.resourceIds;
  if (resourceIds !== undefined && (!Array.isArray(resourceIds) || !checkpoint || new Set(resourceIds).size !== resourceIds.length
    || resourceIds.some(id => !checkpoint.resources.refs.some(row => row.id === id)))) {
    throw fail('INVALID_OPERATION_RESOURCE', '只能选用当前工序已按能力核验的资源候选。', 422);
  }
  if (typeof targets !== 'object' || Array.isArray(targets) || Object.entries(targets).some(([id, values]) =>
    ['INSPECT', 'HEAT', 'SURFACE'].includes(operation.method) ||
    !operation.featureIds.includes(id) || !values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length
    || Object.entries(values).some(([field, value]) => !['diameterMm', 'lengthMm', 'depthMm', 'widthMm', 'radialAllowanceMm'].includes(field)
      || !Number.isFinite(value) || (field === 'radialAllowanceMm' ? value < 0 : value <= 0)))) {
    throw fail('INVALID_OPERATION_TARGET', '加工尺寸必须使用当前工序特征、受支持的尺寸字段和有效毫米值。', 422);
  }
  const affectsState = Object.keys(targets).length > 0;
  if (!note && !affectsState && resourceIds === undefined) throw fail('EMPTY_AMENDMENT', '请输入修改说明、目标尺寸或资源选择。', 422);
  const value = { revision, routeRevisionId: run.route.id, operationId: operation.id, note, targets,
    ...(resourceIds !== undefined && { resourceIds }),
    affectedOperationIds: affectsState ? run.route.operations.slice(index).map(row => row.id) : [] };
  return { ...value, id: key('preview', value) };
}

export function changeInference(current, input, command, data, actor, trustedGeometry, release, liveResources) {
  if (command === 'draft') {
    const { geometryModes } = input.workflowExecution ?? inferenceConfig();
    const mode = data.geometryMode ?? geometryModes[0];
    if (!geometryModes.includes(mode)) throw fail('INVALID_GEOMETRY_MODE', '所选验证范围不适用于当前工作流版本。', 422);
    if (current?.inputSha256 === input.sha256 && current.geometryMode === mode) return current;
    if (current?.inputSha256 === input.sha256 && current.route.confirmedBy) {
      if (current.snapshot?.purpose !== 'TRIAL' || current.geometryMode !== 'STRUCTURED' || mode !== 'L2') {
        throw fail('INFERENCE_MODE_FROZEN', '已确认路线的推理范围已冻结。');
      }
      const trial = start(input, current, mode);
      trial.route = makeRoute(trial, current.route.operations);
      trial.routes = [trial.route];
      trial.amendments = structuredClone(current.amendments ?? {});
      return trial;
    }
    return start(input, current, mode);
  }
  if (current?.snapshot) throw fail('INFERENCE_READ_ONLY', '工艺快照已经锁定。');
  if (!current || current.inputSha256 !== input.sha256) throw fail('INFERENCE_INPUT_CHANGED', '请先根据当前冻结输入生成路线。');
  const run = structuredClone(current);
  if (command === 'review') {
    if (run.status !== 'WAITING_ROUTE_REVIEW' || data.routeRevisionId !== run.route.id) throw fail('STALE_ROUTE', '当前路线待审版本已变化。');
    const operations = normalizedRoute(data.operations ?? run.route.operations);
    const route = makeRoute(run, operations, actor);
    const blocked = route.issues.filter(entry => entry.severity === 'error');
    if (blocked.length) throw fail('ROUTE_BLOCKED', blocked.map(entry => entry.message).join(' / '), 422);
    for (const [operationId, previous] of Object.entries(run.amendments)) {
      const before = run.route.operations.find(row => row.id === operationId);
      const after = route.operations.find(row => row.id === operationId);
      if (!before || !after || before.method !== after.method || before.stage !== after.stage
        || JSON.stringify([...before.featureIds].sort()) !== JSON.stringify([...after.featureIds].sort())) {
        delete run.amendments[operationId];
        run.changes.push({ operationId, previous, actor, at: localTime(), reason: '路线职责已变更，原手工修改需重新核对。' });
      }
    }
    const prior = run.routes.findLast(row => row.confirmedBy);
    run.checkpoints = reuseRoutePrefix(run, route, prior);
    delete run.reopenCheckpointIds;
    run.route = route;
    run.routes.push(route);
    run.status = run.checkpoints.length ? 'RUNNING' : 'READY';
    finishOperations(run, input, release, liveResources);
  } else if (command === 'execute-all') {
    requireRoute(run, data.routeRevisionId);
    const remaining = run.route.operations.slice(run.checkpoints.length);
    if (!remaining.length) return current;
    for (const operation of remaining) run.checkpoints.push(checkpoint(run, operation, input));
    run.status = 'RUNNING';
    finishOperations(run, input, release, liveResources);
  } else if (command === 'execute') {
    requireRoute(run, data.routeRevisionId);
    const previous = run.checkpoints.find(entry => entry.operationId === data.operationId);
    if (previous) return current;
    if (run.geometryMode === 'L2' && run.checkpoints.at(-1)?.geometry.status === 'PENDING') {
      throw fail('WORKPIECE_GEOMETRY_REQUIRED', '请先完成上一工序实体和工序图计算。');
    }
    const operation = run.route.operations[run.checkpoints.length];
    if (!operation || operation.id !== data.operationId) throw fail('OPERATION_OUT_OF_ORDER', '请执行下一道待处理工序。');
    run.checkpoints.push(checkpoint(run, operation, input));
    run.status = 'RUNNING';
    finishOperations(run, input, release, liveResources);
  } else if (command === 'attach-geometry') {
    requireRoute(run, data.routeRevisionId);
    const pending = run.checkpoints.find(row => row.geometry.status === 'PENDING');
    if (!trustedGeometry || run.geometryMode !== 'L2' || !pending || pending.id !== data.checkpointId) {
      throw fail('GEOMETRY_RESULT_REQUIRED', '待处理工序须接收当前版本的几何服务结果。');
    }
    pending.geometry = { status: 'READY', ...trustedGeometry, attempts: (pending.geometry.attempts ?? 0) + 1 };
    finishOperations(run, input, release, liveResources);
  } else if (command === 'reopen') {
    requireRoute(run, data.routeRevisionId);
    run.route = makeRoute(run, run.route.operations);
    run.routes.push(run.route);
    run.reopenCheckpointIds = run.checkpoints.map(row => row.id);
    run.checkpointHistory.push(...run.checkpoints);
    run.checkpoints = [];
    run.report = null;
    run.status = 'WAITING_ROUTE_REVIEW';
  } else if (command === 'apply') {
    requireRoute(run, data.routeRevisionId);
    const preview = data.preview;
    const reason = text(data.reason);
    if (!preview || preview.routeRevisionId !== run.route.id || !reason) throw fail('STALE_INFERENCE_PREVIEW', '请重新预览并填写修改原因。');
    const previous = run.amendments[preview.operationId] ?? {};
    run.amendments[preview.operationId] = { ...previous, note: preview.note || previous.note, targets: { ...previous.targets },
      ...(preview.resourceIds !== undefined && { resourceIds: preview.resourceIds }) };
    for (const [featureId, dimensions] of Object.entries(preview.targets)) {
      run.amendments[preview.operationId].targets[featureId] = { ...previous.targets?.[featureId], ...dimensions };
    }
    run.changes.push({ operationId: preview.operationId, previous, current: run.amendments[preview.operationId],
      affectedOperationIds: preview.affectedOperationIds, reason, actor, at: localTime() });
    if (preview.affectedOperationIds.length) {
      const index = run.route.operations.findIndex(row => row.id === preview.operationId);
      run.checkpointHistory.push(...run.checkpoints.splice(index));
      run.report = null;
      run.status = run.checkpoints.length ? 'RUNNING' : 'READY';
    } else {
      const index = run.checkpoints.findIndex(row => row.operationId === preview.operationId);
      if (index >= 0 && preview.resourceIds !== undefined) {
        const checkpoint = run.checkpoints[index];
        run.checkpointHistory.push(checkpoint);
        run.checkpoints[index] = { ...checkpoint, id: key('checkpoint', [checkpoint.id, preview.id]), resources: {
          ...checkpoint.resources, selectedRefs: checkpoint.resources.refs.filter(resource => preview.resourceIds.includes(resource.id)),
        } };
      }
      finishOperations(run, input, release, liveResources);
    }
  } else if (command === 'finalize') {
    if (run.status !== 'WAITING_FINAL_REVIEW' || data.reportId !== run.report?.id) throw fail('INFERENCE_REVIEW_REQUIRED', '请完成推理并确认当前版本的报告。');
    const purpose = data.purpose ?? 'TRIAL';
    if (!['TRIAL', 'FORMAL'].includes(purpose)) throw fail('INVALID_SNAPSHOT_PURPOSE', '无效的工艺确认用途。', 422);
    const approval = purpose === 'FORMAL' ? verifyReleaseApproval(data.approvalToken, run, input, release, actor, undefined, liveResources) : null;
    if (approval) run.report.formalIssues = [];
    run.snapshot = { id: key(purpose === 'FORMAL' ? 'release' : 'trial', [run.report.id, approval?.approvalSha256]), purpose, routeRevisionId: run.route.id,
      inputId: input.inputId, inputSha256: input.sha256, reportId: run.report.id,
      checkpoints: run.checkpoints.map(row => row.id), confirmedBy: actor, confirmedAt: localTime(), ...(approval && { approval }) };
    run.status = approval ? 'FORMAL_CONFIRMED' : 'TRIAL_CONFIRMED';
  } else throw fail('UNKNOWN_INFERENCE_COMMAND', '未知工艺推理操作。', 404);
  return run;
}
