import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const tables = [
  'features', 'knowledge-reviews', 'knowledge', 'operation-details', 'parameter-suggestions', 'part-types',
  'resources', 'route-operations', 'rules', 'scenes', 'settings', 'skills', 'task-details', 'tasks',
  'tools', 'users', 'workflow-nodes', 'workflow-versions', 'workflows',
];
const optional = ['materials', 'blanks', 'cutting-params', 'time-quotas', 'feature-capabilities', 'instances', 'algorithm-settings',
  'master-imports', 'files', 'intake-drafts', 'imports', 'agent-conversations', 'feature-library', 'cad-results',
  'catalog-categories', 'resource-versions', 'agent-tool-audit', 'cad-analysis-intakes', 'feature-governance'];
const allowed = [...tables, ...optional];

async function tryRead(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function remove(path) {
  try { await unlink(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function replaceFile(path, content) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await remove(temporary);
  }
}

export function createLocalDataStore(dataDir) {
  const tablePath = name => join(dataDir, `${name}.json`);
  const journal = join(dataDir, '.transaction.json');
  let queue = Promise.resolve();

  async function restore(previous) {
    for (const [name, content] of Object.entries(previous)) {
      if (!allowed.includes(name)) throw new Error('本地数据恢复记录含有未知表');
      if (content === null) await remove(tablePath(name));
      else await replaceFile(tablePath(name), content);
    }
    await remove(journal);
  }

  async function run(handler, writable) {
    const unfinished = await tryRead(journal);
    if (unfinished) await restore(JSON.parse(unfinished));

    const source = Object.fromEntries(await Promise.all(allowed.map(async name => [name, await tryRead(tablePath(name))])));
    const db = Object.fromEntries(allowed.filter(name => source[name] !== null || tables.includes(name)).map(name => {
      const raw = source[name];
      if (raw === null) throw new Error(`缺少本地数据表 ${name}.json`);
      return [name, JSON.parse(raw.replace(/^\uFEFF/, ''))];
    }));
    const before = writable ? Object.fromEntries(Object.entries(db).map(([name, value]) => [name, JSON.stringify(value)])) : {};
    const result = await handler(db);
    if (!writable) return result;

    const changed = allowed.filter(name => JSON.stringify(db[name]) !== before[name]);
    if (!changed.length) return result;
    const previous = Object.fromEntries(changed.map(name => [name, source[name]]));
    // Until the journal is removed, recovery can restore all affected tables.
    await replaceFile(journal, JSON.stringify(previous));
    try {
      for (const name of changed) await replaceFile(tablePath(name), `${JSON.stringify(db[name], null, 2)}\n`);
      await remove(journal);
    } catch (error) {
      await restore(previous);
      throw error;
    }
    return result;
  }

  return {
    transaction(handler, writable = false) {
      const operation = queue.then(() => run(handler, writable));
      queue = operation.catch(() => {});
      return operation;
    },
  };
}
