// 3D 覆盖层：最优线（速度着色）、刹车点/弯心标记与标签、学员轨迹
import * as THREE from 'three';
import type { BrakePoint, GpsSample, RacingLine } from '../core/types';
import { createStripGeometry, speedColor } from './ribbon';
import { textSprite } from './textures';
import { disposeObject } from './TrackView';

export class OverlayLayer {
  readonly group = new THREE.Group();
  private markers = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.group.add(this.markers);
    scene.add(this.group);
  }

  clear(): void {
    for (const child of [...this.group.children]) {
      if (child === this.markers) continue;
      this.group.remove(child);
      disposeObject(child);
    }
    this.markers.clear();
    this.group.remove(this.markers);
    disposeObject(this.markers);
    this.markers = new THREE.Group();
    this.group.add(this.markers);
  }

  /** 最优线：按速度着色的贴地色带 */
  showOptimalSpeedLine(opt: RacingLine): void {
    const pts = opt.points.map((p) => ({ x: p.x, z: p.z }));
    const vMax = Math.max(...opt.points.map((p) => p.v), 1);
    const geo = createStripGeometry(pts, {
      closed: true,
      halfWidth: 0.32,
      y: 0.075,
      colorAt: (i) => speedColor(opt.points[i].v, vMax),
    });
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  /** 单色线（对比页用） */
  showPlainLine(points: { x: number; z: number }[], color: number, width = 0.2, y = 0.08, closed = true): void {
    const geo = createStripGeometry(points, { closed, halfWidth: width / 2 + 0.06, y, colorAt: () => new THREE.Color(color) });
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  /** 学员/GPS 轨迹 */
  showTrace(samples: GpsSample[], color: number, width = 0.3): void {
    const pts = samples.map((s) => ({ x: s.x, z: s.z }));
    this.showPlainLine(pts, color, width, 0.085, false);
  }

  /** 刹车点（红）+ 弯心（黄）标记与文字标签 */
  showBrakeMarkers(brakePoints: BrakePoint[], labels = true): void {
    const redMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    const yellowMat = new THREE.MeshBasicMaterial({ color: 0xffd23f });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xd8dce2, roughness: 0.6 });
    for (const bp of brakePoints) {
      // 刹车点地面红环
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.09, 8, 26), redMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(bp.x, 0.1, bp.z);
      this.markers.add(ring);
      // 刹车旗
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 8), poleMat);
      pole.position.set(bp.x, 0.75, bp.z);
      this.markers.add(pole);
      const flag = new THREE.Mesh(
        new THREE.PlaneGeometry(0.75, 0.45),
        new THREE.MeshBasicMaterial({ color: 0xff3b30, side: THREE.DoubleSide })
      );
      flag.position.set(bp.x + 0.38, 1.45, bp.z);
      this.markers.add(flag);
      // 弯心黄环
      if (bp.apexX !== undefined && bp.apexZ !== undefined) {
        const apex = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.07, 8, 24), yellowMat);
        apex.rotation.x = -Math.PI / 2;
        apex.position.set(bp.apexX, 0.1, bp.apexZ);
        this.markers.add(apex);
      }
      if (labels) {
        const label = textSprite(
          `${bp.cornerId} ${bp.noBrake ? '收油' : bp.distanceToApex + 'm'}`,
          bp.noBrake ? 'rgba(38,90,60,0.85)' : 'rgba(120,24,20,0.88)',
          '#ffffff',
          0.72
        );
        label.position.set(bp.x, 2.9, bp.z);
        this.markers.add(label);
      }
    }
  }

  setMarkersVisible(v: boolean): void {
    this.markers.visible = v;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    disposeObject(this.group);
  }
}
