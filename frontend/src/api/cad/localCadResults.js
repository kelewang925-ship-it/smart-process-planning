import { LocalApiError, localTime, newId, requireAction, requiredRow } from '../demoTransport.js';
import { taskRequest } from '../localTasks.js';
import { CAD_RESULT_PUBLISH, CAD_RESULT_SAVE, canPublishCadResult, canSaveCadResult } from '../permissions.js';
import { buildCadSnapshot } from './cadResultSnapshot.js';
import { cadPublicationDecision, cadPublicationMetrics } from './cadPublication.js';
import { jsonSha256 } from './manufacturingModel.js';
import { verifyManufacturingArchive } from './processPlanningInput.js';
import { isManufacturingFeature } from './manufacturingFeatures.js';

const conflict = (code, message) => new LocalApiError(409, code, message);
const archiveTime = row => Date.parse(row.updatedAt ?? row.createdAt) || 0;
const compareVersions = (a, b) => (b.version ?? 0) - (a.version ?? 0) || archiveTime(b) - archiveTime(a);

function archivePartKey({ partNumber, lineageId, jobId, id }) {
  const number = typeof partNumber === 'string' ? partNumber.trim().toLowerCase() : '';
  return number ? `number:${number}` : `lineage:${lineageId ?? jobId ?? id}`;
}

function partVersions(rows, entry) {
  const key = archivePartKey(entry);
  return rows.filter(row => archivePartKey(row) === key).sort(compareVersions);
}

function archiveInUse(db, entry) {
  return entry.status === 'published' || entry.taskId || db.tasks?.some(task => task.analysisResultId === entry.id);
}

function nextVersion(rows, entry) {
  const key = archivePartKey(entry);
  const lineageId = entry.lineageId ?? entry.jobId;
  return rows.reduce((max, row) => row.ownerId === entry.ownerId
    && (archivePartKey(row) === key || lineageId && (row.lineageId ?? row.jobId) === lineageId)
    ? Math.max(max, row.version ?? 0) : max, 0) + 1;
}

export function requireCadResultSave(user) {
  if (!canSaveCadResult(user.allowedActions)) requireAction(user, CAD_RESULT_SAVE);
}

export function saveCadResult(db, user, job, result, review, folder, { draft = false, archiveId } = {}) {
  requireCadResultSave(user);
  const payload = buildCadSnapshot(job, result, review, folder);
  const features = payload.features.filter(isManufacturingFeature);
  if (!draft && (!features.some(row => row.status === 'confirmed') || features.some(row => !['confirmed', 'rejected'].includes(row.status)))) {
    throw conflict('CAD_FEATURES_UNREVIEWED', '请先确认参与工艺编制的加工特征，并处理其余待确认项。');
  }
  const rows = db['cad-results'] ??= [];
  const lineageId = job.analysisLineageId ?? job.jobId;
  const partNumber = payload.source.partNumber;
  const part = { partNumber, lineageId };
  const owned = rows.filter(row => row.ownerId === user.person.id);
  const available = owned.filter(row => !row.deletedAt);
  const [current] = partVersions(available, part);
  const target = archiveId ? requiredRow(available, 'id', archiveId) : current;
  const previous = available.find(row => row.jobId === job.jobId && row.reviewRevision === review.revision);
  const payloadSha256 = jsonSha256(payload);
  if (archiveId && (archivePartKey(target) !== archivePartKey(part) || (target.lineageId ?? target.jobId) !== lineageId)) {
    throw conflict('CAD_ARCHIVE_TARGET_MISMATCH', '当前解析作业与所打开的档案不匹配，请从档案详情重新打开解析作业。');
  }
  const sameReview = target?.jobId === job.jobId && target.reviewRevision === review.revision ? target : previous;
  if (sameReview?.payload?.schemaVersion === 2) {
    verifyManufacturingArchive(sameReview);
    if (payloadSha256 !== sameReview.payloadSha256) throw conflict('CAD_ARCHIVE_EVIDENCE_CHANGED', '同一审核版本的证据已变化，请重新审核。');
    if (!archiveId || sameReview.id === target.id) return summary(sameReview);
  }
  const snapshot = {
    owner: user.person.name, jobId: job.jobId, lineageId, reviewRevision: review.revision, fileName: job.fileName, partNumber,
    confirmedFeatures: features.filter(row => row.status === 'confirmed').length,
    pendingRequirements: payload.requirements.filter(row => row.status === 'pending').length,
    blockingRequirements: new Set(payload.manufacturingModel.validation.blockingIssues
      .filter(issue => issue.ref && ['REQUIREMENT_PENDING', 'REQUIREMENT_CONFLICT', 'REQUIREMENT_UNMAPPED',
        'REQUIREMENT_UNSTRUCTURED', 'DATUM_REFERENCE_UNRESOLVED'].includes(issue.code)).map(issue => issue.ref)).size,
    readiness: payload.manufacturingModel.validation.readiness,
    blockingIssueCount: payload.manufacturingModel.validation.blockingIssues.length,
    modelSha256: jsonSha256(payload.manufacturingModel), payloadSha256, payload,
  };
  if (target) {
    const historicalJob = !archiveId && target.jobId !== job.jobId && owned.some(row => row.jobId === job.jobId);
    if (target.id !== current?.id || historicalJob) {
      throw conflict('CAD_ARCHIVE_SUPERSEDED', '当前作业对应历史版本，请从最新版档案详情打开解析作业。');
    }
    if (target.status !== 'saved' || archiveInUse(db, target) || target.payload?.schemaVersion !== 2 && !target.previousVersionId) {
      throw conflict('CAD_ARCHIVE_UPGRADE_REQUIRED', '请在零件解析档案详情页升版，再打开新版本保存修改。');
    }
    if ((target.lineageId ?? target.jobId) !== lineageId && (!target.previousVersionId || target.updatedAt)) {
      throw conflict('CAD_ARCHIVE_UPGRADE_REQUIRED', '该零件已有其他解析作业的档案，请先在档案详情页升版，再保存当前解析结果。');
    }
    verifyManufacturingArchive(target);
    Object.assign(target, snapshot, { updatedAt: localTime() });
    return summary(target);
  }
  const initial = { ...snapshot, id: newId('CAD'), ownerId: user.person.id, status: 'saved', createdAt: localTime() };
  const entry = { ...initial, version: nextVersion(rows, initial) };
  rows.unshift(entry);
  return summary(entry);
}

function summary(entry) {
  const { payload, ...row } = entry;
  return { ...row, publicationMetrics: cadPublicationMetrics(payload) };
}

function listSummary(entry) {
  const { payload } = entry;
  const model = payload?.manufacturingModel;
  const coverage = model?.coverage;
  const record = summary(entry);
  return { ...record, preview: {
    partName: model?.part?.partName ?? payload?.catia?.partName ?? null,
    format: model?.source?.format ?? payload?.source?.format ?? null,
    engine: payload?.engine ?? null,
    material: model?.part?.material ?? null,
    sizeMm: model?.geometrySummary?.sizeMm ?? (payload?.unit === 'mm' ? payload.sizeMm : null),
    faceCount: coverage?.faceCount ?? payload?.geometry?.length ?? null,
    areaCoverage: record.publicationMetrics?.areaCoverage ?? null,
  } };
}

export function cadResultsRequest(db, user, method, id, action, data) {
  requireAction(user, 'task.read');
  const archives = db['cad-results'] ?? [];
  const rows = archives.filter(row => row.ownerId === user.person.id && !row.deletedAt);
  if (method === 'GET' && !id && !action) {
    const latest = new Map();
    for (const row of rows) {
      const key = archivePartKey(row);
      if (!latest.has(key) || compareVersions(row, latest.get(key)) < 0) latest.set(key, row);
    }
    if (data?.includeVersions === true) return rows.map(row => ({ ...listSummary(row),
      isLatestVersion: latest.get(archivePartKey(row)).id === row.id }));
    return [...latest.values()].map(listSummary);
  }
  if (method === 'GET' && id && !action) {
    const entry = requiredRow(rows, 'id', id);
    if (entry.modelSha256 || entry.payload?.schemaVersion === 2) verifyManufacturingArchive(entry);
    const [latest] = partVersions(rows, entry);
    return { ...entry, publicationMetrics: cadPublicationMetrics(entry.payload), isLatestVersion: latest.id === id };
  }
  if (method === 'GET' && id && action === 'versions') {
    return partVersions(rows, requiredRow(rows, 'id', id)).map(summary);
  }
  if (method === 'POST' && id && action === 'upgrade') {
    requireCadResultSave(user);
    const entry = requiredRow(rows, 'id', id);
    const [latest] = partVersions(rows, entry);
    if (latest.previousVersionId === id) {
      verifyManufacturingArchive(latest);
      return summary(latest);
    }
    if (latest.id !== id) throw conflict('CAD_ARCHIVE_SUPERSEDED', '请从最新版本升版。');
    verifyManufacturingArchive(entry);
    const { taskId: _taskId, publishedAt: _publishedAt, publication: _publication, updatedAt: _updatedAt, ...source } = entry;
    const next = { ...source, payload: structuredClone(entry.payload), id: newId('CAD'), previousVersionId: id,
      owner: user.person.name, version: nextVersion(archives, entry), status: 'saved', createdAt: localTime() };
    archives.unshift(next);
    return summary(next);
  }
  if (method === 'DELETE' && id && !action) {
    requireCadResultSave(user);
    const entry = requiredRow(rows, 'id', id);
    if (archiveInUse(db, entry)) {
      throw conflict('CAD_ARCHIVE_IN_USE', '已发布或被工艺任务引用的档案无法删除。');
    }
    // Retain the sequence number so future saves cannot reuse a deleted version.
    const { ownerId, jobId, lineageId, partNumber, version } = entry;
    archives[archives.indexOf(entry)] = { id, ownerId, jobId, lineageId, partNumber, version, deletedAt: localTime() };
    return { id };
  }
  if (method !== 'POST' || !id || action !== 'publish') {
    throw new LocalApiError(405, 'METHOD_NOT_ALLOWED', '该接口不支持此操作。');
  }
  if (!canPublishCadResult(user.allowedActions)) requireAction(user, CAD_RESULT_PUBLISH);
  const entry = requiredRow(rows, 'id', id);
  verifyManufacturingArchive(entry);
  if (entry.taskId) return { taskId: entry.taskId, analysisResultId: entry.id };
  const metrics = cadPublicationMetrics(entry.payload);
  const decision = cadPublicationDecision(metrics);
  if (decision.mode === 'blocked') throw conflict(decision.code, decision.reason);
  if (decision.mode === 'forced' && data?.forcePublish !== true) {
    throw conflict('CAD_FORCE_PUBLISH_REQUIRED', '必核制造要求尚未全部完成，请选择强制发布并创建任务。');
  }

  const file = { fileId: newId('F'), name: entry.fileName, ownerId: user.person.id, analysisResultId: entry.id };
  const task = taskRequest(db, ['tasks'], 'POST', data, user, undefined, entry, file);
  (db.files ??= []).push(file);
  Object.assign(entry, { status: 'published', taskId: task.taskId, publishedAt: localTime(),
    publication: { mode: decision.mode, ...metrics, publishedBy: user.person.id } });
  return { ...task, analysisResultId: entry.id };
}
