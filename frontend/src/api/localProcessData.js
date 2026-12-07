import { LocalApiError, localTime, requireAction, requiredRow } from './demoTransport.js';
import { activeMasterRows } from './localMasterData.js';
import { catalogAppliesToPart } from './catalogSearch.js';

export function similarInstances(rows, task) {
  return (rows ?? []).filter(row => row.part === task.part && row.scene === task.scene
    && row.credibility !== '待验证' && row.sourceTask !== task.id);
}

export function effectiveTaskRows(db, table, task) {
  if (task.masterRows?.[table]) return (db[table] ?? []).filter(row => task.masterRows[table].includes(row.id));
  const day = task.createdAt ? new Date(task.createdAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : undefined;
  return activeMasterRows(db[table], day);
}

export function taskQuota(db, task, route) {
  if (!task.createdAt || !task.sizeBand) return null;
  const rows = effectiveTaskRows(db, 'time-quotas', task).filter(row => row.sizeBand === task.sizeBand);
  const { batchSize, rate } = task.quotaSettings ?? {};
  if (!(batchSize > 0) || !(rate >= 0)) return null;
  const items = route.map(operation => {
    const name = operation.name;
    const kind = operation.type === '钳工' || operation.type === '检验' ? operation.type
      : name.includes('铣') ? '铣削' : name.includes('磨') ? '磨削' : null;
    return { operation: name, quota: rows.find(row => row.operation === kind || name.startsWith(row.operation)) };
  });
  const missing = items.filter(item => !item.quota).map(item => item.operation);
  if (missing.length) return { missing };
  const minutes = items.reduce((sum, { quota }) => sum + quota.unitMinutes + quota.setupMinutes / batchSize, 0);
  return { minutes, cost: minutes / 60 * rate, rate, batchSize,
    items: items.map(({ operation, quota }) => ({ operation, minutes: quota.unitMinutes, setup: quota.setupMinutes / batchSize, version: quota.version })) };
}

export function routeOrderWarnings(db, task, route) {
  const scene = db.scenes.find(item => task.sceneId ? item.id === task.sceneId : item.name === task.scene);
  const enabled = scene?.validators?.some(item => item.algo === 'F19' && item.enabled)
    && db['algorithm-settings']?.validators?.find(item => item.algo === 'F19')?.value === '开启';
  if (!enabled) return [];
  const position = term => {
    const text = term.replace(/^\d+\s+/, '');
    return route.findIndex(operation => operation.name.includes(text));
  };
  return db.rules.filter(rule => rule.status === '生效' && rule.ruleType === 'order' && rule.order?.before && rule.order?.after
      && (rule.scope === '企业级' || rule.scene === task.scene) && catalogAppliesToPart(rule, task.part))
    .flatMap(rule => {
      const before = position(rule.order.before);
      const after = position(rule.order.after);
      return before >= 0 && after >= 0 && before >= after
        ? [{ id: rule.id, title: rule.title, level: rule.requirementLevel }] : [];
    });
}

export function instanceRequest(db, [, id], method, user) {
  requireAction(user, 'instance.read');
  if (method !== 'GET') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '实例快照只读');
  return id ? requiredRow(db.instances ?? [], 'id', id) : db.instances ?? [];
}

export function algorithmRequest(db, key, method, data, user) {
  const groups = db['algorithm-settings'] ?? {};
  if (method === 'GET' && !key) return groups;
  if (method !== 'PATCH' || !key) throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
  const item = requiredRow(Object.values(groups).flat(), 'key', key);
  const value = typeof data.value === 'string' ? data.value.trim() : '';
  const range = item.range?.match(/^([\d.]+)\s*-\s*([\d.]+)/);
  const number = Number(value);
  if (!value || value.length > 100 || (range && (!Number.isFinite(number) || number < Number(range[1]) || number > Number(range[2])))
    || (item.algo && !['开启', '关闭'].includes(value))) {
    throw new LocalApiError(422, 'INVALID_THRESHOLD', '请按可调范围填写参数值');
  }
  return Object.assign(item, { value, ...(item.algo && { status: value === '开启' ? '启用' : '停用' }),
    updatedAt: localTime(), updatedBy: user.person.name });
}
