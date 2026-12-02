import { effectiveTaskRows, routeOrderWarnings, similarInstances, taskQuota } from './localProcessData.js';
import { activeMasterRows } from './localMasterData.js';
import { LocalApiError, localTime, newId, requireAction, requiredRow } from './demoTransport.js';
import { versionId } from './localWorkflows.js';
import { releasedCadFacts } from './cad/cadResultSnapshot.js';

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
  const nodes = taskNodes(db, task);
  const stage = Math.max(0, nodes.findIndex(node => node.key === task.nodeKey));
  return {
    ...defaults, ...task, taskId: task.id, stage, revision: task.revision ?? 1,
    currentNodeKey: task.nodeKey, nodes, deliveryStatus: defaults?.deliveryStatus ?? 'NOT_SENT',
    deliveries: defaults?.deliveries ?? [], finalSnapshotId: defaults?.finalSnapshotId ?? (task.status === 'COMPLETED' ? `SNAP-${task.id}` : null),
    allowedActions: task.owner === user.person.name ? user.allowedActions : [],
  };
}

function refreshTask(task, details, nodes, stage) {
  const current = nodes[stage];
  if (!current) throw new Error('所选工作流没有可执行节点');
  Object.assign(task, {
    nodeKey: current.key, currentNode: current.label, status: NODE_STATES[current.viewKey] ?? 'RUNNING',
    todoCount: current.viewKey === 'features' ? details.missing?.length ?? 0 : isParameterNode(current) ? details.suggestionCount : 0,
    todoText: null, updatedAt: localTime(), revision: (task.revision ?? 1) + 1,
  });
}

export function taskRequest(db, [area, id, section, child, command], method, data, user, idempotencyKey, publishedAnalysis) {
  if (area === 'files') {
    if (id || method !== 'POST') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '文件接口只支持上传');
    requireAction(user, 'task.create');
    const file = data?.get?.('file');
    if (!file?.name) throw new Error('请选择解析文件');
    const record = { fileId: newId('F'), name: file.name, size: file.size, ownerId: user.person.id };
    (db.files ??= []).push(record);
    return record;
  }

  if (id === 'options' && method === 'GET') {
    requireAction(user, 'task.create');
    return { sizeBands: [...new Set((db['time-quotas'] ?? []).map(row => row.sizeBand).filter(Boolean))] };
  }
  if (!id) {
    requireAction(user, method === 'GET' ? 'task.read' : 'task.create');
    if (method === 'GET') return db.tasks.filter(task => user.allowedActions.includes('task.read.all') || task.owner === user.person.name)
      .map(task => ({ ...task, similarInstances: user.allowedActions.includes('instance.read') ? similarInstances(db.instances, task).length : 0 }));
    if (method !== 'POST') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持创建或查询任务');
    const file = requiredRow(db.files ?? [], 'fileId', data.fileId);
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
      id: taskId, code: data.code || taskId, owner: user.person.name, part: part.name, scene: scene.name,
      workflow: workflow.name, workflowVersion: version.version, workflowVersionId: versionId(version),
      partTypeId: part.id, sceneId: scene.id, fileId: file.fileId, fileName: file.name, revision: 0, createdAt: localTime(), sizeBand, quotaSettings, masterRows,
      ...(reference && { referenceInstanceId: reference.id }),
      ...(publishedAnalysis && { analysisResultId: publishedAnalysis.id, analysisResultVersion: publishedAnalysis.version }),
    };
    const nodes = taskNodes(db, task);
    const example = db['task-details'].find(item => item.inputTemplate?.length || item.missing?.length);
    const missing = publishedAnalysis ? [{ itemKey: 'material', label: '材料', hint: '请依据图纸或材料证明填写。' }]
      : example?.inputTemplate ?? example?.missing ?? [];
    const details = {
      taskId, missing: structuredClone(missing), decisions: [], deliveryStatus: 'NOT_SENT',
      suggestionCount: publishedAnalysis ? 0 : db['parameter-suggestions'].length,
      ...(publishedAnalysis && { route: [], operations: [] }),
      ...(reference && { route: structuredClone(reference.route), operations: buildOperations(reference.route, reference.route) }),
    };
    refreshTask(task, details, nodes, 0);
    db.tasks.unshift(task);
    db['task-details'].push(details);
    return { taskId };
  }

  requireAction(user, 'task.read');
  const task = requiredRow(db.tasks, 'id', id);
  if (task.owner !== user.person.name && !user.allowedActions.includes('task.read.all')) throw new Error('任务不在当前账号的访问范围内');
  const details = db['task-details'].find(item => item.taskId === id) ?? { taskId: id, decisions: [] };
  const analysis = task.analysisResultId && (db['cad-results'] ?? []).find(row => row.id === task.analysisResultId && row.taskId === task.id);
  const current = taskDetail(db, task, user);
  const nodes = current.nodes;
  const currentNode = nodes[current.stage];
  const operations = details.operations ?? db['operation-details'];
  if (method === 'GET') {
    if (section === 'nodes') {
      const node = requiredRow(nodes, 'key', child);
      if (nodes.indexOf(node) > current.stage) throw new Error('该节点尚未开始');
      const route = details.route ?? db['route-operations'];
      const cad = analysis ? releasedCadFacts(analysis.payload) : null;
      const features = cad ? cad.features.map(row => ({ ...row, label: row.name ?? row.type,
        sourceRef: `${analysis.id} V${analysis.version} · ${row.id}`,
        requirement: cad.requirements.filter(requirement => requirement.featureIds.includes(row.id))
          .map(requirement => `${requirement.name} ${requirement.value}`).join('、') })) : task.analysisResultId ? [] : db.features;
      return {
        ...node, runId: `${id}:${child}:${current.revision}`,
        features, route,
        operations, orderWarnings: node.viewKey === 'routeReview' ? routeOrderWarnings(db, task, route) : [], suggestions: task.analysisResultId ? [] : db['parameter-suggestions'], summary: details.summary ?? taskQuota(db, task, route),
        cuttingParameters: isParameterNode(node) && details.material
          ? effectiveTaskRows(db, 'cutting-params', task)
            .filter(row => row.grade.toLowerCase() === details.material.toLowerCase() && route.some(op =>
              op.name.startsWith(row.operation) || (row.operation === '铣削' && op.name.includes('铣'))))
          : [],
        answers: details.parameterAnswers ?? [],
        missing: node.viewKey === 'features' ? details.missing ?? [] : [], decisions: details.decisions,
        ...(node.viewKey === 'routeReview' && details.recheck ? { recheck: true, proposedRoute: proposeIndependentInspection(route) } : {}),
      };
    }
    if (section === 'diagnostics') return details.decisions;
    if (section === 'deliveries') return current.deliveries;
    return current;
  }

  requireAction(user, section === 'deliveries' ? 'task.send' : 'task.operate');
  if (task.owner !== user.person.name) throw new Error('只有任务创建人可以操作');
  if (data.expectedRevision !== undefined && data.expectedRevision !== current.revision) {
    throw new LocalApiError(409, 'STALE_REVISION', '任务已更新，请刷新后重试');
  }
  details.suggestionCount = db['parameter-suggestions'].length;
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
        const route = details.route ?? db['route-operations'];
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
      details.route ??= structuredClone(db['route-operations']);
      details.summary ??= taskQuota(db, task, details.route);
      details.confirmedBy = user.person.name;
      task.status = 'COMPLETED';
      task.todoCount = 0;
      task.revision = current.revision + 1;
    } else if (section === 'route') {
      if (currentNode?.viewKey !== 'routeReview') throw new Error('当前节点不允许确认路线');
      const existingRoute = details.route ?? db['route-operations'];
      const route = data.operations ?? (details.recheck ? proposeIndependentInspection(existingRoute) : existingRoute);
      if (!Array.isArray(route) || !route.length || route.some(item => !item?.code || !item.name) ||
          new Set(route.map(item => item.code)).size !== route.length) throw new Error('每道工序须具备名称和唯一编号');
      const blocked = routeOrderWarnings(db, task, route).filter(rule => rule.level === '强制');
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
        if (currentNode.viewKey === 'features' && details.missing?.some(item => !data.answers?.some(answer => answer.itemKey === item.itemKey && answer.value))) {
          throw new Error('请补齐当前轮次的必填项');
        }
        if (isParameterNode(currentNode)) {
          const suggestions = task.analysisResultId ? [] : db['parameter-suggestions'];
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
          if (details.missing?.length && !details.inputTemplate) details.inputTemplate = details.missing;
          details.missingAnswers = data.answers ?? [];
          details.material = details.missingAnswers.find(answer => answer.itemKey === 'material')?.value ?? details.material;
          details.missing = [];
        }
        refreshTask(task, details, nodes, current.stage + 1);
      } else throw new Error('当前节点无法提交该操作');
    } else throw new Error('任务状态已变化，请刷新');
  }

  details.decisions = [...(details.decisions ?? []), { at: localTime(), title: task.currentNode, desc: data.reason ?? '已记录本次操作' }];
  if (!db['task-details'].includes(details)) db['task-details'].push(details);
  return taskDetail(db, task, user);
}

