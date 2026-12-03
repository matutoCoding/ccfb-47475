// 页面 4：圈速回放 —— 学员 GPS 圈 / 最优圈回放，时间戳严格对齐；
// 支持 CSV/JSON/GPX 导入与示例 GPS、第三人称/车载切换、最优线叠加、连续跑圈累积胎痕。
import type { PageCtx } from '../router';
import type { GpsSample, LapRecord, RacingLine } from '../../core/types';
import { el, icon, fmtTime } from '../dom';
import { LineChart } from '../charts';
import { selectEl } from './common';
import { parseGpsText, rawToAlignedSamples, alignTraceToStart } from '../../core/gps';
import { traceToGps } from '../../core/dynamics';
import { generatePracticeLaps } from '../../core/seed';
import { takeReplayRequest } from '../../state/replay-bus';
import type { ReplayTrace, Telemetry } from '../../three/ReplayPlayer';

export function ReplayPage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  let alive = true;
  let chart: LineChart | null = null;
  let currentLap: LapRecord | null = null;
  let currentOpt: RacingLine | null = null;
  let currentTrace: ReplayTrace | null = null;
  let overlayOpt = false;

  vp.stopReplay();
  vp.clearOverlays();
  vp.setCameraMode('chase');
  const track = store.getTrackData(store.trackId);
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(store.trackId));

  // ---------- 视口覆盖层：HUD + 工具 + 播放条 ----------
  ctx.overlay.innerHTML = '';
  const hudSpeed = el('div', { class: 'v', style: { color: 'var(--accent)' } }, '0', el('small', null, ' km/h'));
  const hudTime = el('div', { class: 'v mono', style: { fontSize: '18px' } }, '0:00.000');
  const hudSource = el('div', { class: 'small muted', style: { maxWidth: '220px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, '—');
  const hud = el('div', { class: 'vp-hud' },
    el('div', { class: 'hud-item' }, el('span', { class: 'k' }, '速度'), hudSpeed),
    el('div', { class: 'hud-divider' }),
    el('div', { class: 'hud-item' }, el('span', { class: 'k' }, 'GPS 时间'), hudTime),
    el('div', { class: 'hud-divider' }),
    el('div', { class: 'hud-item', style: { justifyContent: 'center' } }, el('span', { class: 'k' }, '回放源'), hudSource)
  );

  const camLabel = el('span', null, '第三人称');
  const camBtn = el('button', { class: 'vp-btn', onClick: () => {
    const m = vp.cycleCameraMode();
    camLabel.textContent = m === 'chase' ? '第三人称' : m === 'cockpit' ? '车载视角' : '环绕视角';
    camBtn.classList.toggle('active', m !== 'orbit');
  } }, icon('camera', 15), camLabel);
  const optToggle = el('button', { class: 'vp-btn', onClick: async () => {
    overlayOpt = !overlayOpt;
    optToggle.classList.toggle('active', overlayOpt);
    if (overlayOpt) {
      const opt = await store.computeOpt(store.trackId, store.vehicleId);
      if (!alive) return;
      currentOpt = opt;
      vp.overlays.clear();
      vp.overlays.showOptimalSpeedLine(opt);
    } else {
      vp.overlays.clear();
      if (currentLap) vp.overlays.showTrace(currentLap.samples, store.getStudent(currentLap.studentId)?.color ?? 0x39c6f5, 0.3);
    }
  } }, icon('line', 15), '叠加最优线');

  const playBtn = el('button', { class: 'pb-btn', title: '播放/暂停' }, icon('pause', 18)) as HTMLButtonElement;
  const restartBtn = el('button', { class: 'pb-btn secondary', title: '回到起点', onClick: () => vp.player.seek(0) }, icon('replay', 16));
  const timeCur = el('span', { class: 't' }, '0:00.000');
  const timeTot = el('span', { class: 't' }, '0:00.000');
  const timeline = el('input', { type: 'range', min: '0', max: '100', step: '0.01', value: '0' }) as HTMLInputElement;
  const rateSeg = el('div', { class: 'rate-seg' });
  for (const r of [0.5, 1, 2]) {
    const b = el('button', { class: r === 1 ? 'active' : '', onClick: () => {
      vp.player.setRate(r);
      rateSeg.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
      (b as HTMLButtonElement).classList.add('active');
    } }, `${r}×`);
    rateSeg.appendChild(b);
  }
  playBtn.addEventListener('click', () => {
    vp.player.toggle();
    syncPlayIcon();
  });
  timeline.addEventListener('input', () => {
    if (currentTrace) vp.player.seek(parseFloat(timeline.value));
  });

  const playerBar = el('div', { class: 'player-bar' },
    restartBtn, playBtn,
    el('div', { class: 'timeline' }, timeCur, timeline, timeTot),
    rateSeg
  );

  const tools = el('div', { class: 'vp-tools' },
    el('div', { class: 'vp-tool-group' }, camBtn, optToggle,
      el('button', { class: 'vp-btn', onClick: () => vp.sm.frameTrack(track.bounds, track.centroid) }, icon('refresh', 15), '视角复位'))
  );
  ctx.overlay.append(hud, tools, playerBar);

  function syncPlayIcon(): void {
    playBtn.innerHTML = '';
    playBtn.appendChild(icon(vp.player.playing ? 'pause' : 'play', 18));
  }

  const onTelemetry = (tel: Telemetry): void => {
    if (!alive) return;
    hudSpeed.firstChild!.textContent = tel.speedKmh.toFixed(0);
    hudTime.textContent = fmtTime(tel.t);
    timeCur.textContent = fmtTime(tel.t);
    timeTot.textContent = fmtTime(tel.total);
    if (document.activeElement !== timeline) timeline.value = String(tel.t);
    timeline.max = String(Math.max(0.01, tel.total));
    syncPlayIcon();
    chart?.update({ playhead: tel.t });
  };
  vp.player.onTelemetry = onTelemetry;
  vp.player.onEnded = () => syncPlayIcon();

  // ---------- 面板内容 ----------
  const sourceInfo = el('div', { class: 'kv-list' });
  const chartBox = el('div', { class: 'chart-box' });
  const speedCanvas = el('canvas', { style: { height: '170px' } }) as HTMLCanvasElement;
  chartBox.appendChild(speedCanvas);

  const trackSelect = selectEl(
    store.trackDefs.map((d) => ({ value: d.id, label: d.name })),
    store.trackId,
    async (v) => {
      store.setSelection({ trackId: v });
      const td = store.getTrackData(v);
      vp.setTrack(td);
      vp.setAccumulatedLaps(store.lapsFor(v));
      lapSelect.innerHTML = '';
      populateLapOptions();
      const best = store.bestLap(store.studentId, v);
      if (best) loadLap(best);
    }
  );
  const studentSelect = selectEl(
    store.students.map((s) => ({ value: s.id, label: `${s.name}（${s.group === 'youth' ? '青少年' : '团建'}）` })),
    store.studentId,
    (v) => {
      store.setSelection({ studentId: v, lapId: null });
      populateLapOptions();
      const best = store.bestLap(v, store.trackId);
      if (best) loadLap(best);
    }
  );
  const vehicleSelect = selectEl(
    store.vehicles.map((v) => ({ value: v.id, label: v.name })),
    store.vehicleId,
    (v) => store.setSelection({ vehicleId: v })
  );
  const lapSelect = selectEl([], '', (v) => {
    const lap = store.getLap(v);
    if (lap) {
      store.setSelection({ lapId: v, vehicleId: lap.vehicleId });
      vehicleSelect.value = lap.vehicleId;
      loadLap(lap);
    }
  });

  function populateLapOptions(): void {
    const laps = store.studentLaps(store.studentId, store.trackId);
    lapSelect.innerHTML = '';
    if (!laps.length) {
      lapSelect.appendChild(el('option', { value: '' }, '该学员此赛道暂无圈速，可导入 GPS'));
      return;
    }
    for (const l of [...laps].reverse()) {
      lapSelect.appendChild(el('option', {
        value: l.id,
        selected: l.id === store.lapId,
      }, `第${l.lapNo}圈 · ${fmtTime(l.totalTime)} · ${l.source === 'seed' ? '种子' : l.source === 'gps-import' ? 'GPS导入' : '练习'}`));
    }
  }
  populateLapOptions();

  function loadLap(lap: LapRecord): void {
    currentLap = lap;
    currentOpt = null;
    store.setSelection({ lapId: lap.id, trackId: lap.trackId, vehicleId: lap.vehicleId });
    if ([...lapSelect.options].some((o) => o.value === lap.id)) lapSelect.value = lap.id;
    if (lap.trackId !== store.trackId) {
      store.setSelection({ trackId: lap.trackId });
      const td = store.getTrackData(lap.trackId);
      vp.setTrack(td);
      vp.setAccumulatedLaps(store.lapsFor(lap.trackId));
      trackSelect.value = lap.trackId;
    }
    vehicleSelect.value = lap.vehicleId;
    const stu = store.getStudent(lap.studentId);
    const color = stu?.color ?? 0x39c6f5;
    currentTrace = { samples: lap.samples, totalTime: lap.samples[lap.samples.length - 1]?.t ?? lap.totalTime, title: `${stu?.name ?? '学员'} · ${fmtTime(lap.totalTime)}` };
    hudSource.textContent = currentTrace.title ?? 'GPS 圈';
    vp.loadReplay(currentTrace, color, onTelemetry);
    vp.setCameraMode('chase');
    camLabel.textContent = '第三人称';
    // 轨迹线
    vp.overlays.clear();
    if (overlayOpt) {
      void store.computeOpt(lap.trackId, lap.vehicleId).then((opt) => {
        if (!alive || !overlayOpt) return;
        currentOpt = opt;
        vp.overlays.clear();
        vp.overlays.showOptimalSpeedLine(opt);
      });
    } else {
      vp.overlays.showTrace(lap.samples, color, 0.3);
    }
    renderSourceInfo(lap);
    chart?.dispose();
    chart = new LineChart(speedCanvas, {
      series: [{ label: 'GPS 速度', color: '#39c6f5', width: 2, fill: true, points: lap.samples.map((s) => [s.t, (s.v ?? 0) * 3.6]) }],
      xLabel: 'GPS 时间 (s)', yLabel: 'km/h', yMin: 0, legend: false, playhead: 0,
    });
  }

  function renderSourceInfo(lap: LapRecord): void {
    sourceInfo.innerHTML = '';
    const stu = store.getStudent(lap.studentId);
    const rows: [string, string][] = [
      ['学员', stu?.name ?? lap.studentId],
      ['赛道', store.getTrackDef(lap.trackId).name],
      ['车型', store.getVehicle(lap.vehicleId).name],
      ['圈速', fmtTime(lap.totalTime)],
      ['GPS 采样', `${lap.samples.length} 点 @ ${lap.hz}Hz`],
      ['数据来源', lap.source === 'gps-import' ? 'GPS 文件导入' : lap.source === 'practice' ? '模拟练习' : '内置训练数据'],
    ];
    if (lap.alignment) rows.push(['轨迹对齐', `${lap.alignment.method.split('（')[0]} · 平均偏差 ${lap.alignment.meanDist.toFixed(2)}m`]);
    if (lap.note) rows.push(['备注', lap.note]);
    for (const [k, v] of rows) sourceInfo.appendChild(el('span', { class: 'k' }, k)), sourceInfo.appendChild(el('span', { class: 'v' }, v));
  }

  async function loadOptimal(trackId: string, vehicleId: string): Promise<void> {
    currentLap = null;
    hudSource.textContent = '最优线仿真圈';
    const opt = await store.computeOpt(trackId, vehicleId);
    if (!alive) return;
    currentOpt = opt;
    const samples = traceToGps(opt.points, opt.points.map((p) => p.v), opt.ds, opt.lapTime, 10);
    currentTrace = { samples, totalTime: opt.lapTime, title: `最优线 · ${fmtTime(opt.lapTime)}` };
    vp.loadReplay(currentTrace, store.getVehicle(vehicleId).color, onTelemetry);
    vp.setCameraMode('chase');
    camLabel.textContent = '第三人称';
    vp.overlays.clear();
    vp.overlays.showOptimalSpeedLine(opt);
    sourceInfo.innerHTML = '';
    const rows: [string, string][] = [
      ['赛道', store.getTrackDef(trackId).name],
      ['车型', store.getVehicle(vehicleId).name],
      ['最优圈速', fmtTime(opt.lapTime)],
      ['中心线圈速', fmtTime(opt.centerlineLapTime)],
      ['走线收益', `${(((opt.centerlineLapTime - opt.lapTime) / opt.centerlineLapTime) * 100).toFixed(1)}%`],
      ['刹车点', `${opt.brakePoints.filter((b) => !b.noBrake).length} 个重刹 / ${opt.brakePoints.filter((b) => b.noBrake).length} 个收油`],
    ];
    for (const [k, v] of rows) sourceInfo.append(el('span', { class: 'k' }, k), el('span', { class: 'v' }, v));
    chart?.dispose();
    chart = new LineChart(speedCanvas, {
      series: [{ label: '最优速度', color: '#ffd23f', width: 2, fill: true, points: opt.points.map((p) => [p.q, p.v * 3.6]) }],
      xLabel: '路径距离 (m)', yLabel: 'km/h', yMin: 0, legend: false, playhead: 0,
    });
  }

  // ---- GPS 导入 ----
  const fileInput = el('input', { type: 'file', accept: '.csv,.json,.gpx,text/csv,application/json', style: { display: 'none' } }) as HTMLInputElement;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      ctx.toast(`正在解析 ${file.name} 并对齐赛道…`, 'info');
      const text = await file.text();
      const raw = parseGpsText(text, file.name);
      const td = store.getTrackData(store.trackId);
      const { samples, alignment } = rawToAlignedSamples(td, raw);
      const aligned = alignTraceToStart(td, samples);
      const laps = store.studentLaps(store.studentId, store.trackId);
      const lap: LapRecord = {
        id: `lap-import-${Date.now()}`,
        studentId: store.studentId,
        trackId: store.trackId,
        vehicleId: store.vehicleId,
        lapNo: laps.length + 1,
        date: Date.now(),
        source: 'gps-import',
        totalTime: Math.round(aligned.lapTime * 1000) / 1000,
        hz: 10,
        samples: samples as GpsSample[],
        alignment,
        note: `导入文件：${file.name}`,
      };
      await store.addLap(lap);
      vp.setAccumulatedLaps(store.lapsFor(store.trackId));
      populateLapOptions();
      lapSelect.value = lap.id;
      loadLap(lap);
      ctx.toast(`导入成功：${samples.length} 点，对齐平均偏差 ${alignment.meanDist.toFixed(2)}m，圈速 ${fmtTime(lap.totalTime)}`, 'success', 5000);
    } catch (e) {
      ctx.toast(`GPS 导入失败：${(e as Error).message}`, 'error', 5000);
    } finally {
      fileInput.value = '';
    }
  });

  async function loadExampleCsv(trackId: string): Promise<void> {
    try {
      ctx.toast('正在载入示例 GPS…', 'info');
      const res = await fetch(`${import.meta.env.BASE_URL}seed/example-${trackId}.csv`);
      if (!res.ok) throw new Error('示例文件不存在');
      const text = await res.text();
      const raw = parseGpsText(text, `example-${trackId}.csv`);
      const td = store.getTrackData(trackId);
      const { samples, alignment } = rawToAlignedSamples(td, raw);
      const aligned = alignTraceToStart(td, samples);
      store.setSelection({ trackId });
      trackSelect.value = trackId;
      vp.setTrack(td);
      vp.setAccumulatedLaps(store.lapsFor(trackId));
      const laps = store.studentLaps(store.studentId, trackId);
      const lap: LapRecord = {
        id: `lap-example-${trackId}-${Date.now()}`,
        studentId: store.studentId,
        trackId,
        vehicleId: store.vehicleId,
        lapNo: laps.length + 1,
        date: Date.now(),
        source: 'gps-import',
        totalTime: Math.round(aligned.lapTime * 1000) / 1000,
        hz: 10,
        samples,
        alignment: { ...alignment, method: '示例 GPS（含经纬度）自动对齐' },
        note: '一键导入的示例 GPS 记录仪文件',
      };
      await store.addLap(lap);
      vp.setAccumulatedLaps(store.lapsFor(trackId));
      populateLapOptions();
      lapSelect.value = lap.id;
      loadLap(lap);
      ctx.toast(`示例 GPS 已对齐并回放：偏差 ${alignment.meanDist.toFixed(2)}m`, 'success');
    } catch (e) {
      ctx.toast(`示例载入失败：${(e as Error).message}`, 'error');
    }
  }

  const practiceBtn = el('button', { class: 'btn btn-ghost btn-block', onClick: async () => {
    practiceBtn.disabled = true;
    practiceBtn.innerHTML = '<span class="spinner"></span> 模拟 10 圈中…';
    try {
      const td = store.getTrackData(store.trackId);
      const vehicle = store.getVehicle(store.vehicleId);
      const opt = await store.computeOpt(store.trackId, store.vehicleId);
      const student = store.getStudent(store.studentId) ?? store.students[0];
      const startNo = store.lapsFor(store.trackId, student.id).length + 1;
      const newLaps = generatePracticeLaps(td, vehicle, student, opt, 10, startNo, (Date.now() % 100000) + 7);
      for (const l of newLaps) await store.addLap(l);
      vp.setAccumulatedLaps(store.lapsFor(store.trackId));
      populateLapOptions();
      ctx.toast('已连续模拟 10 圈，路面胎痕叠加变深（可在任意页面查看）', 'success', 4200);
    } finally {
      practiceBtn.disabled = false;
      practiceBtn.innerHTML = `${icon('flag', 15)} 连续模拟 10 圈 · 累积胎痕`;
    }
  } }, icon('flag', 15), '连续模拟 10 圈 · 累积胎痕');

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null, el('h2', null, '圈速回放'), el('p', null, 'GPS 时间戳与 3D 车辆严格对齐；支持文件导入与示例数据，回放中可切换视角、叠加最优线。'))
    ),
    el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '回放源'),
      el('div', { class: 'row-2' },
        el('div', { class: 'field' }, el('label', null, '赛道'), trackSelect),
        el('div', { class: 'field' }, el('label', null, '车型（最优线/练习）'), vehicleSelect)
      ),
      el('div', { class: 'field' }, el('label', null, '学员'), studentSelect),
      el('div', { class: 'field' }, el('label', null, '圈速记录'), lapSelect),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn-cyan', onClick: () => loadOptimal(store.trackId, store.vehicleId) }, icon('line', 16), '播放最优圈'),
        el('button', { class: 'btn', onClick: () => fileInput.click() }, icon('upload', 16), '导入 GPS 文件'),
        fileInput
      ),
      el('div', { class: 'small muted mt-8', style: { marginBottom: '6px' } }, '没有文件？载入内置示例 GPS（CSV，含经纬度，自动对齐赛道）：'),
      el('div', { class: 'btn-row' },
        ...store.trackDefs.map((d) => el('button', { class: 'btn btn-sm btn-ghost', onClick: () => loadExampleCsv(d.id) }, icon('track', 14), `示例 · ${d.name}`))
      ),
      el('div', { class: 'mt-12' }, practiceBtn)
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-title' }, '遥测与来源'), sourceInfo),
    el('div', { class: 'card' }, el('div', { class: 'card-title' }, '速度曲线（白色游标=回放时刻）'), chartBox),
    el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '时间对齐说明'),
      el('p', { class: 'small muted', style: { lineHeight: '1.7', margin: 0 } },
        '回放时钟直接使用 GPS 采样时间戳（10Hz）插值驱动车辆位置与朝向，不使用独立动画时钟；对比分析再按起点线穿越把每圈重定基准，' +
        '统一到中心线弧长轴计算逐段时间差，保证“回放看到的”与“对比算出的”是同一条时间轴。'
      )
    )
  );

  // ---- 跨页请求 ----
  const req = takeReplayRequest();
  if (req?.kind === 'optimal') {
    store.setSelection({ trackId: req.trackId, vehicleId: req.vehicleId });
    trackSelect.value = req.trackId;
    vehicleSelect.value = req.vehicleId;
    const td = store.getTrackData(req.trackId);
    vp.setTrack(td);
    void loadOptimal(req.trackId, req.vehicleId);
  } else if (req?.kind === 'lap') {
    const lap = store.getLap(req.lapId);
    if (lap) {
      store.setSelection({ studentId: lap.studentId, trackId: lap.trackId, vehicleId: lap.vehicleId, lapId: lap.id });
      studentSelect.value = lap.studentId;
      trackSelect.value = lap.trackId;
      vehicleSelect.value = lap.vehicleId;
      populateLapOptions();
      lapSelect.value = lap.id;
      const td = store.getTrackData(lap.trackId);
      vp.setTrack(td);
      vp.setAccumulatedLaps(store.lapsFor(lap.trackId));
      loadLap(lap);
    }
  } else {
    const sel = store.selectedLap();
    if (sel) {
      studentSelect.value = store.studentId;
      loadLap(sel);
    } else {
      void loadOptimal(store.trackId, store.vehicleId);
    }
  }

  return () => {
    alive = false;
    chart?.dispose();
    vp.player.onTelemetry = null;
    vp.player.onEnded = null;
    vp.stopReplay();
    ctx.overlay.innerHTML = '';
  };
}
