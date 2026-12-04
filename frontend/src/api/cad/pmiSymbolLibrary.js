import { readFileSync } from 'node:fs';
import { LocalApiError, requireAction } from '../demoTransport.js';

const base = JSON.parse(readFileSync(new URL('../../../../backend/cad-analysis/step_pmi_symbols.json', import.meta.url), 'utf8'));
const listFields = ['standardRefs', 'positiveSampleRefs', 'negativeSampleRefs', 'confusableSymbols'];
const editableFields = ['name', 'enabled', 'description', ...listFields];
const symbolIdPattern = /^[A-Z][A-Z_0-9]{1,63}$/;
const invalid = message => new LocalApiError(422, 'INVALID_PMI_SYMBOL', message);

export function pmiSymbolLibrary(settings) {
  const local = settings.pmiSymbolLibrary ?? {};
  const rows = local.symbols ?? [];
  const defaults = new Map(base.symbols.map(row => [row.symbolId, row]));
  const overrides = new Map(rows.map(row => [row.symbolId, row]));
  const builtIn = base.symbols.map(row => {
    const override = overrides.get(row.symbolId) ?? {};
    return { ...row, ...Object.fromEntries(editableFields.filter(key => Object.hasOwn(override, key))
      .map(key => [key, override[key]])), updatedAt: override.updatedAt, updatedBy: override.updatedBy };
  });
  const drafts = rows.filter(row => !defaults.has(row.symbolId)).map(row => ({
    ...row, geometry: 'draft', contexts: ['draft'], enabled: false, status: 'draft', semanticCandidates: [],
  }));
  return { schemaVersion: base.schemaVersion, revision: `${base.revision}.${local.revision ?? 0}`,
    symbols: [...builtIn, ...drafts] };
}

export function getPmiSymbolLibrary(settings, user) {
  requireAction(user, 'settings.read');
  return pmiSymbolLibrary(settings);
}

export function savePmiSymbol(settings, user, id, input) {
  requireAction(user, 'settings.write');
  const current = pmiSymbolLibrary(settings);
  if (input?.expectedRevision !== current.revision) throw new LocalApiError(409, 'SYMBOL_LIBRARY_REVISION_CONFLICT', '符号库已更新，请刷新后编辑。');
  const symbolId = id ?? input.symbolId;
  if (typeof symbolId !== 'string' || !symbolIdPattern.test(symbolId)) throw invalid('编码须使用大写英文字母、数字和下划线。');
  const existing = current.symbols.find(row => row.symbolId === symbolId);
  if (id && !existing) throw new LocalApiError(404, 'PMI_SYMBOL_NOT_FOUND', '符号不存在。');
  if (!id && existing) throw invalid('符号编码已存在。');
  if (!id && current.symbols.length >= 128) throw invalid('符号库已达到条目上限。');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80 || typeof input.enabled !== 'boolean'
      || input.enabled && existing?.status !== 'sample_calibrated') throw invalid('名称不能为空，只有已经标定的符号可以启用。');
  const description = typeof input.description === 'string' ? input.description.trim() : existing?.description ?? '';
  if (description.length > 600) throw invalid('图形说明最多 600 字。');
  const row = { symbolId, name, description, enabled: input.enabled, updatedBy: user.person.id, updatedAt: new Date().toISOString() };
  for (const key of listFields) {
    const values = input[key] ?? existing?.[key] ?? [];
    if (!Array.isArray(values) || values.length > 16 || values.some(value => typeof value !== 'string' || !value.trim() || value.length > 160)) {
      throw invalid('每项证据最多 160 字，每个列表最多 16 项。');
    }
    row[key] = [...new Set(values.map(value => value.trim()))];
  }
  if (input.enabled && (!row.positiveSampleRefs.length || !row.negativeSampleRefs.length)) throw invalid('启用需要保留正负样例。');
  const saved = settings.pmiSymbolLibrary ?? { revision: 0, symbols: [] };
  settings.pmiSymbolLibrary = { revision: saved.revision + 1, symbols: [...saved.symbols.filter(item => item.symbolId !== symbolId), row] };
  return pmiSymbolLibrary(settings);
}
