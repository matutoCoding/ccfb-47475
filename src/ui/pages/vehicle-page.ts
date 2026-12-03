// 页面 2：车型管理 —— 功率/重量/轮胎抓地等动力学参数录入与持久化
import type { PageCtx } from '../router';
import type { Vehicle } from '../../core/types';
import { el, icon } from '../dom';
import { withLoading } from './common';
import { topSpeed } from '../../core/dynamics';
import { frameAt } from '../../core/track';

const COLOR_SWATCHES = [0xe8533f, 0xf2b134, 0x2f7fe0, 0x35a86b, 0xe056b3, 0x9b59b6, 0xeeeeee, 0x222831];

export function VehiclePage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  const track = store.getTrackData();
  const vehicles = store.vehicles;
  if (!store.vehicleId || !vehicles.some((v) => v.id === store.vehicleId)) store.setSelection({ vehicleId: vehicles[0].id });
  let selectedId = store.vehicleId;
  let draft: Vehicle = { ...store.getVehicle(selectedId) };

  // 3D：赛道 + 当前车型卡丁车停在起点
  vp.stopReplay();
  vp.clearOverlays();
  vp.setCameraMode('orbit');
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(store.trackId));
  vp.setKartColor(draft.color);
  const f0 = frameAt(track, 0);
  vp.kart.setVisible(true);
  vp.kart.update({ x: f0.x, z: f0.z, heading: Math.atan2(f0.tx, f0.tz), speed: 0, steer: 0 }, 0);

  ctx.overlay.innerHTML = '';
  ctx.overlay.append(
    el('div', { class: 'vp-tools' }, el('div', { class: 'vp-tool-group' },
      el('button', { class: 'vp-btn', onClick: () => vp.sm.frameTrack(track.bounds, track.centroid) }, icon('refresh', 15), '重置视角'))),
    el('div', { class: 'vp-hint' }, '车型参数实时参与动力学与最优线计算')
  );

  const listWrap = el('div');
  const formWrap = el('div');

  const physicsPreview = el('div', { class: 'stat-grid cols-3' });

  function renderList(): void {
    listWrap.innerHTML = '';
    for (const v of store.vehicles) {
      const row = el('button', {
        class: 'vehicle-row' + (v.id === selectedId ? ' selected' : ''),
        onClick: () => {
          selectedId = v.id;
          draft = { ...v };
          store.setSelection({ vehicleId: v.id });
          vp.setKartColor(v.color);
          renderList();
          renderForm();
          updatePreview();
        },
      },
        el('span', { class: 'vehicle-swatch', style: { background: '#' + v.color.toString(16).padStart(6, '0') } }),
        el('div', { style: { minWidth: 0, flex: 1 } },
          el('div', { class: 'v-name' }, v.name, v.builtin ? el('span', { class: 'badge kind', style: { marginLeft: '8px' } }, '内置') : el('span', { class: 'badge youth', style: { marginLeft: '8px' } }, '自定义')),
          el('div', { class: 'v-meta' }, `${v.powerKw}kW · ${v.massKg}kg · μ=${v.gripMu.toFixed(2)}`)
        ),
        icon('chevron', 16)
      );
      listWrap.appendChild(row);
    }
  }

  function updatePreview(): void {
    const vTop = topSpeed(draft);
    const aLat = draft.gripMu * 9.81;
    physicsPreview.innerHTML = '';
    physicsPreview.append(
      stat(`${(vTop * 3.6).toFixed(0)}`, 'km/h', '极速（功率/阻力平衡）', 'accent'),
      stat(`${Math.sqrt(aLat / 0.0667) * 3.6 | 0}`, 'km/h', 'R15m 弯极限速度'),
      stat(`${(draft.powerKw * 1000 / (draft.massKg * 8)).toFixed(1)}`, 'm/s²', '8m/s 时驱动加速度')
    );
  }

  function stat(v: string, unit: string, label: string, cls = ''): HTMLElement {
    return el('div', { class: 'stat' }, el('div', { class: 'v ' + cls }, v, el('small', null, ' ', unit)), el('div', { class: 'l' }, label));
  }

  function sliderField(label: string, key: keyof Vehicle, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement {
    const valLabel = el('b', null, fmt(draft[key] as number));
    const input = el('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(draft[key] as number),
      onInput: (e: Event) => {
        const v = parseFloat((e.target as HTMLInputElement).value);
        (draft[key] as number) = v;
        valLabel.textContent = fmt(v);
        updatePreview();
      },
    }) as HTMLInputElement;
    return el('div', { class: 'field' }, el('label', null, label, valLabel), input);
  }

  function renderForm(): void {
    formWrap.innerHTML = '';
    const nameInput = el('input', { class: 'input', value: draft.name, placeholder: '车型名称',
      onInput: (e: Event) => { draft.name = (e.target as HTMLInputElement).value; } }) as HTMLInputElement;

    const colorRow = el('div', { class: 'btn-row', style: { marginBottom: '12px' } });
    for (const c of COLOR_SWATCHES) {
      const sw = el('button', {
        class: 'btn btn-icon',
        title: '颜色',
        style: {
          width: '30px', height: '30px', borderRadius: '50%', padding: '0',
          background: '#' + c.toString(16).padStart(6, '0'),
          border: draft.color === c ? '3px solid #fff' : '2px solid rgba(255,255,255,0.25)',
        },
        onClick: () => {
          draft.color = c;
          vp.setKartColor(c);
          renderForm();
        },
      });
      colorRow.appendChild(sw);
    }

    const saveBtn = el('button', { class: 'btn btn-primary', id: 'veh-save' }, icon('check', 16), '保存车型参数');
    saveBtn.addEventListener('click', () => withLoading(saveBtn as HTMLButtonElement, '保存中…', async () => {
      if (!draft.name.trim()) { ctx.toast('请填写车型名称', 'error'); return; }
      await store.saveVehicle({ ...draft });
      selectedId = draft.id;
      store.setSelection({ vehicleId: draft.id });
      renderList();
      ctx.toast(`车型「${draft.name}」已保存`, 'success');
    }));

    const isBuiltin = BUILTIN_IDS.has(draft.id);
    const deleteBtn = el('button', {
      class: 'btn btn-ghost',
      title: isBuiltin ? '内置车型不可删除（修改会保存为本地参数）' : '删除自定义车型',
      disabled: isBuiltin,
      onClick: async () => {
        await store.deleteVehicle(draft.id);
        const v = store.vehicles[0];
        selectedId = v.id;
        draft = { ...v };
        store.setSelection({ vehicleId: v.id });
        renderList(); renderForm(); updatePreview();
        ctx.toast('自定义车型已删除', 'success');
      },
    }, icon('trash', 15), '删除');

    formWrap.append(
      el('div', { class: 'field' }, el('label', null, '车型名称'), nameInput),
      el('div', { class: 'field' }, el('label', null, '车身颜色'), colorRow),
      sliderField('发动机功率', 'powerKw', 2, 20, 0.1, (v) => `${v.toFixed(1)} kW（${(v * 1.36).toFixed(0)} hp）`),
      sliderField('整车质量（含车手）', 'massKg', 90, 260, 1, (v) => `${v.toFixed(0)} kg`),
      sliderField('轮胎侧向抓地系数 μ', 'gripMu', 0.6, 1.4, 0.01, (v) => v.toFixed(2)),
      sliderField('制动附着系数倍率', 'brakeMuFactor', 0.8, 1.25, 0.01, (v) => `${v.toFixed(2)}×μ`),
      sliderField('风阻面积 CdA', 'cdA', 0.3, 1.1, 0.01, (v) => v.toFixed(2)),
      sliderField('滚动阻力系数', 'crr', 0.01, 0.05, 0.001, (v) => v.toFixed(3)),
      physicsPreview,
      el('div', { class: 'btn-row mt-12' }, saveBtn, deleteBtn),
      el('button', {
        class: 'btn btn-cyan btn-block mt-8',
        onClick: async () => {
          await store.saveVehicle({ ...draft });
          store.setSelection({ vehicleId: draft.id });
          ctx.navigate('#/line');
        },
      }, icon('line', 16), '保存并计算该车型最优线')
    );
  }

  const addBtn = el('button', {
    class: 'btn btn-block',
    onClick: () => {
      const id = `custom-${Date.now()}`;
      const nv: Vehicle = {
        id, name: `自定义卡丁车 ${store.vehicles.filter((v) => !v.builtin).length + 1}`,
        powerKw: 7.5, massKg: 170, gripMu: 0.95, brakeMuFactor: 1.05, cdA: 0.65, crr: 0.02,
        color: 0x9b59b6, builtin: false,
      };
      selectedId = id;
      draft = nv;
      renderList();
      renderForm();
      updatePreview();
    },
  }, icon('plus', 16), '新增自定义车型');

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null, el('h2', null, '车型管理'), el('p', null, '功率、重量、轮胎抓地等参数直接驱动自研车辆动力学：速度包络、刹车点与最优线都会随参数变化。'))
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-title' }, '选择车型（最优线/对比默认使用）'), listWrap, addBtn),
    el('div', { class: 'card' }, el('div', { class: 'card-title' }, `参数编辑 · ${draft.name}`), formWrap)
  );

  renderList();
  renderForm();
  updatePreview();

  return () => { ctx.overlay.innerHTML = ''; };
}

const BUILTIN_IDS = new Set(['kart-trainer-7hp', 'kart-junior-5hp', 'kart-race-13hp', 'kart-corp-9hp']);
