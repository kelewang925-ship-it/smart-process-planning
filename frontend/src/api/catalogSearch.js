const FILTER_FIELDS = ['table', 'kind', 'scope', 'scene', 'partType', 'requirementLevel', 'status', 'search'];
const SEARCH_FIELDS = {
  knowledge: ['title', 'table', 'scope', 'scene', 'source', 'content', 'parts', 'refs'],
  rules: ['title', 'scope', 'scene', 'partType', 'requirementLevel', 'condition', 'sourceClause', 'excerpt'],
  resources: ['name', 'kind', 'spec', 'capability', 'compatibility', 'status'],
};

export const catalogReadActions = { knowledge: 'knowledge.read', rules: 'rule.write', resources: 'resource.write' };

const CATALOG_COUNT_TERMS = {
  knowledge: { catalog: '知识库', entry: '知识(?:条目)?' },
  rules: { catalog: '规则库', entry: '规则' },
  resources: { catalog: '(?:工艺)?资源库', entry: '(?:工艺)?资源' },
};

export function isCatalogCountQuestion(area, question) {
  const { catalog, entry } = CATALOG_COUNT_TERMS[area];
  const text = question.replace(/[\s，,。！？?!：:]/g, '');
  const scope = `(?:(?:当前|这个|本)?(?:${catalog}|库)(?:内|里|中|的)?)?`;
  const record = `(?:${entry}|数据|条目|记录)`;
  const quantity = '(?:多少|几)(?:条|项|个)?';
  return new RegExp(
    `^(?:请问|请告诉我|帮我查一下)?(?:现在|目前|当前)?${scope}(?:现在|目前|当前)?`
    + `(?:(?:一共|总共|共有)?(?:有)?${quantity}${record}?|${record}(?:一共|总共|共有)?(?:有)?${quantity}`
    + `|${record}?(?:总数|数量)(?:是${quantity}|为${quantity}|多少)?)$`,
  ).test(text);
}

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
  const normalize = text => text.toLowerCase().replace(/检测|检查/g, '检验');
  const query = normalize(params.get('q')?.trim() ?? '');
  const filters = Object.fromEntries(params);
  if (area === 'rules' && !filters.requirementLevel) {
    const levels = ['强制', '建议', '参考'].filter(level => query.includes(level));
    if (levels.length === 1) filters.requirementLevel = levels[0];
  }
  const scope = filterCatalogRows(area, rows, filters);
  if (!query) return { total: 0, items: [] };
  const overview = query.replace(/[？?。\s]/g, '');
  if (/^(?:请)?(?:列出|介绍|看看)?(?:当前|这个|本)?(?:知识库|规则库|工艺资源库|资源库|库)?(?:内|里|中)?(?:都)?(?:有(?:哪些|什么)|的全部|全部)?(?:知识|规则|资源|条目|记录)(?:都)?(?:有(?:哪些|什么))?$/.test(overview)
    || /^(?:当前|这个|本)?(?:知识库|规则库|资源库|库)(?:里|中|内)?有(?:哪些|什么)$/.test(overview)) {
    return { total: scope.length, items: scope.slice(0, 5) };
  }

  const words = query.match(/[\p{Script=Han}]+|[a-z0-9]+(?:[.-][a-z0-9]+)*/gu) ?? [];
  const terms = new Set(words.flatMap(word =>
    /^\p{Script=Han}{2,}$/u.test(word)
      ? Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2))
      : [word]));
  const matches = scope.map(row => {
    const text = normalize(searchableText(area, row));
    const title = normalize(row.title ?? row.name ?? '');
    const score = (text.includes(query) ? 5 : 0) + [...terms].reduce((total, term) =>
      total + (title.includes(term) ? 3 : text.includes(term) ? 1 : 0), 0);
    return { row, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  return { total: matches.length, items: matches.slice(0, 5).map(item => item.row) };
}
