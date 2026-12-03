/**
 * 校准与数据生成脚本（Node + tsx 运行）：
 *   npm run calibrate
 * 1. 对三条赛道 × 四台内置车型运行最优线优化；
 * 2. 用同一套种子生成逻辑产出 4 名学员 × 3 赛道 × 5 圈；
 * 3. 硬校验：每名学员每条赛道的最好圈必须慢于同车型最优圈 ≥ 2.5%，且差距合理；
 * 4. 生成 src/core/seed-reference.ts（应用种子校准基准）；
 * 5. 生成 public/seed/example-<track>.csv（可在回放页一键导入的示例 GPS）。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACK_DEFS } from '../src/core/tracks';
import { buildTrack } from '../src/core/track';
import { BUILTIN_VEHICLES } from '../src/core/vehicles';
import { optimizeLine } from '../src/core/optimizer';
import { buildSeedDatasetFromOpt, STUDENT_SEEDS } from '../src/core/seed';
import { formatLapTime } from '../src/core/math';
import type { RacingLine, TrackData, Vehicle } from '../src/core/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_SEED_DIR = join(root, 'public', 'seed');
mkdirSync(PUBLIC_SEED_DIR, { recursive: true });

const fmt = (s: number) => `${s.toFixed(2)}s`;

async function main(): Promise<void> {
  const tracks: TrackData[] = TRACK_DEFS.map((d) => buildTrack(d));
  const vehicles: Vehicle[] = BUILTIN_VEHICLES;
  const ref: Record<string, number> = {};
  const optMap = new Map<string, RacingLine>();

  console.log('='.repeat(92));
  console.log('赛道几何与弯道检测');
  console.log('='.repeat(92));
  for (const t of tracks) {
    console.log(`\n■ ${t.def.name} (${t.def.id})  长度 ${t.length.toFixed(0)}m  宽 ${t.def.width}m  弯数 ${t.corners.length}`);
    for (const c of t.corners) {
      console.log(
        `  ${c.id} ${c.name.padEnd(6)} ${c.sign > 0 ? '右' : '左'}  R=${c.radius.toFixed(1).padStart(5)}m  ` +
          `s=[${c.sStart.toFixed(0)}, apex ${c.sApex.toFixed(0)}, ${c.sEnd.toFixed(0)}]  路肩${c.curbEnabled ? c.curbWidth + 'm' : '关'}`
      );
    }
  }

  console.log('\n' + '='.repeat(92));
  console.log('最优线优化（每赛道 × 每车型）');
  console.log('='.repeat(92));
  for (const t of tracks) {
    for (const v of vehicles) {
      const opt = await optimizeLine(t, v, {
        onProgress: () => {},
      });
      const key = `${t.def.id}:${v.id}`;
      ref[key] = Math.round(opt.lapTime * 1000) / 1000;
      optMap.set(key, opt);
      console.log(
        `\n■ ${t.def.name} / ${v.name}` +
          `\n  最优圈 ${formatLapTime(opt.lapTime)} (${fmt(opt.lapTime)})  中心线 ${formatLapTime(opt.centerlineLapTime)}` +
          `  走线收益 ${((opt.centerlineLapTime - opt.lapTime) / opt.centerlineLapTime * 100).toFixed(1)}%` +
          `  评估 ${opt.evaluations} 次 / ${opt.optimizeMs.toFixed(0)}ms`
      );
      for (const bp of opt.brakePoints) {
        console.log(
          `    ${bp.cornerId} ${bp.cornerName.padEnd(6)} ` +
            (bp.noBrake ? '全油/收油通过' : `刹车点距弯心 ${bp.distanceToApex.toFixed(1)}m`) +
            `  入刹 ${bp.approachSpeedKmh.toFixed(0)}km/h -> 弯心 ${bp.apexSpeedKmh.toFixed(0)}km/h` +
            (bp.decel > 0 ? `  减速度 ${bp.decel.toFixed(1)}m/s²` : '')
        );
      }
    }
  }

  // 生成种子数据集（与应用首启同一函数：学员线由最优线保真混合生成）
  const dataset = buildSeedDatasetFromOpt(tracks, vehicles, optMap);

  console.log('\n' + '='.repeat(92));
  console.log('核心校验：学员最好圈 vs 同车型最优圈');
  console.log('='.repeat(92));
  let failures = 0;
  for (const seed of STUDENT_SEEDS) {
    const vehicle = vehicles.find((v) => v.id === seed.vehicleId)!;
    console.log(`\n● ${seed.name}（${seed.group === 'youth' ? '青少年' : '企业团建'}）-> ${vehicle.name}`);
    for (const t of tracks) {
      const laps = dataset.laps.filter((l) => l.studentId === seed.id && l.trackId === t.def.id);
      const best = laps.reduce((a, b) => (b.totalTime < a.totalTime ? b : a), laps[0]);
      const opt = optMap.get(`${t.def.id}:${vehicle.id}`)!;
      const gap = (best.totalTime - opt.lapTime) / opt.lapTime;
      const allSlow = laps.every((l) => l.totalTime > opt.lapTime);
      const ok = gap >= 0.025 && allSlow && gap <= 0.22;
      if (!ok) failures++;
      const times = laps.map((l) => formatLapTime(l.totalTime)).join('  ');
      console.log(
        `  ${t.def.name.padEnd(4)} 最优 ${formatLapTime(opt.lapTime)} | 学员圈 ${times}` +
          `\n        最好 ${formatLapTime(best.totalTime)} 慢 ${(gap * 100).toFixed(1)}%  ${ok ? '✅ 合理' : '❌ 超出校验范围'}`
      );
    }
  }

  // 写 seed-reference.ts
  const refLines = Object.entries(ref)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${v.toFixed(3)},`)
    .join('\n');
  const refFile = `// 由 scripts/calibrate.ts 自动生成，请勿手改。\n// 各赛道 × 内置车型的全局最优圈速（秒），种子圈速校准基准。\nexport const SEED_REFERENCE: Record<string, number> = {\n${refLines}\n};\n`;
  writeFileSync(join(root, 'src', 'core', 'seed-reference.ts'), refFile, 'utf8');
  console.log(`\n已写入 src/core/seed-reference.ts（${Object.keys(ref).length} 个参考圈速）`);

  // 导出完整种子数据集 JSON（应用首启直接写入 IndexedDB，保证与校准结果逐字节一致）
  const seedJson = JSON.stringify({ version: 1, reference: ref, students: dataset.students, laps: dataset.laps });
  const seedJsonPath = join(PUBLIC_SEED_DIR, 'seed-data.json');
  writeFileSync(seedJsonPath, seedJson, 'utf8');
  console.log(`已写入 ${seedJsonPath}（${(seedJson.length / 1024 / 1024).toFixed(2)} MB，${dataset.laps.length} 圈）`);

  // 生成示例 GPS CSV（每条赛道取李婷的第 4 圈，含经纬度/时间/速度）
  for (const t of tracks) {
    const laps = dataset.laps.filter((l) => l.studentId === 'stu-li' && l.trackId === t.def.id);
    const lap = laps[3] ?? laps[0];
    const header = 'timestamp,latitude,longitude,speed_kmh';
    const rows = lap.samples.map((s) => {
      const ts = s.t.toFixed(2);
      const lat = (s.lat ?? 0).toFixed(7);
      const lon = (s.lon ?? 0).toFixed(7);
      const spd = ((s.v ?? 0) * 3.6).toFixed(1);
      return `${ts},${lat},${lon},${spd}`;
    });
    const csv = [header, ...rows].join('\n');
    const path = join(PUBLIC_SEED_DIR, `example-${t.def.id}.csv`);
    writeFileSync(path, csv, 'utf8');
    console.log(`已写入 ${path}（${rows.length} 个 GPS 点，圈速 ${formatLapTime(lap.totalTime)}）`);
  }

  console.log('\n' + '='.repeat(92));
  if (failures === 0) {
    console.log('✅ 全部校准校验通过：所有学员最好圈均慢于最优线且差距合理（2.5%~22%）。');
  } else {
    console.log(`❌ ${failures} 项校验失败，需要调整技能模型/目标差距。`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
