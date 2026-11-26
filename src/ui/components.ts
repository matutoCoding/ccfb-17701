// 共享可视化: 亮度热度图 / 配光极坐标图 / 工况切换
import type { ComputeResult, ExteriorCondition, Photometry } from '../core/types.js';
import { h } from './dom.js';
import { lookupCandela } from '../core/photometry.js';

/** 亮度伪彩色: 深蓝 -> 青 -> 绿 -> 黄 -> 红 (对数刻度) */
export function luminanceColor(t: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [8, 18, 42]],
    [0.18, [24, 82, 156]],
    [0.38, [55, 162, 216]],
    [0.58, [126, 208, 160]],
    [0.75, [232, 216, 100]],
    [0.9, [232, 135, 61]],
    [1.0, [217, 61, 46]],
  ];
  const x = Math.min(1, Math.max(0, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (x <= t1) {
      const f = (x - t0) / (t1 - t0);
      return [
        c0[0] + (c1[0] - c0[0]) * f,
        c0[1] + (c1[1] - c0[1]) * f,
        c0[2] + (c1[2] - c0[2]) * f,
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function renderHeatmap(
  canvas: HTMLCanvasElement,
  res: ComputeResult,
  kind: 'road' | 'wall',
  width: number,
): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const H = kind === 'road' ? 220 : 180;
  canvas.width = width * dpr;
  canvas.height = H * dpr;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, width, H);

  if (kind === 'road') {
    const { nx, ny, road } = res;
    const vals = road.map((p) => p.L);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const logMin = Math.log10(Math.max(min, 0.01));
    const logMax = Math.log10(Math.max(max, 0.1));
    const cw = width / nx;
    const ch = H / ny;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const p = road[i * ny + j];
        const t = (Math.log10(Math.max(p.L, 0.01)) - logMin) / Math.max(1e-6, logMax - logMin);
        const [r, g, b] = luminanceColor(t);
        ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
        ctx.fillRect(i * cw, H - (j + 1) * ch, Math.ceil(cw) + 1, Math.ceil(ch) + 1);
      }
    }
  } else {
    const walls = res.walls;
    const xs = [...new Set(walls.map((p) => p.x))].sort((a, b) => a - b);
    const hs = [...new Set(walls.map((p) => p.z))].sort((a, b) => a - b);
    const vals = walls.map((p) => p.L);
    const logMin = Math.log10(Math.max(Math.min(...vals), 0.01));
    const logMax = Math.log10(Math.max(Math.max(...vals), 0.1));
    const cw = width / xs.length;
    const ch = H / (hs.length * 2);
    for (const p of walls) {
      const ix = xs.indexOf(p.x);
      const iz = hs.indexOf(p.z);
      const t = (Math.log10(Math.max(p.L, 0.01)) - logMin) / Math.max(1e-6, logMax - logMin);
      const [r, g, b] = luminanceColor(t);
      ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
      const y = p.side < 0 ? H / 2 - (iz + 1) * ch : H / 2 + iz * ch;
      ctx.fillRect(ix * cw, y, Math.ceil(cw) + 1, Math.ceil(ch) + 1);
    }
    ctx.strokeStyle = '#2b333f';
    ctx.beginPath();
    ctx.moveTo(0, H / 2); ctx.lineTo(width, H / 2); ctx.stroke();
    ctx.fillStyle = '#93a1b0';
    ctx.font = '10px monospace';
    ctx.fillText('左墙', 6, H / 2 - 4);
    ctx.fillText('右墙', 6, H / 2 + 12);
  }
}

export function heatmapLegend(min: number, max: number): HTMLElement {
  return h('div', { class: 'legend' }, [
    h('span', {}, [`${min.toFixed(2)} cd/m²`]),
    h('div', { class: 'bar' }),
    h('span', {}, [`${max.toFixed(1)} cd/m² (对数刻度)`]),
  ]);
}

/** IES 配光极坐标图 (C=0/180 剖面) */
export function renderPolarPlot(canvas: HTMLCanvasElement, photo: Photometry): void {
  const size = 240;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 26;
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, size, size);
  // 网格圆
  ctx.strokeStyle = '#2b333f';
  ctx.fillStyle = '#647181';
  ctx.font = '9px monospace';
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * ring, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 角度线
  for (let a = 0; a < 360; a += 30) {
    const rad = (a * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R * Math.sin(rad), cy - R * Math.cos(rad));
    ctx.stroke();
  }
  let peak = 0;
  for (let g = 0; g <= 90; g += 2) peak = Math.max(peak, lookupCandela(photo, 0, g));
  // C=0 (左, -x 侧) 和 C=180 (右)
  for (const [cBase, dir] of [[0, -1], [180, 1]] as const) {
    ctx.beginPath();
    for (let g = 0; g <= 90; g += 1.5) {
      const I = lookupCandela(photo, cBase, g);
      const rr = (I / peak) * R;
      const rad = (g * Math.PI) / 180;
      const x = cx + dir * rr * Math.sin(rad);
      const y = cy + rr * Math.cos(rad);
      if (g === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = dir < 0 ? '#4da3ff' : '#a78bfa';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = '#93a1b0';
  ctx.font = '10px sans-serif';
  ctx.fillText(`峰值 ${peak.toFixed(0)} cd`, 8, size - 22);
  ctx.fillStyle = '#4da3ff';
  ctx.fillText('— C=0° (逆光侧)', 8, size - 9);
}

export function conditionSwitcher(
  conditions: ExteriorCondition[],
  currentId: string,
  onPick: (id: string) => void,
): HTMLElement {
  return h('div', { class: 'seg-ctrl' },
    conditions.map((c) =>
      h('button', {
        class: c.id === currentId ? 'active' : '',
        onclick: () => onPick(c.id),
      }, [c.name]),
    ),
  );
}
