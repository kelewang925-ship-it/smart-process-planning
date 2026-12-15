import { effectiveTaskRows, routeOrderWarnings, similarInstances, taskQuota } from './localProcessData.js';
import { activeMasterRows } from './localMasterData.js';
import { LocalApiError, localTime, newId, requireAction, requiredRow } from './demoTransport.js';
import { versionId } from './localWorkflows.js';
import { releasedCadFacts } from './cad/cadResultSnapshot.js';
import { jsonSha256 } from './cad/manufacturingModel.js';
import { assemblePlanningInput, currentPlanningInput, developmentMetadata, getPlanningFacts, preparePlanningConditions, refreshPlanningCatalogs, verifiedPlanningInput, verifyManufacturingArchive } from './cad/processPlanningInput.js';
import { developmentBinding, freezeSource, readSource } from './cad/planningSources.js';
import { changeInference, previewInference } from './cad/processInference.js';
import { prepareReleaseDelivery, publicDelivery, releaseIssues, verifyDeliveryAuthorization } from './cad/processRelease.js';
import { inferenceConfig } from './cad/processExecutionConfig.js';
import { CAD_RESULT_PUBLISH, canPublishCadResult } from './permissions.js';
import { planningCatalog, resolvePlanningCatalog } from './cad/planningCatalog.js';
import { issueText } from './issueText.js';
import { catalogAppliesToPart } from './catalogSearch.js';

const ownsTask = (task, user) => task.ownerId ? task.ownerId === user.person.id : task.owner === user.person.name;
const isCadTask = task => Boolean(task.analysisResultId || task.taskMode === 'CAD' || task.fileId && !/\.json$/i.test(task.fileName ?? ''));

export function requireTaskOperation(user, task) {
  if (task.analysisResultId && user.allowedActions.includes(CAD_RESULT_PUBLISH)) return;
  requireAction(user, 'task.operate');
}

function taskArchive(db, task) {
  return (db['cad-results'] ?? []).find(row => row.id === task.analysisResultId && row.taskId === task.id
    && row.version === task.analysisResultVersion && row.status === 'published'
    && (task.ownerId ? row.ownerId === task.ownerId : row.owner === task.owner));
}

export function boundCadArchive(db, task) {
  const entry = taskArchive(db, task);
  if (!entry) throw new LocalApiError(409, 'CAD_ARCHIVE_MISSING', '任务绑定的 CAD 档案缺失或不可访问。');
  verifyManufacturingArchive(entry);
  return entry;
}

function planningCatalogRows(db, task, user) {
  const allows = action => user.allowedActions.includes(action);
  const applicable = row => row.scope === '企业级' || (row.scope === '场景级' && row.scene === task.scene);
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const effective = row => (!row.effectiveFrom || row.effectiveFrom <= date) && (!row.effectiveTo || row.effectiveTo >= date);
  return {
    knowledge: allows('knowledge.read') ? (db.knowledge ?? []).filter(row => row.status === '生效' && row.reviewStatus === 'approved'
      && applicable(row) && effective(row) && catalogAppliesToPart(row, task.part, 'parts')) : [],
    rules: allows('rule.read') ? (db.rules ?? []).filter(row => row.status === '生效' && row.enabled !== false
      && row.reviewStatus === 'approved' && effective(row) && applicable(row) && catalogAppliesToPart(row, task.part)) : [],
    resources: allows('resource.read') ? (db.resources ?? []).filter(row => row.reviewStatus === 'approved'
      && row.availabilityStatus === 'available' && (!row.scope || applicable(row))) : [],
  };
}

export function prepareRouteCatalogRefresh(db, task, details, archive, user) {
  const current = details.planningInputs.at(-1);
  const next = refreshPlanningCatalogs(current, planningCatalogRows(db, task, user), user.person.id, localTime());
  return { input: currentPlanningInput(next, archive), snapshot: next === current ? null : next };
}

function planningSnapshot(db, task, details, entry, conditions, user, forceVersion = false) {
  const masterRows = user.allowedActions.includes('master-data.read') ? {
    quotaSettings: task.quotaSettings ?? {},
    tables: Object.fromEntries(Object.keys(task.masterRows ?? {}).map(table => [table, effectiveTaskRows(db, table, task)])),
  } : null;
  const catalogs = planningCatalogRows(db, task, user);
  const workflow = db['workflow-versions'].find(version => versionId(version) === task.workflowVersionId);
  const existing = details.planningInputs?.at(-1);
  const workflowExecution = task.planningSource && existing ? existing.workflowExecution : inferenceConfig(workflow?.inferenceExecution);
  if (task.planningSource) {
    const nodes = existing?.workflowSnapshot?.nodes ?? taskNodes(db, task);
    catalogs.workflowSnapshot = { nodes: structuredClone(nodes), sha256: jsonSha256({ nodes, workflowExecution, version: task.workflowVersionId }) };
    if (user.allowedActions.includes('resource.read')) {
      const rows = db.resources ?? [];
      catalogs.resourceLedger = { sha256: jsonSha256(rows), total: rows.length, eligible: catalogs.resources.length };
    }
  }
  const conditionHash = jsonSha256({ conditions, masterRows, catalogs, workflowExecution, source: task.planningSource });
  if (existing && !forceVersion && details.planningConditionHash === conditionHash) return verifiedPlanningInput(details, entry);
  const input = assemblePlanningInput({ task, entry, conditions, masterRows, catalogs, workflowExecution,
    version: (existing?.inputVersion ?? 0) + 1, actor: user.person.id, createdAt: localTime(), previous: existing });
  (details.planningInputs ??= []).push(input);
  details.planningConditionHash = conditionHash;
  return currentPlanningInput(input, entry);
}

function formalSupersession(db, task, details, archive, input, data, user, policy) {
  const snapshot = details.inference?.snapshot;
  if (snapshot?.purpose !== 'FORMAL' || snapshot.id !== data.snapshotId || input.sha256 !== snapshot.inputSha256) {
    throw new LocalApiError(409, 'FORMAL_SNAPSHOT_REQUIRED', '请选择当前已锁定的正式工艺快照。');
  }
  if (details.deliveries?.some(row => row.snapshotId === snapshot.id && row.status === 'SENDING' && row.leaseUntil > Date.now())) {
    throw new LocalApiError(409, 'DELIVERY_IN_PROGRESS', '请等待当前正式下发完成后再启动新版工艺。');
  }
  const authorization = verifyDeliveryAuthorization(data.authorizationToken, snapshot, policy, user.person.id, new Date(), 'SUPERSEDE');
  const conditions = { material: { grade: input.material.review ? input.material.grade : null,
    condition: input.material.condition, evidence: input.material.review?.reason ?? null,
    ...(input.material.masterRecord && { masterRecord: input.material.masterRecord }) }, blank: input.blank,
    production: input.production, constraints: input.constraints };
  const revised = planningSnapshot(db, task, details, archive, conditions, user, true);
  (details.inferenceHistory ??= []).push(details.inference);
  delete details.inference;
  delete details.inferencePreview;
  delete details.finalSnapshotId;
  details.deliveryStatus = 'NOT_SENT';
  (details.decisions ??= []).push({ title: '正式工艺升版', desc: authorization.authorizationId, ref: snapshot.id, at: localTime() });
  task.revision = (task.revision ?? 1) + 1;
  task.updatedAt = localTime();
  return getPlanningFacts(revised);
}

const productionFields = [
  { itemKey: 'blank', label: '毛坯类型', optional: true, hint: '未知时留空。' },
  { itemKey: 'blankSource', label: '毛坯依据', optional: true },
];
const materialFields = [
  { itemKey: 'material', label: '材料牌号' },
  { itemKey: 'materialEvidence', label: '材料依据', hint: '填写图纸、技术文件或材料证明编号。' },
];

const NODE_STATES = {
  features: 'WAITING_INPUT',
  routeReview: 'WAITING_ROUTE_REVIEW',
  finalReview: 'WAITING_FINAL_CONFIRMATION',
};

function isParameterNode(node) {
  return ['parameters', 'parametersAndInspection'].includes(node.viewKey);
}

function taskNodes(db, task) {
  const version = db['workflow-versions'].find(item => versionId(item) === task.workflowVersionId);
  return version?.nodes ?? db['workflow-nodes'];
}

function proposeIndependentInspection(route) {
  if (route.some(operation => operation.code === '65')) return route;
  const inspection = { code: '65', name: '独立检验', type: '检验', basis: '键槽 F-02 技术要求补录 · 规则 R-018', featureRefs: ['F-02'] };
  const position = route.findIndex(operation => operation.code === '70');
  const proposed = [...route];
  proposed.splice(position < 0 ? route.length : position, 0, inspection);
  return proposed.map((operation, index) => ({ ...operation, sequence: index + 1 }));
}

function buildOperations(route, existing) {
  return route.map(operation => {
    const detail = existing.find(item => item.code === operation.code);
    return {
      ...(detail ?? { device: '待编制', tool: '待编制', fixture: '待编制', parameters: '待编制', steps: [], inspectionItems: [] }),
      code: operation.code, name: operation.name,
    };
  });
}

function patchForInstruction(instruction, operations) {
  const request = typeof instruction === 'string' ? instruction : '';
  const code = request.match(/工序\s*([0-9]+)\b/)?.[1];
  const feed = request.match(/进给量[^0-9\n]*([0-9]+(?:\.[0-9]+)?)\s*mm\s*[/／]\s*r\b/i)?.[1];
  const operation = operations.find(item => item.code === code);
  if (!operation || !feed || Number(feed) <= 0) {
    throw new Error('本地演示可识别现有工序与 mm/r 进给量，例如“把工序 40 的进给量调整为 0.08 mm/r”');
  }
  const value = `${feed} mm/r`;
  const source = operation.parameters ?? '';
  const existing = /[0-9]+(?:\.[0-9]+)?\s*mm\s*[/／]\s*r\b/i;
  return {
    code, parameters: existing.test(source) ? source.replace(existing, value) : [source, `进给量 ${value}`].filter(Boolean).join('；'),
  };
}

function taskDetail(db, task, user) {
  const defaults = db['task-details'].find(item => item.taskId === task.id);
  const archive = taskArchive(db, task);
  const input = currentPlanningInput(defaults?.planningInputs?.at(-1), archive);
  const nodes = input?.workflowSnapshot?.nodes ?? taskNodes(db, task);
  const currentRun = defaults?.inference?.inputSha256 === input?.sha256 ? defaults?.inference : null;
  const cadView = input && input.validation.readiness !== 'draft' && (currentRun?.report ? 'finalReview'
    : currentRun?.route.confirmedBy ? 'operations' : 'routeProposal');
  const currentNodeKey = (cadView && nodes.find(node => node.viewKey === cadView)?.key) || task.nodeKey;
  const stage = Math.max(0, nodes.findIndex(node => node.key === currentNodeKey));
  return {
    ...publicTaskDetails(defaults, input), ...task, ...taskInputState(task, defaults, input), taskMode: isCadTask(task) ? 'CAD' : 'DEMO',
    missing: taskMissingFields(task, defaults),
    ...(archive && { analysisSummary: {
      fileName: archive.fileName,
      sizeMm: archive.payload?.manufacturingModel?.geometrySummary?.sizeMm
        ?? (archive.payload?.unit === 'mm' ? archive.payload.sizeMm : null),
      confirmedFeatures: archive.confirmedFeatures,
      pendingRequirements: archive.pendingRequirements,
    } }),
    taskId: task.id, stage, revision: task.revision ?? 1,
    currentNodeKey, nodes, deliveryStatus: defaults?.deliveryStatus ?? 'NOT_SENT',
    deliveries: defaults?.deliveries?.map(publicDelivery) ?? [], finalSnapshotId: defaults?.finalSnapshotId ?? (task.status === 'COMPLETED' ? `SNAP-${task.id}` : null),
    allowedActions: ownsTask(task, user) ? user.allowedActions : [],
  };
}

function taskMissingFields(task, details) {
  const fields = details?.missing ?? [];
  return isCadTask(task) ? fields.filter(item => item.itemKey !== 'batchSize') : fields;
}

function taskInputState(task, details, input) {
  if (!input && isCadTask(task) && task.status === 'WAITING_INPUT') return { todoCount: taskMissingFields(task, details).length };
  return inferenceTaskState(details, input);
}

function inferenceTaskState(details, input) {
  if (!input) return {};
  const run = details.inference?.inputSha256 === input.sha256 ? details.inference : null;
  if (run && input.planningSource) {
    return { status: 'RUNNING', currentNode: '候选路线试运行完成', todoCount: 0, todoText: null };
  }
  if (!run) return input.validation.readiness === 'draft' ? { status: 'WAITING_INPUT', currentNode: '制造信息分析',
    todoCount: input.validation.blockingIssues.length, todoText: '核对制造条件' }
    : { status: 'WAITING_ROUTE_REVIEW', currentNode: '工艺路线生成', todoCount: 1, todoText: '生成候选路线' };
  const stages = {
    WAITING_ROUTE_REVIEW: ['WAITING_ROUTE_REVIEW', '工艺路线生成', '确认路线与特征分配'],
    READY: ['RUNNING', '工序详细推理'], RUNNING: ['RUNNING', '工序与工步详细推理'],
    BLOCKED: ['WAITING_INPUT', '工艺可视化与校验', '处理工艺校验问题'],
    WAITING_FINAL_REVIEW: ['WAITING_FINAL_CONFIRMATION', '最终确认', '确认完整试验工艺'],
    TRIAL_CONFIRMED: ['TRIAL_CONFIRMED', '试验快照已锁定'],
    FORMAL_CONFIRMED: ['COMPLETED', '正式工艺已锁定'],
  };
  const [status, currentNode, todoText = null] = stages[run.status];
  return { status, currentNode, todoText, todoCount: todoText ? 1 : 0 };
}

function publicTaskDetails(details, latest) {
  if (!details) return {};
  const { planningInputs: PLANNING_INPUTS_OMITTED, planningConditionHash: PLANNING_CONDITION_HASH, inference, inferenceHistory: INFERENCE_HISTORY,
    manufacturingSnapshots: MANUFACTURING_SNAPSHOTS, inferencePreview: INFERENCE_PREVIEW, ...rest } = details;
  return { ...rest, ...(latest?.planningSource && { planningVersions: details.planningInputs.map(
    ({ inputId, inputVersion, sha256, createdAt }) => ({ inputId, inputVersion, sha256, createdAt })) }),
  ...(inference?.inputSha256 === latest?.sha256 && inference && { inferenceStatus: inference.status }), ...(latest && { planningInput: { id: latest.inputId, version: latest.inputVersion, material: latest.material.grade,
    blank: latest.blank.type, batchSize: latest.production.batchSize, validation: latest.validation } }) };
}

function taskDiagnostics(details) {
  const run = details.inference;
  if (!run) return details.decisions ?? [];
  return [
    ...(details.decisions ?? []),
    ...run.routes.map(route => ({ at: route.createdAt, title: route.confirmedBy ? '人工确认路线' : '生成路线草稿',
      desc: `版本 ${route.sequence} · 工序 ${route.operations.length} 道`, ref: route.id })),
    ...run.checkpoints.map(checkpoint => ({ title: '工序状态已提交',
      desc: `${checkpoint.operationId} · ${checkpoint.geometry.lastError ? issueText(checkpoint.geometry.lastError)
        : { READY: '工序模型已生成', PENDING: '待计算工序模型', NOT_CALCULATED: '仅完成结构化校验' }[checkpoint.geometry.status] ?? '工序状态待核对'}`,
      ref: checkpoint.id })),
    ...run.changes.map(change => ({ at: change.at, title: '人工修改工序', desc: change.reason, ref: change.operationId })),
    ...(run.report ? [{ title: '完成综合校验', desc: `结构化阻断项 ${run.report.blockerCount} 条`, ref: run.report.id }] : []),
    ...(run.snapshot ? [{ at: run.snapshot.confirmedAt, title: run.snapshot.purpose === 'FORMAL' ? '正式工艺已锁定' : '试验快照已锁定',
      desc: run.snapshot.approval?.evidenceRef ?? '工艺人员确认', ref: run.snapshot.id }] : []),
    ...(details.deliveries ?? []).map(attempt => ({ at: attempt.completedAt ?? attempt.at, title: '人工下发记录',
      desc: attempt.receipt ?? (attempt.error ? issueText(attempt.error)
        : { SENDING: '正在下发', SENT: '已下发', FAILED: '下发未完成' }[attempt.status] ?? '下发状态待核对'), ref: attempt.snapshotId })),
  ];
}

function refreshTask(task, details, nodes, stage) {
  const current = nodes[stage];
  if (!current) throw new Error('所选工作流没有可执行节点');
  Object.assign(task, {
    nodeKey: current.key, currentNode: current.label, status: NODE_STATES[current.viewKey] ?? 'RUNNING',
    todoCount: current.viewKey === 'features' ? taskMissingFields(task, details).length : isParameterNode(current) ? details.suggestionCount : 0,
    todoText: null, updatedAt: localTime(), revision: (task.revision ?? 1) + 1,
  });
}

function requireDevelopment(sources) {
  if (!sources) throw new LocalApiError(403, 'DEVELOPMENT_ONLY', '标准样本仅供本地开发或测试使用。');
  return sources;
}

function sourceRequest(db, user, sources, method, section, child, data) {
  requireAction(user, 'task.create');
  if (method === 'GET' && !section) return { enabled: Boolean(sources), samples: sources?.list() ?? [] };
  requireDevelopment(sources);
  if (method === 'GET' && child === 'model') {
    const bytes = sources.model(section);
    if (!bytes) throw new LocalApiError(404, 'MODEL_NOT_AVAILABLE', '本机无可核对的三维资源。');
    return bytes;
  }
  if (method !== 'POST' || section !== 'preview') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '不支持此来源操作。');
  const record = sources.load(data.source);
  const { source, facts, part, counts, assumptions, modelAvailable } = record;
  const version = db['workflow-versions'].find(row => versionId(row) === data.workflowVersionId);
  if (data.workflowVersionId && version?.status !== 'PUBLISHED') throw new LocalApiError(422, 'WORKFLOW_NOT_PUBLISHED', '请选择已发布工作流。');
  const conditions = preparePlanningConditions(data.conditions);
  const checked = developmentMetadata(record, conditions, inferenceConfig(version?.inferenceExecution));
  return { source, facts, part, counts, modelAvailable, assumptions: data.conditions ? checked.assumptions : assumptions,
    readiness: checked.readiness, canCreate: data.conditions ? checked.readiness.route.ready : checked.readiness.analysis.ready };
}

function freezeDevelopment(db, task, details, binding, values, user) {
  const selection = resolvePlanningCatalog(db, binding, values);
  const conditions = preparePlanningConditions(selection.conditions, selection);
  conditions.blank.includeStockCut = values?.includeStockCut ?? null;
  const input = planningSnapshot(db, task, details, binding, conditions, user);
  if (!input.readiness.route.ready) throw new LocalApiError(422, 'DEVELOPMENT_INPUT_INCOMPLETE', input.readiness.route.issues.join(' '));
  details.material = input.material.grade;
  return verifiedPlanningInput(details, binding);
}

export function taskRequest(db, [area, id, section, child, command], method, data, user, idempotencyKey,
  publishedAnalysis, publishedFile, trustedGeometry, releasePolicy, prepareDelivery = false, agentPlan, planningSources) {
  if (area === 'files') {
    if (id || method !== 'POST') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '文件接口只支持上传');
    requireAction(user, 'task.create');
    const file = data?.get?.('file');
    if (!file?.name) throw new Error('请选择解析文件');
    const record = { fileId: newId('F'), name: file.name, size: file.size, ownerId: user.person.id };
    (db.files ??= []).push(record);
    return record;
  }

  if (id === 'planning-sources') return sourceRequest(db, user, planningSources, method, section, child, data);
  if (id === 'options' && method === 'GET') {
    if (!user.allowedActions.includes(CAD_RESULT_PUBLISH)) requireAction(user, 'task.create');
    return { sizeBands: [...new Set((db['time-quotas'] ?? []).map(row => row.sizeBand).filter(Boolean))] };
  }
  if (!id) {
    if (method === 'GET') requireAction(user, 'task.read');
    else if (!publishedAnalysis || !canPublishCadResult(user.allowedActions)) requireAction(user, 'task.create');
    if (method === 'GET') return db.tasks.filter(task => (!task.planningSource || planningSources)
      && (user.allowedActions.includes('task.read.all') || ownsTask(task, user)))
      .map(task => {
        const details = db['task-details'].find(row => row.taskId === task.id);
        const input = currentPlanningInput(details?.planningInputs?.at(-1), taskArchive(db, task));
        return { ...task, ...taskInputState(task, details, input), taskMode: isCadTask(task) ? 'CAD' : 'DEMO',
          similarInstances: !isCadTask(task) && user.allowedActions.includes('instance.read') ? similarInstances(db.instances, task).length : 0 };
      });
    if (method !== 'POST') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持创建或查询任务');
    if (data.source && (publishedAnalysis || data.analysisResultId || data.fileId || data.referenceId || data.taskMode)) {
      throw new LocalApiError(422, 'PLANNING_SOURCE_CONFLICT', '开发样本不能与正式档案或演示任务混用。');
    }
    const record = data.source ? requireDevelopment(planningSources).load(data.source) : null;
    const file = record ? { fileId: null, name: record.source.imported?.fileName ?? record.source.fileName }
      : publishedFile ?? requiredRow(db.files ?? [], 'fileId', data.fileId);
    if (!publishedAnalysis && !record && (file.analysisResultId || !/\.json$/i.test(file.name) || data.taskMode !== 'DEMO')) {
      throw new LocalApiError(422, 'CAD_ARCHIVE_REQUIRED', '真实零件请从已复核的 CAD 档案发布。演示任务仅接受 JSON 示例文件。');
    }
    if (file.ownerId && file.ownerId !== user.person.id) throw new LocalApiError(403, 'FORBIDDEN', '只能使用本人上传的文件');
    const scene = requiredRow(db.scenes, 'id', data.sceneId);
    const part = requiredRow(db['part-types'], 'id', data.partTypeId);
    const version = db['workflow-versions'].find(item => versionId(item) === data.workflowVersionId);
    if (!version || version.status !== 'PUBLISHED') throw new Error('请选择已发布的工作流版本');
    const workflow = requiredRow(db.workflows, 'id', version.workflowId);
    if (workflow.partType !== part.name || scene.status === '停用' || part.status === '停用') {
      throw new Error('所选零件类型、场景或版本不可用');
    }
    let reference;
    if (data.referenceId) {
      requireAction(user, 'instance.read');
      reference = requiredRow(db.instances ?? [], 'id', data.referenceId);
      if (reference.part !== part.name) throw new LocalApiError(422, 'INSTANCE_PART_MISMATCH', '参考实例与所选零件类型不一致');
    }
    const sizeBand = data.sizeBand || null;
    if (sizeBand && !(db['time-quotas'] ?? []).some(row => row.sizeBand === sizeBand)) throw new Error('请选择有效的定额尺寸档');
    const quotaSettings = Object.fromEntries((db['algorithm-settings']?.quota ?? [])
      .filter(item => ['batchSize', 'rate'].includes(item.key)).map(item => [item.key, Number(item.value)]));
    const masterRows = Object.fromEntries(['cutting-params', 'time-quotas'].map(table => [table,
      activeMasterRows(db[table]).filter(row => table !== 'time-quotas' || row.sizeBand === sizeBand).map(row => row.id)]));
    const taskId = newId('GY');
    const task = {
      id: taskId, code: data.code || taskId, owner: user.person.name, ownerId: user.person.id,
      taskMode: publishedAnalysis || record ? 'CAD' : 'DEMO', part: part.name, scene: scene.name,
      workflow: workflow.name, workflowVersion: version.version, workflowVersionId: versionId(version),
      partTypeId: part.id, sceneId: scene.id, fileId: file.fileId, fileName: file.name, revision: 0, createdAt: localTime(), sizeBand, quotaSettings, masterRows,
      ...(reference && { referenceInstanceId: reference.id }),
      ...(publishedAnalysis && { analysisResultId: publishedAnalysis.id, analysisResultVersion: publishedAnalysis.version }),
    };
    const nodes = taskNodes(db, task);
    const example = !record && db['task-details'].find(item => item.inputTemplate?.length || item.missing?.length);
    const archiveMaterial = publishedAnalysis?.payload.manufacturingModel?.part.material;
    const missing = record ? [] : publishedAnalysis ? [...(archiveMaterial ? [] : materialFields), ...productionFields]
      : example?.inputTemplate ?? example?.missing ?? [];
    const details = {
      taskId, missing: structuredClone(missing), decisions: [], deliveryStatus: 'NOT_SENT',
      suggestionCount: publishedAnalysis || record ? 0 : db['parameter-suggestions'].length,
      ...((publishedAnalysis || record) && { route: [], operations: [] }),
      ...(reference && !publishedAnalysis && { route: structuredClone(reference.route), operations: buildOperations(reference.route, reference.route) }),
      ...(archiveMaterial && { material: archiveMaterial }),
    };
    if (record) {
      const binding = freezeSource(task, details, record);
      freezeDevelopment(db, task, details, binding, data.conditions, user);
    }
    refreshTask(task, details, nodes, 0);
    db.tasks.unshift(task);
    db['task-details'].push(details);
    return { taskId };
  }

  requireAction(user, 'task.read');
  const task = requiredRow(db.tasks, 'id', id);
  if (!ownsTask(task, user) && !user.allowedActions.includes('task.read.all')) {
    throw new LocalApiError(403, 'FORBIDDEN', '任务不在当前账号的访问范围内');
  }
  const details = db['task-details'].find(item => item.taskId === id) ?? { taskId: id, decisions: [] };
  if (task.planningSource) requireDevelopment(planningSources);
  const requested = section === 'planning-input' && child && details.planningInputs?.find(row => row.inputId === child);
  const analysis = task.planningSource ? readSource(task, details, requested?.planningSource)
    : isCadTask(task) ? boundCadArchive(db, task) : null;
  if (task.planningSource) verifiedPlanningInput(details, analysis, requested?.inputId);
  const current = taskDetail(db, task, user);
  const nodes = current.nodes;
  const currentNode = nodes[current.stage];
  const operations = details.operations ?? (analysis ? [] : db['operation-details']);
  const routeForTask = () => details.route ?? (analysis ? [] : db['route-operations']);
  if (method === 'GET') {
    if (section === 'planning-catalog') {
      if (!analysis) throw new LocalApiError(404, 'CAD_ARCHIVE_REQUIRED', '制造条件目录仅适用于已发布的 CAD 任务。');
      return planningCatalog(db, analysis);
    }
    if (section === 'inference') {
      if (!analysis) throw new LocalApiError(404, 'CAD_ARCHIVE_REQUIRED', '工艺推理需要已发布的 CAD 档案。');
      const input = details.planningInputs?.length ? verifiedPlanningInput(details, analysis) : null;
      const run = input && details.inference?.inputSha256 === input.sha256 ? details.inference : null;
      const release = run?.report ? { targetId: releasePolicy?.targetId ?? null, issues: releaseIssues(run, input, releasePolicy, db.resources) } : null;
      return { run, release, revision: current.revision, input: input ? getPlanningFacts(input) : null };
    }
    if (section === 'planning-input') {
      if (!analysis) throw new LocalApiError(404, 'PLANNING_INPUT_NOT_FOUND', '此任务没有制造数据输入。');
      const input = verifiedPlanningInput(details, analysis, child);
      return getPlanningFacts(input);
    }
    if (section === 'nodes') {
      const node = requiredRow(nodes, 'key', child);
      if (nodes.indexOf(node) > current.stage) throw new Error('该节点尚未开始');
      const route = routeForTask();
      const cad = analysis?.[developmentBinding]?.facts ?? (analysis ? releasedCadFacts(analysis.payload) : null);
      const features = cad ? cad.features.map(row => ({ ...row, label: row.name ?? row.type,
        sourceRef: `${analysis.id} V${analysis.version} · ${row.id}`,
        requirement: cad.requirements.filter(requirement => requirement.featureIds.includes(row.id))
          .map(requirement => task.planningSource ? requirement.id : `${requirement.name} ${requirement.value}`).join('、') })) : db.features;
      return {
        ...node, runId: `${id}:${child}:${current.revision}`,
        features, route,
        operations, orderWarnings: node.viewKey === 'routeReview' && !analysis ? routeOrderWarnings(db, task, route) : [], suggestions: analysis ? [] : db['parameter-suggestions'], summary: details.summary ?? (analysis ? null : taskQuota(db, task, route)),
        cuttingParameters: !analysis && isParameterNode(node) && details.material
          ? effectiveTaskRows(db, 'cutting-params', task)
            .filter(row => row.grade.toLowerCase() === details.material.toLowerCase() && route.some(op =>
              op.name.startsWith(row.operation) || (row.operation === '铣削' && op.name.includes('铣'))))
          : [],
        answers: details.parameterAnswers ?? [],
        missing: node.viewKey === 'features' ? taskMissingFields(task, details) : [], decisions: details.decisions,
        ...(node.viewKey === 'routeReview' && !analysis && details.recheck ? { recheck: true, proposedRoute: proposeIndependentInspection(route) } : {}),
      };
    }
    if (section === 'diagnostics') return taskDiagnostics(details);
    if (section === 'deliveries') return current.deliveries;
    return current;
  }

  if (section === 'deliveries') requireAction(user, 'task.send');
  else requireTaskOperation(user, task);
  if (!ownsTask(task, user)) throw new LocalApiError(403, 'FORBIDDEN', '只有任务创建人可以操作');
  if ((analysis || data.expectedRevision !== undefined) && data.expectedRevision !== current.revision) {
    throw new LocalApiError(409, 'STALE_REVISION', '任务已更新，请刷新后重试');
  }
  if (task.planningSource) {
    if (method === 'POST' && section === 'planning-input' && !child) {
      const binding = data.source ? freezeSource(task, details, planningSources.load(data.source)) : analysis;
      const input = freezeDevelopment(db, task, details, binding, data.conditions, user);
      task.revision = current.revision + 1;
      task.updatedAt = localTime();
      return getPlanningFacts(input);
    }
    if (method !== 'POST' || section !== 'inference' || child !== 'draft') {
      throw new LocalApiError(409, 'DEVELOPMENT_ONLY', '开发任务只允许冻结输入与本地试运行，禁止发布和下发。');
    }
  }
  if (analysis && section === 'inference' && method === 'POST') {
    if (task.status === 'COMPLETED') throw new LocalApiError(409, 'TASK_READ_ONLY', '已确认任务为只读。');
    const input = verifiedPlanningInput(details, analysis);
    if (child === 'supersede') return formalSupersession(db, task, details, analysis, input, data, user, releasePolicy);
    const previous = details.inference;
    if (child === 'preview') {
      const preview = previewInference(previous, input, data, current.revision);
      details.inferencePreview = preview;
      return preview;
    }
    const preview = details.inferencePreview;
    if (child === 'apply' && (!preview || preview.id !== data.previewId || preview.revision !== current.revision)) {
      throw new LocalApiError(409, 'STALE_INFERENCE_PREVIEW', '工序修改预览已失效。');
    }
    const regenerating = child === 'ai-regenerate';
    if (regenerating && (!agentPlan || previous?.inputSha256 !== input.sha256 || previous?.status !== 'WAITING_ROUTE_REVIEW'
      || previous.route.confirmedBy || previous.route.id !== data.routeRevisionId)) {
      throw new LocalApiError(409, 'STALE_ROUTE', '请从当前待确认的候选路线重新推理。');
    }
    const stagedInput = regenerating ? agentPlan.refreshSnapshot : null;
    const inferenceInput = stagedInput ? verifiedPlanningInput({ planningInputs: [stagedInput] }, analysis) : input;
    const result = changeInference(previous, inferenceInput, regenerating ? 'ai-draft' : child,
      { ...data, preview, ...(regenerating && { geometryMode: previous.geometryMode }) }, user.person.id,
      trustedGeometry, releasePolicy, db.resources, agentPlan);
    if (result !== previous) {
      if (stagedInput) {
        details.planningInputs.push(stagedInput);
        delete details.planningConditionHash;
      }
      if (previous && result.id !== previous.id) (details.inferenceHistory ??= []).push(previous);
      details.inference = result;
      if (result.snapshot?.purpose === 'FORMAL') details.finalSnapshotId = result.snapshot.id;
      delete details.inferencePreview;
      task.revision = current.revision + 1;
      task.updatedAt = localTime();
    }
    return result;
  }
  if (analysis && ['finalize', 'deliveries'].includes(section)) {
    if (section === 'deliveries' && prepareDelivery && method === 'POST' && !child) {
      return prepareReleaseDelivery(details, verifiedPlanningInput(details, analysis), releasePolicy, db.resources,
        data.finalSnapshotId, data.deliveryToken, user.person.id);
    }
    throw new LocalApiError(409, 'FINAL_PLANNING_BLOCKED', '正式工艺需要经过工艺校验、三库版本确认和审批。');
  }
  if (analysis && details.inference && ['nodes', 'route', 'process'].includes(section)) {
    throw new LocalApiError(409, 'INFERENCE_REQUIRED', '此 CAD 任务已进入工艺推理，请使用版本化的推理操作。');
  }
  if (analysis && section === 'planning-input' && !child && method === 'POST') {
    if (task.status === 'COMPLETED' || details.inference?.snapshot?.purpose === 'FORMAL') throw new LocalApiError(409, 'TASK_READ_ONLY', '已确认任务为只读。');
    const selection = resolvePlanningCatalog(db, analysis, data.conditions);
    const input = planningSnapshot(db, task, details, analysis, preparePlanningConditions(selection.conditions, selection), user);
    details.material = input.material.grade;
    if (!db['task-details'].includes(details)) db['task-details'].push(details);
    task.revision = current.revision + 1;
    return getPlanningFacts(input);
  }
  if (analysis && (section !== 'nodes' || currentNode?.viewKey !== 'features')
    && verifiedPlanningInput(details, analysis).validation.readiness === 'draft') {
    throw new LocalApiError(409, 'PLANNING_INPUT_BLOCKED', '当前输入仍有阻断项。');
  }
  details.suggestionCount = analysis ? 0 : db['parameter-suggestions'].length;
  if (section === 'deliveries') {
    if (task.status !== 'COMPLETED' || data.finalSnapshotId !== current.finalSnapshotId) throw new Error('请先确认同一工艺快照');
    const previous = idempotencyKey && current.deliveries.find(item => item.idempotencyKey === idempotencyKey);
    if (previous || current.deliveryStatus === 'SENT') return previous || current.deliveries.at(-1);
    const attempt = { id: newId('DL'), status: current.deliveryStatus === 'FAILED' ? 'SENT' : 'FAILED', at: localTime() };
    if (idempotencyKey) attempt.idempotencyKey = idempotencyKey;
    if (attempt.status === 'SENT') {
      attempt.receipt = newId('RC');
      db.instances ??= [];
      if (!db.instances.some(item => item.sourceTask === id)) {
        const route = routeForTask();
        const snapshot = route.map(step => ({ ...step, ...operations.find(op => op.code === step.code) }));
        db.instances.unshift({ id: newId('IN'), sourceTask: id, part: task.part, scene: task.scene,
          material: details.material, confirmedBy: details.confirmedBy ?? task.owner, createdAt: localTime(),
          opCount: snapshot.length, totalHours: details.summary?.minutes, credibility: '已发送',
          route: structuredClone(snapshot), refs: [...new Set(snapshot.flatMap(item => [...(item.refs ?? []),
            ...(item.basis?.match(/[KR]-\d+/g) ?? [])]))], deviations: structuredClone(details.deviations ?? []) });
      }
    }
    details.deliveries = [...current.deliveries, attempt];
    details.deliveryStatus = attempt.status;
  } else {
    if (task.status === 'COMPLETED') throw new Error('已确认任务为只读');
    if (section === 'process' && child === 'patch-preview') {
      if (analysis && !data.patch) throw new LocalApiError(422, 'CAD_STRUCTURED_PATCH_REQUIRED', '请提交带工序编号的结构化修改。');
      const patch = data.patch ?? patchForInstruction(data.instruction, operations);
      if (!operations.some(operation => operation.code === patch.code)) throw new Error('修改的工序不存在');
      const { code, device, tool, fixture, parameters, steps } = patch;
      const fields = Object.fromEntries(Object.entries({ code, device, tool, fixture, parameters, steps }).filter(([, value]) => value !== undefined));
      const preview = { previewId: newId('PV'), patch: fields, change: fields, revision: current.revision };
      details.preview = preview;
      if (!db['task-details'].includes(details)) db['task-details'].push(details);
      return preview;
    }
    if (section === 'process' && child === 'patch-apply') {
      if (details.preview?.previewId !== data.previewId || details.preview.revision !== current.revision) throw new Error('修改预览已失效');
      const patch = details.preview.patch;
      if (!patch) throw new Error('当前本地数据模式仅支持结构化工序修改');
      details.operations = operations.map(item =>
        item.code === patch.code ? { ...item, ...patch, changeReason: data.reason } : item);
      const original = operations.find(item => item.code === patch.code);
      const keys = ['device', 'tool', 'fixture', 'parameters', 'steps'].filter(key => patch[key] !== undefined && JSON.stringify(original[key]) !== JSON.stringify(patch[key]));
      (details.deviations ??= []).push(...keys.map(key => ({
        operation: `${original.code} ${original.name}`, original: typeof original[key] === 'string' ? original[key] : JSON.stringify(original[key]),
        actual: typeof patch[key] === 'string' ? patch[key] : JSON.stringify(patch[key]), reason: data.reason,
        by: user.person.name, at: localTime(), outcome: '已采纳',
      })));
      details.preview = null;
      task.revision = current.revision + 1;
    } else if (section === 'finalize') {
      if (currentNode?.viewKey !== 'finalReview') throw new Error('请先完成前序节点');
      details.finalSnapshotId = newId('SNAP');
      details.operations = structuredClone(operations);
      details.route ??= structuredClone(routeForTask());
      details.summary ??= taskQuota(db, task, details.route);
      details.confirmedBy = user.person.name;
      task.status = 'COMPLETED';
      task.todoCount = 0;
      task.revision = current.revision + 1;
    } else if (section === 'route') {
      if (currentNode?.viewKey !== 'routeReview') throw new Error('当前节点不允许确认路线');
      const existingRoute = routeForTask();
      const route = data.operations ?? (!analysis && details.recheck ? proposeIndependentInspection(existingRoute) : existingRoute);
      if (!Array.isArray(route) || !route.length || route.some(item => !item?.code || !item.name) ||
          new Set(route.map(item => item.code)).size !== route.length) throw new Error('每道工序须具备名称和唯一编号');
      const blocked = analysis ? [] : routeOrderWarnings(db, task, route).filter(rule => rule.level === '强制');
      if (blocked.length) throw new LocalApiError(422, 'INVALID_ROUTE_ORDER', blocked.map(rule => `${rule.id} ${rule.title}`).join('；'));
      details.previousRoute = existingRoute;
      details.route = route;
      details.operations = buildOperations(route, operations);
      details.recheck = false;
      refreshTask(task, details, nodes, current.stage + 1);
    } else if (section === 'nodes' && child === task.nodeKey) {
      if (command === 'retry') {
        if (task.status !== 'FAILED') throw new Error('当前节点无需重试');
        refreshTask(task, details, nodes, current.stage);
      } else if (command === 'actions' && current.stage < nodes.length - 1) {
        if (currentNode.viewKey === 'features' && taskMissingFields(task, details).some(item => !item.optional && !data.answers?.some(answer => answer.itemKey === item.itemKey && answer.value))) {
          throw new Error('请补齐当前轮次的必填项');
        }
        if (isParameterNode(currentNode)) {
          const suggestions = analysis ? [] : db['parameter-suggestions'];
          if (suggestions.some(item => !data.answers?.some(answer =>
            answer.itemKey === item.key && (answer.value || answer.resolution === 'WAIT_FOR_RESOURCE' || answer.choiceId === 'wait')))) {
            throw new Error('请核对所有参数建议');
          }
          details.parameterAnswers = data.answers;
          const deviations = data.answers.filter(answer => answer.resolution === 'MANUAL_VALUE').flatMap(answer => {
            const item = suggestions.find(entry => entry.key === answer.itemKey);
            return item && item.suggestedValue !== answer.value ? [{ operation: item.operation, original: item.suggestedValue,
              actual: answer.value, reason: answer.reason || '人工填写参数', by: user.person.name, at: localTime(), outcome: '已采纳' }] : [];
          });
          details.deviations = [...(details.deviations ?? []).filter(item => item.kind !== 'parameter'),
            ...deviations.map(item => ({ ...item, kind: 'parameter' }))];
          if (data.answers.some(answer => answer.resolution === 'WAIT_FOR_RESOURCE' || answer.choiceId === 'wait')) {
            Object.assign(task, { status: 'WAITING_INPUT', todoCount: 1, todoText: '等待补录资源编号', revision: current.revision + 1 });
            if (!db['task-details'].includes(details)) db['task-details'].push(details);
            return taskDetail(db, task, user);
          }
        }
        if (currentNode.viewKey === 'features') {
          if (analysis) {
            const values = Object.fromEntries((data.answers ?? []).map(({ itemKey, value }) => [itemKey, value]));
            const selection = resolvePlanningCatalog(db, analysis, { ...values, ...(data.conditions ?? {}) });
            const conditions = preparePlanningConditions(selection.conditions, selection);
            const input = planningSnapshot(db, task, details, analysis, conditions, user);
            if (input.validation.readiness === 'draft') throw new LocalApiError(409, 'PLANNING_INPUT_BLOCKED', '工艺输入仍有阻断项，请查看任务输入校验。');
            details.material = input.material.grade;
          }
          if (details.missing?.length && !details.inputTemplate) details.inputTemplate = details.missing;
          details.missingAnswers = data.answers ?? [];
          if (!analysis) details.material = details.missingAnswers.find(answer => answer.itemKey === 'material')?.value ?? details.material;
          details.missing = [];
        }
        refreshTask(task, details, nodes, current.stage + 1);
      } else throw new Error('当前节点无法提交该操作');
    } else throw new Error('任务状态已变化，请刷新');
  }

  const input = analysis ? details.planningInputs?.at(-1) : null;
  details.decisions = [...(details.decisions ?? []), { at: localTime(), title: task.currentNode, desc: data.reason ?? '已记录本次操作',
    ...(input && { inputId: input.inputId, inputSha256: input.sha256 }) }];
  if (!db['task-details'].includes(details)) db['task-details'].push(details);
  return taskDetail(db, task, user);
}

