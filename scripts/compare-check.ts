// 校验 compareLap 时间对齐与逐弯差值（直接读校准生成的 seed-data.json）
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACK_DEFS } from '../src/core/tracks';
import { buildTrack } from '../src/core/track';
import { BUILTIN_VEHICLES } from '../src/core/vehicles';
import { optimizeLine } from '../src/core/optimizer';
import { compareLap } from '../src/core/compare';
import type { LapRecord, RacingLine, TrackData, Vehicle } from '../src/core/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(join(root, 'public', 'seed', 'seed-data.json'), 'utf8')) as {
  laps: LapRecord[];
};

const tracks: TrackData[] = TRACK_DEFS.map((d) => buildTrack(d));
const optCache = new Map<string, RacingLine>();
for (const t of tracks) {
  for (const v of BUILTIN_VEHICLES) {
    optCache.set(`${t.def.id}:${v.id}`, await optimizeLine(t, v, {}));
  }
}

let failures = 0;
for (const t of tracks) {
  for (const sid of ['stu-li', 'stu-lin']) {
    const laps = data.laps.filter((l) => l.studentId === sid && l.trackId === t.def.id);
    const best = laps.reduce((a, b) => (b.totalTime < a.totalTime ? b : a));
    const veh: Vehicle = BUILTIN_VEHICLES.find((v) => v.id === best.vehicleId)!;
    const opt = optCache.get(`${t.def.id}:${veh.id}`)!;
    const r = compareLap(t, opt, best);
    const curveStart = r.timeCurve[0].student;
    const curveEnd = r.timeCurve[r.timeCurve.length - 1].student;
    const cornerSum = r.corners.reduce((a, c) => a + c.delta, 0);
    const badCurve = curveEnd < r.studentTotal * 0.8 || curveStart > 1;
    const badCorners = r.corners.filter((c) => !isFinite(c.delta)).length;
    const ok = !badCurve && badCorners === 0 && r.totalDelta > 0 && r.totalDelta < 12;
    if (!ok) failures++;
    console.log(
      `\n■ ${t.def.name} / ${sid} / ${veh.name.split(' · ')[0]}  ` +
      `总差 ${r.totalDelta.toFixed(2)}s (${((r.totalDelta / r.optimalTotal) * 100).toFixed(1)}%)  ` +
      `曲线末值 ${curveEnd.toFixed(2)}s (圈速 ${r.studentTotal.toFixed(2)})  弯差和 ${cornerSum.toFixed(2)}s  ${ok ? '✅' : '❌'}`
    );
    for (const c of r.corners) {
      console.log(
        `   ${c.cornerId} Δ=${c.delta.toFixed(2)}s 刹车偏差=${c.brakeDeltaM === null ? '—' : c.brakeDeltaM + 'm'} ` +
        `入弯速差=${c.entrySpeedDeltaKmh} 弯心速差=${c.apexSpeedDeltaKmh} 最大偏移=${c.maxOffset.toFixed(1)}m`
      );
    }
  }
}
console.log(failures === 0 ? '\n✅ compare 对齐校验全部通过' : `\n❌ ${failures} 组失败`);
process.exit(failures === 0 ? 0 : 1);
