// 页面共享：赛道迷你俯视图、训练报告弹窗、加载按钮
import type { TrainingReport } from '../../core/types';
import type { TrackData } from '../../core/types';
import { el, icon, downloadText } from '../dom';

/** 绘制赛道俯视迷你图 */
export function trackMiniMap(track: TrackData, w = 184, h = 128): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = 'track-map-mini';
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  const b = track.bounds;
  const pad = 10;
  const sx = (w - pad * 2) / (b.maxX - b.minX);
  const sz = (h - pad * 2) / (b.maxZ - b.minZ);
  const s = Math.min(sx, sz);
  const ox = (w - (b.maxX - b.minX) * s) / 2 - b.minX * s;
  const oz = (h - (b.maxZ - b.minZ) * s) / 2 - b.minZ * s;
  const X = (x: number) => x * s + ox;
  const Z = (z: number) => z * s + oz;
  // 路面
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#39435a';
  ctx.lineWidth = Math.max(3, track.def.width * s);
  ctx.beginPath();
  track.samples.forEach((p, i) => (i === 0 ? ctx.moveTo(X(p.x), Z(p.z)) : ctx.lineTo(X(p.x), Z(p.z))));
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle = '#5b6884';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // 弯点
  for (const c of track.corners) {
    ctx.fillStyle = c.sign > 0 ? '#ff6a4d' : '#39c6f5';
    ctx.beginPath();
    ctx.arc(X(track.samples[c.index].x), Z(track.samples[c.index].z), 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // 起点
  const s0 = track.samples[0];
  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(X(s0.x) - 2.5, Z(s0.z) - 2.5, 5, 5);
  return canvas;
}

/** 训练报告弹窗（建议 + Markdown + 导出） */
export function openReportModal(report: TrainingReport): void {
  const close = () => backdrop.remove();
  const suggestionNodes = report.suggestions.map((s) =>
    el(
      'div',
      { class: `suggestion ${s.level}` },
      el('div', { class: 'ico' }, icon(s.level === 'focus' ? 'warning' : s.level === 'warn' ? 'flag' : 'check', 17)),
      el('div', null,
        el('h4', null, s.title),
        el('p', null, s.detail),
        el('p', { class: 'drill' }, el('b', null, '训练动作：'), s.drill)
      )
    )
  );
  const mdPre = el('pre', { class: 'report-md' }, report.markdown);
  const modal = el(
    'div',
    { class: 'modal' },
    el('div', { class: 'modal-head' },
      el('div', null,
        el('h3', null, `训练建议 · ${report.student.name} · ${report.trackName}`),
        el('div', { class: 'small muted', style: { marginTop: '4px' } },
          `对比圈 ${report.lap ? '' : ''}${report.lap.totalTime.toFixed(3)}s vs 最优 ${report.result.optimalTotal.toFixed(3)}s · 总差 +${report.result.totalDelta.toFixed(3)}s`)
      ),
      el('button', { class: 'btn btn-ghost btn-icon', title: '关闭', onClick: close }, icon('x', 18))
    ),
    el('div', { class: 'card-title' }, '教练建议'),
    ...suggestionNodes,
    el('div', { class: 'card-title mt-16' }, '完整报告（可导出 Markdown）'),
    mdPre,
    el('div', { class: 'btn-row mt-12' },
      el('button', {
        class: 'btn btn-primary',
        onClick: () => {
          downloadText(`训练建议_${report.student.name}_${report.trackName}.md`, report.markdown);
        },
      }, icon('download', 16), '导出训练建议 (.md)'),
      el('button', { class: 'btn', onClick: () => navigator.clipboard?.writeText(report.markdown).then(() => toastCopied()) }, icon('chart', 16), '复制报告文本'),
      el('button', { class: 'btn btn-ghost', onClick: close }, '关闭')
    )
  );
  const backdrop = el('div', { class: 'modal-backdrop', onClick: (e: MouseEvent) => { if (e.target === backdrop) close(); } }, modal);
  document.body.appendChild(backdrop);
}

function toastCopied(): void {
  const wrap = document.getElementById('toast-wrap');
  const t = el('div', { class: 'toast success' }, '报告已复制到剪贴板');
  wrap?.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

/** 按钮进入 loading 态 */
export async function withLoading(btn: HTMLButtonElement, label: string, fn: () => Promise<void> | void): Promise<void> {
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> ${label}`;
  try {
    await fn();
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
}

export function selectEl(options: { value: string; label: string; selected?: boolean }[], value: string, onchange: (v: string) => void, cls = 'input'): HTMLSelectElement {
  const sel = el('select', { class: cls }, ...options.map((o) => el('option', { value: o.value, selected: o.selected ?? o.value === value }, o.label)));
  sel.addEventListener('change', () => onchange(sel.value));
  return sel;
}
