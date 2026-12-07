import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import CatiaAnnotations, { CatiaPmiTable, catiaAnnotationText } from './CatiaAnnotations';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const row = (id, kind, extra = {}) => ({ id, kind, name: `标注 ${id}`, typeLabel: '尺寸', geometry_link: '确定',
  associated_feature_ids: ['PartBody/旋转体.1'], tolerance: { value: null, fit: null, upper: null, lower: null, unspecified: true }, ...extra });

test('renders native CATIA annotations as a visible list with kind counts', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onInspect = vi.fn();
  const annotations = [
    row('N-001', 'dimension', { value: 40, unit: 'mm' }),
    row('N-002', 'dimension', { value: 15, unit: 'mm', tolerance: { value: '0.03 mm', unspecified: false } }),
    row('N-003', 'surface_roughness', { value: 1.6, prefix_suffix: '1.6' }),
    row('N-004', 'tolerance', { typeLabel: '同轴度', tolerance: { value: '0.03 mm', unspecified: false } }),
    row('N-005', 'text', { typeLabel: '文本注释', text: '热处理按HB5013-1996' }),
  ];
  render(createElement(CatiaAnnotations, { annotations, onInspect }));
  expect(screen.getByText('CATIA 原生标注 5 条')).toBeTruthy();
  expect(screen.getByText('尺寸 2')).toBeTruthy();
  expect(screen.getByText('粗糙度 1')).toBeTruthy();
  expect(screen.getByText('形位公差 1')).toBeTruthy();
  expect(screen.getByText(/40 mm · 未注公差/)).toBeTruthy();
  expect(screen.getByText(/15 mm · 0\.03 mm/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看全部 5 条 CATIA 标注' }));
  expect(onInspect).toHaveBeenCalled();
});

test('renders the full CATIA annotation table with provenance columns', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  render(createElement(CatiaPmiTable, { annotations: [row('N-001', 'dimension', { value: 40, unit: 'mm' })] }));
  const line = screen.getByText('N-001').closest('tr');
  expect(within(line).getByText('40 mm · 未注公差')).toBeTruthy();
  expect(within(line).getByText('PartBody/旋转体.1')).toBeTruthy();
  expect(within(line).getByText('确定')).toBeTruthy();
});

test('never invents roughness parameter names or tolerances', () => {
  expect(catiaAnnotationText({ kind: 'surface_roughness', value: 1.6, prefix_suffix: '1.6' })).toBe('1.6（参数名未开放）');
  expect(catiaAnnotationText({ kind: 'tolerance', name: '同轴度.1', tolerance: { value: null } })).toBe('未读取到公差带');
  expect(catiaAnnotationText({ kind: 'dimension', value: 15, unit: 'mm', tolerance: { value: null, unspecified: true } })).toBe('15 mm · 未注公差');
  // 读到 dimension_limit 时按原始字段展示，不补单位、不转成偏差。
  expect(catiaAnnotationText({ kind: 'dimension', value: 15, unit: null,
    limits: { lower: 0, upper: 0.14, specified: true } })).toBe('15 · 上限 0.14 / 下限 0');
  // 没读到 limitsSpecified 时不能声称"未注公差"。
  expect(catiaAnnotationText({ kind: 'dimension', value: 15, unit: null, tolerance: { value: null, unspecified: null } })).toBe('15');
});
