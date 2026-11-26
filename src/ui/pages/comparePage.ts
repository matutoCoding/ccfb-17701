// 页面 6: 方案对比 (同工况同段并排指标 + 能耗/亮度雷达式对照)
import type { ComputeResult } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, fmt, toast } from '../dom.js';
import { conditionSwitcher } from '../components.js';
import { runCompute } from '../../services/computeService.js';
import { evaluateBlackHole } from '../../core/blackhole.js';

const cache = new Map<string, ComputeResult>();

export function renderComparePage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId)!;
  const schemes = s.schemes.filter((sc) => sc.tunnelId === tunnel.id);
  const cond = s.conditions.find((c) => c.id === s.conditionId) ?? s.conditions[0];
  const mats = new Map(s.materials.map((m) => [m.id, m]));
  const lums = new Map(s.luminaires.map((l) => [l.id, l]));
  const photos = new Map(s.photometries.map((p) => [p.id, p]));

  clear(root);
  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['方案对比']),
      h('p', {}, ['同一隧道、同一洞外工况下并排核算两套布灯方案: 分段亮度、均匀度、闪烁与能耗同时列出。']),
    ]),
    h('div', { class: 'card flex space-between' }, [
      conditionSwitcher(s.conditions, cond.id, (id) => store.patch({ conditionId: id })),
      h('span', { class: 'muted' }, ['勾选两套方案进行并排对比']),
    ]),
  );

  const picker = h('div', { class: 'card flex gap8' }, schemes.map((sc) => {
    const checked = s.compareSchemeIds.includes(sc.id);
    return h('label', { class: 'flex gap8', style: 'flex:0 0 auto' }, [
      h('input', {
        type: 'checkbox', style: 'width:auto', checked,
        onchange: (e: Event) => {
          const on = (e.target as HTMLInputElement).checked;
          const next = on
            ? [...s.compareSchemeIds, sc.id].slice(-2)
            : s.compareSchemeIds.filter((id) => id !== sc.id);
          store.patch({ compareSchemeIds: next });
        },
      }),
      h('span', {}, [sc.name]),
    ]);
  }));
  root.append(picker);

  const out = h('div', {});
  root.append(out);
  void run();

  async function run(): Promise<void> {
    const ids = store.state.compareSchemeIds.slice(0, 2);
    if (ids.length < 2) {
      clear(out);
      out.append(h('div', { class: 'card dim' }, ['请勾选两套方案']));
      return;
    }
    clear(out);
    out.append(h('div', { class: 'card dim' }, ['两套方案并行核算中…']));
    const results: RowResult[] = [];
    for (const id of ids) {
      const sc = schemes.find((x) => x.id === id)!;
      const key = `${id}:${cond.id}`;
      let res = cache.get(key);
      if (!res) {
        res = await runCompute(tunnel, sc, lums, photos, mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!, {
          dx: 1.5, dy: tunnel.width / 8, cutoff: 28, condition: cond,
        }, store.state.computeBackend);
        cache.set(key, res);
      }
      const th = res.segments.find((r) => r.kind === 'threshold')!;
      results.push({ name: sc.name, res, bh: evaluateBlackHole(tunnel, -tunnel.stoppingDistance, cond, th.avgL) });
    }
    renderTable(results, out, ids);
  }

  type RowResult = { name: string; res: ComputeResult; bh: ReturnType<typeof evaluateBlackHole> };

  function renderTable(data: RowResult[], host: HTMLElement, ids: string[]): void {
    clear(host);
    const [a, b] = data;
    const energySave = a.res.totalEnergyKwhPerDay > 0
      ? (1 - b.res.totalEnergyKwhPerDay / a.res.totalEnergyKwhPerDay) * 100
      : 0;

    host.append(h('div', { class: 'grid4' }, [
      kpi('A 总功率', (a.res.totalPowerW / 1000).toFixed(2), 'kW'),
      kpi('B 总功率', (b.res.totalPowerW / 1000).toFixed(2), 'kW', energySave > 0 ? 'ok' : 'bad'),
      kpi('B 相对 A 节能', `${energySave > 0 ? '−' : '+'}${Math.abs(energySave).toFixed(1)}`, '%', energySave > 0 ? 'ok' : 'bad'),
      kpi('黑洞校核 A/B', `${a.bh.pass ? '✓' : '✗'} / ${b.bh.pass ? '✓' : '✗'}`, '', a.bh.pass === b.bh.pass ? 'ok' : 'warn'),
    ]));

    const rows = a.res.segments.map((ra, i) => {
      const rb = b.res.segments[i] ?? b.res.segments.find((r) => r.kind === ra.kind)!;
      const segA = store.state.schemes.find((sc) => sc.id === ids[0])!.segments.find((x) => x.id === ra.segmentId)!;
      return h('tr', {}, [
        h('td', {}, [segA.name]),
        cell(ra.avgL, rb.avgL, 1, 'cd/m²'),
        cell(ra.u0, rb.u0, 2, ''),
        cell(ra.ul, rb.ul, 2, ''),
        cell(ra.wallAvgL, rb.wallAvgL, 1, 'cd/m²'),
        cell(ra.powerW / 1000, rb.powerW / 1000, 2, 'kW'),
        h('td', { class: 'num' }, [
          h('span', { class: `badge ${ra.flickerAlarm ? 'bad' : 'info'}` }, [`${ra.flickerHz.toFixed(2)}`]),
        ]),
        h('td', { class: 'num' }, [
          h('span', { class: `badge ${rb.flickerAlarm ? 'bad' : 'info'}` }, [`${rb.flickerHz.toFixed(2)}`]),
        ]),
      ]);
    });

    host.append(h('div', { class: 'card' }, [
      h('h2', {}, ['分段指标并排 (左 A / 右 B, 绿色为占优方)']),
      h('table', {}, [
        h('thead', {}, [h('tr', {}, [
          h('th', {}, ['分段']),
          h('th', { class: 'num' }, ['平均亮度 A/B']),
          h('th', { class: 'num' }, ['U0 A/B']),
          h('th', { class: 'num' }, ['Ul A/B']),
          h('th', { class: 'num' }, ['墙面亮度 A/B']),
          h('th', { class: 'num' }, ['功率 A/B']),
          h('th', { class: 'num' }, ['闪烁 A']),
          h('th', { class: 'num' }, ['闪烁 B']),
        ])]),
        h('tbody', {}, rows),
      ]),
    ]));

    // 纵向亮度曲线对比
    host.append(h('div', { class: 'card' }, [
      h('h2', {}, ['纵向平均亮度曲线 (沿里程)']),
      lineChart(a.res, b.res, a.name, b.name),
    ]));

    host.append(h('div', { class: 'card' }, [
      h('h2', {}, ['黑洞效应对比']),
      h('div', { class: 'grid2' }, [
        bhCard(a.name, a.bh),
        bhCard(b.name, b.bh),
      ]),
    ]));
    toast('对比核算完成', 'ok', 1500);
  }
}

function cell(va: number, vb: number, digits: number, unit: string): HTMLElement {
  const aWins = va >= vb;
  return h('td', { class: 'num' }, [
    h('span', { class: aWins ? 'ok-text' : 'dim' }, [fmt(va, digits), unit ? ` ${unit}` : '']),
    ' / ',
    h('span', { class: !aWins ? 'ok-text' : 'dim' }, [fmt(vb, digits), unit ? ` ${unit}` : '']),
  ]);
}

function kpi(label: string, v: string, unit: string, tone?: 'ok' | 'bad' | 'warn'): HTMLElement {
  return h('div', { class: 'kpi' }, [
    h('div', { class: `v ${tone === 'bad' ? 'bad-text' : tone === 'ok' ? 'ok-text' : tone === 'warn' ? 'warn-text' : ''}` }, [
      v, unit ? h('span', { class: 'u' }, [' ', unit]) : null,
    ]),
    h('div', { class: 'l' }, [label]),
  ]);
}

function bhCard(name: string, bh: ReturnType<typeof evaluateBlackHole>): HTMLElement {
  return h('div', { class: 'kpi' }, [
    h('div', { class: 'flex space-between' }, [
      h('b', {}, [name]),
      h('span', { class: `badge ${bh.pass ? 'ok' : 'bad'}` }, [bh.pass ? '合格' : '黑洞不合格']),
    ]),
    h('div', { class: 'mono mt12', style: 'font-size:12.5px;line-height:1.9' }, [
      `L20 = ${bh.l20.toFixed(0)} cd/m²`, h('br'),
      `Lv  = ${bh.lv.toFixed(1)} cd/m²`, h('br'),
      `需求 Lth = ${bh.requiredLth.toFixed(1)} cd/m²`, h('br'),
      `实际 Lth = ${bh.actualLth.toFixed(1)} cd/m²`, h('br'),
      `比值 = ${bh.ratio.toFixed(2)}`,
    ]),
  ]);
}

function lineChart(a: ComputeResult, b: ComputeResult, nameA: string, nameB: string): HTMLElement {
  const W = 860;
  const H = 240;
  const xs = [...new Set(a.road.map((p) => p.x))].sort((u, v) => u - v);
  const ny = a.ny;
  const avgAt = (res: ComputeResult, x: number) => {
    const pts = res.road.filter((p) => Math.abs(p.x - x) < 1e-9);
    return pts.reduce((s, p) => s + p.L, 0) / Math.max(1, pts.length);
  };
  const va = xs.map((x) => avgAt(a, x));
  const vb = xs.map((x) => avgAt(b, x));
  const yMax = Math.max(...va, ...vb) * 1.1 || 1;
  const X = (i: number) => 36 + (i / (xs.length - 1)) * (W - 50);
  const Y = (v: number) => H - 28 - (v / yMax) * (H - 48);
  const path = (vals: number[]) => vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const svg = `
    <svg width="100%" viewBox="0 0 ${W} ${H}" style="background:#0d1117;border-radius:6px">
      <line x1="36" y1="${H - 28}" x2="${W - 14}" y2="${H - 28}" stroke="#2b333f"/>
      <line x1="36" y1="20" x2="36" y2="${H - 28}" stroke="#2b333f"/>
      <path d="${path(va)}" fill="none" stroke="#4da3ff" stroke-width="2"/>
      <path d="${path(vb)}" fill="none" stroke="#a78bfa" stroke-width="2"/>
      <text x="44" y="18" fill="#4da3ff" font-size="11" font-family="monospace">${nameA}</text>
      <text x="44" y="34" fill="#a78bfa" font-size="11" font-family="monospace">${nameB}</text>
      <text x="${W - 18}" y="${H - 8}" fill="#647181" font-size="10" text-anchor="end" font-family="monospace">里程 ${xs[0]}→${xs[xs.length - 1]} m</text>
      <text x="8" y="24" fill="#647181" font-size="10" font-family="monospace">${yMax.toFixed(0)}</text>
      <text x="8" y="${H - 26}" fill="#647181" font-size="10" font-family="monospace">0</text>
    </svg>`;
  const wrap = h('div', { style: 'overflow-x:auto' });
  wrap.innerHTML = svg;
  return wrap;
}
