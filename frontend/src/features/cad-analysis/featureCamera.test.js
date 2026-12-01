import { expect, test } from 'vitest';
import * as THREE from 'three';
import { featureCameraView } from './featureCamera';

function setup(feature, occluder) {
  const model = new THREE.Group();
  model.add(feature);
  if (occluder) model.add(occluder);
  model.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(42, 0.6);
  camera.position.set(3, 4, 10);
  return {
    request: { faceIds: ['face'], normal: [0, -1, 0] },
    model, camera, modelBounds: new THREE.Box3().setFromObject(model),
    meshById: new Map([['face', feature]]), controls: { target: new THREE.Vector3() },
  };
}

test('centers an offset feature, faces its CAD normal and fits it in a narrow viewport', () => {
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  face.position.set(4, -3, 1);
  const input = setup(face);
  const originalDistance = input.camera.position.distanceTo(input.controls.target);
  const view = featureCameraView(input);
  expect(view.center.toArray()).toEqual([4, -3, 1]);
  expect(view.position.clone().sub(view.center).normalize().distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-8);
  expect(view.position.distanceTo(view.center)).toBeCloseTo(originalDistance);
  const camera = input.camera;
  camera.position.copy(view.position);
  camera.lookAt(view.center);
  camera.updateMatrixWorld(true);
  const position = face.geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const ndc = face.localToWorld(new THREE.Vector3().fromBufferAttribute(position, i)).project(camera);
    expect(Math.abs(ndc.x)).toBeLessThan(1);
    expect(Math.abs(ndc.y)).toBeLessThan(1);
  }
});

test('pulls back when the selected feature cannot fit at the current distance', () => {
  const face = new THREE.Mesh(new THREE.PlaneGeometry(20, 10), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const input = setup(face);
  const originalDistance = input.camera.position.distanceTo(input.controls.target);
  const view = featureCameraView(input);
  expect(view.position.distanceTo(view.center)).toBeGreaterThan(originalDistance);
});

test('chooses the visible side when the nearest normal faces an occluder', () => {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), material);
  const occluder = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 1), material);
  occluder.position.z = 2;
  const view = featureCameraView(setup(face, occluder));
  expect(view.position.z).toBeLessThan(0);
  expect(view.visible).toBe(3);
});
