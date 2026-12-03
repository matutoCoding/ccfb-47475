// 纯数学/几何工具（无 three 依赖，可在 Node 校准脚本中使用）
import type { Pt } from './types';

export const TAU = Math.PI * 2;
export const G = 9.81;

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

export const pt = (x: number, z: number): Pt => ({ x, z });

export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, z: a.z + b.z });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, z: a.z - b.z });
export const scale = (a: Pt, k: number): Pt => ({ x: a.x * k, z: a.z * k });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.z * b.z;
/** 二维叉积（标量）：a.x*b.z - a.z*b.x */
export const cross = (a: Pt, b: Pt): number => a.x * b.z - a.z * b.x;
export const len = (a: Pt): number => Math.hypot(a.x, a.z);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.z - b.z);
export const norm = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.z) || 1;
  return { x: a.x / l, z: a.z / l };
};

/** 确定性随机数（种子固定，保证种子数据可复现） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 角度差归一化到 [-PI, PI] */
export function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

/**
 * 闭合 Catmull-Rom 样条，穿过所有控制点，返回稠密折线点。
 * @param perSegment 每段采样数
 */
export function catmullRomClosed(controls: Pt[], perSegment = 60): Pt[] {
  const n = controls.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = controls[(i - 1 + n) % n];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % n];
    const p3 = controls[(i + 2) % n];
    for (let j = 0; j < perSegment; j++) {
      const t = j / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      // 标准 Catmull-Rom（张力 0.5）
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const z =
        0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
      out.push({ x, z });
    }
  }
  return out;
}

export interface ResampleResult {
  points: Pt[];
  /** 每个点对应的原始累积弧长（在稠密折线上） */
  srcS: number[];
  length: number;
  ds: number;
}

/**
 * 把闭合折线按等弧长 ds 重采样（闭合：最后一个点之后回到起点）。
 * 返回 points 长度 = floor(length/ds)+1？这里返回 N 个均匀站（不含重复起点），
 * 站间距 ds = length/N，保证闭合环完整。
 */
export function resampleClosed(poly: Pt[], targetDs: number): ResampleResult {
  const m = poly.length;
  const cum: number[] = [0];
  for (let i = 0; i < m; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % m];
    cum.push(cum[i] + dist(a, b));
  }
  const total = cum[m];
  const n = Math.max(64, Math.round(total / targetDs));
  const ds = total / n;
  const points: Pt[] = [];
  const srcS: number[] = [];
  let seg = 0;
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    while (seg < m - 1 && cum[seg + 1] < s) seg++;
    const segLen = cum[seg + 1] - cum[seg] || 1;
    const t = clamp((s - cum[seg]) / segLen, 0, 1);
    const a = poly[seg];
    const b = poly[(seg + 1) % m];
    points.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) });
    srcS.push(s);
  }
  return { points, srcS, length: total, ds };
}

/**
 * 计算闭合采样点的切向/右法向/曲率。
 * 直接用相邻点中心差分求切向，用相邻段航向差（angleDiff 环形安全）求曲率，
 * 再对曲率本身做环形滑动平均——避免角度展开跨闭合环 2π 分支导致的接缝假尖峰。
 */
export function computeFrames(
  points: Pt[],
  ds: number,
  smoothWindow = 3
): { tx: number[]; tz: number[]; rx: number[]; rz: number[]; kappa: number[]; phi: number[] } {
  const n = points.length;
  // 每段 i -> i+1 的航向
  const segHeading: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    segHeading[i] = Math.atan2(b.x - a.x, b.z - a.z);
  }
  const tx: number[] = new Array(n);
  const tz: number[] = new Array(n);
  const rx: number[] = new Array(n);
  const rz: number[] = new Array(n);
  const kappaRaw: number[] = new Array(n);
  const phi: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    tx[i] = dx / l;
    tz[i] = dz / l;
    rx[i] = tz[i]; // 右法向 r=(tz,-tx)
    rz[i] = -tx[i];
    phi[i] = Math.atan2(tx[i], tz[i]);
    // 站 i 处： incoming 段航向 segHeading[i-1] -> outgoing segHeading[i]
    const dh = angleDiff(segHeading[i], segHeading[(i - 1 + n) % n]);
    kappaRaw[i] = dh / ds;
  }
  // 对曲率做环形滑动平均（曲率在直道≈0、在圆弧上同号常数，平滑无分支问题）
  const w = smoothWindow;
  const kappa: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += kappaRaw[(i + k + n) % n];
    kappa[i] = sum / (2 * w + 1);
  }
  return { tx, tz, rx, rz, kappa, phi };
}

/** 点到闭合折线的最近投影：返回弧长 s、投影点、距离、所在段 */
export function projectToPolyline(
  p: Pt,
  poly: Pt[],
  cum?: number[]
): { s: number; point: Pt; distance: number; seg: number; t: number } {
  const m = poly.length;
  const c = cum ?? (() => {
    const arr = [0];
    for (let i = 0; i < m; i++) arr.push(arr[i] + dist(poly[i], poly[(i + 1) % m]));
    return arr;
  })();
  const total = c[m];
  let best = { s: 0, point: poly[0], distance: Infinity, seg: 0, t: 0 };
  for (let i = 0; i < m; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % m];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const segLen2 = abx * abx + abz * abz || 1e-9;
    let t = ((p.x - a.x) * abx + (p.z - a.z) * abz) / segLen2;
    t = clamp(t, 0, 1);
    const qx = a.x + abx * t;
    const qz = a.z + abz * t;
    const d = Math.hypot(p.x - qx, p.z - qz);
    if (d < best.distance) {
      best = { s: c[i] + t * (c[i + 1] - c[i]), point: { x: qx, z: qz }, distance: d, seg: i, t };
    }
  }
  void total;
  return best;
}

/** 秒 -> m:ss.mmm */
export function formatLapTime(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** 秒 -> +0.000 / -0.000 */
export function formatDelta(sec: number): string {
  const sign = sec >= 0 ? '+' : '-';
  return `${sign}${Math.abs(sec).toFixed(3)}`;
}

export function kmh(mps: number): number {
  return mps * 3.6;
}

export function mps(kmh: number): number {
  return kmh / 3.6;
}

/** 线性插值查表：xs 递增，ys 对应 */
export function interpSeries(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return lerp(ys[lo], ys[hi], t);
}
