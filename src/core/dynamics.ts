// 车辆动力学 + 圈速速度包络（点质量模型，自研）
//  - 侧向：v_lat = sqrt(a_lat / |κ|)，a_lat = μ·g
//  - 纵向制动：v_i ≤ sqrt(v_{i+1}² + 2·a_brake·ds)
//  - 纵向驱动：v_i ≤ sqrt(v_{i-1}² + 2·a_drive(v)·ds)，a_drive 受功率与牵引极限约束
// 闭合环上用前后扫掠迭代松弛求稳态速度剖面
import type { GpsSample, Vehicle } from './types';
import { G, clamp } from './math';

const RHO_AIR = 1.225; // 空气密度 kg/m³

/** 车手/状态对车辆极限的利用系数（种子学员模拟用；最优线恒为 1） */
export interface DriverFactors {
  lat: number; // 侧向抓地利用
  brake: number; // 制动减速度利用
  drive: number; // 驱动加速度利用
}

export const FULL_FACTORS: DriverFactors = { lat: 1, brake: 1, drive: 1 };

/** 车辆平衡最高车速 m/s（功率 = 滚动阻力 + 空气阻力） */
export function topSpeed(v: Vehicle): number {
  const m = v.massKg;
  const fRoll = v.crr * m * G;
  const aeroK = 0.5 * RHO_AIR * v.cdA;
  const powerW = v.powerKw * 1000;
  let lo = 0.5;
  let hi = 60;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    const resist = fRoll * mid + aeroK * mid * mid * mid; // 阻力功率
    if (resist < powerW) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** 指定车速下的净驱动加速度 m/s²（含阻力、功率上限、牵引极限） */
export function driveAccel(v: Vehicle, speed: number, f: DriverFactors = FULL_FACTORS): number {
  const m = v.massKg;
  const fRoll = v.crr * m * G;
  const aeroForce = 0.5 * RHO_AIR * v.cdA * speed * speed;
  const resistAcc = (fRoll + aeroForce) / m;
  const powerAcc = (v.powerKw * 1000) / (m * Math.max(speed, 1.0));
  const tractionCap = v.gripMu * G * 0.95 * f.drive;
  return Math.min(powerAcc, tractionCap) * f.drive - resistAcc;
}

export interface SpeedSolution {
  /** 各站速度 m/s */
  v: number[];
  /** 每段（i -> i+1）用时 s */
  segTime: number[];
  /** 各站从 q=0 起的累计时间 s（长度 n，t[0]=0） */
  cumTime: number[];
  /** 总圈速 s */
  lapTime: number;
  /** 求解迭代次数 */
  iterations: number;
}

/**
 * 求解闭合路径的速度剖面。
 * @param kappa 各站曲率（1/m，带符号）
 * @param ds 站间距 m
 */
export function solveSpeed(
  kappa: number[],
  ds: number,
  vehicle: Vehicle,
  factors: DriverFactors = FULL_FACTORS
): SpeedSolution {
  const n = kappa.length;
  const aLat = vehicle.gripMu * G * factors.lat;
  const aBrake = vehicle.gripMu * G * vehicle.brakeMuFactor * factors.brake;
  const vTop = topSpeed(vehicle);

  const v = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const k = Math.max(Math.abs(kappa[i]), 1e-5);
    const vLat = Math.sqrt(aLat / k);
    v[i] = Math.min(vLat, vTop);
  }

  let iterations = 0;
  for (let iter = 0; iter < 12; iter++) {
    iterations = iter + 1;
    let maxChange = 0;
    // 后向扫掠：制动约束（沿行驶反方向传播弯前限速）
    for (let i = n - 1; i >= 0; i--) {
      const nx = (i + 1) % n;
      const vb = Math.sqrt(v[nx] * v[nx] + 2 * aBrake * ds);
      const nv = Math.min(v[i], vb);
      maxChange = Math.max(maxChange, Math.abs(nv - v[i]));
      v[i] = nv;
    }
    // 前向扫掠：驱动约束
    for (let i = 0; i < n; i++) {
      const pv = (i - 1 + n) % n;
      const ad = driveAccel(vehicle, v[pv], factors);
      const vd = Math.sqrt(Math.max(0, v[pv] * v[pv] + 2 * ad * ds));
      const nv = Math.min(v[i], vd);
      maxChange = Math.max(maxChange, Math.abs(nv - v[i]));
      v[i] = nv;
    }
    if (maxChange < 1e-4) break;
  }

  const segTime = new Array<number>(n);
  const cumTime = new Array<number>(n).fill(0);
  let T = 0;
  for (let i = 0; i < n; i++) {
    const nx = (i + 1) % n;
    const dt = ds * (1 / v[i] + 1 / v[nx]) / 2;
    segTime[i] = dt;
    T += dt;
    if (nx !== 0) cumTime[nx] = T;
  }
  return { v, segTime, cumTime, lapTime: T, iterations };
}

/** 段减速度（进入第 i 站所在段）m/s²，正值=制动 */
export function segmentDecel(v: number[], i: number, ds: number): number {
  const n = v.length;
  const p = (i - 1 + n) % n;
  return (v[p] * v[p] - v[i] * v[i]) / (2 * ds);
}

export interface BrakeZone {
  /** 刹车起始站下标 */
  iBrake: number;
  /** 弯心（最低速）站下标 */
  iApex: number;
  /** 刹车点距弯心的弧长距离 m */
  brakeDistM: number;
  /** 刹车区平均减速度 */
  decel: number;
  /** 是否真的触发制动（false=高速弯收油/全油） */
  hard: boolean;
  /** 窗口内最高速站（无刹车时的收油点） */
  iPeak: number;
  /** 收油点距弯心距离 m */
  peakDistM: number;
}

const modN = (i: number, n: number): number => ((i % n) + n) % n;

/**
 * 在速度剖面上检测某弯的刹车点：从弯心向弯前扫描硬制动段，
 * 找到制动区起点（速度峰值/刹车施加处）。
 */
export function detectBrakeZone(
  v: number[],
  ds: number,
  iApex: number,
  maxLookM = 75
): BrakeZone {
  const n = v.length;
  const maxK = Math.max(4, Math.round(maxLookM / ds));
  const decelAt = (i: number): number => segmentDecel(v, modN(i, n), ds);

  let iPeak = iApex;
  let peakV = v[iApex];
  for (let k = 1; k <= maxK; k++) {
    const i = modN(iApex - k, n);
    if (v[i] > peakV) {
      peakV = v[i];
      iPeak = i;
    }
  }
  const peakDistM = Math.min(maxLookM + 5, modN(iApex - iPeak, n) * ds);

  let earliestBack = 0;
  let weak = 0;
  let sumD = 0;
  let cntD = 0;
  for (let k = 0; k < maxK; k++) {
    const d = decelAt(iApex - k);
    if (d > 1.2) {
      earliestBack = k;
      sumD += d;
      cntD++;
      weak = 0;
    } else {
      weak++;
      if (weak >= 6) break;
    }
  }
  const hard = cntD >= 3;
  const brakeBack = hard ? earliestBack : Math.round(peakDistM / ds);
  const iBrake = modN(iApex - brakeBack, n);
  return {
    iBrake,
    iApex,
    brakeDistM: brakeBack * ds,
    decel: hard ? clamp(sumD / cntD, 0, 16) : 0,
    hard,
    iPeak,
    peakDistM,
  };
}

/**
 * 把等弧长路径 + 速度剖面按固定时间间隔重采样为 GPS 样式采样。
 * 生成的时间戳与位置严格对应（回放时钟即 GPS 时间）。
 */
export function traceToGps(
  points: { x: number; z: number }[],
  v: number[],
  ds: number,
  lapTime: number,
  hz: number,
  opts: { noiseM?: number; rng?: () => number; speedNoise?: number } = {}
): GpsSample[] {
  const n = points.length;
  const noise = opts.noiseM ?? 0;
  const rng = opts.rng;
  const dt = 1 / hz;
  // 弧长 -> 累计时间（含闭合段 n-1 -> 0）
  const qArr: number[] = new Array(n + 1);
  const tArr: number[] = new Array(n + 1);
  for (let i = 0; i < n; i++) {
    qArr[i] = i * ds;
    tArr[i] = i === 0 ? 0 : tArr[i - 1] + ds * (1 / v[i - 1] + 1 / v[i]) / 2;
  }
  qArr[n] = n * ds;
  tArr[n] = lapTime;

  const posAtQ = (q: number): { x: number; z: number; v: number } => {
    const qq = clamp(q, 0, n * ds);
    const fi = qq / ds;
    const i0 = Math.min(n - 1, Math.floor(fi));
    const t = fi - i0;
    const a = points[i0];
    const b = points[(i0 + 1) % n];
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      v: v[i0] + (v[(i0 + 1) % n] - v[i0]) * t,
    };
  };
  const qAtT = (t: number): number => {
    const tt = clamp(t, 0, lapTime);
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tArr[mid] <= tt) lo = mid;
      else hi = mid;
    }
    const span = tArr[hi] - tArr[lo] || 1;
    const f = clamp((tt - tArr[lo]) / span, 0, 1);
    return qArr[lo] + (qArr[hi] - qArr[lo]) * f;
  };

  const samples: GpsSample[] = [];
  const count = Math.floor(lapTime * hz);
  for (let k = 0; k <= count; k++) {
    const t = k * dt;
    if (t > lapTime + 1e-6) break;
    const q = qAtT(Math.min(t, lapTime));
    const p = posAtQ(q);
    let x = p.x;
    let z = p.z;
    if (noise > 0 && rng) {
      // GPS 位置噪声（米），近似各向同性
      x += (rng() * 2 - 1) * noise;
      z += (rng() * 2 - 1) * noise;
    }
    const speedJitter = opts.speedNoise ?? 0;
    const vv = p.v * (1 + (rng ? (rng() * 2 - 1) * speedJitter : 0));
    samples.push({ t: Math.min(t, lapTime), x, z, v: Math.max(0, vv) });
  }
  // 确保末点精确落在圈速终点
  const last = samples[samples.length - 1];
  if (Math.abs(last.t - lapTime) > 1e-6) {
    samples.push({ t: lapTime, x: points[0].x, z: points[0].z, v: v[0] });
  } else {
    last.x = points[0].x;
    last.z = points[0].z;
    last.t = lapTime;
  }
  return samples;
}
