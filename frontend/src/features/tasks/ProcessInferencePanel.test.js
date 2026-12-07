import { createElement, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import ProcessInferencePanel from './ProcessInferencePanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('shows manufacturing blockers as page copy with their annotation references and archive link', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = {
    inputVersion: 1, blank: {}, material: {}, production: {},
    validation: { readiness: 'draft', blockingIssues: [
      'REQUIREMENT_CONFLICT', 'REQUIREMENT_PENDING', 'DATUM_REFERENCE_UNRESOLVED',
    ] },
    unresolved: [{ code: 'DATUM_REFERENCE_UNRESOLVED', ref: 'PMI:#11918' }],
  };
  render(createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, {
    model: { input }, task: { id: 'GY-1', analysisResultId: 'CAD-1' }, api: vi.fn(),
  })));
  expect(screen.getByText(/制造要求有冲突/)).toBeTruthy();
  expect(screen.getByText(/必核制造要求还未确认/)).toBeTruthy();
  expect(screen.getByText(/基准关联尚未确认/)).toBeTruthy();
  expect(screen.getByText(/PMI:#11918/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看任务绑定的零件解析档案' }).getAttribute('href')).toBe('/cad-results/CAD-1');
  expect(screen.queryByText(/REQUIREMENT_CONFLICT|REQUIREMENT_PENDING|DATUM_REFERENCE_UNRESOLVED/)).toBeNull();
});

test('allows a trial draft while displaying the deferred checks in the workbench', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 2, blank: {}, material: {}, production: {},
    validation: { readiness: 'ready_for_candidate_planning', blockingIssues: [],
      trialReviewItems: [{ code: 'REQUIREMENT_PENDING', ref: 'PMI:#42019', featureIds: ['F1'] }] } };
  render(createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, {
    model: { input }, task: { id: 'GY-1', analysisResultId: 'CAD-1' },
    editable: true, api: vi.fn().mockResolvedValue({}),
  })));
  expect(screen.getByText('可生成试推理草案，正式确认前须完成以下核对')).toBeTruthy();
  expect(screen.getByText(/PMI:#42019/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '生成试推理草案' }).disabled).toBe(false);
});

test('explains missing drawings and presents locked trial results in shop-floor terms', async () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 1, material: { grade: '40Cr' }, blank: { type: '棒料', dimensionsMm: [80, 650] },
    production: {}, validation: { readiness: 'ready_for_candidate_planning', blockingIssues: [] } };
  const operation = { id: 'OP-TURN', number: '20', name: '车削外圆', method: 'TURN', stage: 'FINAL_FORM',
    featureIds: ['F292'], requirementIds: [], datumIds: [], retainedFeatureIds: [] };
  const run = { id: 'trial', status: 'TRIAL_CONFIRMED', geometryMode: 'STRUCTURED', snapshot: { purpose: 'TRIAL', id: 'snap-test' },
    context: { features: [{ id: 'F292', name: '主外圆' }], requirements: [], datums: [] },
    route: { id: 'route', sequence: 2, operations: [operation], issues: [] },
    checkpoints: [{ operationId: operation.id, geometry: { status: 'NOT_CALCULATED' },
      steps: [{ id: 'step', featureId: 'F292', target: { diameterMm: 70 }, status: 'PLANNED' }], resources: { refs: [] } }],
    report: { blockerCount: 0, issues: [], verifiedScope: 'STRUCTURED_TRIAL' }, amendments: {} };
  const api = vi.fn().mockResolvedValue({});
  const renderPanel = currentRun => createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, {
    model: { input, run: currentRun, revision: 3 }, task: { id: 'GY-1', analysisResultId: 'CAD-1' }, api, editable: true, refresh: vi.fn(),
  }));
  const { rerender } = render(renderPanel(run));
  expect(screen.getByText('本次试验未生成工序图')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '最终确认' })).toBeTruthy();
  expect(screen.getByText('40Cr')).toBeTruthy();
  expect(screen.getByText('棒料 ⌀80 × 650 mm')).toBeTruthy();
  expect(screen.queryByText(/生产批量/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /工步与图模/ }));
  expect(screen.getByText('主外圆')).toBeTruthy();
  expect(screen.getByText('直径 ⌀70 mm')).toBeTruthy();
  expect(screen.queryByText('F292')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /最终确认/ }));
  fireEvent.click(screen.getByRole('button', { name: '沿用路线生成工序图' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith(expect.anything(), { data: { expectedRevision: 3, geometryMode: 'L2' } }));
  rerender(renderPanel({ ...run, geometryMode: 'L2', checkpoints: [{ ...run.checkpoints[0], geometry: {
    status: 'PENDING', lastError: { message: '当前几何算子不覆盖 BORE / SHAFT_STEPPED_AXIAL_BORE' },
  } }] }));
  fireEvent.click(screen.getByRole('button', { name: /工步与图模/ }));
  expect(screen.getByText(/当前几何引擎暂不支持这个加工部位/)).toBeTruthy();
  expect(screen.queryByText(/SHAFT_STEPPED_AXIAL_BORE/)).toBeNull();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:工序图'; }
    static revokeObjectURL() {}
  });
  api.mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  rerender(renderPanel({ ...run, geometryMode: 'L2',
    checkpoints: [{ ...run.checkpoints[0], geometry: {
      id: 'geometry', status: 'READY', hashes: { drawing: 'hash' }, models: {}, removedVolumeMm3: 0,
    } }],
  }));
  fireEvent.click(screen.getByRole('button', { name: '查看工序图' }));
  expect(await screen.findByRole('img', { name: '当前工序工程投影与计划尺寸' }, { timeout: 10000 })).toBeTruthy();
}, 30000);

test('keeps unfinished steps disabled until business results are available', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 1, blank: {}, material: {}, production: {},
    validation: { readiness: 'ready_for_candidate_planning', blockingIssues: [] } };
  render(createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, {
    model: { input }, task: { id: 'GY-1' }, api: vi.fn(),
  })));
  const steps = within(screen.getByRole('navigation', { name: '工艺推理步骤' }));
  expect(steps.getByRole('button', { name: /工艺路线/ }).getAttribute('aria-current')).toBe('step');
  expect(screen.getByRole('button', { name: /最终确认/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /制造信息/ }));
  expect(screen.getByRole('heading', { name: '制造信息与毛坯条件' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '回到当前步骤' })).toBeTruthy();
});

test('shows candidate catalog evidence and starts regeneration for that route revision', async () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const operation = { id: 'PHASE-1', number: '10', name: '粗车', method: 'TURN', stage: 'FINAL_FORM',
    featureIds: [], requirementIds: [], datumIds: [], retainedFeatureIds: [], catalogRefs: [{ catalog: 'rules', id: 'R-23' }] };
  const route = { id: 'route', sequence: 2, operations: [operation], issues: [] };
  const run = { id: 'run', status: 'WAITING_ROUTE_REVIEW', geometryMode: 'STRUCTURED', route, checkpoints: [],
    context: { features: [], requirements: [], datums: [] },
    outline: { ...route, source: { inputVersion: 3, catalogCounts: { knowledge: 4, rules: 2 },
      references: [{ catalog: 'rules', id: 'R-23', title: '粗车规则' }] } } };
  const api = vi.fn().mockResolvedValue({});
  const refresh = vi.fn();
  render(createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, { task: { id: 'GY-1' }, api, editable: true, refresh,
    model: { run, revision: 8, input: { inputVersion: 3, blank: {}, material: {}, validation: { blockingIssues: [] } } } })));
  expect(screen.getByText('知识库读取 4 条')).toBeTruthy();
  expect(screen.getByText('规则库读取 2 条')).toBeTruthy();
  fireEvent.click(screen.getByText('智能体引用的库条目 · 1 条'));
  expect(screen.getByText('规则库 · R-23 · 粗车规则')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新推理', exact: true }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith('POST /tasks/GY-1/inference/ai-regenerate', { data: { expectedRevision: 8, routeRevisionId: 'route' } });
});

test('enables geometry from final review and immediately queues the first drawing', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 1, material: {}, blank: {}, validation: { readiness: 'ready_for_candidate_planning', blockingIssues: [] } };
  const run = { id: 'review', status: 'WAITING_FINAL_REVIEW', geometryMode: 'STRUCTURED', report: { id: 'report', blockerCount: 0, issues: [] },
    context: { features: [], requirements: [], datums: [] }, route: { id: 'route', sequence: 1, confirmedBy: 'planner', issues: [],
      operations: [{ id: 'TURN', name: '车削', number: '10', method: 'TURN', stage: 'FINAL_FORM' }] },
    checkpoints: [{ id: 'checkpoint', operationId: 'TURN', steps: [], geometry: { status: 'NOT_CALCULATED' } }] };
  const drawing = { ...run, id: 'drawing', status: 'RUNNING', report: null, geometryMode: 'L2',
    checkpoints: [{ ...run.checkpoints[0], geometry: { status: 'PENDING' } }] };
  const api = vi.fn(async endpoint => {
    if (endpoint.endsWith('/enable-geometry')) return drawing;
    if (endpoint.endsWith('/geometry')) return { ...drawing, checkpoints: [{ ...run.checkpoints[0], geometry: { status: 'READY' } }] };
    return {};
  });
  render(createElement(MemoryRouter, {}, createElement(ProcessInferencePanel, { api, editable: true, refresh: vi.fn(),
    task: { id: 'GY-1' }, model: { input, run, revision: 3 } })));
  fireEvent.click(screen.getByRole('button', { name: /^最终确认/ }));
  fireEvent.click(screen.getByRole('button', { name: '沿用方案生成工序图' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('POST /tasks/GY-1/inference/geometry', {
    data: { expectedRevision: 4, routeRevisionId: 'route', checkpointId: 'checkpoint' },
  }));
  expect(api).toHaveBeenCalledWith('POST /tasks/GY-1/inference/enable-geometry', {
    data: { expectedRevision: 3, routeRevisionId: 'route', reportId: 'report' },
  });
});

test('shows the updated attempt count and preserves the geometry failure reason after a retry', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 1, material: {}, blank: {}, validation: { blockingIssues: [] } };
  const run = { id: 'run', status: 'RUNNING', geometryMode: 'L2',
    context: { features: [], requirements: [], datums: [] },
    route: { id: 'route', confirmedBy: 'planner', operations: [{ id: 'OP-BORE', name: '内孔加工', number: '30',
      method: 'BORE', stage: 'FINAL_FORM', featureIds: [], requirementIds: [], datumIds: [], retainedFeatureIds: [] }], issues: [] },
    checkpoints: [{ id: 'checkpoint', operationId: 'OP-BORE', steps: [], geometry: { status: 'PENDING', attempts: 6,
      lastError: { message: '当前几何算子不覆盖 BORE / SHAFT_STEPPED_AXIAL_BORE' } } }], amendments: {} };
  let latest = { input, run, revision: 30 };
  let finishRetry;
  const response = new Promise(resolve => { finishRetry = resolve; });
  function Workbench() {
    const [model, setModel] = useState(latest);
    return createElement(ProcessInferencePanel, { model, editable: true, task: { id: 'GY-1' },
      api: async () => {
        await response;
        const checkpoint = run.checkpoints[0];
        latest = { input, revision: 31, run: { ...run, checkpoints: [{ ...checkpoint, geometry: { ...checkpoint.geometry, attempts: 7 } }] } };
        return latest.run;
      }, refresh: () => setModel(latest) });
  }
  render(createElement(MemoryRouter, {}, createElement(Workbench)));
  expect(screen.getByText('已尝试 6 次')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试剩余工序图模' }));
  expect(screen.getByRole('button', { name: /正在计算工序图模/ }).disabled).toBe(true);
  finishRetry();
  const attempt = await screen.findByText('已尝试 7 次');
  expect(attempt.closest('[role="alert"]').textContent).toContain('暂不支持这个加工部位和方法的组合');
});

test('confirms the route and displays every generated operation after one confirmation', async () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const input = { inputVersion: 1, blank: {}, material: {}, validation: { blockingIssues: [] } };
  const operations = ['车削', '检验'].map((name, index) => ({
    id: `op-${index}`, number: String(index + 1), name, method: index ? 'INSPECT' : 'TURN',
    stage: index ? 'INSPECTION' : 'FINAL_FORM', featureIds: [], requirementIds: [], datumIds: [], retainedFeatureIds: [],
  }));
  const draft = { id: 'run', status: 'WAITING_ROUTE_REVIEW', geometryMode: 'STRUCTURED',
    route: { id: 'draft', sequence: 1, operations, issues: [] }, checkpoints: [],
    context: { features: [], requirements: [], datums: [] } };
  const confirmed = { ...draft, status: 'READY', route: { ...draft.route, id: 'confirmed', sequence: 2, confirmedBy: 'planner' } };
  const finished = { ...confirmed, status: 'WAITING_FINAL_REVIEW',
    checkpoints: operations.map(row => ({ operationId: row.id, steps: [], geometry: { status: 'NOT_CALCULATED' } })),
    report: { blockerCount: 0, issues: [], verifiedScope: 'STRUCTURED_TRIAL' } };
  let latest = { input, run: draft, revision: 4 };
  const api = async (endpoint, { data }) => {
    expect(data.expectedRevision).toBe(latest.revision);
    expect(['POST /tasks/GY-1/inference/review', 'POST /tasks/GY-1/inference/execute-all']).toContain(endpoint);
    const run = endpoint.endsWith('/review') ? confirmed : finished;
    expect(data.routeRevisionId).toBe(run === confirmed ? 'draft' : 'confirmed');
    latest = { input, run, revision: latest.revision + 1 };
    return run;
  };
  function Workbench() {
    const [model, setModel] = useState(latest);
    return createElement(ProcessInferencePanel, { model, api, editable: true, task: { id: 'GY-1' }, refresh: () => setModel(latest) });
  }
  render(createElement(MemoryRouter, {}, createElement(Workbench)));
  fireEvent.click(screen.getByRole('button', { name: '确认路线与特征分配' }));
  fireEvent.click(screen.getByRole('button', { name: '确认并推理全部工序' }));
  expect(await screen.findByRole('heading', { name: '综合校验' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /工序推理.*2 \/ 2/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '推理剩余工序' })).toBeNull();
}, 15000);
