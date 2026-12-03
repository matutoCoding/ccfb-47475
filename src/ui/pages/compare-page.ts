// 页面 6：对比分析 —— 学员圈 vs 最优线逐弯/逐扇区时间差、速度与偏差曲线、训练报告导出
import type { PageCtx } from '../router';
import type { CompareResult, LapRecord, RacingLine, Student, Vehicle } from '../../core/types';
import { el, icon, fmtTime, fmtDelta } from '../dom';
import { LineChart, BarChart } from '../charts';
import { selectEl, openReportModal } from './common';
import { compareLap, lapConsistency } from '../../core/compare';
import { buildTrainingReport } from '../../core/report';
import { setReplayRequest } from '../../state/replay-bus';

export function ComparePage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  let alive = true;
  const charts: (LineChart | BarChart)[] = [];
  let runSeq = 0;

  // 初始选择：优先来自跳转携带的 lapId
  const initLap = store.selectedLap();
  if (initLap) {
    store.setSelection({ trackId: initLap.trackId, studentId: initLap.studentId, vehicleId: initLap.vehicleId, lapId: initLap.id });
  }
  let trackId = store.trackId;
  let studentId = store.studentId;
  let lapId: string | null = store.lapId;
  let vehicleId = store.vehicleId;

  vp.stopReplay();
  vp.kart.setVisible(false);
  vp.setCameraMode('orbit');
  let track = store.getTrackData(trackId);
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(trackId));

  ctx.overlay.innerHTML = '';
  ctx.overlay.append(
    el('div', { class: 'vp-tools' }, el('div', { class: 'vp-tool-group' },
      el('button', { class: 'vp-btn', onClick: () => vp.sm.frameTrack(store.getTrackData(trackId).bounds, store.getTrackData(trackId).centroid) }, icon('refresh', 15), '重置视角'))),
    el('div', { class: 'vp-hint' }, '青色线=最优线 · 学员色线=学员轨迹 · 红环=最优刹车点')
  );

  const resultBox = el('div');
  const loadingBox = el('div', { class: 'card' }, el('div', { class: 'empty' }, '正在计算最优线并对齐 GPS 时间轴…'));

  const trackSel = selectEl(store.trackDefs.map((d) => ({ value: d.id, label: d.name })), trackId, async (v) => {
    trackId = v;
    store.setSelection({ trackId: v });
    track = store.getTrackData(v);
    vp.setTrack(track);
    vp.setAccumulatedLaps(store.lapsFor(v));
    const best = store.bestLap(studentId, v);
    lapId = best?.id ?? null;
    vehicleId = best?.vehicleId ?? store.vehicleId;
    vehicleSel.value = vehicleId;
    lapSel.innerHTML = '';
    populateLaps();
    await run();
  });

  const studentSel = selectEl(store.students.map((s) => ({ value: s.id, label: s.name })), studentId, async (v) => {
    studentId = v;
    store.setSelection({ studentId: v });
    const best = store.bestLap(v, trackId);
    lapId = best?.id ?? null;
    if (best) vehicleId = best.vehicleId;
    vehicleSel.value = vehicleId;
    lapSel.innerHTML = '';
    populateLaps();
    await run();
  });

  const vehicleSel = selectEl(store.vehicles.map((v) => ({ value: v.id, label: v.name })), vehicleId, async (v) => {
    vehicleId = v;
    store.setSelection({ vehicleId: v });
    await run();
  });

  const lapSel = selectEl([], lapId ?? '', async (v) => {
    lapId = v || null;
    const lap = store.getLap(v);
    if (lap) {
      vehicleId = lap.vehicleId;
      vehicleSel.value = vehicleId;
      store.setSelection({ lapId: v, vehicleId: vehicleId });
    }
    await run();
  });

  function populateLaps(): void {
    const laps = store.studentLaps(studentId, trackId);
    lapSel.innerHTML = '';
    for (const l of [...laps].reverse()) {
      lapSel.appendChild(el('option', { value: l.id, selected: l.id === lapId }, `第${l.lapNo}圈 · ${fmtTime(l.totalTime)}`));
    }
    if (!laps.length) lapSel.appendChild(el('option', { value: '' }, '无圈速记录'));
  }
  populateLaps();

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null, el('h2', null, '逐段对比分析'), el('p', null, '学员 GPS 轨迹与最优线统一到中心线弧长轴，按弯/扇区计算时间差、刹车点偏差与速度差。'))
    ),
    el('div', { class: 'card' },
      el('div', { class: 'row-2' },
        el('div', { class: 'field' }, el('label', null, '赛道'), trackSel),
        el('div', { class: 'field' }, el('label', null, '学员'), studentSel)),
      el('div', { class: 'row-2' },
        el('div', { class: 'field' }, el('label', null, '对比圈'), lapSel),
        el('div', { class: 'field' }, el('label', null, '最优线车型'), vehicleSel))
    ),
    loadingBox,
    resultBox
  );

  async function run(): Promise<void> {
    const seq = ++runSeq;
    charts.forEach((c) => c.dispose());
    charts.length = 0;
    resultBox.innerHTML = '';
    loadingBox.classList.remove('hidden');
    try {
      const lap: LapRecord | undefined = store.getLap(lapId) ?? store.bestLap(studentId, trackId) ?? undefined;
      if (!lap) {
        loadingBox.classList.add('hidden');
        resultBox.appendChild(el('div', { class: 'card' }, el('div', { class: 'empty' }, '该学员在此赛道没有圈速，请先到「圈速回放」导入或生成。')));
        return;
      }
      lapId = lap.id;
      const opt: RacingLine = await store.computeOpt(trackId, vehicleId);
      if (seq !== runSeq || !alive) return;
      const result: CompareResult = compareLap(track, opt, lap);
      const student: Student | undefined = store.getStudent(studentId);
      const vehicle: Vehicle = store.getVehicle(vehicleId);
      const consistency = lapConsistency(store.studentLaps(studentId, trackId));

      // 3D 对比
      vp.stopReplay();
      vp.overlays.clear();
      vp.showCompare(track, opt, lap, student?.color ?? 0x39c6f5);

      loadingBox.classList.add('hidden');
      renderResult(result, student, vehicle, consistency);
    } catch (e) {
      loadingBox.classList.add('hidden');
      resultBox.appendChild(el('div', { class: 'card' }, el('div', { class: 'empty' }, `对比失败：${(e as Error).message}`)));
    }
  }

  function renderResult(r: CompareResult, student: Student | undefined, vehicle: Vehicle, consistency: ReturnType<typeof lapConsistency>): void {
    const pct = ((r.totalDelta / r.optimalTotal) * 100).toFixed(1);
    const slowCorners = r.corners.filter((c) => c.delta > 0.05).length;
    const headline = el('div', {
      class: 'card',
      style: { background: 'linear-gradient(135deg, rgba(255,90,60,0.16), rgba(57,198,245,0.10))', borderColor: 'rgba(255,122,107,0.35)' },
    },
      el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } },
        el('span', { class: 'small muted' }, '核心结论'),
        el('span', { style: { fontSize: '17px', fontWeight: 800 } },
          `最优线比${student?.name ?? '学员'}最好圈快 `,
          el('span', { class: 'race-text mono', style: { fontSize: '24px' } }, `${r.totalDelta >= 0 ? '+' : ''}${r.totalDelta.toFixed(2)}s`),
          `（${pct}%）`
        )
      ),
      el('div', { class: 'small muted mt-8' },
        `该圈 ${slowCorners}/${r.corners.length} 个弯慢于最优线；圈速 ${fmtTime(r.studentTotal)} vs 最优 ${fmtTime(r.optimalTotal)}；` +
        `学员该赛道 ${consistency.count} 圈，标准差 ${consistency.std.toFixed(2)}s。`
      )
    );

    const statCards = el('div', { class: 'card' },
      el('div', { class: 'stat-grid cols-3' },
        statTile(fmtTime(r.studentTotal), '学员对比圈', 'race'),
        statTile(fmtTime(r.optimalTotal), '最优线', 'accent'),
        statTile(fmtDelta(r.totalDelta), '总时间差', r.totalDelta >= 0 ? 'race' : 'good')
      )
    );

    const timeCanvas = el('canvas', { style: { height: '210px' } }) as HTMLCanvasElement;
    const speedCanvas = el('canvas', { style: { height: '210px' } }) as HTMLCanvasElement;
    const barCanvas = el('canvas', { style: { height: '200px' } }) as HTMLCanvasElement;

    const timeCard = el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '累计时间-距离曲线（起点线对齐）'),
      el('div', { class: 'chart-box' }, timeCanvas));
    const speedCard = el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '速度-距离曲线'),
      el('div', { class: 'chart-box' }, speedCanvas));
    const barCard = el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '逐弯时间差（红=学员慢）'),
      el('div', { class: 'chart-box' }, barCanvas));

    const cornerRows = r.corners.map((c) =>
      el('tr', { class: c.delta > 0.2 ? '' : '' },
        el('td', { class: 'mono' }, c.cornerId),
        el('td', null, c.cornerName),
        el('td', { class: 'num mono' }, c.studentTime.toFixed(2)),
        el('td', { class: 'num mono' }, c.optimalTime.toFixed(2)),
        el('td', { class: 'num mono ' + (c.delta > 0 ? 'delta-pos' : 'delta-neg') }, fmtDelta(c.delta)),
        el('td', { class: 'num mono small' }, c.brakeDeltaM === null ? '—' : `${c.brakeDeltaM > 0 ? '晚' : '早'}${Math.abs(c.brakeDeltaM).toFixed(1)}m`),
        el('td', { class: 'num mono small' }, c.apexSpeedDeltaKmh === null ? '—' : `${fmtDelta(c.apexSpeedDeltaKmh)}`)
      )
    );
    const cornerTable = el('div', { class: 'table-wrap' },
      el('table', { class: 'data' },
        el('thead', null, el('tr', null,
          el('th', null, '弯'), el('th', null, '名称'), el('th', { style: { textAlign: 'right' } }, '学员s'),
          el('th', { style: { textAlign: 'right' } }, '最优s'), el('th', { style: { textAlign: 'right' } }, '差值'),
          el('th', { style: { textAlign: 'right' } }, '刹车偏差'), el('th', { style: { textAlign: 'right' } }, '弯心速差'))),
        el('tbody', null, ...cornerRows)
      )
    );

    const sectorRows = r.sectors.map((s) =>
      el('tr', null, el('td', null, s.label), el('td', { class: 'num mono' }, s.student.toFixed(2)), el('td', { class: 'num mono' }, s.optimal.toFixed(2)), el('td', { class: 'num mono ' + (s.delta > 0 ? 'delta-pos' : 'delta-neg') }, fmtDelta(s.delta)))
    );
    const sectorTable = el('div', { class: 'table-wrap' },
      el('table', { class: 'data' },
        el('thead', null, el('tr', null, el('th', null, '扇区'), el('th', { style: { textAlign: 'right' } }, '学员s'), el('th', { style: { textAlign: 'right' } }, '最优s'), el('th', { style: { textAlign: 'right' } }, '差值'))),
        el('tbody', null, ...sectorRows)
      )
    );

    const reportBtn = el('button', {
      class: 'btn btn-primary btn-block',
      onClick: () => {
        const report = buildTrainingReport(student ?? store.students[0], store.getTrackDef(trackId).name, vehicle, r, {
          consistency: consistency.std,
          bestLapTime: consistency.best,
        });
        openReportModal(report);
      },
    }, icon('export', 16), '生成并导出训练建议');

    const goReplayBtn = el('button', {
      class: 'btn btn-cyan',
      onClick: () => {
        setReplayRequest({ kind: 'lap', lapId: r.lapId });
        ctx.navigate('#/replay');
      },
    }, icon('replay', 16), '回放该圈');

    resultBox.append(
      headline,
      statCards,
      timeCard,
      speedCard,
      barCard,
      el('div', { class: 'card' }, el('div', { class: 'card-title' }, '逐弯对比明细'), cornerTable),
      el('div', { class: 'card' }, el('div', { class: 'card-title' }, '四扇区对比'), sectorTable, el('div', { class: 'btn-row mt-12' }, goReplayBtn, reportBtn))
    );

    // 图表
    charts.push(new LineChart(timeCanvas, {
      series: [
        { label: '学员', color: student ? '#' + student.color.toString(16).padStart(6, '0') : '#ff9f43', width: 2.2, points: r.timeCurve.map((p) => [p.s, p.student]) },
        { label: '最优线', color: '#39c6f5', width: 2.2, points: r.timeCurve.map((p) => [p.s, p.optimal]), dash: [6, 4] },
      ],
      xLabel: '中心线弧长 (m)', yLabel: '累计时间 (s)',
      markers: track.corners.map((c) => ({ x: c.sApex, color: 'rgba(242,177,52,0.8)' })),
    }));
    charts.push(new LineChart(speedCanvas, {
      series: [
        { label: '学员', color: student ? '#' + student.color.toString(16).padStart(6, '0') : '#ff9f43', width: 2, fill: true, points: r.speedCurve.map((p) => [p.s, p.student * 3.6]) },
        { label: '最优线', color: '#39c6f5', width: 2, points: r.speedCurve.map((p) => [p.s, p.optimal * 3.6]) },
      ],
      xLabel: '中心线弧长 (m)', yLabel: 'km/h', yMin: 0,
      markers: track.corners.map((c) => ({ x: c.sApex, color: 'rgba(242,177,52,0.8)' })),
    }));
    charts.push(new BarChart(barCanvas, r.corners.map((c) => ({ label: c.cornerId, value: Math.round(c.delta * 100) / 100 }))));
  }

  void run();

  return () => {
    alive = false;
    charts.forEach((c) => c.dispose());
    ctx.overlay.innerHTML = '';
  };
}

function statTile(v: string, label: string, cls: string): HTMLElement {
  return el('div', { class: 'stat' }, el('div', { class: 'v ' + cls, style: { fontSize: '17px' } }, v), el('div', { class: 'l' }, label));
}
