import { describe, expect, test } from 'vitest';
import { confirmFeatureIntent, generationPrompt, inspectFeatureSelection, readGeneratedFeature } from './cadFeatureAssistant.js';

const front = 'S001-F000001';
const back = 'S001-F000002';
const legacy = { id: 'F1', type: 'shaft_end_face', faceIds: [front], faceRoles: { end: [front] } };
const catalog = { versions: [], releases: {} };
const job = { jobId: 'cad', artifactHashes: { step: 'step', result: 'result' }, result: {
  features: [legacy], geometry: [{ id: front, kind: 'plane', areaMm2: 400 }, { id: back, kind: 'cylinder' }],
  topology: { edges: [{ faceIds: [front, back], kind: 'shared', curve: 'circle' }] },
  pmi: { annotations: [{ canonicalKind: 'ROUGHNESS', references: [{ mappingStatus: 'exact', faceIds: [front] }] },
    { canonicalKind: 'TOLERANCE', references: [{ mappingStatus: 'ambiguous', faceIds: [front] }] }] },
} };
const selection = { faceIds: [front], resultHash: 'result', expectedRevision: 0 };

describe('CAD selected-face classification', () => {
  test('binds only scoped exact differences to the draft and summarizes them without sample identifiers', () => {
    const digest = 'a'.repeat(64);
    const difference = { category: 'EXTERNAL_ONLY', externalId: 'holes/17', scope: 'face_set',
      entityMappedGeometryIds: [back, front], candidateGeometryIds: [back, front] };
    const fusion = { schemaVersion: 1, mode: 'shadow', jobId: job.jobId, stepSha256: digest,
      uncoveredGeometryIds: [back], quiddity: { status: 'SUCCESS', stepSha256: digest, differences: [
        difference, { ...difference, scope: 'part' }, { ...difference, entityMappedGeometryIds: [front] },
      ] } };
    const scoped = { ...job, artifactHashes: { ...job.artifactHashes, step: digest }, result: { ...job.result, featureFusion: fusion } };
    const input = { ...selection, faceIds: [front, back], code: 'FACE_PAIR', name: '组合面', intent: '核对相邻面',
      roles: { [front]: 'end', [back]: 'wall' }, confirmDistinct: true };
    const evidence = inspectFeatureSelection(scoped, input, catalog);
    expect(evidence.origin.fusion).toEqual({ uncoveredFaceCount: 1,
      differences: [{ index: 0, category: 'EXTERNAL_ONLY' }] });
    const prompt = generationPrompt(evidence, confirmFeatureIntent(evidence, input, catalog), {});
    expect(prompt).toContain('EXTERNAL_ONLY');
    expect(prompt).not.toMatch(/holes\/17|S001-F|aaaaaaaa|"index":0/);
    fusion.jobId = 'prior';
    expect(inspectFeatureSelection(scoped, input, catalog).origin.fusion).toBeUndefined();
  });

  test('recognizes complete legacy matches and retains the compatibility migration gate', () => {
    const match = inspectFeatureSelection(job, selection, catalog);
    expect(match).toMatchObject({ classification: 'EXISTING_MATCH', pmiKinds: ['ROUGHNESS'],
      match: { code: 'SHAFT_FACE', faceIds: [front] } });
    expect(inspectFeatureSelection(job, { ...selection, distinct: true }, catalog)).toMatchObject({
      classification: 'NEW_FEATURE', target: null, match: { code: 'SHAFT_FACE' },
    });
    const rejected = { ...job, review: { revision: 1, features: [{ ...legacy, status: 'rejected' }] } };
    const issue = inspectFeatureSelection(rejected, { ...selection, expectedRevision: 1 }, catalog);
    expect(issue).toMatchObject({ classification: 'EXISTING_NEEDS_REVISION', target: { authorable: false } });
    expect(() => confirmFeatureIntent(issue, {}, catalog)).toThrow('迁移验收');
  });

  test('uses confirmed roles and topology without absolute size or job-local face IDs in the generator prompt', () => {
    const input = { ...selection, faceIds: [back, front], roles: { [back]: 'wall', [front]: 'end' },
      code: 'COMPOUND_PROFILE', name: '复合轮廓', intent: '确认相邻圆柱及端面', confirmDistinct: true };
    const evidence = inspectFeatureSelection(job, input, catalog);
    expect(evidence.classification).toBe('NEW_FEATURE');
    expect(() => confirmFeatureIntent(evidence, { ...input, confirmDistinct: false }, catalog)).toThrow('交叠');
    const confirmed = confirmFeatureIntent(evidence, input, catalog);
    const prompt = generationPrompt(evidence, confirmed, { version: '1.0' });
    expect(prompt).toContain('"curve":"circle"');
    expect(prompt).toContain('"role":"wall"');
    expect(prompt).not.toMatch(/S001-F\d+|400/);
    expect(() => readGeneratedFeature(JSON.stringify({ source: 'S001-F000001', explanation: 'fixture' }), confirmed))
      .toThrow('样件引用');
    expect(() => readGeneratedFeature('{"action":"submit"}', confirmed)).toThrow('有效源码');
    const encoded = JSON.stringify({ source: 'function recognize() { return { candidates: [] }; }', explanation: '建议' });
    const block = ['\x60\x60\x60json', encoded, '\x60\x60\x60'].join('\n');
    expect(readGeneratedFeature(`以下是草稿\n${block}\n请核对。`, confirmed)).toMatchObject({ explanation: '建议' });
    expect(() => readGeneratedFeature(`${block}\n${block}`, confirmed)).toThrow('有效的算法 JSON');
  });

  test('rejects stale result versions, duplicate and unknown faces', () => {
    expect(() => inspectFeatureSelection(job, { ...selection, resultHash: 'older' }, catalog)).toThrow('已变化');
    expect(() => inspectFeatureSelection(job, { ...selection, faceIds: [front, front] }, catalog)).toThrow('互异');
    expect(() => inspectFeatureSelection(job, { ...selection, faceIds: ['unknown'] }, catalog)).toThrow('当前模型');
  });
});
