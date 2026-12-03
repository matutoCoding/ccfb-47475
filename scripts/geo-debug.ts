// 快速几何诊断：赛道长度、闭合误差、检测弯道、曲率峰值（不跑优化）
import { TRACK_DEFS } from '../src/core/tracks';
import { buildTrack } from '../src/core/track';
import { closureError } from '../src/core/layout';

for (const def of TRACK_DEFS) {
  const dense = def.centerline!;
  const cerr = closureError(dense);
  const t = buildTrack(def);
  console.log('\n' + '='.repeat(80));
  console.log(`■ ${def.name} ${def.id}  稠密点 ${dense.length}  闭合误差 ${cerr.toFixed(2)}m`);
  console.log(`  重采样长度 ${t.length.toFixed(1)}m  站数 ${t.samples.length}  宽 ${t.def.width}m  检测弯 ${t.corners.length}`);
  console.log(`  bounds x[${t.bounds.minX.toFixed(0)}, ${t.bounds.maxX.toFixed(0)}] z[${t.bounds.minZ.toFixed(0)}, ${t.bounds.maxZ.toFixed(0)}]`);
  for (const c of t.corners) {
    console.log(
      `  ${c.id} ${c.name.padEnd(7)} ${c.sign > 0 ? '右' : '左'} R=${c.radius.toFixed(1).padStart(6)} ` +
        `s[${c.sStart.toFixed(0).padStart(3)} apex ${c.sApex.toFixed(0).padStart(3)} ${c.sEnd.toFixed(0).padStart(3)}] ` +
        `κpeak=${c.peakKappa.toFixed(4)}`
    );
  }
  // 曲率分位数，检查直道是否接近 0
  const kAbs = t.samples.map((s) => Math.abs(s.kappa)).sort((a, b) => a - b);
  const p50 = kAbs[Math.floor(kAbs.length * 0.5)];
  const p90 = kAbs[Math.floor(kAbs.length * 0.9)];
  const p99 = kAbs[Math.floor(kAbs.length * 0.99)];
  console.log(`  |κ| 分位 p50=${p50.toFixed(4)} p90=${p90.toFixed(4)} p99=${p99.toFixed(4)} max=${kAbs[kAbs.length - 1].toFixed(4)}`);
}
