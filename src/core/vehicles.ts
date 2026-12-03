// 内置车型（动力学参数种子数据）
import type { Vehicle } from './types';

export const BUILTIN_VEHICLES: Vehicle[] = [
  {
    id: 'kart-trainer-7hp',
    name: '培训车 · 7马力 270cc',
    powerKw: 5.2, // ~7 hp
    massKg: 168, // 车 ~95kg + 学员/装备 ~73kg
    gripMu: 0.82, // 硬底租赁胎
    brakeMuFactor: 1.0,
    cdA: 0.62,
    crr: 0.022,
    color: 0xe8533f,
    builtin: true,
  },
  {
    id: 'kart-junior-5hp',
    name: '青少年车 · 5马力 160cc',
    powerKw: 3.7,
    massKg: 118, // 小车 + 青少年
    gripMu: 0.88,
    brakeMuFactor: 1.02,
    cdA: 0.55,
    crr: 0.024,
    color: 0xf2b134,
    builtin: true,
  },
  {
    id: 'kart-race-13hp',
    name: '竞速车 · 13马力 390cc',
    powerKw: 9.6,
    massKg: 178,
    gripMu: 1.08, // 热熔胎
    brakeMuFactor: 1.08,
    cdA: 0.7,
    crr: 0.018,
    color: 0x2f7fe0,
    builtin: true,
  },
  {
    id: 'kart-corp-9hp',
    name: '团建车 · 9马力 270cc',
    powerKw: 6.7,
    massKg: 175, // 含成年乘员
    gripMu: 0.9,
    brakeMuFactor: 1.0,
    cdA: 0.66,
    crr: 0.021,
    color: 0x35a86b,
    builtin: true,
  },
];

export function getVehicle(id: string, extra: Vehicle[] = []): Vehicle {
  return [...extra, ...BUILTIN_VEHICLES].find((v) => v.id === id) ?? BUILTIN_VEHICLES[0];
}
