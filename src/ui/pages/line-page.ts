// 页面 3：最优行车线 —— 选择赛道/车型 → 自研优化器计算 → 3D 速度色带 + 刹车点 + 速度曲线 + 弯表
import type { PageCtx } from '../router';
import type { RacingLine } from '../../core/types';
import { el, icon, fmtTime } from '../dom';
import { LineChart } from '../charts';
import { selectEl } from './common';
import { setReplayRequest } from '../../state/replay-bus';

export function LinePage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  const initTrack = store.trackId;
  const initVehicle = store.vehicleId;

  vp.stopReplay();
  vp.kart.setVisible(false);
  vp.setCameraMode('orbit');
  let track = store.getTrackData(initTrack);
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(initTrack));
  vp.clearOverlays();

  ctx.overlay.innerHTML = '';
  ctx.overlay.append(
    el('div', { class: 'vp-tools' }, el('div', { class: 'vp-tool-group' },
      el('button', { class: 'vp-btn', onClick: () => vp.sm.frameTrack(track.bounds, track.centroid) }, icon('refresh', 15), '重置视角'))),
    el('div', { class: 'vp-hint' }, '色带颜色 = 速度（蓝慢→红快） · 红环=刹车点 · 黄环=弯心')
  );

  const progressBar = el('div', { class: 'progress' }, el('i', { style: { width: '8%' } })) as HTMLElement;
  const progressMsg = el('div', { class: 'small muted', style: { marginTop: '8px' } }, '准备计算…');
  const progressCard = el('div', { class: 'card hidden' },
    el('div', { class: 'card-title' }, '正在优化行车线'),
    progressBar, progressMsg
  );
  const resultBox = el('div');

  const trackSel = selectEl(
    store.trackDefs.map((d) => ({ value: d.id, label: `${d.name} · ${d.subtitle}` })),
    initTrack,
    async (v) => {
      store.setSelection({ trackId: v });
      track = store.getTrackData(v);
      vp.setTrack(track);
      vp.setAccumulatedLaps(store.lapsFor(v));
      await run(v, store.vehicleId);
    }
  );
  const vehicleSel = selectEl(
    store.vehicles.map((v) => ({ value: v.id, label: `${v.name}` })),
    initVehicle,
    async (v) => {
      store.setSelection({ vehicleId: v });
      await run(store.trackId, v);
    }
  );

  const computeBtn = el('button', { class: 'btn btn-primary btn-block', id: 'line-compute' }, icon('bolt', 16), '重新计算最优线') as HTMLButtonElement;
  computeBtn.addEventListener('click', () => run(store.trackId, store.vehicleId));

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null, el('h2', null, '最优行车线'), el('p', null, '基于车辆动力学速度包络，对平滑走线节点做圈速最小化搜索；同时输出每个弯的刹车点。'))
    ),
    el('div', { class: 'card' },
      el('div', { class: 'field' }, el('label', null, '赛道'), trackSel),
      el('div', { class: 'field' }, el('label', null, '车型（动力学参数）'), vehicleSel),
      computeBtn
    ),
    progressCard,
    resultBox
  );

  let chart: LineChart | null = null;
  let currentOpt: RacingLine | null = null;
  let showMarkers = true;
  let showLabels = true;
  let runSeq = 0;

  function setProgress(p: number, msg: string): void {
    progressCard.classList.remove('hidden');
    (progressBar.firstElementChild as HTMLElement).style.width = `${Math.round(8 + p * 92)}%`;
    progressMsg.textContent = msg;
  }

  async function run(trackId: string, vehicleId: string): Promise<void> {
    const seq = ++runSeq;
    resultBox.innerHTML = '';
    setProgress(0.05, '构建候选走线与速度包络…');
    computeBtn.disabled = true;
    computeBtn.innerHTML = '<span class="spinner"></span> 优化中…';
    try {
      const opt = await store.computeOpt(trackId, vehicleId, (phase, done, total) => {
        const p = total > 0 ? Math.min(1, done / total) : 0.5;
        setProgress(p, `${phase}（${done}/${total} 次评估）`);
      });
      if (seq !== runSeq) return;
      currentOpt = opt;
      vp.clearOverlays();
      vp.showOptimalLine(opt, showMarkers, showLabels);
      renderResult(opt);
      progressCard.classList.add('hidden');
    } catch (e) {
      resultBox.appendChild(el('div', { class: 'card' }, el('div', { class: 'empty' }, `计算失败：${(e as Error).message}`)));
      progressCard.classList.add('hidden');
    } finally {
      computeBtn.disabled = false;
      computeBtn.innerHTML = `${icon('bolt', 16).outerHTML} 重新计算最优线`;
    }
  }

  function renderResult(opt: RacingLine): void {
    chart?.dispose();
    const gain = ((opt.centerlineLapTime - opt.lapTime) / opt.centerlineLapTime) * 100;
    const vMax = Math.max(...opt.points.map((p) => p.v));
    const canvas = el('canvas', { style: { height: '220px' } }) as HTMLCanvasElement;

    const markerToggle = el('input', { type: 'checkbox', checked: showMarkers, onChange: (e: Event) => {
      showMarkers = (e.target as HTMLInputElement).checked;
      if (currentOpt) vp.showOptimalLine(currentOpt, showMarkers, showLabels);
    } }) as HTMLInputElement;
    const labelToggle = el('input', { type: 'checkbox', checked: showLabels, onChange: (e: Event) => {
      showLabels = (e.target as HTMLInputElement).checked;
      if (currentOpt) vp.showOptimalLine(currentOpt, showMarkers, showLabels);
    } }) as HTMLInputElement;

    const brakeRows = opt.brakePoints.map((b) =>
      el('tr', null,
        el('td', { class: 'mono' }, b.cornerId),
        el('td', null, b.cornerName),
        el('td', { class: 'num mono' }, b.noBrake ? '—' : `${b.distanceToApex.toFixed(1)}m`),
        el('td', { class: 'num mono' }, `${b.approachSpeedKmh}`),
        el('td', { class: 'num mono' }, `${b.apexSpeedKmh}`),
        el('td', { class: 'num mono' }, b.noBrake ? el('span', { class: 'badge good-text' }, '全油') : `${b.decel.toFixed(1)}`)
      )
    );

    const playBtn = el('button', { class: 'btn btn-cyan', onClick: () => {
      setReplayRequest({ kind: 'optimal', trackId: store.trackId, vehicleId: opt.vehicleId });
      ctx.navigate('#/replay');
    } }, icon('play', 16), '播放最优圈');
    const compareBtn = el('button', { class: 'btn btn-primary', onClick: () => {
      store.setSelection({ vehicleId: opt.vehicleId });
      ctx.navigate('#/compare');
    } }, icon('compare', 16), '与学员对比');

    resultBox.append(
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '优化结果'),
        el('div', { class: 'stat-grid' },
          statTile(fmtTime(opt.lapTime), '最优圈速', 'accent'),
          statTile(fmtTime(opt.centerlineLapTime), '同车中心线圈速', ''),
          statTile(`${gain >= 0 ? '+' : ''}${gain.toFixed(1)}%`, '走线收益', gain >= 0 ? 'good' : 'race'),
          statTile(`${(vMax * 3.6).toFixed(0)} km/h`, '最高尾速', '')
        ),
        el('div', { class: 'small muted mt-8' }, `优化器共评估 ${opt.evaluations} 条候选走线，耗时 ${opt.optimizeMs.toFixed(0)}ms（节点爬山 + 双起点）`)
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '最优线速度剖面（沿路径）'),
        el('div', { class: 'chart-box' }, canvas)
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '每个弯的刹车点'),
        el('div', { class: 'switch-row' }, el('div', { class: 'lab' }, '3D 显示刹车/弯心标记'), el('label', { class: 'switch' }, markerToggle, el('span', { class: 'track' }))),
        el('div', { class: 'switch-row' }, el('div', { class: 'lab' }, '显示距离标签'), el('label', { class: 'switch' }, labelToggle, el('span', { class: 'track' }))),
        el('div', { class: 'table-wrap mt-8' },
          el('table', { class: 'data' },
            el('thead', null, el('tr', null,
              el('th', null, '弯'), el('th', null, '名称'), el('th', { style: { textAlign: 'right' } }, '刹车距弯心'),
              el('th', { style: { textAlign: 'right' } }, '入刹 km/h'), el('th', { style: { textAlign: 'right' } }, '弯心 km/h'), el('th', { style: { textAlign: 'right' } }, '减速度'))),
            el('tbody', null, ...brakeRows)
          )
        ),
        el('div', { class: 'btn-row mt-12' }, playBtn, compareBtn)
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '算法说明'),
        el('p', { class: 'small muted', style: { lineHeight: '1.7', margin: 0 } },
          '1) 赛道由中心线按宽度生成，曲率自动检测弯道；2) 走线用环形均匀节点 + Catmull-Rom 平滑表示，横向不超过路面可用宽度；' +
          '3) 圈速由点质量动力学求解：侧向 v=√(μg/|κ|)、制动与驱动约束在闭合环上迭代松弛；' +
          '4) 以圈速为目标对节点逐坐标爬山（启发式线与中心线双起点）；5) 刹车点由速度剖面制动区扫描得到。'
        )
      )
    );

    chart = new LineChart(canvas, {
      series: [{
        label: '速度', color: '#39c6f5', width: 2, fill: true,
        points: opt.points.map((p) => [Math.round(p.q * 10) / 10, p.v * 3.6]),
      }],
      xLabel: '沿最优线路径距离 (m)',
      yLabel: 'km/h',
      yMin: 0,
      markers: opt.brakePoints.filter((b) => !b.noBrake).map((b) => ({ x: b.q, color: '#ff5a3c', label: b.cornerId })),
      legend: false,
    });
  }

  // 首次自动计算（若缓存命中则瞬间返回）
  void run(initTrack, initVehicle);

  return () => {
    chart?.dispose();
    ctx.overlay.innerHTML = '';
  };
}

function statTile(v: string, label: string, cls: string): HTMLElement {
  return el('div', { class: 'stat' }, el('div', { class: 'v ' + cls }, v), el('div', { class: 'l' }, label));
}
