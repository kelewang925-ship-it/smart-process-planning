import { Alert, Button } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { featureCameraView, RollableCamera } from './featureCamera';

const views = { 等轴测: [1, 0.65, 1], 前视: [0, 0, 1], 左视: [-1, 0, 0], 俯视: [0, 1, 0.0001] };
const axes = [
  ['X', '#d95939', new THREE.Vector3(1, 0, 0)],
  ['Y', '#28a054', new THREE.Vector3(0, 0, -1)],
  ['Z', '#1677ff', new THREE.Vector3(0, 1, 0)],
];
const sectionOffsetFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });

function drawAxes(canvas, camera) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const center = canvas.width / 2;
  const inverse = camera.quaternion.clone().invert();
  const labels = axes.map(([name, color, axis]) => ({ name, color, direction: axis.clone().applyQuaternion(inverse) }));
  labels.sort((a, b) => a.direction.z - b.direction.z);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '11px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { name, color, direction } of labels) {
    const x = direction.x * 18;
    const y = -direction.y * 18;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(center, center);
    ctx.lineTo(center + x, center + y);
    ctx.stroke();
    ctx.fillText(name, center + x * 1.3 + (Math.abs(x) + Math.abs(y) < 2 ? 7 : 0), center + y * 1.3);
  }
}

function dispose(scene) {
  const materials = new Set();
  scene.traverse(object => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    materials.add(object.material);
  });
  materials.forEach(material => material.dispose());
}

export default function AnalysisViewer({ api, endpoint, faces, picked, featureFaces, assistantFaces, roleFaces, roleColors, focusRequest,
  selectionLabel, onPick, onClear, pmiAnnotations, visiblePmi, onTogglePmi, followPmi, onToggleFollowPmi }) {
  const viewport = useRef(null);
  const compass = useRef(null);
  const instance = useRef(null);
  const pickAction = useRef(onPick);
  const [bounds, setBounds] = useState(null);
  const [error, setError] = useState('');
  const [wire, setWire] = useState(false);
  const [activeView, setActiveView] = useState('等轴测');
  const [rollOpen, setRollOpen] = useState(false);
  const [rollAngle, setRollAngle] = useState(0);
  const [sectionEnabled, setSectionEnabled] = useState(false);
  const [sectionAxis, setSectionAxis] = useState(0);
  const [sectionPosition, setSectionPosition] = useState(500);
  const [sectionReversed, setSectionReversed] = useState(false);
  const sectionId = useId();
  const rollId = useId();
  const ready = Boolean(bounds);
  const rollLabel = rollAngle === 0 ? '0°' : `${rollAngle > 0 ? '顺时针' : '逆时针'} ${Math.abs(rollAngle)}°`;
  const [sectionAxisName, , sectionNormal] = axes[sectionAxis];
  // Project the GLB bounds onto the same CAD direction used by the compass.
  const start = bounds ? sectionNormal.dot(bounds.min) : 0;
  const end = bounds ? sectionNormal.dot(bounds.max) : 0;
  const span = Math.abs(end - start);
  const sectionOffset = span * (sectionPosition / 1000 - 0.5);
  const sectionCoordinate = (start + end) / 2 + sectionOffset;
  const sectionOffsetText = `${sectionOffsetFormat.format(sectionOffset * 1000)} mm`;
  pickAction.current = onPick;

  useEffect(() => {
    setBounds(null);
    setError('');
    const element = viewport.current;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
    catch { setError('浏览器无法初始化 WebGL。'); return; }
    renderer.localClippingEnabled = true;
    const canvas = renderer.domElement;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    element.appendChild(canvas);
    const scene = new THREE.Scene();
    const camera = new RollableCamera(42, 1, 0.00001, 1000);
    const controls = new OrbitControls(camera, canvas);
    const light = new THREE.DirectionalLight('#ffffff', 2.2);
    light.position.set(2, 4, 5);
    scene.add(light, new THREE.HemisphereLight('#ffffff', '#8a9cba', 2.4));
    const pmiLayer = new THREE.Group();
    scene.add(pmiLayer);
    const materials = [
      new THREE.MeshStandardMaterial({ color: '#8a9fb9', metalness: 0.2, roughness: 0.5, side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ color: '#1479ea', side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ color: '#ed931f', side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ color: '#0c9e88', side: THREE.DoubleSide }),
      ...Object.values(roleColors).map(color => new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide })),
    ];
    const sectionPlane = new THREE.Plane();
    const sectionPlanes = [sectionPlane];
    let clipping = false;
    const render = () => {
      renderer.render(scene, camera);
      if (compass.current) drawAxes(compass.current, camera);
    };
    const setSection = (enabled, normal, coordinate, reversed) => {
      clipping = enabled;
      if (enabled) {
        const sign = reversed ? -1 : 1;
        sectionPlane.normal.copy(normal).multiplyScalar(sign);
        sectionPlane.constant = -coordinate * sign;
      }
      materials.forEach(material => { material.clippingPlanes = enabled ? sectionPlanes : null; });
      pmiLayer.visible = !enabled;
      render();
    };
    const resize = new window.ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return;
      renderer.setSize(element.clientWidth, element.clientHeight);
      camera.aspect = element.clientWidth / element.clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    resize.observe(element);
    controls.addEventListener('change', render);
    controls.addEventListener('start', () => setActiveView(null));
    const controller = new window.AbortController();
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const meshes = new Map();
    let origin;
    let model;
    let modelBounds;
    let sphere;
    function view(direction) {
      if (!sphere) return;
      camera.screenRoll = 0;
      setRollAngle(0);
      const vertical = THIRD_FOV;
      const halfSide = Math.atan(Math.tan(vertical) * camera.aspect);
      const distance = sphere.radius * 1.38 / Math.sin(Math.max(0.04, Math.min(vertical, halfSide)));
      camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(...direction).normalize(), distance);
      controls.target.copy(sphere.center);
      controls.minDistance = sphere.radius * 0.2;
      controls.maxDistance = Math.max(sphere.radius * 30, distance * 2);
      camera.near = Math.max(0.0000001, sphere.radius / 1000);
      camera.far = distance + sphere.radius * 40;
      camera.updateProjectionMatrix();
      controls.update();
      render();
    }
    function focusFeature(request) {
      if (!model || !sphere) return;
      const focus = featureCameraView({ request, model, modelBounds, meshById: meshes, camera, controls });
      if (!focus) return;
      camera.position.copy(focus.position);
      controls.target.copy(focus.center);
      controls.minDistance = Math.max(0.000001, focus.radius * 0.2);
      controls.maxDistance = Math.max(sphere.radius * 30, focus.position.distanceTo(focus.center) * 2);
      camera.near = Math.max(0.0000001, focus.radius / 1000);
      camera.far = focus.position.distanceTo(sphere.center) + sphere.radius * 40;
      camera.updateProjectionMatrix();
      controls.update();
      render();
      return true;
    }
    const zoom = multiplier => {
      const offset = camera.position.clone().sub(controls.target);
      offset.setLength(THREE.MathUtils.clamp(offset.length() * multiplier, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(offset);
      controls.update();
      render();
    };
    const roll = degrees => {
      camera.screenRoll = THREE.MathUtils.degToRad(degrees);
      controls.update();
      render();
    };
    const down = event => { origin = event.button === 0 ? [event.clientX, event.clientY] : null; };
    const up = event => {
      const start = origin;
      origin = null;
      if (!model || !start || event.button !== 0 || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5) return;
      const rect = canvas.getBoundingClientRect();
      pointer.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObject(model, true).find(result => !clipping || sectionPlane.distanceToPoint(result.point) >= 0);
      pickAction.current(hit?.object.userData.faceId ?? null, event.ctrlKey || event.metaKey);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointerup', up);
    instance.current = { view, zoom, roll, focusFeature, materials, meshes, render, pmiLayer, setSection };
    async function load() {
      try {
        const buffer = await api(endpoint, { binary: true, signal: controller.signal });
        if (controller.signal.aborted) return;
        const loaded = await new GLTFLoader().parseAsync(buffer, '');
        if (controller.signal.aborted) { dispose(loaded.scene); return; }
        model = loaded.scene;
        const expected = new Set(faces.map(face => face.id));
        model.traverse(object => {
          if (!object.isMesh) return;
          const id = object.userData.faceId;
          if (!expected.has(id) || meshes.has(id)) throw new Error('模型包含未映射或重复的几何面。');
          if (!object.geometry.hasAttribute('normal')) object.geometry.computeVertexNormals();
          meshes.set(id, object);
        });
        if (meshes.size !== expected.size) throw new Error('三维面映射不完整。');
        scene.add(model);
        scene.updateMatrixWorld(true);
        modelBounds = new THREE.Box3().setFromObject(model);
        sphere = modelBounds.getBoundingSphere(new THREE.Sphere());
        view(views.等轴测);
        setBounds(modelBounds);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      }
    }
    load();
    const originals = new Map();
    instance.current.originals = originals;
    return () => {
      controller.abort();
      resize.disconnect();
      controls.dispose();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointerup', up);
      originals.forEach((material, mesh) => { mesh.material = material; });
      if (model) dispose(model);
      materials.forEach(material => material.dispose());
      renderer.dispose();
      canvas.remove();
      instance.current = null;
    };
  }, [api, endpoint, faces, roleColors]);

  useEffect(() => {
    if (ready) instance.current?.setSection(sectionEnabled, sectionNormal, sectionCoordinate, sectionReversed);
  }, [ready, sectionEnabled, sectionNormal, sectionCoordinate, sectionReversed]);

  useEffect(() => {
    if (ready && focusRequest && instance.current?.focusFeature(focusRequest)) setActiveView(null);
  }, [ready, focusRequest]);

  useEffect(() => {
    const current = instance.current;
    if (!ready || !current) return;
    const selected = new Set(picked);
    const highlighted = new Set(featureFaces);
    const assisted = new Set(assistantFaces);
    const colored = new Map(roleFaces);
    const roleMaterials = Object.keys(roleColors);
    current.materials.forEach(material => { material.wireframe = wire; });
    for (const [id, mesh] of current.meshes) {
      if (!current.originals.has(mesh)) current.originals.set(mesh, mesh.material);
      const role = roleMaterials.indexOf(colored.get(id));
      const material = selected.has(id) ? 1 : role >= 0 ? role + 4 : highlighted.has(id) ? 2 : assisted.has(id) ? 3 : 0;
      mesh.material = current.materials[material];
    }
    current.render();
  }, [ready, picked, featureFaces, assistantFaces, roleFaces, roleColors, wire]);

  useEffect(() => {
    const current = instance.current;
    if (!ready || !current || !visiblePmi) return;
    const positions = [];
    for (const row of pmiAnnotations) {
      if (visiblePmi.annotationId && visiblePmi.annotationId !== row.annotationId) continue;
      if (visiblePmi.annotationIds && !visiblePmi.annotationIds.has(row.annotationId)) continue;
      if (row.presentation?.coordinateSystem !== 'cad_mm') continue;
      for (const path of row.presentation.polylines) {
        for (let i = 1; i < path.length; i += 1) {
          for (const [x, y, z] of [path[i - 1], path[i]]) positions.push(x / 1000, z / 1000, -y / 1000);
        }
      }
    }
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({ color: '#142040', depthTest: false, depthWrite: false });
    const lines = new THREE.LineSegments(geometry, material);
    lines.renderOrder = 2;
    current.pmiLayer.add(lines);
    current.render();
    return () => {
      current.pmiLayer.remove(lines);
      geometry.dispose();
      material.dispose();
      if (instance.current === current) current.render();
    };
  }, [ready, pmiAnnotations, visiblePmi, roleColors]);

  function updateRoll(angle) {
    instance.current?.roll(angle);
    setRollAngle(angle);
  }

  const followedPmiCount = visiblePmi?.annotationIds?.size ?? 0;
  const followPmiMessage = followedPmiCount ? `跟随显示 ${followedPmiCount} 条 PMI`
    : picked.length || selectionLabel ? '当前选区没有专属 PMI' : '选择几何面或特征以显示 PMI';

  return <div className="cad-analysis-viewport">
    <div className="cad-analysis-viewport-controls">
      <div role="group" aria-label="三维视图控制" className="cad-analysis-viewport-tools">
        {Object.entries(views).map(([label, direction]) => <Button key={label} size="small" disabled={!ready} aria-pressed={activeView === label}
          onClick={() => { instance.current.view(direction); setActiveView(label); }}>{label}</Button>)}
        <Button size="small" aria-expanded={rollOpen} aria-controls={rollId} disabled={!ready}
          onClick={() => setRollOpen(value => !value)}>画面旋转</Button>
        <Button size="small" aria-label="放大" disabled={!ready} onClick={() => instance.current.zoom(0.8)}>＋</Button>
        <Button size="small" aria-label="缩小" disabled={!ready} onClick={() => instance.current.zoom(1.25)}>－</Button>
        <Button size="small" aria-pressed={wire} disabled={!ready} onClick={() => setWire(value => !value)}>线框</Button>
        <Button size="small" aria-expanded={sectionEnabled} aria-controls={sectionId} disabled={!ready}
          onClick={() => setSectionEnabled(value => !value)}>截面</Button>
        {pmiAnnotations.some(row => row.presentation?.polylines?.length) && <Button size="small" disabled={!ready || sectionEnabled}
          aria-pressed={Boolean(visiblePmi && visiblePmi.annotationId == null && !visiblePmi.annotationIds)} onClick={onTogglePmi}>全部 PMI</Button>}
        {pmiAnnotations.some(row => row.presentation?.polylines?.length) && <Button size="small" disabled={!ready || sectionEnabled}
          aria-pressed={followPmi} onClick={onToggleFollowPmi}>跟随选择显示 PMI</Button>}
        <Button size="small" disabled={!ready} onClick={onClear}>清除选择</Button>
      </div>
      <div id={rollId} role="group" aria-label="画面旋转设置" className="cad-analysis-rotation-tools" hidden={!rollOpen || !ready}>
        <input type="range" min="-180" max="180" step="15" value={rollAngle} aria-label="画面旋转角度" aria-valuetext={rollLabel}
          onChange={event => updateRoll(Number(event.target.value))} />
        <span>{rollLabel}</span>
        <Button size="small" disabled={rollAngle === 0} onClick={() => updateRoll(0)}>恢复角度</Button>
      </div>
      <div id={sectionId} role="group" aria-label="截面设置" className="cad-analysis-section-tools" hidden={!sectionEnabled || !ready}>
        <div className="cad-analysis-section-axis" role="group" aria-label="剖切轴">
          {axes.map(([name], index) => <Button key={name} size="small" aria-pressed={sectionAxis === index}
            onClick={() => { setSectionAxis(index); if (sectionAxis !== index) setSectionPosition(500); }}>{name}</Button>)}
        </div>
        <input type="range" min="0" max="1000" value={sectionPosition} disabled={span === 0}
          aria-label={`${sectionAxisName} 轴截面偏移（相对模型中点）`} aria-valuetext={sectionOffsetText}
          onChange={event => setSectionPosition(Number(event.target.value))} />
        <span title="相对模型中点的偏移">{sectionOffsetText}</span>
        <Button size="small" aria-pressed={sectionReversed} onClick={() => setSectionReversed(value => !value)}>反转保留侧</Button>
      </div>
      <div className="cad-analysis-viewport-hint">拖动旋转 · 滚轮缩放 · 单击选面 · Ctrl 多选</div>
      {ready && followPmi && !sectionEnabled && <div className="cad-analysis-pmi-follow-status" role="status">{followPmiMessage}</div>}
    </div>
    <div ref={viewport} className="cad-analysis-canvas" aria-label="三维模型查看器" />
    {(error || !ready) && <div className="cad-analysis-viewport-message" role="status">
      {error ? <Alert showIcon type="error" message={error} /> : '正在加载三维模型'}
    </div>}
    <canvas ref={compass} width="64" height="64" className="cad-analysis-compass" aria-label="CAD 坐标轴" hidden={!ready} />
    {ready && <>
      <div className="cad-analysis-viewport-status" aria-live="polite">
        已选面 <b>{picked.length}</b>{selectionLabel && <> · 特征 <b>{selectionLabel}</b></>}{picked.length === 1 && <> · <code>{picked[0]}</code></>}
        {assistantFaces.length > 0 && <> · 助手高亮 <b>{assistantFaces.length}</b> 面{assistantFaces.length === 1 && <> · <code>{assistantFaces[0]}</code></>}</>}
      </div>
      <ul className="cad-analysis-viewport-legend" aria-label="高亮图例">
        <li><i className="cad-legend-idle" />未选中</li>
        <li><i className="cad-legend-selected" />已选几何面</li>
        <li><i className="cad-legend-feature" />当前特征面组</li>
        {assistantFaces.length > 0 && <li><i className="cad-legend-assistant" />助手高亮</li>}
        {roleFaces.length > 0 && <li><i className="cad-legend-role" />角色绑定</li>}
      </ul>
    </>}
  </div>;
}

const THIRD_FOV = THREE.MathUtils.degToRad(21);
