import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { catalogRequest, searchVisibleCatalog } from './localCatalog.js';

const makeDb = () => Object.fromEntries(['resources', 'knowledge', 'rules'].map(area =>
  [area, JSON.parse(readFileSync(`src/api/data/${area}.json`, 'utf8'))]));
const maintainer = { person: { id: 'P1', name: '维护员' }, allowedActions: [
  'knowledge.read', 'knowledge.write', 'rule.read', 'rule.write', 'resource.read', 'resource.write', 'settings.write',
] };
const request = (db, path, method = 'GET', data = {}, user = maintainer) =>
  catalogRequest(db, path.split('/'), method, data, user, new URLSearchParams());

describe('V1.2 三库维护', () => {
  it('待审核的模板候选可在库内检索，但不作为智能体答复依据', () => {
    const db = {
      knowledge: [{ id: 'K-PENDING', title: '轴类工艺候选', scope: '企业级', status: '待核对', reviewStatus: 'pending' }],
      rules: [{ id: 'R-PENDING', title: '轴类工艺候选', scope: '企业级', status: '待核对', reviewStatus: 'pending', enabled: false }],
    };
    const query = new URLSearchParams({ q: '轴类工艺候选' });
    for (const area of ['knowledge', 'rules']) {
      expect(searchVisibleCatalog(db, area, query, maintainer).total).toBe(1);
      expect(searchVisibleCatalog(db, area, query, maintainer, { forAgent: true }).total).toBe(0);
    }
  });

  it('提供完整分类，并兼容读取 CK6150 原始记录', () => {
    const db = { resources: JSON.parse(readFileSync('../demo/data/resources.json', 'utf8')) };
    for (const area of ['knowledge', 'rules']) expect(request(db, `catalog/${area}/categories`)).toHaveLength(18);
    expect(request(db, 'catalog/resources/categories').filter(row => !row.parentCode).map(row => row.code))
      .toEqual(['EQ', 'CT', 'FX', 'MG']);
    const record = request(db, 'resources/EQ-CK6150-01');
    expect(record).toMatchObject({ typeCode: 'EQ-CNC-LATHE', reviewStatus: 'pending', updatedAt: '11-20',
      attributes: { spindleSpeedRpm: { min: 60, max: 4000 }, maxMachiningDiameterMm: null, ratedSpindlePowerKw: null },
      verifiedCapabilities: [], compatibilityRefs: [] });
    expect(record.spec).toBe(db.resources[0].spec);
  });

  it('厂家目录样本只能用于规格筛查', () => {
    const db = makeDb();
    const samples = request(db, 'resources').filter(row => row.name.endsWith('（测试样本）'));
    expect(new Set(samples.map(row => row.categoryCode))).toEqual(new Set(['EQ', 'CT', 'FX']));
    for (const row of samples) {
      expect(row).toMatchObject({ recordLevel: 'model', availabilityStatus: 'unknown', reviewStatus: 'pending',
        resourceCode: null, verifiedCapabilities: [], compatibilityRefs: [] });
      expect(row.sourceRefs.some(ref => /^https:\/\//.test(ref.url))).toBe(true);
    }
    expect(request(db, 'resources/EQ-CK6150-01').attributes).toMatchObject({ maxSwingDiameterMm: 500,
      maxMachiningDiameterMm: null, spindleSpeedRpm: null, ratedSpindlePowerKw: null,
      declaredMaxPowerKw: null, declaredPositionAccuracyMm: null, declaredRepeatPositionAccuracyMm: null, declaredRoughness: null });
    expect(request(db, 'resources/EQ-XK714-01').attributes.tableSizeMm).toBe('800 × 420');
    for (const [diameterMm, status] of [[8, 'needs_review'], [10, 'not_matched']]) {
      const result = request(db, 'resources/matches', 'POST', { resourceIds: ['TO-EM8'], specification: { diameterMm } });
      expect(result[0].status).toBe(status);
    }
  });

  it('量具台账规格保留两张工作表的来源，并将校准状态标记为待核', () => {
    const db = makeDb();
    const gauges = request(db, 'resources').filter(row => row.categoryCode === 'MG');
    expect(gauges).toHaveLength(201);
    expect(new Set(gauges.map(row => row.name)).size).toBe(30);
    for (const row of gauges) {
      expect(row).toMatchObject({ recordLevel: 'model', availabilityStatus: 'unknown', reviewStatus: 'pending',
        resourceCode: null, verifiedCapabilities: [], attributes: { calibrationStatus: 'unknown' } });
      expect(row.attributes.standardRef).toBeTruthy();
      expect(row.sourceRefs).toEqual([expect.stringContaining('常用规格和精度'), expect.stringContaining('计量台账')]);
    }
    expect(gauges.find(row => row.name === '内沟槽数显卡尺')).toMatchObject({ manufacturer: 'INSIZE',
      spec: '规格 9-150，原表精度 0.01', attributes: { standardRef: expect.stringContaining('JJG30-2012') } });
    expect(gauges.find(row => row.name === '万能工具显微镜').spec).toContain('（200×100）mm');
  });

  it('限制分类维护权限，保留模板历史和停用分类的存量记录', () => {
    const db = makeDb();
    const path = 'catalog/resources/categories/EQ-CNC-LATHE';
    expect(() => request(db, path, 'PATCH', { enabled: false }, { ...maintainer, allowedActions: ['resource.read', 'resource.write'] })).toThrow();
    expect(() => request(db, 'catalog/resources/categories/EQ', 'PATCH', { enabled: false })).toThrow();
    const result = request(db, path, 'PATCH', { enabled: false, fieldDefinitions: [{ key: 'oil', label: '油位', type: 'number', unit: 'mm' }] });
    expect(result).toMatchObject({ schemaVersion: 2, versions: [{ schemaVersion: 1 }], enabled: false });
    expect(request(db, 'resources/EQ-CK6150-01').schemaVersion).toBe(1);
    expect(() => request(db, 'resources', 'POST', { id: 'NEW', name: '车床', categoryCode: 'EQ', typeCode: 'EQ-CNC-LATHE' })).toThrow();
  });

  it('预检未知能力和非法数据，停用后仍能读取历史版本', () => {
    const db = makeDb();
    const batch = request(db, 'resources/imports', 'POST', { rows: [
      { id: 'DRILL', name: '钻头', categoryCode: 'CT', typeCode: 'CT-DRILL', attributes: { diameterMm: 8 } },
      { id: 'BAD', name: '非法钻头', categoryCode: 'CT', typeCode: 'CT-DRILL', attributes: { diameterMm: -1 } },
      { id: 'BAD-REF', name: '夹具', kind: '工装夹具', compatibilityRefs: [{ resourceId: 'NONEXISTENT' }] },
    ] });
    expect(batch.rows[0].warnings.length).toBeGreaterThan(0);
    expect(batch.rows.slice(1).every(row => row.error)).toBe(true);
    expect(request(db, `resources/imports/${batch.id}/commit`, 'POST').importedCount).toBe(1);
    const outcomes = request(db, 'resources/matches', 'POST', { categoryCode: 'CT', methodCode: 'DRILL', specification: { diameterMm: 8 } });
    expect(outcomes.find(row => row.id === 'DRILL').status).toBe('needs_review');
    expect(request(db, 'resources/DRILL', 'DELETE').availabilityStatus).toBe('unavailable');
    expect(request(db, 'resources/DRILL/versions/1').availabilityStatus).toBe('unknown');
  });

  it('校验可执行规则，未经审核的规则不能启用', () => {
    const db = makeDb();
    const values = { title: '候选筛选', categoryCode: 'R03', conditions: { all: [
      { field: 'feature.featureCode', operator: 'eq', value: 'T01' },
    ] }, actions: [{ type: 'ADD_METHOD_CANDIDATE', methods: ['TURN'] }] };
    expect(request(db, 'rules', 'POST', values)).toMatchObject({ enabled: false, reviewStatus: 'draft', conditions: { all: [{ value: 'SHAFT_EXTERNAL_CYLINDER' }] } });
    expect(() => request(db, 'rules', 'POST', { ...values, enabled: true })).toThrow();
    expect(() => request(db, 'rules', 'POST', { ...values, actions: [{ type: 'UNDEFINED' }] })).toThrow();
  });

  it('四类模板分别校验字段单位、范围、枚举和日期', () => {
    const db = makeDb();
    const make = (categoryCode, typeCode, attributes, units) => ({ id: `${typeCode}-01`, name: '验证样例', categoryCode, typeCode, attributes, units });
    expect(() => request(db, 'resources', 'POST', make('EQ', 'EQ-CNC-LATHE', { spindleSpeedRpm: { min: 4000, max: 60 } }))).toThrow();
    expect(() => request(db, 'resources', 'POST', make('CT', 'CT-DRILL', { diameterMm: 8 }, { diameterMm: 'cm' }))).toThrow();
    expect(() => request(db, 'resources', 'POST', make('FX', 'FX-CHUCK', { fixtureClass: '自定义' }))).toThrow();
    expect(() => request(db, 'resources', 'POST', make('MG', 'MG-MICROMETER', { calibrationDueDate: '2026-02-30' }))).toThrow();
    expect(request(db, 'resources', 'POST', make('FX', 'FX-CHUCK', { fixtureClass: '通用', clampDiameterMm: { min: 10, max: 25 } }))).toMatchObject({ version: 1 });
  });

  it('验证条件、制造要求和关联资源状态决定候选结果', () => {
    const db = makeDb();
    request(db, 'resources', 'POST', { id: 'FX-LAB', name: '工装', categoryCode: 'FX', typeCode: 'FX-CHUCK',
      availabilityStatus: 'available', reviewStatus: 'approved', sourceRefs: ['夹具验证记录'] });
    request(db, 'resources', 'POST', { id: 'EQ-LAB', name: '车床', categoryCode: 'EQ', typeCode: 'EQ-CNC-LATHE',
      availabilityStatus: 'available', reviewStatus: 'approved', sourceRefs: ['组合验证报告'], compatibilityRefs: [{ resourceId: 'FX-LAB' }],
      verifiedCapabilities: [{ featureCodes: ['SHAFT_EXTERNAL_CYLINDER'], methodCodes: ['TURN'], requirementIds: ['REQ-1'],
        specification: { maxMachiningDiameterMm: 20 }, result: 'matched', sourceRef: '组合验证报告', resourceIds: ['FX-LAB'] }] });
    const query = { resourceIds: ['EQ-LAB'], methodCode: 'TURN', featureCode: 'T01', requirementIds: ['REQ-1'], specification: { maxMachiningDiameterMm: 18 } };
    expect(request(db, 'resources/matches', 'POST', query)[0]).toMatchObject({ status: 'matched', version: 1, sourceRefs: ['组合验证报告'] });
    expect(request(db, 'resources/matches', 'POST', { ...query, requirementIds: ['REQ-2'] })[0].status).toBe('needs_review');
    expect(request(db, 'resources/matches', 'POST', { resourceIds: ['EQ-LAB'] })[0].status).toBe('needs_review');
    request(db, 'resources/FX-LAB', 'PATCH', { attributes: { clampDiameterMm: { min: 0, max: 10 } }, reviewStatus: 'approved' });
    expect(request(db, 'resources/matches', 'POST', query)[0].status).toBe('needs_review');
    request(db, 'resources/FX-LAB', 'DELETE');
    expect(request(db, 'resources/matches', 'POST', query)[0].status).toBe('needs_review');
    expect(request(db, 'resources/FX-LAB/versions/1').availabilityStatus).toBe('available');
  });

  it('模板单位变化时保留旧版本，并清除未经重录的当前数值与能力依据', () => {
    const db = makeDb();
    const template = unit => [{ key: 'oil', label: '油位', type: 'number', unit }];
    request(db, 'catalog/resources/categories', 'POST', { code: 'EQ-CUSTOM', parentCode: 'EQ', name: '专用设备', fieldDefinitions: template('cm') });
    request(db, 'resources', 'POST', { id: 'EQ-OIL', name: '油位样例', categoryCode: 'EQ', typeCode: 'EQ-CUSTOM', attributes: { oil: 10 },
      verifiedCapabilities: [{ specification: { oil: 10 }, sourceRef: '记录', result: 'matched' }] });
    request(db, 'catalog/resources/categories/EQ-CUSTOM', 'PATCH', { fieldDefinitions: template('mm') });
    expect(request(db, 'resources/EQ-OIL', 'PATCH', { upgradeTemplate: true })).toMatchObject({ schemaVersion: 2, attributes: {}, verifiedCapabilities: [] });
    expect(request(db, 'resources/EQ-OIL/versions/1')).toMatchObject({ schemaVersion: 1, attributes: { oil: 10 } });
  });

  it('忽略范围之外的验证证据，并报告已登记规格明确不符的资源', () => {
    const db = makeDb();
    request(db, 'resources', 'POST', { id: 'EQ-RANGE', name: '设备', categoryCode: 'EQ', typeCode: 'EQ-CNC-LATHE',
      availabilityStatus: 'available', reviewStatus: 'approved', sourceRefs: ['组合报告'], verifiedCapabilities: [20, 50].map(max => ({
        methodCodes: ['TURN'], specification: { maxMachiningDiameterMm: max }, result: 'matched', sourceRef: `报告${max}`,
      })) });
    request(db, 'resources', 'POST', { id: 'CT-NOT', name: '铣刀', categoryCode: 'CT', typeCode: 'CT-MILLING',
      attributes: { supportedMethodCodes: ['MILL'], diameterMm: 40 } });
    const query = { resourceIds: ['EQ-RANGE'], methodCode: 'TURN', specification: { maxMachiningDiameterMm: 35 } };
    expect(request(db, 'resources/matches', 'POST', query)[0]).toMatchObject({ status: 'matched', evidence: [{ sourceRef: '报告50' }] });
    expect(request(db, 'resources/matches', 'POST', { resourceIds: ['CT-NOT'], methodCode: 'DRILL', specification: { diameterMm: 8 } })[0].status).toBe('not_matched');
  });

  it('导入预检解析同批引用，并拒绝过期模板和无权提交', () => {
    const db = makeDb();
    const rows = [
      { id: 'CHUCK', name: '夹具', categoryCode: 'FX', typeCode: 'FX-CHUCK', compatibilityRefs: [{ resourceId: 'LATHE' }] },
      { id: 'LATHE', name: '车床', categoryCode: 'EQ', typeCode: 'EQ-CNC-LATHE' },
    ];
    const batch = request(db, 'resources/imports', 'POST', { rows });
    expect(batch.rows.every(row => !row.error)).toBe(true);
    const commit = `resources/imports/${batch.id}/commit`;
    expect(() => request(db, commit, 'POST', {}, { ...maintainer, allowedActions: ['resource.read'] })).toThrow();
    request(db, 'catalog/resources/categories/EQ-CNC-LATHE', 'PATCH', { fieldDefinitions: [{ key: 'note', label: '备注', type: 'text' }] });
    expect(() => request(db, commit, 'POST')).toThrow(/重新预检/);
    expect(db.resources.some(row => row.id === 'CHUCK')).toBe(false);
  });
});
