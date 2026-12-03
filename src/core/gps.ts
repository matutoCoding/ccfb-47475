// GPS 导入与赛道对齐（自研）
//  - 经纬度 -> 赛道局部米坐标（以赛道地理锚点 + 方位角做 ENU 变换）
//  - 任意来源轨迹 -> 与赛道中心线的相似配准（粗搜旋转 + 局部精搜 + 最近点迭代）
//  - 按起点线（中心线 s=0） crossings 把一圈时间重定基准，保证回放与分段对比同一条时间轴
import type { AlignmentInfo, GpsSample, Pt, TrackData } from './types';
import { TAU, clamp, dist, projectToPolyline } from './math';

const M_PER_DEG_LAT = 110540;

export interface GeoAnchor {
  lat: number;
  lon: number;
  yawDeg: number; // 局部 +Z 相对正北顺时针方位角
}

/** 经纬度 -> 赛道局部 (x,z) 米 */
export function geoToLocal(lat: number, lon: number, a: GeoAnchor): Pt {
  const lat0 = (a.lat * Math.PI) / 180;
  const E = (lon - a.lon) * (111320 * Math.cos(lat0));
  const N = (lat - a.lat) * M_PER_DEG_LAT;
  const y = (a.yawDeg * Math.PI) / 180;
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  // ENU = R(yaw) * local : E = x cy + z sy ; N = -x sy + z cy
  const x = E * cy - N * sy;
  const z = E * sy + N * cy;
  return { x, z };
}

/** 赛道局部 (x,z) -> 经纬度（种子数据生成原始 GPS 用） */
export function localToGeo(p: Pt, a: GeoAnchor): { lat: number; lon: number } {
  const y = (a.yawDeg * Math.PI) / 180;
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const E = p.x * cy + p.z * sy;
  const N = -p.x * sy + p.z * cy;
  const lat = a.lat + N / M_PER_DEG_LAT;
  const lon = a.lon + E / (111320 * Math.cos((a.lat * Math.PI) / 180));
  return { lat, lon };
}

export function polylineCum(poly: Pt[]): number[] {
  const cum = [0];
  for (let i = 0; i < poly.length; i++) cum.push(cum[i] + dist(poly[i], poly[(i + 1) % poly.length]));
  return cum;
}

export interface AlignResult {
  info: AlignmentInfo;
  points: Pt[];
}

function centroid(pts: Pt[]): Pt {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p.x;
    z += p.z;
  }
  return { x: x / pts.length, z: z / pts.length };
}

function rotatePt(p: Pt, r: number): Pt {
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c - p.z * s, z: p.x * s + p.z * c };
}

/**
 * 把任意米坐标轨迹配准到赛道中心线。
 * 变换约定：aligned = R(r) * p + t，R=[[cos,-sin],[sin,cos]]。
 */
export function registerToTrack(track: TrackData, raw: Pt[]): AlignResult {
  const poly = track.samples.map((s) => ({ x: s.x, z: s.z }));
  const cum = polylineCum(poly);
  const cP = centroid(raw);
  const cT = track.centroid;
  const centered = raw.map((p) => ({ x: p.x - cP.x, z: p.z - cP.z }));
  // 粗搜用抽稀点加速
  const stride = Math.max(1, Math.floor(raw.length / 240));
  const probe: Pt[] = [];
  for (let i = 0; i < centered.length; i += stride) probe.push(centered[i]);

  const score = (r: number): number => {
    let sum = 0;
    for (const p of probe) {
      const q = rotatePt(p, r);
      const w = { x: q.x + cT.x, z: q.z + cT.z };
      const pr = projectToPolyline(w, poly, cum);
      sum += pr.distance * pr.distance;
    }
    return Math.sqrt(sum / probe.length);
  };

  let bestR = 0;
  let bestSq = Infinity;
  const coarseSteps = 240; // 1.5°
  for (let k = 0; k < coarseSteps; k++) {
    const r = (k / coarseSteps) * TAU;
    const s = score(r);
    if (s < bestSq) {
      bestSq = s;
      bestR = r;
    }
  }
  // 局部精搜
  for (const [span, step] of [
    [0.06, 0.004],
    [0.012, 0.001],
  ] as const) {
    const base = bestR;
    for (let k = -Math.round(span / step); k <= Math.round(span / step); k++) {
      const r = base + k * step;
      const s = score(r);
      if (s < bestSq) {
        bestSq = s;
        bestR = r;
      }
    }
  }

  // 迭代最近点 + 角度微调（平移始终由质心给出）
  let r = bestR;
  for (let iter = 0; iter < 4; iter++) {
    const aligned = centered.map((p) => {
      const q = rotatePt(p, r);
      return { x: q.x + cT.x, z: q.z + cT.z };
    });
    // 用最近点对估计残差方向，做小角度搜索
    const localScore = (rr: number): number => {
      let sum = 0;
      for (let i = 0; i < aligned.length; i += stride) {
        const q = rotatePt(centered[i], rr);
        const w = { x: q.x + cT.x, z: q.z + cT.z };
        sum += projectToPolyline(w, poly, cum).distance;
      }
      return sum / Math.ceil(aligned.length / stride);
    };
    let cur = localScore(r);
    for (let k = -8; k <= 8; k++) {
      const rr = r + k * 0.002;
      const s = localScore(rr);
      if (s < cur) {
        cur = s;
        r = rr;
      }
    }
  }

  const c = Math.cos(r);
  const s = Math.sin(r);
  // t = cT - R(r) * cP
  const rcP = rotatePt(cP, r);
  const tx = cT.x - rcP.x;
  const tz = cT.z - rcP.z;
  const points: Pt[] = raw.map((p) => {
    const q = rotatePt(p, r);
    return { x: q.x + tx, z: q.z + tz };
  });
  let meanDist = 0;
  for (const p of points) meanDist += projectToPolyline(p, poly, cum).distance;
  meanDist /= points.length;

  return {
    info: {
      rotation: r,
      tx,
      tz,
      meanDist,
      method: 'centroid + 240×1.5° 粗搜 + 局部精搜 + ICP',
    },
    points,
  };
}

/** 应用已存对齐变换 */
export function applyAlignment(p: Pt, a: AlignmentInfo): Pt {
  const q = rotatePt(p, a.rotation);
  return { x: q.x + a.tx, z: q.z + a.tz };
}

/** 原始导入点（时间 + 坐标，坐标可以是经纬度或米） */
export interface RawTrackPoint {
  t?: number; // 秒（相对）
  lat?: number;
  lon?: number;
  x?: number;
  z?: number;
  v?: number;
}

function pickField(obj: Record<string, unknown>, names: string[]): unknown {
  for (const n of names) {
    for (const key of Object.keys(obj)) {
      if (key.toLowerCase().replace(/[\s_-]/g, '') === n.toLowerCase().replace(/[\s_-]/g, '')) {
        return obj[key];
      }
    }
  }
  return undefined;
}

function toSeconds(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'number') {
    // 毫秒 epoch
    if (v > 1e11) return v / 1000;
    if (v > 1e9) return v; // 秒 epoch
    return v;
  }
  const s = String(v).trim();
  const num = Number(s);
  if (isFinite(num)) return toSeconds(num);
  const parsed = Date.parse(s);
  if (!isNaN(parsed)) return parsed / 1000;
  return undefined;
}

/** 解析 CSV / JSON / GPX 文本为原始点序列 */
export function parseGpsText(text: string, filename = 'gps'): RawTrackPoint[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const data = JSON.parse(trimmed) as unknown;
    let arr: unknown[];
    if (Array.isArray(data)) arr = data;
    else if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      arr = (obj.points ?? obj.samples ?? obj.track ?? obj.data ?? []) as unknown[];
    } else arr = [];
    const out: RawTrackPoint[] = [];
    let t0: number | undefined;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const t = toSeconds(pickField(o, ['t', 'time', 'timestamp', 'epoch', 'datetime', 'date']));
      const lat = Number(pickField(o, ['lat', 'latitude', 'latitude']));
      const lon = Number(pickField(o, ['lon', 'lng', 'long', 'longitude', 'longitude']));
      const x = Number(pickField(o, ['x', 'east', 'easting']));
      const z = Number(pickField(o, ['z', 'y', 'north', 'northing']));
      const v = Number(pickField(o, ['v', 'speed', 'velocity', 'spd']));
      const rp: RawTrackPoint = {
        t: t !== undefined && isFinite(t) ? t : undefined,
        lat: isFinite(lat) && Math.abs(lat) > 1 ? lat : undefined,
        lon: isFinite(lon) && Math.abs(lon) > 1 ? lon : undefined,
        x: isFinite(x) ? x : undefined,
        z: isFinite(z) ? z : undefined,
        v: isFinite(v) ? v : undefined,
      };
      if (rp.t !== undefined && t0 === undefined) t0 = rp.t;
      if (rp.t !== undefined && t0 !== undefined && rp.t > 1e8) rp.t = rp.t - t0;
      out.push(rp);
    }
    if (out.length) return normalizeTimes(out);
  }

  if (trimmed.includes('<trkpt') || trimmed.includes('<gpx')) {
    // GPX 简易正则解析
    const out: RawTrackPoint[] = [];
    const re = /<trkpt[^>]*\blat="([-\d.]+)"[^>]*\blon="([-\d.]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = re.exec(trimmed)) !== null) {
      const lat = parseFloat(m[1]);
      const lon = parseFloat(m[2]);
      const timeM = /<time>([^<]+)<\/time>/.exec(m[3]);
      const t = timeM ? Date.parse(timeM[1]) / 1000 : idx * 1;
      out.push({ lat, lon, t });
      idx++;
    }
    if (out.length) return normalizeTimes(out);
  }

  // CSV
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error(`${filename}: 未识别到有效轨迹数据`);
  const header = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
  const col = (names: string[]): number =>
    header.findIndex((h) => names.some((n) => h.replace(/[\s_-]/g, '') === n));
  const iT = col(['t', 'time', 'timestamp', 'epoch', 'datetime']);
  const iLat = col(['lat', 'latitude']);
  const iLon = col(['lon', 'lng', 'long', 'longitude']);
  const iX = col(['x', 'east', 'easting']);
  const iZ = col(['z', 'y', 'north', 'northing']);
  const iV = col(['v', 'speed', 'velocity']);
  if (iLat < 0 && iX < 0) throw new Error(`${filename}: CSV 需要 lat/lon 或 x/z 坐标列`);
  const out: RawTrackPoint[] = [];
  let t0: number | undefined;
  for (let li = 1; li < lines.length; li++) {
    const cells = lines[li].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const num = (i: number): number | undefined => {
      if (i < 0 || cells[i] === undefined || cells[i] === '') return undefined;
      const n = Number(cells[i]);
      return isFinite(n) ? n : undefined;
    };
    let t = iT >= 0 ? toSeconds(cells[iT]) : undefined;
    if (t !== undefined && t0 === undefined) t0 = t;
    if (t !== undefined && t0 !== undefined && t > 1e8) t = t - t0;
    out.push({
      t,
      lat: iLat >= 0 ? num(iLat) : undefined,
      lon: iLon >= 0 ? num(iLon) : undefined,
      x: iX >= 0 ? num(iX) : undefined,
      z: iZ >= 0 ? num(iZ) : undefined,
      v: iV >= 0 ? num(iV) : undefined,
    });
  }
  return normalizeTimes(out);
}

function normalizeTimes(pts: RawTrackPoint[]): RawTrackPoint[] {
  // 若完全没有时间列，按 10Hz 赋时间戳
  const hasT = pts.some((p) => p.t !== undefined);
  if (!hasT) pts.forEach((p, i) => (p.t = i / 10));
  let first = pts[0]?.t ?? 0;
  if (!isFinite(first)) first = 0;
  pts.forEach((p) => {
    if (p.t === undefined || !isFinite(p.t)) p.t = 0;
    p.t = (p.t as number) - first;
  });
  return pts.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

export interface StartAlignedTrace {
  /** 起点线穿越时刻（原始时间轴，秒） */
  startT: number;
  /** 本圈用时（两次起点线穿越之间） */
  lapTime: number;
  /** 重定基准后的逐点曲线（τ = t - startT，s 为展开到 [0,L] 的中心线弧长） */
  points: { tau: number; s: number; rawS: number; lat: number; v: number; x: number; z: number }[];
  /** 检测到的起点线穿越次数 */
  crossings: number[];
}

/** 把对齐后的 GpsSample 投影到中心线并按起点线重定基准 */
export function alignTraceToStart(track: TrackData, samples: GpsSample[]): StartAlignedTrace {
  const poly = track.samples.map((s) => ({ x: s.x, z: s.z }));
  const cum = polylineCum(poly);
  const L = track.length;

  const projected = samples.map((sm) => {
    const pr = projectToPolyline({ x: sm.x, z: sm.z }, poly, cum);
    const f = track.samples[pr.seg];
    // 有符号横向偏移（沿右法向）
    const lat = (sm.x - pr.point.x) * f.rx + (sm.z - pr.point.z) * f.rz;
    return { sm, rawS: pr.s, lat, x: sm.x, z: sm.z };
  });

  // 展开弧长（沿行驶方向单调）
  let sU = projected[0]?.rawS ?? 0;
  const sUnwrapped: number[] = [sU];
  for (let i = 1; i < projected.length; i++) {
    let d = projected[i].rawS - projected[i - 1].rawS;
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    sU += d;
    sUnwrapped.push(sU);
  }

  // 找 sU 穿过 L 整数倍（起点线）的时刻与层级 k
  const crossings: { t: number; k: number }[] = [];
  for (let i = 1; i < projected.length; i++) {
    const a = sUnwrapped[i - 1];
    const b = sUnwrapped[i];
    const kLo = Math.floor(Math.min(a, b) / L);
    const kHi = Math.ceil(Math.max(a, b) / L);
    for (let k = kLo; k <= kHi; k++) {
      const target = k * L;
      if (target > Math.min(a, b) && target < Math.max(a, b) && Math.abs(b - a) > 1e-6) {
        const frac = (target - a) / (b - a);
        const t = projected[i - 1].sm.t + frac * (projected[i].sm.t - projected[i - 1].sm.t);
        if (!crossings.some((c) => c.k === k && Math.abs(c.t - t) < 0.5)) crossings.push({ t, k });
      }
    }
  }
  crossings.sort((a, b) => a.t - b.t);

  const tFirst = projected[0]?.sm.t ?? 0;
  const tLast = projected[projected.length - 1]?.sm.t ?? tFirst;
  const s0 = sUnwrapped[0] ?? 0;
  const spanS = (sUnwrapped[sUnwrapped.length - 1] ?? 0) - s0;
  // 首点已在起点线附近且轨迹覆盖约一整圈：典型“圈速记录”（种子/示例/圈速器）
  const startsAtLine = ((s0 % L) + L) % L < 4 || ((s0 % L) + L) % L > L - 4;

  let startT: number;
  let baseK: number;
  let endT: number;
  if (startsAtLine && spanS > 0.6 * L) {
    startT = tFirst;
    baseK = Math.round(s0 / L);
    const endCross = crossings.filter((c) => c.k >= baseK + 1).pop();
    endT = endCross?.t ?? tLast;
  } else {
    // 录制从赛道中途开始：取第一次穿越起点线作为圈起点，下一次穿越为圈结束
    const c0 = crossings.find((c) => c.t >= tFirst - 0.5) ?? crossings[0];
    if (c0) {
      startT = c0.t;
      baseK = c0.k;
      const c1 = crossings.find((c) => c.t > startT + 5 && c.k > c0.k);
      endT = c1?.t ?? tLast;
    } else {
      startT = tFirst;
      baseK = Math.round(s0 / L);
      endT = tLast;
    }
  }
  const lapTime = Math.max(1, endT - startT);

  const speedOf = (i: number): number => {
    const sm = projected[i].sm;
    if (sm.v !== undefined && isFinite(sm.v) && sm.v > 0) return sm.v;
    if (i > 0) {
      const p = projected[i - 1];
      const dt = sm.t - p.sm.t || 0.1;
      return dist({ x: sm.x, z: sm.z }, { x: p.x, z: p.z }) / dt;
    }
    return 0;
  };

  const points = projected.map((p, i) => ({
    tau: p.sm.t - startT,
    s: clamp(sUnwrapped[i] - baseK * L, -2, L + 2),
    rawS: p.rawS,
    lat: p.lat,
    v: speedOf(i),
    x: p.x,
    z: p.z,
  }));

  return { startT, lapTime, points, crossings: crossings.map((c) => c.t) };
}

/** 由原始解析点构建对齐后的 GpsSample（导入流水线用） */
export function rawToAlignedSamples(
  track: TrackData,
  raw: RawTrackPoint[]
): { samples: GpsSample[]; alignment: AlignmentInfo } {
  const hasGeo = raw.some((p) => p.lat !== undefined && p.lon !== undefined);
  let pts: Pt[];
  if (hasGeo) {
    pts = raw.map((p) => geoToLocal(p.lat!, p.lon!, track.def.geo));
  } else {
    pts = raw.map((p) => ({ x: p.x ?? 0, z: p.z ?? 0 }));
  }
  const reg = registerToTrack(track, pts);
  const samples: GpsSample[] = raw.map((p, i) => ({
    t: p.t ?? i / 10,
    x: reg.points[i].x,
    z: reg.points[i].z,
    v: p.v,
    lat: p.lat,
    lon: p.lon,
  }));
  // 缺失速度则由位置差分补
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].v === undefined || !isFinite(samples[i].v!)) {
      if (i > 0) {
        const dt = samples[i].t - samples[i - 1].t || 0.1;
        samples[i].v = dist(samples[i], samples[i - 1]) / dt;
      } else samples[i].v = 0;
    }
  }
  return { samples, alignment: reg.info };
}
