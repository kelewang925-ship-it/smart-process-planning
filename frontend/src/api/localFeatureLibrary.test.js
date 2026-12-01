import { expect, test } from 'vitest';
import { demoRequest } from './demoTransport.js';
import { enabledRingGroove } from './localFeatureLibrary.js';

const request = (db, method, suffix = '', data, role = 'maintainer') =>
  demoRequest(db, new URL(`http://local/feature-library${suffix}`), { method, data, role });

test('saves one definition directly and applies its settings and enabled state to new jobs', () => {
  const db = {};
  const [seed] = request(db, 'GET', '', undefined, 'planner');
  const path = `/${seed.code}`;
  expect(seed).toMatchObject({ enabled: true, minimumDepthMm: 0.1 });
  expect(() => request(db, 'PATCH', path, { minimumDepthMm: 0.3 }, 'planner')).toThrow();
  const runningJob = enabledRingGroove(db);
  expect(request(db, 'PATCH', path, { minimumDepthMm: 0.3 })).toMatchObject({ enabled: true, minimumDepthMm: 0.3 });
  expect(runningJob.minimumDepthMm).toBe(0.1);
  expect(enabledRingGroove(db).minimumDepthMm).toBe(0.3);
  expect(request(db, 'PATCH', path, { enabled: false }).enabled).toBe(false);
  expect(enabledRingGroove(db)).toBeNull();
  expect(request(db, 'PATCH', path, { enabled: true }).minimumDepthMm).toBe(0.3);
  expect(Object.keys(request(db, 'GET')[0])).not.toContain('versions');
});

test('reads the effective legacy settings without activating unpublished changes', () => {
  const code = 'SHAFT_RING_GROOVE';
  const previous = { code, name: '外圆环槽', version: 1, status: 'published', minimumDepthMm: 0.1, minimumWidthMm: 0.2 };
  const draft = { ...previous, version: 2, status: 'draft', minimumDepthMm: 0.5 };
  const db = { 'feature-library': [draft, previous] };
  expect(request(db, 'GET')[0]).toEqual({ code, name: previous.name, enabled: true, minimumDepthMm: 0.1, minimumWidthMm: 0.2 });
  db['feature-library'] = [draft, { ...previous, status: 'disabled' }];
  expect(enabledRingGroove(db)).toBeNull();
  expect(request(db, 'GET')[0].minimumDepthMm).toBe(0.1);
});
