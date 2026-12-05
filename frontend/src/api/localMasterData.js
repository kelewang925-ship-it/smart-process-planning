import { createHash } from 'node:crypto';
import { LocalApiError, localTime, newId, requireAction, requiredRow } from './demoTransport.js';
import { masterFields, masterTables, materialGradeKey } from './masterData.js';

const fingerprint = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const rangePattern = /^(\d+(?:\.\d+)?)\s*[-~～–]\s*(\d+(?:\.\d+)?)$/;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const gradeTables = ['blanks', 'cutting-params'];
const enabledStatus = kind => masterTables[kind].versioned || kind === 'feature-capabilities' ? '生效' : '启用';
const importFingerprint = (db, kind, rows) => fingerprint([rows,
  ...(gradeTables.includes(kind) ? [db.materials] : []),
  ...(kind === 'materials' ? gradeTables.map(table => db[table]) : []),
]);

function invalid(message) {
  throw new LocalApiError(422, 'INVALID_MASTER_DATA', message);
}

function date(value) {
  return datePattern.test(value) && !Number.isNaN(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function valuesOf(config, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('请填写记录字段');
  const values = {};
  for (const [key, label, type] of masterFields(config)) {
    const raw = input[key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value == null || value === '') {
      if (['optional', 'optional-range'].includes(type)) { values[key] = ''; continue; }
      invalid(`请填写${label}`);
    }
    if (type === 'number' || type === 'integer') {
      const number = Number(value);
      if (!['string', 'number'].includes(typeof value) || !Number.isFinite(number) || number < 0
        || (type === 'integer' && !Number.isInteger(number))) invalid(`${label}须填有效的非负数值`);
      values[key] = number;
      continue;
    }
    if (typeof value !== 'string' || value.length > 1000 || (Array.isArray(type) && !type.includes(value))) invalid(`${label}无效`);
    if (type === 'range' || type === 'optional-range') {
      const parts = value.match(rangePattern);
      if (!parts || Number(parts[1]) > Number(parts[2])) invalid(`${label}须填写递增区间，例如 120-160`);
    }
    values[key] = value;
  }
  if (config.versioned && (!date(values.effectiveFrom) || (values.effectiveTo &&
    (!date(values.effectiveTo) || values.effectiveTo < values.effectiveFrom)))) invalid('请填写有效的起止日期（YYYY-MM-DD）');
  return values;
}

const dateOverlap = (left, right) => (left.effectiveFrom ?? '') <= (right.effectiveTo || '9999-12-31')
  && (right.effectiveFrom ?? '') <= (left.effectiveTo || '9999-12-31');

function overlaps(left, right) {
  const a = left?.match(rangePattern);
  const b = right?.match(rangePattern);
  return a && b && Math.max(Number(a[1]), Number(b[1])) <= Math.min(Number(a[2]), Number(b[2]));
}

function checkConflict(kind, rows, entry, except) {
  const match = rows.find(row => row !== except && (row.status !== '停用' || row.replacedBy) && dateOverlap(row, entry)
    && (kind === 'cutting-params' ? row.grade === entry.grade && row.tool === entry.tool
      && row.operation === entry.operation && overlaps(row.vc, entry.vc)
      : kind === 'time-quotas' && row.operation === entry.operation && row.sizeBand === entry.sizeBand));
  if (match) throw new LocalApiError(409, 'MASTER_CONFLICT', `与记录 ${match.id} 的区间或生效期冲突`);
}

function previousDay(value) {
  return new Date(Date.parse(value) - 86_400_000).toISOString().slice(0, 10);
}

function writeRecord(db, rows, kind, input, previous, user) {
  const config = masterTables[kind];
  const values = valuesOf(config, input);
  if (kind === 'materials') {
    const key = materialGradeKey(values.grade);
    if (rows.some(row => row !== previous && materialGradeKey(row.grade) === key)) {
      throw new LocalApiError(409, 'DUPLICATE_MATERIAL_GRADE', '该材料牌号已存在。');
    }
    if (previous && previous.grade !== values.grade && gradeTables.some(table =>
      (db[table] ?? []).some(row => materialGradeKey(row.grade) === materialGradeKey(previous.grade)))) {
      throw new LocalApiError(409, 'MATERIAL_GRADE_IN_USE', '材料牌号已被毛坯或切削参数引用，请保留原牌号。');
    }
  }
  if (gradeTables.includes(kind)) {
    const material = activeMasterRows(db.materials).find(row => materialGradeKey(row.grade) === materialGradeKey(values.grade));
    if (material) values.grade = material.grade;
    else if (!previous || materialGradeKey(previous.grade) !== materialGradeKey(values.grade)) invalid('请选择材料库中已启用的材料牌号。');
    else values.grade = previous.grade;
  }
  const id = previous && !config.versioned ? previous.id : input.id && !previous ? input.id : newId(config.prefix);
  if (typeof id !== 'string' || !/^[\w.-]{1,80}$/.test(id)) invalid('编号仅支持字母、数字、点、下划线和连字符');
  if (rows.some(row => row !== previous && row.id.toLowerCase() === id.toLowerCase())) {
    throw new LocalApiError(409, 'DUPLICATE_MASTER_ID', `记录编号 ${id} 已存在`);
  }
  if (config.versioned && previous && (previous.replacedBy || values.version === previous.version || values.effectiveFrom <= previous.effectiveFrom)) {
    invalid('请从最新版本建立新版本，填写不同版本号及更晚的生效日期');
  }
  checkConflict(kind, rows, values, previous);
  const now = localTime();
  const history = { at: now, by: user.person.name, action: previous ? config.versioned ? '建立新版本' : '编辑' : '新增' };
  const entry = { ...values, id, status: previous?.status === '停用' && !config.versioned ? '停用' : enabledStatus(kind),
    updatedAt: now, history: [...(previous?.history ?? []), history] };
  if (previous && config.versioned) {
    const end = previousDay(values.effectiveFrom);
    Object.assign(previous, { status: '停用', effectiveTo: previous.effectiveTo && previous.effectiveTo < end ? previous.effectiveTo : end,
      replacedBy: id, updatedAt: now, history: [...(previous.history ?? []), { ...history, action: `已替代，后续版本 ${id}` }] });
    entry.previousId = previous.id;
  }
  if (previous && !config.versioned) Object.assign(previous, entry);
  else rows.unshift(entry);
  return entry;
}

function importPreview(db, rows, kind, inputs, user) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 500) invalid('每次请导入 1 至 500 条记录');
  const projected = structuredClone(rows);
  const seen = new Set();
  return inputs.map((record, index) => {
    const id = typeof record?.id === 'string' ? record.id.trim() : '';
    const normalized = id.toLowerCase();
    const previous = id && projected.find(row => row.id.toLowerCase() === normalized);
    try {
      if (id && seen.has(normalized)) throw new LocalApiError(409, 'DUPLICATE_MASTER_ID', '同一批次包含重复编号');
      if (id) seen.add(normalized);
      writeRecord(db, projected, kind, { ...record, id }, previous, user);
      return { index: index + 1, id, state: previous ? '覆盖' : '新增' };
    } catch (error) {
      if (!(error instanceof LocalApiError)) throw error;
      return { index: index + 1, id, state: error.status === 409 ? '冲突' : '字段有误', error: error.message };
    }
  });
}

export function masterDataRequest(db, [, kind, id, action], method, data, user) {
  requireAction(user, 'master-data.read');
  if (!Object.hasOwn(masterTables, kind)) throw new LocalApiError(404, 'NOT_FOUND', '基础数据表不存在');
  const rows = db[kind] ?? [];
  if (method === 'GET' && !id) return rows;
  requireAction(user, 'master-data.write');
  db[kind] ??= rows;
  if (id === 'imports' && method === 'POST') {
    if (!action) {
      const batch = { id: newId('MI'), ownerId: user.person.id, kind, fingerprint: importFingerprint(db, kind, rows),
        inputs: data.rows, rows: importPreview(db, rows, kind, data.rows, user) };
      (db['master-imports'] ??= []).push(batch);
      return { id: batch.id, rows: batch.rows };
    }
    const batch = requiredRow(db['master-imports'] ?? [], 'id', action);
    if (batch.ownerId !== user.person.id || batch.kind !== kind) {
      throw new LocalApiError(403, 'FORBIDDEN', '只能提交本人在当前表的导入预检');
    }
    if (batch.result) return batch.result;
    if (batch.fingerprint !== importFingerprint(db, kind, rows)) throw new LocalApiError(409, 'MASTER_CHANGED', '数据已更新，请重新预检');
    const valid = batch.rows.filter(row => !row.error);
    if (!valid.length) invalid('当前批次没有可导入的记录');
    for (const row of valid) {
      const previous = rows.find(item => item.id.toLowerCase() === row.id.toLowerCase());
      writeRecord(db, rows, kind, { ...batch.inputs[row.index - 1], id: row.id }, previous, user);
    }
    batch.result = { importedCount: valid.length };
    delete batch.inputs;
    return batch.result;
  }
  if (id === 'intake' && method === 'POST') {
    const description = typeof data.description === 'string' ? data.description.trim() : '';
    if (!description || description.length > 4000) invalid('请填写 1 至 4000 字符的字段描述');
    const pairs = Object.fromEntries(description.split(/[\n；;]/).flatMap(text => {
      const pair = text.match(/^([^:：=]+)[:：=]([\s\S]*)$/);
      return pair ? [[pair[1].trim(), pair[2].trim()]] : [];
    }));
    const fields = masterFields(masterTables[kind]);
    return Object.fromEntries(fields.flatMap(([key, label]) => {
      const value = Object.hasOwn(pairs, key) ? pairs[key] : Object.hasOwn(pairs, label) ? pairs[label] : '';
      return value ? [[key, value]] : [];
    }));
  }
  if (method === 'POST' && !id) return writeRecord(db, rows, kind, data, null, user);
  if (method === 'PATCH' && id) {
    const previous = requiredRow(rows, 'id', id);
    if (action === 'status') {
      if (previous.replacedBy) invalid('历史版本已被替代');
      if (!['停用', '启用'].includes(data.status)) invalid('请选择启用或停用');
      if (data.status === '启用') checkConflict(kind, rows, previous, previous);
      const at = localTime();
      return Object.assign(previous, { status: data.status === '启用' ? enabledStatus(kind) : data.status, updatedAt: at,
        history: [...(previous.history ?? []), { at, by: user.person.name, action: data.status }] });
    }
    if (!action) return writeRecord(db, rows, kind, { ...previous, ...data }, previous, user);
  }
  throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作');
}

export function activeMasterRows(rows, day = today()) {
  return (rows ?? []).filter(row => (row.status !== '停用' || row.replacedBy)
    && (!row.effectiveFrom || row.effectiveFrom <= day) && (!row.effectiveTo || day <= row.effectiveTo));
}
