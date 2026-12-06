import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { App } from 'antd';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { businessRequest } from '../../api/business';
import FeatureLibraryPage from './FeatureLibraryPage';

vi.mock('../../api/business', () => ({ businessRequest: vi.fn(), localDataMode: true }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('keeps the detail on the visible page and returns to page one when filtering', async () => {
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => getComputedStyle(element));
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addListener() {}, removeListener() {},
  }));
  const entries = Array.from({ length: 24 }, (_, index) => ({
    code: 'TEST_' + (index + 1), name: '测试特征 ' + (index + 1),
    family: index < 12 ? '回转' : '非回转',
    referenceOnly: true, basicInfo: [], roles: [], conditions: [], outputs: [],
  }));
  businessRequest.mockResolvedValue(entries);
  const user = { person: { id: 'test' }, allowedActions: [] };
  render(h(App, null, h(MemoryRouter, { future: { v7_startTransition: true, v7_relativeSplatPath: true } },
    h(Routes, null, h(Route, { element: h(Outlet, { context: { user } }) },
      h(Route, { index: true, element: h(FeatureLibraryPage) }))))));

  const table = within((await screen.findByRole('heading', { name: '特征定义' })).closest('section'));
  const detail = () => screen.getByRole('heading', { name: '定义详情' }).closest('section');
  const button = code => table.getByText(code, { exact: true }).closest('button');
  expect(table.queryByText('TEST_11')).toBeNull();

  fireEvent.click(screen.getByTitle('2'));
  expect(button('TEST_11').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('TEST_12'));
  expect(within(detail()).getByRole('heading', { name: '测试特征 12' })).toBeTruthy();

  fireEvent.change(screen.getByRole('textbox', { name: '按编码或名称搜索' }), { target: { value: 'TEST_1' } });
  expect(button('TEST_1')).toBeTruthy();
  expect(table.queryByText('TEST_19')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '按编码或名称搜索' }), { target: { value: '' } });
  fireEvent.click(screen.getByTitle('2'));
  fireEvent.click(screen.getByRole('button', { name: /^非回转 12$/ }));
  expect(button('TEST_13').getAttribute('aria-pressed')).toBe('true');
}, 30_000);
