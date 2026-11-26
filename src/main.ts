// 应用入口: 路由 / 状态初始化 / WebGPU 能力探测
import './ui/styles.css';
import { store } from './state/store.js';
import { h } from './ui/dom.js';
import { renderTunnelPage } from './ui/pages/tunnelPage.js';
import { renderLuminairePage } from './ui/pages/luminairePage.js';
import { renderSchemePage } from './ui/pages/schemePage.js';
import { renderBrightnessPage } from './ui/pages/brightnessPage.js';
import { renderDrivePage } from './ui/pages/drivePage.js';
import { renderComparePage } from './ui/pages/comparePage.js';
import { renderReportPage } from './ui/pages/reportPage.js';
import { initGpuCompute } from './services/computeService.js';

const ROUTES = [
  { hash: '#/tunnel', label: '隧道档案', icon: '⛰', render: renderTunnelPage },
  { hash: '#/luminaire', label: '灯具库', icon: '💡', render: renderLuminairePage },
  { hash: '#/scheme', label: '布灯方案', icon: '📐', render: renderSchemePage },
  { hash: '#/brightness', label: '亮度校核', icon: '📊', render: renderBrightnessPage },
  { hash: '#/drive', label: '行车视景', icon: '🚗', render: renderDrivePage },
  { hash: '#/compare', label: '方案对比', icon: '⚖', render: renderComparePage },
  { hash: '#/report', label: '校核报告', icon: '📄', render: renderReportPage },
] as const;

async function main(): Promise<void> {
  const gpuComputeOk = await initGpuCompute().catch(() => false);
  const renderGpu = 'gpu' in navigator;
  await store.init(Boolean(gpuComputeOk && renderGpu));

  const app = document.querySelector<HTMLDivElement>('#app')!;
  const nav = h('nav', { class: 'side' }, [
    h('div', { class: 'brand' }, ['隧道照明推演', h('small', {}, ['WebGPU 视觉仿真平台'])]),
    ...ROUTES.map((r) => h('a', {
      dataset: { route: r.hash },
      onclick: () => { location.hash = r.hash; },
    }, [h('span', {}, [r.icon]), h('span', {}, [r.label])])),
    h('div', { class: 'spacer' }),
    h('div', { class: 'backend' }, [
      h('div', {}, [
        h('span', { class: `dot ${store.state.computeBackend === 'gpu' ? 'gpu' : 'cpu'}` }),
        store.state.computeBackend === 'gpu' ? 'WebGPU 已启用' : 'CPU 兼容模式',
      ]),
      h('div', { style: 'margin-top:6px' }, [
        h('a', { style: 'padding:4px 6px;font-size:11.5px', onclick: () => void store.resetSeed() }, ['↺ 重置内置数据']),
      ]),
    ]),
  ]);
  const mainEl = h('main', {});
  app.replaceChildren(nav, mainEl);

  let currentRoute: (typeof ROUTES)[number] = ROUTES[4];
  let rerenderTimer = 0;

  const currentSig = (s: typeof store.state): string =>
    `${currentRoute.hash}|${s.conditionId}|${s.selectedSchemeId}|${s.selectedTunnelId}|${s.compareSchemeIds.join(',')}|${s.schemes.length}|${s.luminaires.length}|${s.materials.length}|${s.tunnels.length}`;

  function route(): void {
    const hash = location.hash || '#/drive';
    currentRoute = ROUTES.find((x) => x.hash === hash) ?? ROUTES[4];
    nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.route === currentRoute.hash));
    currentRoute.render(mainEl);
    lastSig = currentSig(store.state);
  }

  // 状态变化 -> 防抖重渲染当前页 (行车视景页通过静默标志自行管理工况切换)
  let lastSig = '';
  store.subscribe((s) => {
    const dot = nav.querySelector('.dot');
    if (dot) dot.className = `dot ${s.computeBackend === 'gpu' ? 'gpu' : 'cpu'}`;
    if ((window as { __silentRerender?: boolean }).__silentRerender) return;
    const sig = currentSig(s);
    if (sig === lastSig) return;
    lastSig = sig;
    clearTimeout(rerenderTimer);
    rerenderTimer = window.setTimeout(() => {
      if (!document.hidden) currentRoute.render(mainEl);
    }, 120);
  });

  window.addEventListener('hashchange', () => { lastSig = ''; route(); });
  (window as unknown as { __store: typeof store }).__store = store;
  route();
}

void main();
