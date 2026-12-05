import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import ProcessInferencePanel from './ProcessInferencePanel';

afterEach(() => {
  cleanup();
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
