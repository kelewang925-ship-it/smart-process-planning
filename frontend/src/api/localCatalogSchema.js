import { LocalApiError, localTime, requireAction } from './demoTransport.js';
import { actionTypes, availabilityLabels, defaultCatalogCategories, featureCode, knowledgeTableByCategory,
  incompatibleResourceFields, recordLevelLabels, resourceTemplate, reviewLabels } from './catalogSchema.js';

export const catalogError = message => new LocalApiError(422, 'INVALID_CATALOG_RECORD', message);
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const codePattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;
const keyPattern = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const hasText = value => typeof value === 'string' && Boolean(value.trim());
const validCodes = values => Array.isArray(values) && values.every(value => typeof value === 'string' && codePattern.test(value));
const objectOrError = (value, label) => { if (!isObject(value)) throw catalogError(`${label}须为对象`); };

const knowledgeAliases = { machining_method: 'K02' };
const ruleAliases = { method_selection: 'R03' };
const knowledgeMapping = { 'K-104': 'K13', 'K-107': 'K18', 'K-103': 'K14', 'K-112': 'K14', 'K-115': 'K13', 'K-118': 'K13', 'K-120': 'K05', 'K-121': 'K13' };
const ruleMapping = { 'R-018': 'R17', 'R-012': 'R15', 'R-009': 'R17', 'R-025': 'R13', 'R-026': 'R09' };
const resourceMapping = {
  'EQ-CK6150-01': ['EQ-CNC-LATHE', 'CK6150'], 'EQ-XK714-01': ['EQ-MILL', 'XK714'],
  'TO-CNMG120408': ['CT-TURNING', 'CNMG120408'], 'TO-EM8': ['CT-MILLING'],
  'FI-SC-01': ['FX-CHUCK'], 'FI-VB-01': ['FX-VISE'], 'GA-MIC-25': ['MG-MICROMETER'],
  'GA-CAL-150': ['MG-CALIPER'], 'GA-ROUGH-01': ['MG-ROUGHNESS'],
};
const kindCodes = { 设备: 'EQ', 刀具: 'CT', 工装夹具: 'FX', 量具: 'MG' };
const statusCodes = Object.fromEntries(Object.entries(availabilityLabels).map(([key, label]) => [label, key]));
const lookup = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;

export function catalogCategories(db, area) {
  const stored = db['catalog-categories'] ?? {};
  const definitions = new Map(defaultCatalogCategories[area].map(item => [item.code, item]));
  for (const definition of Object.values(stored)) if (definition.catalog === area) definitions.set(definition.code, definition);
  return [...definitions.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
}

export function adaptCatalogRecord(area, row) {
  if (area === 'knowledge') return { ...row, categoryCode: row.categoryCode ?? lookup(knowledgeAliases, row.category) ?? lookup(knowledgeMapping, row.id) ?? null };
  if (area === 'rules') return { enabled: false, reviewStatus: 'draft', ...row,
    categoryCode: row.categoryCode ?? lookup(ruleAliases, row.category) ?? lookup(ruleMapping, row.id) ?? null };
  const categoryCode = row.categoryCode ?? lookup(kindCodes, row.kind) ?? null;
  const [type, model] = lookup(resourceMapping, row.id) ?? [];
  const typeCode = Object.hasOwn(row, 'typeCode') ? row.typeCode : type?.startsWith(`${categoryCode}-`) ? type : null;
  const ck = row.id === 'EQ-CK6150-01' && !Object.hasOwn(row, 'attributes');
  const capability = row.capabilities;
  return {
    resourceCode: null, model: model ?? null, recordLevel: row.id === 'EQ-CK6150-01' ? 'asset' : 'model',
    availabilityStatus: lookup(statusCodes, row.status) ?? 'unknown', reviewStatus: 'pending',
    compatibilityRefs: [], verifiedCapabilities: [], sourceRefs: [], attachments: [], version: 1, schemaVersion: 1,
    ...row, categoryCode, typeCode,
    attributes: row.attributes ?? (ck ? {
      maxSwingDiameterMm: row.spec === '最大回转直径 500 mm，主轴 4000 r/min' ? 500 : null,
      maxMachiningDiameterMm: null, maxMachiningLengthMm: null,
      spindleSpeedRpm: capability?.spindle === '60-4000 r/min' ? { min: 60, max: 4000 } : null,
      declaredMaxPowerKw: capability?.maxPower === '11 kW' ? 11 : null, powerType: null, ratedSpindlePowerKw: null,
      declaredPositionAccuracyMm: capability?.positionAccuracy === '0.005 mm' ? 0.005 : null,
      declaredRepeatPositionAccuracyMm: row.capability?.includes('重复定位精度 0.005 mm') ? 0.005 : null,
      declaredRoughness: capability?.roughness === 'Ra0.8' ? { parameter: 'Ra', value: 0.8, unit: null } : null,
      supportedMethodCodes: [], supportedFeatureCodes: [],
    } : {}),
  };
}

export function resourceWarnings(row) {
  const warnings = [];
  if (!row.categoryCode || !row.typeCode) warnings.push('资源类型待分类');
  if (row.availabilityStatus === 'unknown') warnings.push('可用状态待核');
  if (row.reviewStatus !== 'approved') warnings.push('资源数据待审核');
  if (!row.verifiedCapabilities.length) warnings.push('缺少已验证能力');
  if (row.categoryCode === 'EQ' && row.attributes.declaredMaxPowerKw != null && !row.attributes.powerType) warnings.push('标称功率类型待核');
  if (row.categoryCode === 'EQ' && row.attributes.declaredRoughness && !row.attributes.declaredRoughness.unit) warnings.push('标称粗糙度单位及验证条件待核');
  if (row.id === 'EQ-XK714-01' && row.spec?.includes('800×320') && row.capabilities?.tableSize?.includes('800 × 400')) warnings.push('原始工作台尺寸存在冲突');
  if (row.categoryCode === 'MG' && !row.attributes.calibrationDueDate) warnings.push('校准有效期待核');
  return warnings;
}

export function changeResourceCategory(db, code, data, user) {
  requireAction(user, 'settings.write');
  const categories = catalogCategories(db, 'resources');
  const previous = code && categories.find(item => item.code === code);
  if (code && !previous) throw new LocalApiError(404, 'NOT_FOUND', '分类不存在');
  const parentCode = previous?.parentCode ?? data.parentCode;
  const parent = categories.find(item => item.code === parentCode && !item.parentCode);
  const nextCode = code ?? data.code;
  if (previous && !previous.parentCode || !parent || typeof nextCode !== 'string'
    || !new RegExp(`^${parentCode}-[A-Z0-9]+(?:-[A-Z0-9]+)*$`).test(nextCode)
    || (!code && categories.some(item => item.code === nextCode))
    || (code && data.code !== undefined && data.code !== code)
    || (code && data.parentCode !== undefined && data.parentCode !== parentCode)) throw catalogError('请使用固定资源一级分类下的唯一二级编码');
  const { name = previous?.name, description = previous?.description ?? '', enabled = previous?.enabled ?? true,
    sortOrder = previous?.sortOrder ?? 100, fieldDefinitions = previous?.fieldDefinitions ?? [] } = data;
  if (!hasText(name) || typeof description !== 'string' || !Number.isInteger(sortOrder) || sortOrder < 0
    || typeof enabled !== 'boolean' || !Array.isArray(fieldDefinitions)) throw catalogError('请检查分类名称、排序、状态和字段模板');
  const keys = new Set(parent.fieldDefinitions.map(field => field.key));
  for (const field of fieldDefinitions) {
    if (!isObject(field) || !keyPattern.test(field.key ?? '') || keys.has(field.key) || Object.hasOwn(Object.prototype, field.key) || !hasText(field.label)
      || !['text', 'number', 'range', 'enum', 'date', 'codes', 'object'].includes(field.type)
      || (field.unit != null && typeof field.unit !== 'string')
      || (field.required != null && typeof field.required !== 'boolean')
      || (field.requiredWhen != null && (!isObject(field.requiredWhen) || !keyPattern.test(field.requiredWhen.key ?? '')
        || !['string', 'number', 'boolean'].includes(typeof field.requiredWhen.equals)))
      || (field.integer != null && typeof field.integer !== 'boolean')
      || (field.type === 'enum' && (!Array.isArray(field.options) || !field.options.length || !field.options.every(hasText)))
      || [field.min, field.max].some(value => value != null && !Number.isFinite(value))
      || (field.min != null && field.max != null && field.min > field.max)) throw catalogError('字段模板包含重复、保留或无效的字段定义');
    keys.add(field.key);
  }
  if (fieldDefinitions.some(field => field.requiredWhen && (field.requiredWhen.key === field.key || !keys.has(field.requiredWhen.key)))) {
    throw catalogError('必填条件须引用同模板中的其他字段');
  }
  const changed = previous && JSON.stringify(fieldDefinitions) !== JSON.stringify(previous.fieldDefinitions);
  const versions = changed ? [...(previous.versions ?? []), {
    schemaVersion: previous.schemaVersion, fieldDefinitions: previous.fieldDefinitions, supersededAt: localTime(),
  }] : previous?.versions ?? [];
  const record = { catalog: 'resources', code: nextCode, parentCode, name: name.trim(), description, sortOrder, enabled,
    fieldDefinitions, schemaVersion: (previous?.schemaVersion ?? 1) + Number(Boolean(changed)), reviewStatus: 'approved', versions };
  (db['catalog-categories'] ??= {})[nextCode] = record;
  return record;
}

export function validateCatalogEntry(area, values, current, user) {
  const incomingCode = values.categoryCode ?? lookup(area === 'knowledge' ? knowledgeAliases : ruleAliases, values.category);
  if (incomingCode != null && !defaultCatalogCategories[area].some(item => item.code === incomingCode)) throw catalogError('分类编码无效');
  if (incomingCode != null) values.categoryCode = incomingCode;
  if (area === 'knowledge') {
    if (!values.table && incomingCode) values.table = current?.table ?? knowledgeTableByCategory[incomingCode];
    if (values.applicableFeatureCodes !== undefined) {
      if (!validCodes(values.applicableFeatureCodes)) throw catalogError('加工特征请使用规范编码');
      values.applicableFeatureCodes = values.applicableFeatureCodes.map(featureCode);
    }
    if (values.candidateMethods !== undefined && (!Array.isArray(values.candidateMethods) || !values.candidateMethods.every(hasText))) throw catalogError('候选方法须为文本数组');
    return;
  }
  const rule = { ...current, ...values };
  if (values.reviewStatus !== undefined && !Object.hasOwn(reviewLabels, values.reviewStatus)) throw catalogError('规则审核状态无效');
  if (values.enabled !== undefined && typeof values.enabled !== 'boolean') throw catalogError('规则启用状态须为布尔值');
  if (rule.priority !== undefined && (!Number.isInteger(rule.priority) || rule.priority < 0)) throw catalogError('规则优先级须为非负整数');
  if (rule.conditions != null) {
    objectOrError(rule.conditions, '执行条件');
    if (!Object.keys(rule.conditions).length || Object.entries(rule.conditions).some(([key, tests]) => !['all', 'any'].includes(key)
      || !Array.isArray(tests) || !tests.length || tests.some(test => !isObject(test) || !hasText(test.field)
        || !['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in'].includes(test.operator) || !Object.hasOwn(test, 'value')
        || (['lt', 'lte', 'gt', 'gte'].includes(test.operator) && !Number.isFinite(test.value))
        || (test.operator === 'in' && !Array.isArray(test.value))))) throw catalogError('请检查规则的条件字段、运算符和值');
    values.conditions = Object.fromEntries(Object.entries(rule.conditions).map(([key, tests]) => [key, tests.map(test => ({ ...test,
      value: test.field === 'feature.featureCode' ? Array.isArray(test.value) ? test.value.map(featureCode) : featureCode(test.value) : test.value,
    }))]));
  }
  if (rule.actions != null && (!Array.isArray(rule.actions) || rule.actions.some(action => !isObject(action) || !actionTypes.includes(action.type)
    || (['ADD_METHOD_CANDIDATE', 'EXCLUDE_METHOD'].includes(action.type) && (!Array.isArray(action.methods) || !action.methods.length || !action.methods.every(hasText)))))) {
    throw catalogError('请填写有效的规则行为及参数');
  }
  const edited = ['categoryCode', 'title', 'condition', 'conditions', 'actions', 'sourceClause', 'order', 'priority', 'scope', 'scene', 'partType', 'requirementLevel']
    .some(key => Object.hasOwn(values, key) && JSON.stringify(values[key]) !== JSON.stringify(current?.[key]));
  if (values.reviewStatus === 'approved') {
    requireAction(user, 'settings.write');
    if (!hasText(rule.sourceClause)) throw catalogError('审核规则须填写来源依据');
  } else if (edited && current?.reviewStatus === 'approved') {
    values.reviewStatus ??= 'pending';
    values.enabled ??= false;
  }
  if ((values.enabled ?? rule.enabled) && ((values.reviewStatus ?? rule.reviewStatus) !== 'approved' || !rule.conditions || !rule.actions?.length)) {
    throw catalogError('规则须通过审核并具备执行条件和行为后才能启用');
  }
  if (!current) { values.enabled ??= false; values.reviewStatus ??= 'draft'; }
  if (!current || current.actions?.length || rule.actions?.length) values.status = (values.enabled ?? rule.enabled) ? '生效' : '待核对';
}

export function validateAttribute(field, value) {
  if (value == null || value === '') return !field.required;
  const numeric = item => Number.isFinite(item) && (!field.integer || Number.isInteger(item))
    && (field.min == null || item >= field.min) && (field.max == null || item <= field.max);
  switch (field.type) {
    case 'number': return numeric(value);
    case 'range': return isObject(value) && Object.keys(value).every(key => ['min', 'max'].includes(key))
      && (value.min == null ? !field.required : numeric(value.min)) && (value.max == null ? !field.required : numeric(value.max))
      && (value.min == null || value.max == null || value.min <= value.max);
    case 'enum': return field.options.includes(value);
    case 'date': return date(value);
    case 'codes': return validCodes(value) && (!field.required || value.length > 0);
    case 'object': return isObject(value);
    default: return hasText(value);
  }
}

const resourceTextFields = ['name', 'resourceCode', 'model', 'spec', 'specification', 'capability', 'compatibility', 'manufacturer',
  'department', 'workshop', 'location', 'scope', 'scene', 'notes'];

export function prepareResource(db, data, current, user, { importing = false, pendingIds = new Set() } = {}) {
  objectOrError(data, '资源');
  if (data.kind != null && typeof data.kind !== 'string') throw catalogError('原资源类别须为文本');
  const id = current?.id ?? data.id;
  const previous = current && adaptCatalogRecord('resources', current);
  const categoryCode = Object.hasOwn(data, 'categoryCode') ? data.categoryCode
    : Object.hasOwn(data, 'kind') && data.kind !== previous?.kind ? lookup(kindCodes, data.kind) ?? null : previous?.categoryCode ?? null;
  const typeCode = Object.hasOwn(data, 'typeCode') ? data.typeCode : categoryCode === previous?.categoryCode ? previous.typeCode : null;
  const typeChanged = !previous || categoryCode !== previous.categoryCode || typeCode !== previous.typeCode;
  const definitions = catalogCategories(db, 'resources');
  const category = definitions.find(item => item.code === categoryCode && !item.parentCode);
  const type = definitions.find(item => item.code === typeCode && item.parentCode === categoryCode);
  if ((categoryCode != null && !category) || (typeCode != null && (!type || (!type.enabled && typeChanged)))) throw catalogError('资源分类、二级类型无效或已停用');
  if (data.kind && category && data.kind !== category.name) throw catalogError('旧类别与一级分类不一致');
  if (data.attributes !== undefined) objectOrError(data.attributes, '资源属性');
  const schemaVersion = typeChanged || data.upgradeTemplate === true ? type?.schemaVersion ?? 1 : previous.schemaVersion;
  const template = resourceTemplate(definitions, categoryCode, typeCode, schemaVersion);
  const incompatible = previous ? incompatibleResourceFields(
    resourceTemplate(definitions, previous.categoryCode, previous.typeCode, previous.schemaVersion), template,
  ) : [];
  if (data.units !== undefined && (!isObject(data.units) || Object.entries(data.units).some(([key, unit]) =>
    !template.some(field => field.key === key && field.unit === unit)))) throw catalogError('字段单位与分类模板不一致');
  const attributes = typeChanged ? { ...data.attributes } : { ...previous.attributes, ...data.attributes };
  if (data.upgradeTemplate === true) for (const key of incompatible) if (!Object.hasOwn(data.attributes ?? {}, key)) delete attributes[key];
  if (Object.keys(data.attributes ?? {}).some(key => !template.some(field => field.key === key))) throw catalogError('属性包含当前分类模板未定义的字段');
  for (const field of template) {
    const required = field.required || Boolean(field.requiredWhen && attributes[field.requiredWhen.key] === field.requiredWhen.equals);
    if (!validateAttribute({ ...field, required }, attributes[field.key])) throw catalogError(`${field.label}${field.unit ? `（${field.unit}）` : ''}缺失或格式、范围无效`);
  }
  if (attributes.supportedFeatureCodes) attributes.supportedFeatureCodes = attributes.supportedFeatureCodes.map(featureCode);
  const record = { ...previous, ...Object.fromEntries(resourceTextFields.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])),
    id, categoryCode, typeCode, schemaVersion, attributes,
    kind: category?.name ?? data.kind ?? previous?.kind ?? '待分类',
    availabilityStatus: data.availabilityStatus ?? (data.status !== undefined && data.status !== previous?.status
      ? lookup(statusCodes, data.status) ?? (data.status === '待补录' ? 'unknown' : undefined) : previous?.availabilityStatus ?? 'unknown'),
    reviewStatus: data.reviewStatus ?? previous?.reviewStatus ?? 'draft', recordLevel: data.recordLevel ?? previous?.recordLevel ?? 'model',
  };
  record.status = data.availabilityStatus !== undefined ? availabilityLabels[record.availabilityStatus]
    : data.status ?? previous?.status ?? availabilityLabels[record.availabilityStatus];
  if (!hasText(record.name) || resourceTextFields.some(key => record[key] != null && typeof record[key] !== 'string')
    || !Object.hasOwn(availabilityLabels, record.availabilityStatus) || !Object.hasOwn(reviewLabels, record.reviewStatus)
    || !Object.hasOwn(recordLevelLabels, record.recordLevel)) throw catalogError('请检查资源名称、公共字段和状态');
  if (!current && (typeof id !== 'string' || !codePattern.test(id))) throw catalogError('资源编号为空或格式无效');
  if (record.resourceCode?.trim() && db.resources.some(row => row.id !== id
    && row.resourceCode?.trim().toUpperCase() === record.resourceCode.trim().toUpperCase())) throw catalogError('厂内资源编号重复');
  if (data.capabilities !== undefined && data.capabilities !== null) objectOrError(data.capabilities, '原始能力参数');
  if (data.capabilities !== undefined) record.capabilities = data.capabilities;
  for (const key of ['sourceRefs', 'attachments', 'compatibilityRefs', 'verifiedCapabilities']) {
    record[key] = Object.hasOwn(data, key) ? data[key] : previous?.[key] ?? [];
    if (!Array.isArray(record[key])) throw catalogError(`${key} 须为数组`);
  }
  const newEvidence = Object.hasOwn(data, 'verifiedCapabilities') && JSON.stringify(data.verifiedCapabilities) !== JSON.stringify(previous?.verifiedCapabilities);
  if (previous && (typeChanged || incompatible.length) && !newEvidence) record.verifiedCapabilities = [];
  for (const key of ['sourceRefs', 'attachments']) if (record[key].some(ref => !hasText(ref) && (!isObject(ref) || !hasText(ref.id) && !hasText(ref.url)))) throw catalogError(`${key} 包含无效引用`);
  const checkRef = ref => hasText(ref) && ref !== id && (db.resources.some(row => row.id === ref) || pendingIds.has(ref));
  if (record.compatibilityRefs.some(ref => !isObject(ref) || !checkRef(ref.resourceId)
    || (ref.sourceRef != null && !hasText(ref.sourceRef)) || (ref.conditions != null && !isObject(ref.conditions)))) {
    throw catalogError('配套资源引用不存在、自引用或依据、条件格式无效');
  }
  record.verifiedCapabilities = record.verifiedCapabilities.map(evidence => {
    if (!isObject(evidence) || !hasText(evidence.sourceRef) || !isObject(evidence.specification)
      || !['matched', 'not_matched', 'needs_review'].includes(evidence.result)
      || ['featureCodes', 'methodCodes', 'materialCodes', 'requirementIds', 'resourceIds'].some(key => evidence[key] != null && !validCodes(evidence[key]))
      || (evidence.resourceIds ?? []).some(ref => !checkRef(ref)) || (evidence.validUntil != null && !date(evidence.validUntil))
      || (evidence.resourceVersions != null && (!isObject(evidence.resourceVersions) || Object.entries(evidence.resourceVersions).some(([ref, number]) =>
        !evidence.resourceIds?.includes(ref) || !Number.isInteger(number) || number < 1 || ![
          ...db.resources.filter(resource => resource.id === ref).map(resource => resource.version ?? 1),
          ...(db['resource-versions'] ?? []).filter(resource => resource.id === ref).map(resource => resource.version),
          ...(pendingIds.has(ref) ? [1] : []),
        ].includes(number))))
      || Object.entries(evidence.specification).some(([key, value]) => !template.some(field => field.key === key && validateAttribute(field, value)))) {
      throw catalogError('能力记录须填写验证结果、适用规格及依据，关联资源必须存在');
    }
    if (!newEvidence || !evidence.resourceIds?.length) return evidence;
    const resourceVersions = Object.fromEntries(evidence.resourceIds.map(ref => [ref,
      evidence.resourceVersions?.[ref] ?? db.resources.find(resource => resource.id === ref)?.version ?? 1,
    ]));
    return { ...evidence, resourceVersions };
  });
  if (importing && record.reviewStatus === 'approved') throw catalogError('导入记录须由维护人员审核');
  if (record.reviewStatus === 'approved' && (data.reviewStatus === 'approved' || !previous || previous.reviewStatus !== 'approved')) {
    requireAction(user, 'settings.write');
    if (!record.sourceRefs.length) throw catalogError('审核资源须填写来源依据');
    record.reviewedAt = localTime();
    record.reviewedBy = user.person.name;
  } else if (previous?.reviewStatus === 'approved' && Object.keys(record).some(key => key !== 'status'
    && JSON.stringify(record[key]) !== JSON.stringify(previous[key]))) {
    record.reviewStatus = data.reviewStatus && data.reviewStatus !== 'approved' ? data.reviewStatus : 'pending';
    delete record.reviewedAt;
    delete record.reviewedBy;
  }
  return record;
}
