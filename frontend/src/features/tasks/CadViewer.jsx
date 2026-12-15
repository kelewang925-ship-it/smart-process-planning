import { Alert, Button } from 'antd';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { endpoints } from '../../api/endpoints';

function disposeModel(model) {
  const materials = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    for (const material of [].concat(object.material)) materials.add(material);
  });
  materials.forEach(material => material.dispose());
}

export default function CadViewer({ api, taskId, jobId, stats, endpoint }) {
  const viewport = useRef(null);
  const viewControls = useRef(null);
  const [selection, setSelection] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = viewport.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError('当前浏览器无法初始化 WebGL');
      return;
    }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f3f6fa');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.001, 1000);
    const canvas = renderer.domElement;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    element.appendChild(canvas);
    const controls = new OrbitControls(camera, canvas);
    viewControls.current = controls;
    scene.add(new THREE.HemisphereLight('#ffffff', '#8a9eb7', 2.5));
    const light = new THREE.DirectionalLight('#ffffff', 2.2);
    light.position.set(3, 5, 4);
    scene.add(light);

    const render = () => renderer.render(scene, camera);
    const observer = new window.ResizeObserver(() => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      renderer.setSize(clientWidth, clientHeight);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    observer.observe(element);
    controls.addEventListener('change', render);

    const controller = new window.AbortController();
    const highlight = new THREE.MeshStandardMaterial({ color: '#ffad42', side: THREE.DoubleSide });
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let model;
    let start;
    let picked;
    let originalMaterial;
    const onDown = event => { start = event.button === 0 ? [event.clientX, event.clientY] : null; };
    const onUp = event => {
      if (!model || event.button !== 0 || !start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5) return;
      const rect = canvas.getBoundingClientRect();
      pointer.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
      raycaster.setFromCamera(pointer, camera);
      const next = raycaster.intersectObject(model, true).find(hit => hit.object.userData.faceId)?.object;
      if (picked) picked.material = originalMaterial;
      picked = next;
      if (picked) {
        originalMaterial = picked.material;
        picked.material = highlight;
      }
      setSelection(picked?.userData.faceId ?? '');
      render();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);

    async function load() {
      try {
        const buffer = await api(endpoint ?? endpoints.cadPreviewModel(taskId, jobId), { binary: true, signal: controller.signal });
        if (controller.signal.aborted) return;
        const { scene: loaded } = await new GLTFLoader().parseAsync(buffer, '');
        if (controller.signal.aborted) {
          disposeModel(loaded);
          return;
        }
        model = loaded;
        const faceIds = new Set();
        model.traverse(object => {
          if (object.isMesh && object.userData.faceId) faceIds.add(object.userData.faceId);
        });
        if (faceIds.size !== stats.faces) throw new Error('CAD 面映射与模型不一致');
        scene.add(model);
        const box = new THREE.Box3().setFromObject(model);
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(sphere.radius, 0.00001);
        const halfVertical = THREE.MathUtils.degToRad(camera.fov / 2);
        const halfHorizontal = Math.atan(Math.tan(halfVertical) * (element.clientWidth / Math.max(element.clientHeight, 1)));
        const distance = radius * 1.18 / Math.sin(Math.max(0.05, Math.min(halfVertical, halfHorizontal)));
        camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(1, 0.65, 1).normalize(), distance);
        camera.near = radius / 1000;
        camera.far = distance + radius * 150;
        camera.updateProjectionMatrix();
        controls.target.copy(sphere.center);
        controls.update();
        controls.saveState();
        render();
        setReady(true);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message || '三维模型加载失败');
      }
    }
    load();
    return () => {
      controller.abort();
      observer.disconnect();
      controls.dispose();
      viewControls.current = null;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      if (picked) picked.material = originalMaterial;
      if (model) disposeModel(model);
      highlight.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [api, taskId, jobId, stats.faces, endpoint]);

  return <div className="cad-viewer">
    <div className="cad-viewer-toolbar">
      <span>{stats.faces} 个 CAD 面{stats.triangles != null && <> · {stats.triangles} 个三角形</>}</span>
      <span aria-live="polite">{selection ? `已选面 ${selection}` : '点击模型选择几何面'}</span>
      <Button size="small" disabled={!ready} onClick={() => viewControls.current?.reset()}>复位视角</Button>
    </div>
    {!ready && !error && <p role="status">正在加载三维模型</p>}
    {error && <Alert type="error" showIcon message={error} />}
    <div className="cad-viewer-canvas" ref={viewport} hidden={Boolean(error)} aria-label="三维模型" />
  </div>;
}
