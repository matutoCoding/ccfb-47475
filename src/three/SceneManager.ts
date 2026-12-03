// Three.js 场景管理器：渲染器 / 场景 / 相机 / OrbitControls / 主循环 / 自适应尺寸
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { skyTexture } from './textures';

export type CameraMode = 'orbit' | 'chase' | 'cockpit';

type Updater = (dt: number, elapsed: number) => void;

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private container: HTMLElement;
  private clock = new THREE.Clock();
  private updaters = new Set<Updater>();
  private raf = 0;
  private resizeObs: ResizeObserver;
  cameraMode: CameraMode = 'orbit';
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc4dcf2, 320, 900);

    // 天空穹顶
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1100, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false })
    );
    this.scene.add(sky);

    // 灯光
    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x557044, 1.0);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
    sun.position.set(90, 140, 60);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -170;
    sc.right = 170;
    sc.top = 170;
    sc.bottom = -170;
    sc.near = 10;
    sc.far = 420;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.18));

    this.camera = new THREE.PerspectiveCamera(55, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 2500);
    this.camera.position.set(120, 150, 190);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 650;
    this.controls.target.set(0, 0, 0);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);

    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;
      for (const u of this.updaters) u(dt, elapsed);
      this.controls.enabled = this.cameraMode === 'orbit';
      if (this.controls.enabled) this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  addUpdater(fn: Updater): () => void {
    this.updaters.add(fn);
    return () => this.updaters.delete(fn);
  }

  resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /** 把相机与轨道目标取景到赛道包围盒 */
  frameTrack(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, centroid: { x: number; z: number }): void {
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    const dist = span * 0.92 + 26;
    this.controls.target.set(cx, 0, cz);
    this.camera.position.set(cx + dist * 0.5, dist * 0.66, cz + dist * 0.82);
    this.camera.fov = 52;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    void centroid;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
