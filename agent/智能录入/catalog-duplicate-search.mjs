#!/usr/bin/env node
import { readBusiness, runTool } from '../lib/smart-process-tools/http.mjs';

await runTool(async ({ area, query }) => {
  if (!['knowledge', 'rules', 'resources'].includes(area) || typeof query !== 'string' || !query.trim() || query.length > 400) {
    throw new Error('请选择知识、规则或资源库，并输入 1 至 400 字的检索词。');
  }
  const result = await readBusiness(`/catalog/${area}/agent-search?${new URLSearchParams({ q: query.trim() })}`);
  const items = result.items.map(row => ({ id: row.id, name: row.title ?? row.name, scope: row.scope, status: row.status,
    scene: row.scene, source: row.source ?? row.sourceClause,
    excerpt: String(row.excerpt ?? row.content ?? row.condition ?? row.capability ?? row.spec ?? '').slice(0, 600) }));
  return { items, total: result.total };
});
