import { createElement } from 'react';
import { App } from 'antd';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { endpoints } from '../../api/endpoints';
import { businessRequest } from '../../api/business';
import { Resources } from './Catalogs';

vi.mock('../../api/business', async importOriginal => ({
  ...await importOriginal(), businessRequest: vi.fn(),
}));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('converts a chat follow-up directly to draft fields and waits for confirmation', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => getComputedStyle(element));
  const role = 'maintainer';
  const user = { person: { id: 'tester' }, allowedActions: ['resource.write'] };
  const spec = '0-1000、0-150、0-200、0-300、0-500';
  const request = `新增量具钢板尺，型号规格有${spec}`;
  const command = '转为录入草稿';
  const historyKey = JSON.stringify(['catalog-assistant', 'resources', user.person.id, role]);
  window.sessionStorage.setItem(historyKey, JSON.stringify([
    { id: 'first', question: request }, { id: 'followup', question: command, answer: '可生成草稿' },
  ]));
  businessRequest.mockImplementation(async path => {
    if (path === endpoints.catalogAssistantCapabilities('resources')) return { capabilities: ['create'] };
    if (path === endpoints.createIntake) return { id: 'IN-1', target: 'resources', source: 'AGENT',
      description: command, fields: { name: '钢板尺', kind: '量具', spec } };
    return [];
  });
  render(createElement(App, null, createElement(MemoryRouter, {
    future: { v7_startTransition: true, v7_relativeSplatPath: true },
  }, createElement(Routes, null,
    createElement(Route, { element: createElement(Outlet, { context: { role, user } }) },
      createElement(Route, { index: true, element: createElement(Resources) }))))));

  const buttons = await screen.findAllByRole('button', { name: command });
  fireEvent.click(buttons[1]);
  const dialog = within(await screen.findByRole('dialog', { name: '智能录入' }, { timeout: 5000 }));
  expect(dialog.getByDisplayValue('钢板尺')).toBeTruthy();
  expect(dialog.getByDisplayValue(spec)).toBeTruthy();
  expect(dialog.queryByDisplayValue(command)).toBeNull();
  expect(dialog.getByRole('button', { name: '核对并继续' })).toBeTruthy();
  expect(businessRequest).toHaveBeenCalledWith(endpoints.createIntake, expect.objectContaining({
    data: { target: 'resources', description: command, previousQuestions: [request], fromConversation: true },
  }));
  expect(businessRequest.mock.calls.some(([path]) => path === endpoints.commitIntake('IN-1'))).toBe(false);
}, 30000);
