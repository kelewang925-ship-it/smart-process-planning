// @vitest-environment node
import { expect, test } from 'vitest';
import { jsonSha256 } from './manufacturingModel.js';
import { taskRequest } from '../localTasks.js';

const user = { person: { id: 'owner' }, allowedActions: ['task.read', 'task.operate', 'task.send'] };

function publishedTask() {
  const task = { id: 'P', ownerId: 'owner', analysisResultId: 'A', analysisResultVersion: 1,
    workflowVersionId: 'W', nodeKey: 'features', revision: 1 };
  const model = { schemaVersion: 2, source: { jobId: 'J', lineageId: 'J', reviewRevision: 1 },
    part: { material: '45' }, validation: { blockingIssues: [], issues: [] },
    features: [
      { id: 'F1', name: '主外圆', code: 'SHAFT_OUTER_CYLINDER', status: 'confirmed', childFeatureIds: [], faceIds: ['S1'], parameters: { diameterMm: 40 } },
      { id: 'F2', name: '径向孔', code: 'SHAFT_RADIAL_HOLE', status: 'confirmed', childFeatureIds: [], faceIds: ['S2'], parameters: { diameterMm: 5 } },
    ], requirements: [], relations: [], datums: [], globalRequirements: [] };
  const payload = { schemaVersion: 2, manufacturingModel: model };
  const archive = { id: 'A', taskId: 'P', ownerId: 'owner', version: 1, status: 'published', jobId: 'J', lineageId: 'J', reviewRevision: 1,
    payload, modelSha256: jsonSha256(model), payloadSha256: jsonSha256(payload) };
  const db = { tasks: [task], 'task-details': [{ taskId: 'P' }], 'cad-results': [archive],
    'workflow-versions': [{ id: 'W', nodes: [{ key: 'features', viewKey: 'features' }] }] };
  const post = (section, action, body = {}) => taskRequest(db, ['tasks', 'P', section, action], 'POST',
    { expectedRevision: task.revision, ...body }, user);
  post('planning-input', undefined, { conditions: { blank: '棒料', blankSource: '试验棒料', blankDimensionsMm: [50, 100], batchSize: 1 } });
  return { task, db, run: (action, body) => post('inference', action, body), post };
}

test('does not require batch size for new or previously frozen CAD planning inputs', () => {
  const { db, post } = publishedTask();
  const input = post('planning-input', undefined, { conditions: { blank: '棒料', blankSource: '毛坯证明' } });
  expect(input.validation.finalBlockingIssues).not.toContain('PRODUCTION_BATCH_UNKNOWN');
  const frozen = db['task-details'][0].planningInputs.at(-1);
  frozen.validation.finalBlockingIssues.push('PRODUCTION_BATCH_UNKNOWN');
  frozen.validation.assumptions.push('PRODUCTION_BATCH_UNKNOWN');
  const { sha256: _previous, ...payload } = frozen;
  frozen.sha256 = jsonSha256(payload);
  const read = taskRequest(db, ['tasks', 'P', 'inference'], 'GET', undefined, user).input;
  expect(read.sha256).toBe(frozen.sha256);
  expect(read.validation.finalBlockingIssues).toEqual(['CATALOG_UNVERIFIED']);
  expect(read.validation.assumptions).toEqual([]);
  expect(frozen.validation.finalBlockingIssues).toContain('PRODUCTION_BATCH_UNKNOWN');
});

test('freezes records shared with a specific part type without broadening unrelated records', () => {
  const { task, db } = publishedTask();
  task.part = '非回转体活塞杆';
  const active = { status: '生效', reviewStatus: 'approved', scope: '企业级' };
  const additionalPartTypes = [task.part];
  db.knowledge = [{ ...active, id: 'K-SHARED', parts: '轴类', additionalPartTypes }, { ...active, id: 'K-OTHER', parts: '轴类' }];
  db.rules = [{ ...active, id: 'R-SHARED', partType: '活塞杆', additionalPartTypes }, { ...active, id: 'R-OTHER', partType: '活塞杆' }];
  const operator = { ...user, allowedActions: [...user.allowedActions, 'knowledge.read', 'rule.read'] };
  taskRequest(db, ['tasks', 'P', 'planning-input'], 'POST', { expectedRevision: task.revision,
    conditions: { blank: '棒料', blankSource: '试验棒料', blankDimensionsMm: [50, 100] } }, operator);
  const selected = db['task-details'][0].planningInputs.at(-1).catalogVersions;
  expect(selected.knowledge?.snapshot.map(row => row.id)).toEqual(['K-SHARED']);
  expect(selected.rules?.snapshot.map(row => row.id)).toEqual(['R-SHARED']);
});

test('keeps the AI outline separate from detailed operations and inserts the selected stock preparation first', () => {
  const { task, db } = publishedTask();
  const stage = (id, name, method, featureIds = []) => ({ id, name, method, number: id === 'S1' ? '10' : '20',
    stage: method === 'INSPECT' ? 'INSPECTION' : 'FINAL_FORM', featureIds, requirementIds: [] });
  const outline = [stage('S1', '轴身及孔加工', 'TURN', ['F1', 'F2']), stage('S2', '检验', 'INSPECT', ['F1', 'F2'])];
  const apply = (action, data, result) => taskRequest(db, ['tasks', 'P', 'inference', action], 'POST',
    { expectedRevision: task.revision, ...data }, user, undefined, undefined, undefined, undefined, undefined, false, result);
  const draft = apply('ai-draft', {}, { operations: outline, source: { type: 'AI' } });
  expect(draft.route.operations.map(row => row.name)).toEqual(['下料', '轴身及孔加工', '检验']);
  expect(draft.checkpoints).toEqual([]);
  const detailed = [stage('turn', '精车', 'TURN', ['F1']), stage('drill', '钻孔', 'DRILL', ['F2']), stage('qc', '成品检验', 'INSPECT', ['F1', 'F2'])]
    .map((row, index) => ({ ...row, number: String(index * 10 + 10), phaseId: index === 2 ? 'S2' : 'S1',
      plannedSteps: row.featureIds.map(featureId => ({ featureId, name: row.name })) }));
  const confirmed = apply('ai-review', { routeRevisionId: draft.route.id, operations: draft.route.operations }, { operations: detailed, source: { type: 'AI' } });
  expect(confirmed.outline.operations.map(row => row.name)).toEqual(['下料', '轴身及孔加工', '检验']);
  expect(confirmed.route.operations.map(row => row.name)).toEqual(['下料', '精车', '钻孔', '成品检验']);
  const executed = apply('execute-all', { routeRevisionId: confirmed.route.id });
  expect(executed.checkpoints[1].steps[0]).toMatchObject({ name: '精车', featureId: 'F1', target: { diameterMm: 40 } });
});

test('starts a drawing trial from an unlocked final review while retaining the reviewed process and prior report', () => {
  const { run, db } = publishedTask();
  const draft = run('draft');
  const { route } = run('review', { routeRevisionId: draft.route.id });
  const prior = run('execute-all', { routeRevisionId: route.id });
  expect(prior.status).toBe('WAITING_FINAL_REVIEW');

  const drawing = run('enable-geometry', { routeRevisionId: route.id, reportId: prior.report.id });
  expect(drawing).toMatchObject({ geometryMode: 'L2', route: prior.route, report: null, snapshot: null, status: 'RUNNING' });
  expect(drawing.id).not.toBe(prior.id);
  expect(drawing.checkpoints).toEqual(prior.checkpoints.map(row => ({ ...row, geometry: { status: 'PENDING' } })));
  expect(db['task-details'][0].inferenceHistory).toContainEqual(prior);
  expect(() => run('finalize', { reportId: prior.report.id })).toThrow(expect.objectContaining({ code: 'INFERENCE_REVIEW_REQUIRED' }));
});

test('freezes feature assignments before stepping through versioned workpiece checkpoints and confirming a trial', () => {
  const { run, post, db } = publishedTask();
  const draft = run('draft');
  expect(draft.status).toBe('WAITING_ROUTE_REVIEW');
  expect(draft.route.operations.map(row => row.featureIds)).toEqual([['F1'], ['F2'], ['F1', 'F2']]);
  expect(() => run('execute')).toThrow(expect.objectContaining({ code: 'ROUTE_NOT_CONFIRMED' }));
  expect(() => run('review', { routeRevisionId: draft.route.id, operations: draft.route.operations.slice(1) }))
    .toThrow(expect.objectContaining({ code: 'ROUTE_BLOCKED' }));
  const confirmed = run('review', { routeRevisionId: draft.route.id });
  const first = run('execute', { routeRevisionId: confirmed.route.id, operationId: confirmed.route.operations[0].id });
  expect(first.checkpoints).toHaveLength(1);
  db['task-details'][0] = JSON.parse(JSON.stringify(db['task-details'][0]));
  const second = run('execute', { routeRevisionId: confirmed.route.id, operationId: confirmed.route.operations[1].id });
  expect(second.checkpoints[1].inputStateId).toBe(first.checkpoints[0].state.id);
  const finished = run('execute', { routeRevisionId: confirmed.route.id, operationId: confirmed.route.operations[2].id });
  expect(finished.status).toBe('WAITING_FINAL_REVIEW');
  const locked = run('finalize', { reportId: finished.report.id });
  expect(locked.snapshot).toMatchObject({ purpose: 'TRIAL', routeRevisionId: confirmed.route.id });
  expect(() => post('deliveries', undefined, { finalSnapshotId: locked.snapshot.id }))
    .toThrow(expect.objectContaining({ code: 'FINAL_PLANNING_BLOCKED' }));
  expect(taskRequest(db, ['tasks'], 'GET', undefined, user)[0]).toMatchObject({ status: 'TRIAL_CONFIRMED', todoCount: 0 });
  expect(taskRequest(db, ['tasks', 'P'], 'GET', undefined, user)).toMatchObject({ status: 'TRIAL_CONFIRMED', finalSnapshotId: null });
  const drawingTrial = run('draft', { geometryMode: 'L2' });
  expect(drawingTrial).toMatchObject({ geometryMode: 'L2', status: 'WAITING_ROUTE_REVIEW', snapshot: null });
  expect(drawingTrial.route.operations).toEqual(locked.route.operations);
  expect(db['task-details'][0].inferenceHistory).toContainEqual(locked);
});

test('orders a route by the applicable frozen force rule and blocks a manual violation', () => {
  const { db, run, post } = publishedTask();
  db.rules = [{ id: 'R', title: '试验先钻后车', status: '生效', enabled: true, reviewStatus: 'approved',
    ruleType: 'order', scope: '企业级', partType: '全部', requirementLevel: '强制', order: { before: '钻孔', after: '车削' } }];
  user.allowedActions.push('rule.read');
  try {
    post('planning-input', undefined, { conditions: { blank: '棒料', blankSource: '试验棒料', blankDimensionsMm: [50, 100], batchSize: 1 } });
    db.rules = [];
    const draft = run('draft');
    expect(draft.route.operations.map(row => row.method)).toEqual(['DRILL', 'TURN', 'INSPECT']);
    const [drill, turn, inspect] = draft.route.operations;
    expect(() => run('review', { routeRevisionId: draft.route.id,
      operations: [{ ...turn, name: '工序 A' }, { ...drill, name: '工序 B' }, inspect] }))
      .toThrow(expect.objectContaining({ code: 'ROUTE_BLOCKED' }));
  } finally {
    user.allowedActions.pop();
  }
});

test('invalidates only checkpoints downstream of a changed target and rejects stale reviews', () => {
  const { run } = publishedTask();
  const draft = run('draft');
  const route = run('review', { routeRevisionId: draft.route.id }).route;
  for (const operation of route.operations) run('execute', { routeRevisionId: route.id, operationId: operation.id });
  const old = run('execute', { routeRevisionId: route.id, operationId: route.operations[0].id });
  const preview = run('preview', { routeRevisionId: route.id, operationId: route.operations[1].id,
    targets: { F2: { diameterMm: 4 } } });
  expect(preview.affectedOperationIds).toEqual(route.operations.slice(1).map(row => row.id));
  const edited = run('apply', { previewId: preview.id, reason: '试验中间尺寸', routeRevisionId: route.id });
  expect(edited.checkpoints).toEqual(old.checkpoints.slice(0, 1));
  expect(() => run('finalize', { reportId: old.report.id })).toThrow(expect.objectContaining({ code: 'INFERENCE_REVIEW_REQUIRED' }));
  const rerun = run('execute', { routeRevisionId: route.id, operationId: route.operations[1].id });
  expect(rerun.checkpoints[1].steps[0].target).toMatchObject({ diameterMm: 4 });
  expect(rerun.checkpoints[1].inputStateId).toBe(old.checkpoints[0].state.id);
});

test('requires trusted geometry before an L2 run can advance', () => {
  const { run } = publishedTask();
  const draft = run('draft', { geometryMode: 'L2' });
  expect(draft.geometryMode).toBe('L2');
  const route = run('review', { routeRevisionId: draft.route.id }).route;
  const first = run('execute', { routeRevisionId: route.id, operationId: route.operations[0].id });
  expect(first.checkpoints[0].geometry.status).toBe('PENDING');
  expect(() => run('execute', { routeRevisionId: route.id, operationId: route.operations[1].id }))
    .toThrow(expect.objectContaining({ code: 'WORKPIECE_GEOMETRY_REQUIRED' }));
  expect(() => run('attach-geometry', { routeRevisionId: route.id, checkpointId: first.checkpoints[0].id, artifact: { id: 'fake' } }))
    .toThrow(expect.objectContaining({ code: 'GEOMETRY_RESULT_REQUIRED' }));
});

test('infers the rest of a confirmed L2 route when an existing checkpoint is still waiting for geometry', () => {
  const { run, task, db } = publishedTask();
  const draft = run('draft', { geometryMode: 'L2' });
  const { route } = run('review', { routeRevisionId: draft.route.id });
  const first = run('execute', { routeRevisionId: route.id, operationId: route.operations[0].id });
  const data = { expectedRevision: task.revision, routeRevisionId: route.id, checkpointId: first.checkpoints[0].id };
  const failed = taskRequest(db, ['tasks', 'P', 'inference', 'attach-geometry'], 'POST', data, user,
    undefined, undefined, undefined, { status: 'PENDING', lastError: { code: 'WORKPIECE_CALCULATION_FAILED' } });

  const complete = run('execute-all', { routeRevisionId: route.id });
  expect(complete.checkpoints.map(row => row.operationId)).toEqual(['OP-TURN', 'OP-DRILL', 'OP-INSPECT']);
  expect(complete.checkpoints[0]).toEqual(failed.checkpoints[0]);
  expect(complete.checkpoints[1].inputStateId).toBe(first.checkpoints[0].state.id);
  expect(complete.report).toBeNull();

  const attached = taskRequest(db, ['tasks', 'P', 'inference', 'attach-geometry'], 'POST',
    { ...data, expectedRevision: task.revision }, user, undefined, undefined, undefined, { id: 'first-artifact' });
  expect(attached.checkpoints.map(row => row.geometry.status)).toEqual(['READY', 'PENDING', 'PENDING']);
  expect(attached.checkpoints[0].geometry).toMatchObject({ id: 'first-artifact', attempts: 2 });
});

test('rejects intermediate processing without explicit dimensional targets', () => {
  const { run } = publishedTask();
  const draft = run('draft');
  const [turn, drill, inspect] = draft.route.operations;
  const { route } = run('review', { routeRevisionId: draft.route.id, operations: [
    { ...turn, id: 'ROUGH', number: '5', name: '粗车', stage: 'INTERMEDIATE' }, turn, drill, inspect,
  ] });
  expect(() => run('execute', { routeRevisionId: route.id, operationId: 'ROUGH' }))
    .toThrow(expect.objectContaining({ code: 'INTERMEDIATE_TARGET_REQUIRED' }));
  const preview = run('preview', { routeRevisionId: route.id, operationId: 'ROUGH', targets: { F1: { radialAllowanceMm: 1 } } });
  run('apply', { routeRevisionId: route.id, previewId: preview.id, reason: '精车预留' });
  expect(run('execute', { routeRevisionId: route.id, operationId: 'ROUGH' }).checkpoints[0].steps[0].target)
    .toEqual({ radialAllowanceMm: 1 });
});

test('reuses the unchanged prefix after a revised route is confirmed again', () => {
  const { run } = publishedTask();
  const draft = run('draft');
  const confirmed = run('review', { routeRevisionId: draft.route.id }).route;
  for (const operation of confirmed.operations) run('execute', { routeRevisionId: confirmed.id, operationId: operation.id });
  const revision = run('reopen', { routeRevisionId: confirmed.id });
  const operations = revision.route.operations.map((row, index) => index === 1 ? { ...row, name: '更新钻孔工序' } : row);
  const result = run('review', { routeRevisionId: revision.route.id, operations });
  expect(result.checkpoints).toHaveLength(1);
  expect(result.checkpoints[0]).toMatchObject({
    routeRevisionId: result.route.id, reusedFromCheckpointId: revision.checkpointHistory[0].id,
    state: { id: revision.checkpointHistory[0].state.id },
  });
  expect(result.status).toBe('RUNNING');
});

test('uses the CAD execution scope frozen with the published workflow version', () => {
  const { db, run, post } = publishedTask();
  db['workflow-versions'][0].inferenceExecution = { geometryPolicy: 'REQUIRED' };
  const input = post('planning-input', undefined, { conditions: { blank: '棒料', blankSource: '样件棒料', blankDimensionsMm: [50, 100], batchSize: 1 } });
  expect(input.workflowExecution.geometryModes).toEqual(['L2']);
  db['workflow-versions'][0].inferenceExecution = { geometryPolicy: 'STRUCTURED_ONLY' };
  expect(() => run('draft', { geometryMode: 'STRUCTURED' })).toThrow(expect.objectContaining({ code: 'INVALID_GEOMETRY_MODE' }));
  expect(run('draft').geometryMode).toBe('L2');
});

test('selects a verified tool without invalidating unchanged workpiece states', () => {
  const { db, run, post } = publishedTask();
  db.resources = [{ id: 'TOOL', name: '经核验的试验车刀', categoryCode: 'CT', typeCode: 'CT-TURNING', version: 1,
    recordLevel: 'asset', availabilityStatus: 'available', reviewStatus: 'approved', attributes: {}, verifiedCapabilities: [
      { result: 'matched', sourceRef: 'verification-1', methodCodes: ['TURN'], featureCodes: ['SHAFT_OUTER_CYLINDER'], materialCodes: ['45'] },
    ] }];
  user.allowedActions.push('resource.read');
  try {
    post('planning-input', undefined, { conditions: { blank: '棒料', blankSource: '试验棒料', blankDimensionsMm: [50, 100], batchSize: 1 } });
  } finally { user.allowedActions.pop(); }
  const draft = run('draft');
  const { route } = run('review', { routeRevisionId: draft.route.id });
  const [turn, drill] = route.operations;
  run('execute', { routeRevisionId: route.id, operationId: turn.id });
  const before = run('execute', { routeRevisionId: route.id, operationId: drill.id });
  expect(() => run('preview', { routeRevisionId: route.id, operationId: turn.id, resourceIds: ['UNKNOWN'] }))
    .toThrow(expect.objectContaining({ code: 'INVALID_OPERATION_RESOURCE' }));
  const preview = run('preview', { routeRevisionId: route.id, operationId: turn.id, resourceIds: ['TOOL'] });
  expect(preview.affectedOperationIds).toEqual([]);
  const changed = run('apply', { routeRevisionId: route.id, previewId: preview.id, reason: '选择已核验车刀' });
  expect(changed.checkpoints[0].resources.selectedRefs[0].id).toBe('TOOL');
  expect(changed.checkpoints.map(row => row.state.id)).toEqual(before.checkpoints.map(row => row.state.id));
});
