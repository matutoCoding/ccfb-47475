// 核心领域类型定义（纯 TS，不依赖 three，可在 Node 校准脚本中直接运行）

/** 二维平面点，单位米；x 为赛道局部东向，z 为赛道局部前向（three.js 中对应 x/z 平面，y 为高度） */
export interface Pt {
  x: number;
  z: number;
}

export type TurnSign = 1 | -1; // 1 = 右弯（曲率朝局部右侧），-1 = 左弯

/** 路肩配置 */
export interface CurbConfig {
  /** 对应弯道 id（corner.id）；'all' 表示所有弯 */
  cornerId: string;
  enabled: boolean;
  /** 路肩宽度（米） */
  width: number;
  /** 0 = 仅弯心内侧，1 = 弯心内侧 + 出弯外侧 */
  bothSides: boolean;
}

/** 赛道静态定义：中心线控制点（闭合）+ 宽度 + 地理锚点 */
export interface TrackDef {
  id: string;
  name: string;
  subtitle: string;
  /** 设计长度大概范围（米），仅用于展示 */
  desc: string;
  /** 中心线控制点，闭合样条（与 centerline 二选一；centerline 优先） */
  controls?: Pt[];
  /** 直接给出的稠密中心线（圆角多边形布局生成，精确圆弧） */
  centerline?: Pt[];
  /** 路面宽度（米） */
  width: number;
  /** 采样间距（米） */
  ds: number;
  /** GPS 地理锚点：局部 +Z 朝向的方位角（度，自正北顺时针）与锚点经纬度 */
  geo: { lat: number; lon: number; yawDeg: number };
  /** 路肩默认策略（运行时按检测到的弯道生成每条 CurbConfig，用户可在赛道页覆盖） */
  curbDefault: { enabled: boolean; width: number; bothSides: boolean };
  /** 地面/环境色调主题 */
  theme: { grass: number; asphalt: number; curbRed: number; curbWhite: number };
}

/** 用户可改的赛道配置（持久化到 IndexedDB） */
export interface TrackConfig {
  trackId: string;
  width: number;
  curbs: CurbConfig[];
  updatedAt: number;
}

/** 均匀采样后的赛道几何 */
export interface TrackSample {
  x: number;
  z: number;
  /** 沿中心线弧长（米） */
  s: number;
  tx: number;
  tz: number; // 单位切向
  rx: number;
  rz: number; // 单位右法向 = (tz, -tx)
  /** 曲率 dφ/ds，φ=atan2(tx,tz)；>0 向右弯 */
  kappa: number;
}

export interface CornerInfo {
  id: string; // T1..
  index: number; // 弯心在采样数组中的下标
  sStart: number;
  sApex: number;
  sEnd: number;
  sign: TurnSign;
  /** 峰值曲率 1/m */
  peakKappa: number;
  /** 等效半径 m */
  radius: number;
  /** hairpin 发夹（R<12）/ medium 中速（R<30）/ fast 高速弯（R<80）/ sweeper 大半径 */
  kind: 'hairpin' | 'medium' | 'fast' | 'sweeper';
  /** 弯道名称（如 "1号发夹"） */
  name: string;
  /** 该弯是否有路肩（合并配置后） */
  curbEnabled: boolean;
  curbWidth: number;
  curbBothSides: boolean;
}

export interface TrackData {
  def: TrackDef;
  samples: TrackSample[];
  length: number;
  ds: number;
  corners: CornerInfo[];
  /** 中心线质心 */
  centroid: Pt;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** 车型（动力学参数） */
export interface Vehicle {
  id: string;
  name: string;
  /** 功率 kW */
  powerKw: number;
  /** 整车含车手质量 kg */
  massKg: number;
  /** 轮胎侧向附着系数 μ */
  gripMu: number;
  /** 制动附着系数（相对 gripMu 的倍数） */
  brakeMuFactor: number;
  /** 风阻系数 * 迎风面积 m² */
  cdA: number;
  /** 滚动阻力系数 */
  crr: number;
  /** 颜色（three 十六进制） */
  color: number;
  builtin?: boolean;
}

/** 速度剖面上的一点（沿某条路径的弧长坐标） */
export interface ProfilePoint {
  x: number;
  z: number;
  q: number; // 该路径自身弧长 m
  kappa: number;
  v: number; // m/s
}

export interface BrakePoint {
  cornerId: string;
  cornerName: string;
  /** 刹车点在优化线路径上的位置 */
  x: number;
  z: number;
  q: number;
  /** 距弯心的弧长距离（米，正值=弯前） */
  distanceToApex: number;
  /** 刹车初速度 km/h */
  approachSpeedKmh: number;
  /** 弯心最低速度 km/h */
  apexSpeedKmh: number;
  /** 峰值减速度 m/s²（0 表示该弯无需刹车，收油/全油通过） */
  decel: number;
  /** true = 高速弯，速度包络未触发制动约束 */
  noBrake?: boolean;
  /** 弯心（最低速点）世界坐标，3D 黄色标记用 */
  apexX?: number;
  apexZ?: number;
}

export interface RacingLine {
  trackId: string;
  vehicleId: string;
  /** 优化后的路径采样（等弧长） */
  points: ProfilePoint[];
  length: number;
  ds: number;
  /** 每个中心点站对应的横向偏移（米，沿右法向） */
  offsets: number[];
  lapTime: number; // 秒
  centerlineLapTime: number; // 同车跑中心线的圈速（对照）
  brakePoints: BrakePoint[];
  /** 各弯最优线分段时间（从 s=0 起按弯界切分的 sector 时间，秒） */
  sectorTimes: number[];
  /** 优化器评估次数 */
  evaluations: number;
  /** 优化耗时 ms */
  optimizeMs: number;
}

/** GPS / 轨迹采样点（对齐到赛道局部坐标后） */
export interface GpsSample {
  /** 相对圈开始的时间 s */
  t: number;
  x: number;
  z: number;
  /** 速度 m/s（可为空，由轨迹积分补齐） */
  v?: number;
  /** 原始经纬度（导入/种子保留） */
  lat?: number;
  lon?: number;
}

export type LapSource = 'seed' | 'gps-import' | 'practice';

export interface LapRecord {
  id: string;
  studentId: string;
  trackId: string;
  vehicleId: string;
  /** 该学员在该赛道的第几圈（会话内圈号） */
  lapNo: number;
  /** 记录时间 epoch ms */
  date: number;
  source: LapSource;
  /** 权威圈速 s（与 samples 末时间一致或来自文件） */
  totalTime: number;
  /** 采样率 Hz（时间戳间隔） */
  hz: number;
  samples: GpsSample[];
  /** 对齐变换信息（GPS 原始坐标 -> 赛道局部） */
  alignment?: AlignmentInfo;
  note?: string;
}

export interface AlignmentInfo {
  /** 估计的旋转角（弧度，局部坐标旋转） */
  rotation: number;
  tx: number;
  tz: number;
  /** 对齐后平均点到中心线距离 m */
  meanDist: number;
  /** 粗搜角度步长等 */
  method: string;
}

export interface Student {
  id: string;
  name: string;
  /** youth = 青少年培训；corporate = 企业团建 */
  group: 'youth' | 'corporate';
  age?: number;
  color: number;
  joinedAt: number;
  phone?: string;
  note?: string;
}

/** 逐段（弯）对比结果 */
export interface CornerDelta {
  cornerId: string;
  cornerName: string;
  /** 弯段在中心线弧长上的区间 */
  sStart: number;
  sEnd: number;
  /** 学员通过该段用时 */
  studentTime: number;
  /** 最优线该段用时 */
  optimalTime: number;
  /** 时间差（学员 - 最优，秒；正=慢） */
  delta: number;
  /** 学员在该弯的最大横向偏差（相对最优线/中心线？相对赛道中心线的偏移绝对值峰值） */
  maxOffset: number;
  /** 刹车点偏差：学员刹车位置相对最优刹车点沿弧长（正=刹得更晚，米） */
  brakeDeltaM: number | null;
  /** 入弯速度差 km/h（学员 - 最优） */
  entrySpeedDeltaKmh: number | null;
  /** 弯心速度差 km/h */
  apexSpeedDeltaKmh: number | null;
}

export interface CompareResult {
  trackId: string;
  studentId: string;
  lapId: string;
  vehicleId: string;
  optimal: RacingLine;
  lap: LapRecord;
  studentTotal: number;
  optimalTotal: number;
  totalDelta: number;
  /** 按弯分段 */
  corners: CornerDelta[];
  /** 固定扇形分段（如 4 段）时间差 */
  sectors: { label: string; student: number; optimal: number; delta: number }[];
  /** 时间-距离曲线（沿中心线弧长对齐后的累计时间） */
  timeCurve: { s: number; student: number; optimal: number }[];
  /** 速度-距离曲线 */
  speedCurve: { s: number; student: number; optimal: number }[];
  /** 学员轨迹相对最优线的逐点偏差 */
  deviationCurve: { s: number; dev: number }[];
  /** 圈速一致性（该学员该赛道所有圈的标准差 s），由调用方补充 */
  consistency?: number;
  bestLapTime?: number;
}

export interface TrainingSuggestion {
  level: 'good' | 'warn' | 'focus';
  cornerId?: string;
  title: string;
  detail: string;
  drill: string;
}

export interface TrainingReport {
  student: Student;
  trackName: string;
  vehicleName: string;
  lap: LapRecord;
  result: CompareResult;
  suggestions: TrainingSuggestion[];
  generatedAt: number;
  markdown: string;
}
