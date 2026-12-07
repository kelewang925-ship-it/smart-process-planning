import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import AgentConversation from './AgentConversation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('applies a saved table suggestion without resending the original message', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const suggestion = { id: 'advice', role: 'assistant', status: 'complete', text: '| 加工阶段 |\n| --- |\n| 粗车 |' };
  const api = vi.fn().mockResolvedValue({ available: true, canSend: true, messages: [suggestion] });
  const routeAdjustment = vi.fn().mockResolvedValue({ messages: [{ id: 'applied', role: 'assistant', status: 'complete',
    routeSuggestionId: suggestion.id, text: '已更新工作台左侧的候选路线。' }] });
  render(createElement(AgentConversation, { taskId: 'GY-1', nodeKey: 'propose_route', api, routeAdjustment, variant: 'sidebar' }));

  fireEvent.click(await screen.findByRole('button', { name: '应用到候选路线' }));
  expect(await screen.findByText('已应用到候选路线')).toBeTruthy();
  expect(routeAdjustment).toHaveBeenCalledWith({ suggestionId: 'advice' }, expect.any(AbortSignal));
  expect(api.mock.calls.some(([endpoint]) => endpoint.startsWith('POST'))).toBe(false);
});
