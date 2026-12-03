// 聚焦调试：打印检测掩码游程与曲率（定位收尾弯丢失原因）
import { TRACK_DEFS } from '../src/core/tracks';
import { buildTrack } from '../src/core/track';

for (const id of process.argv.slice(2)) {
  const def = TRACK_DEFS.find((d) => d.id === id)!;
  const t = buildTrack(def);
  const n = t.samples.length;
  const ds = t.ds;
  // 复刻检测平滑
  const w = 8;
  const kSm = t.samples.map((_, i) => {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += t.samples[(i + k + n) % n].kappa;
    return sum / (2 * w + 1);
  });
  const th = 1 / 95;
  console.log(`\n■ ${def.name} n=${n} L=${t.length.toFixed(1)} th=${th.toFixed(4)}`);
  // 打印 s>330 区域（收尾段）的 κSm 与 mask
  for (let i = Math.floor(330 / ds); i < n; i += 2) {
    const bar = Math.abs(kSm[i]) > th ? '#' : '.';
    console.log(`s=${(i * ds).toFixed(0).padStart(3)} κ=${kSm[i].toFixed(4)} ${bar}`);
  }
  console.log('检测到的弯:', t.corners.map((c) => `${c.id}@${c.sApex.toFixed(0)}R${c.radius.toFixed(0)}`).join(' '));
}
