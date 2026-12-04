import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import StepPmiDetails from './StepPmiDetails';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
  fireEvent.click(await screen.findByRole('button', { name: '放大原始图形 PMI:#1' }));
  const dialog = within(await screen.findByRole('dialog'));
  const image = dialog.getByRole('img', { name: 'STEP PMI 原始图形 PMI:#1' });
  fireEvent.click(dialog.getByRole('button', { name: '左旋转' }));
  expect(image.style.transform).toBe('rotate(-90deg)');
  fireEvent.click(dialog.getByRole('button', { name: '右旋转' }));
  expect(image.style.transform).toBe('rotate(0deg)');
  fireEvent.click(dialog.getByRole('button', { name: '右旋转' }));
  expect(image.style.transform).toBe('rotate(90deg)');
  expect(screen.getAllByText('Ra 0.8').some(node => node.closest('[role="dialog"]'))).toBe(true);
  expect(onViewGraphic).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: '修改', exact: true }));
  fireEvent.change(dialog.getByRole('textbox', { name: '确认值或原文' }), { target: { value: 'Ra 0.8 μm' } });
  fireEvent.change(dialog.getByRole('textbox', { name: '核对依据' }), { target: { value: '原图核对' } });
  expect(image.style.transform).toBe('rotate(90deg)');
  fireEvent.click(dialog.getByRole('button', { name: '保存修改' }));
  expect(await dialog.findByRole('button', { name: '修改', exact: true })).toBeTruthy();
  expect(onSaveReview).toHaveBeenCalledWith(expect.objectContaining({ requirementId: annotationId, status: 'confirmed', value: 'Ra 0.8 μm' }));
  expect(dialog.getByRole('img', { name: 'STEP PMI 原始图形 PMI:#1' })).toBeTruthy();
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
