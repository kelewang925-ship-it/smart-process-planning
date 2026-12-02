#!/usr/bin/env node
import { isId, readBusiness, runTool } from '../lib/smart-process-tools/http.mjs';

await runTool(async ({ jobId, faceIds }) => {
  if (!isId(jobId) || jobId === 'current' || !Array.isArray(faceIds) || !faceIds.length || faceIds.length > 30 || !faceIds.every(isId)) {
    throw new Error('请传入当前解析作业 ID 和 1 至 30 个面号。');
  }
  const job = await readBusiness(`/cad-analysis/jobs/${encodeURIComponent(jobId)}`);
  const { result, review } = job;
  if (!result) throw new Error('解析作业尚无结果。');
  const selected = new Set(faceIds);
  const faces = result.geometry.filter(row => selected.has(row.id)).map(({ id, kind, areaMm2, pairedFaceId }) => ({ id, kind, areaMm2, pairedFaceId }));
  const originalIds = new Set(result.features.map(row => row.id));
  const included = Array.isArray(review?.manufacturingIds) ? new Set(review.manufacturingIds) : null;
  const features = (review?.features ?? result.features)
    .filter(row => row.faceIds.some(id => selected.has(id)))
    .filter(row => !included || !originalIds.has(row.id) || !row.definition?.code || included.has(row.id))
    .map(({ id, type, name, status, scope, source, faceIds, faceRoles }) => ({ id, type, name, status, scope, source, faceIds, faceRoles }));
  const pmi = (result.pmi?.annotations ?? []).flatMap(row => {
    const references = (row.references ?? []).filter(ref => ref.mappingStatus === 'exact' && ref.faceIds.some(id => selected.has(id)));
    if (!references.length) return [];
    return [{ id: row.annotationId, label: row.semanticName ?? row.presentation?.name, status: row.parseStatus, references,
      dimension: row.dimension, geometricTolerance: row.geometricTolerance, surfaceTexture: row.surfaceTexture, datum: row.datum,
      hasGraphic: Boolean(row.presentation?.polylines?.length) }];
  });
  return { jobId: job.jobId, reviewRevision: review?.revision ?? 0, faces,
    missingFaceIds: [...selected].filter(id => !faces.some(row => row.id === id)), features, pmi };
});
