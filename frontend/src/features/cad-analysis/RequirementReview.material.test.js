// 原生材料牌号必须能在审核界面确认，否则已读到的牌号永远进不了工艺推理。
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RequirementEditor } from './RequirementReview';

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
