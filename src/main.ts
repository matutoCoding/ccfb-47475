// 应用入口：初始化数据 → 创建 3D 视口 → 启动路由
import './styles.css';
import { store } from './state/store';
import { Viewport } from './three/Viewport';
import { el, icon } from './ui/dom';
import { startRouter } from './ui/router';

function bootOverlay(): HTMLElement {
  const ov = el('div', { class: 'boot-overlay', id: 'boot-overlay' },
    el('div', { class: 'boot-logo' }, icon('flag', 40)),
    el('h2', null, '卡丁车赛道行车线分析系统'),
    el('p', null, '正在载入三条测试赛道、四台车型与 60 圈学员 GPS 数据…'),
    el('div', { class: 'boot-bar' }, el('div', { class: 'progress' }, el('i', { style: { width: '38%' } }))),
    el('div', { class: 'small muted', style: { marginTop: '-6px' } }, '车辆动力学 · 最优线优化 · 胎痕渲染均在浏览器本地计算')
  );
  document.body.appendChild(ov);
  return ov;
}

async function main(): Promise<void> {
  document.getElementById('brand-logo')?.appendChild(icon('flag', 22));
  const boot = bootOverlay();
  const chipText = document.getElementById('boot-chip-text');

  try {
    await store.init();
  } catch (e) {
    console.error(e);
  }

  if (chipText) chipText.textContent = '数据就绪 · IndexedDB';
  const dot = document.querySelector('#boot-chip .status-dot');
  dot?.classList.remove('busy');

  const container = document.getElementById('scene-container')!;
  const vp = new Viewport(container);

  // 初始赛道场景 + 全部胎痕
  const track = store.getTrackData(store.trackId);
  vp.setTrack(track);
  vp.setAccumulatedLaps(store.lapsFor(store.trackId));

  startRouter({ store, vp });

  // 等首帧渲染后移除启动屏
  requestAnimationFrame(() => setTimeout(() => boot.remove(), 300));
}

void main();
