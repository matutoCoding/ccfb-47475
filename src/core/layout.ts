// 赛道布局原语：由闭合多边形骨架 + 每顶点圆弧半径生成“直线-圆弧-直线”相切中心线。
// 这样弯道是精确圆弧（曲率恒定）、弯间有明确直道，弯道检测与走线优化都稳定。
import type { Pt } from './types';
import { TAU, clamp, dist, norm } from './math';

export interface ArcSegment {
  vertex: number;
  center: Pt;
  radius: number;
  /** 带符号扫角 rad（>0 右弯，φ 增大方向） */
  sweep: number;
  start: Pt;
  end: Pt;
  /** 弧长 m */
  length: number;
}

export interface LayoutResult {
  points: Pt[];
  arcs: ArcSegment[];
}

/** 方位角 φ = atan2(dx, dz)（φ=0 朝 +z，φ>0 朝 +x） */
export function headingOf(d: Pt): number {
  return Math.atan2(d.x, d.z);
}

/** 沿 φ 方位角方向、长度 l 的单位向量 */
export function dirOfHeading(phi: number): Pt {
  return { x: Math.sin(phi), z: Math.cos(phi) };
}

/** φ 正方向旋转半径向量（与 headingOf 约定一致） */
function rotateRadius(v: Pt, phi: number): Pt {
  const a = headingOf(v) + phi;
  const l = Math.hypot(v.x, v.z);
  return { x: Math.sin(a) * l, z: Math.cos(a) * l };
}

/**
 * 圆角多边形中心线。
 * @param verts 闭合多边形顶点（行驶顺序）
 * @param radii 每个顶点的圆弧半径（米）；0 或 null 表示该顶点为锐角折线（不推荐）
 * @param step 目标采样间距 m
 */
export function roundedPolygon(verts: Pt[], radii: number[], step = 1.0): LayoutResult {
  const n = verts.length;
  const arcs: ArcSegment[] = [];
  const out: Pt[] = [];

  for (let i = 0; i < n; i++) {
    const prev = verts[(i - 1 + n) % n];
    const cur = verts[i];
    const next = verts[(i + 1) % n];
    const dIn = norm({ x: cur.x - prev.x, z: cur.z - prev.z });
    const dOut = norm({ x: next.x - cur.x, z: next.z - cur.z });
    const eIn = dist(prev, cur);
    const eOut = dist(cur, next);
    const phiIn = headingOf(dIn);
    const phiOut = headingOf(dOut);
    let delta = phiOut - phiIn;
    while (delta > Math.PI) delta -= TAU;
    while (delta < -Math.PI) delta += TAU;

    const Rwant = radii[i] ?? 0;
    if (Rwant <= 0 || Math.abs(delta) < 0.04) {
      // 近直线顶点：直接放顶点（后续重采样会平滑）
      out.push({ ...cur });
      continue;
    }
    const sgn = delta >= 0 ? 1 : -1;
    // 切距 td = R·tan(|δ|/2)，约束两侧切距不超过边长的 46%
    const maxTd = 0.46 * Math.min(eIn, eOut);
    let R = Rwant;
    const tdWant = R * Math.tan(Math.abs(delta) / 2);
    if (tdWant > maxTd) R = maxTd / Math.tan(Math.abs(delta) / 2);
    R = Math.max(1.5, R);
    const td = R * Math.tan(Math.abs(delta) / 2);

    const tIn = { x: cur.x - dIn.x * td, z: cur.z - dIn.z * td };
    const tOut = { x: cur.x + dOut.x * td, z: cur.z + dOut.z * td };
    // 圆心 = tIn + 右法向(dIn)·R·sgn；右法向 r=(dIn.z, -dIn.x)
    const rIn = { x: dIn.z, z: -dIn.x };
    const center = { x: tIn.x + rIn.x * R * sgn, z: tIn.z + rIn.z * R * sgn };

    const arcLen = R * Math.abs(delta);
    const arcSteps = Math.max(6, Math.round(arcLen / step));
    const w0 = { x: tIn.x - center.x, z: tIn.z - center.z };
    for (let k = 0; k <= arcSteps; k++) {
      const theta = delta * (k / arcSteps);
      const w = rotateRadius(w0, theta);
      out.push({ x: center.x + w.x, z: center.z + w.z });
    }
    arcs.push({ vertex: i, center, radius: R, sweep: delta, start: tIn, end: tOut, length: arcLen });

    // 该弧出点 tOut 到下一顶点弧入点之间的直道内点
    const nextR = radii[(i + 1) % n] ?? 0;
    const nextDelta = (() => {
      const p2 = verts[(i + 1) % n];
      const p3 = verts[(i + 2) % n];
      const a = headingOf(norm({ x: p2.x - cur.x, z: p2.z - cur.z }));
      const b = headingOf(norm({ x: p3.x - p2.x, z: p3.z - p2.z }));
      let d = b - a;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      return d;
    })();
    let nextTd = 0;
    if (nextR > 0 && Math.abs(nextDelta) >= 0.04) {
      const eNextIn = dist(cur, verts[(i + 1) % n]);
      const eNextOut = dist(verts[(i + 1) % n], verts[(i + 2) % n]);
      const maxNextTd = 0.46 * Math.min(eNextIn, eNextOut);
      let Rn = nextR;
      const tdN = Rn * Math.tan(Math.abs(nextDelta) / 2);
      if (tdN > maxNextTd) Rn = maxNextTd / Math.tan(Math.abs(nextDelta) / 2);
      nextTd = Rn * Math.tan(Math.abs(nextDelta) / 2);
    }
    const straightStart = tOut;
    const straightEnd = {
      x: verts[(i + 1) % n].x - norm({ x: verts[(i + 1) % n].x - cur.x, z: verts[(i + 1) % n].z - cur.z }).x * nextTd,
      z: verts[(i + 1) % n].z - norm({ x: verts[(i + 1) % n].x - cur.x, z: verts[(i + 1) % n].z - cur.z }).z * nextTd,
    };
    const sl = dist(straightStart, straightEnd);
    const sSteps = Math.max(0, Math.round(sl / step));
    for (let k = 1; k < sSteps; k++) {
      const t = k / sSteps;
      out.push({ x: clamp(straightStart.x + (straightEnd.x - straightStart.x) * t, -1e4, 1e4), z: straightStart.z + (straightEnd.z - straightStart.z) * t });
    }
  }
  return { points: out, arcs };
}

/** 把闭合折线旋转起点到离 target 最近的点（用于把起点线放到指定直道位置） */
export function rebasePolyline(points: Pt[], target: Pt): Pt[] {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = (points[i].x - target.x) ** 2 + (points[i].z - target.z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return [...points.slice(best), ...points.slice(0, best)];
}

/** 闭合误差（末点到首点） */
export function closureError(points: Pt[]): number {
  return dist(points[points.length - 1], points[0]);
}
