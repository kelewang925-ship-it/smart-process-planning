function main(params) {
  const { area, query, identifier, candidates } = params || {};
  const text = value => typeof value === 'string' ? value.slice(0, 1000) : '';
  const normalize = value => text(value).normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  const key = normalize(identifier);
  const phrase = normalize(query);
  if (!['knowledge', 'rules', 'resources'].includes(area) || (!key && !phrase)
    || !Array.isArray(candidates) || candidates.length > 200
    || !candidates.every(row => row && typeof row.id === 'string' && row.id.trim())) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const terms = phrase.split(/[\s，,、；;]+/).filter(Boolean);
  const matches = [];
  for (const row of candidates) {
    const name = text(row.name || row.title);
    const model = text(row.model);
    const excerpt = text(row.excerpt);
    const exactKey = key && [row.id, row.resourceCode].some(value => normalize(value) === key);
    const searchable = [name, model, excerpt].map(normalize).join(' ');
    const match = exactKey ? 'IDENTIFIER'
      : phrase && normalize(name) === phrase ? 'NAME'
        : phrase && normalize(model) === phrase ? 'MODEL'
          : terms.length && terms.every(term => searchable.includes(term)) ? 'TEXT' : null;
    if (match) matches.push({ id: text(row.id), name, model, source: text(row.source), excerpt: excerpt.slice(0, 300), match });
  }
  const rank = { IDENTIFIER: 0, NAME: 1, MODEL: 2, TEXT: 3 };
  matches.sort((a, b) => rank[a.match] - rank[b.match]);
  return { success: true, area, scope: 'provided_candidates', checkedCount: candidates.length, matchCount: matches.length, items: matches.slice(0, 8) };
}
