import { ReadableStream } from 'node:stream/web';
import { TextEncoder } from 'node:util';
import { createElement } from 'react';
import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CatalogWorkspace from './CatalogWorkspace';

const historyKey = 'catalog-assistant-thinking-test';

afterEach(() => {
  cleanup();
  window.sessionStorage.removeItem(historyKey);
});

it('shows thinking during generation and removes it after the catalog reply completes', async () => {
  let streamController;
  const stream = new ReadableStream({ start(controller) { streamController = controller; } });
  const encoder = new TextEncoder();
  const emit = event => streamController.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
  const api = vi.fn().mockResolvedValue(stream);
  render(createElement(App, null, createElement(CatalogWorkspace, {
    area: 'knowledge', historyKey, api, rows: [], categories: [], scopedRows: [], filters: {}, selection: 'all',
  })));

  fireEvent.click(screen.getByRole('button', { name: '精加工后要检验哪些项' }));
  expect(await screen.findByText('等待智能体回复…')).toBeTruthy();

  emit({ type: 'process', phase: 'thinking', text: '正在核对条目' });
  const process = (await screen.findByText('正在思考')).closest('details');
  expect(process.open).toBe(true);
  expect(process.textContent).toContain('正在核对条目');

  emit({ type: 'delta', text: '已找到检验要求。' });
  expect(await screen.findByText('已找到检验要求。')).toBeTruthy();
  expect(process.open).toBe(false);

  emit({ type: 'result', source: 'AGENT', answer: '已找到检验要求。', items: [], total: 0 });
  streamController.close();
  await waitFor(() => expect(screen.queryByText('思考过程')).toBeNull());
  expect(screen.getByText('已找到检验要求。')).toBeTruthy();
});
