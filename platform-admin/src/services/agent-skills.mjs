import { requestHub } from './http.mjs';
import { validId, validatePath, allowAgentWrite, redact } from '../policy.mjs';
import { saveBackup, beginOperation, finishOperation, sha256 } from '../state.mjs';
import { saveWorkspaceExport } from '../exports.mjs';
const snapshotHash = snapshot => sha256(JSON.stringify({ metadata: { name: snapshot.metadata.name, dirName: snapshot.metadata.dirName, description: snapshot.metadata.description ?? '' }, files: snapshot.files.map(file => ({ name: file.name, sha256: file.sha256 })).sort((a,b)=>a.name.localeCompare(b.name)) }));

export async function listPlatformAgents(config, input = {}) {
  const page = input.page ?? 1, size = input.size ?? 1000, mode = input.mode ?? '';
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || typeof mode !== 'string' || (input.sort !== undefined && input.sort !== 'created_at|desc')) throw new Error('智能体分页/类型/排序参数无效');
  const query = new URLSearchParams({ mode, page: String(page), size: String(size), sort: 'created_at|desc' });
  const { body, source } = await requestHub(config, { path: `/api/ai-define/app/definition/list?${query}` });
  const r = body.result;
  if (!r || !Array.isArray(r.records) || !Number.isSafeInteger(r.total) || r.total < 0 || r.page !== page || r.size !== size || r.records.length > size || r.records.length > r.total || r.records.some(row => !validId(row?.id) || typeof row.name !== 'string')) throw new Error('智能体分页结构不一致');
  return redact({ success: true, records: r.records.map(({ id, name, mode }) => ({ id, name, mode })), total: r.total, page, size, isComplete: page === 1 && r.records.length === r.total, nextPage: r.records.length > 0 && page * size < r.total ? page + 1 : null, source }, config.token);
}
// 查询可用于其他真实harness；写操作额外受ID白名单控制。
export async function resolveAgent(config, agentId) {
  if (!validId(agentId)) throw new Error('智能体ID无效');
  const seen = new Set(); let page = 1, total, match;
  do {
    const r = await listPlatformAgents(config, { page, size: 50 });
    if (total !== undefined && total !== r.total) throw new Error('智能体分页总数改变');
    total = r.total;
    for (const row of r.records) { if (seen.has(row.id)) throw new Error('智能体列表重复ID'); seen.add(row.id); if (row.id === agentId) match = row; }
    page = r.nextPage;
  } while (page !== null);
  if (seen.size !== total || !match || match.mode !== 'harness') throw new Error('未在完整清单中查得唯一harness智能体');
  return match;
}
export async function listAgentSkills(config, input) {
  await resolveAgent(config, input?.agentId);
  const { body, source } = await requestHub(config, { path: `/api/ai-define/agents/${input.agentId}/skills/workspace` });
  if (!Array.isArray(body.result)) throw new Error('技能目录列表结构无效');
  const seen = new Set();
  for (const row of body.result) { validatePath(row?.dirName); if (row.dirName.includes('/') || typeof row.name !== 'string' || seen.has(row.dirName.toLowerCase())) throw new Error('技能目录结构无效或重复'); seen.add(row.dirName.toLowerCase()); }
  return redact({ success: true, agentId: input.agentId, skills: body.result, total: body.result.length, isComplete: true, source, scope: '目录元数据；正文通过工作区读取，不证明实际加载。' }, config.token);
}
function validateUpload(input) {
  if (!validId(input?.name) || typeof input.description !== 'string' || !Array.isArray(input.files) || !input.files.length) throw new Error('技能名称、说明或文件无效');
  validatePath(input.dirName); if (input.dirName.includes('/')) throw new Error('dirName须为单层目录');
  const seen = new Set(); let bytes = 0;
  for (const file of input.files) {
    validatePath(file?.name);
    if (typeof file.content !== 'string' || file.content.includes('\0') || seen.has(file.name.toLowerCase())) throw new Error('技能文件须为文本且路径不能重复');
    seen.add(file.name.toLowerCase()); bytes += Buffer.byteLength(file.content);
  }
  for (const path of seen) { const segments = path.split('/'); segments.pop(); while (segments.length) { if (seen.has(segments.join('/'))) throw new Error('文件路径与子目录冲突'); segments.pop(); } }
  if (bytes > 20 * 1024 * 1024 || input.files.length > 1000) throw new Error('单技能最多1000文本文件、20MiB正文');
  const entry = input.files.find(file => file.name === 'SKILL.md');
  const match = entry?.content.match(/^---\r?\n[\s\S]*?^name:\s*([^\r\n]+)[\s\S]*?\r?\n---/m);
  if (!match || match[1].trim().replace(/^['"]|['"]$/g, '') !== input.name) throw new Error('必须包含根SKILL.md，入口name须与metadata.name一致');
}
export async function uploadAgentSkill(config, input) {
  allowAgentWrite(config, input?.agentId); validateUpload(input);
  const current = await listAgentSkills(config, input);
  if (current.skills.some(row => row.dirName.toLowerCase() === input.dirName.toLowerCase() || row.name === input.name)) throw new Error('已有同目录或同名技能，不自动覆盖');
  const operation = await beginOperation(config, 'upload-skill', { agentId: input.agentId, name: input.name, dirName: input.dirName }, { files: input.files.map(file => ({ name: file.name, sha256: sha256(file.content) })) });
  const formData = new FormData();
  formData.append('metadata', new Blob([JSON.stringify({ mode: 'folder', name: input.name, description: input.description })], { type: 'application/json' }), 'blob');
  for (const file of input.files) formData.append('files', new Blob([file.content], { type: 'text/plain;charset=utf-8' }), `${input.dirName}/${file.name}`);
  const { source } = await requestHub(config, { path: `/api/ai-define/agents/${input.agentId}/skills/workspace/upload`, method: 'POST', formData });
  let verified = false;
  try {
    const after = await listAgentSkills(config, input);
    const row = after.skills.find(row => row.dirName === input.dirName && row.name === input.name);
    if (row) {
      const actual = await snapshotSkill(config, input.agentId, row);
      verified = actual.files.length === input.files.length && input.files.every(file => actual.files.some(saved => saved.name === file.name && saved.content === file.content));
    }
  } catch { /* 保存成功，完整回读未通过时留待核验。 */ }
  return finishOperation(config, operation, { success: true, agentId: input.agentId, dirName: input.dirName, fileCount: input.files.length, verified, status: verified ? 'verified' : 'needs_verification', source, scope: 'verified仅表示文本文件与目录回读一致，实际运行加载需另验；不自动重试。' });
}

// 使用未脱敏原文私有备份；聊天返回的脱敏文本不能作为恢复源。
async function snapshotSkill(config, agentId, metadata) {
  const { listAgentWorkspaceFiles } = await import('./agent-workspace.mjs');
  const tree = await listAgentWorkspaceFiles(config, { agentId, recursive: true });
  const prefix = `.agents/skills/${metadata.dirName}/`, paths = [];
  const walk = nodes => { for (const node of nodes) { if (node.type === 'file' && node.path.startsWith(prefix)) paths.push(node); if (node.type === 'dir') { if (node.path.startsWith(prefix) || node.path === prefix.slice(0, -1)) { if (!Array.isArray(node.children)) throw new Error('技能目录缺少递归子项，无法完整备份'); } if (node.children) walk(node.children); } } };
  walk(tree.files);
  if (!paths.length || !paths.some(node => node.path === `${prefix}SKILL.md`)) throw new Error('未取得完整技能文件树及SKILL.md');
  const files = []; let bytes = 0;
  if (paths.length > 1000) throw new Error('技能文件超过1000，不能完整备份');
  for (const node of paths) {
    if (!Number.isSafeInteger(node.size) || node.size < 0) throw new Error('旧文件字节大小未知，不能核验完整原文备份');
    const query = new URLSearchParams({ path: node.path });
    const { body } = await requestHub(config, { path: `/api/ai-define/agents/${agentId}/workspace/file?${query}` });
    const content = body.result;
    if (typeof content !== 'string' || content.includes('\0') || node.size !== Buffer.byteLength(content)) throw new Error('技能文件不是完整UTF-8文本，不能完成原文备份');
    bytes += Buffer.byteLength(content); if (bytes > 20 * 1024 * 1024) throw new Error('技能正文超过20MiB，不能完整备份');
    files.push({ name: node.path.slice(prefix.length), content, sha256: sha256(content) });
  }
  // 再取目录快照，发现文件增删或大小变化即停止；不声称服务端原子快照。
  const after = await listAgentWorkspaceFiles(config, { agentId, recursive: true });
  if (JSON.stringify(tree.files) !== JSON.stringify(after.files)) throw new Error('备份期间文件树变化，停止写入');
  return { agentId, metadata, backedUpAt: new Date().toISOString(), files };
}
export async function deleteAgentSkill(config, input) {
  allowAgentWrite(config, input?.agentId); validatePath(input.dirName); if (input.dirName.includes('/')) throw new Error('dirName须为单层目录');
  const current = await listAgentSkills(config, input), matches = current.skills.filter(row => row.dirName === input.dirName);
  if (matches.length !== 1) throw new Error('未唯一定位真实dirName，不删除');
  const snapshot = await snapshotSkill(config, input.agentId, matches[0]);
  if (input.expectedSnapshotSha256 !== undefined && input.expectedSnapshotSha256 !== snapshotHash(snapshot)) throw new Error('线上技能在导出后已变化，停止删除；先重新读取并合并');
  const backupPath = await saveBackup(config, 'skills', snapshot);
  const operation = await beginOperation(config, 'delete-skill', { agentId: input.agentId, dirName: input.dirName }, { backupPath });
  const { source } = await requestHub(config, { path: `/api/ai-define/agents/${input.agentId}/skills/workspace/${encodeURIComponent(input.dirName)}`, method: 'DELETE' });
  let verified = false;
  try { verified = !(await listAgentSkills(config, input)).skills.some(row => row.dirName === input.dirName); } catch { /* 待核验，不重试。 */ }
  return finishOperation(config, operation, { success: true, agentId: input.agentId, dirName: input.dirName, backupPath, verified, status: verified ? 'deleted' : 'needs_verification', source, scope: '删除整个目录；已保存完整文本原文。非原子更新，不保证恢复原目录ID。' });
}
export async function exportAgentSkill(config, input) {
  const list = await listAgentSkills(config, input);
  const matches = list.skills.filter(row => row.dirName === input.dirName);
  if (matches.length !== 1) throw new Error('未唯一定位实际技能目录，不能导出');
  const snapshot = await snapshotSkill(config, input.agentId, matches[0]);
  const sourceDir = await saveWorkspaceExport(config, snapshot.files);
  const metadataPath = await saveBackup(config, 'skill-export-metadata', snapshot);
  return { success: true, agentId: input.agentId, dirName: input.dirName, name: matches[0].name, description: matches[0].description ?? '', sourceDir, metadataPath, expectedSnapshotSha256: snapshotHash(snapshot), files: snapshot.files.map(({ name, sha256 }) => ({ name, sha256 })), scope: '仅导出真实文本到私有本地目录，未更新线上。文件可能含私有内容，不在聊天输出原文。修改后仍需完整目录重建，删除时传回导出指纹检查中途变化。' };
}
