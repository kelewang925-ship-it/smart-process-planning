// 原生材料牌号必须能在审核界面确认，否则已读到的牌号永远进不了工艺推理。
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RequirementEditor, RequirementTable } from './RequirementReview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const materialRow = {
  id: 'catia:requirements:material:0', kind: 'other', canonicalKind: 'material', name: 'material',
  source: 'CATIA', status: 'pending', scopeType: 'part', faceIds: [], featureIds: [],
  rawText: '40Cr/GJB-0000', systemRequired: true, userRequired: false, required: true,
  pmiReviewAction: 'confirm',
  candidates: [{ candidateId: 'catia:requirements:material:0:source', kind: 'material',
    recognizedFields: { grade: '40Cr/GJB-0000', type: 'Steel' }, normalizedValue: { grade: '40Cr/GJB-0000' },
    recognitionMethod: 'CATIA_PARAMETER', status: 'pending' }],
};

test('prefills the native material grade and saves a structured value', async () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
  const onSave = vi.fn();
  render(createElement(RequirementEditor, { row: materialRow, busy: false, onClose: vi.fn(), onSave }));
  // 牌号从原生候选带入字段，不要求审核人重新抄写。
  expect(await screen.findByDisplayValue('40Cr/GJB-0000')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('核对依据'), { target: { value: '核对材料标注' } });
  fireEvent.click(screen.getByRole('button', { name: '确认并保存' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(onSave.mock.calls[0][0]).toMatchObject({
    requirementId: 'catia:requirements:material:0', status: 'confirmed',
    normalizedValue: { grade: '40Cr/GJB-0000' }, value: '40Cr/GJB-0000',
  });
});

test('shows native uncertainty and geometry candidates as review evidence', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
  const row = {
    ...materialRow, id: 'catia:dimension', name: '尺寸.1', kind: 'dimension', canonicalKind: 'dimensional_size', source: 'CATIA_COM',
    scopeType: 'unresolved', rawText: '15', candidates: [], candidateGeometryIds: ['F2'], confirmedGeometryIds: [],
    fusionAssociationStatus: 'CANDIDATE', conflict: true, hadConflict: true,
    nativeSemanticEvidence: { dimensionType: 'DIAMETER', dimensionTypeStatus: 'HYPOTHESIS',
      unit: 'mm', unitStatus: 'INFERRED_BY_PART_PARAMETERS', tolerance: { status: 'UNREADABLE' } },
  };
  const onLocate = vi.fn();
  render(createElement(RequirementTable, { rows: [row], onLocate }));
  expect(screen.getByText('公差不可读')).toBeTruthy();
  expect(screen.getByText('尺寸类型待核')).toBeTruthy();
  expect(screen.getByText('单位待核')).toBeTruthy();
  expect(screen.getByText('来源冲突')).toBeTruthy();
  expect(screen.getByText('候选几何面（待核）')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '定位 1 个面' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看 1 个候选面' }));
  expect(onLocate).toHaveBeenCalledWith(['F2']);
});
