import { LocalApiError, localTime, newId, requireAction, requiredRow } from '../demoTransport.js';
import { taskRequest } from '../localTasks.js';
import { CAD_RESULT_SAVE, canSaveCadResult } from '../permissions.js';
import { buildCadSnapshot } from './cadResultSnapshot.js';
import { jsonSha256 } from './manufacturingModel.js';
import { verifyManufacturingArchive } from './processPlanningInput.js';
import { isManufacturingFeature } from './manufacturingFeatures.js';

const conflict = (code, message) => new LocalApiError(409, code, message);

export function requireCadResultSave(user) {
  if (!canSaveCadResult(user.allowedActions)) requireAction(user, CAD_RESULT_SAVE);
}

export function saveCadResult(db, user, job, result, review, folder, { draft = false } = {}) {
  requireCadResultSave(user);
  const payload = buildCadSnapshot(job, result, review, folder);
  const features = payload.features.filter(isManufacturingFeature);
  if (!draft && (!features.some(row => row.status === 'confirmed') || features.some(row => !['confirmed', 'rejected'].includes(row.status)))) {
    throw conflict('CAD_FEATURES_UNREVIEWED', '请先确认参与工艺编制的加工特征，并处理其余待确认项。');
  }
  const rows = db['cad-results'] ??= [];
  const lineageId = job.analysisLineageId ?? job.jobId;
  const versions = rows.filter(row => row.ownerId === user.person.id && (row.lineageId ?? row.jobId) === lineageId);
  const previous = versions.find(row => !row.deletedAt && row.jobId === job.jobId && row.reviewRevision === review.revision);
  if (previous?.payload?.schemaVersion === 2) {
    verifyManufacturingArchive(previous);
    if (jsonSha256(payload) !== previous.payloadSha256) throw conflict('CAD_ARCHIVE_EVIDENCE_CHANGED', '同一审核版本的证据已变化，请重新审核。');
    return summary(previous);
  }
  const entry = {
    id: newId('CAD'), ownerId: user.person.id, owner: user.person.name, jobId: job.jobId, lineageId, reviewRevision: review.revision,
    version: Math.max(0, ...versions.map(row => row.version)) + 1, fileName: job.fileName, partNumber: payload.source.partNumber,
    confirmedFeatures: features.filter(row => row.status === 'confirmed').length,
    pendingRequirements: payload.requirements.filter(row => row.status === 'pending').length,
    blockingRequirements: new Set(payload.manufacturingModel.validation.blockingIssues
      .filter(issue => issue.ref && ['REQUIREMENT_PENDING', 'REQUIREMENT_CONFLICT', 'REQUIREMENT_UNMAPPED',
        'REQUIREMENT_UNSTRUCTURED', 'DATUM_REFERENCE_UNRESOLVED'].includes(issue.code)).map(issue => issue.ref)).size,
    readiness: payload.manufacturingModel.validation.readiness,
    blockingIssueCount: payload.manufacturingModel.validation.blockingIssues.length,
    modelSha256: jsonSha256(payload.manufacturingModel), payloadSha256: jsonSha256(payload),
    status: 'saved', createdAt: localTime(), payload,
  };
  rows.unshift(entry);
  return summary(entry);
}

function summary(entry) {
  const row = { ...entry };
  delete row.payload;
  return row;
}

export function cadResultsRequest(db, user, method, id, action, data) {
  requireAction(user, 'task.read');
  const archives = db['cad-results'] ?? [];
  const rows = archives.filter(row => row.ownerId === user.person.id && !row.deletedAt);
  if (method === 'GET' && !id && !action) return rows.map(summary);
  if (method === 'GET' && id && !action) return requiredRow(rows, 'id', id);
  if (method === 'DELETE' && id && !action) {
    requireCadResultSave(user);
    const entry = requiredRow(rows, 'id', id);
    if (entry.taskId || entry.status === 'published' || db.tasks?.some(task => task.analysisResultId === entry.id)) {
      throw conflict('CAD_ARCHIVE_IN_USE', '已发布或被工艺任务引用的档案无法删除。');
    }
    // Retain the sequence number so future saves cannot reuse a deleted version.
    const { ownerId, jobId, lineageId, version } = entry;
    archives[archives.indexOf(entry)] = { id, ownerId, jobId, lineageId, version, deletedAt: localTime() };
    return { id };
  }
  if (method !== 'POST' || !id || action !== 'publish') {
    throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
  }
  requireAction(user, 'task.create');
  requireAction(user, 'task.operate');
  const entry = requiredRow(rows, 'id', id);
  const model = verifyManufacturingArchive(entry);
  if (entry.taskId) return { taskId: entry.taskId, analysisResultId: entry.id };
  if (entry.blockingRequirements) throw conflict('CAD_REQUIRED_REQUIREMENTS_PENDING', '此版本仍有必核制造要求。请回到解析作业完成核对后保存新版本。');

  if (!model) throw conflict('CAD_LEGACY_REVIEW_REQUIRED', '历史档案需打开解析作业复核并显式保存新版后发布。');
  if (model.validation.blockingIssues.length) throw conflict('CAD_MODEL_BLOCKED', '制造数据存在阻断项，请查看档案校验详情。');

  const file = { fileId: newId('F'), name: entry.fileName, ownerId: user.person.id, analysisResultId: entry.id };
  const task = taskRequest(db, ['tasks'], 'POST', data, user, undefined, entry, file);
  (db.files ??= []).push(file);
  Object.assign(entry, { status: 'published', taskId: task.taskId, publishedAt: localTime() });
  return { ...task, analysisResultId: entry.id };
}
