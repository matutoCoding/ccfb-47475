// 带状路面/线条/胎痕几何构建工具
import * as THREE from 'three';
import type { Pt } from '../core/types';

export interface StripOptions {
  closed?: boolean;
  /** 横向中心偏移（沿右法向，米） */
  offset?: number;
  /** 半宽（米） */
  halfWidth: number;
  /** 高度 y */
  y: number;
  /** UV 沿长度每多少米一个纹理周期；不传则 u=弧长米数 */
  uvTile?: number;
  /** 逐站顶点颜色（返回颜色） */
  colorAt?: (i: number) => THREE.Color;
  /** 逐站 alpha（写入 aAlpha 属性，供胎痕 shader） */
  alphaAt?: (i: number) => number;
  /** 逐站半宽 */
  halfWidthAt?: (i: number) => number;
}

/** 由折线生成水平带状网格（每站左右两个顶点） */
export function createStripGeometry(pts: Pt[], opts: StripOptions): THREE.BufferGeometry {
  const m = pts.length;
  const closed = opts.closed ?? true;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const alphas: number[] = [];
  const indices: number[] = [];
  const offset = opts.offset ?? 0;

  // 累计弧长
  const cum: number[] = [0];
  for (let i = 0; i < m; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % m];
    cum.push(cum[i] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const total = cum[m];

  for (let i = 0; i < m; i++) {
    const p = pts[i];
    // 切向（中心差分；闭合环形）
    const prev = pts[(i - 1 + m) % m];
    const next = pts[(i + 1) % m];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    if (!closed) {
      if (i === 0) {
        tx = pts[1].x - pts[0].x;
        tz = pts[1].z - pts[0].z;
      } else if (i === m - 1) {
        tx = pts[m - 1].x - pts[m - 2].x;
        tz = pts[m - 1].z - pts[m - 2].z;
      }
    }
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const rx = tz; // 右法向
    const rz = -tx;
    const hw = opts.halfWidthAt ? opts.halfWidthAt(i) : opts.halfWidth;
    const cx = p.x + rx * offset;
    const cz = p.z + rz * offset;
    // 左缘（-r）与右缘（+r）
    positions.push(cx - rx * hw, opts.y, cz - rz * hw);
    positions.push(cx + rx * hw, opts.y, cz + rz * hw);
    const u = opts.uvTile ? cum[i] / opts.uvTile : cum[i] / 4;
    uvs.push(u, 0, u, 1);
    if (opts.colorAt) {
      const c = opts.colorAt(i);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    if (opts.alphaAt) {
      const a = opts.alphaAt(i);
      alphas.push(a, a);
    }
  }

  const segCount = closed ? m : m - 1;
  for (let i = 0; i < segCount; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = ((i + 1) % m) * 2;
    const d = ((i + 1) % m) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (opts.colorAt) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (opts.alphaAt) geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  void total;
  return geo;
}

/** 速度 -> 颜色（蓝青→绿→黄→红） */
export function speedColor(v: number, vMax: number, out = new THREE.Color()): THREE.Color {
  const t = Math.max(0, Math.min(1, v / Math.max(1, vMax)));
  // 分段色带
  const stops: [number, number, number, number][] = [
    [0.0, 0.16, 0.45, 0.95], // 蓝
    [0.35, 0.1, 0.8, 0.75], // 青
    [0.6, 0.25, 0.85, 0.35], // 绿
    [0.8, 0.95, 0.75, 0.15], // 黄
    [1.0, 0.9, 0.2, 0.15], // 红
  ];
  let s0 = stops[0];
  let s1 = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      s0 = stops[i];
      s1 = stops[i + 1];
      break;
    }
  }
  const f = (t - s0[0]) / (s1[0] - s0[0] || 1);
  out.setRGB(
    s0[1] + (s1[1] - s0[1]) * f,
    s0[2] + (s1[2] - s0[2]) * f,
    s0[3] + (s1[3] - s0[3]) * f
  );
  return out;
}
