// 三条内置测试赛道：圆角多边形布局 -> 精确圆弧+切向直道中心线（单位米）
// 坐标约定：x 向右、z 向前；行驶顺序为顶点顺序；κ>0 为右弯（构建器自动判定）。
// 每条赛道的起点线（s=0）重定位到主直道中点，保证种子 GPS 与回放从起点线开始。
import type { Pt, TrackDef } from './types';
import { roundedPolygon, rebasePolyline } from './layout';

function buildCenterline(verts: Pt[], radii: number[], startTarget: Pt): Pt[] {
  const layout = roundedPolygon(verts, radii, 1.0);
  return rebasePolyline(layout.points, startTarget);
}

/**
 * 赛道一：月影弯 Moon Shadow —— 青少年培训场（约 400m，宽 8.5m，7 弯）
 * 西部长主直道（起点），顶部两个右中速弯，东南 157° 右发夹（R6），
 * 中段一个 132° 左反弯，西南收尾右弯。右弯为主、含一个大左弯。
 */
const moonShadowVerts: Pt[] = [
  { x: -30, z: -70 }, // V0 西南收尾弯 -> 西直道
  { x: -30, z: 25 }, // V1 西北 T1
  { x: 15, z: 50 }, // V2 顶部 T2
  { x: 55, z: 40 }, // V3 东北 T3
  { x: 60, z: -55 }, // V4 东南发夹（157°）
  { x: 30, z: 10 }, // V5 中部左反弯（132°）
  { x: 0, z: -92 }, // V6 西南底弯（~110°），与 V0 间保留长直道
];
const moonShadowRadii = [13, 16, 15, 18, 6, 11, 9];
const moonShadow: TrackDef = {
  id: 'moon-shadow',
  name: '月影弯',
  subtitle: 'Moon Shadow · 青少年培训场',
  desc: '宽路面、弯型清晰、含一个发夹弯与一个反向弯，适合新手学习走线与刹车点。',
  width: 8.5,
  ds: 0.5,
  geo: { lat: 31.2356, lon: 121.4621, yawDeg: 0 },
  curbDefault: { enabled: true, width: 0.9, bothSides: false },
  theme: { grass: 0x4f7a3a, asphalt: 0x3b3f46, curbRed: 0xd23b2f, curbWhite: 0xf2f2ee },
  centerline: buildCenterline(moonShadowVerts, moonShadowRadii, { x: -30, z: -22.5 }),
};

/**
 * 赛道二：螺旋谷 Spiral Valley —— 技术型赛道（约 480m，宽 7.5m，10 弯）
 * 南向长直道（起点），东侧连续四个左弯（半径 14~18），北侧流动弯群，
 * 西侧收紧弯（R10~14）回到南直道。全程左弯节奏，考验连续弯走线。
 */
const spiralVerts: Pt[] = [
  { x: -70, z: -60 }, // A 西南弯（83°）
  { x: 5, z: -62 }, // B 南直道末缓弯
  { x: 45, z: -55 }, // C 东南左弯
  { x: 72, z: -35 }, // D 东左弯
  { x: 78, z: 5 }, // E 东左弯
  { x: 55, z: 35 }, // F 东北左弯
  { x: 20, z: 55 }, // G 北东缓弧
  { x: -25, z: 58 }, // H 北直道西
  { x: -60, z: 45 }, // I 西北收紧
  { x: -78, z: 15 }, // J 西紧弯 -> 长直道回 A
];
const spiralRadii = [14, 30, 18, 14, 16, 16, 30, 22, 12, 10];
const spiralValley: TrackDef = {
  id: 'spiral-valley',
  name: '螺旋谷',
  subtitle: 'Spiral Valley · 技术挑战赛道',
  desc: '十个连续左弯、半径层层变化，节奏紧凑，考验刹车点与弯间衔接。',
  width: 7.5,
  ds: 0.5,
  geo: { lat: 30.5728, lon: 104.0668, yawDeg: 35 },
  curbDefault: { enabled: true, width: 1.0, bothSides: true },
  theme: { grass: 0x557d46, asphalt: 0x383c44, curbRed: 0xc9342c, curbWhite: 0xf0efe8 },
  centerline: buildCenterline(spiralVerts, spiralRadii, { x: -32, z: -61 }),
};

/**
 * 赛道三：疾风环 Gale Ring —— 高速流动赛道（约 700m，宽 9m，10 弯）
 * 140m 南长直道（起点），东南/东侧中高速弯，北侧 R70 大 sweeper，
 * 西侧高速下行 + 西南 R12 中速弯收尾。尾速高，功率与抓地差异被放大。
 */
const galeVerts: Pt[] = [
  { x: -100, z: -85 }, // A 西南中速弯（70°）-> 南直道
  { x: 40, z: -92 }, // B 南长直道东
  { x: 100, z: -70 }, // C 东南高速弧
  { x: 128, z: -20 }, // D 东高速弯
  { x: 118, z: 50 }, // E 东北弯
  { x: 70, z: 98 }, // F 北东弯
  { x: -20, z: 108 }, // G 北部长 sweeper R70
  { x: -90, z: 78 }, // H 西北大弧
  { x: -118, z: 20 }, // I 西中速弯
  { x: -112, z: -45 }, // J 西直道末缓弯
];
const galeRadii = [12, 45, 30, 28, 35, 55, 70, 40, 20, 40];
const galeRing: TrackDef = {
  id: 'gale-ring',
  name: '疾风环',
  subtitle: 'Gale Ring · 高速流动赛道',
  desc: '长直道与大半径高速弯为主，尾速可达 90km/h，最能拉开车型与走线差距。',
  width: 9.0,
  ds: 0.5,
  geo: { lat: 22.5431, lon: 113.9805, yawDeg: -20 },
  curbDefault: { enabled: true, width: 1.1, bothSides: false },
  theme: { grass: 0x4c7440, asphalt: 0x3a3e47, curbRed: 0xd8442f, curbWhite: 0xf4f3ec },
  centerline: buildCenterline(galeVerts, galeRadii, { x: -30, z: -88.5 }),
};

export const TRACK_DEFS: TrackDef[] = [moonShadow, spiralValley, galeRing];

export function getTrackDef(id: string): TrackDef {
  const t = TRACK_DEFS.find((d) => d.id === id);
  if (!t) throw new Error(`未知赛道: ${id}`);
  return t;
}
