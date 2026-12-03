// 学员圈 vs 最优线：统一到中心线弧长轴后做逐弯/逐扇区时间差与轨迹偏差分析
import type {
  CompareResult,
  CornerDelta,
  LapRecord,
  RacingLine,
  TrackData,
} from './types';
import { interpSeries, kmh, projectToPolyline, clamp } from './math';
import { alignTraceToStart, polylineCum } from './gps';
import { detectBrakeZone } from './dynamics';

interface GridCurve {
  s: number[];
  t: number[];
  v: number[];
  lat: number[];
}

/**
 * 把带 (s,t,v,lat) 的散点整理为按 s 递增的曲线。
 * 注意：s 使用 alignTraceToStart 输出的“相对起点线展开”坐标（首圈 s∈[0,L]，
 * 环接缝的起点/终点分别在 s≈0 与 s≈L），不能再对 L 取模，否则首尾同位置点会被错误合并。
 */
function toGridCurve(
  pts: { s: number; tau: number; v: number; lat: number }[],
  L: number
): GridCurve {
  const sorted = pts
    .filter((p) => isFinite(p.s) && isFinite(p.tau))
    .map((p) => ({ ...p, s: clamp(p.s, -2, L + 2) }))
    .sort((a, b) => a.s - b.s);
  // 合并弧长极近的重复投影点（GPS 抖动）；首尾环接缝在展开坐标下相距 L，不会被合并
  const s: number[] = [];
  const t: number[] = [];
  const v: number[] = [];
  const lat: number[] = [];
  for (const p of sorted) {
    if (s.length && Math.abs(p.s - s[s.length - 1]) < 0.05) {
      t[t.length - 1] = (t[t.length - 1] + p.tau) / 2;
      v[v.length - 1] = (v[v.length - 1] + p.v) / 2;
      lat[lat.length - 1] = (lat[lat.length - 1] + p.lat) / 2;
    } else {
      s.push(p.s);
      t.push(p.tau);
      v.push(p.v);
      lat.push(p.lat);
    }
  }
  return { s, t, v, lat };
}

function valAt(c: GridCurve, field: 't' | 'v' | 'lat', s: number): number {
  return interpSeries(c.s, c[field], s);
}

/** 最优线剖面投影到中心线弧长轴，构造时间/速度/横向偏移曲线 */
function optimalGridCurve(track: TrackData, opt: RacingLine): GridCurve {
  const poly = track.samples.map((sm) => ({ x: sm.x, z: sm.z }));
  const cum = polylineCum(poly);
  const L = track.length;
  const rawS: number[] = [];
  for (const p of opt.points) {
    const pr = projectToPolyline({ x: p.x, z: p.z }, poly, cum);
    rawS.push(pr.s);
  }
  // 展开并把起点对齐到 s≈0
  const unw: number[] = [rawS[0]];
  for (let i = 1; i < rawS.length; i++) {
    let d = rawS[i] - rawS[i - 1];
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    unw.push(unw[i - 1] + d);
  }
  const baseK = Math.round(unw[0] / L);
  const s = unw.map((u) => u - baseK * L);
  // 累计时间
  const t: number[] = [0];
  for (let i = 1; i < opt.points.length; i++) {
    const dt = opt.ds * (1 / opt.points[i - 1].v + 1 / opt.points[i].v) / 2;
    t.push(t[i - 1] + dt);
  }
  const v = opt.points.map((p) => p.v);
  const lat = opt.points.map((p, i) => {
    const center = track.samples[Math.min(track.samples.length - 1, Math.round((s[i] % L) / track.ds))];
    return (p.x - center.x) * center.rx + (p.z - center.z) * center.rz;
  });
  // 按 s 排序（理论上单调）
  const idx = s.map((_, i) => i).sort((a, b) => s[a] - s[b]);
  return { s: idx.map((i) => s[i]), t: idx.map((i) => t[i]), v: idx.map((i) => v[i]), lat: idx.map((i) => lat[i]) };
}

export function compareLap(
  track: TrackData,
  optimal: RacingLine,
  lap: LapRecord
): CompareResult {
  const L = track.length;
  const aligned = alignTraceToStart(track, lap.samples);
  const stuCurve = toGridCurve(aligned.points, L);
  const optCurve = optimalGridCurve(track, optimal);

  // 统一 1m 网格
  const gridStep = 1;
  const gridS: number[] = [];
  for (let s = 0; s < L; s += gridStep) gridS.push(s);

  const timeCurve = gridS.map((s) => ({
    s,
    student: Math.max(0, valAt(stuCurve, 't', s) - valAt(stuCurve, 't', 0)),
    optimal: Math.max(0, valAt(optCurve, 't', s) - valAt(optCurve, 't', 0)),
  }));
  const speedCurve = gridS.map((s) => ({
    s,
    student: valAt(stuCurve, 'v', s),
    optimal: valAt(optCurve, 'v', s),
  }));
  const deviationCurve = gridS.map((s) => {
    const ci = Math.min(track.samples.length - 1, Math.round(s / track.ds));
    const optOff = optimal.offsets[ci] ?? 0;
    const stuLat = valAt(stuCurve, 'lat', s);
    return { s, dev: stuLat - optOff };
  });

  const tStu = (s: number) => valAt(stuCurve, 't', s) - valAt(stuCurve, 't', 0);
  const tOpt = (s: number) => valAt(optCurve, 't', s) - valAt(optCurve, 't', 0);
  const vStu = (s: number) => valAt(stuCurve, 'v', s);
  const vOpt = (s: number) => valAt(optCurve, 'v', s);

  // 学生速度的 1m 网格（供刹车检测）
  const vGridStu: number[] = gridS.map((s) => Math.max(0, vStu(s)));
  const vGridOpt: number[] = gridS.map((s) => Math.max(0, vOpt(s)));

  const optBrakeS = new Map<string, number>();
  const poly = track.samples.map((sm) => ({ x: sm.x, z: sm.z }));
  for (const bp of optimal.brakePoints) {
    const pr = projectToPolyline({ x: bp.x, z: bp.z }, poly);
    optBrakeS.set(bp.cornerId, pr.s);
  }

  const corners: CornerDelta[] = track.corners.map((c, ci) => {
    const wrap = c.sStart > c.sEnd;
    const segTimeStu = wrap
      ? tStu(L) - tStu(c.sStart) + tStu(c.sEnd) - tStu(0)
      : tStu(c.sEnd) - tStu(c.sStart);
    const segTimeOpt = wrap
      ? tOpt(L) - tOpt(c.sStart) + tOpt(c.sEnd) - tOpt(0)
      : tOpt(c.sEnd) - tOpt(c.sStart);

    // 弯内最大横向偏差（相对中心线）
    let maxOffset = 0;
    for (const g of gridS) {
      const inside = wrap ? g >= c.sStart || g <= c.sEnd : g >= c.sStart && g <= c.sEnd;
      if (inside) maxOffset = Math.max(maxOffset, Math.abs(valAt(stuCurve, 'lat', g)));
    }

    // 刹车点偏差（沿中心弧长，正=学员更晚刹车）；扫描窗口受相邻弯间距约束
    let brakeDeltaM: number | null = null;
    const prev = track.corners[(ci - 1 + track.corners.length) % track.corners.length];
    let gapApex = c.sApex - prev.sApex;
    if (gapApex < 0) gapApex += L;
    const lookM = Math.max(12, Math.min(70, gapApex * 0.62));
    const iApexGrid = Math.min(gridS.length - 1, Math.round(c.sApex / gridStep));
    const bzStu = detectBrakeZone(vGridStu, gridStep, iApexGrid, lookM);
    const stuBrakeS = bzStu.iBrake * gridStep;
    const obS = optBrakeS.get(c.id);
    if (obS !== undefined && bzStu.hard) {
      let d = stuBrakeS - obS;
      while (d > L / 2) d -= L;
      while (d < -L / 2) d += L;
      brakeDeltaM = Math.round(d * 10) / 10;
    }

    // 入弯 / 弯心速度差
    const entryDelta = kmh(vStu(c.sStart) - vOpt(c.sStart));
    let minStu = Infinity;
    let minOpt = Infinity;
    for (const g of gridS) {
      const inside = wrap ? g >= c.sStart || g <= c.sEnd : g >= c.sStart && g <= c.sEnd;
      if (inside) {
        minStu = Math.min(minStu, vStu(g));
        minOpt = Math.min(minOpt, vOpt(g));
      }
    }
    const apexDelta = kmh(minStu - minOpt);

    return {
      cornerId: c.id,
      cornerName: c.name,
      sStart: c.sStart,
      sEnd: c.sEnd,
      studentTime: segTimeStu,
      optimalTime: segTimeOpt,
      delta: segTimeStu - segTimeOpt,
      maxOffset,
      brakeDeltaM,
      entrySpeedDeltaKmh: Math.round(entryDelta),
      apexSpeedDeltaKmh: Math.round(apexDelta),
    };
  });

  // 4 固定扇区
  const sectors = [0, 1, 2, 3].map((k) => {
    const a = (k * L) / 4;
    const b = ((k + 1) * L) / 4;
    const student = tStu(b) - tStu(a);
    const optimal = tOpt(b) - tOpt(a);
    return { label: `第${k + 1}扇区`, student, optimal, delta: student - optimal };
  });

  return {
    trackId: track.def.id,
    studentId: lap.studentId,
    lapId: lap.id,
    vehicleId: lap.vehicleId,
    optimal,
    lap,
    studentTotal: lap.totalTime,
    optimalTotal: optimal.lapTime,
    totalDelta: lap.totalTime - optimal.lapTime,
    corners,
    sectors,
    timeCurve,
    speedCurve,
    deviationCurve,
  };
}

/** 学员在某赛道的圈速统计 */
export function lapConsistency(laps: LapRecord[]): { best: number; avg: number; std: number; count: number } {
  const times = laps.map((l) => l.totalTime).filter((t) => t > 0);
  if (!times.length) return { best: 0, avg: 0, std: 0, count: 0 };
  const best = Math.min(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const std = Math.sqrt(times.reduce((a, b) => a + (b - avg) ** 2, 0) / times.length);
  return { best, avg, std, count: times.length };
}
