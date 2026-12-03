// 回放播放器：严格按 GPS/轨迹时间戳插值位置与速度，驱动卡丁车、实时胎痕与遥测
import type { GpsSample } from '../core/types';
import { angleDiff, clamp } from '../core/math';
import type { KartMesh } from './KartMesh';
import type { LiveMarks } from './TireMarks';

export interface ReplayTrace {
  samples: GpsSample[];
  totalTime: number;
  title?: string;
}

export interface Telemetry {
  t: number;
  total: number;
  speedKmh: number;
  x: number;
  z: number;
  heading: number;
  playing: boolean;
  ended: boolean;
}

export class ReplayPlayer {
  time = 0;
  playing = false;
  rate = 1;
  ended = false;
  private trace: ReplayTrace | null = null;
  private teleAcc = 0;
  onTelemetry: ((tel: Telemetry) => void) | null = null;
  onEnded: (() => void) | null = null;

  constructor(
    private kart: KartMesh,
    private liveMarks: LiveMarks
  ) {}

  load(trace: ReplayTrace, autoplay = true): void {
    this.trace = trace;
    this.time = 0;
    this.ended = false;
    this.playing = autoplay;
    this.liveMarks.setTrace(trace.samples);
    this.apply(0);
    this.emit();
  }

  play(): void {
    if (!this.trace) return;
    if (this.ended || this.time >= this.trace.totalTime - 1e-3) {
      this.time = 0;
      this.ended = false;
      this.liveMarks.setProgress(0);
    }
    this.playing = true;
    this.emit();
  }

  pause(): void {
    this.playing = false;
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    if (!this.trace) return;
    this.time = clamp(t, 0, this.trace.totalTime);
    this.ended = this.time >= this.trace.totalTime - 1e-3;
    this.apply(0);
    this.emit();
  }

  setRate(r: number): void {
    this.rate = r;
  }

  stop(): void {
    this.playing = false;
    this.trace = null;
    this.ended = false;
    this.kart.setVisible(false);
    this.liveMarks.hide();
  }

  get duration(): number {
    return this.trace?.totalTime ?? 0;
  }

  get currentTime(): number {
    return this.time;
  }

  /** 按时间插值采样 */
  private sampleAt(t: number): { x: number; z: number; v: number; heading: number } {
    const s = this.trace!.samples;
    const n = s.length;
    if (n === 0) return { x: 0, z: 0, v: 0, heading: 0 };
    if (t <= s[0].t) {
      const a = s[0];
      const b = s[1] ?? a;
      return { x: a.x, z: a.z, v: a.v ?? 0, heading: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    if (t >= s[n - 1].t) {
      const a = s[n - 2] ?? s[n - 1];
      const b = s[n - 1];
      return { x: b.x, z: b.z, v: b.v ?? 0, heading: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = s[lo];
    const b = s[hi];
    const span = b.t - a.t || 1e-6;
    const f = clamp((t - a.t) / span, 0, 1);
    const x = a.x + (b.x - a.x) * f;
    const z = a.z + (b.z - a.z) * f;
    const v = (a.v ?? 0) + ((b.v ?? a.v ?? 0) - (a.v ?? 0)) * f;
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    return { x, z, v, heading };
  }

  private posAt(t: number): { x: number; z: number } {
    return this.sampleAt(t);
  }

  private steerAt(t: number): number {
    const h1 = this.sampleAt(clamp(t + 0.45, 0, this.duration)).heading;
    const h0 = this.sampleAt(clamp(t - 0.45, 0, this.duration)).heading;
    return clamp(angleDiff(h1, h0) * 1.1, -0.55, 0.55);
  }

  private apply(dt: number): void {
    if (!this.trace) return;
    const s = this.sampleAt(this.time);
    const steer = this.steerAt(this.time);
    this.kart.setVisible(true);
    this.kart.update({ x: s.x, z: s.z, heading: s.heading, speed: Math.max(0, s.v), steer }, dt);
    this.liveMarks.setProgress(this.time / Math.max(0.01, this.trace.totalTime));
  }

  private emit(): void {
    if (!this.onTelemetry || !this.trace) return;
    const s = this.sampleAt(this.time);
    this.onTelemetry({
      t: this.time,
      total: this.trace.totalTime,
      speedKmh: s.v * 3.6,
      x: s.x,
      z: s.z,
      heading: s.heading,
      playing: this.playing,
      ended: this.ended,
    });
  }

  update(dt: number): void {
    if (!this.trace) return;
    if (this.playing) {
      this.time += dt * this.rate;
      if (this.time >= this.trace.totalTime) {
        this.time = this.trace.totalTime;
        this.playing = false;
        this.ended = true;
        this.apply(dt);
        this.emit();
        this.onEnded?.();
      } else {
        this.apply(dt);
      }
    }
    this.teleAcc += dt;
    if (this.teleAcc >= 0.08) {
      this.teleAcc = 0;
      this.emit();
    }
  }
}
