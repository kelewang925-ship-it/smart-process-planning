const forbidden = new Set([
  'eval', 'Function', 'constructor', '__proto__', 'prototype', 'globalThis',
  'process', 'require', 'module', 'fetch', 'WebAssembly', 'Atomics', 'SharedArrayBuffer',
  'Date', 'Temporal', 'performance', 'random', 'Intl', 'WeakRef', 'FinalizationRegistry',
  'Proxy', 'Reflect', 'console',
]);

export function validateRecognitionSource(parse, source) {
  const tree = parse(source, { ecmaVersion: 2023, sourceType: 'script' });
  const [entry] = tree.body;
  if (tree.body.length !== 1 || entry.type !== 'FunctionDeclaration' || entry.id.name !== 'recognize'
      || entry.generator) return false;
  const pending = [entry];
  while (pending.length) {
    const node = pending.pop();
    if ((node.type === 'Identifier' && forbidden.has(node.name))
        || (node.type === 'Literal' && typeof node.value === 'string'
            && (forbidden.has(node.value) || /^S\d+-[FE]\d+$/.test(node.value)))
        || ['ImportExpression', 'ThisExpression', 'MetaProperty', 'WithStatement'].includes(node.type)) return false;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) pending.push(child);
      } else if (value?.type) pending.push(value);
    }
  }
  return true;
}
