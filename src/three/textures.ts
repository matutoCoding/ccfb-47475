// 程序化 Canvas 纹理（沥青 / 草地 / 路肩 / 棋盘 / 标牌 / 文字精灵）
import * as THREE from 'three';

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function noiseSpeckle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  base: [number, number, number],
  amp: number,
  count: number
): void {
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const n = (Math.random() * 2 - 1) * amp;
    img.data[i * 4] = Math.max(0, Math.min(255, base[0] + n));
    img.data[i * 4 + 1] = Math.max(0, Math.min(255, base[1] + n));
    img.data[i * 4 + 2] = Math.max(0, Math.min(255, base[2] + n));
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < count; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = Math.random() * 1.6 + 0.4;
    const dark = Math.random() > 0.5;
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.10)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function asphaltTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(256, 256);
  noiseSpeckle(ctx, 256, 256, [58, 62, 70], 16, 900);
  // 细微纵向纹理
  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = Math.random() > 0.5 ? '#000' : '#fff';
    ctx.beginPath();
    const x = Math.random() * 256;
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (Math.random() * 20 - 10), 256);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function grassTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(512, 512);
  noiseSpeckle(ctx, 512, 512, [79, 122, 58], 26, 2600);
  // 割草条纹
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(0, i * 64, 512, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(60, 60);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 路肩红白块纹理（u 沿长度方向重复） */
export function curbTexture(red: number, white: number): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(128, 32);
  const rc = '#' + new THREE.Color(red).getHexString();
  const wc = '#' + new THREE.Color(white).getHexString();
  const blocks = 4;
  for (let i = 0; i < blocks; i++) {
    ctx.fillStyle = i % 2 === 0 ? rc : wc;
    ctx.fillRect((i * 128) / blocks, 0, 128 / blocks, 32);
  }
  // 噪点做旧
  ctx.globalAlpha = 0.12;
  for (let i = 0; i < 300; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#000' : '#fff';
    ctx.fillRect(Math.random() * 128, Math.random() * 32, 2, 2);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 起点黑白棋盘 */
export function checkerTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(256, 64);
  const cols = 16;
  const rows = 4;
  const cw = 256 / cols;
  const ch = 64 / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f4f0' : '#1c1e22';
      ctx.fillRect(x * cw, y * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 龙门横幅纹理 */
export function bannerTexture(text: string, sub = ''): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(1024, 160);
  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#10243f');
  grad.addColorStop(0.5, '#1b3a63');
  grad.addColorStop(1, '#10243f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 160);
  ctx.strokeStyle = '#f2c14e';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 1008, 144);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, sub ? 62 : 82);
  if (sub) {
    ctx.fillStyle = '#f2c14e';
    ctx.font = 'bold 30px "Microsoft YaHei", sans-serif';
    ctx.fillText(sub, 512, 122);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 弯道号码牌 */
export function cornerSignTexture(num: number, color: number): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  ctx.beginPath();
  ctx.arc(64, 64, 58, 0, Math.PI * 2);
  ctx.fillStyle = '#' + new THREE.Color(color).getHexString();
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 72px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 文字精灵（刹车点标签等） */
export function textSprite(text: string, bg = 'rgba(20,24,32,0.82)', fg = '#ffffff', scale = 1): THREE.Sprite {
  const [c, ctx] = canvas2d(512, 128);
  ctx.fillStyle = bg;
  const r = 24;
  ctx.beginPath();
  ctx.roundRect(4, 20, 504, 88, r);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = 'bold 44px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(7.2 * scale, 1.8 * scale, 1);
  sp.renderOrder = 999;
  return sp;
}

/** 天空渐变球纹理 */
export function skyTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(16, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#5f97d6');
  g.addColorStop(0.55, '#9cc4ec');
  g.addColorStop(1, '#dceffb');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
