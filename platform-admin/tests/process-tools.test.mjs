import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { validManufacturingValue } from '../../frontend/src/api/cad/manufacturingValues.js';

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

test('catalog overview counts only supplied candidates that match the filters', () => {
  const result = execute('smart_process_catalog_candidate_overview', { area: 'resources', categoryCode: 'EQ',
    candidates: [{ id: 'R1', name: '车床', categoryCode: 'EQ', status: '待核' },
      { id: 'R2', name: '刀具', categoryCode: 'CT' }, { id: 'R3', name: '铣床', categoryCode: 'EQ' }], limit: 1 });
  assert.equal(result.scope, 'provided_candidates');
  assert.equal(result.checkedCount, 3);
  assert.equal(result.matchedCount, 2);
  assert.deepEqual(result.byStatus, [{ value: '待核', count: 1 }, { value: null, count: 1 }]);
  assert.deepEqual(result.items.map(row => row.id), ['R1']);
  assert.equal(result.nextOffset, 1);
});

test('draft validation handles required fields, types and bounds without inventing values', () => {
  const template = [{ key: 'model', type: 'text', required: true },
    { key: 'lengthMm', type: 'number', min: 10, max: 400, integer: true },
    { key: 'range', type: 'range', requiredWhen: { key: 'model', equals: 'T1' } }];
  const check = values => execute('smart_process_catalog_draft_validate', { area: 'resources', schemaVersion: 2, template, values });
  assert.deepEqual(check({ lengthMm: '200', unexpected: true }).issues.map(row => row.code),
    ['UNKNOWN_FIELD', 'REQUIRED', 'INVALID_VALUE']);
  assert.deepEqual(check({ model: 'T1', lengthMm: 200, range: { min: 100, max: 90 } }).issues,
    [{ key: 'range', code: 'INVALID_VALUE' }]);
  assert.equal(check({ model: 'T1', lengthMm: 200, range: { min: 90, max: 100 } }).valid, true);
  assert.equal(check({ model: 'T1' }).issues[0].code, 'REQUIRED');
});

test('face adjacency uses shared edges and distinguishes a face missing from supplied topology', () => {
  const response = execute('smart_process_cad_face_adjacency', { jobId: 'J1', revision: 4, faceIds: ['F1', 'F3'],
    edges: [{ id: 'E1', faceIds: ['F1', 'F2'] }, { id: 'E2', faceIds: ['F1'] }, { id: 'E3', faceIds: ['F2', 'F5'] }] });
  assert.deepEqual(response.items, [{ id: 'F1', adjacentFaceIds: ['F2'], edgeIds: ['E1', 'E2'] }]);
  assert.deepEqual(response.missingFaceIds, ['F3']);
  assert.equal(response.scope, 'provided_topology');
});

test('PMI review keeps conflicts, missing values and unresolved bindings visible', () => {
  const response = execute('smart_process_cad_pmi_review', { jobId: 'J1', revision: 4, requirements: [
    { id: 'PMI:#1', status: 'confirmed', scopeType: 'face', faceIds: ['F1'], normalizedValue: { nominal: 20 } },
    { id: 'PMI:#2', status: 'pending', scopeType: 'unresolved', conflict: true },
    { id: 'PMI:#3', status: 'not_applicable', scopeType: 'unresolved' },
  ] });
  assert.equal(response.reviewCount, 1);
  assert.deepEqual(response.items[0].issues, []);
  assert.deepEqual(response.items[1].issues, ['CONFLICT', 'NEEDS_CONFIRMATION', 'UNRESOLVED_SCOPE', 'VALUE_MISSING']);
  assert.deepEqual(response.items[2].issues, []);
});

test('PMI reference audit distinguishes direct face evidence from edge candidates and missing topology', () => {
  const result = execute('smart_process_pmi_reference_audit', { jobId: 'J1', revision: 2, availableFaceIds: ['F1', 'F2'], annotations: [
    { annotationId: 'PMI:#1', references: [
      { mappingStatus: 'exact', geometryType: 'face', faceIds: ['F1', 'F9'] },
      { mappingStatus: 'exact', geometryType: 'edge', faceIds: ['F2'] },
    ] },
    { annotationId: 'PMI:#2' },
  ] });
  assert.deepEqual(result.items[0].exactFaceIds, ['F1']);
  assert.deepEqual(result.items[0].candidateFaceIds, ['F2']);
  assert.deepEqual(result.items[0].missingFaceIds, ['F9']);
  assert.deepEqual(result.items[1].issues, ['REFERENCES_MISSING']);
});

test('PMI candidate validation respects existing value rules and preserves the need to review OCR', () => {
  const check = (kind, normalizedValue, recognitionMethod = 'OCR') => execute('smart_process_pmi_candidate_validate', {
    jobId: 'J1', revision: 2, annotationId: 'PMI:#5', recognitionMethod, evidenceRefs: ['asset:crop-1'], kind, normalizedValue,
  });
  const dimension = { dimensionType: 'diameter', nominalValue: 40, lowerDeviation: -0.01, upperDeviation: 0, unit: 'mm' };
  assert.equal(check('dimensional_size', dimension).valid, validManufacturingValue('dimensional_size', dimension));
  assert.deepEqual(check('dimensional_size', dimension).reviewReasons, ['RECOGNITION_CANDIDATE']);
  const roughness = { parameter: 'Ra', value: 0.8, unit: 'mm' };
  assert.equal(check('surface_roughness', roughness).valid, validManufacturingValue('surface_roughness', roughness));
  assert.equal(check('geometric_tolerance', { toleranceType: 'position', value: 0.02, unit: 'mm', datumReferences: [] }, 'STEP_NATIVE').valid, true);
  assert.deepEqual(check('thread', { designation: 'M8' }).issues, ['UNSUPPORTED_KIND']);
});
