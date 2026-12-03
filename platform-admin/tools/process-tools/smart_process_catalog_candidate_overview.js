function main(params) {
  const { area, candidates, categoryCode, typeCode, status, recordId, offset = 0, limit = 10 } = params || {};
  if (!['knowledge', 'rules', 'resources'].includes(area)
    || !Array.isArray(candidates) || candidates.length > 200
    || !candidates.every(row => row && typeof row.id === 'string' && row.id.trim())
    || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 30) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const match = (actual, filter) => filter === undefined || actual === filter;
  const selected = candidates.filter(row => match(row.categoryCode, categoryCode) && match(row.typeCode, typeCode)
    && match(row.status, status) && match(row.id, recordId));
  const text = value => typeof value === 'string' && value.trim() ? value.slice(0, 240) : null;
  const countBy = field => {
    const totals = new Map();
    for (const row of selected) {
      const value = text(row[field]);
      totals.set(value, (totals.get(value) || 0) + 1);
    }
    return [...totals].map(([value, count]) => ({ value, count }));
  };
  const items = selected.slice(offset, offset + limit).map(row => ({
    id: text(row.id), name: text(row.name ?? row.title), model: text(row.model),
    categoryCode: text(row.categoryCode), typeCode: text(row.typeCode), status: text(row.status), source: text(row.source),
  }));
  return { success: true, area, scope: 'provided_candidates', checkedCount: candidates.length, matchedCount: selected.length,
    byCategory: countBy('categoryCode'), byStatus: countBy('status'), items,
    nextOffset: offset + limit < selected.length ? offset + limit : null };
}
