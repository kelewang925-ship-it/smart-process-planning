// @vitest-environment node
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { catiaPmiValue, graphicPmiValues, groupStepPmi, hasStepPmiValue, linkedStepPmi, stepPmiWithinSelection } from './stepPmiSummary';

test('keeps the radius prefix on a graphic tolerance value', () => {
  const candidate = { candidateId: 'vector:radius', recognitionMethod: 'VECTOR_FRAME', kind: 'geometric_tolerance',
    normalizedValue: { toleranceType: 'Straightness', zoneShape: 'radius', value: 1.1 }, evidenceStatus: 'linked_to_job' };
  expect(graphicPmiValues({ status: 'pending', candidates: [candidate] })[0].text).toContain('R1.1');
});

test('shows job-linked graphic candidates as pending and ignores mismatched evidence', () => {
  const candidate = { candidateId: 'ocr:1', recognitionMethod: 'OCR', kind: 'dimensional_size',
    rawText: '4.2H12', normalizedValue: { nominalValue: 4.2, fitDesignation: 'H12' }, evidenceStatus: 'linked_to_job' };
  const row = { id: 'PMI:#1', status: 'pending', candidates: [candidate,
    { ...candidate, candidateId: 'mismatch', evidenceStatus: 'source_mismatch' }] };
  expect(graphicPmiValues(row)).toEqual([{ id: 'ocr:1', text: '4.2H12', source: 'OCR · 待核对', kind: 'tolerance' }]);
  expect(graphicPmiValues({ ...row, status: 'confirmed' })).toEqual([]);
});

test('uses exact model-face references and preserves graphic manufacturing categories', () => {
  const ref = (id, mappingStatus) => ({ faceIds: [id], mappingStatus });
  const roughness = { annotationId: 'PMI:#1', annotationType: 'graphic', presentation: { sourceCategory: 'surface roughness' },
    references: [ref('face-1', 'exact'), ref('face-2', 'exact')] };
  const tolerance = { annotationId: 'PMI:#2', annotationType: 'graphic', presentation: { sourceCategory: 'perpendicularity' },
    references: [ref('face-2', 'exact')] };
  const label = { annotationId: 'PMI:#3', annotationType: 'graphic', presentation: { sourceCategory: 'label' },
    references: [ref('face-1', 'ambiguous')] };
  expect(linkedStepPmi([roughness, tolerance, label], ['face-1'])).toEqual([roughness]);
  expect(linkedStepPmi([roughness, tolerance, label], ['face-1', 'face-2'])).toEqual([roughness, tolerance]);
  expect(groupStepPmi([roughness, tolerance, label])).toMatchObject({ roughness: [roughness], tolerance: [tolerance], other: [label] });
});

test('following F121 hides shared dimensions and labels until every reference lies in the selection', () => {
  const ref = (faceIds, mappingStatus = 'exact') => ({ faceIds, mappingStatus });
  const shoulder = 'S001-F000011';
  const end = 'S001-F000060';
  const direct = { annotationId: 'direct', references: [ref([shoulder])] };
  const sharedDimension = { annotationId: 'PMI:#12986', references: [ref([end]), ref([shoulder])] };
  const sharedLabel = { annotationId: 'PMI:#43493', references: [ref([shoulder]), ref(['S001-F000117', 'S001-F000118'])] };
  const partial = { annotationId: 'partial', references: [ref([shoulder]), ref([], 'ambiguous')] };
  const missing = { annotationId: 'missing', references: [] };
  const rows = [direct, sharedDimension, sharedLabel, partial, missing];
  const featureFaces = [shoulder, 'S001-F000003', 'S001-F000004', 'S001-F000014', 'S001-F000015'];
  expect(linkedStepPmi(rows, featureFaces)).toEqual([direct, sharedDimension, sharedLabel, partial]);
  expect(stepPmiWithinSelection(rows, featureFaces)).toEqual([direct]);
  expect(stepPmiWithinSelection(rows, [shoulder, end])).toEqual([direct, sharedDimension]);
  expect(stepPmiWithinSelection(rows, [])).toEqual([]);
});

test('reads the named concentricity value from the A092 CATIA sidecar', () => {
  const source = new URL('../../../../零件解析文件/A092-0003.catia-recognition/pmi.json', import.meta.url);
  const { items } = JSON.parse(readFileSync(source, 'utf8').trimStart());
  const row = { annotationId: 'PMI:#33997', annotationType: 'graphic',
    presentation: { name: '同心度.1', sourceCategory: 'concentricity' },
    references: [{ mappingStatus: 'exact', faceIds: ['S001-F000056', 'S001-F000057'] }] };
  expect(catiaPmiValue(row, 'tolerance', items)).toBe('0.05mm');
});

test('shows sourced values for graphic callouts only when their CATIA annotation can be matched', () => {
  const row = { presentation: { name: '尺寸.5' }, references: [{ mappingStatus: 'exact', faceIds: ['F1'] }] };
  const annotation = { name: '尺寸.5', kind: 'dimension', value: 4.2, tolerance: { fit: 'H12' } };
  expect(hasStepPmiValue(row)).toBe(false);
  expect(hasStepPmiValue({ geometricTolerance: { value: 0 } })).toBe(true);
  expect(catiaPmiValue(row, 'dimension', [annotation])).toBe('4.2 H12');
  expect(catiaPmiValue(row, 'dimension', [annotation, annotation])).toBeNull();
  expect(catiaPmiValue({ ...row, references: [] }, 'dimension', [annotation])).toBeNull();
  expect(catiaPmiValue(row, 'roughness', [annotation])).toBeNull();
});
