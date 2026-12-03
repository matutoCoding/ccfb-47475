// 轻量 toast 提示
import { el } from './dom';

export function toast(message: string, type: 'info' | 'success' | 'error' = 'info', timeout = 3200): void {
  const wrap = document.getElementById('toast-wrap');
  if (!wrap) return;
  const t = el('div', { class: `toast ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}` }, message);
  wrap.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity 0.3s, transform 0.3s';
    t.style.opacity = '0';
    t.style.transform = 'translateX(30px)';
    setTimeout(() => t.remove(), 320);
  }, timeout);
}
