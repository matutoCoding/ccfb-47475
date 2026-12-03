// 页面 5：学员档案 —— 学员卡片、档案与多赛道成绩、圈速记录管理、跳转回放/对比
import type { PageCtx } from '../router';
import type { Student } from '../../core/types';
import { el, icon, fmtTime, fmtDate } from '../dom';
import { lapConsistency } from '../../core/compare';
import { setReplayRequest } from '../../state/replay-bus';

const AVATAR_COLORS = [0x4fc3f7, 0x7ed957, 0xff9f43, 0xe056b3, 0x9b59b6, 0xf2b134];

export function StudentsPage(panel: HTMLElement, ctx: PageCtx): () => void {
  const { store, vp } = ctx;
  let selectedId = store.studentId || store.students[0]?.id;
  let trackId = store.trackId;
  let alive = true;

  vp.stopReplay();
  vp.kart.setVisible(false);
  vp.setCameraMode('orbit');
  const td0 = store.getTrackData(trackId);
  vp.setTrack(td0);
  vp.setAccumulatedLaps(store.lapsFor(trackId));

  ctx.overlay.innerHTML = '';
  ctx.overlay.append(
    el('div', { class: 'vp-tools' }, el('div', { class: 'vp-tool-group' },
      el('button', { class: 'vp-btn', onClick: () => vp.sm.frameTrack(store.getTrackData(trackId).bounds, store.getTrackData(trackId).centroid) }, icon('refresh', 15), '重置视角'))),
    el('div', { class: 'vp-hint' }, '3D 中显示各学员在当前赛道的最好圈轨迹（颜色对应学员）')
  );

  const gridWrap = el('div', { class: 'student-grid' });
  const detailWrap = el('div');
  const addWrap = el('div');

  function syncScene(): void {
    if (!alive) return;
    const td = store.getTrackData(trackId);
    vp.clearOverlays();
    for (const s of store.students) {
      const best = store.bestLap(s.id, trackId);
      if (best) vp.overlays.showTrace(best.samples, s.color, 0.2);
    }
  }

  function renderGrid(): void {
    gridWrap.innerHTML = '';
    for (const s of store.students) {
      const bestAny = store.trackDefs.map((d) => store.bestLap(s.id, d.id)).filter(Boolean) as NonNullable<ReturnType<typeof store.bestLap>>[];
      const overall = bestAny.length ? Math.min(...bestAny.map((l) => l.totalTime)) : 0;
      const card = el('button', {
        class: 'student-card' + (s.id === selectedId ? ' selected' : ''),
        onClick: () => { selectedId = s.id; store.setSelection({ studentId: s.id }); renderGrid(); renderDetail(); },
      },
        el('div', { class: 'avatar', style: { background: '#' + s.color.toString(16).padStart(6, '0') } }, s.name.slice(0, 1)),
        el('div', { style: { minWidth: 0, flex: 1 } },
          el('div', { class: 'nm' }, s.name,
            el('span', { class: `badge ${s.group}` }, s.group === 'youth' ? '青少年' : '企业团建')),
          el('div', { class: 'meta' },
            s.age ? `${s.age}岁 · ` : '',
            `入会 ${fmtDate(s.joinedAt)} · `,
            overall ? `最快 ${fmtTime(overall)}` : '暂无圈速')
        )
      );
      gridWrap.appendChild(card);
    }
  }

  function renderAddForm(): void {
    addWrap.innerHTML = '';
    const nameInput = el('input', { class: 'input', placeholder: '学员姓名', value: '' }) as HTMLInputElement;
    const ageInput = el('input', { class: 'input', type: 'number', min: '6', max: '70', placeholder: '年龄（青少年填）' }) as HTMLInputElement;
    const groupSel = el('select', { class: 'input' },
      el('option', { value: 'youth' }, '青少年培训'),
      el('option', { value: 'corporate' }, '企业团建')
    ) as HTMLSelectElement;
    const noteInput = el('input', { class: 'input', placeholder: '备注（可选）' }) as HTMLInputElement;
    const addBtn = el('button', {
      class: 'btn btn-primary',
      onClick: async () => {
        const name = nameInput.value.trim();
        if (!name) { ctx.toast('请填写学员姓名', 'error'); return; }
        const id = `stu-${Date.now()}`;
        const color = AVATAR_COLORS[store.students.length % AVATAR_COLORS.length];
        const s: Student = {
          id, name, group: groupSel.value as Student['group'],
          age: ageInput.value ? parseInt(ageInput.value, 10) : undefined,
          color, joinedAt: Date.now(), note: noteInput.value.trim() || undefined,
        };
        await store.saveStudent(s);
        selectedId = id;
        renderGrid(); renderDetail(); syncScene();
        nameInput.value = ''; noteInput.value = ''; ageInput.value = '';
        ctx.toast(`学员「${name}」已建档，可在回放页导入 GPS 圈速`, 'success', 4200);
      },
    }, icon('plus', 16), '建立学员档案');
    addWrap.append(
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '新增学员'),
        el('div', { class: 'row-2' },
          el('div', { class: 'field' }, el('label', null, '姓名'), nameInput),
          el('div', { class: 'field' }, el('label', null, '分组'), groupSel)),
        el('div', { class: 'row-2' },
          el('div', { class: 'field' }, el('label', null, '年龄'), ageInput),
          el('div', { class: 'field' }, el('label', null, '备注'), noteInput)),
        addBtn
      )
    );
  }

  function renderDetail(): void {
    detailWrap.innerHTML = '';
    const s = store.getStudent(selectedId);
    if (!s) {
      detailWrap.appendChild(el('div', { class: 'card empty' }, '请选择或新增学员'));
      return;
    }
    const laps = store.studentLaps(s.id, trackId);
    const stats = lapConsistency(laps);
    const track = store.getTrackDef(trackId);

    const trackSeg = el('div', { class: 'seg' });
    for (const d of store.trackDefs) {
      const b = el('button', { class: d.id === trackId ? 'active' : '', onClick: () => {
        trackId = d.id; store.setSelection({ trackId: d.id });
        const td = store.getTrackData(d.id);
        vp.setTrack(td);
        vp.setAccumulatedLaps(store.lapsFor(d.id));
        renderDetail(); syncScene();
      } }, d.name);
      trackSeg.appendChild(b);
    }

    const rows = laps.slice().reverse().map((l) => {
      const veh = store.getVehicle(l.vehicleId);
      return el('tr', null,
        el('td', { class: 'mono' }, `第${l.lapNo}圈`),
        el('td', { class: 'mono', style: { color: l.totalTime === stats.best ? 'var(--good)' : '' } }, fmtTime(l.totalTime)),
        el('td', null, el('span', { class: `badge src-${l.source}` }, l.source === 'seed' ? '内置' : l.source === 'gps-import' ? 'GPS' : '练习')),
        el('td', { class: 'small muted' }, veh.name.split(' · ')[0]),
        el('td', null, el('div', { class: 'btn-row', style: { gap: '4px' } },
          el('button', { class: 'btn btn-sm btn-cyan', title: '回放此圈', onClick: () => { setReplayRequest({ kind: 'lap', lapId: l.id }); ctx.navigate('#/replay'); } }, icon('replay', 14)),
          el('button', { class: 'btn btn-sm', title: '逐段对比', onClick: () => { store.setSelection({ studentId: s.id, trackId, vehicleId: l.vehicleId, lapId: l.id }); ctx.navigate('#/compare'); } }, icon('compare', 14)),
          el('button', { class: 'btn btn-sm btn-ghost', title: '删除记录', onClick: async () => {
            if (confirm(`删除 ${s.name} 在 ${track.name} 的第 ${l.lapNo} 圈记录？`)) {
              await store.deleteLap(l.id);
              renderDetail(); syncScene();
              ctx.toast('圈速记录已删除', 'success');
            }
          } }, icon('trash', 14))
        ))
      );
    });

    const deleteStudentBtn = el('button', {
      class: 'btn btn-ghost btn-sm',
      onClick: async () => {
        if (confirm(`确定删除学员「${s.name}」及其全部圈速记录？`)) {
          await store.deleteStudent(s.id);
          selectedId = store.students[0]?.id ?? '';
          renderGrid(); renderDetail(); syncScene();
          ctx.toast('学员档案已删除', 'success');
        }
      },
    }, icon('trash', 14), '删除档案');

    detailWrap.append(
      el('div', { class: 'card' },
        el('div', { class: 'card-title' },
          el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
            el('span', { class: 'avatar', style: { width: '30px', height: '30px', fontSize: '13px', background: '#' + s.color.toString(16).padStart(6, '0') } }, s.name.slice(0, 1)),
            `${s.name} 的档案`),
          el('span', { class: 'spacer' }), deleteStudentBtn
        ),
        el('div', { class: 'kv-list' },
          el('span', { class: 'k' }, '分组'), el('span', { class: 'v' }, s.group === 'youth' ? `青少年培训${s.age ? ` · ${s.age}岁` : ''}` : '企业团建'),
          el('span', { class: 'k' }, '联系'), el('span', { class: 'v' }, s.phone ?? '—'),
          el('span', { class: 'k' }, '建档日期'), el('span', { class: 'v' }, fmtDate(s.joinedAt)),
          el('span', { class: 'k' }, '教练备注'), el('span', { class: 'v', style: { textAlign: 'left', fontFamily: 'inherit', maxWidth: '260px' } }, s.note ?? '—')
        )
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-title' }, '赛道成绩切换'),
        trackSeg,
        el('div', { class: 'stat-grid cols-3 mt-12' },
          stat(fmtTime(stats.best), '最好圈', 'good'),
          stat(fmtTime(stats.avg), '平均圈速', 'accent'),
          stat(stats.count ? `${stats.std.toFixed(2)}s` : '—', '圈速标准差', '')
        ),
        el('div', { class: 'card-title mt-16' }, `${track.name} · 圈速记录（${laps.length}）`),
        laps.length ? el('div', { class: 'table-wrap' },
          el('table', { class: 'data' },
            el('thead', null, el('tr', null, el('th', null, '圈次'), el('th', null, '圈速'), el('th', null, '来源'), el('th', null, '车型'), el('th', null, '操作'))),
            el('tbody', null, ...rows)
          )
        ) : el('div', { class: 'empty' }, '该学员在此赛道还没有圈速，请到「圈速回放」页导入 GPS 或生成练习圈。'),
        el('div', { class: 'btn-row mt-12' },
          el('button', { class: 'btn btn-cyan', onClick: () => { store.setSelection({ studentId: s.id, trackId }); ctx.navigate('#/replay'); } }, icon('replay', 16), '去回放/导入'),
          el('button', { class: 'btn btn-primary', onClick: () => { store.setSelection({ studentId: s.id, trackId }); ctx.navigate('#/compare'); } }, icon('compare', 16), '逐段对比最优线')
        )
      )
    );
  }

  function stat(v: string, label: string, cls: string): HTMLElement {
    return el('div', { class: 'stat' }, el('div', { class: 'v ' + cls, style: { fontSize: '16px' } }, v), el('div', { class: 'l' }, label));
  }

  panel.append(
    el('div', { class: 'panel-head' },
      el('div', null, el('h2', null, '学员档案'), el('p', null, '青少年培训与企业团建学员的档案、多赛道圈速与一致性统计；圈速数据保存在浏览器 IndexedDB。'))
    ),
    gridWrap,
    addWrap,
    detailWrap
  );

  renderGrid();
  renderAddForm();
  renderDetail();
  syncScene();

  return () => {
    alive = false;
    ctx.overlay.innerHTML = '';
  };
}
