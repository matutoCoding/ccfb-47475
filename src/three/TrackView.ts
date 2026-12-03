// 赛道静态 3D 场景：路面、路肩、边线、起点棋盘、龙门、弯号、轮胎墙、树木、维修区
import * as THREE from 'three';
import type { TrackData } from '../core/types';
import { frameAt } from '../core/track';
import { mulberry32 } from '../core/math';
import { createStripGeometry } from './ribbon';
import {
  asphaltTexture,
  grassTexture,
  curbTexture,
  checkerTexture,
  bannerTexture,
  cornerSignTexture,
  textSprite,
} from './textures';

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) {
      const anyM = m as THREE.MeshStandardMaterial;
      for (const key of ['map', 'emissiveMap', 'alphaMap'] as const) {
        const tex = (anyM as any)[key] as THREE.Texture | undefined;
        if (tex) tex.dispose();
      }
      m.dispose();
    }
  });
}

function ptsOf(track: TrackData): { x: number; z: number }[] {
  return track.samples.map((s) => ({ x: s.x, z: s.z }));
}

/** 沿弧长区间取中心线点（含端点） */
function rangePoints(track: TrackData, s0: number, s1: number, step = 1): { x: number; z: number }[] {
  const L = track.length;
  const pts: { x: number; z: number }[] = [];
  let s = s0;
  const wrapped = s1 < s0;
  const end = wrapped ? s1 + L : s1;
  while (s <= end + 1e-6) {
    const f = frameAt(track, ((s % L) + L) % L);
    pts.push({ x: f.x, z: f.z });
    s += step;
  }
  return pts;
}

export function buildTrackGroup(track: TrackData): THREE.Group {
  const group = new THREE.Group();
  const W = track.def.width;
  const pts = ptsOf(track);

  // 地面
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1900, 1900),
    new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.08;
  ground.receiveShadow = true;
  group.add(ground);

  // 路肩外的缓冲区（深色沥青/碎石）
  const shoulder = new THREE.Mesh(
    createStripGeometry(pts, { closed: true, halfWidth: W / 2 + 1.7, y: 0.005, uvTile: 8 }),
    new THREE.MeshStandardMaterial({ color: 0x4a4d55, roughness: 1, side: THREE.DoubleSide })
  );
  shoulder.receiveShadow = true;
  group.add(shoulder);

  // 主路面
  const road = new THREE.Mesh(
    createStripGeometry(pts, { closed: true, halfWidth: W / 2, y: 0.02, uvTile: 6 }),
    new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide })
  );
  road.receiveShadow = true;
  group.add(road);

  // 白色边线
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xeef0ea, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(
      createStripGeometry(pts, { closed: true, offset: side * (W / 2 - 0.22), halfWidth: 0.09, y: 0.045 }),
      lineMat
    );
    group.add(edge);
  }

  // 路肩（按弯道配置）
  const curbTexIn = curbTexture(track.def.theme.curbRed, track.def.theme.curbWhite);
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTexIn, roughness: 0.85, side: THREE.DoubleSide });
  for (const c of track.corners) {
    if (!c.curbEnabled) continue;
    const w = c.curbWidth;
    // 弯心内侧路肩
    const inRange = rangePoints(track, c.sStart - 3, c.sEnd + 3, 1.2);
    const inStrip = new THREE.Mesh(
      createStripGeometry(inRange, {
        closed: false,
        offset: c.sign * (W / 2 + w / 2 - 0.28),
        halfWidth: w / 2,
        y: 0.05,
        uvTile: 2.4,
      }),
      curbMat
    );
    inStrip.receiveShadow = true;
    group.add(inStrip);
    // 出弯外侧路肩
    if (c.curbBothSides) {
      const outRange = rangePoints(track, c.sApex, c.sEnd + 3, 1.2);
      const outStrip = new THREE.Mesh(
        createStripGeometry(outRange, {
          closed: false,
          offset: -c.sign * (W / 2 + w / 2 - 0.2),
          halfWidth: w / 2,
          y: 0.05,
          uvTile: 2.4,
        }),
        curbMat
      );
      group.add(outStrip);
    }
  }

  // 起点/终点棋盘线（s=0）
  const f0 = frameAt(track, 0);
  const checker = new THREE.Mesh(
    new THREE.PlaneGeometry(W, 1.5),
    new THREE.MeshBasicMaterial({ map: checkerTexture(), side: THREE.DoubleSide })
  );
  checker.geometry.rotateX(-Math.PI / 2);
  checker.rotation.y = Math.atan2(f0.tx, f0.tz);
  checker.position.set(f0.x, 0.06, f0.z);
  group.add(checker);

  // 起点龙门
  const gantry = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2c313a, roughness: 0.55, metalness: 0.35 });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 4.8, 12), postMat);
    post.position.set(f0.x + f0.rx * side * (W / 2 + 1.1), 2.4, f0.z + f0.rz * side * (W / 2 + 1.1));
    post.castShadow = true;
    gantry.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(W + 2.8, 0.95, 0.5), postMat);
  beam.position.set(f0.x, 4.7, f0.z);
  beam.rotation.y = Math.atan2(f0.tx, f0.tz);
  beam.castShadow = true;
  gantry.add(beam);
  const bannerTex = bannerTexture(track.def.name, track.def.subtitle);
  for (const face of [0, Math.PI]) {
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(W + 2.4, 0.82),
      new THREE.MeshBasicMaterial({ map: bannerTex, side: THREE.DoubleSide })
    );
    banner.position.set(f0.x + f0.tx * 0.27 * (face === 0 ? 1 : -1), 4.7, f0.z + f0.tz * 0.27 * (face === 0 ? 1 : -1));
    banner.rotation.y = Math.atan2(f0.tx, f0.tz) + face;
    gantry.add(banner);
  }
  group.add(gantry);

  // 弯道号码牌
  for (const c of track.corners) {
    const num = parseInt(c.id.replace('T', ''), 10);
    const fs = frameAt(track, Math.max(0, c.sStart - 4));
    const lat = -c.sign * (W / 2 + 1.9);
    const sx = fs.x + fs.rx * lat;
    const sz = fs.z + fs.rz * lat;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.09, 1.9, 8),
      new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.7 })
    );
    pole.position.set(sx, 0.95, sz);
    pole.castShadow = true;
    group.add(pole);
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 1.15),
      new THREE.MeshBasicMaterial({ map: cornerSignTexture(num, c.sign > 0 ? 0xd8442f : 0x2f7fe0), transparent: true, side: THREE.DoubleSide })
    );
    board.position.set(sx, 2.1, sz);
    board.rotation.y = Math.atan2(fs.tx, fs.tz) + Math.PI;
    group.add(board);
  }

  // 轮胎墙（弯道外侧堆叠轮胎，InstancedMesh）
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x191b1f, roughness: 0.95 });
  const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 14);
  const tireMatrices: THREE.Matrix4[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const addTireStack = (x: number, z: number) => {
    for (let layer = 0; layer < 2; layer++) {
      eul.set(0, Math.random() * Math.PI, 0);
      q.setFromEuler(eul);
      m4.compose(new THREE.Vector3(x, 0.13 + layer * 0.27, z), q, new THREE.Vector3(1, 1, 1));
      tireMatrices.push(m4.clone());
    }
  };
  for (const c of track.corners) {
    for (let s = c.sStart - 6; s <= c.sEnd + 6; s += 3.6) {
      const f = frameAt(track, ((s % track.length) + track.length) % track.length);
      const lat = -c.sign * (W / 2 + 2.5);
      addTireStack(f.x + f.rx * lat, f.z + f.rz * lat);
    }
  }
  for (let s = 2; s <= 20; s += 4) {
    const f = frameAt(track, s);
    for (const side of [-1, 1]) addTireStack(f.x + f.rx * side * (W / 2 + 2.1), f.z + f.rz * side * (W / 2 + 2.1));
  }
  const tires = new THREE.InstancedMesh(tireGeo, tireMat, tireMatrices.length);
  tireMatrices.forEach((mat, i) => tires.setMatrixAt(i, mat));
  tires.castShadow = true;
  tires.receiveShadow = true;
  group.add(tires);

  // 树木（确定性散布，避开赛道）
  const rng = mulberry32(Math.round(track.length * 1000 + W * 100));
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 });
  const leafMats = [
    new THREE.MeshStandardMaterial({ color: 0x2f6b35, roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: 0x3c7d42, roughness: 1 }),
  ];
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.9, 7);
  const coneGeo1 = new THREE.ConeGeometry(1.6, 2.8, 9);
  const coneGeo2 = new THREE.ConeGeometry(1.15, 2.1, 9);
  let placed = 0;
  let guard = 0;
  while (placed < 30 && guard < 600) {
    guard++;
    const x = track.bounds.minX - 60 + rng() * (track.bounds.maxX - track.bounds.minX + 120);
    const z = track.bounds.minZ - 60 + rng() * (track.bounds.maxZ - track.bounds.minZ + 120);
    let near = Infinity;
    for (const sm of track.samples) {
      const d = Math.hypot(sm.x - x, sm.z - z);
      if (d < near) near = d;
    }
    if (near < W / 2 + 11) continue;
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.95;
    trunk.castShadow = true;
    tree.add(trunk);
    const c1 = new THREE.Mesh(coneGeo1, leafMats[placed % 2]);
    c1.position.y = 2.7;
    c1.castShadow = true;
    tree.add(c1);
    const c2 = new THREE.Mesh(coneGeo2, leafMats[(placed + 1) % 2]);
    c2.position.y = 4.0;
    c2.castShadow = true;
    tree.add(c2);
    const sc = 0.8 + rng() * 0.9;
    tree.scale.setScalar(sc);
    tree.position.set(x, 0, z);
    tree.rotation.y = rng() * Math.PI * 2;
    group.add(tree);
    placed++;
  }

  // 维修区小楼（起点侧方）
  const pit = new THREE.Group();
  const pitPos = { x: f0.x + f0.rx * (W / 2 + 15), z: f0.z + f0.rz * (W / 2 + 15) };
  const building = new THREE.Mesh(
    new THREE.BoxGeometry(22, 4.4, 10),
    new THREE.MeshStandardMaterial({ color: 0xd9dee6, roughness: 0.85 })
  );
  building.position.y = 2.2;
  building.castShadow = true;
  building.receiveShadow = true;
  pit.add(building);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(22.8, 0.5, 10.8),
    new THREE.MeshStandardMaterial({ color: 0x33415c, roughness: 0.7 })
  );
  roof.position.y = 4.65;
  roof.castShadow = true;
  pit.add(roof);
  // 车库门洞（深色贴条）
  for (let i = -1; i <= 1; i++) {
    const door = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 3),
      new THREE.MeshBasicMaterial({ color: 0x22262e })
    );
    door.position.set(i * 7, 1.6, 5.01);
    pit.add(door);
  }
  const pitLabel = textSprite('PIT 维修区', 'rgba(16,36,63,0.92)', '#f2c14e', 1.1);
  pitLabel.position.set(0, 6.4, 0);
  pit.add(pitLabel);
  pit.position.set(pitPos.x, 0, pitPos.z);
  pit.rotation.y = Math.atan2(f0.tx, f0.tz);
  group.add(pit);

  // 起点附近锥桶
  const coneGeo = new THREE.ConeGeometry(0.28, 0.78, 12);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6 });
  for (const [lat, along] of [
    [W / 2 + 0.7, 2.5],
    [W / 2 + 0.7, -2.5],
    [-W / 2 - 0.7, 2.5],
    [-W / 2 - 0.7, -2.5],
  ]) {
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(f0.x + f0.rx * lat + f0.tx * along, 0.39, f0.z + f0.rz * lat + f0.tz * along);
    cone.castShadow = true;
    group.add(cone);
  }

  return group;
}

/** TrackView：持有当前赛道组，切换时销毁重建 */
export class TrackView {
  readonly group = new THREE.Group();
  private current: THREE.Group | null = null;

  constructor(private scene: THREE.Scene) {
    scene.add(this.group);
  }

  setTrack(track: TrackData): void {
    if (this.current) {
      this.group.remove(this.current);
      disposeObject(this.current);
    }
    this.current = buildTrackGroup(track);
    this.group.add(this.current);
  }

  dispose(): void {
    if (this.current) disposeObject(this.current);
    this.scene.remove(this.group);
  }
}
