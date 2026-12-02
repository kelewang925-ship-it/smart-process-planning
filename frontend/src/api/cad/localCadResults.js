import { LocalApiError, localTime, newId, requireAction, requiredRow } from '../demoTransport.js';
import { taskRequest } from '../localTasks.js';
import { buildCadSnapshot } from './cadResultSnapshot.js';
import { isManufacturingFeature } from './manufacturingFeatures.js';

const conflict = (code, message) => new LocalApiError(409, code, message);

export function saveCadResult(db, user, job, result, review, folder) {
  requireAction(user, 'task.operate');
  const payload = buildCadSnapshot(job, result, review, folder);
  const features = payload.features.filter(isManufacturingFeature);
  if (!features.some(row => row.status === 'confirmed') || features.some(row => !['confirmed', 'rejected'].includes(row.status))) {
    throw conflict('CAD_FEATURES_UNREVIEWED', '请先确认参与工艺编制的加工特征，并处理其余待确认项。');
  }
  const rows = db['cad-results'] ??= [];
  const lineageId = job.analysisLineageId ?? job.jobId;
  const versions = rows.filter(row => row.ownerId === user.person.id && (row.lineageId ?? row.jobId) === lineageId);
  const previous = versions.find(row => row.jobId === job.jobId && row.reviewRevision === review.revision);
  if (previous) return summary(previous);
  const entry = {
    id: newId('CAD'), ownerId: user.person.id, owner: user.person.name, jobId: job.jobId, lineageId, reviewRevision: review.revision,
    version: Math.max(0, ...versions.map(row => row.version)) + 1, fileName: job.fileName, partNumber: payload.source.partNumber,
    confirmedFeatures: features.filter(row => row.status === 'confirmed').length,
    pendingRequirements: payload.requirements.filter(row => row.status === 'pending').length,
    blockingRequirements: payload.requirements.filter(row => row.status === 'pending' && row.required).length,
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
  const rows = (db['cad-results'] ?? []).filter(row => row.ownerId === user.person.id);
  if (method === 'GET' && !id && !action) return rows.map(summary);
  if (method === 'GET' && id && !action) return requiredRow(rows, 'id', id);
  if (method !== 'POST' || !id || action !== 'publish') {
    throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
  }
  requireAction(user, 'task.create');
  requireAction(user, 'task.operate');
  const entry = requiredRow(rows, 'id', id);
  if (entry.taskId) return { taskId: entry.taskId, analysisResultId: entry.id };
  if (entry.blockingRequirements) throw conflict('CAD_REQUIRED_REQUIREMENTS_PENDING', '此版本仍有必核制造要求。请回到解析作业完成核对后保存新版本。');

  const file = { fileId: newId('F'), name: entry.fileName, ownerId: user.person.id, analysisResultId: entry.id };
  (db.files ??= []).push(file);
  const task = taskRequest(db, ['tasks'], 'POST', { ...data, fileId: file.fileId }, user, undefined, entry);
  Object.assign(entry, { status: 'published', taskId: task.taskId, publishedAt: localTime() });
  return { ...task, analysisResultId: entry.id };
}
