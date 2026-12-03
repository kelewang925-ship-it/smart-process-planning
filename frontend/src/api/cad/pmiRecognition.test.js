// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { buildCadSnapshot, reviewManufacturingRequirement } from './cadResultSnapshot.js';
import { automaticPmiRows, pmiAgentConfig, recognizePmiEvidence } from './pmiRecognition.js';

const annotationId = 'PMI:#7';
const stepSha256 = 'a'.repeat(64);
const job = { jobId: 'job-1', inputKind: 'STEP', fileName: 'sample.stp', stepSha256 };
const row = { annotationId, annotationType: 'graphic', parseStatus: 'graphic_only', representationTypes: ['graphic'],
  references: [{ mappingStatus: 'exact', faceIds: ['F1'] }], presentation: { sourceCategory: 'surface roughness' } };
const feature = { id: 'M1', scope: 'part', name: '环槽', status: 'confirmed', faceIds: ['F1'] };
const user = { person: { id: 'U1', name: '核对人' } };
const review = { revision: 0, features: [feature], ignored: [] };
const config = { id: 'pmi-config', definitionId: 'pmi-platform', connection: {}, version: '1' };
const reportFor = (...texts) => ({ stepSha256, ocrStatus: 'completed', rows: [{ annotationId, category: 'surface roughness', texts }] });
const line = (id, text, fields) => ({ id, text, source: 'ocr',
  matches: [{ pmiCode: 'PMI11', ruleId: 'roughness', ruleVersion: '1', fields }] });
const gatewayReply = response => ({ ready: true, execute: vi.fn(async function* () {
  yield { type: 'final', text: JSON.stringify(response) };
}) });

it('prioritizes linked graphical rows for automatic recognition and skips complete native semantics', () => {
  const native = { ...row, annotationId: 'native', parseStatus: 'parsed',
    surfaceTexture: { parameter: 'Ra', value: 1.6, unit: 'μm' } };
  const unlinked = Array.from({ length: 8 }, (_, index) => ({ ...row, annotationId: `unlinked-${index}`, references: [] }));
  const batch = automaticPmiRows({ pmi: { annotations: [...unlinked, native, row] } }, [feature]);
  expect(batch).toEqual([row, ...unlinked.slice(0, 7)]);
});

it('keeps program and AI candidates pending until a person confirms, then records evidence in the package', async () => {
  const report = reportFor(line('E1', 'Ra 1.6 μm', { parameter: 'Ra', value: 1.6, unit: 'μm' }), line('E2', '9', { value: 9 }));
  const gateway = gatewayReply({ evidenceId: 'E1', text: 'Ra 1.6 μm' });
  const recognition = await recognizePmiEvidence({ report, rows: [row], job, gateway, config });
  expect(gateway.execute).toHaveBeenCalledWith(expect.objectContaining({ definitionId: config.definitionId }));
  const [attempt] = recognition;
  expect(attempt.ai).toMatchObject({ status: 'validated', evidenceId: 'E1' });
  expect(attempt.candidates.map(item => item.recognitionMethod)).toEqual(['AI_ASSISTED_RULE', 'GPMI_RULE']);
  const result = { unit: 'mm', geometry: [{ id: 'F1', kind: 'plane' }], features: [feature], pmi: { annotations: [row], stepSha256, recognition } };
  const pending = buildCadSnapshot(job, result, review);
  expect(pending.manufacturingModel.requirements[0]).toMatchObject({ id: annotationId, featureIds: ['M1'], faceIds: ['F1'],
    conflict: true, normalizedValue: null, confirmationStatus: 'pending' });
  const input = { requirementId: annotationId, status: 'confirmed', value: 'Ra 1.6 μm', reason: '依据原始标注', resolveConflict: true };
  expect(() => reviewManufacturingRequirement(result, review, user, { ...input, candidateId: attempt.candidates[1].candidateId }, undefined, job.jobId))
    .toThrow('缺失字段');
  expect(() => reviewManufacturingRequirement(result, review, user, { ...input, value: 'Ra 9 μm', candidateId: attempt.candidates[0].candidateId }, undefined, job.jobId))
    .toThrow('保留候选原文');
  const confirmed = reviewManufacturingRequirement(result, review, user, { ...input, candidateId: attempt.candidates[0].candidateId }, undefined, job.jobId);
  const saved = buildCadSnapshot(job, result, confirmed).manufacturingModel;
  expect(saved.features[0].requirementIds).toEqual([annotationId]);
  expect(saved.requirements[0]).toMatchObject({ confirmationStatus: 'confirmed', conflict: false,
    normalizedValue: { parameter: 'Ra', value: 1.6, unit: 'um' }, evidence: expect.arrayContaining([
      expect.objectContaining({ source: 'GRAPHIC_PMI', ref: attempt.attemptId }),
      expect.objectContaining({ source: 'manual_review', candidateId: attempt.candidates[0].candidateId }),
    ]) });
});

it('rejects invented transcriptions and keeps the observed bare roughness magnitude incomplete', async () => {
  const report = reportFor(line('E1', '1.6', { value: 1.6 }));
  const gateway = gatewayReply({ evidenceId: 'E1', text: 'Ra 1.6 μm' });
  const [attempt] = await recognizePmiEvidence({ report, rows: [row], job, gateway, config });
  expect(attempt.ai.status).toBe('evidence_mismatch');
  expect(attempt.candidates).toMatchObject([{ normalizedValue: null, recognizedFields: { value: 1.6 }, recognitionMethod: 'GPMI_RULE' }]);
  expect(await recognizePmiEvidence({ report: { ...report, stepSha256: 'changed' }, rows: [row], job, gateway, config })).toEqual([]);
});

it('uses the configured PMI definition and skips AI when no text evidence exists', async () => {
  const connection = { key: 'agent', protocol: 'AGENT_API' };
  const entry = { ...config, kind: 'PMI_RECOGNITION', environment: 'dev', enabled: true, connectionKey: 'agent' };
  const selected = pmiAgentConfig({ connections: [connection], agentConfigs: [entry] });
  expect(selected).toMatchObject({ definitionId: config.definitionId, connection });
  const gateway = gatewayReply({ evidenceId: 'E1', text: 'anything' });
  const [attempt] = await recognizePmiEvidence({ report: reportFor(), rows: [row], job, gateway, config: selected });
  expect(attempt.ai.status).toBe('no_text_evidence');
  expect(gateway.execute).not.toHaveBeenCalled();
});

it('retains local candidates when manufacturing evidence forwarding is unapproved', async () => {
  const report = reportFor(line('E1', '1.6', { value: 1.6 }));
  const gateway = { ...gatewayReply({ evidenceId: 'E1', text: '1.6' }), ready: false, unavailableReason: 'target_not_approved' };
  const [attempt] = await recognizePmiEvidence({ report, rows: [row], job, gateway, config });
  expect(attempt.ai.status).toBe('target_not_approved');
  expect(attempt.candidates[0]).toMatchObject({ rawText: '1.6', recognitionMethod: 'GPMI_RULE' });
  expect(gateway.execute).not.toHaveBeenCalled();
});
