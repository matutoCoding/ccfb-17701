// 页面 5: 行车视景 (WebGPU 实时穿行 / 暗适应 / 黑洞可视化 / FPS)
import type { ComputeResult, ExteriorCondition, LightingScheme } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, toast } from '../dom.js';
import { conditionSwitcher } from '../components.js';
import { runCompute } from '../../services/computeService.js';
import { TunnelRenderer, type CameraState } from '../../webgpu/gpuRender.js';
import { expandLamps } from '../../core/engine.js';
import { stepAdaptation } from '../../core/adaptation.js';
import { evaluateBlackHole } from '../../core/blackhole.js';

interface DriveRuntime {
  renderer: TunnelRenderer | null;
  raf: number;
  cam: CameraState;
  adapt: { L: number };
  fieldL: number;
  speedKmh: number;
  playing: boolean;
  lastT: number;
  res: ComputeResult | null;
  cond: ExteriorCondition;
}

const rt: DriveRuntime = {
  renderer: null,
  raf: 0,
  cam: { x: -120, y: 0, eyeHeight: 1.5, pitch: 0.01, adaptL: 4000 },
  adapt: { L: 4000 },
  fieldL: 4000,
  speedKmh: 80,
  playing: true,
  lastT: 0,
  res: null,
  cond: store.state.conditions[0],
};

export function renderDrivePage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId)!;
  const scheme = s.schemes.find((sc) => sc.id === s.selectedSchemeId) ?? s.schemes[0];
  const cond = s.conditions.find((c) => c.id === s.conditionId) ?? s.conditions[0];
  rt.cond = cond;
  rt.speedKmh = tunnel.designSpeed;

  clear(root);
  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['行车视景']),
      h('p', {}, ['从驾驶员视点以设计车速驶入隧道, 一阶滞后模型模拟明/暗适应; 洞外天空越亮, 进洞瞬间黑场越深——黑洞效应直接可见。']),
    ]),
    h('div', { class: 'card' }, [
      h('div', { class: 'flex space-between' }, [
        conditionSwitcher(s.conditions, cond.id, (id) => {
          store.patch({ conditionId: id });
          resetRun();
        }),
        h('span', { class: 'badge info' }, [store.state.webgpuAvailable ? 'WebGPU 实时渲染' : 'WebGPU 不可用, Canvas2D 兜底']),
      ]),
    ]),
  );

  const canvas = h('canvas', { class: 'viewer' }) as HTMLCanvasElement;
  const hud = h('div', { class: 'overlay' }, ['初始化视景…']);
  const fpsBadge = h('div', { class: 'fps-badge' }, ['FPS —']);
  const viewer = h('div', { class: 'hud' }, [canvas, hud, fpsBadge]);

  const panel = buildControlPanel(tunnel, scheme, () => resetRun());
  root.append(h('div', { class: 'viewer-wrap' }, [viewer, panel]));

  resizeCanvas(canvas);
  window.addEventListener('resize', () => resizeCanvas(canvas), { once: true });

  let disposed = false;
  void boot(canvas, hud, fpsBadge, tunnel, scheme, cond, () => disposed);

  // 离开页面清理
  const observer = new MutationObserver(() => {
    if (!root.isConnected) {
      disposed = true;
      cancelAnimationFrame(rt.raf);
      observer.disconnect();
    }
  });
  observer.observe(root.parentElement ?? root, { childList: true });
}

function resetRun(): void {
  // 初始适应亮度取洞外视场 L20 量级 (接近段亮度), 而非纯天空亮度
  const initL = Math.max(1, rt.cond.roadLuminance * 0.8 + rt.cond.skyLuminance * 0.2);
  rt.cam = { x: -120, y: 0, eyeHeight: 1.5, pitch: 0.01, adaptL: initL };
  rt.adapt = { L: initL };
  rt.fieldL = initL;
  rt.playing = true;
}

function resizeCanvas(canvas: HTMLCanvasElement): void {
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 960;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round((w * 9) / 16 * dpr);
}

async function boot(
  canvas: HTMLCanvasElement,
  hud: HTMLElement,
  fpsBadge: HTMLElement,
  tunnel: ReturnType<typeof getTunnel>,
  scheme: LightingScheme,
  cond: ExteriorCondition,
  isDisposed: () => boolean,
): Promise<void> {
  const s = store.state;
  const mats = new Map(s.materials.map((m) => [m.id, m]));
  const lums = new Map(s.luminaires.map((l) => [l.id, l]));
  const photos = new Map(s.photometries.map((p) => [p.id, p]));

  hud.textContent = '逐点亮度计算中…';
  const res = await runCompute(tunnel, scheme, lums, photos, mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!, {
    dx: 1, dy: tunnel.width / 8, cutoff: 30, condition: cond,
  }, store.state.computeBackend);
  rt.res = res;
  if (isDisposed()) return;

  const lamps = expandLamps(scheme, lums, photos, tunnel.gradient);
  const xMin = Math.min(...scheme.segments.map((x) => x.start));
  const xMax = Math.max(...scheme.segments.map((x) => x.start + x.length));
  const ny = res.ny;
  const roadL = new Float32Array(res.road.map((p) => p.L + p.daylightL));
  const wallXs = [...new Set(res.walls.map((p) => p.x))].sort((a, b) => a - b);
  const wallL = new Float32Array(wallXs.map((x) => {
    const pts = res.walls.filter((p) => p.x === x);
    return pts.reduce((a, b) => a + b.L, 0) / pts.length;
  }));

  resetRun();

  if (store.state.webgpuAvailable) {
    rt.renderer = await TunnelRenderer.create(canvas);
    if (rt.renderer) {
      rt.renderer.uploadScene({
        tunnel, lamps, roadL, wallL, xMin, xMax, dx: 1, ny,
        skyTop: skyTop(cond),
        skyGround: skyGround(cond),
        roadSky: [Math.min(0.6, 0.14 + cond.roadLuminance / 9000), Math.min(0.58, 0.13 + cond.roadLuminance / 9500), Math.min(0.55, 0.12 + cond.roadLuminance / 10000)],
        sunDir: sunDir(tunnel, cond),
        sunColor: [1, 0.92, 0.75],
        sunOn: cond.sunIlluminance > 0,
      });
    }
  }

  const ctx2d = rt.renderer ? null : canvas.getContext('2d');
  rt.lastT = performance.now();

  const frame = (now: number) => {
    if (isDisposed()) return;
    const dt = Math.min(0.1, (now - rt.lastT) / 1000);
    rt.lastT = now;
    if (rt.playing) {
      rt.cam.x += (rt.speedKmh / 3.6) * dt;
      const totalLen = scheme.segments.reduce((m, x) => Math.max(m, x.start + x.length), 0);
      if (rt.cam.x > totalLen + 40) resetRun();
    }
    // 当前位置视场亮度: 取前方 20~50m 路面平均 + 洞外工况
    rt.fieldL = sampleFieldL(tunnel, cond, res, rt.cam.x);
    rt.cam.adaptL = stepAdaptation(rt.adapt, rt.fieldL, dt);

    if (rt.renderer) {
      rt.renderer.render(rt.cam, canvas);
      fpsBadge.textContent = `FPS ${rt.renderer.fps.toFixed(0)}`;
      fpsBadge.style.color = rt.renderer.fps >= 40 ? '#3fb96b' : '#ef5f5f';
    } else if (ctx2d) {
      draw2d(ctx2d, canvas, tunnel, scheme, cond, res);
    }
    updateHud(hud, tunnel, cond, scheme, res);
    rt.raf = requestAnimationFrame(frame);
  };
  rt.raf = requestAnimationFrame(frame);
}

function getTunnel() {
  return store.state.tunnels.find((t) => t.id === store.state.selectedTunnelId)!;
}

function sampleFieldL(tunnel: ReturnType<typeof getTunnel>, cond: ExteriorCondition, res: ComputeResult, x: number): number {
  if (x < 0) {
    // 洞外: 接近洞口时视场内洞口暗区占比线性增加
    const bh = evaluateBlackHole(tunnel, x, cond, res.segments.find((s) => s.kind === 'threshold')?.avgL ?? 1);
    return bh.leq;
  }
  const pts = res.road.filter((p) => p.x >= x && p.x <= x + 30);
  if (!pts.length) return 1;
  const avg = pts.reduce((a, b) => a + b.L + b.daylightL, 0) / pts.length;
  return Math.max(0.1, avg);
}

function updateHud(hud: HTMLElement, tunnel: ReturnType<typeof getTunnel>, cond: ExteriorCondition, scheme: LightingScheme, res: ComputeResult): void {
  const x = rt.cam.x;
  const zone = x < 0 ? '洞外接近段' : scheme.segments.find((s) => x >= s.start && x < s.start + s.length)?.name ?? '洞内';
  const bh = evaluateBlackHole(tunnel, Math.min(x, -tunnel.stoppingDistance), cond, res.segments.find((s) => s.kind === 'threshold')?.avgL ?? 1);
  hud.innerHTML = [
    `位置 <b>${x.toFixed(1)} m</b> · ${zone}`,
    `车速 ${rt.speedKmh.toFixed(0)} km/h`,
    `工况: ${cond.name}`,
    `视场亮度 ${rt.fieldL.toFixed(1)} cd/m²`,
    `适应亮度 ${rt.cam.adaptL.toFixed(1)} cd/m²`,
    x < 0 ? `黑洞比值 ${bh.ratio.toFixed(2)} ${bh.pass ? '✓' : '⚠ 黑洞口'}` : '',
  ].filter(Boolean).join('<br>');
}

function buildControlPanel(tunnel: ReturnType<typeof getTunnel>, scheme: LightingScheme, onReset: () => void): HTMLElement {
  const playBtn = h('button', { onclick: () => { rt.playing = !rt.playing; (playBtn as HTMLButtonElement).textContent = rt.playing ? '暂停' : '播放'; } }, ['暂停']);
  return h('div', { class: 'ctrl-panel' }, [
    h('h3', {}, ['驾驶控制']),
    h('div', { class: 'flex gap8 mb12' }, [
      playBtn,
      h('button', { class: 'ghost', onclick: onReset }, ['回到起点']),
    ]),
    h('label', { class: 'field' }, [
      h('span', {}, [`车速 ${rt.speedKmh.toFixed(0)} km/h`]),
      h('input', { type: 'range', min: '20', max: '120', value: String(tunnel.designSpeed), oninput: (e: Event) => {
        rt.speedKmh = Number((e.target as HTMLInputElement).value);
        (e.target as HTMLInputElement).previousElementSibling!.textContent = `车速 ${rt.speedKmh.toFixed(0)} km/h`;
      } }),
    ]),
    h('label', { class: 'field mt12' }, [
      h('span', {}, [`车辆位置 ${rt.cam.x.toFixed(0)} m`]),
      h('input', { type: 'range', min: '-120', max: '1200', value: '-120', oninput: (e: Event) => {
        rt.cam.x = Number((e.target as HTMLInputElement).value);
      } }),
    ]),
    h('div', { class: 'mt12' }, [
      h('div', { class: 'muted', style: 'margin-bottom:6px' }, ['暗适应进度 (适应亮度/视场亮度)']),
      h('div', { class: 'meter' }, [h('i', { id: 'adapt-meter', style: 'width:100%' })]),
      tickMeter(),
    ]),
    h('div', { class: 'mt12' }, [
      h('div', { class: 'muted', style: 'margin-bottom:6px' }, ['明适应 τ≈3s / 暗适应 τ≈12s, 进洞后黑场持续数秒即暗适应过程']),
    ]),
  ]);
}

function tickMeter(): HTMLElement {
  const tick = () => {
    const el = document.querySelector('#adapt-meter') as HTMLElement | null;
    if (el) el.style.width = `${Math.min(100, (rt.cam.adaptL / Math.max(rt.fieldL, 0.01)) * 100)}%`;
    requestAnimationFrame(tick);
  };
  void requestAnimationFrame(tick);
  return h('span', { style: 'display:none' });
}

function skyTop(cond: ExteriorCondition): [number, number, number] {
  // 亮度归一到显示色域: 8000 cd/m² 映射到接近白色的蓝天
  const v = Math.min(1, Math.cbrt(cond.skyLuminance / 8000));
  return [0.32 + v * 0.5, 0.48 + v * 0.42, 0.68 + v * 0.3];
}
function skyGround(cond: ExteriorCondition): [number, number, number] {
  const v = Math.min(1, Math.cbrt(cond.mountainLuminance / 3000));
  return [0.2 + v * 0.32, 0.23 + v * 0.3, 0.18 + v * 0.22];
}
function sunDir(tunnel: ReturnType<typeof getTunnel>, cond: ExteriorCondition): [number, number, number] {
  const el = (cond.sunAltitude * Math.PI) / 180;
  const rel = ((cond.sunAzimuth - tunnel.portalAzimuth) * Math.PI) / 180;
  return [Math.cos(el) * Math.cos(rel), Math.cos(el) * Math.sin(rel), Math.sin(el)];
}

/** Canvas2D 兜底: 简化透视隧道 + 暗适应黑场, 保证无 WebGPU 环境功能可用 */
function draw2d(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, tunnel: ReturnType<typeof getTunnel>, scheme: LightingScheme, cond: ExteriorCondition, res: ComputeResult): void {
  const W = canvas.width;
  const H = canvas.height;
  const x = rt.cam.x;
  // 曝光由适应亮度决定
  const exposure = Math.min(1, 40 / Math.max(rt.cam.adaptL, 0.05));
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  const cx = W / 2;
  const horizon = H * 0.42;
  if (x < 0) {
    // 洞外: 天空+山体
    const grad = ctx.createLinearGradient(0, 0, 0, horizon);
    const st = skyTop(cond);
    grad.addColorStop(0, `rgb(${st.map((v) => v * 255).join(',')})`);
    grad.addColorStop(1, `rgb(${skyGround(cond).map((v) => v * 255).join(',')})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, horizon);
    // 洞口暗框: 距洞口越远表观越小
    const dist = -x;
    const scale = Math.max(0.02, 60 / (dist + 60));
    const pw = W * 0.32 * scale;
    const ph = H * 0.5 * scale;
    ctx.fillStyle = '#050608';
    ctx.fillRect(cx - pw / 2, horizon - ph / 2, pw, ph);
    // 路面
    ctx.fillStyle = shade([0.16, 0.16, 0.17], exposure * (cond.roadLuminance / 4000));
    ctx.beginPath();
    ctx.moveTo(0, H); ctx.lineTo(cx - pw / 2, horizon); ctx.lineTo(cx + pw / 2, horizon); ctx.lineTo(W, H);
    ctx.fill();
  } else {
    // 洞内: 向灭点收敛的墙/顶/路面, 亮度取当前段平均
    const seg = scheme.segments.find((s2) => x >= s2.start && x < s2.start + s2.length);
    const r = res.segments.find((s2) => s2.segmentId === seg?.id);
    const L = (r?.avgL ?? 2) * exposure;
    ctx.fillStyle = shade([0.5, 0.48, 0.44], L / 60);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(cx, horizon); ctx.lineTo(cx, H); ctx.lineTo(0, H); ctx.fill();
    ctx.fillStyle = shade([0.5, 0.48, 0.44], L / 60);
    ctx.beginPath();
    ctx.moveTo(W, 0); ctx.lineTo(cx, horizon); ctx.lineTo(cx, H); ctx.lineTo(W, H); ctx.fill();
    ctx.fillStyle = shade([0.16, 0.16, 0.17], L / 40);
    ctx.beginPath();
    ctx.moveTo(0, H); ctx.lineTo(cx, horizon); ctx.lineTo(W, horizon); ctx.lineTo(W, H); ctx.fill();
    ctx.fillStyle = '#0a0c10';
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(cx, horizon); ctx.lineTo(W, horizon); ctx.lineTo(W, 0); ctx.fill();
    // 灯光光点
    for (const lamp of res.road) {
      void lamp;
    }
  }
}

function shade(rgb: [number, number, number], gain: number): string {
  const g = Math.min(1.4, Math.max(0, gain));
  return `rgb(${rgb.map((v) => Math.round(Math.min(1, v * (0.25 + g)) * 255)).join(',')})`;
}
