// 训练建议与导出报告：把逐弯时间差/刹车偏差/速度差翻译成教练可执行的建议与训练动作
import type { CompareResult, Student, TrainingReport, TrainingSuggestion, Vehicle } from './types';
import { formatDelta, formatLapTime } from './math';

export interface ReportExtra {
  consistency?: number; // 该学员该赛道圈速标准差 s
  bestLapTime?: number;
}

export function buildTrainingReport(
  student: Student,
  trackName: string,
  vehicle: Vehicle,
  result: CompareResult,
  extra: ReportExtra = {}
): TrainingReport {
  const suggestions: TrainingSuggestion[] = [];
  const corners = [...result.corners].sort((a, b) => b.delta - a.delta);

  for (const c of corners) {
    if (c.delta < 0.15) continue;
    const reasons: string[] = [];
    const drills: string[] = [];
    let level: TrainingSuggestion['level'] = c.delta > 0.8 ? 'focus' : c.delta > 0.35 ? 'warn' : 'good';

    if (c.brakeDeltaM !== null) {
      if (c.brakeDeltaM > 2.5) {
        reasons.push(`刹车点比最优线晚约 ${c.brakeDeltaM.toFixed(1)}m，入弯速度偏高`);
        drills.push(`在 ${c.cornerName} 前对照红色刹车点标志，提前 ${Math.min(12, Math.round(c.brakeDeltaM + 4))}m 开始重刹，练 3 组“刹车点-减速度”一致性`);
      } else if (c.brakeDeltaM < -2.5) {
        reasons.push(`刹车点比最优线早约 ${Math.abs(c.brakeDeltaM).toFixed(1)}m，损失了直道尾速`);
        drills.push(`把 ${c.cornerName} 的刹车点向后移动 ${Math.abs(c.brakeDeltaM).toFixed(0)}m，先以 90% 刹车强度验证`);
      }
    }
    if (c.apexSpeedDeltaKmh !== null && c.apexSpeedDeltaKmh >= 5) {
      reasons.push(`弯心速度低约 ${c.apexSpeedDeltaKmh} km/h，弯心走线偏保守`);
      drills.push(`练习 ${c.cornerName} 的“外-内-外”走线：入弯走外侧、对准黄色弯心环、出弯拉到外侧，允许压上路肩`);
    }
    if (c.entrySpeedDeltaKmh !== null && c.entrySpeedDeltaKmh >= 6) {
      reasons.push(`入弯速度高约 ${c.entrySpeedDeltaKmh} km/h，导致弯中被迫减速/走线外推`);
      drills.push(`在 ${c.cornerName} 前按速度表收油/刹车，把入弯速度控制在最优值附近再转向`);
    }
    if (c.maxOffset > 4.5) {
      reasons.push(`该弯轨迹距中心线最大偏移 ${c.maxOffset.toFixed(1)}m，存在冲出/压边风险`);
      drills.push(`用 30km/h 低速重复该弯走线，目视弯心标志，建立车身位置感后再提速`);
    }
    if (reasons.length === 0) {
      reasons.push(`该弯段慢 ${c.delta.toFixed(2)}s，主要是节奏与油门衔接`);
      drills.push(`在 ${c.cornerName} 出弯处提前给油，保持方向盘角度稳定`);
    }
    suggestions.push({
      level,
      cornerId: c.cornerId,
      title: `${c.cornerName}：损失 ${c.delta.toFixed(2)}s`,
      detail: reasons.join('；') + '。',
      drill: drills.join('；'),
    });
  }

  // 全局建议
  const maxDev = result.deviationCurve.reduce((m, d) => Math.max(m, Math.abs(d.dev)), 0);
  if (result.totalDelta > 3) {
    suggestions.unshift({
      level: 'focus',
      title: `整体圈速差距 ${result.totalDelta.toFixed(2)}s`,
      detail: `最好圈 ${formatLapTime(result.studentTotal)} 对比最优线 ${formatLapTime(result.optimalTotal)}，差距主要来自 ${corners
        .slice(0, 3)
        .map((c) => c.cornerName)
        .join('、')}。`,
      drill: '本节训练按“刹车点 → 弯心 → 出弯给油”三个节点逐弯拆解，每弯重复 5 圈后再跑完整圈。',
    });
  } else if (result.totalDelta > 1.5) {
    suggestions.unshift({
      level: 'warn',
      title: `整体差距 ${result.totalDelta.toFixed(2)}s，已接近最优节奏`,
      detail: '走线框架正确，差距集中在个别弯的刹车时机与弯心速度。',
      drill: '针对下方标记的重点弯做专项练习，每个弯连续 6 次并回看回放对比。',
    });
  } else {
    suggestions.unshift({
      level: 'good',
      title: `圈速仅差 ${result.totalDelta.toFixed(2)}s，走线质量优秀`,
      detail: '已具备接近最优线的节奏，下一步优化刹车点精度与出弯油门。',
      drill: '尝试在刹车点提前/延后 2m 各跑 3 圈，用数据找到自己的极限刹车点。',
    });
  }
  if (extra.consistency !== undefined && extra.consistency > 0.7) {
    suggestions.push({
      level: 'warn',
      title: `圈速波动偏大（标准差 ${extra.consistency.toFixed(2)}s）`,
      detail: '多圈之间节奏不稳定，通常来自刹车点/转向时机不一致。',
      drill: '训练时固定每个弯的刹车参考物（路肩/标牌），用同一刹车点跑 10 圈求稳定。',
    });
  }
  if (maxDev > 2.2) {
    suggestions.push({
      level: 'warn',
      title: `轨迹与最优线最大横向偏差 ${maxDev.toFixed(1)}m`,
      detail: '部分弯没有充分利用路面宽度，或入弯走线与最优线偏差较大。',
      drill: '对照 3D 最优线色带做“沿线跟车”练习，先不追求速度，走线重合度达到 90% 再加速。',
    });
  }
  if (suggestions.length === 0) {
    suggestions.push({
      level: 'good',
      title: '各弯表现稳定',
      detail: '逐段对比没有明显短板，继续保持。',
      drill: '尝试更换更软轮胎/更高功率车型，验证走线通用性。',
    });
  }

  const md = renderMarkdown(student, trackName, vehicle, result, extra, suggestions);
  return {
    student,
    trackName,
    vehicleName: vehicle.name,
    lap: result.lap,
    result,
    suggestions,
    generatedAt: Date.now(),
    markdown: md,
  };
}

function renderMarkdown(
  student: Student,
  trackName: string,
  vehicle: Vehicle,
  r: CompareResult,
  extra: ReportExtra,
  suggestions: TrainingSuggestion[]
): string {
  const lines: string[] = [];
  lines.push(`# 卡丁车训练建议报告`);
  lines.push('');
  lines.push(`- 学员：**${student.name}**（${student.group === 'youth' ? '青少年培训' : '企业团建'}${student.age ? `，${student.age}岁` : ''}）`);
  lines.push(`- 赛道：**${trackName}**`);
  lines.push(`- 车型：${vehicle.name}（功率 ${vehicle.powerKw}kW / 质量 ${vehicle.massKg}kg / 抓地 μ=${vehicle.gripMu}）`);
  lines.push(`- 对比圈：${formatLapTime(r.studentTotal)}（${r.lap.source === 'gps-import' ? 'GPS 导入' : r.lap.source === 'practice' ? '练习模拟' : '训练记录'}）`);
  lines.push(`- 最优线圈速：**${formatLapTime(r.optimalTotal)}**`);
  lines.push(`- 总时间差：**${formatDelta(r.totalDelta)} s**（学员慢 ${((r.totalDelta / r.optimalTotal) * 100).toFixed(1)}%）`);
  if (extra.bestLapTime) lines.push(`- 该赛道个人最好圈：${formatLapTime(extra.bestLapTime)}`);
  if (extra.consistency !== undefined) lines.push(`- 近 5 圈圈速标准差：${extra.consistency.toFixed(3)} s`);
  lines.push(`- 报告生成时间：${new Date().toLocaleString('zh-CN')}`);
  lines.push('');
  lines.push('## 逐弯时间差');
  lines.push('');
  lines.push('| 弯道 | 学员段时(s) | 最优段时(s) | 差值(s) | 刹车点偏差(m) | 入弯速差(km/h) | 弯心速差(km/h) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const c of r.corners) {
    lines.push(
      `| ${c.cornerName} | ${c.studentTime.toFixed(2)} | ${c.optimalTime.toFixed(2)} | ${formatDelta(c.delta)} | ` +
        `${c.brakeDeltaM === null ? '—' : (c.brakeDeltaM > 0 ? '晚' : '早') + Math.abs(c.brakeDeltaM).toFixed(1)} | ` +
        `${c.entrySpeedDeltaKmh === null ? '—' : formatDelta(c.entrySpeedDeltaKmh)} | ${c.apexSpeedDeltaKmh === null ? '—' : formatDelta(c.apexSpeedDeltaKmh)} |`
    );
  }
  lines.push('');
  lines.push('## 扇区对比');
  lines.push('');
  lines.push('| 扇区 | 学员(s) | 最优(s) | 差值(s) |');
  lines.push('| --- | ---: | ---: | ---: |');
  for (const s of r.sectors) lines.push(`| ${s.label} | ${s.student.toFixed(2)} | ${s.optimal.toFixed(2)} | ${formatDelta(s.delta)} |`);
  lines.push('');
  lines.push('## 训练建议与练习动作');
  lines.push('');
  for (const s of suggestions) {
    const tag = s.level === 'focus' ? '🔴 重点' : s.level === 'warn' ? '🟡 改进' : '🟢 保持';
    lines.push(`### ${tag} · ${s.title}`);
    lines.push('');
    lines.push(`- 问题：${s.detail}`);
    lines.push(`- 练习：${s.drill}`);
    lines.push('');
  }
  lines.push('---');
  lines.push('*本报告由卡丁车赛道行车线分析系统基于车辆动力学仿真与 GPS 轨迹对齐自动生成，供教练参考。*');
  return lines.join('\n');
}
