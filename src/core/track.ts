// 赛道构建：控制点 -> 等弧长采样 -> 标架/曲率 -> 弯道检测 -> 路肩配置合并
import type {
  CornerInfo,
  CurbConfig,
  TrackConfig,
  TrackData,
  TrackDef,
  TrackSample,
} from './types';
import {
  TAU,
  catmullRomClosed,
  clamp,
  computeFrames,
  lerp,
  resampleClosed,
} from './math';

/** 弯道检测阈值：峰值曲率大于 1/R_DETECT（R<95m）的连续区域视为弯 */
const KAPPA_DETECT = 1 / 95;
/** 检测用曲率平滑窗口（采样数，ds=0.5 -> 约 5m 跨度） */
const DETECT_SMOOTH = 5;
/** 最短弯段长度（米） */
const MIN_CORNER_LEN = 5;
/** 桥接的最大间隙（米）：同弯内曲率小凹陷 */
const CLOSE_GAP = 3.5;

const KIND_LABEL: Record<CornerInfo['kind'], string> = {
  hairpin: '发夹弯',
  medium: '中速弯',
  fast: '高速弯',
  sweeper: '大弧弯',
};

export function kindOfRadius(radius: number): CornerInfo['kind'] {
  if (radius < 12) return 'hairpin';
  if (radius < 30) return 'medium';
  if (radius < 55) return 'fast';
  return 'sweeper';
}

/** 生成某赛道的默认用户配置（每条弯一条路肩配置） */
export function makeDefaultConfig(track: TrackData): TrackConfig {
  const d = track.def;
  return {
    trackId: d.id,
    width: d.width,
    updatedAt: 0,
    curbs: track.corners.map((c) => ({
      cornerId: c.id,
      enabled: d.curbDefault.enabled,
      width: Math.round(d.curbDefault.width * (c.kind === 'hairpin' ? 1.2 : 1) * 10) / 10,
      bothSides: d.curbDefault.bothSides || c.kind === 'hairpin',
    })),
  };
}

export function buildTrack(def: TrackDef, config?: TrackConfig | null): TrackData {
  const dense = def.centerline ?? catmullRomClosed(def.controls ?? [], 80);
  const rs = resampleClosed(dense, def.ds);
  const ds = rs.ds;
  const n = rs.points.length;
  const frames = computeFrames(rs.points, ds, 3);

  const width = config && config.width > 3 ? config.width : def.width;
  const curbMap = new Map<string, CurbConfig>();
  if (config) for (const c of config.curbs) curbMap.set(c.cornerId, c);

  const samples: TrackSample[] = rs.points.map((p, i) => ({
    x: p.x,
    z: p.z,
    s: i * ds,
    tx: frames.tx[i],
    tz: frames.tz[i],
    rx: frames.rx[i],
    rz: frames.rz[i],
    kappa: frames.kappa[i],
  }));

  // 检测用重平滑曲率（环形移动平均）
  const kSm = new Array<number>(n);
  const w = DETECT_SMOOTH;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += frames.kappa[(i + k + n) % n];
    kSm[i] = sum / (2 * w + 1);
  }

  // 掩码 + 闭运算桥接小间隙
  const rawMask = new Array<boolean>(n);
  for (let i = 0; i < n; i++) rawMask[i] = Math.abs(kSm[i]) > KAPPA_DETECT;
  const mask = rawMask.slice();
  const gapSamples = Math.round(CLOSE_GAP / ds);
  for (let i = 0; i < n; i++) {
    if (rawMask[i]) continue;
    // 环形检查前后 gapSamples 内是否都是 mask
    let left = false;
    let right = false;
    for (let k = 1; k <= gapSamples; k++) {
      if (rawMask[(i - k + n) % n]) left = true;
      if (rawMask[(i + k) % n]) right = true;
    }
    // 仅桥接两侧紧邻（1~gap）都有弯的短缝
    let nearL = false;
    let nearR = false;
    for (let k = 1; k <= gapSamples; k++) {
      if (rawMask[(i - k + n) % n]) nearL = true;
      if (rawMask[(i + k) % n]) nearR = true;
    }
    if (nearL && nearR) mask[i] = true;
    void left;
    void right;
  }

  // 提取线性游程（s=0 在直道上，正常不跨环）
  interface Run {
    i0: number;
    i1: number;
  }
  const runs: Run[] = [];
  let i = 0;
  while (i < n) {
    if (mask[i]) {
      let j = i;
      while (j + 1 < n && mask[j + 1]) j++;
      runs.push({ i0: i, i1: j });
      i = j + 1;
    } else i++;
  }
  // 跨环合并：首尾都被掩码覆盖
  let wrap = false;
  if (runs.length > 1 && mask[0] && mask[n - 1]) {
    const first = runs.shift()!;
    const last = runs.pop()!;
    runs.push({ i0: last.i0, i1: first.i1 + n }); // 延展索引
    wrap = true;
  }

  const corners: CornerInfo[] = [];
  let ordinal = 0;
  for (const run of runs) {
    const lenSamples = run.i1 - run.i0 + 1;
    const lenM = lenSamples * ds;
    if (lenM < MIN_CORNER_LEN) continue;
    // 在游程内找峰值（延展索引取模）
    let peakIdx = run.i0;
    let peakK = 0;
    let sign: 1 | -1 = 1;
    for (let k = run.i0; k <= run.i1; k++) {
      const idx = ((k % n) + n) % n;
      const kv = kSm[idx];
      if (Math.abs(kv) > Math.abs(peakK)) {
        peakK = kv;
        peakIdx = k;
      }
    }
    if (Math.abs(peakK) < KAPPA_DETECT * 0.85) continue;
    sign = peakK >= 0 ? 1 : -1;
    const radius = 1 / Math.max(Math.abs(peakK), 1e-4);
    const kind = kindOfRadius(radius);
    ordinal++;
    const id = `T${ordinal}`;
    const apexReal = ((peakIdx % n) + n) % n;
    let sStart = (run.i0 % n) * ds;
    let sEnd = ((run.i1 % n) + n) % n * ds;
    const sApex = apexReal * ds;
    if (wrap && run.i1 >= n) {
      // 跨环弯：sEnd 用延展值（>=L），消费者用 cyclic 工具
      sEnd = (run.i1 % n) * ds + (run.i1 >= n ? rs.length : 0);
    }
    const cfg = curbMap.get(id) ?? {
      cornerId: id,
      enabled: def.curbDefault.enabled,
      width: def.curbDefault.width * (kind === 'hairpin' ? 1.2 : 1),
      bothSides: def.curbDefault.bothSides || kind === 'hairpin',
    };
    corners.push({
      id,
      index: apexReal,
      sStart: Math.min(sStart, rs.length),
      sApex,
      sEnd: sEnd > rs.length ? sEnd - rs.length : sEnd,
      sign,
      peakKappa: peakK,
      radius,
      kind,
      name: `${ordinal}号${KIND_LABEL[kind]}`,
      curbEnabled: cfg.enabled,
      curbWidth: cfg.width,
      curbBothSides: cfg.bothSides,
    });
  }
  // 跨环标记挂在第一个弯上不方便；本项目赛道起点均在直道，wrap 分支仅为健壮性
  void wrap;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const p of rs.points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
    cx += p.x;
    cz += p.z;
  }

  return {
    def: { ...def, width },
    samples,
    length: rs.length,
    ds,
    corners,
    centroid: { x: cx / n, z: cz / n },
    bounds: { minX, maxX, minZ, maxZ },
  };
}

/** 按弧长 s 取赛道标架（闭合、线性插值） */
export function frameAt(
 track: TrackData,
  s: number
): TrackSample {
  const { samples, ds, length } = track;
  const n = samples.length;
  let ss = ((s % length) + length) % length;
  const i = Math.min(n - 1, Math.floor(ss / ds));
  const j = (i + 1) % n;
  const t = clamp((ss - i * ds) / ds, 0, 1);
  const a = samples[i];
  const b = samples[j];
  const tx = lerp(a.tx, b.tx, t);
  const tz = lerp(a.tz, b.tz, t);
  const tl = Math.hypot(tx, tz) || 1;
  return {
    x: lerp(a.x, b.x, t),
    z: lerp(a.z, b.z, t),
    s: ss,
    tx: tx / tl,
    tz: tz / tl,
    rx: tz / tl,
    rz: -tx / tl,
    kappa: lerp(a.kappa, b.kappa, t),
  };
}

/** 中心线弧长 s + 横向偏移 off（沿右法向，米）处的世界点 */
export function pointAtOffset(track: TrackData, s: number, off: number): { x: number; z: number } {
  const f = frameAt(track, s);
  return { x: f.x + f.rx * off, z: f.z + f.rz * off };
}

/** 判断弧长 s 是否落在弯段内（环形），返回弯或 null */
export function cornerAtS(track: TrackData, s: number): CornerInfo | null {
  const L = track.length;
  for (const c of track.corners) {
    if (c.sStart <= c.sEnd) {
      if (s >= c.sStart && s <= c.sEnd) return c;
    } else {
      if (s >= c.sStart || s <= c.sEnd) return c;
    }
  }
  return null;
}

/** 角度工具再导出 */
export { TAU };
