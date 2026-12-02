import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import * as skills from '../src/services/agent-skills.mjs';
import * as tools from '../src/services/tool-definitions.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const serverId = 'demo-tools';
const token = 'local-fixture-secret';
const parameters = { type: 'object', properties: {}, additionalProperties: false };
const entry = '---\nname: demo-skill\ndescription: test\n---\nOriginal\r\n';

async function fixture(action, options = {}) {
  await mkdir(join(packageRoot, '.local/tests'), { recursive: true });
  const root = await mkdtemp(join(packageRoot, '.local/tests/run-'));
  const config = { workspaceDir: root, stateDir: join(root, 'private'), allowedAgentIds: ['demo'], toolScopes: { [serverId]: { prefixes: ['demo_'] } }, timeoutMs: 1500, token };
  await writeFile(join(root, 'tool.js'), 'const main = (params) => params;\n');
  const calls = [], rows = [{ id: 'tool-1', server_id: serverId, name: 'demo_existing', mode: 'js', description: 'old', json_schema: JSON.stringify(parameters), content: 'const main = (params) => "local-fixture-secret";' }];
  let present = true, uploaded;
  const http = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://fixture');
    const call = { method: req.method, path: url.pathname, raw, headers: req.headers }; calls.push(call);
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); res.end('denied'); return; }
    let result;
    if (url.pathname.endsWith('/app/definition/list')) result = { records: [{ id: 'demo', name: '其他业务助手', mode: 'harness' }], total: 1, page: Number(url.searchParams.get('page')), size: Number(url.searchParams.get('size')) };
    else if (url.pathname.endsWith('/skills/workspace/upload')) {
      if (options.echoUpload) {
        const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
        const metadata = JSON.parse(form.get('metadata') ? await form.get('metadata').text() : '{}');
        uploaded = { metadata, files: await Promise.all(form.getAll('files').map(async file => ({ name: file.name, content: await file.text() }))) };
      }
      present = true; result = null;
    }
    else if (url.pathname.endsWith('/skills/workspace')) result = present ? uploaded ? [{ dirName: 'new-skill', name: uploaded.metadata.name, description: 'test' }] : [{ dirName: 'demo-skill', name: 'demo-skill', description: options.changedSkill ? 'changed by another operator' : 'test' }] : [];
    else if (url.pathname.endsWith('/workspace/files')) result = uploaded ? uploaded.files.map(file => ({ name: file.name.split('/').at(-1), path: `.agents/skills/${file.name}`, type: 'file', size: Buffer.byteLength(file.content) })) : [{ name: 'demo-skill', path: '.agents/skills/demo-skill', type: 'dir', children: [
      { name: 'SKILL.md', path: '.agents/skills/demo-skill/SKILL.md', type: 'file', size: Buffer.byteLength(entry) },
      { name: 'references', path: '.agents/skills/demo-skill/references', type: 'dir', children: [{ name: 'a.json', path: '.agents/skills/demo-skill/references/a.json', type: 'file', size: 2 }] }
    ] }];
    else if (url.pathname.endsWith('/workspace/file')) result = options.badBackup ? { invalid: true } : uploaded ? uploaded.files.find(file => `.agents/skills/${file.name}` === url.searchParams.get('path'))?.content : url.searchParams.get('path').endsWith('SKILL.md') ? entry : '{}';
    else if (url.pathname.includes('/skills/workspace/') && req.method === 'DELETE') { present = false; result = null; }
    else if (url.pathname.endsWith('/mcp/servers')) result = [{ id: serverId, name: 'Demo' }, { id: 'other-tools', name: 'Other' }, { id: 'default', name: 'Default', systemDefault: true }];
    else if (url.pathname.endsWith('/mcp/dynamic/demo-tools/tools') && req.method === 'GET') {
      if (options.changedSchema) rows[0].json_schema = JSON.stringify({type:'object',properties:{added:{type:'string'}}});
      result = rows;
    }
    else if (url.pathname.endsWith('/mcp/dynamic/demo-tools/tools') && req.method === 'POST') {
      const body = JSON.parse(raw), row = { id: body.id ?? 'new-id', ...body };
      if (options.changedTool) row.content = 'function main(params) { return null; }';
      const index = rows.findIndex(r => r.id === row.id); if (index < 0) rows.push(row); else rows[index] = row; result = row.id;
    } else if (url.pathname.includes('/mcp/dynamic/demo-tools/tools/') && req.method === 'DELETE') { rows.splice(rows.findIndex(row => row.id === url.pathname.split('/').at(-1)), 1); result = null; }
    else { res.writeHead(404); res.end('unexpected'); return; }
    if (options.unknownSize && url.pathname.endsWith('/workspace/files')) result[0].children[0].size = -1;
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code: 200, result }));
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve)); config.baseUrl = `http://127.0.0.1:${http.address().port}`;
  try { await action(config, calls, root); }
  finally { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); }
}

test('独立配置相对配置文件解析目录，不依赖调用cwd；未知策略字段拒绝', async () => {
  await fixture(async (config, calls, root) => {
    const path = join(root, 'admin.json');
    await writeFile(path, JSON.stringify({ baseUrl: config.baseUrl, workspaceDir: '.', stateDir: './private', allowedAgentIds: ['demo'], toolScopes: { [serverId]: { prefixes: ['demo_'] } } }));
    const loaded = await loadConfig({ configPath: path, env: { PLATFORM_ADMIN_TOKEN: token } });
    assert.equal(loaded.workspaceDir, root); assert.equal(loaded.stateDir, join(root, 'private')); assert.equal(loaded.token, token);
    await writeFile(path, JSON.stringify({ allowedAgents: ['demo'] }));
    await assert.rejects(loadConfig({ configPath: path, env: {} }), /配置|字段/);
  });
});
test('任意真实harness可查询技能，未配置白名单时写入在请求前拒绝', async () => {
  await fixture(async (config, calls) => {
    assert.equal((await skills.listAgentSkills({ ...config, allowedAgentIds: [] }, { agentId: 'demo' })).skills[0].dirName, 'demo-skill');
    calls.length = 0;
    await assert.rejects(skills.deleteAgentSkill({ ...config, allowedAgentIds: [] }, { agentId: 'demo', dirName: 'demo-skill' }), /允许|授权|范围/);
    assert.equal(calls.length, 0);
  });
});
test('通用技能上传支持嵌套文本资源，校验路径且拒绝目录穿越及大小写重复', async () => {
  await fixture(async (config, calls) => {
    const input = { agentId: 'demo', name: 'new-skill', dirName: 'new-skill', description: 'test', files: [
      { name: 'SKILL.md', content: '---\nname: new-skill\n---\nhello' }, { name: 'references/说明.json', content: '{}' }, { name: 'scripts/check.js', content: 'console.log(1)' }
    ] };
    const result = await skills.uploadAgentSkill(config, input); assert.equal(result.success, true);
    const post = calls.find(c => c.method === 'POST'); assert.ok(post.raw.includes('new-skill/references/说明.json')); assert.ok(post.raw.includes('new-skill/scripts/check.js'));
    for (const name of ['../bad.md', 'references/%2e%2e/bad', '/absolute', 'a\\b', 'a:stream', 'a/CON.txt', 'a/name.']) await assert.rejects(skills.uploadAgentSkill(config, { ...input, files: [input.files[0], { name, content: 'x' }] }));
    await assert.rejects(skills.uploadAgentSkill(config, { ...input, files: [...input.files, { name: 'REFERENCES/说明.json', content: '{}' }] }));
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  });
});
test('删除技能前私有备份完整嵌套原文，删除后核验目录不可见', async () => {
  await fixture(async (config, calls) => {
    const result = await skills.deleteAgentSkill(config, { agentId: 'demo', dirName: 'demo-skill' });
    assert.equal(result.verified, true); assert.equal(result.status, 'deleted');
    const backup = JSON.parse(await readFile(result.backupPath, 'utf8'));
    assert.equal(backup.files.find(f => f.name === 'SKILL.md').content, entry);
    assert.equal(backup.files.find(f => f.name === 'references/a.json').content, '{}');
    assert.ok(calls.findIndex(c => c.path.endsWith('/workspace/file')) < calls.findIndex(c => c.method === 'DELETE'));
  });
});
test('无法完整取得旧文件时拒绝删除，保留线上目录', async () => {
  await fixture(async (config, calls) => { await assert.rejects(skills.deleteAgentSkill(config, { agentId: 'demo', dirName: 'demo-skill' })); assert.equal(calls.some(c => c.method === 'DELETE'), false); }, { badBackup: true });
});
test('自定义工具范围可新建并回读，不自动扩大到其他前缀', async () => {
  await fixture(async (config, calls) => {
    const input = { serverId, name: 'demo_new', description: 'test', parameters, scriptPath: 'tool.js' };
    assert.equal((await tools.createPlatformMcpTool(config, input)).verified, true);
    await assert.rejects(tools.createPlatformMcpTool(config, { ...input, name: 'unrelated_new' }));
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
    assert.equal(Object.hasOwn(JSON.parse(calls.find(c => c.method === 'POST').raw), 'id'), false);
  });
});
test('空工具策略禁止写入，精确名称策略支持无项目特定前缀工具', async () => {
  await fixture(async (config, calls) => {
    const input = { serverId, name: 'single_tool', description: 'test', parameters, scriptPath: 'tool.js' };
    await assert.rejects(tools.createPlatformMcpTool({ ...config, toolScopes: {} }, input)); assert.equal(calls.length, 0);
    assert.equal((await tools.createPlatformMcpTool({ ...config, toolScopes: { [serverId]: { names: ['single_tool'] } } }, input)).verified, true);
  });
});
test('工具修改保存完整私有原文，响应与操作记录不泄露源码中的凭据', async () => {
  await fixture(async (config, calls) => {
    const result = await tools.updatePlatformMcpTool(config, { serverId, id: 'tool-1', name: 'demo_existing', description: 'new', parameters, scriptPath: 'tool.js' });
    assert.equal(result.verified, true);
    assert.ok((await readFile(result.backupPath, 'utf8')).includes(token)); assert.equal(JSON.stringify(result).includes(token), false);
    assert.equal(JSON.parse(calls.find(c => c.method === 'POST').raw).id, 'tool-1');
    const logs = await readdir(join(config.stateDir, 'operations')); assert.ok(logs.length > 0);
    for (const name of logs) assert.equal((await readFile(join(config.stateDir, 'operations', name), 'utf8')).includes(token), false);
  });
});
test('上传脚本不能越出工作目录；正文不一致保留needs_verification且不重试', async () => {
  await fixture(async (config, calls, root) => {
    await writeFile(join(root, 'private', 'outside.js'), 'function main(params) {return null;}').catch(async () => { await mkdir(join(root, 'private')); await writeFile(join(root, 'private', 'outside.js'), 'function main(params) {return null;}'); });
    await assert.rejects(tools.createPlatformMcpTool({ ...config, workspaceDir: join(root, 'private') }, { serverId, name: 'demo_new', description: 'x', parameters, scriptPath: '../tool.js' }));
    const result = await tools.createPlatformMcpTool(config, { serverId, name: 'demo_new', description: 'x', parameters, scriptPath: 'tool.js' });
    assert.equal(result.verified, false); assert.equal(result.status, 'needs_verification'); assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  }, { changedTool: true });
});
test('真实stdio从其他cwd启动，发现14个管理工具并可按服务查询', async () => {
  await fixture(async (config, calls, root) => {
    const path = join(root, 'config.json'); await writeFile(path, JSON.stringify({ ...config, token: undefined }));
    const client = new Client({ name: 'portable-test', version: '1.0.0' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/server.mjs', import.meta.url))], cwd: root, env: { PLATFORM_ADMIN_CONFIG: path, PLATFORM_ADMIN_TOKEN: token }, stderr: 'pipe' }));
      const list = await client.listTools(); assert.equal(list.tools.length, 14);
      const listing = await client.callTool({ name: 'list_platform_mcp_tools', arguments: { serverId } });
      assert.equal(listing.structuredContent.records[0].serverId, serverId);
      assert.equal(listing.structuredContent.records[0].content, undefined);
      const result = await client.callTool({ name: 'list_platform_agent_skills', arguments: { agentId: 'demo' } }); assert.equal(result.isError, undefined); assert.equal(result.structuredContent.skills[0].name, 'demo-skill');
      const invalid = await client.callTool({ name: 'list_platform_agents', arguments: { unknown: 'x' } }); assert.equal(invalid.isError, true);
    } finally { await client.close(); }
  });
});

test('通用JS允许async main入口；新建同名工具、非法Schema均不写入', async () => {
  await fixture(async (config, calls, root) => {
    await writeFile(join(root, 'tool.js'), 'const main = async (params) => params;\n');
    const input = { serverId, name: 'demo_new', description: 'test', parameters, scriptPath: 'tool.js' };
    assert.equal((await tools.createPlatformMcpTool(config, input)).verified, true);
    await assert.rejects(tools.createPlatformMcpTool(config, input));
    await assert.rejects(tools.createPlatformMcpTool(config, { ...input, name: 'demo_bad', parameters: { type: 'object', properties: { value: { type: 'boolean', default: 'true' } } } }));
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  });
});
test('注释、字符串与嵌套作用域的伪main不能覆盖现有工具', async () => {
  await fixture(async (config, calls, root) => {
    for (const source of ['// const main = (params) => params;\nconst helper = 1;', 'const text = "function main(params) {}";', 'function helper() { const main = (params) => params; }']) {
      await writeFile(join(root, 'tool.js'), source);
      await assert.rejects(tools.updatePlatformMcpTool(config, { serverId, id: 'tool-1', name: 'demo_existing', description: 'x', parameters, scriptPath: 'tool.js' }));
    }
    assert.equal(calls.some(c => c.method === 'POST'), false);
  });
});
test('上传完整嵌套技能后真实正文回读一致才标verified', async () => {
  await fixture(async (config, calls) => {
    const result = await skills.uploadAgentSkill(config, { agentId: 'demo', name: 'new-skill', dirName: 'new-skill', description: 'test', files: [
      { name: 'SKILL.md', content: '---\nname: new-skill\n---\nhello\r\n' }, { name: 'references/a.json', content: '{}' }
    ] });
    assert.equal(result.verified, true); assert.equal(result.status, 'verified');
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  }, { echoUpload: true });
});
test('旧文件字节数未知时不能声称完整原文备份并删除', async () => {
  await fixture(async (config, calls) => {
    await assert.rejects(skills.deleteAgentSkill(config, { agentId: 'demo', dirName: 'demo-skill' }), /完整|字节|大小/);
    assert.equal(calls.some(call => call.method === 'DELETE'), false);
  }, { unknownSize: true });
});
test('私有导出保留线上技能及工具原文，工具原指纹变化拒绝覆盖', async () => {
  await fixture(async (config, calls) => {
    const skill=await skills.exportAgentSkill(config,{agentId:'demo',dirName:'demo-skill'});
    assert.equal(await readFile(join(skill.sourceDir,'SKILL.md'),'utf8'),entry);
    assert.equal(await readFile(join(skill.sourceDir,'references/a.json'),'utf8'),'{}');
    const tool=await tools.exportPlatformMcpTool(config,{serverId,id:'tool-1',name:'demo_existing'});
    assert.ok((await readFile(tool.scriptPath,'utf8')).includes(token));assert.equal(JSON.stringify(tool).includes(token),false);
    await assert.rejects(tools.updatePlatformMcpTool(config,{serverId,id:'tool-1',name:'demo_existing',description:'x',parameters,scriptPath:'tool.js',expectedOriginalSha256:'0'.repeat(64)}),/变化/);
    assert.equal(calls.some(call=>call.method==='POST'),false);
  });
});
test('导出后只有工具Schema变化或技能元数据变化，也必须拒绝覆盖', async () => {
  const options={};
  await fixture(async(config,calls)=>{
    const tool=await tools.exportPlatformMcpTool(config,{serverId,id:'tool-1',name:'demo_existing'});
    options.changedSchema=true;
    await assert.rejects(tools.updatePlatformMcpTool(config,{serverId,id:'tool-1',name:'demo_existing',description:'test',parameters,scriptPath:'tool.js',expectedDefinitionSha256:tool.expectedDefinitionSha256}),/变化/);
    const skill=await skills.exportAgentSkill(config,{agentId:'demo',dirName:'demo-skill'});
    options.changedSkill=true;
    await assert.rejects(skills.deleteAgentSkill(config,{agentId:'demo',dirName:'demo-skill',expectedSnapshotSha256:skill.expectedSnapshotSha256}),/变化/);
    assert.equal(calls.some(call=>call.method==='POST'||call.method==='DELETE'),false);
  },options);
});

test('工具写入范围按服务匹配，默认服务和旧全局路径不参与查询', async () => {
  await fixture(async (config, calls) => {
    await assert.rejects(tools.createPlatformMcpTool(config, { serverId: 'other-tools', name: 'demo_new', description: 'test', parameters, scriptPath: 'tool.js' }), /范围/);
    await assert.rejects(tools.listPlatformMcpTools(config, { serverId: 'default' }), /默认服务/);
    const result = await tools.deletePlatformMcpTool(config, { serverId, id: 'tool-1', name: 'demo_existing' });
    assert.equal(result.verified, true);
    assert.equal(calls.find(call => call.method === 'DELETE').path, '/api/ai-define/mcp/dynamic/demo-tools/tools/tool-1');
    assert.ok(calls.every(call => !call.path.includes('/mcp/tool/definition')));
  });
});
