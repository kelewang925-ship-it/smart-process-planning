import { expect, test } from 'vitest';
import { demoRequest } from './demoTransport.js';
import { ringCode } from './cad/featureDefinitions.js';
import { enabledFeatureSettings } from './localFeatureLibrary.js';

const request = (db, method, suffix = '', data, role = 'maintainer') =>
  demoRequest(db, new URL('http://local/feature-library' + suffix), { method, data, role });
const valueOf = (definition, key) => definition.basicInfo.find(field => field.key === key).value;
const ringPath = '/' + ringCode;
const activeRing = db => enabledFeatureSettings(db)[ringCode];

test('saves the ring definition and snapshots its settings for new jobs', () => {
  const db = {};
  const [seed] = request(db, 'GET', '', undefined, 'planner');
  expect(seed.enabled).toBe(true);
  expect(seed.basicInfo[0]).toMatchObject({ title: '最小槽宽', value: 0.2, unit: 'mm' });
  expect(() => request(db, 'PATCH', ringPath, { minimumDepthMm: 0.3 }, 'planner')).toThrow();
  const runningJob = activeRing(db);
  const updated = request(db, 'PATCH', ringPath, { basicInfo: [{ key: 'minimumDepthMm', value: 0.3 }] });
  expect(valueOf(updated, 'minimumDepthMm')).toBe(0.3);
  expect(valueOf(runningJob, 'minimumDepthMm')).toBe(0.1);
  expect(valueOf(activeRing(db), 'minimumDepthMm')).toBe(0.3);
  expect(request(db, 'PATCH', ringPath, { enabled: false }).enabled).toBe(false);
  expect(activeRing(db)).toBeNull();
  expect(valueOf(request(db, 'PATCH', ringPath, { enabled: true }), 'minimumDepthMm')).toBe(0.3);
});

test('reads the effective legacy settings without activating unpublished changes', () => {
  const previous = { code: ringCode, name: '外圆环槽', version: 1, status: 'published', minimumDepthMm: 0.1, minimumWidthMm: 0.2 };
  const draft = { ...previous, version: 2, status: 'draft', minimumDepthMm: 0.5 };
  const db = { 'feature-library': [draft, previous] };
  expect(valueOf(request(db, 'GET')[0], 'minimumDepthMm')).toBe(0.1);
  expect(valueOf(request(db, 'GET')[0], 'maximumBottomLengthMm')).toBeNull();
  db['feature-library'] = [draft, { ...previous, status: 'disabled' }];
  expect(activeRing(db)).toBeNull();
  expect(valueOf(request(db, 'GET')[0], 'minimumDepthMm')).toBe(0.1);
});

test('updates a radial through hole independently of a saved ring groove', () => {
  const db = { 'feature-library': { code: ringCode, minimumDepthMm: 0.35, enabled: false } };
  const [ring, hole] = request(db, 'GET');
  expect(ring.enabled).toBe(false);
  expect(valueOf(ring, 'minimumDepthMm')).toBe(0.35);
  expect(hole.roles.map(role => role.key)).toEqual(['bore']);
  for (const key of ['basicInfo', 'roles', 'conditions', 'outputs']) expect(Array.isArray(hole[key])).toBe(true);
  const path = '/' + hole.code;
  expect(() => request(db, 'PATCH', path, { minimumDiameterMm: 10, maximumDiameterMm: 8 })).toThrow();
  const saved = request(db, 'PATCH', path, { basicInfo: [{ key: 'minimumDiameterMm', value: 8 }] });
  expect(valueOf(saved, 'minimumDiameterMm')).toBe(8);
  expect(valueOf(request(db, 'GET')[0], 'minimumDepthMm')).toBe(0.35);
});

test('sets, validates and clears an optional maximum bottom length', () => {
  const db = {};
  const key = 'maximumBottomLengthMm';
  expect(valueOf(activeRing(db), key)).toBeNull();
  expect(valueOf(request(db, 'PATCH', ringPath, { [key]: 3.6 }), key)).toBe(3.6);
  expect(valueOf(request(db, 'PATCH', ringPath, { minimumWidthMm: 0.3 }), key)).toBe(3.6);
  for (const value of [0, -1, '3.6', Infinity]) {
    expect(() => request(db, 'PATCH', ringPath, { [key]: value })).toThrow('最大槽底长度');
  }
  expect(valueOf(request(db, 'PATCH', ringPath, { basicInfo: [{ key, value: null }] }), key)).toBeNull();
});

test('round-trips advanced sections and preserves them during ordinary edits', () => {
  const db = {};
  const [definition] = request(db, 'GET');
  const modified = {
    ...definition, inspection: [{ title: '检验', items: [1, '量具'] }],
    basicInfo: [...definition.basicInfo, { key: 'remark', title: '说明', value: '人工核对', unit: '' }],
    roles: definition.roles.map(role => role.key === 'bottom' ? { ...role, label: '圆柱槽底' } : role),
    conditions: [...definition.conditions, { title: '复核', description: '人工复核槽壁' }],
    outputs: definition.outputs.map(output => output.key === 'widthMm' ? { ...output, label: '槽宽实测' } : output),
  };
  expect(() => request(db, 'PATCH', ringPath, { definition: modified }, 'planner')).toThrow();
  expect(request(db, 'PATCH', ringPath, { definition: modified })).toMatchObject(modified);
  const saved = request(db, 'PATCH', ringPath, { basicInfo: [{ key: 'minimumWidthMm', value: 0.3 }] });
  expect(valueOf(saved, 'minimumWidthMm')).toBe(0.3);
  expect(request(db, 'GET')[0]).toMatchObject({
    inspection: modified.inspection, roles: modified.roles, outputs: modified.outputs, conditions: modified.conditions,
  });
  expect(valueOf(request(db, 'GET')[0], 'remark')).toBe('人工核对');
  const { inspection: _, ...removed } = saved;
  expect(request(db, 'PATCH', ringPath, { definition: removed })).not.toHaveProperty('inspection');
});

test('rejects incomplete or incompatible advanced definitions without changing saved data', () => {
  const db = {};
  const [definition] = request(db, 'GET');
  for (const invalid of [
    { ...definition, code: 'SHAFT_RADIAL_HOLE' },
    { ...definition, roles: [] },
    { ...definition, outputs: {} },
    { ...definition, basicInfo: definition.basicInfo.slice(1) },
    { ...definition, inspection: 'Expected an array' },
  ]) {
    expect(() => request(db, 'PATCH', ringPath, { definition: invalid })).toThrow();
  }
  expect(request(db, 'GET')[0]).toEqual(definition);
});

test('validates depth limits for the registered radial blind hole', () => {
  const db = {};
  const definition = request(db, 'GET').find(row => row.code === 'SHAFT_RADIAL_BLIND_HOLE');
  expect(definition.roles.map(role => role.key)).toEqual(['bore', 'floor']);
  const path = '/' + definition.code;
  const basicInfo = [{ key: 'minimumDepthMm', value: 12 }, { key: 'maximumDepthMm', value: 10 }];
  expect(() => request(db, 'PATCH', path, { basicInfo })).toThrow('孔深下限');
  const saved = request(db, 'PATCH', path, { basicInfo: [{ key: 'maximumDepthMm', value: 12 }] });
  expect(valueOf(saved, 'maximumDepthMm')).toBe(12);
});

test('serves piston rod combinations without scheduling drawing reference entries for analysis', () => {
  const db = { 'feature-library': { code: ringCode, enabled: false } };
  const entries = request(db, 'GET', '', undefined, 'planner').filter(row => row.family === '非回转体活塞杆');
  const references = entries.filter(row => row.referenceOnly);
  const automatic = entries.filter(row => !row.referenceOnly);
  expect(references).toHaveLength(2);
  expect(automatic).toHaveLength(3);
  const snapshot = enabledFeatureSettings(db);
  for (const entry of entries) expect(entry.sources[0].url).toMatch(/^https:\/\//);
  for (const reference of references) {
    expect(snapshot).not.toHaveProperty(reference.code);
    expect(() => request(db, 'PATCH', '/' + reference.code, { enabled: true })).toThrow();
  }
  for (const entry of automatic) {
    expect(snapshot[entry.code]).toMatchObject({ enabled: true });
    expect(request(db, 'PATCH', '/' + entry.code, { definition: { ...entry } })).toMatchObject({ sources: entry.sources });
  }
  expect(activeRing(db)).toBeNull();
});

test('schedules only the shaft specification additions with registered rules', () => {
  const db = { 'feature-library': { code: ringCode, enabled: false } };
  const entries = request(db, 'GET');
  const specificationCode = entry => (entry.specification ?? entry.basicInfo)
    .find(field => field.key === 'specificationCode')?.value;
  const additions = entries.filter(specificationCode);
  const codes = additions.map(specificationCode);
  expect(codes).toHaveLength(43);
  expect(new Set(codes).size).toBe(codes.length);
  expect(codes).toEqual(expect.arrayContaining([
    'T09', 'T10', 'T11', 'T12', 'T13', 'T14', 'H13', 'H14', 'H15', 'H16', 'H17',
    'M16', 'M17', 'M18', 'M19', 'M20', 'C09',
  ]));
  const automatic = enabledFeatureSettings(db);
  const recognizedCodes = ['C01', 'C02', 'C03', 'C04', 'C07', 'C08', 'C09', 'H01', 'H05', 'H08', 'H12',
    'H13', 'H14', 'H15', 'H16', 'H17', 'M03', 'M06', 'M07', 'M08', 'M09', 'M10', 'M11', 'M14', 'M15', 'M16',
    'M18', 'M19', 'M20', 'T04', 'T10', 'T12', 'T14'];
  expect(additions.filter(entry => !entry.referenceOnly).map(specificationCode).sort()).toEqual(recognizedCodes);
  for (const entry of additions) {
    expect(entry.conditions.length).toBeGreaterThanOrEqual(2);
    expect(entry.roles.length).toBeGreaterThan(0);
    expect(entry.outputs.length).toBeGreaterThan(0);
    if (entry.referenceOnly) {
      expect(automatic).not.toHaveProperty(entry.code);
    } else {
      expect(automatic[entry.code]).toMatchObject({ enabled: true });
      expect(request(db, 'PATCH', '/' + entry.code, { definition: entry })).toMatchObject({ code: entry.code });
    }
  }
  const entry = additions.find(row => specificationCode(row) === 'H13');
  request(db, 'PATCH', '/' + entry.code, { enabled: false });
  expect(enabledFeatureSettings(db)[entry.code]).toBeNull();
  expect(new Set(entries.map(entry => entry.code)).size).toBe(entries.length);
  expect(activeRing(db)).toBeNull();
});

test('schedules separate thread families and sides, including the correct ISO pipe side', () => {
  const db = {};
  const settings = enabledFeatureSettings(db);
  expect(Object.keys(settings).filter(code => /_(INTERNAL|EXTERNAL)_THREAD$/.test(code))).toHaveLength(19);
  expect(settings).not.toHaveProperty('SHAFT_INTERNAL_THREAD');
  expect(settings).not.toHaveProperty('SHAFT_EXTERNAL_THREAD');
  expect(settings.SHAFT_G_INTERNAL_THREAD.name).toContain('圆柱管内螺纹');
  expect(settings.SHAFT_RC_INTERNAL_THREAD.roles[0].acceptedKinds).toEqual(['cylinder', 'cone']);
  expect(settings).not.toHaveProperty('SHAFT_RC_EXTERNAL_THREAD');
  expect(settings).not.toHaveProperty('SHAFT_R_INTERNAL_THREAD');
  const code = 'SHAFT_UNF_EXTERNAL_THREAD';
  const entry = request(db, 'GET').find(row => row.code === code);
  expect(request(db, 'PATCH', '/' + code, { definition: { ...entry, enabled: false } }).enabled).toBe(false);
  expect(enabledFeatureSettings(db)[code]).toBeNull();
  expect(enabledFeatureSettings(db).SHAFT_UNF_INTERNAL_THREAD.enabled).toBe(true);
});

test('exposes and snapshots the axial conical blind hole independently of the flat-bottom hole', () => {
  const db = {};
  const code = 'SHAFT_AXIAL_CONICAL_BLIND_HOLE';
  const entry = request(db, 'GET').find(row => row.code === code);
  expect(entry?.roles).toMatchObject([{ key: 'bore', kind: 'cylinder' }, { key: 'tip', kind: 'cone' },
    { key: 'entry', kind: 'cone', optional: true }]);
  expect(enabledFeatureSettings(db)[code]).toMatchObject({ enabled: true });
  request(db, 'PATCH', `/${code}`, { enabled: false });
  expect(enabledFeatureSettings(db)[code]).toBeNull();
  expect(enabledFeatureSettings(db).SHAFT_AXIAL_BLIND_HOLE).toMatchObject({ enabled: true });
});
