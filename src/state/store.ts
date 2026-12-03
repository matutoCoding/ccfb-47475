// 全局应用状态：IndexedDB 数据、当前选择、赛道几何缓存、最优线缓存、订阅通知
import type {
  LapRecord,
  RacingLine,
  Student,
  TrackConfig,
  TrackData,
  Vehicle,
} from '../core/types';
import { TRACK_DEFS, getTrackDef } from '../core/tracks';
import { buildTrack, makeDefaultConfig } from '../core/track';
import { BUILTIN_VEHICLES } from '../core/vehicles';
import { optimizeLine } from '../core/optimizer';
import {
  isSeeded,
  loadDbData,
  writeSeedData,
  idbPut,
  idbDelete,
  STORES,
  type DbData,
} from '../core/db';
import { buildSeedDatasetFromOpt } from '../core/seed';

export interface BootState {
  phase: 'loading' | 'ready' | 'error';
  message: string;
  progress: number;
}

type Listener = () => void;

export class Store {
  db: DbData | null = null;
  boot: BootState = { phase: 'loading', message: '正在初始化…', progress: 0 };

  trackId = 'moon-shadow';
  vehicleId = 'kart-trainer-7hp';
  studentId = 'stu-li';
  lapId: string | null = null;

  private trackCache = new Map<string, { at: number; data: TrackData }>();
  private optCache = new Map<string, RacingLine>();
  private optPending = new Map<string, Promise<RacingLine>>();
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  /** 启动：优先读取已种子化的 IDB；否则拉取校准 JSON 写入；再失败则现场计算生成 */
  async init(): Promise<void> {
    try {
      if (await isSeeded()) {
        this.db = await loadDbData();
        this.boot = { phase: 'ready', message: '就绪', progress: 1 };
        this.emit();
        return;
      }
      this.boot = { phase: 'loading', message: '正在载入校准圈速数据…', progress: 0.2 };
      this.emit();
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}seed/seed-data.json`);
        if (res.ok) {
          const json = (await res.json()) as {
            students: Student[];
            laps: LapRecord[];
          };
          const tracks = TRACK_DEFS.map((d) => buildTrack(d));
          const configs = tracks.map((t) => makeDefaultConfig(t));
          const data: DbData = {
            students: json.students,
            vehicles: [...BUILTIN_VEHICLES],
            trackConfigs: configs,
            laps: json.laps,
          };
          await writeSeedData(data);
          this.db = data;
          this.boot = { phase: 'ready', message: '就绪', progress: 1 };
          this.emit();
          return;
        }
      } catch {
        // 落到现场生成
      }
      // 兜底：现场跑优化器并生成种子（较慢）
      this.boot = { phase: 'loading', message: '首次运行：正在计算最优线与学员圈速…', progress: 0.3 };
      this.emit();
      const tracks = TRACK_DEFS.map((d) => buildTrack(d));
      const vehicles = [...BUILTIN_VEHICLES];
      const optMap = new Map<string, RacingLine>();
      let n = 0;
      const total = tracks.length * vehicles.length;
      for (const t of tracks) {
        for (const v of vehicles) {
          this.boot = {
            phase: 'loading',
            message: `计算 ${t.def.name} · ${v.name} 最优线…`,
            progress: 0.3 + (n / total) * 0.6,
          };
          this.emit();
          const opt = await optimizeLine(t, v, {});
          optMap.set(`${t.def.id}:${v.id}`, opt);
          n++;
        }
      }
      const dataset = buildSeedDatasetFromOpt(tracks, vehicles, optMap);
      const configs = tracks.map((t) => makeDefaultConfig(t));
      const data: DbData = {
        students: dataset.students,
        vehicles,
        trackConfigs: configs,
        laps: dataset.laps,
      };
      await writeSeedData(data);
      this.db = data;
      this.boot = { phase: 'ready', message: '就绪', progress: 1 };
      this.emit();
    } catch (e) {
      this.boot = { phase: 'error', message: `初始化失败：${(e as Error).message}`, progress: 0 };
      this.emit();
    }
  }

  // ---- 赛道 ----
  get trackDefs() {
    return TRACK_DEFS;
  }
  getTrackDef(id: string) {
    return getTrackDef(id);
  }
  getConfig(trackId: string): TrackConfig {
    const found = this.db?.trackConfigs.find((c) => c.trackId === trackId);
    if (found) return found;
    const t = buildTrack(getTrackDef(trackId));
    const cfg = makeDefaultConfig(t);
    this.db?.trackConfigs.push(cfg);
    return cfg;
  }
  /** 构建带用户配置的 TrackData（配置变更后缓存自动失效） */
  getTrackData(trackId: string = this.trackId): TrackData {
    const cfg = this.getConfig(trackId);
    const cached = this.trackCache.get(trackId);
    if (cached && cached.at === cfg.updatedAt) return cached.data;
    const data = buildTrack(getTrackDef(trackId), cfg);
    this.trackCache.set(trackId, { at: cfg.updatedAt, data });
    return data;
  }
  async saveTrackConfig(cfg: TrackConfig): Promise<void> {
    await idbPut(STORES.trackConfigs, cfg);
    const list = this.db!.trackConfigs;
    const i = list.findIndex((c) => c.trackId === cfg.trackId);
    if (i >= 0) list[i] = cfg;
    else list.push(cfg);
    this.trackCache.delete(cfg.trackId);
    for (const key of [...this.optCache.keys()]) if (key.startsWith(`${cfg.trackId}:`)) this.optCache.delete(key);
    this.emit();
  }

  // ---- 车型 ----
  get vehicles(): Vehicle[] {
    return this.db?.vehicles ?? BUILTIN_VEHICLES;
  }
  getVehicle(id: string): Vehicle {
    return this.vehicles.find((v) => v.id === id) ?? BUILTIN_VEHICLES[0];
  }
  async saveVehicle(v: Vehicle): Promise<void> {
    await idbPut(STORES.vehicles, v);
    const list = this.db!.vehicles;
    const i = list.findIndex((x) => x.id === v.id);
    if (i >= 0) list[i] = v;
    else list.push(v);
    for (const key of [...this.optCache.keys()]) if (key.endsWith(`:${v.id}`)) this.optCache.delete(key);
    this.emit();
  }
  async deleteVehicle(id: string): Promise<void> {
    if (BUILTIN_VEHICLES.some((v) => v.id === id)) return;
    await idbDelete(STORES.vehicles, id);
    this.db!.vehicles = this.db!.vehicles.filter((v) => v.id !== id);
    this.emit();
  }

  // ---- 学员 ----
  get students(): Student[] {
    return this.db?.students ?? [];
  }
  getStudent(id: string): Student | undefined {
    return this.students.find((s) => s.id === id);
  }
  async saveStudent(s: Student): Promise<void> {
    await idbPut(STORES.students, s);
    const list = this.db!.students;
    const i = list.findIndex((x) => x.id === s.id);
    if (i >= 0) list[i] = s;
    else list.push(s);
    this.emit();
  }
  async deleteStudent(id: string): Promise<void> {
    await idbDelete(STORES.students, id);
    const laps = this.db!.laps.filter((l) => l.studentId === id);
    for (const l of laps) await idbDelete(STORES.laps, l.id);
    this.db!.students = this.db!.students.filter((s) => s.id !== id);
    this.db!.laps = this.db!.laps.filter((l) => l.studentId !== id);
    this.emit();
  }

  // ---- 圈速 ----
  get laps(): LapRecord[] {
    return this.db?.laps ?? [];
  }
  lapsFor(trackId: string, studentId?: string): LapRecord[] {
    return this.laps
      .filter((l) => l.trackId === trackId && (!studentId || l.studentId === studentId))
      .sort((a, b) => a.date - b.date || a.lapNo - b.lapNo);
  }
  studentLaps(studentId: string, trackId: string): LapRecord[] {
    return this.lapsFor(trackId, studentId);
  }
  bestLap(studentId: string, trackId: string): LapRecord | null {
    const ls = this.studentLaps(studentId, trackId);
    return ls.length ? ls.reduce((a, b) => (b.totalTime < a.totalTime ? b : a)) : null;
  }
  getLap(id: string | null): LapRecord | undefined {
    return id ? this.laps.find((l) => l.id === id) : undefined;
  }
  selectedLap(): LapRecord | undefined {
    return this.getLap(this.lapId) ?? this.bestLap(this.studentId, this.trackId) ?? undefined;
  }
  async addLap(lap: LapRecord): Promise<void> {
    await idbPut(STORES.laps, lap);
    this.db!.laps.push(lap);
    this.emit();
  }
  async deleteLap(id: string): Promise<void> {
    await idbDelete(STORES.laps, id);
    this.db!.laps = this.db!.laps.filter((l) => l.id !== id);
    if (this.lapId === id) this.lapId = null;
    this.emit();
  }

  // ---- 最优线缓存 ----
  getOptCached(trackId: string, vehicleId: string): RacingLine | undefined {
    return this.optCache.get(`${trackId}:${vehicleId}`);
  }
  async computeOpt(
    trackId: string,
    vehicleId: string,
    onProgress?: (msg: string, done: number, total: number) => void
  ): Promise<RacingLine> {
    const key = `${trackId}:${vehicleId}`;
    const cached = this.optCache.get(key);
    if (cached) return cached;
    const pending = this.optPending.get(key);
    if (pending) return pending;
    const track = this.getTrackData(trackId);
    const vehicle = this.getVehicle(vehicleId);
    const p = optimizeLine(track, vehicle, {
      onProgress: (phase, done, total) => onProgress?.(phase, done, total),
    }).then((opt) => {
      this.optCache.set(key, opt);
      this.optPending.delete(key);
      return opt;
    });
    this.optPending.set(key, p);
    return p;
  }

  setSelection(patch: { trackId?: string; vehicleId?: string; studentId?: string; lapId?: string | null }): void {
    if (patch.trackId !== undefined) this.trackId = patch.trackId;
    if (patch.vehicleId !== undefined) this.vehicleId = patch.vehicleId;
    if (patch.studentId !== undefined) this.studentId = patch.studentId;
    if (patch.lapId !== undefined) this.lapId = patch.lapId;
    this.emit();
  }
}

export const store = new Store();
