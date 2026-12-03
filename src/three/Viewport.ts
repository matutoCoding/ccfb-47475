// Viewport：装配 SceneManager / TrackView / TireMarks / Overlays / Kart / ReplayPlayer，
// 负责第三人称与车载相机 rig，是 UI 与 3D 之间的唯一门面。
import * as THREE from 'three';
import type { CameraMode, SceneManager as SM } from './SceneManager';
import { SceneManager } from './SceneManager';
import { TrackView } from './TrackView';
import { TireMarkLayer, LiveMarks } from './TireMarks';
import { OverlayLayer } from './Overlays';
import { KartMesh } from './KartMesh';
import { ReplayPlayer, type ReplayTrace, type Telemetry } from './ReplayPlayer';
import type { LapRecord, RacingLine, TrackData } from '../core/types';

export type ViewCameraMode = CameraMode;

export class Viewport {
  readonly sm: SceneManager;
  readonly trackView: TrackView;
  readonly marks: TireMarkLayer;
  readonly liveMarks: LiveMarks;
  readonly overlays: OverlayLayer;
  readonly kart: KartMesh;
  readonly player: ReplayPlayer;
  cameraMode: ViewCameraMode = 'orbit';
  private camPos = new THREE.Vector3(120, 150, 190);
  private camLook = new THREE.Vector3(0, 0, 0);
  private camInit = false;
  private unsub: () => void;

  constructor(container: HTMLElement) {
    this.sm = new SceneManager(container);
    this.trackView = new TrackView(this.sm.scene);
    this.marks = new TireMarkLayer(this.sm.scene);
    this.liveMarks = new LiveMarks(this.sm.scene);
    this.overlays = new OverlayLayer(this.sm.scene);
    this.kart = new KartMesh(0xe8533f);
    this.kart.group.visible = false;
    this.sm.scene.add(this.kart.group);
    this.player = new ReplayPlayer(this.kart, this.liveMarks);
    this.unsub = this.sm.addUpdater((dt) => this.frame(dt));
  }

  private frame(dt: number): void {
    this.player.update(dt);
    if (this.cameraMode !== 'orbit' && this.kart.group.visible) {
      const g = this.kart.group;
      const h = g.rotation.y;
      const fx = Math.sin(h);
      const fz = Math.cos(h);
      const px = g.position.x;
      const pz = g.position.z;
      if (this.cameraMode === 'chase') {
        const desired = new THREE.Vector3(px - fx * 7.6, 3.5, pz - fz * 7.6);
        const k = 1 - Math.exp(-dt * 5.5);
        this.camPos.lerp(desired, k);
        this.sm.camera.position.copy(this.camPos);
        const look = new THREE.Vector3(px + fx * 5, 1.1, pz + fz * 5);
        this.camLook.lerp(look, 1 - Math.exp(-dt * 8));
        this.sm.camera.lookAt(this.camLook);
        this.sm.camera.fov += (62 - this.sm.camera.fov) * Math.min(1, dt * 4);
        this.sm.camera.updateProjectionMatrix();
      } else {
        // 车载视角：头盔位置
        this.sm.camera.position.set(px + fx * 0.1, 1.22, pz + fz * 0.1);
        this.sm.camera.lookAt(px + fx * 14, 1.05, pz + fz * 14);
        this.sm.camera.fov += (72 - this.sm.camera.fov) * Math.min(1, dt * 6);
        this.sm.camera.updateProjectionMatrix();
      }
      this.sm.controls.target.set(px, 0, pz);
    }
  }

  setTrack(track: TrackData): void {
    this.trackView.setTrack(track);
    this.sm.frameTrack(track.bounds, track.centroid);
    this.camInit = false;
    this.cameraMode = 'orbit';
    this.sm.cameraMode = 'orbit';
    this.camPos.copy(this.sm.camera.position);
    this.camLook.copy(this.sm.controls.target);
  }

  setAccumulatedLaps(laps: LapRecord[]): void {
    this.marks.setLaps(laps);
  }

  setKartColor(color: number): void {
    this.kart.setColor(color);
  }

  setCameraMode(m: ViewCameraMode): void {
    this.cameraMode = m;
    this.sm.cameraMode = m;
    if (m === 'chase') {
      this.camPos.copy(this.sm.camera.position);
      this.camLook.copy(this.sm.controls.target);
      this.camInit = true;
    }
  }

  cycleCameraMode(): ViewCameraMode {
    const order: ViewCameraMode[] = ['chase', 'cockpit', 'orbit'];
    const idx = order.indexOf(this.cameraMode);
    const next = order[(idx + 1) % order.length];
    this.setCameraMode(next);
    return next;
  }

  clearOverlays(): void {
    this.overlays.clear();
  }

  showOptimalLine(opt: RacingLine, markers = true, labels = true): void {
    this.overlays.clear();
    this.overlays.showOptimalSpeedLine(opt);
    if (markers) this.overlays.showBrakeMarkers(opt.brakePoints, labels);
  }

  showCompare(track: TrackData, opt: RacingLine, lap: LapRecord, studentColor: number): void {
    this.overlays.clear();
    // 最优线用青色实线
    this.overlays.showPlainLine(opt.points.map((p) => ({ x: p.x, z: p.z })), 0x35e0ff, 0.34, 0.08, true);
    // 学员轨迹用学员色
    this.overlays.showTrace(lap.samples, studentColor, 0.3);
    this.overlays.showBrakeMarkers(opt.brakePoints, false);
    void track;
  }

  loadReplay(trace: ReplayTrace, kartColor: number, telemetry?: (t: Telemetry) => void): void {
    this.kart.setColor(kartColor);
    this.player.onTelemetry = telemetry ?? null;
    this.player.load(trace, true);
    this.setCameraMode('chase');
    // 立即把相机放到车后
    const s = trace.samples[0];
    const s1 = trace.samples[1] ?? s;
    const h = Math.atan2(s1.x - s.x, s1.z - s.z);
    this.sm.camera.position.set(s.x - Math.sin(h) * 7.6, 3.5, s.z - Math.cos(h) * 7.6);
    this.sm.camera.lookAt(s.x + Math.sin(h) * 5, 1.1, s.z + Math.cos(h) * 5);
    this.camPos.copy(this.sm.camera.position);
    this.camLook.set(s.x, 1, s.z);
  }

  stopReplay(): void {
    this.player.stop();
    this.liveMarks.hide();
  }

  dispose(): void {
    this.unsub();
    this.player.stop();
    this.marks.dispose(this.sm.scene);
    this.liveMarks.dispose(this.sm.scene);
    this.overlays.dispose(this.sm.scene);
    this.trackView.dispose();
    this.sm.dispose();
  }
}
