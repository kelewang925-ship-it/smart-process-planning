import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { LocalApiError, localTime } from '../demoTransport.js';
import { jsonSha256 } from './manufacturingModel.js';
import { matchResources } from '../localResources.js';
import { issueText } from '../issueText.js';

const reject = (code, message) => new LocalApiError(409, code, message);
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 300;
const requiredCategories = method => method === 'INSPECT' ? ['MG'] : ['HEAT', 'SURFACE'].includes(method) ? ['EQ'] : ['EQ', 'CT', 'FX'];
const isPhysical = row => row?.recordLevel === 'asset' && row.reviewStatus === 'approved' && row.availabilityStatus === 'available';

function approvedAssets(input, checkpoint, liveResources) {
  const assets = input.catalogVersions.resources?.snapshot ?? [];
  return (checkpoint?.resources?.refs ?? []).filter(ref => {
    if (!assets.some(asset => asset.id === ref.id && (asset.version ?? 1) === ref.version && asset.categoryCode === ref.categoryCode && isPhysical(asset))) return false;
    return !liveResources || liveResources.some(asset => asset.id === ref.id && (asset.version ?? 1) === ref.version && isPhysical(asset));
  });
}

function resourceRequirements(input, checkpoint, operation) {
  const features = input.facts?.features ?? [];
  const requirements = input.facts?.requirements ?? [];
  const [stockDiameter, stockLength] = input.blank?.dimensionsMm ?? [];
  const targets = checkpoint?.steps?.length ? checkpoint.steps : [{ featureId: null }];
  const query = (categoryCode, step, requirementIds, specification) => ({
    categoryCode, methodCode: operation.method, materialCode: input.material?.grade ?? undefined,
    featureCode: features.find(row => row.id === step.featureId)?.code ?? undefined, requirementIds,
    specification: Object.fromEntries(Object.entries(specification).filter(([, value]) => Number.isFinite(value))),
    availabilityStatus: 'available',
  });
  if (operation.method === 'INSPECT') {
    return targets.flatMap(step => {
      const related = requirements.filter(requirement => operation.requirementIds?.includes(requirement.id)
        && (!step.featureId || requirement.featureIds.includes(step.featureId) || !requirement.featureIds.length));
      const feature = features.find(row => row.id === step.featureId);
      return related.length ? related.map(row => query('MG', step, [row.id], {
        rangeMm: row.kind === 'dimensional_size' && row.normalizedValue.unit === 'mm'
          ? row.normalizedValue.nominalValue ?? row.normalizedValue.upperLimit : undefined,
      })) : [query('MG', step, [], { rangeMm: feature?.parameters?.diameterMm })];
    });
  }
  return targets.flatMap(step => {
    const requirementsForStep = requirements.filter(row => row.featureIds.includes(step.featureId) &&
      !['material', 'datum'].includes(row.kind)).map(row => row.id);
    const target = step.target ?? {};
    return requiredCategories(operation.method).map(category => query(category, step, requirementsForStep, ({
      EQ: { maxMachiningDiameterMm: stockDiameter, maxMachiningLengthMm: stockLength },
      FX: { clampDiameterMm: stockDiameter, workpieceLengthMm: stockLength },
      CT: operation.method === 'DRILL' ? { diameterMm: target.diameterMm, maxHoleDepthMm: target.depthMm } : {},
    })[category] ?? {}));
  });
}

function approvedResourceGroups(input, checkpoint, operation, liveResources) {
  const assets = approvedAssets(input, checkpoint, liveResources);
  if (!assets.length) return [[]];
  const frozen = input.catalogVersions.resources.snapshot;
  return resourceRequirements(input, checkpoint, operation).map(query => {
    const candidateIds = assets.filter(row => row.categoryCode === query.categoryCode).map(row => row.id);
    if (!candidateIds.length) return [];
    const matches = resources => matchResources({ resources }, { ...query, resourceIds: candidateIds })
      .filter(row => row.status === 'matched').map(row => row.id);
    const validAtFreeze = matches(frozen);
    return liveResources ? matches(liveResources).filter(id => validAtFreeze.includes(id)) : validAtFreeze;
  });
}

export function releaseIssues(run, input, policy, liveResources) {
  if (input.planningSource) return [{ code: 'DEVELOPMENT_ONLY', message: '开发输入不能发布为正式工艺。' }];
  const codes = [...input.validation.finalBlockingIssues];
  if (!policy?.targetId || typeof policy.approvalKey !== 'string' || Buffer.byteLength(policy.approvalKey) < 32) codes.push('RELEASE_CONFIGURATION_REQUIRED');
  if (['knowledge', 'rules', 'resources'].some(kind => {
    const catalog = input.catalogVersions[kind];
    return !catalog?.snapshot?.length || catalog.sha256 !== jsonSha256(catalog.snapshot);
  })) codes.push('CATALOG_UNVERIFIED');
  if (!run.report || run.report.blockerCount || run.report.issues?.length || !run.route.confirmedBy || run.inputSha256 !== input.sha256) codes.push('FORMAL_REPORT_REQUIRED');
  if (run.route.operations.some(operation => {
    const checkpoint = run.checkpoints.find(entry => entry.operationId === operation.id);
    return checkpoint?.geometry.status !== 'READY' || !checkpoint.geometry.hashes?.step || !checkpoint.geometry.hashes?.drawing;
  })) codes.push('GEOMETRY_VALIDATION_REQUIRED');
  if (run.route.operations.some(operation => {
    const checkpoint = run.checkpoints.find(entry => entry.operationId === operation.id);
    return approvedResourceGroups(input, checkpoint, operation, liveResources).some(group => !group.length);
  })) codes.push('RESOURCE_CONFIRMATION_REQUIRED');
  return [...new Set(codes)].map(code => ({ code, message: issueText(code, '有一项正式工艺校验未通过。请查看依据与诊断。') }));
}

function signedProof(token, policy, now, invalid) {
  if (typeof token !== 'string' || token.length > 32000 || !/^[\w-]+\.[\w-]{43}$/u.test(token)) throw invalid();
  const [encoded, provided] = token.split('.');
  const actual = Buffer.from(provided, 'base64url');
  const expected = createHmac('sha256', policy.approvalKey).update(encoded).digest();
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();
  let proof;
  try { proof = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); }
  catch { throw invalid(); }
  if (!proof || !Number.isFinite(Date.parse(proof.expiresAt)) || Date.parse(proof.expiresAt) <= now.getTime()
    || proof.targetId !== policy.targetId) throw invalid();
  return proof;
}

export function verifyReleaseApproval(token, run, input, policy, actor, now = new Date(), liveResources) {
  const issues = releaseIssues(run, input, policy, liveResources);
  if (issues.length) throw reject('FINAL_PLANNING_BLOCKED', issues.map(issue => issue.message).join(' / '));
  const invalid = () => reject('INVALID_RELEASE_APPROVAL', '正式审批凭据无效、过期或与当前工艺员及报告不一致。');
  const approval = signedProof(token, policy, now, invalid);
  if (approval.action !== 'APPROVE' || approval.actorId !== actor || !text(approval.approvalId) || !text(approval.reviewedBy)
    || !text(approval.evidenceRef) || approval.inputSha256 !== input.sha256
    || approval.routeRevisionId !== run.route.id || approval.reportId !== run.report.id) throw invalid();
  const selections = approval.selections;
  if (!selections || typeof selections !== 'object' || Array.isArray(selections) || Object.keys(selections).length !== run.route.operations.length
    || run.route.operations.some(operation => {
      const ids = selections[operation.id];
      const checkpoint = run.checkpoints.find(entry => entry.operationId === operation.id);
      const candidates = approvedAssets(input, checkpoint, liveResources);
      return !Array.isArray(ids) || ids.length !== new Set(ids).size || ids.some(id => !candidates.some(row => row.id === id))
        || approvedResourceGroups(input, checkpoint, operation, liveResources).some(group => !group.some(id => ids.includes(id)));
    })) throw reject('INVALID_RELEASE_RESOURCES', '审批中的资源选择未覆盖工序要求或与已核验的实体不一致。');
  return { approvalId: approval.approvalId, reviewedBy: approval.reviewedBy, evidenceRef: approval.evidenceRef,
    expiresAt: approval.expiresAt, targetId: approval.targetId, selections, approvalSha256: jsonSha256(token) };
}

export function verifyDeliveryAuthorization(token, snapshot, policy, actor, now = new Date(), action = 'DELIVER') {
  const invalid = () => reject('INVALID_DELIVERY_AUTHORIZATION', '请输入发布系统签发、与当前操作、人员和快照一致的凭据。');
  if (!policy?.approvalKey) throw invalid();
  const proof = signedProof(token, policy, now, invalid);
  if (proof.action !== action || proof.actorId !== actor || proof.snapshotId !== snapshot.id
    || proof.reportId !== snapshot.reportId || proof.inputSha256 !== snapshot.inputSha256 || !text(proof.authorizationId)) throw invalid();
  return { actor, authorizationId: proof.authorizationId };
}

export function createReleasePublisher(config = {}, send = fetch) {
  const { targetId, approvalKey, url, token } = config;
  if (!text(targetId) || typeof approvalKey !== 'string' || Buffer.byteLength(approvalKey) < 32 || !url || !token) return null;
  let target;
  try { target = new URL(url); }
  catch { return null; }
  if (target.protocol !== 'https:' || target.username || target.password || target.hash) return null;
  return { policy: { targetId, approvalKey }, async send(payload, idempotencyKey) {
    const response = await send(target, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload) });
    if (!response.ok) throw reject('DELIVERY_REJECTED', `正式下发目标返回 HTTP ${response.status}。`);
    const receipt = await response.json();
    if (receipt.snapshotId !== payload.snapshot.id || !text(receipt.receiptId)) throw reject('INVALID_DELIVERY_RECEIPT', '下发目标未返回与正式快照一致的回执。');
    return receipt.receiptId;
  } };
}

export function prepareReleaseDelivery(details, input, policy, liveResources, snapshotId, token, actor, now = Date.now()) {
  if (input.planningSource) throw reject('DEVELOPMENT_ONLY', '开发输入不能下发。');
  const run = details.inference;
  const snapshot = run?.snapshot;
  if (snapshot?.purpose !== 'FORMAL' || snapshot.id !== snapshotId || snapshot.inputSha256 !== input.sha256) {
    throw reject('FINAL_PLANNING_BLOCKED', '请确认同一个有效的正式工艺快照后再下发。');
  }
  const authorization = verifyDeliveryAuthorization(token, snapshot, policy, actor, new Date(now));
  const current = details.deliveries?.find(row => row.snapshotId === snapshot.id);
  if (current?.status === 'SENT') return { attempt: current };
  if (current?.status === 'SENDING' && current.leaseUntil > now) throw reject('DELIVERY_IN_PROGRESS', '该快照正在下发，请稍后查看回执。');
  const issues = releaseIssues(run, input, policy, liveResources);
  if (issues.length || snapshot.approval.targetId !== policy?.targetId
    || run.route.operations.some(operation => {
      const checkpoint = run.checkpoints.find(row => row.operationId === operation.id);
      const selected = snapshot.approval.selections[operation.id];
      return selected.some(id => !approvedAssets(input, checkpoint, liveResources).some(asset => asset.id === id))
        || approvedResourceGroups(input, checkpoint, operation, liveResources).some(group => !group.some(id => selected.includes(id)));
    })) {
    throw reject('FINAL_PLANNING_BLOCKED', '下发条件已变化，请重新核对已选资源、审批有效期和正式发布目标。');
  }
  const next = { snapshotId: snapshot.id, idempotencyKey: `process-${snapshot.id}`,
    status: 'SENDING', attempts: (current?.attempts ?? 0) + 1, at: localTime(), ...authorization, lease: randomUUID(), leaseUntil: now + 60000 };
  details.deliveries = [...(details.deliveries ?? []).filter(row => row.snapshotId !== snapshot.id), next];
  details.deliveryStatus = next.status;
  return { attempt: next, run };
}

export function finishReleaseDelivery(details, snapshotId, lease, outcome) {
  const attempt = details.deliveries?.find(row => row.snapshotId === snapshotId);
  if (attempt?.status !== 'SENDING' || attempt.lease !== lease) throw reject('STALE_DELIVERY', '下发执行版本已变化。');
  delete attempt.lease;
  delete attempt.leaseUntil;
  Object.assign(attempt, outcome.receipt ? { status: 'SENT', receipt: outcome.receipt } : { status: 'FAILED', error: outcome.error });
  attempt.completedAt = localTime();
  if (details.inference?.snapshot?.id === snapshotId) details.deliveryStatus = attempt.status;
  return attempt;
}

export function publicDelivery(attempt) {
  if (!attempt) return null;
  const { lease: LEASE, leaseUntil: LEASE_UNTIL, ...output } = attempt;
  return output;
}
