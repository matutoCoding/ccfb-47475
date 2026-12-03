// 胎痕渲染（自研）：把每条轨迹的左右轮迹生成半透明带状网格，
// 多圈轨迹叠加经 alpha 混合自然变深；回放时可用进度裁剪生成“新鲜胎痕”。
import * as THREE from 'three';
import type { GpsSample } from '../core/types';

const MARK_VERT = /* glsl */ `
  attribute float aAlpha;
  varying float vAlpha;
  varying vec2 vUv;
  void main() {
    vAlpha = aAlpha;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MARK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uProgress;
  varying float vAlpha;
  varying vec2 vUv;
  void main() {
    // uv.x 横跨胎宽（0..1），边缘软化；uv.y 沿轨迹（0..1）
    float edge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
    if (vUv.y > uProgress + 0.001) discard;
    float a = vAlpha * edge;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

function markMaterial(color = 0x141210): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uProgress: { value: 1 },
    },
    vertexShader: MARK_VERT,
    fragmentShader: MARK_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

interface RibbonBuffer {
  positions: number[];
  uvs: number[];
  alphas: number[];
  indices: number[];
  vertexCount: number;
}

function newBuffer(): RibbonBuffer {
  return { positions: [], uvs: [], alphas: [], indices: [], vertexCount: 0 };
}

/** 向合并缓冲追加一条轨迹的左右两条轮迹 */
function appendWheelMarks(
  buf: RibbonBuffer,
  samples: GpsSample[],
  alpha: number,
  wheelHalf = 0.62,
  width = 0.17,
  y = 0.03
): void {
  const m = samples.length;
  if (m < 2) return;
  // 每站切向/右法向（开放折线，端点用邻段）
  const normals: { rx: number; rz: number }[] = [];
  for (let i = 0; i < m; i++) {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(m - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    normals.push({ rx: tz, rz: -tx });
  }
  for (const side of [-1, 1]) {
    const base = buf.vertexCount;
    for (let i = 0; i < m; i++) {
      const s = samples[i];
      const n = normals[i];
      const wx = s.x + n.rx * wheelHalf * side;
      const wz = s.z + n.rz * wheelHalf * side;
      const hw = width / 2;
      // 两个缘点：沿车轴方向（右法向）展开
      buf.positions.push(wx - n.rx * hw, y, wz - n.rz * hw);
      buf.positions.push(wx + n.rx * hw, y, wz + n.rz * hw);
      const along = i / (m - 1);
      buf.uvs.push(0, along, 1, along);
      buf.alphas.push(alpha, alpha);
    }
    for (let i = 0; i < m - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = base + (i + 1) * 2;
      const d = c + 1;
      buf.indices.push(a, c, b, b, c, d);
    }
    buf.vertexCount += m * 2;
  }
}

function geometryFromBuffer(buf: RibbonBuffer): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(buf.alphas, 1));
  geo.setIndex(buf.indices);
  return geo;
}

/** 累积胎痕层：由所有圈记录重建，圈数越多叠加越深 */
export class TireMarkLayer {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.material = markMaterial();
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  setLaps(laps: { samples: GpsSample[] }[]): void {
    const buf = newBuffer();
    for (const lap of laps) {
      // 每圈单次通过的橡胶浓度较低，多圈重叠累积变深
      appendWheelMarks(buf, lap.samples, 0.1);
    }
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometryFromBuffer(buf);
  }

  clear(): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

/** 回放实时胎痕：随播放进度显示新留下的轮迹 */
export class LiveMarks {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.material = markMaterial(0x0f0d0b);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.renderOrder = 4;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setTrace(samples: GpsSample[]): void {
    const buf = newBuffer();
    appendWheelMarks(buf, samples, 0.34);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometryFromBuffer(buf);
    this.material.uniforms.uProgress.value = 0;
    this.mesh.visible = true;
  }

  setProgress(p: number): void {
    this.material.uniforms.uProgress.value = Math.max(0, Math.min(1, p));
  }

  hide(): void {
    this.mesh.visible = false;
    this.material.uniforms.uProgress.value = 1;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
