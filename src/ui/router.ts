// 页面上下文与哈希路由
import type { Viewport } from '../three/Viewport';
import type { Store } from '../state/store';
import { toast as showToast } from './toast';
import { icon } from './dom';
import { TrackPage } from './pages/track-page';
import { VehiclePage } from './pages/vehicle-page';
import { LinePage } from './pages/line-page';
import { ReplayPage } from './pages/replay-page';
import { StudentsPage } from './pages/students-page';
import { ComparePage } from './pages/compare-page';

export interface PageCtx {
  store: Store;
  vp: Viewport;
  overlay: HTMLElement;
  toast: (msg: string, type?: 'info' | 'success' | 'error', timeout?: number) => void;
  navigate: (hash: string) => void;
}

export interface NavDef {
  hash: string;
  label: string;
  icon: string;
  render: (panel: HTMLElement, ctx: PageCtx) => () => void;
}

export const NAV: NavDef[] = [
  { hash: '#/track', label: '赛道', icon: 'track', render: TrackPage },
  { hash: '#/vehicle', label: '车型', icon: 'car', render: VehiclePage },
  { hash: '#/line', label: '最优线', icon: 'line', render: LinePage },
  { hash: '#/replay', label: '圈速回放', icon: 'replay', render: ReplayPage },
  { hash: '#/students', label: '学员档案', icon: 'students', render: StudentsPage },
  { hash: '#/compare', label: '对比分析', icon: 'compare', render: ComparePage },
];

export function startRouter(ctx: Omit<PageCtx, 'overlay' | 'toast' | 'navigate'>): { navigate: (h: string) => void } {
  const navEl = document.getElementById('nav')!;
  const panel = document.getElementById('page-panel')!;
  const overlay = document.getElementById('vp-overlay')!;
  let cleanup: (() => void) | null = null;
  let currentHash = '';

  const navigate = (hash: string) => {
    if (location.hash !== hash) location.hash = hash;
    else render();
  };

  const renderNav = () => {
    navEl.innerHTML = '';
    for (const n of NAV) {
      const btn = document.createElement('button');
      btn.className = 'nav-btn' + (currentHash === n.hash ? ' active' : '');
      btn.appendChild(icon(n.icon, 17));
      btn.appendChild(document.createTextNode(n.label));
      btn.addEventListener('click', () => navigate(n.hash));
      navEl.appendChild(btn);
    }
  };

  const render = () => {
    const hash = NAV.some((n) => n.hash === location.hash) ? location.hash : '#/track';
    if (hash !== currentHash) {
      if (cleanup) {
        try {
          cleanup();
        } catch (e) {
          console.error(e);
        }
        cleanup = null;
      }
      currentHash = hash;
      panel.innerHTML = '';
      overlay.innerHTML = '';
      renderNav();
      const def = NAV.find((n) => n.hash === hash)!;
      const pageCtx: PageCtx = {
        ...ctx,
        overlay,
        toast: showToast,
        navigate,
      };
      cleanup = def.render(panel, pageCtx) ?? null;
      panel.scrollTop = 0;
    }
  };

  window.addEventListener('hashchange', render);
  if (!location.hash) location.hash = '#/track';
  render();
  return { navigate };
}
