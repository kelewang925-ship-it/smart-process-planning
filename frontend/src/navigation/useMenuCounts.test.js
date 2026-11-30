import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { businessRequest } from '../api/business';
import { endpoints } from '../api/endpoints';
import { useMenuCounts } from './useMenuCounts';

const taskReader = { allowedActions: ['task.read'] };
const reviewer = { allowedActions: ['task.read', 'knowledge.review'] };
const ok = data => ({ ok: true, json: async () => data });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('sums task items and only requests review counts for an authorized account', async () => {
  const fetch = vi.fn(async path => ok(path.endsWith('/tasks')
    ? [{ todoCount: 2 }, { todoCount: 1 }, { todoCount: 0 }]
    : [{ status: 'PENDING' }, { status: '待审核' }, { status: '已通过' }]));
  vi.stubGlobal('fetch', fetch);
  const { result, rerender } = renderHook(({ user, role }) => useMenuCounts(user, role), {
    initialProps: { user: taskReader, role: 'planner' },
  });
  await waitFor(() => expect(result.current['/tasks']).toBe(3));
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/v1/tasks']);

  rerender({ user: reviewer, role: 'maintainer' });
  await waitFor(() => expect(result.current['/knowledge-reviews']).toBe(2));
  rerender({ user: taskReader, role: 'planner' });
  expect(result.current['/knowledge-reviews']).toBe(0);
});

it('refreshes the relevant counts after task and review writes succeed', async () => {
  let taskCount = 2;
  let pending = true;
  vi.stubGlobal('fetch', vi.fn(async (path, options) => {
    if (options.method !== 'GET') {
      if (path.includes('/knowledge-reviews/')) pending = false;
      else taskCount = 0;
      return ok({});
    }
    return ok(path.endsWith('/tasks') ? [{ todoCount: taskCount }]
      : [{ status: pending ? 'PENDING' : 'APPROVED' }]);
  }));
  const { result } = renderHook(() => useMenuCounts(reviewer, 'maintainer'));
  await waitFor(() => expect(result.current).toEqual({ '/tasks': 2, '/knowledge-reviews': 1 }));

  await act(() => businessRequest(endpoints.submitNode('task-1', 'features'), { role: 'maintainer', data: {} }));
  await waitFor(() => expect(result.current['/tasks']).toBe(0));
  expect(result.current['/knowledge-reviews']).toBe(1);
  await act(() => businessRequest(endpoints.reviewKnowledge('review-1'), { role: 'maintainer', data: {} }));
  await waitFor(() => expect(result.current['/knowledge-reviews']).toBe(0));
});
