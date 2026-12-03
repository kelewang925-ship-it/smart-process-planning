import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  fireEvent.click(screen.getByRole('button', { name: '查看原始图形' }));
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
