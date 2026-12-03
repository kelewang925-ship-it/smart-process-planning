import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RoundTransitionsTable } from './ManufacturingReview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
