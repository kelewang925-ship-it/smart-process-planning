import { Blob } from 'node:buffer';
import { createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { App } from 'antd';
import { businessRequest } from '../../api/business';
import { endpoints } from '../../api/endpoints';
import TaskList from './TaskList';

vi.mock('../../api/business', async importOriginal => ({
  ...await importOriginal(),
  businessRequest: vi.fn(),
  localDataMode: true,
}));

const rows = [
  ['01', 'WAITING_INPUT', 'V1.2'],
  ['02', 'WAITING_ROUTE_REVIEW', 'V1.2'],
  ['03', 'WAITING_FINAL_CONFIRMATION', 'V1.2'],
  ['04', 'RUNNING', 'V1.1'],
  ['05', 'QUEUED', 'V1.2'],
  ['06', 'COMPLETED', 'V1.1'],
].map(([number, status, workflowVersion]) => ({
  id: `GY-${number}`, status, workflowVersion, part: '活塞杆', code: `PART-${number}`,
  scene: '航空装配', owner: '林工', todoCount: number === '01' ? 1 : 0, todoText: '待补录',
}));

function renderTasks(allowedActions) {
  return render(h(App, null, h(MemoryRouter, { initialEntries: ['/tasks'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
    h(Routes, null, h(Route, { element: h(Outlet, { context: { user: { allowedActions } } }) },
      h(Route, { path: '/tasks', element: h(TaskList) }))))));
}

beforeEach(() => {
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => getComputedStyle(element));
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(),
  }));
  businessRequest.mockImplementation(async endpoint => endpoint === endpoints.tasks ? rows : []);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('groups pending and active states, links todos, and exports the submitted version filter', async () => {
  renderTasks(['task.read', 'task.create']);
  await screen.findByText('共 6 条任务');
  expect(screen.getByRole('button', { name: '创建任务' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /待我处理/ }));
  expect(screen.getByText('共 3 条任务')).toBeTruthy();
  expect(screen.getByRole('link', { name: /GY-01 待办/ }).getAttribute('href')).toBe('/tasks/GY-01');

  fireEvent.click(screen.getByRole('button', { name: /编制中/ }));
  expect(screen.getByText('共 2 条任务')).toBeTruthy();
  expect(within(screen.getByRole('table')).getByText('GY-05')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '工作流版本' }));
  fireEvent.click(await screen.findByText('V1.1', { selector: '.ant-select-item-option-content' }));
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await screen.findByText('共 2 条任务');

  let csv;
  vi.stubGlobal('Blob', Blob);
  vi.stubGlobal('URL', class extends window.URL {
    static createObjectURL(blob) { csv = blob; return 'blob:tasks'; }
    static revokeObjectURL() {}
  });
  vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: '导出清单' }));
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  const data = await csv.text();
  expect(data).toContain('GY-04');
  expect(data).toContain('GY-06');
  expect(data).not.toContain('GY-01');
}, 25000);

it('keeps creation gated by authorization', async () => {
  renderTasks(['task.read']);
  await screen.findByText('共 6 条任务');
  expect(screen.queryByRole('button', { name: '创建任务' })).toBeNull();
  expect(screen.getByRole('button', { name: '导出清单' })).toBeTruthy();
});

