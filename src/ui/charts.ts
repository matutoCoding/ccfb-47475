// 轻量 Canvas 图表：折线（时间差/速度曲线，支持游标与标记）与柱状（逐弯/扇区差值）
import { el } from './dom';

export interface LineSeries {
  label: string;
  color: string;
  points: [number, number][];
  width?: number;
  dash?: number[];
  fill?: boolean;
}

export interface LineChartConfig {
  series: LineSeries[];
  xLabel?: string;
  yLabel?: string;
  yMin?: number;
  yMax?: number;
  xMin?: number;
  xMax?: number;
  markers?: { x: number; color: string; label?: string }[];
  playhead?: number | null;
  zeroLine?: boolean;
  legend?: boolean;
}

const PAD = { l: 52, r: 14, t: 14, b: 34 };

export class LineChart {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cfg: LineChartConfig;
  private ro: ResizeObserver;
  private cssW = 300;
  private cssH = 180;

  constructor(canvas: HTMLCanvasElement, cfg: LineChartConfig) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.cfg = cfg;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvas);
    this.draw();
  }

  update(cfg: Partial<LineChartConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
    this.draw();
  }

  dispose(): void {
    this.ro.disconnect();
  }

  private draw(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = this.canvas.clientWidth || 300;
    this.cssH = this.canvas.clientHeight || 180;
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    const { series } = this.cfg;
    if (!series.length || series.every((s) => s.points.length === 0)) {
      ctx.fillStyle = '#7c869a';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('暂无数据', this.cssW / 2, this.cssH / 2);
      return;
    }
    let xMin = this.cfg.xMin ?? Infinity;
    let xMax = this.cfg.xMax ?? -Infinity;
    let yMin = this.cfg.yMin ?? Infinity;
    let yMax = this.cfg.yMax ?? -Infinity;
    for (const s of series) for (const [x, y] of s.points) {
      xMin = Math.min(xMin, x);
      xMax = Math.max(xMax, x);
      yMin = Math.min(yMin, y);
      yMax = Math.max(yMax, y);
    }
    if (this.cfg.yMin !== undefined) yMin = this.cfg.yMin;
    if (this.cfg.yMax !== undefined) yMax = this.cfg.yMax;
    if (this.cfg.xMin !== undefined) xMin = this.cfg.xMin;
    if (this.cfg.xMax !== undefined) xMax = this.cfg.xMax;
    if (yMax - yMin < 1e-6) {
      yMax += 1;
      yMin -= 1;
    }
    const spanY = yMax - yMin;
    yMin -= spanY * 0.08;
    yMax += spanY * 0.08;
    const pw = this.cssW - PAD.l - PAD.r;
    const ph = this.cssH - PAD.t - PAD.b;
    const X = (x: number) => PAD.l + ((x - xMin) / (xMax - xMin || 1)) * pw;
    const Y = (y: number) => PAD.t + ph - ((y - yMin) / (yMax - yMin || 1)) * ph;

    // 网格 + y 刻度
    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.fillStyle = '#8b95a7';
    ctx.font = '10px ui-monospace, monospace';
    ctx.lineWidth = 1;
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const y = yMin + ((yMax - yMin) * i) / ticks;
      const py = Y(y);
      ctx.beginPath();
      ctx.moveTo(PAD.l, py);
      ctx.lineTo(PAD.l + pw, py);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(y.toFixed(Math.abs(yMax - yMin) < 6 ? 1 : 0), PAD.l - 6, py);
    }
    // x 刻度
    for (let i = 0; i <= 5; i++) {
      const x = xMin + ((xMax - xMin) * i) / 5;
      const px = X(x);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(x.toFixed(0), px, PAD.t + ph + 8);
    }
    if (this.cfg.xLabel) {
      ctx.fillStyle = '#6b7689';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.cfg.xLabel, PAD.l + pw / 2, this.cssH - 6);
    }
    if (this.cfg.yLabel) {
      ctx.save();
      ctx.translate(12, PAD.t + ph / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#6b7689';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.cfg.yLabel, 0, 0);
      ctx.restore();
    }
    if (this.cfg.zeroLine && yMin < 0 && yMax > 0) {
      ctx.strokeStyle = 'rgba(226,232,240,0.5)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(PAD.l, Y(0));
      ctx.lineTo(PAD.l + pw, Y(0));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 标记线
    for (const m of this.cfg.markers ?? []) {
      const px = X(m.x);
      ctx.strokeStyle = m.color;
      ctx.globalAlpha = 0.55;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(px, PAD.t);
      ctx.lineTo(px, PAD.t + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      if (m.label) {
        ctx.fillStyle = m.color;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(m.label, px + 3, PAD.t + 8);
      }
    }
    // 曲线
    for (const s of series) {
      if (s.points.length < 2) continue;
      if (s.fill) {
        ctx.beginPath();
        s.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(X(x), Y(y)) : ctx.lineTo(X(x), Y(y))));
        ctx.lineTo(X(s.points[s.points.length - 1][0]), PAD.t + ph);
        ctx.lineTo(X(s.points[0][0]), PAD.t + ph);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, PAD.t, 0, PAD.t + ph);
        grad.addColorStop(0, s.color + '33');
        grad.addColorStop(1, s.color + '05');
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.beginPath();
      s.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(X(x), Y(y)) : ctx.lineTo(X(x), Y(y))));
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width ?? 2;
      ctx.lineJoin = 'round';
      if (s.dash) ctx.setLineDash(s.dash);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 播放头
    if (this.cfg.playhead !== null && this.cfg.playhead !== undefined) {
      const px = X(this.cfg.playhead);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, PAD.t);
      ctx.lineTo(px, PAD.t + ph);
      ctx.stroke();
    }
    // 图例
    if (this.cfg.legend !== false && series.length <= 4) {
      let lx = PAD.l + 8;
      const ly = PAD.t + 2;
      ctx.font = '11px sans-serif';
      for (const s of series) {
        const w = ctx.measureText(s.label).width;
        ctx.fillStyle = s.color;
        ctx.fillRect(lx, ly + 4, 14, 3);
        ctx.fillStyle = '#c6cfdd';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.label, lx + 18, ly + 6);
        lx += 18 + w + 16;
      }
    }
  }
}

export interface BarItem {
  label: string;
  value: number;
  color?: string;
  hint?: string;
}

export class BarChart {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private items: BarItem[];
  private ro: ResizeObserver;
  constructor(canvas: HTMLCanvasElement, items: BarItem[]) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.items = items;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvas);
    this.draw();
  }
  update(items: BarItem[]): void {
    this.items = items;
    this.draw();
  }
  dispose(): void {
    this.ro.disconnect();
  }
  private draw(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || 300;
    const h = this.canvas.clientHeight || 180;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!this.items.length) return;
    const padL = 40;
    const padB = 46;
    const padT = 16;
    const pw = w - padL - 10;
    const ph = h - padT - padB;
    const maxAbs = Math.max(0.5, ...this.items.map((i) => Math.abs(i.value)));
    const zeroY = padT + ph / 2;
    const scale = ph / 2 / maxAbs;
    ctx.strokeStyle = 'rgba(148,163,184,0.25)';
    ctx.beginPath();
    ctx.moveTo(padL, zeroY);
    ctx.lineTo(w - 6, zeroY);
    ctx.stroke();
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = '#8b95a7';
    ctx.textAlign = 'right';
    ctx.fillText(`+${maxAbs.toFixed(1)}s`, padL - 5, padT + 4);
    ctx.fillText(`-${maxAbs.toFixed(1)}s`, padL - 5, padT + ph);
    const bw = Math.min(34, (pw / this.items.length) * 0.62);
    const slot = pw / this.items.length;
    this.items.forEach((it, i) => {
      const cx = padL + slot * i + slot / 2;
      const bh = Math.abs(it.value) * scale;
      const y = it.value >= 0 ? zeroY - bh : zeroY;
      const color = it.color ?? (it.value >= 0 ? '#f0564a' : '#34c98b');
      const grad = ctx.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, color);
      grad.addColorStop(1, color + '55');
      ctx.fillStyle = grad;
      const r = 4;
      ctx.beginPath();
      ctx.roundRect(cx - bw / 2, y, bw, Math.max(2, bh), r);
      ctx.fill();
      ctx.fillStyle = '#e6ebf4';
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      const vy = it.value >= 0 ? y - 4 : y + bh + 12;
      ctx.fillText(`${it.value >= 0 ? '+' : ''}${it.value.toFixed(2)}`, cx, vy);
      ctx.fillStyle = '#9aa5b8';
      ctx.font = '11px sans-serif';
      ctx.save();
      ctx.translate(cx, h - padB + 12);
      ctx.rotate(-0.5);
      ctx.textAlign = 'right';
      ctx.fillText(it.label, 0, 0);
      ctx.restore();
    });
  }
}

/** 便捷：创建带标题的图表卡片容器 */
export function chartCard(title: string, canvas: HTMLCanvasElement, height = 200): HTMLElement {
  return el('div', { class: 'card chart-card' }, el('div', { class: 'card-title' }, title), canvas);
}
