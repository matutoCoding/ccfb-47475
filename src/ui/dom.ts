// 极简 DOM 构造工具 + 内联 SVG 图标
export type Child = Node | string | number | null | undefined | false;

type Props = {
  class?: string;
  className?: string;
  text?: string;
  html?: string;
  style?: string | Partial<Record<keyof CSSStyleDeclaration, string | number>>;
  dataset?: Record<string, string | number>;
  attrs?: Record<string, string | number | boolean>;
  [key: string]: any;
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class' || key === 'className') node.className = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'html') node.innerHTML = String(value);
      else if (key === 'style') {
        if (typeof value === 'string') node.setAttribute('style', value);
        else Object.assign(node.style, value);
      } else if (key === 'dataset') {
        for (const [dk, dv] of Object.entries(value as Record<string, string | number>)) node.dataset[dk] = String(dv);
      } else if (key === 'attrs') {
        for (const [ak, av] of Object.entries(value as Record<string, string | number | boolean>)) {
          if (av !== false) node.setAttribute(ak, String(av));
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key === 'value' && (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement)) {
        (node as HTMLInputElement).value = String(value);
      } else if (key === 'checked' && node instanceof HTMLInputElement) {
        node.checked = Boolean(value);
      } else if (key === 'disabled' && node instanceof HTMLButtonElement) {
        node.disabled = Boolean(value);
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.innerHTML = '';
}

export function mount(root: HTMLElement, ...nodes: Child[]): void {
  clear(root);
  for (const n of nodes) {
    if (n === null || n === undefined || n === false) continue;
    root.appendChild(typeof n === 'string' || typeof n === 'number' ? document.createTextNode(String(n)) : n);
  }
}

const ICON_PATHS: Record<string, string> = {
  track: 'M4 17c0-4 3-7 8-7s8 3 8 7-3 4-8 4-8 0-8-4zm3 0c0-2 2-3.5 5-3.5s5 1.5 5 3.5-2 1.5-5 1.5-5 .5-5-1.5z',
  car: 'M5 11l1.5-4h11L19 11m-14 0h14m-14 0v5h2v-2h10v2h2v-5m-14 0a2 2 0 100 .01M17 13a1.5 1.5 0 100 .01',
  line: 'M3 20c4-1 5-6 8-9s5-7 10-8M3 20l3-1m15-16l-1 3',
  replay: 'M4 12a8 8 0 108-8 8 8 0 00-6 2.7M4 4v5h5M12 8v4l3 2',
  students: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zm-7 9c0-3.3 3.1-5 7-5s7 1.7 7 5M16 4.5a3.5 3.5 0 010 6.8M17 15c2.6.5 4 2.2 4 5',
  compare: 'M4 20V10m5 10V4m6 16v-7m5 7H2',
  export: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
  camera: 'M4 7h3l2-2h6l2 2h3a1 1 0 011 1v11a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1zm8 10a4 4 0 100-8 4 4 0 000 8z',
  play: 'M7 4.5v15l13-7.5z',
  pause: 'M7 4h4v16H7zM13 4h4v16h-4z',
  stop: 'M6 6h12v12H6z',
  upload: 'M12 15V3m0 0L8 7m4-4l4 4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
  trash: 'M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 12a8 8 0 11-2.3-5.6M20 4v4h-4',
  flag: 'M5 21V4m0 0h13l-2.5 4L18 12H5',
  bolt: 'M13 2L4 14h6l-1 8 9-12h-6z',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zm0-13v4l3 2',
  wrench: 'M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-2.4z',
  chart: 'M4 20h16M7 16v-5m5 5V8m5 8v-3',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zm0-9v4m0-8h.01',
  chevron: 'M9 6l6 6-6 6',
  x: 'M6 6l12 12M18 6L6 18',
  download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
  check: 'M5 13l4 4L19 7',
  warning: 'M12 3l9 16H3zM12 10v4m0 3h.01',
};

export function icon(name: keyof typeof ICON_PATHS | string, size = 18): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICON_PATHS[name] ?? ICON_PATHS.info);
  svg.appendChild(path);
  return svg;
}

/** 格式化秒为 m:ss.mmm */
export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function fmtDelta(sec: number): string {
  return `${sec >= 0 ? '+' : '-'}${Math.abs(sec).toFixed(3)}`;
}

export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function downloadText(filename: string, text: string, mime = 'text/markdown;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
