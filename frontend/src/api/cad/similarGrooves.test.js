import { expect, test } from 'vitest';
import { isSimilarGrooveQuestion, similarGrooveResult } from './similarGrooves';

test('matches only dimensionally equal OCCT groups and preserves their verified transitions', () => {
  const skipped = (key, startMm, widthMm, transition = []) => ({ decision: 'threshold', definition: { code: 'SHAFT_RING_GROOVE' },
    faceRoles: { bottom: [`${key}b1`, `${key}b2`], leftWall: [`${key}l`], rightWall: [`${key}r`], transition },
    parameters: { widthMm, bottomLengthMm: widthMm - 0.6, bottomDiameterMm: 50, leftDepthMm: 1.9, rightDepthMm: 1.9,
      startMm, endMm: startMm + widthMm } });
  const rows = [skipped('a', 1255, 15), skipped('b', 1284, 15, ['bRound']), skipped('c', 1275, 4.2)];
  const geometry = rows.flatMap(row => Object.values(row.faceRoles).flat()).map(id => ({ id, meshKey: id, triangleCount: 2 }));
  const job = { jobId: 'test', result: { geometry, features: [], manufacturingPlan: { skipped: rows } } };
  expect(isSimilarGrooveQuestion('匹配相同的', 'groove')).toBe(true);
  expect(isSimilarGrooveQuestion('匹配相同的凹槽并添加', 'groove')).toBe(false);
  const match = similarGrooveResult(job, ['ab1', 'ab2', 'al', 'ar']);
  expect(match.answer).toContain('1284–1299 mm');
  expect(match.operation.faceIds).toEqual(['bb1', 'bb2', 'bl', 'br', 'bRound']);
  expect(similarGrooveResult(job, ['ab1', 'ab2', 'bb1', 'bb2']).operation).toBeUndefined();
  delete rows[1].faceRoles.transition;
  expect(similarGrooveResult(job, ['ab1', 'ab2']).answer).toContain('旧解析记录');
});
