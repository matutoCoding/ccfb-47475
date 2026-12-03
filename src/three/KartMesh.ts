// 低多边形卡丁车 + 车手模型；提供位置/航向/速度/转向更新
import * as THREE from 'three';

export interface KartTransform {
  x: number;
  z: number;
  /** 航向 φ = atan2(tx,tz)，与赛道约定一致（模型本地 +Z 为车头） */
  heading: number;
  speed: number; // m/s
  steer: number; // 前轮转角 rad
}

export class KartMesh {
  readonly group = new THREE.Group();
  private wheelSpins: THREE.Object3D[] = [];
  private frontSteers: THREE.Group[] = [];
  private spinAngle = 0;
  private wheelRadius = 0.2;
  private bodyMat: THREE.MeshStandardMaterial;

  constructor(color: number) {
    this.bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.8 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.95 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xb8bec8, roughness: 0.35, metalness: 0.7 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.9 });
    const suitMat = new THREE.MeshStandardMaterial({ color: 0x27406b, roughness: 0.8 });
    const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf2c14e, roughness: 0.3, metalness: 0.1 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0c0f16, roughness: 0.2, metalness: 0.4 });

    // 底盘地板
    const floor = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.12, 1.75), dark);
    floor.position.y = 0.26;
    floor.castShadow = true;
    this.group.add(floor);

    // 车身主壳（彩色）
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.3, 1.5), this.bodyMat);
    body.position.set(0, 0.42, -0.05);
    body.castShadow = true;
    this.group.add(body);

    // 前鼻锥
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.55), this.bodyMat);
    nose.position.set(0, 0.4, 0.78);
    nose.castShadow = true;
    this.group.add(nose);
    const noseTip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.25), this.bodyMat);
    noseTip.position.set(0, 0.36, 1.12);
    this.group.add(noseTip);

    // 侧箱
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.95), this.bodyMat);
      pod.position.set(side * 0.62, 0.4, -0.1);
      pod.castShadow = true;
      this.group.add(pod);
    }

    // 后保险杠 / 尾护
    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.12, 0.12), dark);
    rearBumper.position.set(0, 0.42, -0.95);
    this.group.add(rearBumper);
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.1, 0.1), dark);
    frontBumper.position.set(0, 0.3, 1.28);
    this.group.add(frontBumper);

    // 座椅
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.5), seatMat);
    seat.position.set(0, 0.56, -0.28);
    seat.castShadow = true;
    this.group.add(seat);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.62, 0.14), seatMat);
    seatBack.position.set(0, 0.82, -0.52);
    seatBack.rotation.x = -0.18;
    seatBack.castShadow = true;
    this.group.add(seatBack);

    // 车手躯干 + 头盔
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.32, 4, 10), suitMat);
    torso.position.set(0, 0.92, -0.3);
    torso.rotation.x = 0.12;
    torso.castShadow = true;
    this.group.add(torso);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 14), helmetMat);
    helmet.position.set(0, 1.28, -0.22);
    helmet.castShadow = true;
    this.group.add(helmet);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.08), visorMat);
    visor.position.set(0, 1.29, -0.05);
    this.group.add(visor);

    // 方向盘 + 柱
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.025, 8, 20), dark);
    wheel.position.set(0, 0.78, 0.28);
    wheel.rotation.x = -0.5;
    this.group.add(wheel);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), dark);
    column.position.set(0, 0.66, 0.16);
    column.rotation.x = 0.7;
    this.group.add(column);

    // 四个车轮（前轮回转组 + 滚动组）
    const wheelPositions: [number, number, boolean][] = [
      [-0.66, 0.72, true],
      [0.66, 0.72, true],
      [-0.68, -0.62, false],
      [0.68, -0.62, false],
    ];
    const tireGeo = new THREE.CylinderGeometry(this.wheelRadius, this.wheelRadius, 0.16, 18);
    tireGeo.rotateZ(Math.PI / 2); // 轴沿 X
    const rimGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.17, 12);
    rimGeo.rotateZ(Math.PI / 2);
    for (const [x, z, front] of wheelPositions) {
      const steerGroup = new THREE.Group();
      steerGroup.position.set(x, this.wheelRadius, z);
      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      spinGroup.add(tire);
      const rim = new THREE.Mesh(rimGeo, rimMat);
      spinGroup.add(rim);
      // 轮毂辐条标记（便于看到转动）
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.05), rimMat);
      spoke.position.x = 0;
      spinGroup.add(spoke);
      steerGroup.add(spinGroup);
      this.group.add(steerGroup);
      this.wheelSpins.push(spinGroup);
      if (front) this.frontSteers.push(steerGroup);
    }

    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  setColor(color: number): void {
    this.bodyMat.color.setHex(color);
  }

  update(t: KartTransform, dt: number): void {
    this.group.position.set(t.x, 0, t.z);
    this.group.rotation.y = t.heading;
    this.spinAngle += (t.speed * dt) / this.wheelRadius;
    for (const w of this.wheelSpins) w.rotation.x = this.spinAngle;
    for (const s of this.frontSteers) s.rotation.y = t.steer;
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }
}
