import { LocalApiError, localTime, newId, requireAction, requiredRow } from './demoTransport.js';
import { adaptCatalogRecord, catalogCategories, catalogError, isObject, prepareResource, resourceWarnings } from './localCatalogSchema.js';
import { availabilityLabels, featureCode } from './catalogSchema.js';

export function saveResource(db, id, data, user, options) {
  if (!isObject(data)) throw catalogError('资源须为对象');
  const current = id ? requiredRow(db.resources, 'id', id) : null;
  if (current && data.expectedVersion !== undefined && data.expectedVersion !== (current.version ?? 1)) {
    throw new LocalApiError(409, 'RECORD_CHANGED', '资源已更新，请重新打开编辑');
  }
  const newRecord = current ? data : { ...data, id: data.id ?? newId('RES') };
  if (!current && typeof newRecord.id === 'string' && (db.resources.some(row => row.id.toLowerCase() === newRecord.id.toLowerCase())
    || ['imports', 'matches'].includes(newRecord.id.toLowerCase()))) throw catalogError('资源编号重复或为保留编号');
  const record = prepareResource(db, newRecord, current, user, options);
  const updatedAt = localTime();
  if (current) {
    const previous = adaptCatalogRecord('resources', current);
    if (Object.keys(record).every(key => JSON.stringify(record[key]) === JSON.stringify(previous[key]))
      && Object.keys(previous).every(key => Object.hasOwn(record, key))) return previous;
    (db['resource-versions'] ??= []).push(previous);
    const changed = { ...record, version: previous.version + 1, updatedAt };
    db.resources[db.resources.indexOf(current)] = changed;
    return changed;
  }
  const created = { ...record, version: 1, createdAt: updatedAt, updatedAt };
  db.resources.unshift(created);
  return created;
}

export function resourceVersions(db, id, version) {
  const current = adaptCatalogRecord('resources', requiredRow(db.resources, 'id', id));
  const versions = [current, ...(db['resource-versions'] ?? []).filter(row => row.id === id).reverse()];
  return version ? requiredRow(versions, 'version', Number(version)) : versions;
}

function previewRows(db, rows, user) {
  const ids = new Set(db.resources.map(row => row.id.toLowerCase()));
  const codes = new Set(db.resources.map(row => row.resourceCode?.trim().toUpperCase()).filter(Boolean));
  const previews = rows.map((values, index) => {
    const id = typeof values?.id === 'string' ? values.id.trim() : '';
    const resourceCode = typeof values?.resourceCode === 'string' ? values.resourceCode.trim().toUpperCase() : '';
    const duplicate = ids.has(id.toLowerCase()) || (resourceCode && codes.has(resourceCode));
    if (id) ids.add(id.toLowerCase());
    if (resourceCode) codes.add(resourceCode);
    return { index: index + 1, id, name: typeof values?.name === 'string' ? values.name : '', values: { ...values, id },
      ...(!isObject(values) ? { error: '每行须为资源对象' } : duplicate ? { error: '资源编号或厂内编号重复' } : {}) };
  });
  let pendingIds = new Set(previews.filter(row => !row.error).map(row => row.id));
  for (;;) {
    for (const row of previews.filter(row => !row.error)) {
      try {
        if (['imports', 'matches'].includes(row.id.toLowerCase())) throw catalogError('资源编号为保留编号');
        const prepared = prepareResource(db, row.values, null, user, { importing: true, pendingIds });
        row.warnings = resourceWarnings(prepared);
        row.schemaVersion = prepared.schemaVersion;
      } catch (error) {
        if (!(error instanceof LocalApiError)) throw error;
        row.error = error.message;
      }
    }
    const validIds = new Set(previews.filter(row => !row.error).map(row => row.id));
    if (validIds.size === pendingIds.size) return previews;
    pendingIds = validIds;
  }
}

export function importResources(db, id, command, method, data, user) {
  requireAction(user, 'resource.write');
  if (!id && method === 'POST') {
    if (!Array.isArray(data?.rows) || !data.rows.length || data.rows.length > 1000) throw catalogError('资源台账须包含 1 至 1000 行');
    const batch = { id: newId('IM'), ownerId: user.person.id, rows: previewRows(db, data.rows, user) };
    (db.imports ??= []).push(batch);
    return batch;
  }
  const batch = requiredRow(db.imports ?? [], 'id', id);
  if (batch.ownerId && batch.ownerId !== user.person.id) throw new LocalApiError(403, 'FORBIDDEN', '只能操作本人的资源导入批次');
  if (method === 'GET' && !command) return batch;
  if (method !== 'POST' || command !== 'commit') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
  if (batch.committed) return batch;
  const valid = batch.rows.filter(row => !row.error);
  if (!valid.length) throw catalogError('当前批次没有可导入记录');
  if (previewRows(db, valid.map(row => row.values), user).some((row, index) => row.error
    || (valid[index].schemaVersion != null && row.schemaVersion !== valid[index].schemaVersion))) {
    throw new LocalApiError(409, 'IMPORT_CHANGED', '台账或分类已变化，请重新预检');
  }
  const pendingIds = new Set(valid.map(row => row.id));
  for (const row of valid) saveResource(db, null, row.values, user, { importing: true, pendingIds });
  return Object.assign(batch, { committed: true, importedCount: valid.length });
}

const atLeast = new Set(['maxMachiningDiameterMm', 'maxMachiningLengthMm', 'maxWorkpieceWeightKg',
  'maxHoleDepthMm', 'maxOverhangMm', 'maxSpeedRpm', 'ratedSpindlePowerKw']);
const atMost = new Set(['maxPermissibleErrorMm', 'uncertaintyMm', 'resolutionMm']);

const compare = (key, available, required) => {
  if (available == null) return null;
  if (isObject(available) && Number.isFinite(required) && ('min' in available || 'max' in available)) {
    if (available.min != null && required < available.min || available.max != null && required > available.max) return false;
    return available.min != null && available.max != null ? true : null;
  }
  if (Array.isArray(available)) return available.includes(required);
  if (isObject(available) || isObject(required)) return null;
  if (Number.isFinite(available) && Number.isFinite(required) && atLeast.has(key)) return available >= required;
  if (Number.isFinite(available) && Number.isFinite(required) && atMost.has(key)) return available <= required;
  return available === required;
};

export function matchResources(db, input) {
  if (!isObject(input)) throw catalogError('匹配查询须为对象');
  const { categoryCode, typeCode, methodCode, featureCode: rawFeature, materialCode, spec, specification = {},
    availabilityStatus, resourceIds, requirementIds = [] } = input;
  const feature = featureCode(rawFeature);
  const categories = catalogCategories(db, 'resources');
  if (!isObject(specification) || Object.values(specification).some(value => !['number', 'string', 'boolean'].includes(typeof value))
    || (categoryCode != null && !categories.some(item => item.code === categoryCode && !item.parentCode))
    || (typeCode != null && !categories.some(item => item.code === typeCode && item.parentCode && (!categoryCode || item.parentCode === categoryCode)))
    || (availabilityStatus != null && !Object.hasOwn(availabilityLabels, availabilityStatus))
    || [methodCode, rawFeature, materialCode, spec].some(value => value != null && typeof value !== 'string')
    || [resourceIds ?? [], requirementIds].some(values => !Array.isArray(values) || !values.every(value => typeof value === 'string' && value))) {
    throw catalogError('请检查匹配类别、资源范围和制造要求');
  }
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  return db.resources.map(row => adaptCatalogRecord('resources', row)).filter(row =>
    (!categoryCode || row.categoryCode === categoryCode)
    && (!typeCode || row.typeCode === typeCode)
    && (!availabilityStatus || row.availabilityStatus === availabilityStatus)
    && (!resourceIds || resourceIds.includes(row.id))
    && (!spec || [row.spec, row.specification, row.model].some(value => value?.toLowerCase().includes(spec.toLowerCase()))))
    .map(row => {
      const result = (status, reasons, evidence = []) => ({ id: row.id, name: row.name, categoryCode: row.categoryCode, typeCode: row.typeCode,
        version: row.version, status, reasons, evidence, sourceRefs: row.sourceRefs });
      if (['unavailable', 'maintenance', 'retired'].includes(row.availabilityStatus)) return result('not_matched', ['资源当前不可用']);
      if (row.categoryCode === 'MG') {
        const { calibrationStatus, calibrationDueDate, calibrationCertificate } = row.attributes;
        if (calibrationStatus === 'expired' || (calibrationDueDate && calibrationDueDate < day)) return result('not_matched', ['校准已过期']);
        if (calibrationStatus !== 'valid' || !calibrationDueDate || !calibrationCertificate) return result('needs_review', ['校准依据待核']);
      }
      const mismatches = [];
      for (const [key, value, label] of [['supportedMethodCodes', methodCode, '加工方法'],
        ['supportedFeatureCodes', feature, '加工特征'], ['supportedMaterialCodes', materialCode, '材料']]) {
        const supported = row.attributes[key];
        if (value && Array.isArray(supported) && supported.length && !(key === 'supportedFeatureCodes' ? supported.map(featureCode) : supported).includes(value)) {
          mismatches.push(`已登记的${label}范围未覆盖要求`);
        }
      }
      for (const [key, required] of Object.entries(specification)) {
        if (key.startsWith('declared') || key === 'maxSwingDiameterMm') continue;
        if (compare(key, row.attributes[key], required) === false) mismatches.push(`${key} 已登记规格不满足要求`);
      }
      if (row.availabilityStatus !== 'available' || row.reviewStatus !== 'approved' || !row.categoryCode || !row.typeCode) {
        return mismatches.length ? result('not_matched', mismatches) : result('needs_review', resourceWarnings(row));
      }
      if (!methodCode && !feature && !materialCode && !requirementIds.length && !Object.keys(specification).length) {
        return result('needs_review', ['当前查询未提供制造要求或能力校验条件']);
      }
      const relevant = row.verifiedCapabilities.filter(evidence => evidence.sourceRef && (!evidence.validUntil || evidence.validUntil >= day)
        && (!methodCode || evidence.methodCodes?.includes(methodCode)) && (!feature || evidence.featureCodes?.map(featureCode).includes(feature))
        && (!materialCode || evidence.materialCodes?.includes(materialCode))
        && requirementIds.every(id => evidence.requirementIds?.includes(id)));
      const outcomes = relevant.flatMap(evidence => {
        const comparisons = Object.entries(specification).map(([key, required]) => compare(key, evidence.specification?.[key], required));
        if (comparisons.includes(false)) return [];
        if (evidence.resourceIds?.some(id => {
          const associated = db.resources.find(resource => resource.id === id);
          return !associated || associated.availabilityStatus !== 'available' || associated.reviewStatus !== 'approved'
            || evidence.resourceVersions?.[id] !== (associated.version ?? 1);
        })) return [{ evidence, status: 'needs_review' }];
        const status = comparisons.includes(null) ? 'needs_review' : evidence.result;
        return [{ evidence, status }];
      });
      const statuses = new Set(outcomes.map(item => item.status));
      const applicable = outcomes.map(item => item.evidence);
      if (mismatches.length) return statuses.has('matched') ? result('needs_review', [...mismatches, '与能力验证结果冲突'], applicable)
        : result('not_matched', mismatches, applicable);
      if (statuses.size === 1 && statuses.has('matched')) return result('matched', [], applicable);
      if (statuses.size === 1 && statuses.has('not_matched')) return result('not_matched', ['能力验证结果未满足要求'], applicable);
      return result('needs_review', ['缺少适用的能力验证、关联资源版本已变化或验证结果存在冲突'], applicable);
    });
}
