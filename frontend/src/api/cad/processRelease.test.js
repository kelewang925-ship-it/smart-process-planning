// @vitest-environment node
import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { jsonSha256 } from './manufacturingModel.js';
import { createReleasePublisher, finishReleaseDelivery, prepareReleaseDelivery, releaseIssues, verifyReleaseApproval } from './processRelease.js';
import { changeInference } from './processInference.js';

const key = '12345678901234567890123456789012';
const policy = { targetId: 'erp-production', approvalKey: key };
const at = new Date('2026-12-05T00:00:00Z');
const freeze = snapshot => ({ snapshot, sha256: jsonSha256(snapshot) });

function fixture() {
  const resources = ['EQ', 'CT', 'FX', 'MG'].map((categoryCode, index) => ({ id: `R${index}`, categoryCode,
    typeCode: ['EQ-CNC-LATHE', 'CT-TURNING', 'FX-CHUCK', 'MG-MICROMETER'][index], version: 1, recordLevel: 'asset',
    availabilityStatus: 'available', reviewStatus: 'approved', attributes: categoryCode === 'MG' ? {
      calibrationDueDate: '2099-01-01', calibrationStatus: 'valid', calibrationCertificate: 'fixture',
    } : {}, verifiedCapabilities: [{ sourceRef: 'fixture-evidence', result: 'matched', methodCodes: ['TURN', 'INSPECT'],
      specification: ({ EQ: { maxMachiningDiameterMm: 50, maxMachiningLengthMm: 150 },
        FX: { clampDiameterMm: { min: 30, max: 60 }, workpieceLengthMm: { min: 50, max: 170 } } })[categoryCode] ?? {} }] }));
  const input = { inputId: 'input', sha256: 'input-hash', blank: { dimensionsMm: [40, 100] }, validation: { finalBlockingIssues: [] }, catalogVersions: {
    knowledge: freeze([{ id: 'K' }]), rules: freeze([{ id: 'R' }]), resources: freeze(resources),
  } };
  const run = { status: 'WAITING_FINAL_REVIEW', inputSha256: input.sha256, report: { id: 'report', blockerCount: 0 },
    route: { id: 'confirmed', confirmedBy: 'planner', operations: [{ id: 'OP1', method: 'TURN' }, { id: 'OP2', method: 'INSPECT' }] },
    checkpoints: [{ operationId: 'OP1', geometry: { status: 'READY', hashes: { step: 's1', drawing: 'd1' } }, resources: { refs: resources.slice(0, 3) } },
      { operationId: 'OP2', geometry: { status: 'READY', hashes: { step: 's2', drawing: 'd2' } }, resources: { refs: resources.slice(3) } }] };
  const approval = { action: 'APPROVE', actorId: 'planner', approvalId: 'approval-01', reviewedBy: 'quality-reviewer', targetId: policy.targetId,
    expiresAt: '2026-12-06T00:00:00Z', inputSha256: input.sha256, routeRevisionId: run.route.id, reportId: run.report.id,
    evidenceRef: 'inspection-plan-v1', selections: { OP1: ['R0', 'R1', 'R2'], OP2: ['R3'] } };
  return { run, input, approval };
}

function sign(value) {
  const encoded = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encoded}.${createHmac('sha256', key).update(encoded).digest('base64url')}`;
}

test('accepts an independently signed approval only for the exact ready report and approved physical assets', () => {
  const { run, input, approval } = fixture();
  expect(releaseIssues(run, input, policy)).toEqual([]);
  expect(verifyReleaseApproval(sign(approval), run, input, policy, 'planner', at)).toMatchObject({ approvalId: 'approval-01', selections: approval.selections });
  expect(() => verifyReleaseApproval(sign({ ...approval, reportId: 'old' }), run, input, policy, 'planner', at))
    .toThrow(expect.objectContaining({ code: 'INVALID_RELEASE_APPROVAL' }));
  expect(() => verifyReleaseApproval(sign({ ...approval, selections: { ...approval.selections, OP2: ['R0'] } }), run, input, policy, 'planner', at))
    .toThrow(expect.objectContaining({ code: 'INVALID_RELEASE_RESOURCES' }));
});

test('blocks production when configuration, catalog integrity, geometry, or physical resource coverage is absent', () => {
  const { run, input } = fixture();
  input.catalogVersions.knowledge.snapshot.push({ id: 'not-in-the-freeze' });
  run.checkpoints[0].geometry.status = 'PENDING';
  run.checkpoints[1].resources.refs = [];
  expect(releaseIssues(run, input, null).map(row => row.code)).toEqual(expect.arrayContaining([
    'RELEASE_CONFIGURATION_REQUIRED', 'CATALOG_UNVERIFIED', 'GEOMETRY_VALIDATION_REQUIRED', 'RESOURCE_CONFIRMATION_REQUIRED',
  ]));
});

test('detects expired inspection calibration and inadequate machine envelope before sending', () => {
  const { run, input } = fixture();
  const currentAssets = structuredClone(input.catalogVersions.resources.snapshot);
  currentAssets.at(-1).attributes.calibrationDueDate = '2000-01-01';
  expect(releaseIssues(run, input, policy, currentAssets).map(row => row.code)).toContain('RESOURCE_CONFIRMATION_REQUIRED');
  input.blank.dimensionsMm = [51, 100];
  expect(releaseIssues(run, input, policy).map(row => row.code)).toContain('RESOURCE_CONFIRMATION_REQUIRED');
});

test('locks the approved snapshot, records an independent release receipt, and reuses the same key after failure', async () => {
  const { run, input, approval } = fixture();
  approval.expiresAt = new Date(Date.now() + 3600000).toISOString();
  const locked = changeInference(run, input, 'finalize', { purpose: 'FORMAL', reportId: run.report.id,
    approvalToken: sign(approval) }, 'planner', undefined, policy);
  expect(locked.snapshot.purpose).toBe('FORMAL');
  expect(locked.snapshot.approval).not.toHaveProperty('approvalToken');
  const details = { inference: locked };
  const authorization = sign({ action: 'DELIVER', targetId: policy.targetId, authorizationId: 'send-01', actorId: 'planner',
    snapshotId: locked.snapshot.id, inputSha256: input.sha256, reportId: locked.snapshot.reportId, expiresAt: approval.expiresAt });
  expect(() => prepareReleaseDelivery(details, input, policy, undefined, locked.snapshot.id, undefined, 'planner'))
    .toThrow(expect.objectContaining({ code: 'INVALID_DELIVERY_AUTHORIZATION' }));
  const start = () => prepareReleaseDelivery(details, input, policy, undefined, locked.snapshot.id, authorization, 'planner');
  const first = start();
  expect(() => start()).toThrow(expect.objectContaining({ code: 'DELIVERY_IN_PROGRESS' }));
  finishReleaseDelivery(details, locked.snapshot.id, first.attempt.lease, { error: 'temporary failure' });
  const retry = start();
  expect(retry.attempt.idempotencyKey).toBe(first.attempt.idempotencyKey);
  const publisher = createReleasePublisher({ ...policy, url: 'https://process.example.test/release', token: 'test-token' }, async (url, options) => {
    expect(url.host).toBe('process.example.test');
    expect(options.headers['Idempotency-Key']).toBe(first.attempt.idempotencyKey);
    expect(JSON.parse(options.body).snapshot.id).toBe(locked.snapshot.id);
    return Response.json({ snapshotId: locked.snapshot.id, receiptId: 'R-001' });
  });
  const receipt = await publisher.send({ snapshot: locked.snapshot }, retry.attempt.idempotencyKey);
  finishReleaseDelivery(details, locked.snapshot.id, retry.attempt.lease, { receipt });
  expect(start()).toMatchObject({ attempt: { status: 'SENT', receipt: 'R-001', attempts: 2 } });
  expect(start()).not.toHaveProperty('run');
});
