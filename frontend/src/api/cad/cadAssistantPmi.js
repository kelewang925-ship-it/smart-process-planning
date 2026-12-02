import { catiaPmiValue, exactStepPmiFaceIds, stepPmiKind } from '../../features/cad-analysis/stepPmiSummary.js';
import { mentionedCadFaceIds } from './cadAssistant.js';
import { manufacturingRequirements, requirementLabels } from './cadRequirements.js';

export const isCadPmiQuestion = question => /\bPMI\b|公差|粗糙度|形位|配合等级|上下偏差|制造要求|(?<![A-Za-z])R[az](?![A-Za-z])/i.test(question);

function nativeValue(row) {
  const { dimension, geometricTolerance, datum, surfaceTexture } = row;
  if (dimension) {
    const { nominalValue, lowerDeviation, upperDeviation, lowerLimit, upperLimit, unit } = dimension;
    const values = [nominalValue, lowerDeviation, upperDeviation, lowerLimit, upperLimit];
    if (!values.some(Number.isFinite)) return null;
    const nominal = nominalValue ?? [lowerLimit ?? '—', upperLimit ?? '—'].join(' ～ ');
    const deviations = [lowerDeviation, upperDeviation].some(Number.isFinite)
      ? `（下偏差 ${lowerDeviation ?? '—'} / 上偏差 ${upperDeviation ?? '—'}）` : '';
    return `${nominal}${deviations}${unit ? ` ${unit}` : ''}`;
  }
  if (Number.isFinite(geometricTolerance?.value)) {
    return [geometricTolerance.value, geometricTolerance.unit,
      ...(geometricTolerance.datumSystem ?? []).map(item => item.label)].filter(value => value != null).join(' ');
  }
  if (Number.isFinite(surfaceTexture?.value)) {
    return [surfaceTexture.parameter, surfaceTexture.value, surfaceTexture.unit].filter(value => value != null).join(' ');
  }
  return datum?.label ?? null;
}

export function cadPmiReply(job, { facts, featureMap, geometry }, question) {
  const { result, review, recognitionFolder } = job;
  const explicitFeature = /(?<![\w-])[FM]\d{2,}\b/i.exec(question)?.[0].toUpperCase();
  const feature = explicitFeature ? featureMap.get(explicitFeature) : facts.selectedFeature;
  const mentionedFaces = mentionedCadFaceIds(question).slice(0, 30);
  const modelScope = !explicitFeature && !mentionedFaces.length && /整件|整个零件|当前零件|全件|整根|全部.*(?:PMI|标注)/i.test(question);
  const selectedFaces = mentionedFaces.length ? mentionedFaces.filter(id => geometry.has(id)) : facts.selection;
  const faceIds = new Set(modelScope ? [] : explicitFeature ? feature?.faceIds : selectedFaces.length ? selectedFaces : feature?.faceIds);
  const reply = { source: 'LOCAL_PMI', jobId: job.jobId, revision: review?.revision ?? 0, pmiEvidence: [] };
  if (explicitFeature && !feature) return { ...reply, answer: '当前作业找不到指定特征。请选择要核对的加工特征或模型面。' };
  if (mentionedFaces.length && !selectedFaces.length) return { ...reply, answer: '当前作业找不到指定面号，无法核对关联标注。' };
  const rows = result.pmi?.annotations ?? [];
  const audits = manufacturingRequirements(result, review, recognitionFolder, job.jobId);
  const auditById = new Map(audits.map(row => [row.id, row]));
  const names = new Map();
  for (const row of rows) {
    const name = row.presentation?.name ?? row.semanticName;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const matches = ids => !faceIds.size || ids.some(id => faceIds.has(id));
  const evidence = rows.flatMap(row => {
    const ids = exactStepPmiFaceIds(row);
    if (!matches(ids)) return [];
    const audit = auditById.get(row.annotationId);
    const name = row.presentation?.name ?? row.semanticName;
    const kind = stepPmiKind(row);
    const native = nativeValue(row);
    const catia = !native && names.get(name) === 1 ? catiaPmiValue(row, kind, recognitionFolder?.pmi) : null;
    const confirmed = audit?.status === 'confirmed' ? audit.value : null;
    const faceRoles = Object.entries(modelScope ? {} : feature?.faceRoles ?? {}).flatMap(([role, faces]) =>
      Array.isArray(faces) && faces.some(id => ids.includes(id) && faceIds.has(id)) ? [role] : []);
    const uncertainMapping = row.references.some(ref => ref.mappingStatus !== 'exact' || ref.geometryType === 'edge');
    return [{ id: row.annotationId, name: name ?? requirementLabels[kind], kind, faceIds: ids, faceRoles,
      status: audit?.status ?? 'pending', hasGraphic: Boolean(row.presentation?.polylines?.length),
      value: confirmed ?? native ?? catia, valueSource: confirmed ? '人工确认' : native ? 'STEP 原生语义' : catia ? '同作业 CATIA 辅助数据' : null,
      crossFace: faceIds.size > 0 && ids.some(id => !faceIds.has(id)), uncertainMapping }];
  });
  for (const row of audits) {
    if (row.source === 'STEP' || !matches(row.faceIds)) continue;
    const confirmed = row.status === 'confirmed' ? row.value : null;
    if (!confirmed && !row.enteredValue) continue;
    evidence.push({ id: row.id, name: row.name, kind: row.kind, faceIds: row.faceIds, status: row.status,
      value: confirmed ?? row.enteredValue, valueSource: confirmed ? '人工确认' : '人工补录待核' });
  }
  const caption = faceIds.size ? '当前选择' : '整件模型';
  if (!evidence.length) return { ...reply, answer: `${caption}没有查到可关联的 PMI 或人工记录。可在「STEP PMI」查看整件标注及引用。` };
  const unresolved = evidence.filter(row => !row.value && row.status !== 'not_applicable').length;
  const limit = 30;
  return { ...reply, pmiEvidence: evidence.slice(0, limit), answer: `${caption}查到 ${evidence.length} 条 PMI 或人工记录。`
    + (unresolved ? `其中 ${unresolved} 条未提取数值。可打开原始图形核对，按标注和面引用录入制造要求。` : '证据卡列出了数值来源及核对状态。')
    + (evidence.length > limit ? `本次显示前 ${limit} 条，选中加工特征或模型面可缩小范围。` : '') };
}
