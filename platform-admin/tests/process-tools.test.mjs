import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function execute(name, input) {
  const source = readFileSync(new URL(`../tools/process-tools/${name}.js`, import.meta.url), 'utf8');
  return JSON.parse(JSON.stringify(runInNewContext(source + '\nmain(input)', { input }, { timeout: 500 })));
}

test('catalog search ranks an exact code, keeps similar items distinct and scopes the result to supplied candidates', () => {
  const result = execute('smart_process_catalog_duplicate_search', { area: 'resources', identifier: 'eq-01', query: '立式机床',
    candidates: [{ id: 'R2', name: '立式机床' }, { id: 'R1', resourceCode: 'EQ-01', name: '立式机床' }, { id: 'R3', name: '卡尺' }] });
  assert.equal(result.scope, 'provided_candidates');
  assert.equal(result.checkedCount, 3);
  assert.deepEqual(result.items.map(row => [row.id, row.match]), [['R1', 'IDENTIFIER'], ['R2', 'NAME']]);
  assert.equal(execute('smart_process_catalog_duplicate_search', { area: 'resources', query: '立式机床' }).error, 'INVALID_INPUT');
});

test('CAD tool reports exact face evidence, missing faces and absent PMI separately', () => {
  const input = { jobId: 'JOB1', revision: 3, faceIds: ['F1', 'F2'], faces: [{ id: 'F1', kind: 'cylinder' }],
    features: [{ id: 'M1', faceIds: ['F1'], faceRoles: { bottom: ['F1'] } }],
    pmi: [{ id: 'PMI:#11', references: [{ mappingStatus: 'exact', faceIds: ['F1'] }] },
      { id: 'P2', references: [{ mappingStatus: 'proposed', faceIds: ['F1'] }] }] };
  const result = execute('smart_process_cad_face_evidence', input);
  assert.equal(result.revision, 3);
  assert.deepEqual(result.missingFaceIds, ['F2']);
  assert.deepEqual(result.features.map(row => row.id), ['M1']);
  assert.deepEqual(result.pmi.map(row => row.id), ['PMI:#11']);
  const { pmi, ...withoutPmi } = input;
  assert.equal(execute('smart_process_cad_face_evidence', withoutPmi).pmi, null);
  assert.equal(execute('smart_process_cad_face_evidence', { ...input, revision: -1 }).error, 'INVALID_INPUT');
});
