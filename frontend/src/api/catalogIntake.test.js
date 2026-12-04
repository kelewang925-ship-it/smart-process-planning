// @vitest-environment node

import { expect, it } from 'vitest';
import { demoRequest } from './demoTransport';

const entry = { id: 'K-104', title: '原内容', table: '场景要求', scope: '场景级',
  scene: '原场景', source: '案例', content: '旧条文', status: '生效' };

function setup() {
  const db = { knowledge: [{ ...entry }], 'knowledge-reviews': [],
    settings: { intakeAgent: { agentConfigId: 'intake', catalogs: ['knowledge'], capabilities: { knowledge: ['search', 'update'] } } } };
  const send = (method, path, data, role = 'maintainer') =>
    demoRequest(db, new URL(path, 'http://local.test'), { method, data, role });
  return { db, send };
}

it('gates draft creation and stages a shared-record change until approval', () => {
  const { db, send } = setup();
  const data = { target: 'knowledge', recordId: entry.id, description: '调整应用场景' };
  expect(() => send('POST', '/intake-drafts', { target: 'knowledge', description: '新增知识' })).toThrow('未授权');
  expect(() => send('POST', '/intake-drafts', data, 'planner')).toThrow('权限');
  const draft = send('POST', '/intake-drafts', data);
  expect(draft.fields.scene).toBe(entry.scene);
  const path = `/intake-drafts/${draft.id}/commit`;
  expect(() => send('POST', path, { fields: draft.fields }, 'planner')).toThrow('本人的录入草稿');
  const review = send('POST', path, { fields: { ...draft.fields, scene: '航空装配' } });
  expect(review.catalogChange).toMatchObject({ recordId: 'K-104', patch: { scene: '航空装配' } });
  expect(db.knowledge[0].scene).toBe(entry.scene);
  expect(send('POST', path, {}).id).toBe(review.id);
  expect(db['knowledge-reviews']).toHaveLength(1);
  send('POST', `/knowledge-reviews/${review.id}/decision`, { decision: 'APPROVED' });
  expect(db.knowledge).toMatchObject([{ id: 'K-104', scene: '航空装配' }]);
});

it('rejects committing a stale preview or a revoked capability', () => {
  const { db, send } = setup();
  const draft = send('POST', '/intake-drafts', { target: 'knowledge', recordId: entry.id, description: '调整场景' });
  const path = `/intake-drafts/${draft.id}/commit`;
  const payload = { fields: { ...draft.fields, scene: '航空装配' } };
  db.knowledge[0].content = '他人已更新';
  expect(() => send('POST', path, payload)).toThrow('记录已变化');
  db.settings.intakeAgent.capabilities.knowledge = ['search'];
  expect(() => send('POST', path, payload)).toThrow('未授权');
  expect(db['knowledge-reviews']).toHaveLength(0);
});

it('rejects transcript conversion when no agent can extract draft fields', () => {
  const { db, send } = setup();
  db.settings.intakeAgent = { catalogs: [] };
  db.resources = [];
  expect(() => send('POST', '/intake-drafts', {
    target: 'resources', description: '转为录入草稿', fromConversation: true,
  })).toThrow('智能录入智能体不可用');
  expect(db['intake-drafts']).toBeUndefined();
  expect(db.resources).toEqual([]);
});
