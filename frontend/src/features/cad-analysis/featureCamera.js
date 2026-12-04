import * as THREE from 'three';

export class RollableCamera extends THREE.PerspectiveCamera {
  screenRoll = 0;

  lookAt(...target) {
    super.lookAt(...target);
    // OrbitControls calls lookAt during orbit, pan and zoom, resetting the orientation each time.
    this.rotateZ(this.screenRoll);
    this.updateMatrixWorld();
  }
}

const holeTypes = new Set(['through_hole', 'blind_hole', 'hole_candidate', 'radial_through_hole', 'radial_blind_hole', 'axial_blind_hole',
  'eye_through_hole', 'fork_coaxial_holes', 'intersecting_oil_holes', 'stepped_axial_bore', 'conical_bore_with_port',
  'transverse_coaxial_bores', 'axial_through_hole', 'axial_conical_blind_hole']);
const up = new THREE.Vector3(0, 1, 0);
const forward = new THREE.Vector3(0, 0, 1);
const right = new THREE.Vector3(1, 0, 0);

// The STEP exporter maps CAD (x, y, z) to viewer (x, z, -y).
function viewerDirection(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
    ? new THREE.Vector3(value[0], value[2], -value[1]).normalize()
    : new THREE.Vector3();
}

function viewingDirections(request, offset) {
  const current = offset.clone().normalize();
  const axis = viewerDirection(request.axis);
  const normal = viewerDirection(request.normal);
  const directions = [];
  const add = value => {
    if (value.lengthSq() < 1e-8) return;
    const direction = value.clone().normalize();
    if (!directions.some(existing => existing.dot(direction) > 0.9999)) directions.push(direction);
  };
  const fromEitherSide = direction => {
    if (direction.dot(current) < 0) direction.negate();
    add(direction);
    add(direction.clone().negate());
  };
  if (normal.lengthSq()) fromEitherSide(normal);
  if (axis.lengthSq()) {
    const across = current.clone().projectOnPlane(axis);
    if (across.lengthSq() < 1e-8) across.copy(right).projectOnPlane(axis);
    if (across.lengthSq() < 1e-8) across.copy(up).projectOnPlane(axis);
    across.normalize();
    if (holeTypes.has(request.type)) {
      fromEitherSide(axis);
      add(axis.clone().addScaledVector(across, 0.35));
      add(axis.clone().negate().addScaledVector(across, 0.35));
    }
    fromEitherSide(across);
    fromEitherSide(axis.clone().cross(across));
  }
  add(current);
  if (!axis.lengthSq() && !normal.lengthSq()) {
    fromEitherSide(forward.clone());
    fromEitherSide(right.clone());
    fromEitherSide(up.clone());
  }
  return directions;
}

function sampleSurfaces(meshes) {
  const points = [];
  const count = Math.min(meshes.length, 4);
  for (let index = 0; index < count; index += 1) {
    const mesh = meshes[Math.floor(index * meshes.length / count)];
    const { index: indices, attributes: { position } } = mesh.geometry;
    const triangleCount = Math.floor((indices?.count ?? position.count) / 3);
    if (!triangleCount) continue;
    for (const fraction of count === 1 ? [0.18, 0.47, 0.79] : [0.27, 0.72]) {
      const first = Math.floor(triangleCount * fraction) * 3;
      const center = new THREE.Vector3();
      const point = new THREE.Vector3();
      for (let vertex = first; vertex < first + 3; vertex += 1) {
        center.add(point.fromBufferAttribute(position, indices ? indices.getX(vertex) : vertex));
      }
      points.push(mesh.localToWorld(center.multiplyScalar(1 / 3)));
    }
  }
  return points;
}

export function featureCameraView({ request, model, modelBounds, meshById, camera, controls }) {
  const meshes = request.faceIds.map(id => meshById.get(id)).filter(Boolean);
  if (!meshes.length) return null;
  const featureBounds = new THREE.Box3();
  for (const mesh of meshes) featureBounds.expandByObject(mesh);
  const sphere = featureBounds.getBoundingSphere(new THREE.Sphere());
  const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
  const fitAngle = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
  const fitDistance = Math.max(0.00001, 1.22 * sphere.radius / Math.sin(Math.max(0.01, fitAngle)));
  const currentOffset = camera.position.clone().sub(controls.target);
  const focusDistance = Math.max(currentOffset.length(), fitDistance);
  const requestedMeshes = new Set(meshes);
  const samples = sampleSurfaces(meshes);
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const sight = new THREE.Raycaster();
  const aim = new THREE.Vector3();
  let best;
  for (const direction of viewingDirections(request, currentOffset)) {
    const outward = ray.set(sphere.center, direction).intersectBox(modelBounds, hit);
    const outsideDistance = outward ? sphere.center.distanceTo(outward) + sphere.radius * 0.25 : 0;
    const position = sphere.center.clone().addScaledVector(direction, Math.max(focusDistance, outsideDistance));
    const visible = samples.filter(point => {
      aim.subVectors(point, position);
      sight.far = aim.length() + 0.000001;
      sight.set(position, aim.normalize());
      const first = sight.intersectObject(model, true)[0];
      return first && requestedMeshes.has(first.object);
    }).length;
    if (!best || visible > best.visible) best = { position, visible };
    if (visible === samples.length) break;
  }
  return best && { ...best, center: sphere.center, radius: sphere.radius };
}
