const FILTER_FIELDS = ['table', 'kind', 'scope', 'scene', 'partType', 'requirementLevel', 'status', 'search'];
const SEARCH_FIELDS = {
  knowledge: ['title', 'table', 'scope', 'scene', 'source', 'content', 'parts', 'refs'],
  rules: ['title', 'scope', 'scene', 'partType', 'requirementLevel', 'condition', 'sourceClause', 'excerpt'],
  resources: ['name', 'kind', 'spec', 'capability', 'compatibility', 'status'],
};

export const catalogReadActions = { knowledge: 'knowledge.read', rules: 'rule.write', resources: 'resource.write' };

export function catalogSearchParams(filters) {
  const params = new URLSearchParams();
  for (const key of FILTER_FIELDS) {
    if (filters[key] !== undefined && filters[key] !== null) params.set(key, filters[key]);
  }
  return params;
}

function searchableText(area, row) {
  return [row.id, ...SEARCH_FIELDS[area].map(key => row[key])].filter(Boolean).join(' ').toLowerCase();
}

export function filterCatalogRows(area, rows, filters) {
  const search = filters.search?.trim().toLowerCase();
  return rows.filter(row => FILTER_FIELDS.every(key => key === 'search' || filters[key] == null || (row[key] ?? '') === filters[key])
    && (!search || searchableText(area, row).includes(search)));
}

export function searchCatalog(area, rows, params) {
  const query = params.get('q')?.trim().toLowerCase() ?? '';
  const filters = Object.fromEntries(params);
  if (area === 'rules' && !filters.requirementLevel) {
    const levels = ['强制', '建议', '参考'].filter(level => query.includes(level));
    if (levels.length === 1) filters.requirementLevel = levels[0];
  }
  const scope = filterCatalogRows(area, rows, filters);
  if (!query) return { total: 0, items: [] };

  const words = query.match(/[\p{Script=Han}]+|[a-z0-9]+(?:[.-][a-z0-9]+)*/gu) ?? [];
  const terms = new Set(words.flatMap(word =>
    /^\p{Script=Han}{2,}$/u.test(word)
      ? Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2))
      : [word]));
  const matches = scope.map(row => {
    const text = searchableText(area, row);
    const title = (row.title ?? row.name ?? '').toLowerCase();
    const score = (text.includes(query) ? 5 : 0) + [...terms].reduce((total, term) =>
      total + (title.includes(term) ? 3 : text.includes(term) ? 1 : 0), 0);
    return { row, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  return { total: matches.length, items: matches.slice(0, 5).map(item => item.row) };
}
