import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import FeatureFusionReview from './FeatureFusionReview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('shows a split face as a review group without offering it as a confirmed draft input', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const fusion = { quiddity: {
    mappings: { 4: { relation: 'ONE_TO_MANY', relationRootExternalIndex: 4,
      relatedGeometryIds: ['F1', 'F2'], relatedExternalIndices: [4], geometryIds: [] } },
    raw: { recognition: { document: { records: [{ id: 'holes/0', faces: [4] }] } } },
    differences: [{ category: 'NOT_COMPARABLE', externalId: 'holes/0', scope: 'part', candidateGeometryIds: ['F1', 'F2'] }],
  } };
  render(createElement(FeatureFusionReview, { fusion, faces: [{ id: 'F1' }, { id: 'F2' }],
    onLocate: vi.fn(), onDraft: vi.fn() }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand row' }));
  expect(screen.getByText('一对多 · 待核')).toBeTruthy();
  expect(screen.getByText('Quiddity 面索引 4 · 规范候选面 F1、F2')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '生成算法草稿' })).toBeNull();
});
