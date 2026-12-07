import { useEffect, useState } from 'react';
import { businessRequest, itemsOf, subscribeBusinessChanges } from '../api/business';
import { endpoints } from '../api/endpoints';

const taskChanges = /^\/tasks(?:\/|$)/;
const reviewChanges = /^\/(?:knowledge|knowledge-reviews|resources|intake-drafts)(?:\/|$)/;

function countTaskTodos(rows) {
  return rows.reduce((total, row) => {
    const count = Number(row.todoCount);
    return total + (Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0);
  }, 0);
}

function countPendingReviews(rows) {
  return rows.filter(row => row.status === 'PENDING' || row.status === '待审核').length;
}

function countPendingResources(rows) {
  return rows.filter(row => row.reviewStatus === 'pending').length;
}

function useMenuCount(endpoint, role, countRows, changes) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!endpoint) return;
    let activeRequest;
    function refresh() {
      activeRequest?.abort();
      const controller = new window.AbortController();
      activeRequest = controller;
      businessRequest(endpoint, { role, signal: controller.signal }).then(
        payload => {
          if (!controller.signal.aborted) {
            setResult({ role, count: countRows(itemsOf(payload)) });
          }
        },
        () => { if (!controller.signal.aborted) setResult(null); },
      );
    }
    const unsubscribe = subscribeBusinessChanges(path => {
      if (changes.test(path)) refresh();
    });
    refresh();
    return () => { unsubscribe(); activeRequest?.abort(); };
  }, [endpoint, role, countRows, changes]);

  return endpoint && result && result.role === role ? result.count : 0;
}

export function useMenuCounts(user, role) {
  const actions = user?.allowedActions;
  const tasks = useMenuCount(actions?.includes('task.read') ? endpoints.tasks : null, role, countTaskTodos, taskChanges);
  const reviews = useMenuCount(actions?.includes('knowledge.review') ? endpoints.knowledgeReviews : null, role, countPendingReviews, reviewChanges);
  const resources = useMenuCount(actions?.includes('resource.write') ? endpoints.records('resources') : null,
    role, countPendingResources, reviewChanges);
  return { '/tasks': tasks, '/knowledge-reviews': reviews + resources };
}
