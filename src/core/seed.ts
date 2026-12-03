// 内置学员与测试圈速数据生成（确定性种子）
// 学员线模型：以全局最优线剖面为基准，按技能分做“保真度缩放 + 低频平滑误差”，
// 叠加动力学极限利用系数；因此学员最好圈必然慢于同车型最优线，且差距可校准、圈间有自然波动。
// scripts/calibrate.ts 用同一套函数做硬校验；应用首次启动时也走同一流程写入 IndexedDB。
import type {
  GpsSample,
  LapRecord,
  RacingLine,
  Student,
  TrackData,
  Vehicle,
} from './types';
import { clamp, mulberry32 } from './math';
import {
  evaluateOffsets,
  nodeCount,
  profileFromNodes,
  type LineParams,
} from './optimizer';
import { traceToGps, type DriverFactors } from './dynamics';
import { localToGeo } from './gps';

export interface StudentSeed {
  id: string;
  name: string;
  group: Student['group'];
  age?: number;
  color: number;
  vehicleId: string;
  /** 最好圈相对最优圈的目标慢幅（分数，如 0.06 = 慢 6%） */
  targetBestGap: number;
  joinedAt: number;
  phone?: string;
  note: string;
}

const DAY = 86400000;
const baseDate = Date.UTC(2026, 9, 12, 10, 0, 0); // 2026-10-12

export const STUDENT_SEEDS: StudentSeed[] = [
  {
    id: 'stu-lin',
    name: '林小宇',
    group: 'youth',
    age: 13,
    color: 0x4fc3f7,
    vehicleId: 'kart-junior-5hp',
    targetBestGap: 0.1,
    joinedAt: baseDate - 42 * DAY,
    note: '青少年培训班一期学员，第一次系统学走线，刹车偏早、弯心不敢贴。',
  },
  {
    id: 'stu-chen',
    name: '陈一诺',
    group: 'youth',
    age: 15,
    color: 0x7ed957,
    vehicleId: 'kart-trainer-7hp',
    targetBestGap: 0.07,
    joinedAt: baseDate - 68 * DAY,
    note: '青少年班进阶学员，走线基本成型，连续弯节奏还不稳。',
  },
  {
    id: 'stu-wang',
    name: '王强',
    group: 'corporate',
    age: 36,
    color: 0xff9f43,
    vehicleId: 'kart-corp-9hp',
    targetBestGap: 0.09,
    joinedAt: baseDate - 20 * DAY,
    phone: '138****6621',
    note: '某科技公司团建队长，平时开车多、卡丁车经验少，入弯速度偏保守。',
  },
  {
    id: 'stu-li',
    name: '李婷',
    group: 'corporate',
    age: 29,
    color: 0xe056b3,
    vehicleId: 'kart-race-13hp',
    targetBestGap: 0.04,
    joinedAt: baseDate - 150 * DAY,
    phone: '139****0873',
    note: '会员日常客，有赛道日经验，线接近最优但刹车点仍有可优化空间。',
  },
];

export function toStudent(seed: StudentSeed): Student {
  const { vehicleId: _v, targetBestGap: _g, ...s } = seed;
  void _v;
  void _g;
  return s;
}

/** 技能分 0（新手）..1（熟练） -> 动力学利用系数（走线保真在 blend 函数中处理） */
export function skillFactors(skill: number): DriverFactors {
  const s = clamp(skill, 0, 1);
  return {
    lat: 0.8 + 0.18 * s, // 0.80 .. 0.98
    brake: 0.82 + 0.16 * s, // 0.82 .. 0.98
    drive: 0.9 + 0.09 * s,
  };
}

/** 技能对应的关键帧参数（自由练习等不依赖最优线的场景用） */
export function skillLineParams(skill: number): LineParams {
  const s = clamp(skill, 0, 1);
  return {
    apexFrac: 0.6 + 0.37 * s,
    outFrac: 0.52 + 0.38 * s,
    leadIn: 9 + 11 * s,
    leadOut: 9 + 13 * s,
    margin: 0.7,
  };
}

/**
 * 从最优线剖面生成学员走线：
 *  off_stu = opt.off * faith(skill) + 平滑随机误差(skill, rng)
 * faith 越低，学员越不敢把线走到极限宽度，整体更接近保守中线。
 */
export function studentOffsetsFromOpt(
  track: TrackData,
  optOffsets: number[],
  skill: number,
  rng?: () => number
): number[] {
  const s = clamp(skill, 0, 1);
  const half = Math.max(1.2, track.def.width / 2 - 0.7);
  const faith = 0.55 + 0.42 * s; // 0.55 .. 0.97
  const base = optOffsets.map((v) => clamp(v * faith, -half, half));
  const errAmp = (1 - s) * 1.35 + 0.08;
  if (!rng || errAmp < 0.02) return base;
  const N = nodeCount(track);
  const raw = Array.from({ length: N }, () => (rng() * 2 - 1) * errAmp);
  const smooth = raw.map((_, k) => (raw[(k - 1 + N) % N] + raw[k] + raw[(k + 1) % N]) / 3);
  const errOff = profileFromNodes(track, smooth, half);
  return base.map((v, i) => clamp(v + errOff[i], -half, half));
}

/** 基于最优线的确定性学员圈时间（无随机误差），供技能校准 */
export function studentLapTimeFromOpt(
  track: TrackData,
  vehicle: Vehicle,
  opt: RacingLine,
  skill: number
): number {
  const off = studentOffsetsFromOpt(track, opt.offsets, skill);
  return evaluateOffsets(track, vehicle, off, skillFactors(skill)).lapTime;
}

/** 二分搜索技能分，使学员单圈时间接近目标 */
export function calibrateSkillToTime(
  track: TrackData,
  vehicle: Vehicle,
  opt: RacingLine,
  targetTime: number
): number {
  let lo = 0.2;
  let hi = 1.0;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const t = studentLapTimeFromOpt(track, vehicle, opt, mid);
    if (t > targetTime) lo = mid; // 技能越低越慢
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface SimulatedLap {
  totalTime: number;
  samples: GpsSample[];
  skill: number;
}

/** 生成一个学员圈（物理一致的时间戳 + 10Hz GPS 采样 + 经纬度字段） */
export function simulateStudentLap(
  track: TrackData,
  vehicle: Vehicle,
  opt: RacingLine,
  skill: number,
  rng: () => number,
  hz = 10
): SimulatedLap {
  const off = studentOffsetsFromOpt(track, opt.offsets, skill, rng);
  const ev = evaluateOffsets(track, vehicle, off, skillFactors(skill));
  const noiseM = 0.25 + (1 - skill) * 0.4;
  const samples = traceToGps(ev.points, ev.solution.v, ev.ds, ev.lapTime, hz, {
    noiseM,
    rng,
    speedNoise: 0.012,
  });
  for (const sm of samples) {
    const g = localToGeo({ x: sm.x, z: sm.z }, track.def.geo);
    sm.lat = g.lat;
    sm.lon = g.lon;
  }
  return { totalTime: ev.lapTime, samples, skill };
}

/** 生成某学员在某赛道的一组圈（5 圈，含进步趋势与随机波动） */
export function generateStudentLaps(
  track: TrackData,
  vehicle: Vehicle,
  seed: StudentSeed,
  opt: RacingLine,
  rngSeed: number
): LapRecord[] {
  const rng = mulberry32(rngSeed);
  // 名义目标：让“最好圈”落在 targetBestGap 附近；5 圈波动带来约 1~2% 提速
  const nominalGap = seed.targetBestGap + 0.01;
  const targetNominal = opt.lapTime * (1 + nominalGap);
  const baseSkill = calibrateSkillToTime(track, vehicle, opt, targetNominal);

  const laps: LapRecord[] = [];
  const lapCount = 5;
  const sessionDate = baseDate + (rngSeed % 20) * DAY;
  for (let lapNo = 1; lapNo <= lapCount; lapNo++) {
    const trend = (lapNo - 1) * 0.008; // 圈间轻微进步
    const jitter = (rng() * 2 - 1) * 0.02;
    const skill = clamp(baseSkill + trend + jitter, 0.25, 0.995);
    const sim = simulateStudentLap(track, vehicle, opt, skill, rng);
    laps.push({
      id: `lap-${seed.id}-${track.def.id}-${lapNo}`,
      studentId: seed.id,
      trackId: track.def.id,
      vehicleId: vehicle.id,
      lapNo,
      date: sessionDate + lapNo * 7 * 60000,
      source: 'seed',
      totalTime: Math.round(sim.totalTime * 1000) / 1000,
      hz: 10,
      samples: sim.samples,
      alignment: {
        rotation: 0,
        tx: 0,
        tz: 0,
        meanDist: 0,
        method: '种子数据：基于最优线生成的赛道局部坐标（含经纬度字段）',
      },
      note: lapNo === lapCount ? '本会话最好圈' : undefined,
    });
  }
  return laps;
}

export interface SeedDataset {
  students: Student[];
  laps: LapRecord[];
}

/** 基于“赛道×车型 -> 最优线”映射构建完整种子数据集（应用首启与校准脚本共用） */
export function buildSeedDatasetFromOpt(
  tracks: TrackData[],
  vehicles: Vehicle[],
  optMap: Map<string, RacingLine>
): SeedDataset {
  const students = STUDENT_SEEDS.map(toStudent);
  const laps: LapRecord[] = [];
  for (const seed of STUDENT_SEEDS) {
    const vehicle = vehicles.find((v) => v.id === seed.vehicleId) ?? vehicles[0];
    for (const track of tracks) {
      const key = `${track.def.id}:${vehicle.id}`;
      const opt = optMap.get(key);
      if (!opt) throw new Error(`缺少最优线: ${key}`);
      const rngSeed = hashStr(`${seed.id}:${track.def.id}`);
      laps.push(...generateStudentLaps(track, vehicle, seed, opt, rngSeed));
    }
  }
  return { students, laps };
}

/** 生成“自由练习”圈（胎痕累积按钮用）：以当前最优线为基准、技能随机 */
export function generatePracticeLaps(
  track: TrackData,
  vehicle: Vehicle,
  student: Student,
  opt: RacingLine,
  count: number,
  startLapNo: number,
  seedBase: number
): LapRecord[] {
  const rng = mulberry32(seedBase);
  const out: LapRecord[] = [];
  for (let k = 0; k < count; k++) {
    const skill = 0.7 + rng() * 0.25;
    const sim = simulateStudentLap(track, vehicle, opt, skill, rng);
    out.push({
      id: `lap-practice-${student.id}-${track.def.id}-${seedBase}-${k}`,
      studentId: student.id,
      trackId: track.def.id,
      vehicleId: vehicle.id,
      lapNo: startLapNo + k,
      date: Date.now(),
      source: 'practice',
      totalTime: Math.round(sim.totalTime * 1000) / 1000,
      hz: 10,
      samples: sim.samples,
      alignment: { rotation: 0, tx: 0, tz: 0, meanDist: 0, method: '练习模拟' },
    });
  }
  return out;
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
