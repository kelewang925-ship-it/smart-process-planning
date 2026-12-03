import { LocalApiError, requireAction } from './demoTransport.js';
import { featureDefinitions, referenceFeatureDefinitions, ringCode } from './cad/featureDefinitions.js';

export const definitionSections = ['basicInfo', 'roles', 'conditions', 'outputs'];
const invalid = message => new LocalApiError(422, 'INVALID_FEATURE_DEFINITION', message);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && Boolean(value.trim());
const identifier = value => text(value) && !Object.hasOwn(Object.prototype, value) && value !== 'prototype';
const geometryKinds = ['plane', 'cylinder', 'cone', 'torus', 'sphere', 'bspline', 'other'];

function settingsOf(db) {
  const stored = db['feature-library'];
  if (!stored) return {};
  if (!Array.isArray(stored)) return stored.code === ringCode ? { [ringCode]: stored } : stored;
  // The old format contained versions of the ring groove definition.
  const published = stored.find(row => row.status === 'published');
  const effective = published ?? stored.find(row => row.status === 'disabled') ?? stored[0];
  return effective ? { [ringCode]: { ...effective, enabled: Boolean(published) } } : {};
}

function settingsFor(schema, stored) {
  if (stored && definitionSections.every(key => Array.isArray(stored[key]))) return { ...schema, ...stored };
  const values = new Map(stored?.basicInfo?.map(field => [field.key, field.value]));
  return {
    ...schema, name: stored?.name ?? schema.name, enabled: stored?.enabled ?? true,
    basicInfo: schema.basicInfo.map(field => ({
      ...field, value: values.has(field.key) ? values.get(field.key) : stored?.[field.key] ?? field.value,
    })),
  };
}

export function featureSettings(db) {
  const stored = settingsOf(db);
  return Object.fromEntries(featureDefinitions.map(schema => [schema.code, settingsFor(schema, stored[schema.code])]));
}

export function enabledFeatureSettings(db) {
  return Object.fromEntries(Object.entries(featureSettings(db)).map(([code, settings]) => [
    code, settings.enabled ? settings : null,
  ]));
}

function validateThresholds(schema, basicInfo) {
  const values = new Map(basicInfo.map(field => [field.key, field.value]));
  for (const field of schema.basicInfo) {
    const value = values.get(field.key);
    if (!(value === null && field.optional)
        && (!Number.isFinite(value) || value < field.min || (field.max != null && value > field.max))) {
      throw invalid(`${field.title}缺失或超出有效范围。`);
    }
  }
  for (const { range, title } of schema.conditions) {
    if (!range) continue;
    const [min, max] = range.map(key => values.get(key));
    if (min != null && max != null && min > max) throw invalid(`${title}下限须小于或等于上限。`);
  }
}

function validateNameAndStatus({ name, enabled }) {
  if (!text(name) || name.trim().length > 80 || typeof enabled !== 'boolean') throw invalid('请填写定义名称和启用状态。');
}

function validateRule(definition) {
  if (definition.rule === undefined) return;
  const rule = definition.rule;
  const strings = value => typeof value === 'string' && Boolean(value.trim());
  if (!record(rule) || !identifier(rule.id) || !strings(rule.recognizer) || !strings(rule.evidence)
      || !['automatic', 'candidate'].includes(rule.status)
      || !Array.isArray(rule.predicates) || !rule.predicates.every(strings)
      || (rule.exclusions !== undefined && (!Array.isArray(rule.exclusions) || !rule.exclusions.every(strings)))) {
    throw invalid('识别规则需包含 id、实现位置、证据类型、结论强度和正向条件列表。');
  }
}

function validateParent(definition) {
  if (definition.parentCode === undefined) return;
  if (!text(definition.parentCode) || !featureDefinitions.some(row => row.code === definition.parentCode)) {
    throw invalid('上级特征编码必须是已注册的特征定义。');
  }
}

function advancedDefinition(schema, definition) {
  if (!record(definition) || definition.code !== schema.code || definition.type !== schema.type) {
    throw invalid('JSON 必须是当前特征的定义对象，code 和 type 须与已注册的识别器一致。');
  }
  validateNameAndStatus(definition);
  const keyed = (name, rows, valid) => {
    if (rows.some(row => !record(row) || !identifier(row.key) || !valid(row))
        || new Set(rows.map(row => row.key)).size !== rows.length) throw invalid(`${name}存在无效条目或重复 key。`);
  };
  for (const key of definitionSections) {
    if (!Array.isArray(definition[key])) throw invalid(`${key} 必须是数组。`);
  }
  keyed('基本信息', definition.basicInfo, row => text(row.title) && typeof row.unit === 'string'
    && Object.hasOwn(row, 'value') && (row.value === null || ['string', 'boolean'].includes(typeof row.value) || Number.isFinite(row.value)));
  keyed('组成面及角色', definition.roles, row => text(row.label) && geometryKinds.includes(row.kind)
    && typeof row.description === 'string' && (row.optional === undefined || typeof row.optional === 'boolean')
    && (row.acceptedKinds === undefined || (Array.isArray(row.acceptedKinds) && row.acceptedKinds.includes(row.kind)
      && row.acceptedKinds.every(kind => geometryKinds.includes(kind))))
    && (row.color === undefined || (typeof row.color === 'string' && /^#[0-9a-f]{6}$/i.test(row.color))));
  keyed('输出参数', definition.outputs, row => text(row.label) && typeof row.source === 'string' && typeof row.unit === 'string');
  if (definition.conditions.some(row => !record(row) || !text(row.title) || !text(row.description))) {
    throw invalid('组合条件中的条目需包含 title 和 description。');
  }
  const roles = new Map(definition.roles.map(role => [role.key, role]));
  for (const role of schema.roles) {
    const configured = roles.get(role.key);
    if ((configured && configured.kind !== role.kind) || (!role.optional && (!configured || configured.optional))) {
      throw invalid(`保留识别器所需的角色 ${role.key} 及其曲面类型。`);
    }
  }
  validateThresholds(schema, definition.basicInfo);
  validateRule(definition);
  validateParent(definition);
  for (const [key, value] of Object.entries(definition)) {
    if (['code', 'type', 'name', 'enabled'].includes(key)) continue;
    if (['family', 'description', 'samples', 'parentCode'].includes(key) && typeof value === 'string') continue;
    if (key === 'rule' && record(value)) continue;
    if (!identifier(key) || !Array.isArray(value)) throw invalid(`附加定义 ${key} 必须是数组。`);
  }
  const registeredFields = new Map(schema.basicInfo.map(field => [field.key, field]));
  return {
    ...schema, ...definition, name: definition.name.trim(),
    basicInfo: definition.basicInfo.map(field => {
      const registered = registeredFields.get(field.key);
      return registered ? { ...field, unit: registered.unit, min: registered.min, max: registered.max, optional: registered.optional } : field;
    }),
  };
}

export function featureLibraryRequest(db, [, definitionCode], method, data, user) {
  requireAction(user, 'master-data.read');
  const settings = featureSettings(db);
  if (method === 'GET' && !definitionCode) return [
    ...Object.values(settings), ...referenceFeatureDefinitions.map(definition => ({ ...definition, referenceOnly: true })),
  ];
  requireAction(user, 'master-data.write');
  const schema = featureDefinitions.find(row => row.code === definitionCode);
  if (!schema) throw new LocalApiError(404, 'FEATURE_DEFINITION_NOT_FOUND', '加工特征定义不存在');
  if (method !== 'PATCH') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持直接保存定义');

  if (data && Object.hasOwn(data, 'definition')) {
    const saved = advancedDefinition(schema, data.definition);
    db['feature-library'] = { ...settings, [definitionCode]: saved };
    return saved;
  }
  const current = settings[definitionCode];
  const input = { ...current, ...data };
  validateNameAndStatus(input);
  const allowedKeys = new Set(schema.basicInfo.map(field => field.key));
  const fields = data?.basicInfo ?? [];
  if (!Array.isArray(fields) || fields.some(field => !allowedKeys.has(field?.key) || !Object.hasOwn(field, 'value'))
      || new Set(fields.map(field => field.key)).size !== fields.length) throw invalid('基本信息包含无效字段。');
  const updates = new Map(fields.map(field => [field.key, field.value]));
  const basicInfo = current.basicInfo.map(field => ({
    ...field, value: updates.has(field.key) ? updates.get(field.key)
      : allowedKeys.has(field.key) && Object.hasOwn(input, field.key) ? input[field.key] : field.value,
  }));
  validateThresholds(schema, basicInfo);
  const saved = { ...current, name: input.name.trim(), enabled: input.enabled, basicInfo };
  db['feature-library'] = { ...settings, [definitionCode]: saved };
  return saved;
}
