// 最优行车线优化器（自研，v2）
// 表示：横向偏移剖面 off(s) 用环形均匀控制节点 + Catmull-Rom 平滑插值表示，
//       节点值限定在路面可用半宽内，保证走线平滑且不离赛道。
// 搜索：以“外侧-弯心-外侧”关键帧启发式剖面采样出的节点为初值，
//       以动力学圈速为目标，逐节点坐标爬山（步长 1.1/0.45/0.15m 三轮），
//       每步重算走线曲率与速度包络；最后与中心线基线取优。
// 刹车点：对每个弯在弯心附近窄窗口定位最低速站，再沿弯前局部窗口扫描制动区起点，
//       扫描距离受相邻弯间距约束，避免近弯互相污染。
import type {
  BrakePoint,
  ProfilePoint,
  RacingLine,
  TrackData,
  Vehicle,
} from './types';
import { clamp, kmh, resampleClosed, computeFrames } from './math';
import { solveSpeed, detectBrakeZone, type SpeedSolution, type DriverFactors, FULL_FACTORS } from './dynamics';
import { pointAtOffset } from './track';

export interface CornerLineTuning {
  apexFrac?: number;
  outFrac?: number;
  leadIn?: number;
  leadOut?: number;
}

export interface LineParams {
  apexFrac: number;
  outFrac: number;
  leadIn: number;
  leadOut: number;
  margin: number;
  corners?: Record<string, CornerLineTuning>;
}

export const DEFAULT_LINE_PARAMS: LineParams = {
  apexFrac: 0.94,
  outFrac: 0.82,
  leadIn: 15,
  leadOut: 17,
  margin: 0.62,
};

/** 走线节点间距 m */
export const NODE_SPACING = 11;

interface KeyFrame {
  u: number;
  v: number;
}

/** 由关键帧参数构建中心线各站的横向偏移剖面（启发式初值 / 学员线用） */
export function buildOffsetProfile(track: TrackData, params: LineParams): number[] {
  const n = track.samples.length;
  const L = track.length;
  const ds = track.ds;
  const half = Math.max(1.2, track.def.width / 2 - params.margin);

  const keys: KeyFrame[] = [];
  for (const c of track.corners) {
    const t = params.corners?.[c.id] ?? {};
    const apexFrac = t.apexFrac ?? params.apexFrac;
    const outFrac = t.outFrac ?? params.outFrac;
    const leadIn = t.leadIn ?? params.leadIn;
    const leadOut = t.leadOut ?? params.leadOut;
    const apexV = c.sign * half * clamp(apexFrac, 0.3, 1.05);
    const outV = -c.sign * half * clamp(outFrac, 0.2, 1.05);
    keys.push({ u: c.sApex - leadIn, v: outV });
    keys.push({ u: c.sApex, v: apexV });
    keys.push({ u: c.sApex + leadOut, v: outV });
  }
  if (keys.length === 0) return new Array(n).fill(0);

  const norm = keys
    .map((k) => ({ u: ((k.u % L) + L) % L, v: k.v }))
    .sort((a, b) => a.u - b.u);
  const merged: KeyFrame[] = [];
  for (const k of norm) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.u - k.u) < 0.5) last.v = (last.v + k.v) / 2;
    else merged.push({ ...k });
  }
  const ext: KeyFrame[] = [];
  for (const k of merged) {
    ext.push({ u: k.u - L, v: k.v });
    ext.push({ u: k.u, v: k.v });
    ext.push({ u: k.u + L, v: k.v });
  }
  ext.sort((a, b) => a.u - b.u);

  const crScalar = (v0: number, v1: number, v2: number, v3: number, t: number): number =>
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t * t +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t * t * t);

  const off = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    let lo = 0;
    let hi = ext.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ext[mid].u <= s) lo = mid;
      else hi = mid;
    }
    const j = lo;
    const k1 = ext[j];
    const k2 = ext[j + 1] ?? k1;
    const k0 = ext[j - 1] ?? k1;
    const k3 = ext[j + 2] ?? k2;
    const span = k2.u - k1.u || 1;
    const t = clamp((s - k1.u) / span, 0, 1);
    let v = crScalar(k0.v, k1.v, k2.v, k3.v, t);
    off[i] = clamp(v, -half * 1.02, half * 1.02);
  }
  const w = 2;
  const smoothed = off.slice();
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += off[(i + k + n) % n];
    smoothed[i] = clamp(sum / (2 * w + 1), -half, half);
  }
  return smoothed;
}

/** 控制节点数量（沿赛道每 NODE_SPACING 米一个） */
export function nodeCount(track: TrackData): number {
  return clamp(Math.round(track.length / NODE_SPACING), 22, 96);
}

/** 从偏移剖面采样环形均匀节点值 */
export function sampleNodes(track: TrackData, offsets: number[], N: number): number[] {
  const n = track.samples.length;
  const ds = track.ds;
  const nodes: number[] = [];
  for (let k = 0; k < N; k++) {
    const s = (k * track.length) / N;
    const i = clamp(Math.round(s / ds), 0, n - 1);
    nodes.push(offsets[i]);
  }
  return nodes;
}

/** 由环形均匀节点（Catmull-Rom）重建各中心站偏移剖面 */
export function profileFromNodes(track: TrackData, nodes: number[], half: number): number[] {
  const n = track.samples.length;
  const ds = track.ds;
  const L = track.length;
  const N = nodes.length;
  const delta = L / N;
  const cr = (v0: number, v1: number, v2: number, v3: number, t: number): number =>
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t * t +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t * t * t);
  const off = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    const fk = s / delta;
    const k1 = Math.floor(fk) % N;
    const t = fk - Math.floor(fk);
    const v = cr(
      nodes[(k1 - 1 + N) % N],
      nodes[k1],
      nodes[(k1 + 1) % N],
      nodes[(k1 + 2) % N],
      t
    );
    off[i] = clamp(v, -half, half);
  }
  return off;
}

export interface LineEvaluation {
  offsets: number[];
  points: ProfilePoint[];
  ds: number;
  length: number;
  solution: SpeedSolution;
  lapTime: number;
}

/** 给定偏移剖面，构造走线并计算圈速 */
export function evaluateOffsets(
  track: TrackData,
  vehicle: Vehicle,
  offsets: number[],
  factors: DriverFactors = FULL_FACTORS
): LineEvaluation {
  const pathPoly = track.samples.map((s, i) => ({
    x: s.x + s.rx * offsets[i],
    z: s.z + s.rz * offsets[i],
  }));
  const rs = resampleClosed(pathPoly, track.ds);
  const fr = computeFrames(rs.points, rs.ds, 3);
  const solution = solveSpeed(fr.kappa, rs.ds, vehicle, factors);
  const points: ProfilePoint[] = rs.points.map((p, i) => ({
    x: p.x,
    z: p.z,
    q: i * rs.ds,
    kappa: fr.kappa[i],
    v: solution.v[i],
  }));
  return { offsets, points, ds: rs.ds, length: rs.length, solution, lapTime: solution.lapTime };
}

const yieldToUi = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export interface OptimizeOptions {
  onProgress?: (phase: string, done: number, total: number) => void;
}

/** 相邻弯心沿弧长间距（用于刹车扫描局部化） */
function prevCornerGap(track: TrackData, index: number): number {
  const m = track.corners.length;
  if (m < 2) return track.length;
  const c = track.corners[index];
  const prev = track.corners[(index - 1 + m) % m];
  let gap = c.sApex - prev.sApex;
  if (gap < 0) gap += track.length;
  return gap;
}

/** 为单个弯提取刹车点（局部窗口，防近弯污染） */
function extractBrakePoint(
  track: TrackData,
  cIndex: number,
  finalOffsets: number[],
  ev: LineEvaluation
): BrakePoint {
  const c = track.corners[cIndex];
  const target = pointAtOffset(track, c.sApex, finalOffsets[c.index] ?? 0);
  const P = ev.points;
  const nP = P.length;
  let iGuess = 0;
  let bd = Infinity;
  for (let i = 0; i < nP; i++) {
    const d2 = (P[i].x - target.x) ** 2 + (P[i].z - target.z) ** 2;
    if (d2 < bd) {
      bd = d2;
      iGuess = i;
    }
  }
  // 弯心：锚点 ±8m 内最低速
  const apexWin = Math.round(8 / ev.ds);
  let iApex = iGuess;
  let minV = Infinity;
  for (let k = -apexWin; k <= apexWin; k++) {
    const idx = (iGuess + k + nP) % nP;
    if (ev.solution.v[idx] < minV) {
      minV = ev.solution.v[idx];
      iApex = idx;
    }
  }
  // 刹车扫描距离受相邻弯间距约束
  const gap = prevCornerGap(track, cIndex);
  const lookM = clamp(gap * 0.62, 12, 70);
  const bz = detectBrakeZone(ev.solution.v, ev.ds, iApex, lookM);
  const bp = P[bz.iBrake];
  const ap = P[bz.iApex];
  return {
    cornerId: c.id,
    cornerName: c.name,
    x: bp.x,
    z: bp.z,
    q: bp.q,
    apexX: ap.x,
    apexZ: ap.z,
    distanceToApex: Math.round(bz.brakeDistM * 10) / 10,
    approachSpeedKmh: Math.round(kmh(bz.hard ? ev.solution.v[bz.iBrake] : ev.solution.v[bz.iPeak])),
    apexSpeedKmh: Math.round(kmh(ev.solution.v[bz.iApex])),
    decel: Math.round(bz.decel * 10) / 10,
    noBrake: !bz.hard,
  };
}

/** 单起点逐节点坐标爬山（确定性） */
async function hillClimbNodes(
  track: TrackData,
  vehicle: Vehicle,
  half: number,
  startNodes: number[],
  onProgress?: (phase: string, done: number, total: number) => void,
  phaseLabel = '优化走线节点'
): Promise<{ nodes: number[]; time: number; evals: number }> {
  let evals = 0;
  const N = startNodes.length;
  const rebuild = (nv: number[]): LineEvaluation => {
    evals++;
    return evaluateOffsets(track, vehicle, profileFromNodes(track, nv, half));
  };
  const nodes = startNodes.slice();
  let bestTime = rebuild(nodes).lapTime;
  const stepSizes = [0.9, 0.4, 0.15];
  const budget = stepSizes.length * 3 * N * 2;
  let done = 0;
  for (const d of stepSizes) {
    for (let sweep = 0; sweep < 3; sweep++) {
      let acceptedAny = false;
      for (let k = 0; k < N; k++) {
        const cur = nodes[k];
        let bestV = cur;
        let bestT = bestTime;
        for (const cand of [clamp(cur - d, -half, half), clamp(cur + d, -half, half)]) {
          if (Math.abs(cand - cur) < 1e-6) continue;
          const trial = nodes.slice();
          trial[k] = cand;
          const ev = rebuild(trial);
          done++;
          onProgress?.(phaseLabel, done, budget);
          if (ev.lapTime < bestT - 1e-4) {
            bestT = ev.lapTime;
            bestV = cand;
          }
          if (evals % 24 === 0) await yieldToUi();
        }
        if (bestV !== cur) {
          nodes[k] = bestV;
          bestTime = bestT;
          acceptedAny = true;
        }
      }
      if (!acceptedAny) break;
    }
  }
  return { nodes, time: bestTime, evals };
}

/** 优化最优线（异步，分段让出主线程以便 UI 显示进度） */
export async function optimizeLine(
  track: TrackData,
  vehicle: Vehicle,
  opts: OptimizeOptions = {}
): Promise<RacingLine> {
  let evaluations = 0;
  const t0 = performance.now();
  const half = Math.max(1.2, track.def.width / 2 - DEFAULT_LINE_PARAMS.margin);

  // 中心线基线
  const zeroOff = new Array(track.samples.length).fill(0);
  const centerEval = evaluateOffsets(track, vehicle, zeroOff);
  evaluations++;

  const N = nodeCount(track);
  // 起点 A：关键帧“外-心-外”启发式线采样节点（技术弯收益大）
  const heuristic = buildOffsetProfile(track, DEFAULT_LINE_PARAMS);
  const seedHeuristic = sampleNodes(track, heuristic, N);
  // 起点 B：中心线零偏移（高速大弧赛道的温和优化从这里出发）
  const seedCenter = new Array<number>(N).fill(0);

  opts.onProgress?.('搜索最优走线（启发式起点）', 0, 1);
  const rA = await hillClimbNodes(track, vehicle, half, seedHeuristic, opts.onProgress, '精修赛车线');
  evaluations += rA.evals;
  opts.onProgress?.('搜索最优走线（中心线起点）', 0, 1);
  const rB = await hillClimbNodes(track, vehicle, half, seedCenter, opts.onProgress, '精修赛车线');
  evaluations += rB.evals;

  const winner = rA.time <= rB.time ? rA : rB;
  let finalOffsets = profileFromNodes(track, winner.nodes, half);
  let final = evaluateOffsets(track, vehicle, finalOffsets);
  evaluations++;
  // 与中心线显式取优（安全网）
  if (centerEval.lapTime < final.lapTime - 1e-6) {
    finalOffsets = zeroOff;
    final = centerEval;
  }

  const brakePoints: BrakePoint[] = track.corners.map((_, ci) =>
    extractBrakePoint(track, ci, finalOffsets, final)
  );

  const nP = final.points.length;
  const sectorTimes: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.round((k * nP) / 4);
    const b = Math.round(((k + 1) * nP) / 4);
    let t = 0;
    for (let i = a; i < b; i++) t += final.solution.segTime[i % nP];
    sectorTimes.push(t);
  }

  return {
    trackId: track.def.id,
    vehicleId: vehicle.id,
    points: final.points,
    length: final.length,
    ds: final.ds,
    offsets: finalOffsets,
    lapTime: final.lapTime,
    centerlineLapTime: centerEval.lapTime,
    brakePoints,
    sectorTimes,
    evaluations,
    optimizeMs: performance.now() - t0,
  };
}
