const reviewIssueCodes = new Set([
  'REQUIREMENT_PENDING', 'REQUIREMENT_CONFLICT', 'REQUIREMENT_UNMAPPED',
  'REQUIREMENT_UNSTRUCTURED', 'DATUM_REFERENCE_UNRESOLVED',
]);
const minimumForcedArea = 0.7;
export const canDeferForForcedTrial = code => reviewIssueCodes.has(code) || code === 'LOW_FACE_COVERAGE';

export function cadPublicationMetrics(payload) {
  const model = payload?.manufacturingModel;
  if (payload?.schemaVersion !== 2 || model?.schemaVersion !== 2) return null;
  const issues = model.validation.blockingIssues;
  const blockers = new Set(issues.filter(issue => issue.ref).map(issue => issue.ref));
  const required = model.requirements.filter(row => row.required);
  const completed = required.filter(row => !blockers.has(row.id)
    && ['confirmed', 'not_applicable'].includes(row.confirmationStatus)).length;
  const { areaMm2, coveredAreaMm2 } = model.coverage;
  const completeArea = payload.geometry?.length && payload.geometry.length === model.coverage.faceCount
    && payload.geometry.every(row => Number.isFinite(row.areaMm2) && row.areaMm2 >= 0);
  const areaCoverage = completeArea && Number.isFinite(areaMm2) && areaMm2 > 0
    && Number.isFinite(coveredAreaMm2) && coveredAreaMm2 >= 0 && coveredAreaMm2 <= areaMm2
    ? coveredAreaMm2 / areaMm2 : null;
  return {
    requirements: { completed, total: required.length },
    areaCoverage,
    blockingIssueCount: issues.length,
    otherBlockingIssueCount: issues.filter(issue => !canDeferForForcedTrial(issue.code)).length,
  };
}

export function cadPublicationDecision(metrics) {
  const blocked = (code, reason) => ({ mode: 'blocked', code, reason });
  if (!metrics) return blocked('CAD_LEGACY_REVIEW_REQUIRED', '历史档案需在原解析作业复核并保存新版。');
  const { requirements: { completed, total }, areaCoverage, otherBlockingIssueCount } = metrics;
  if (completed * 2 < total) return blocked('CAD_PUBLISH_REVIEW_TOO_LOW', '必核制造要求完成率低于 50%，暂不可发布。');
  if (otherBlockingIssueCount) return blocked('CAD_MODEL_BLOCKED', `还有 ${otherBlockingIssueCount} 项其他制造数据阻断，请核对档案校验详情。`);
  if (completed === total) return { mode: 'normal' };
  if (areaCoverage == null) return blocked('CAD_PUBLISH_COVERAGE_UNKNOWN', '缺少完整的面积覆盖率，暂不可强制发布。');
  if (areaCoverage < minimumForcedArea) return blocked('CAD_PUBLISH_COVERAGE_TOO_LOW', '面积加权覆盖率低于 70%，暂不可强制发布。');
  return { mode: 'forced' };
}

const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
export function publicationPercent(value, threshold) {
  if (!Number.isFinite(value)) return '—';
  return value < threshold && Math.round(value * 1000) >= threshold * 1000 ? `<${percent.format(threshold)}` : percent.format(value);
}

export function requirementCompletionText({ completed, total }) {
  const value = total ? completed / total : 1;
  return publicationPercent(value, value < 0.5 ? 0.5 : 1);
}
