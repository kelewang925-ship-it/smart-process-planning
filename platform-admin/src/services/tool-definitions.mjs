import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { parse } from 'acorn';
import { join } from 'node:path';
import { saveWorkspaceExport } from '../exports.mjs';
import { allowToolWrite, resolveScript } from '../policy.mjs';
import { saveBackup, beginOperation, finishOperation } from '../state.mjs';
import { requestHub } from './http.mjs';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
const parseSchema = value => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; } };
const definitionHash = row => hash(canonical({ serverId: row.server_id, id: row.id, name: row.name, mode: row.mode, description: row.description ?? null, parameters: parseSchema(row.json_schema), content: row.content }));
function metadata(row) {
  const parameters = parseSchema(row.json_schema);
  return { serverId: row.server_id, id: row.id, name: row.name, description: row.description ?? null, mode: row.mode,
    parameters, schemaValid: Boolean(parameters && typeof parameters === 'object' && !Array.isArray(parameters)),
    contentSha256: typeof row.content === 'string' ? hash(row.content) : null,
    contentBytes: typeof row.content === 'string' ? Buffer.byteLength(row.content) : null };
}
export async function listPlatformMcpServers(config) {
  const {body,source,token}=await requestHub(config,{path:'/api/ai-define/mcp/servers'});
  const rows=body.result;
  if(!Array.isArray(rows)||rows.some(r=>!validId(r?.id)||typeof r.name!=='string')||new Set(rows.map(r=>r.id)).size!==rows.length)throw new Error('MCP服务列表结构不完整或ID重复');
  // 只返回稳定的服务元数据，不返回任意上游配置。
  const records=rows.map(r=>Object.fromEntries(['id','name','version','protocol','type','endpoint','systemDefault','autoStart','state','ready'].filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])));
  return {success:true,records:JSON.parse(JSON.stringify(records).replaceAll(token,'[REDACTED]')),total:records.length,isComplete:true,source};
}
function serverPath(serverId) {
  if(!validId(serverId))throw new Error('须显式提供有效serverId，不回退旧全局接口');
  return `/api/ai-define/mcp/dynamic/${serverId}/tools`;
}
export async function readPlatformMcpToolDefinitions(config,serverId) {
  const path=serverPath(serverId),servers=await listPlatformMcpServers(config);
  if(!servers.records.some(r=>r.id===serverId && !r.systemDefault && r.id!=='default'))throw new Error('目标动态MCP服务不存在或是默认服务，停止');
  const {body,source,token}=await requestHub(config,{path});
  const rows=body.result;
  if(!Array.isArray(rows)||rows.some(r=>!validId(r?.id)||typeof r.name!=='string'||r.server_id!==serverId)||new Set(rows.map(r=>r.id)).size!==rows.length)throw new Error('服务工具列表结构、ID或server_id归属异常，停止');
  return {records:rows,source,token};
}
async function pageOf(config,input={}) {
  const page=input.page??1,size=input.size??1000;
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(size)||size<1)throw new Error('工具定义page/size须为正整数');
  const r=await readPlatformMcpToolDefinitions(config,input.serverId),total=r.records.length;
  return {...r,records:r.records.slice((page-1)*size,page*size),total,page,size,nextPage:page*size<total?page+1:null};
}
export async function listPlatformMcpTools(config,input={}) {
  const r=await pageOf(config,input);
  const records=JSON.parse(JSON.stringify(r.records.map(metadata)).replaceAll(r.token,'[REDACTED]'));
  return {success:true,serverId:input.serverId,records,total:r.total,page:r.page,size:r.size,isComplete:r.page===1&&records.length===r.total,nextPage:r.nextPage,source:r.source,scope:'指定服务工具目录，API返回完整数组；page/size为本地切片。仅元数据、参数和源码指纹，不输出正文。'};
}
async function allTools(config,serverId) {
  return (await readPlatformMcpToolDefinitions(config,serverId)).records;
}
function matchesType(value, type) {
  if (Array.isArray(type)) return type.some(item => matchesType(value, item));
  return type === 'string' ? typeof value === 'string' : type === 'boolean' ? typeof value === 'boolean' :
    type === 'integer' ? Number.isSafeInteger(value) : type === 'number' ? typeof value === 'number' && Number.isFinite(value) :
      type === 'array' ? Array.isArray(value) : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : type === 'null' ? value === null : false;
}
function validateSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || schema.type !== 'object') throw new Error('parameters须为type=object的JSON Schema对象');
  function visit(node) {
    if (typeof node === 'boolean') return;
    if (!node || typeof node !== 'object' || Array.isArray(node)) throw new Error('JSON Schema节点无效');
    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      if (!types.length || new Set(types).size !== types.length || !types.every(type => ['string', 'boolean', 'integer', 'number', 'array', 'object', 'null'].includes(type))) throw new Error('JSON Schema类型须为有效类型或非空唯一类型数组');
    }
    if (Object.hasOwn(node, 'default') && node.type !== undefined && !matchesType(node.default, node.type)) throw new Error('JSON Schema的default与声明type不一致');
    if (node.required !== undefined && (!Array.isArray(node.required) || node.required.some(key => typeof key !== 'string' || !Object.hasOwn(node.properties ?? {}, key)) || new Set(node.required).size !== node.required.length)) throw new Error('required须唯一引用当前properties字段');
    if (node.properties !== undefined) {
      if (!node.properties || typeof node.properties !== 'object' || Array.isArray(node.properties)) throw new Error('properties须为对象');
      Object.values(node.properties).forEach(visit);
    }
    for (const key of ['$defs', 'definitions', 'patternProperties']) if (node[key] !== undefined) {
      if (!node[key] || typeof node[key] !== 'object' || Array.isArray(node[key])) throw new Error('JSON Schema定义容器须为对象');
      Object.values(node[key]).forEach(visit);
    }
    if (node.items !== undefined) Array.isArray(node.items) ? node.items.forEach(visit) : visit(node.items);
    for (const key of ['allOf', 'anyOf', 'oneOf', 'prefixItems']) if (node[key] !== undefined) { if (!Array.isArray(node[key]) || node[key].length === 0) throw new Error('JSON Schema组合节点须为非空数组'); node[key].forEach(visit); }
    for (const key of ['additionalProperties', 'not', 'if', 'then', 'else', 'contains']) if (node[key] !== undefined) visit(node[key]);
  }
  visit(schema);
}
async function prepare(config, input) {
  allowToolWrite(config, input?.serverId, input?.name);
  if (typeof input.description !== 'string' || !input.description.trim()) throw new Error('description不能为空');
  validateSchema(input.parameters);
  const path = await resolveScript(config, input.scriptPath);
  const content = await readFile(path, 'utf8');
  let program;
  try { new vm.Script(content); program = parse(content, { ecmaVersion: 'latest', sourceType: 'script' }); }
  catch { throw new Error('JS动态脚本语法校验未通过；不输出包含配置的源码错误片段'); }
  // 只识别顶层真实函数声明，不把注释、字符串或嵌套作用域当成平台入口；不执行脚本。
  const entries = program.body.flatMap(node => node.type === 'FunctionDeclaration' && node.id?.name === 'main' ? [node] : node.type === 'VariableDeclaration' ? node.declarations.filter(item => item.id.type === 'Identifier' && item.id.name === 'main' && ['ArrowFunctionExpression', 'FunctionExpression'].includes(item.init?.type)).map(item => item.init) : []);
  if (entries.length !== 1 || entries[0].generator) throw new Error('动态脚本须提供唯一顶层main函数或箭头函数入口，支持async；不接受注释、字符串或嵌套伪入口');
  return { server_id: input.serverId, name: input.name, description: input.description, json_schema: JSON.stringify(input.parameters), mode: 'js', content };
}
async function verifySaved(config, payload, expectedId) {
  const rows = await allTools(config, payload.server_id);
  const matches = rows.filter(row => row.name === payload.name);
  const exact = matches.length === 1 && (expectedId === undefined || matches[0].id === expectedId) && matches[0].description === payload.description && matches[0].mode === 'js' && matches[0].content === payload.content && canonical(parseSchema(matches[0].json_schema)) === canonical(parseSchema(payload.json_schema));
  return { verified: exact, status: exact ? 'verified' : 'needs_verification', tool: matches.length === 1 ? metadata(matches[0]) : null };
}
async function submit(config, payload, expectedId, backupPath) {
  const operation = await beginOperation(config, expectedId ? 'update-tool' : 'create-tool', { serverId: payload.server_id, id: expectedId, name: payload.name }, { backupPath, contentSha256: hash(payload.content) });
  const { source } = await requestHub(config, { path: serverPath(payload.server_id), method: 'POST', body: payload });
  let checked;
  try { checked = await verifySaved(config, payload, expectedId); }
  catch { checked = { verified: false, status: 'needs_verification', tool: null }; }
  return finishOperation(config, operation, { success: true, serverId: payload.server_id, name: payload.name, ...checked, backupPath, source,
    contentSha256: hash(payload.content), contentBytes: Buffer.byteLength(payload.content),
    scope: 'POST已成功；verified仅表示定义、参数与源码回读一致，不证明平台运行或智能体已启用。不自动重试。' });
}
export async function createPlatformMcpTool(config, input) {
  const payload = await prepare(config, input); const rows = await allTools(config, input.serverId);
  if (rows.some(row => row.name === payload.name)) throw new Error('已有同名工具，不将新建自动改成修改；请明确目标真实ID');
  return submit(config, payload);
}
export async function updatePlatformMcpTool(config, input) {
  if (!validId(input?.id)) throw new Error('修改必须携带真实工具ID');
  const payload = await prepare(config, input); const rows = await allTools(config, input.serverId); const matches = rows.filter(row => row.id === input.id);
  if (matches.length !== 1 || matches[0].name !== payload.name || rows.filter(row => row.name === payload.name).length !== 1 || matches[0].mode !== 'js' || typeof matches[0].content !== 'string') throw new Error('未唯一匹配原名称与真实JS工具ID，不改名或更新其他项目工具');
  if (input.expectedOriginalSha256 !== undefined && input.expectedOriginalSha256 !== hash(matches[0].content)) throw new Error('线上工具在导出后已变化，停止覆盖；先重新读取并合并');
  if (input.expectedDefinitionSha256 !== undefined && input.expectedDefinitionSha256 !== definitionHash(matches[0])) throw new Error('线上工具定义在导出后已变化，停止覆盖；先重新读取并合并');
  const backupPath = await saveBackup(config, 'tools', matches[0]);
  return submit(config, { id: input.id, ...payload }, input.id, backupPath);
}
export async function exportPlatformMcpTool(config, input) {
  allowToolWrite(config, input?.serverId, input?.name);
  if (!validId(input?.id)) throw new Error('导出须提供真实工具ID和原名称');
  const rows = await allTools(config, input.serverId), matches = rows.filter(row => row.id === input.id && row.name === input.name);
  if (matches.length !== 1 || matches[0].mode !== 'js' || typeof matches[0].content !== 'string') throw new Error('未唯一定位原JS工具，不能导出');
  const row = matches[0], schema = parseSchema(row.json_schema);
  if (!schema || typeof schema !== 'object') throw new Error('工具参数定义无效，不能准备修改');
  const sourceDir = await saveWorkspaceExport(config, [{ name: 'tool.js', content: row.content }, { name: 'parameters.json', content: JSON.stringify(schema, null, 2) + '\n' }]);
  return { success: true, serverId: row.server_id, id: row.id, name: row.name, description: row.description, scriptPath: join(sourceDir, 'tool.js'), parametersPath: join(sourceDir, 'parameters.json'), expectedOriginalSha256: hash(row.content), expectedDefinitionSha256: definitionHash(row), scope: '仅导出原JS/参数到私有本地文件，未更新线上；保留原配置，不把源码或凭据贴进聊天。更新时回传完整定义指纹以发现中途变化。' };
}
export async function deletePlatformMcpTool(config, input) {
  allowToolWrite(config, input?.serverId, input?.name);
  if (!validId(input?.id)) throw new Error('删除须提供真实工具ID');
  const rows = await allTools(config, input.serverId); const matches = rows.filter(row => row.id === input.id);
  if (matches.length !== 1 || matches[0].name !== input.name || matches[0].mode !== 'js' || typeof matches[0].content !== 'string') throw new Error('未唯一匹配真实ID与项目JS工具名称，不删除');
  const backupPath = await saveBackup(config, 'tools', matches[0]);
  const operation = await beginOperation(config, 'delete-tool', { serverId: input.serverId, id: input.id, name: input.name }, { backupPath });
  const { source } = await requestHub(config, { path: `${serverPath(input.serverId)}/${input.id}`, method: 'DELETE' });
  let verified = false;
  try { const after = await allTools(config, input.serverId); verified = !after.some(row => row.id === input.id); } catch { /* Request succeeded, effect still needs verification. */ }
  return finishOperation(config, operation, { success: true, serverId: input.serverId, id: input.id, name: input.name, verified, status: verified ? 'deleted' : 'needs_verification', backupPath, source,
    scope: '已按路径ID请求删除；verified表示完整清单中ID不可见，不推断物理清理或运行缓存失效。不自动重试。' });
}
