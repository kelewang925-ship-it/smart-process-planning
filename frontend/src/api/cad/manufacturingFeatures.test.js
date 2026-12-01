import { expect, test } from 'vitest';
import { activeCadFeatures, bindFeatureRoles, recognitionStateOf } from './manufacturingFeatures.js';

test('the generation scope hides excluded automatic candidates and retains manual and geometric features', () => {
  const features = [{ id: 'F1', type: 'ring_groove' }, { id: 'F2', type: 'ring_groove' }, { id: 'F3', type: 'plane' }];
  const reviewed = [{ ...features[0], status: 'confirmed' }, ...features.slice(1), { id: 'M1', type: 'ring_groove' }];
  expect(activeCadFeatures({ features }, { features: reviewed, manufacturingIds: ['F2'] }).map(row => row.id)).toEqual(['F2', 'F3', 'M1']);
  expect(activeCadFeatures({ features }, { features: reviewed, manufacturingIds: ['F1'] })[0].status).toBe('confirmed');
});

test('manual ring roles require distinct known faces of the expected surface types', () => {
  const geometry = [{ id: 'C1', kind: 'cylinder' }, { id: 'P1', kind: 'plane' }, { id: 'P2', kind: 'plane' }];
  const binding = { bottom: ['C1'], leftWall: ['P1'], rightWall: ['P2'] };
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, binding)).toEqual({ faceRoles: binding, faceIds: ['C1', 'P1', 'P2'] });
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, rightWall: ['P1'] })).toBeNull();
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, bottom: ['P1'] })).toBeNull();
  expect(bindFeatureRoles({ type: 'ring_groove' }, geometry, { ...binding, rightWall: [] })).toBeNull();
});

test('missing legacy rule data is different from an explicitly disabled or enabled rule', () => {
  expect(recognitionStateOf({ features: [] })).toBe('unknown');
  expect(recognitionStateOf({ featureDefinitions: {} })).toBe('unknown');
  expect(recognitionStateOf({ featureDefinitions: { ringGroove: null } })).toBe('disabled');
  expect(recognitionStateOf({ featureDefinitions: { ringGroove: { minimumWidthMm: 0.2, minimumDepthMm: 0.1 } } })).toBe('enabled');
});
