import { createElement, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import StepPmiDetails from './StepPmiDetails';
import { RequirementEditor } from './RequirementReview';
import { reviewedTextValue } from '../../api/cad/manufacturingValues';

// JSDOM does not lay out the page. Keep Ant Design's validation without its scrolling side effect.
vi.mock('scroll-into-view-if-needed', () => ({ default: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('prompts for the conflict acknowledgement and clears a previous save error when editing a datum', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  const row = {
    id: 'PMI:#11870', name: '简单基准.1', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: 'datum', systemRequired: true, conflict: true, hadConflict: true,
  };
  function Editor() {
    const [saveError, setSaveError] = useState('上次的保存错误');
    return createElement(RequirementEditor, {
      row, inline: true, hasOriginalGraphic: true, onSave, saveError, onClearSaveError: () => setSaveError(null),
    });
  }
  render(createElement(Editor));
  expect(screen.getByText('上次的保存错误')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('基准代号'), { target: { value: 'A' } });
  expect(screen.queryByText('上次的保存错误')).toBeNull();
  fireEvent.change(screen.getByLabelText('核对依据'), { target: { value: '核对原始标注' } });
  const save = screen.getByText('确认并保存').closest('button');
  await act(async () => { fireEvent.click(save); });
  expect(await screen.findByText('请核对原图后勾选此项，再保存。')).toBeTruthy();
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('已核对并解决来源冲突'));
  await act(async () => { fireEvent.click(save); });
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    requirementId: row.id, value: '基准 A', resolveConflict: true,
    normalizedValue: { label: 'A', datumType: 'feature', targets: [] },
  })));
});

test('reads the bare datum label as a unitless datum feature', () => {
  expect(reviewedTextValue('datum', ' A ')).toEqual({ label: 'A', datumType: 'feature', targets: [] });
  expect(reviewedTextValue('datum', 'A 1')).toBeNull();
  expect(reviewedTextValue('datum', 'A mm')).toBeNull();
});

test('fills manual STEP PMI review evidence by button or shortcut without saving', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { inline: true, onSave, row: {
    id: 'PMI:#9973', name: '尺寸.1', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: 'dimensional_size', candidates: [],
  } }));
  const evidence = screen.getByRole('textbox', { name: '核对依据' });
  const value = screen.getByRole('textbox', { name: '确认值或原文' });
  const shortcut = screen.getByRole('button', { name: /按原图核对/ });
  fireEvent.click(shortcut);
  expect(evidence.value).toBe('人工核对 STEP 原始标注');
  fireEvent.change(evidence, { target: { value: '图纸第 3 页' } });
  fireEvent.keyDown(value, { key: 'Enter', altKey: true });
  expect(evidence.value).toBe('图纸第 3 页');
  fireEvent.change(evidence, { target: { value: '' } });
  fireEvent.keyDown(value, { key: 'Enter', altKey: true });
  expect(evidence.value).toBe('人工核对 STEP 原始标注');
  expect(onSave).not.toHaveBeenCalled();
});

test('switches a manually entered metric thread from dimension to thread before saving', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { inline: true, onSave, row: {
    id: 'PMI:#9973', name: '尺寸.1', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: 'dimensional_size', candidates: [],
  } }));
  const value = 'MJ40×2-4H5Hmm';
  fireEvent.change(screen.getByRole('textbox', { name: '确认值或原文' }), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: /按原图核对/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认并保存' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    canonicalKind: 'thread', status: 'confirmed', value, reason: '人工核对 STEP 原始标注',
  })));
});

test('accepts complete coaxiality text and explains incomplete tolerance text', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { inline: true, onSave, row: {
    id: 'PMI:#26250', name: '同心度.2', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: 'geometric_tolerance', candidates: [],
  } }));
  fireEvent.mouseDown(screen.getByText('按字段填写', { exact: true }));
  fireEvent.click(await screen.findByText('按原文填写', { exact: true }, { timeout: 6000 }));
  const input = screen.getByRole('textbox', { name: '确认值或原文' });
  const save = screen.getByRole('button', { name: '确认并保存' });
  fireEvent.click(screen.getByRole('button', { name: /按原图核对/ }));
  fireEvent.change(input, { target: { value: '同轴度 ⌀0.03 mm' } });
  fireEvent.click(save);
  expect(await screen.findByText(/请填写公差类型、数值和单位/, {}, { timeout: 6000 })).toBeTruthy();
  expect(onSave).not.toHaveBeenCalled();
  const value = '同轴度 ⌀0.03 mm，基准 A';
  fireEvent.change(input, { target: { value } });
  fireEvent.click(save);
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    status: 'confirmed', canonicalKind: 'geometric_tolerance', value,
  })), { timeout: 6000 });
}, 15000);

test.each([
  ['dimensional_size', 'φ55 f7', { nominalValue: 55, fitDesignation: 'f7', dimensionType: 'diameter' },
    '识别来源：OCR · 尺寸单位默认 mm'],
  ['surface_roughness', '0.2', { value: 0.2 }, '识别来源：OCR'],
])('prefills partial %s OCR for direct confirmation', async (kind, rawText, normalizedValue, reason) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { inline: true, onSave, row: {
    id: 'PMI:#1', name: '待核标注', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: kind,
    candidates: [{ candidateId: 'ocr', kind, rawText, normalizedValue, recognitionMethod: 'OCR', evidenceStatus: 'linked_to_job' }],
  } }));
  expect(screen.getByRole('textbox', { name: '确认值或原文' }).value).toBe(rawText);
  expect(screen.getByRole('textbox', { name: '核对依据' }).value).toBe(reason);
  fireEvent.click(screen.getByRole('button', { name: '确认并保存' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    candidateId: 'ocr', status: 'confirmed', value: rawText, reason,
  })));
  if (kind === 'dimensional_size') {
    expect(screen.getByText('尺寸单位默认 mm。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: `补全候选 ${rawText}` })).toBeNull();
    return;
  }
  onSave.mockClear();
  fireEvent.click(screen.getByRole('button', { name: `补全候选 ${rawText}` }));
  expect(screen.getByRole('spinbutton', { name: '数值（μm）' }).value).toBe('0.2');
  expect(screen.queryByText('Ra', { exact: true })).toBeNull();
  expect(onSave).not.toHaveBeenCalled();
});

test('edits a repeated STEP dimension through labeled fields and preserves its optional metadata', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  const normalizedValue = { dimensionType: 'linear', nominalValue: 6, unit: 'mm', quantity: 6,
    upperDeviation: 0.1, lowerDeviation: 0.05, qualifier: 'AVERAGE' };
  render(createElement(RequirementEditor, { inline: true, onSave, row: {
    id: 'PMI:#42019', name: '尺寸.17', source: 'STEP', status: 'confirmed', pmiReviewAction: 'edit',
    scopeType: 'face', canonicalKind: 'dimensional_size', candidates: [], normalizedValue,
    value: '6-6 +0.10 / +0.05 mm', reason: '按原图核对',
  } }));
  expect(screen.queryByLabelText('结构化值（JSON）')).toBeNull();
  expect(screen.getByRole('spinbutton', { name: '数量' }).value).toBe('6');
  expect(screen.getByRole('spinbutton', { name: '公称尺寸' }).value).toBe('6');
  const upper = screen.getByRole('spinbutton', { name: '上偏差' });
  expect(upper.value).toBe('0.1');
  fireEvent.change(upper, { target: { value: '0.12' } });
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    normalizedValue: { ...normalizedValue, upperDeviation: 0.12 },
  })), { timeout: 6000 });
}, 15000);

test.each([
  [[], ''],
  [[{ text: '0，03', score: 0.901 }, { text: '0，03', score: 0.875 }], '0.03'],
  [[{ text: '0，03', score: 0.901 }, { text: '0，08', score: 0.875 }], ''],
])('opens perpendicularity fields from supported source evidence (%j)', async (readings, expectedMagnitude) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { inline: true, hasOriginalGraphic: true, onSave, row: {
    id: 'PMI:#60452', name: '垂直.1', source: 'STEP', status: 'pending', pmiReviewAction: 'confirm',
    scopeType: 'face', canonicalKind: 'geometric_tolerance',
    candidates: [{ candidateId: 'vector', kind: 'geometric_tolerance', evidenceStatus: 'linked_to_job',
      normalizedValue: { toleranceType: 'Perpendicularity', datumReferences: [{ label: 'B', order: 1 }] },
      layout: { rows: [[{ role: 'value', readings }]] },
      issues: ['VALUE_UNRESOLVED'], adoptable: false }],
  } }));
  expect(screen.getByText('垂直度', { exact: true })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: '基准代号' }).value).toBe('B');
  expect(screen.getByRole('textbox', { name: '核对依据' }).value).toContain('STEP 原始标注');
  const magnitude = screen.getByRole('spinbutton', { name: '公差值' });
  expect(magnitude.value).toBe(expectedMagnitude);
  fireEvent.change(magnitude, { target: { value: '0.03' } });
  fireEvent.click(screen.getByRole('button', { name: '确认并保存' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    normalizedValue: { toleranceType: 'Perpendicularity', unit: 'mm', value: 0.03, datumReferences: [{ label: 'B', order: 1 }] },
  })), { timeout: 6000 });
}, 15000);

test('parses a reviewed OCR diameter when its unit is supplied', () => {
  expect(reviewedTextValue('dimensional_size', 'φ55 f7')).toBeNull();
  expect(reviewedTextValue('dimensional_size', 'φ55 f7 mm')).toEqual({
    dimensionType: 'diameter', nominalValue: 55, unit: 'mm', fitDesignation: 'f7',
  });
});

test('filters STEP PMI to pending reviews and combines the filter with search', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const requirements = [
    { id: 'PMI:#1', status: 'pending', name: '待核尺寸' },
    { id: 'PMI:#2', status: 'confirmed', name: '已核尺寸', value: '⌀55 f7' },
    { id: 'PMI:#3', status: 'not_applicable', name: '不适用尺寸' },
    { id: 'PMI:#4', status: 'confirmed', name: '待补粗糙度', value: '0.2', review: { candidateId: 'ocr' } },
  ];
  const pmi = { annotations: requirements.map(({ id, name }) => ({
    annotationId: id, annotationType: 'graphic', parseStatus: 'graphic_only', semanticName: name, references: [],
  })) };
  const view = rows => createElement(StepPmiDetails, { pmi, requirements: rows, picked: [] });
  const { rerender } = render(view(requirements));
  expect(screen.getByText('已核尺寸')).toBeTruthy();
  expect(screen.getByText('不适用尺寸')).toBeTruthy();
  const filter = screen.getByRole('button', { name: '仅看未确认' });
  fireEvent.click(filter);
  expect(filter.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('待核尺寸')).toBeTruthy();
  expect(screen.queryByText('已核尺寸')).toBeNull();
  expect(screen.queryByText('不适用尺寸')).toBeNull();
  const search = screen.getByRole('textbox', { name: '搜索 STEP PMI' });
  fireEvent.change(search, { target: { value: 'PMI:#2' } });
  expect(screen.getByText('没有匹配的 STEP 标注')).toBeTruthy();
  fireEvent.change(search, { target: { value: '' } });
  rerender(view(requirements.map(row => ({ ...row, status: 'confirmed' }))));
  expect(screen.getByText('没有待核对的 STEP 标注')).toBeTruthy();
  fireEvent.click(filter);
  expect(screen.getByText('已核尺寸')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '待补字段', exact: true }));
  expect(screen.getByText('待补粗糙度')).toBeTruthy();
  expect(screen.queryByText('已核尺寸')).toBeNull();
});

test('shows zero upper deviation and locates faces without duplicate IDs', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onLocate = vi.fn();
  const onViewGraphic = vi.fn();
  const pmi = { status: 'partial', annotations: [
    { annotationId: 'PMI:0:1', annotationType: 'dimension', parseStatus: 'parsed', mappingStatus: 'exact',
      representationTypes: ['semantic', 'graphic'],
      dimension: { type: 'Size_Diameter', nominalValue: 35, lowerDeviation: -0.2, upperDeviation: 0, unit: 'mm' },
      references: [
        { mappingStatus: 'exact', faceIds: ['S001-F000001'] },
        { mappingStatus: 'exact', faceIds: ['S001-F000001'] },
        { mappingStatus: 'exact', faceIds: ['S001-F000002'] },
        { mappingStatus: 'ambiguous', faceIds: ['S001-F000003', 'S001-F000004'] },
      ] },
    { annotationId: 'PMI:0:2', annotationType: 'graphic', parseStatus: 'graphic_only',
      representationTypes: ['graphic'], references: [],
      presentation: { name: '尺寸.3', polylines: [[[0, 0, 0], [1, 1, 1]]] } },
  ] };
  render(createElement(StepPmiDetails, { pmi, picked: [], onLocate, onViewGraphic }));
  expect(screen.getByText('⌀35 (-0.2 / +0) mm')).toBeTruthy();
  expect(screen.getByText('仅图形')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '在三维中查看' }));
  expect(onViewGraphic).toHaveBeenCalledWith('PMI:0:2');
  fireEvent.change(screen.getByRole('textbox', { name: '搜索 STEP PMI' }), { target: { value: 'S001-F000002' } });
  expect(screen.queryByText('仅图形')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '定位 2 个面' }));
  expect(onLocate).toHaveBeenCalledWith(['S001-F000001', 'S001-F000002']);
});

test('shows review-only glyph evidence for the current STEP source', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const pmi = { status: 'graphic_only', stepSha256: 'current-step', annotations: [
    { annotationId: 'PMI:#1', annotationType: 'graphic', parseStatus: 'graphic_only',
      representationTypes: ['graphic'], references: [] },
  ], manufacturingCandidates: [
    { annotationId: 'PMI:#1', stepSha256: 'current-step',
      symbols: [{ symbolId: 'ROUGHNESS_REMOVAL', sourceStrokeIds: ['#20', '#22', '#26'] }] },
    { annotationId: 'PMI:#1', stepSha256: 'previous-step',
      symbols: [{ symbolId: 'UNRELATED_GLYPH', sourceStrokeIds: ['#99'] }] },
  ] };
  render(createElement(StepPmiDetails, { pmi, picked: [], onLocate: vi.fn(), onViewGraphic: vi.fn() }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand row' }));
  expect(screen.getByRole('heading', { name: '矢量符号 · 待核对' })).toBeTruthy();
  expect(screen.getByText('ROUGHNESS_REMOVAL · 源曲线 #20、#22、#26')).toBeTruthy();
  expect(screen.queryByText(/UNRELATED_GLYPH/)).toBeNull();
});

test('compares a projected original with current OCR and review evidence without leaving the table', async () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const annotationId = 'PMI:#1';
  const evidence = { annotationId, sourceJobId: 'job-1', stepSha256: 'current-step' };
  const pmi = { status: 'graphic_only', stepSha256: 'current-step', annotations: [
    { annotationId, annotationType: 'graphic', parseStatus: 'graphic_only', references: [],
      representationTypes: ['graphic'], presentation: { polylines: [[[0, 0, 0], [1, 1, 0]]] } },
  ], manufacturingCandidates: [
    { ...evidence, candidateId: 'c1', recognitionMethod: 'OCR', rawText: '0.8' },
    { ...evidence, candidateId: 'old', sourceJobId: 'old-job', recognitionMethod: 'OCR', rawText: '999' },
  ] };
  const review = { pmiRecognition: [{ ...evidence, texts: [{ id: 'E1', text: 'Ra 0.8', source: 'OCR' }], candidates: [] }] };
  const onViewGraphic = vi.fn();
  const onSaveReview = vi.fn().mockResolvedValue(true);
  const loadPreviews = vi.fn().mockResolvedValue({ previews: [{ annotationId, status: 'available',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0L1 1"/></svg>' }] });
  render(createElement(StepPmiDetails, { pmi, jobId: 'job-1', review, loadPreviews, picked: [], onLocate: vi.fn(), onViewGraphic, onSaveReview,
    requirements: [{ id: annotationId, name: '粗糙度', source: 'STEP', status: 'pending', kind: 'roughness',
      canonicalKind: 'surface_roughness', conflict: true }] }));
  expect(screen.getByText('0.8')).toBeTruthy();
  expect(screen.getByText('有冲突')).toBeTruthy();
  expect(screen.queryByText('999')).toBeNull();
  fireEvent.click(await screen.findByLabelText('放大原始图形 PMI:#1', { selector: 'button' }));
  const dialog = within(await screen.findByRole('dialog'));
  const image = dialog.getByAltText('STEP PMI 原始图形 PMI:#1', { selector: 'img' });
  fireEvent.click(dialog.getByText('左旋转', { exact: true }).closest('button'));
  expect(image.style.transform).toBe('rotate(-90deg)');
  fireEvent.click(dialog.getByText('右旋转', { exact: true }).closest('button'));
  expect(image.style.transform).toBe('rotate(0deg)');
  fireEvent.click(dialog.getByText('右旋转', { exact: true }).closest('button'));
  expect(image.style.transform).toBe('rotate(90deg)');
  expect(screen.getAllByText('Ra 0.8').some(node => node.closest('[role="dialog"]'))).toBe(true);
  expect(onViewGraphic).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByText('修改', { exact: true }).closest('button'));
  fireEvent.change(dialog.getByLabelText('确认值或原文'), { target: { value: 'Ra 0.8 μm' } });
  fireEvent.change(dialog.getByLabelText('核对依据'), { target: { value: '原图核对' } });
  expect(image.style.transform).toBe('rotate(90deg)');
  await act(async () => { fireEvent.click(dialog.getByText('保存修改', { exact: true }).closest('button')); });
  expect((await dialog.findByText('修改', { exact: true })).closest('button')).toBeTruthy();
  expect(onSaveReview).toHaveBeenCalledWith(expect.objectContaining({ requirementId: annotationId, status: 'confirmed', value: 'Ra 0.8 μm' }));
  expect(dialog.getByAltText('STEP PMI 原始图形 PMI:#1', { selector: 'img' })).toBeTruthy();
}, 60_000);

test('opens confirm and edit for the matched requirement and renders the saved review value', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const row = { id: 'PMI:#7', status: 'pending' };
  const pmi = { status: 'graphic_only', annotations: [{ annotationId: row.id, annotationType: 'graphic',
    parseStatus: 'graphic_only', representationTypes: ['graphic'], references: [] }] };
  const onReview = vi.fn();
  const props = { pmi, picked: [], onReview };
  const { rerender } = render(createElement(StepPmiDetails, { ...props, requirements: [row] }));
  fireEvent.click(screen.getByRole('button', { name: '确认', exact: true }));
  expect(onReview).toHaveBeenLastCalledWith(row, 'confirm');
  fireEvent.click(screen.getByRole('button', { name: '修改', exact: true }));
  expect(onReview).toHaveBeenLastCalledWith(row, 'edit');

  const saved = { ...row, status: 'confirmed', value: 'Ra 0.8 μm' };
  rerender(createElement(StepPmiDetails, { ...props, requirements: [saved] }));
  expect(screen.getByText('已确认')).toBeTruthy();
  expect(screen.getByText('Ra 0.8 μm')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '确认', exact: true })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '修改', exact: true }));
  expect(onReview).toHaveBeenLastCalledWith(saved, 'edit');

  rerender(createElement(StepPmiDetails, { pmi, picked: [], requirements: [saved] }));
  expect(screen.getByRole('columnheader', { name: '操作' })).toBeTruthy();
  expect(screen.getByText('仅查看')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '修改', exact: true })).toBeNull();
}, 20_000);
