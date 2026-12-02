import { ringCode } from './featureDefinitions.js';

const dimensions = ['widthMm', 'bottomLengthMm', 'bottomDiameterMm', 'leftDepthMm', 'rightDepthMm'];
const coreRoles = ['bottom', 'leftWall', 'rightWall'];
const matchingToleranceMm = 0.001;
const number = value => Number(value.toFixed(4));

export function isSimilarGrooveQuestion(question, selectedType) {
  return !/添加|纳入|保存|重新解析|重解析|生成|为什么|为何|怎么|如何/.test(question)
    && (/槽/.test(question) || ['groove', 'ring_groove'].includes(selectedType))
    && /(?:匹配|查找|找出|找一下|找找|找|高亮).*(?:相同|一样|同尺寸|相似)/.test(question);
}

export function ringGrooveCoreFaces(row) {
  return coreRoles.flatMap(key => row.faceRoles[key]);
}

export function verifiedRingGrooves(result) {
  const known = new Set(result.geometry.filter(face => face.meshKey && face.triangleCount > 0).map(face => face.id));
  return [
    ...result.features.filter(row => row.type === 'ring_groove'),
    ...(result.manufacturingPlan?.skipped ?? []).filter(row => row.decision === 'threshold' && row.definition?.code === ringCode),
  ].flatMap(row => {
    if (!coreRoles.every(key => row.faceRoles?.[key]?.length)
      || ![...dimensions, 'startMm', 'endMm'].every(key => Number.isFinite(row.parameters?.[key]))) return [];
    const faceIds = [...new Set(Object.values(row.faceRoles).flat())];
    return faceIds.every(id => known.has(id)) ? [{ ...row, faceIds }] : [];
  });
}

export function similarGrooveResult(job, selection) {
  const groups = verifiedRingGrooves(job.result);
  const selected = new Set(selection);
  const related = groups.filter(row => row.faceIds.some(id => selected.has(id)));
  const hasBottom = related.filter(row => row.faceRoles.bottom.every(id => selected.has(id)));
  const seeds = hasBottom.length ? hasBottom : related;
  if (seeds.length !== 1) return { answer: '请在模型里选中一个可定位的外圆凹槽，或选中它的槽底，再匹配相同凹槽。' };
  const [seed] = seeds;
  const matches = groups.filter(row => row !== seed && dimensions.every(key => Math.abs(row.parameters[key] - seed.parameters[key]) <= matchingToleranceMm)
    && coreRoles.every(key => row.faceRoles[key].length === seed.faceRoles[key].length));
  if (!matches.length) return { answer: 'OCCT 未找到与所选凹槽的槽宽、槽底长度、底径和两侧槽深一致的候选。' };
  const { widthMm, bottomDiameterMm, leftDepthMm, rightDepthMm } = seed.parameters;
  const locations = matches.map(({ parameters }) => `${number(parameters.startMm)}–${number(parameters.endMm)} mm`).join('、');
  const incomplete = matches.some(row => row.decision === 'threshold' && !Object.hasOwn(row.faceRoles, 'transition'));
  const answer = `OCCT 找到 ${matches.length} 处同尺寸凹槽，轴向位置为 ${locations}。槽宽 ${number(widthMm)} mm，槽底直径 ⌀${number(bottomDiameterMm)} mm，两侧槽深 ${number(leftDepthMm)} / ${number(rightDepthMm)} mm。`
    + (incomplete ? '\n\n旧解析记录仅保存了通过验证的槽底和两侧槽壁，本次高亮这三组面。重新解析可补齐过渡圆角。' : '');
  return { answer, operation: { name: 'highlight_similar_grooves', featureCount: matches.length,
    faceIds: [...new Set(matches.flatMap(row => row.faceIds))], focus: true, jobId: job.jobId, revision: job.review?.revision ?? 0 } };
}
