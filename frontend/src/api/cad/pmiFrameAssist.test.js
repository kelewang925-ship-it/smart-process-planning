// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { reviewPmiFrames } from './pmiFrameAssist.js';

const jobId = 'job-test';
const candidate = { candidateId: 'frame:1', annotationId: 'PMI:#1', sourceJobId: jobId, stepSha256: 'step',
  issues: ['VALUE_READINGS_CONFLICT'], layout: { rows: [[{ cellId: 'r0c1', role: 'value',
    readings: [{ fields: { value: .05 } }, { fields: { value: .5 } }, { text: 'untrusted OCR' }] }]] } };
const pmi = { stepSha256: 'step', manufacturingCandidates: [candidate] };
const execute = text => vi.fn(async function* () { yield { type: 'final', text }; });

test('accepts only bounded references to scoped observations and never updates candidates', async () => {
  const gateway = { ready: true, execute: execute('{"selections":["E2"]}') };
  const review = await reviewPmiFrames(pmi, jobId, gateway, 'configured-id');
  expect(review[0]).toMatchObject({ status: 'validated', selections: ['E2'], channel: 'text' });
  expect(pmi.manufacturingCandidates[0]).toEqual(candidate);
  const { prompt } = gateway.execute.mock.calls[0][0];
  expect(prompt).not.toContain('untrusted OCR');
  const invalid = { ready: true, execute: execute('{"selections":["E9"],"unit":"mm"}') };
  expect((await reviewPmiFrames(pmi, jobId, invalid, 'configured-id'))[0].status).toBe('invalid_response');
  expect(await reviewPmiFrames(pmi, 'another-job', gateway, 'configured-id')).toEqual([]);
});
