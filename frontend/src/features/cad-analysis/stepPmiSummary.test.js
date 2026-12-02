import { expect, test } from 'vitest';
import { groupStepPmi, linkedStepPmi } from './stepPmiSummary';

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
