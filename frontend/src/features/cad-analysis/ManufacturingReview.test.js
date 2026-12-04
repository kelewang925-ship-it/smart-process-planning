import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ManufacturingTable, RoundTransitionsTable } from './ManufacturingReview';
import { RequirementTable } from './RequirementReview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('enables bulk confirmation only when authorised and there are pending features', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onReview = vi.fn();
  const feature = { id: 'feature-1', scope: 'part', status: 'pending' };
  const table = props => createElement(ManufacturingTable, { features: [feature], onReview, ...props });
  const { rerender } = render(table({ canConfirmAll: false }));
  const button = () => screen.getByRole('button', { name: '全部确认' });
  expect(button().disabled).toBe(true);
  rerender(table({ canConfirmAll: true }));
  expect(button().disabled).toBe(false);
  fireEvent.click(button());
  expect(onReview).toHaveBeenCalledWith('confirmAllManufacturing');
  rerender(table({ canConfirmAll: true, features: [{ ...feature, status: 'confirmed' }] }));
  expect(button().disabled).toBe(true);
});

test('shows measured and candidate rounds separately and locates their original face group', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onLocate = vi.fn();
  const onFeature = vi.fn();
  const rounds = [
    { id: 'R001', kind: 'cylinder', status: 'identified', radiusMm: 0.3, faceIds: ['S1', 'S2'], ownerFeatureIds: ['F1'] },
    { id: 'R002', kind: 'bspline', status: 'candidate', radiusMm: null, faceIds: ['S3'], ownerFeatureIds: [] },
  ];
  const features = [{ id: 'F1', type: 'ring_groove', status: 'pending', definition: { name: '外圆环槽' }, faceIds: ['S1', 'S2'] }];
  render(createElement(RoundTransitionsTable, { rounds, features, onLocate, onFeature }));
  expect(screen.getByText('R0.3 mm')).toBeTruthy();
  expect(within(screen.getByText('R002').closest('tr')).getByText('待核对')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '定位整组' }));
  expect(onLocate).toHaveBeenCalledWith(['S1', 'S2']);
  fireEvent.click(screen.getByRole('button', { name: '外圆环槽 · F1' }));
  expect(onFeature).toHaveBeenCalledWith('F1', true);
});

test('shows OCR separately from confirmed values and exposes the actual requirement references', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onLocate = vi.fn();
  const rows = [{ id: 'PMI:#11447', name: '尺寸.3', kind: 'dimension', canonicalKind: 'dimensional_size', source: 'STEP',
    featureIds: [], faceIds: ['S001-F000020', 'S001-F000040'], scopeType: 'face', status: 'pending', required: true,
    candidates: [{ candidateId: 'ocr-1', rawText: '15±0.1', recognitionMethod: 'OCR', evidenceStatus: 'linked_to_job' }],
  }, { id: 'PMI:#12550', name: '尺寸.5', kind: 'dimension', canonicalKind: 'dimensional_size', source: 'STEP',
    featureIds: ['F118'], faceIds: ['S001-F000037'], scopeType: 'face', status: 'confirmed', value: '4.2 H12 mm', candidates: [],
  }];
  render(createElement(RequirementTable, { rows, onLocate }));
  const pending = within(screen.getByRole('row', { name: /尺寸\.3/ }));
  expect(pending.getByText('15±0.1')).toBeTruthy();
  expect(pending.getByText('OCR 候选')).toBeTruthy();
  expect(pending.getByText('S001-F000020')).toBeTruthy();
  expect(pending.getByText('S001-F000040')).toBeTruthy();
  expect(pending.queryByText('确认值')).toBeNull();
  fireEvent.click(pending.getByRole('button', { name: '定位 2 个面' }));
  expect(onLocate).toHaveBeenCalledWith(rows[0].faceIds);
  const confirmed = within(screen.getByRole('row', { name: /尺寸\.5/ }));
  expect(confirmed.getByText('F118')).toBeTruthy();
  expect(confirmed.getByText('S001-F000037')).toBeTruthy();
  expect(confirmed.getByText('4.2 H12 mm')).toBeTruthy();
  expect(confirmed.getByText('确认值')).toBeTruthy();
}, 20_000);
