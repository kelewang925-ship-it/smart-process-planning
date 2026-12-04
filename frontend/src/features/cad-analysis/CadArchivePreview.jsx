import { AppstoreOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { Box3, DirectionalLight, HemisphereLight, OrthographicCamera, Scene, Sphere, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function disposeModel(model) {
  const geometries = new Set();
  const materials = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    geometries.add(object.geometry);
    (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => materials.add(material));
  });
  const textures = new Set([...materials].flatMap(material => Object.values(material).filter(value => value?.isTexture)));
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  textures.forEach(texture => texture.dispose());
}

export default function CadArchivePreview({ api, jobId, label }) {
  const area = useRef(null);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    const element = area.current;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', `${label}，可拖动或按方向键旋转，滚轮缩放`);
    setStatus('loading');
    let renderer;
    try {
      renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    } catch {
      setStatus('unavailable');
      return;
    }
    element.appendChild(canvas);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const scene = new Scene();
    const camera = new OrthographicCamera();
    const controls = new OrbitControls(camera, canvas);
    controls.minZoom = 0.55;
    controls.maxZoom = 1.35;
    camera.zoom = controls.maxZoom;
    controls.mouseButtons.MIDDLE = null;
    controls.touches.TWO = null;
    controls.enablePan = false;
    controls.enabled = false;
    const keyLight = new DirectionalLight('#ffffff', 2.4);
    keyLight.position.set(2, 4, 5);
    scene.add(keyLight, new HemisphereLight('#e7f0ff', '#8696ad', 2.0));

    const request = new AbortController();
    const halfSize = new Vector3();
    const cameraAxis = new Vector3();
    let model;
    let initialProjection;
    let aspect = 0;
    let safeHeightRatio = 1;
    const projectedExtent = (x, y) => {
      cameraAxis.set(x, y, 0).applyQuaternion(camera.quaternion);
      return Math.abs(cameraAxis.x) * halfSize.x + Math.abs(cameraAxis.y) * halfSize.y + Math.abs(cameraAxis.z) * halfSize.z;
    };
    const render = () => {
      if (!initialProjection || !aspect) return;
      const [initialWidth, initialHeight] = initialProjection;
      const initialFit = Math.max(initialWidth / (0.62 * aspect), initialHeight / 0.62);
      const viewFit = Math.max(projectedExtent(1, 0) / (0.84 * aspect), projectedExtent(0, 1) / safeHeightRatio);
      // Three applies camera.zoom after these bounds. Keep that zoom inside the card padding.
      const halfHeight = Math.max(initialFit, viewFit * camera.zoom);
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    };
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!initialProjection || !width || !height) return;
      aspect = width / height;
      // Allow room for badges above the model and the rotation hint below it.
      safeHeightRatio = 1 - 2 * Math.min(36, height / 4) / height;
      renderer.setSize(width, height, false);
      render();
    };
    const rotateWithKey = event => {
      if (!controls.enabled) return;
      const angle = Math.PI / 18;
      switch (event.key) {
        case 'ArrowLeft': controls.rotateLeft(angle); break;
        case 'ArrowRight': controls.rotateLeft(-angle); break;
        case 'ArrowUp': controls.rotateUp(angle); break;
        case 'ArrowDown': controls.rotateUp(-angle); break;
        default: return;
      }
      event.preventDefault();
    };
    const contextLost = () => {
      request.abort();
      controls.enabled = false;
      canvas.tabIndex = -1;
      setStatus('unavailable');
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    controls.addEventListener('change', render);
    canvas.addEventListener('keydown', rotateWithKey);
    canvas.addEventListener('webglcontextlost', contextLost);

    async function load() {
      try {
        const binary = await api(`GET /cad-analysis/jobs/${encodeURIComponent(jobId)}/model`, { binary: true, signal: request.signal });
        if (request.signal.aborted) return;
        const { scene: loaded } = await new GLTFLoader().parseAsync(binary, '');
        if (request.signal.aborted) { disposeModel(loaded); return; }
        model = loaded;
        const bounds = new Box3().setFromObject(model);
        const sphere = bounds.getBoundingSphere(new Sphere());
        if (!Number.isFinite(sphere.radius) || sphere.radius <= 0) throw new Error('模型尺寸无效');
        scene.add(model);
        const size = bounds.getSize(new Vector3());
        const initialDirection = size.z > 2 * Math.max(size.x, size.y) ? new Vector3(1, 0.45, 0.4)
          : size.x > 2 * Math.max(size.y, size.z) ? new Vector3(0.4, 0.45, 1) : new Vector3(1, 0.65, 1);
        initialDirection.normalize();
        camera.position.copy(sphere.center).addScaledVector(initialDirection, sphere.radius * 3);
        camera.near = sphere.radius * 0.01;
        camera.far = sphere.radius * 6;
        controls.target.copy(sphere.center);
        controls.update();
        halfSize.copy(size).multiplyScalar(0.5);
        initialProjection = [projectedExtent(1, 0), projectedExtent(0, 1)];
        resize();
        controls.enabled = true;
        canvas.tabIndex = 0;
        setStatus('ready');
      } catch {
        if (!request.signal.aborted) setStatus('unavailable');
      }
    }
    load();

    return () => {
      request.abort();
      observer.disconnect();
      controls.dispose();
      canvas.removeEventListener('keydown', rotateWithKey);
      canvas.removeEventListener('webglcontextlost', contextLost);
      if (model) disposeModel(model);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [api, jobId, label]);

  const ready = status === 'ready';
  return <div className={`cad-archive-model${ready ? ' is-ready' : ''}`}>
    <div className="cad-archive-model-surface" ref={area} />
    {ready ? <span className="cad-archive-model-hint" aria-hidden="true">拖动旋转 · 滚轮缩放</span>
      : <div className="cad-archive-preview-message" role="status">
        <AppstoreOutlined aria-hidden="true" />{status === 'loading' ? '正在加载模型' : '暂无模型预览'}
      </div>}
  </div>;
}
