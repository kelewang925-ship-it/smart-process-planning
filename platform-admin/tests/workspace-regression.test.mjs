import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as service from '../src/services/agent-workspace.mjs';

async function fixture(action, overrides = {}) {
  const calls = [];
  const http = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
    assert.equal(req.method, 'GET');
    let result;
    if (url.pathname.endsWith('/definition/list')) result = { records: [{ id: 'demo', name: '演示', mode: 'harness' }], total: 1, page: Number(url.searchParams.get('page')), size: Number(url.searchParams.get('size')) };
    else if (url.pathname.endsWith('/files')) result = overrides.files ?? [{ name: '中文.md', path: '.agents/skills/中文.md', type: 'file', size: 1 }];
    else result = overrides.content ?? '正文\r\nfixture-token';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ code: 200, result }));
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  try { await action({ baseUrl: `http://127.0.0.1:${http.address().port}`, token: 'fixture-token', timeoutMs: 1000 }, calls); }
  finally { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); }
}

test('递归目录和正文读取支持演示智能体，保留路径及换行并脱敏', async () => {
  await fixture(async (config, calls) => {
    const tree = await service.listAgentWorkspaceFiles(config, { agentId: 'demo' });
    assert.equal(tree.files[0].path, '.agents/skills/中文.md');
    assert.equal(calls.at(-1).query.recursive, 'true');
    const file = await service.getAgentWorkspaceFile(config, { agentId: 'demo', path: '.agents/skills/中文.md' });
    assert.equal(file.content, '正文\r\n[REDACTED]');
    assert.equal(calls.at(-1).query.path, '.agents/skills/中文.md');
    assert.equal(file.agentName, '演示');
  });
});

test('不合法路径和ID在请求前拒绝，未知智能体不读取文件', async () => {
  await fixture(async (config, calls) => {
    for (const path of ['../x', '/x', 'C:/x', 'a/../b', 'a\\b', 'a//b', 'a/%2e%2e/b', 'a\u0000b']) {
      await assert.rejects(service.getAgentWorkspaceFile(config, { agentId: 'demo', path }));
    }
    await assert.rejects(service.listAgentWorkspaceFiles(config, { agentId: '../demo' }));
    assert.equal(calls.length, 0);
    await assert.rejects(service.getAgentWorkspaceFile(config, { agentId: 'unknown', path: 'SKILL.md' }), /智能体/);
    assert.ok(calls.every(call => call.path.endsWith('/definition/list')));
  });
});

test('拒绝异常树和非文本正文，不把未知结构当成功', async () => {
  await fixture(async config => {
    await assert.rejects(service.listAgentWorkspaceFiles(config, { agentId: 'demo' }));
    await assert.rejects(service.getAgentWorkspaceFile(config, { agentId: 'demo', path: 'SKILL.md' }));
  }, { files: [{ name: 'x', path: '../x', type: 'file' }], content: { content: '未知格式' } });
});
