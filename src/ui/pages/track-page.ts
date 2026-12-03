// 页面 1：赛道管理 —— 三条赛道选择、宽度/路肩配置、弯道参数表、3D 场景联动
import type { PageCtx } from '../router';
import type { CurbConfig } from '../../core/types';
import { makeDefaultConfig } from '../../core/track';
import { el, icon } from '../dom';
import { trackMiniMap } from './common';

export function TrackPage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  const trackId = store.trackId;
  store.setSelection({ trackId });
  const track = store.getTrackData(trackId);
  const cfg = store.getConfig(trackId);

  // ---- 3D 场景 ----
  vp.stopReplay();
  vp.clearOverlays();
  vp.setCameraMode('orbit');
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(trackId));

  // ---- 覆盖层工具 ----
  ctx.overlay.innerHTML = '';
  const resetViewBtn = el('button', {
    class: 'vp-btn',
    title: '重置视角',
    onClick: () => vp.sm.frameTrack(track.bounds, track.centroid),
  }, icon('refresh', 15), '重置视角');
  const tools = el('div', { class: 'vp-tools' }, el('div', { class: 'vp-tool-group' }, resetViewBtn));
  const hint = el('div', { class: 'vp-hint' }, '鼠标拖拽旋转 · 滚轮缩放 · 右键平移');
  ctx.overlay.append(tools, hint);

  // ---- 面板 ----
  const trackCards = store.trackDefs.map((def) => {
    const td = store.getTrackData(def.id);
    const card = el('button', {
      class: 'track-option' + (def.id === trackId ? ' selected' : ''),
      onClick: () => {
        store.setSelection({ trackId: def.id });
        ctx.navigate('#/track');
      },
    },
      trackMiniMap(td),
      el('div', { style: { minWidth: '0' } },
        el('div', { class: 't-name' }, def.name, ' ', el('span', { class: 'badge kind', style: { marginLeft: '6px' } }, `${td.corners.length} 弯`)),
        el('div', { class: 't-sub' }, def.subtitle),
        el('div', { class: 't-sub' }, def.desc)
      ),
      el('div', { class: 't-stats' }, el('div', null, `${td.length.toFixed(0)} m`), el('div', null, `宽 ${def.width} m`))
    );
    return card;
  });

  const widthLabel = el('b', null, `${cfg.width.toFixed(1)} m`);
  const widthSlider = el('input', {
    type: 'range', min: '6', max: '12', step: '0.5', value: String(cfg.width),
    onInput: (e: Event) => { widthLabel.textContent = `${(e.target as HTMLInputElement).value} m`; },
    onChange: async (e: Event) => {
      cfg.width = parseFloat((e.target as HTMLInputElement).value);
      cfg.updatedAt = Date.now();
      await store.saveTrackConfig(cfg);
      applyScene();
      ctx.toast(`赛道宽度已设为 ${cfg.width}m，最优线将在下次计算时使用新宽度`, 'success');
    },
  }) as HTMLInputElement;

  const curbWidthLabel = el('b', null, `${cfg.curbs[0]?.width.toFixed(1) ?? 0.9} m`);
  const curbWidthSlider = el('input', {
    type: 'range', min: '0.4', max: '1.6', step: '0.1', value: String(cfg.curbs[0]?.width ?? 0.9),
    onInput: (e: Event) => { curbWidthLabel.textContent = `${(e.target as HTMLInputElement).value} m`; },
    onChange: async (e: Event) => {
      const w = parseFloat((e.target as HTMLInputElement).value);
      cfg.curbs.forEach((c) => (c.width = w));
      cfg.updatedAt = Date.now();
      await store.saveTrackConfig(cfg);
      applyScene();
      ctx.toast('路肩宽度已更新', 'success');
    },
  }) as HTMLInputElement;

  const bothSides = cfg.curbs.every((c) => c.bothSides);
  const bothSwitch = el('input', { type: 'checkbox', checked: bothSides, onChange: async (e: Event) => {
    const v = (e.target as HTMLInputElement).checked;
    cfg.curbs.forEach((c) => (c.bothSides = v));
    cfg.updatedAt = Date.now();
    await store.saveTrackConfig(cfg);
    applyScene();
  } }) as HTMLInputElement;

  // 每弯路肩开关
  const curbList = el('div');
  const renderCurbList = () => {
    curbList.innerHTML = '';
    for (const c of track.corners) {
      const cc: CurbConfig | undefined = cfg.curbs.find((x) => x.cornerId === c.id);
      const enabled = cc?.enabled ?? c.curbEnabled;
      const sw = el('input', {
        type: 'checkbox', checked: enabled,
        onChange: async (e: Event) => {
          const v = (e.target as HTMLInputElement).checked;
          if (cc) cc.enabled = v;
          else cfg.curbs.push({ cornerId: c.id, enabled: v, width: c.curbWidth, bothSides: c.curbBothSides });
          cfg.updatedAt = Date.now();
          await store.saveTrackConfig(cfg);
          applyScene();
        },
      }) as HTMLInputElement;
      curbList.appendChild(
        el('div', { class: 'switch-row' },
          el('div', null,
            el('div', { class: 'lab' }, `${c.id} · ${c.name}`),
            el('div', { class: 'sub' }, `${c.sign > 0 ? '右弯' : '左弯'} · 等效半径 ${c.radius.toFixed(1)}m · ${c.kind}`)
          ),
          el('label', { class: 'switch' }, sw, el('span', { class: 'track' }))
        )
      );
    }
  };
  renderCurbList();

  // 弯道表
  const cornerRows = track.corners.map((c) =>
    el('tr', null,
      el('td', { class: 'mono' }, c.id),
      el('td', null, c.name),
      el('td', null, c.sign > 0 ? '右' : '左'),
      el('td', { class: 'num mono' }, c.radius.toFixed(1)),
      el('td', null, el('span', { class: 'badge kind' }, kindLabel(c.kind))),
      el('td', { class: 'num mono' }, `${c.sApex.toFixed(0)}m`)
    )
  );
  const cornerTable = el('div', { class: 'table-wrap' },
    el('table', { class: 'data' },
      el('thead', null, el('tr', null, el('th', null, '编号'), el('th', null, '弯名'), el('th', null, '方向'), el('th', { style: { textAlign: 'right' } }, '半径m'), el('th', null, '类型'), el('th', { style: { textAlign: 'right' } }, '弯心位置'))),
      el('tbody', null, ...cornerRows)
    )
  );

  const resetCfgBtn = el('button', {
    class: 'btn btn-ghost btn-block mt-12',
    onClick: async () => {
      const dcfg = makeDefaultConfig(store.getTrackData(trackId));
      dcfg.updatedAt = Date.now();
      await store.saveTrackConfig(dcfg);
      ctx.toast('已恢复默认赛道配置', 'success');
      ctx.navigate('#/track');
    },
  }, icon('refresh', 15), '恢复默认配置');

  function applyScene(): void {
    const td = store.getTrackData(trackId);
    vp.setTrack(td);
    vp.setAccumulatedLaps(store.lapsFor(trackId));
    vp.sm.frameTrack(td.bounds, td.centroid);
  }

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null,
        el('h2', null, '赛道管理'),
        el('p', null, '赛道由中心线与宽度生成，弯道由曲率自动检测；路肩按弯配置，修改后 3D 场景与最优线计算同步更新。')
      )
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-title' }, '选择测试赛道'), ...trackCards),
    el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '路面与路肩设置'),
      el('div', { class: 'field' }, el('label', null, '路面宽度', widthLabel), widthSlider),
      el('div', { class: 'field' }, el('label', null, '路肩宽度', curbWidthLabel), curbWidthSlider),
      el('div', { class: 'switch-row' },
        el('div', null, el('div', { class: 'lab' }, '全部弯道双侧路肩'), el('div', { class: 'sub' }, '弯心内侧 + 出弯外侧均铺设红白路肩')),
        el('label', { class: 'switch' }, bothSwitch, el('span', { class: 'track' }))
      ),
      el('div', { class: 'card-title mt-12', style: { marginBottom: '4px' } }, '逐弯路肩开关'),
      curbList,
      resetCfgBtn
    ),
    el('div', { class: 'card' },
      el('div', { class: 'card-title' }, `弯道参数（自动检测 · ${track.corners.length} 弯）`),
      cornerTable
    ),
    el('div', { class: 'card' },
      el('div', { class: 'card-title' }, '赛道档案'),
      el('div', { class: 'kv-list' },
        el('span', { class: 'k' }, '中心线长度'), el('span', { class: 'v' }, `${track.length.toFixed(1)} m`),
        el('span', { class: 'k' }, '路面宽度'), el('span', { class: 'v' }, `${track.def.width} m`),
        el('span', { class: 'k' }, '采样间距'), el('span', { class: 'v' }, `${track.ds} m`),
        el('span', { class: 'k' }, 'GPS 锚点方位角'), el('span', { class: 'v' }, `${track.def.geo.yawDeg}°`),
        el('span', { class: 'k' }, '内置圈速记录'), el('span', { class: 'v' }, `${store.lapsFor(trackId).length} 圈`)
      )
    ),
    el('button', {
      class: 'btn btn-primary btn-block',
      onClick: () => ctx.navigate('#/line'),
    }, icon('line', 16), '去计算最优行车线')
  );

  return () => {
    ctx.overlay.innerHTML = '';
  };
}

function kindLabel(k: string): string {
  return k === 'hairpin' ? '发夹' : k === 'medium' ? '中速' : k === 'fast' ? '高速' : '大弧';
}
