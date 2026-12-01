import { LocalApiError, requireAction } from './demoTransport.js';

const code = 'SHAFT_RING_GROOVE';
const seed = { code, enabled: true, name: '外圆环槽', minimumDepthMm: 0.1, minimumWidthMm: 0.2 };

function definitionOf(db) {
  const stored = db['feature-library'];
  if (!Array.isArray(stored)) return stored ? { ...stored } : { ...seed };
  // Migrate the settings the old engine actually used. An unpublished draft never becomes active.
  const published = stored.find(row => row.status === 'published');
  const effective = published ?? stored.find(row => row.status === 'disabled') ?? stored[0];
  if (!effective) return { ...seed };
  const { name, minimumDepthMm, minimumWidthMm } = effective;
  return { code, name, minimumDepthMm, minimumWidthMm, enabled: Boolean(published) };
}

export function enabledRingGroove(db) {
  const definition = definitionOf(db);
  return definition.enabled ? definition : null;
}

export function featureLibraryRequest(db, [, definitionCode], method, data, user) {
  requireAction(user, 'master-data.read');
  const definition = definitionOf(db);
  if (method === 'GET' && !definitionCode) return [definition];
  requireAction(user, 'master-data.write');
  if (definitionCode !== code) throw new LocalApiError(404, 'FEATURE_DEFINITION_NOT_FOUND', '加工特征定义不存在');
  if (method !== 'PATCH') throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口仅支持直接保存定义');

  const input = { ...definition, ...data };
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const { enabled, minimumDepthMm, minimumWidthMm } = input;
  if (!name || name.length > 80 || typeof enabled !== 'boolean'
      || ![minimumDepthMm, minimumWidthMm].every(value => Number.isFinite(value) && value > 0)) {
    throw new LocalApiError(422, 'INVALID_FEATURE_DEFINITION', '请填写定义名称、启用状态及有效的槽深、槽宽下限');
  }
  const saved = { code, name, enabled, minimumDepthMm, minimumWidthMm };
  db['feature-library'] = saved;
  return saved;
}
