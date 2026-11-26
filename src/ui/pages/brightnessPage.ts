// 页面 4: 亮度校核 (GPU 逐点计算 / 热度图 / 均匀度 / 黑洞 L20 校核)
import type { ComputeResult, ExteriorCondition, LightingScheme } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, toast, fmt } from '../dom.js';
import { conditionSwitcher, heatmapLegend, renderHeatmap } from '../components.js';
import { runCompute, autoDimForCondition } from '../../services/computeService.js';
import { evaluateBlackHole } from '../../core/blackhole.js';

const cache = new Map<string, ComputeResult>();

export function renderBrightnessPage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId)!;
  const scheme = s.schemes.find((sc) => sc.id === s.selectedSchemeId) ?? s.schemes[0];
  const cond = s.conditions.find((c) => c.id === s.conditionId) ?? s.conditions[0];
  const mats = new Map(s.materials.map((m) => [m.id, m]));
  const lums = new Map(s.luminaires.map((l) => [l.id, l]));
  const photos = new Map(s.photometries.map((p) => [p.id, p]));

  clear(root);
  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['亮度校核']),
      h('p', {}, ['路面亮度按 CIE 140 反射特性逐点求解, 输出路面/墙面亮度分布、总均匀度 U0、纵向均匀度 Ul 与黑洞口 20° 视场校核。']),
    ]),
    h('div', { class: 'card flex space-between' }, [
      h('div', { class: 'flex' }, [
        conditionSwitcher(s.conditions, cond.id, (id) => { store.patch({ conditionId: id }); }),
        h('span', { class: 'badge info' }, [`后端: ${s.computeBackend === 'gpu' ? 'WebGPU 并行' : 'CPU 参考引擎'}`]),
      ]),
      h('div', { class: 'flex' }, [
        h('button', { class: 'ghost', onclick: () => applyAuto(scheme, cond) }, ['按此工况自动调光']),
        h('button', { onclick: () => void run(root, true) }, ['重新计算']),
      ]),
    ]),
  );

  const out = h('div', {});
  root.append(out);
  void run(root, false);

  async function run(host: HTMLElement, force: boolean): Promise<void> {
    const key = `${scheme.id}:${cond.id}:${scheme.updatedAt}:${scheme.segments.map((x) => `${x.id}${x.spacing}${x.dimLevel}${x.tiltDeg}${x.rows}${x.mountingHeight}`).join('|')}`;
    let res = cache.get(key);
    if (!res || force) {
      out.replaceChildren(h('div', { class: 'card dim' }, ['计算中…']));
      const t0 = performance.now();
      try {
        res = await runCompute(tunnel, scheme, lums, photos, mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!, {
          dx: 1, dy: tunnel.width / 10, cutoff: 30, condition: cond,
        }, store.state.computeBackend);
        cache.set(key, res);
      } catch (err) {
        toast(`计算失败: ${(err as Error).message}`, 'bad', 4000);
        return;
      }
      host.dataset.lastMs = String(performance.now() - t0);
    }
    renderResults(res, host);
  }

  function renderResults(res: ComputeResult, host: HTMLElement): void {
    const th = res.segments.find((x) => x.kind === 'threshold');
    const bh = th ? evaluateBlackHole(tunnel, -tunnel.stoppingDistance, cond, th.avgL) : null;
    const roadVals = res.road.map((p) => p.L);
    const wallVals = res.walls.map((p) => p.L);
    clear(host);

    host.append(
      h('div', { class: 'grid4' }, [
        kpi('入口段平均亮度', fmt(th?.avgL ?? 0, 1), 'cd/m²'),
        kpi('总均匀度 U0 (入口)', fmt(th?.u0 ?? 0, 2), '', th && th.u0 >= 0.4 ? 'ok' : 'warn'),
        kpi('纵向均匀度 Ul (入口)', fmt(th?.ul ?? 0, 2), '', th && th.ul >= 0.6 ? 'ok' : 'warn'),
        kpi('黑洞校核比值', bh ? fmt(bh.ratio, 2) : '—', bh?.pass ? '合格' : '不足', bh?.pass ? 'ok' : 'bad'),
      ]),
      h('div', { class: 'grid2' }, [
        h('div', { class: 'card' }, [
          h('h2', {}, ['路面亮度分布 (俯视, 纵向×横向)']),
          roadCanvas(res),
          heatmapLegend(Math.min(...roadVals), Math.max(...roadVals)),
        ]),
        h('div', { class: 'card' }, [
          h('h2', {}, ['墙面亮度分布 (左右墙展开)']),
          wallCanvas(res),
          heatmapLegend(Math.min(...wallVals), Math.max(...wallVals)),
        ]),
      ]),
    );

    if (bh) {
      host.append(h('div', { class: 'card' }, [
        h('h2', {}, ['黑洞效应量化 (20° 视场等效光幕)']),
        h('div', { class: 'grid4' }, [
          kpi('视场亮度 L20', fmt(bh.l20, 0), 'cd/m²'),
          kpi('眩光光幕 Lv', fmt(bh.lv, 1), 'cd/m²'),
          kpi('规范需求 k·Leq', fmt(bh.requiredLth, 1), 'cd/m²'),
          kpi('入口实际亮度', fmt(bh.actualLth, 1), 'cd/m²'),
        ]),
        h('div', { class: 'flex mt12 gap8' }, [
          h('span', { class: `badge ${bh.pass ? 'ok' : 'bad'}` }, [bh.pass ? '黑洞校核合格' : '黑洞效应: 入口亮度不足']),
          h('span', { class: 'muted' }, [
            `视场构成: 天空 ${(bh.fractions.sky * 100).toFixed(0)}% · 山体 ${(bh.fractions.mountain * 100).toFixed(0)}% · 路面 ${(bh.fractions.road * 100).toFixed(0)}% · 洞口 ${(bh.fractions.portal * 100).toFixed(0)}%`,
          ]),
        ]),
      ]));
    }

    // 分段指标表
    const table = h('table', {}, [
      h('thead', {}, [h('tr', {}, [
        h('th', {}, ['分段']), h('th', { class: 'num' }, ['平均L']), h('th', { class: 'num' }, ['最小L']),
        h('th', { class: 'num' }, ['最大L']), h('th', { class: 'num' }, ['平均E lx']),
        h('th', { class: 'num' }, ['U0']), h('th', { class: 'num' }, ['Ul']), h('th', { class: 'num' }, ['墙面L']),
        h('th', { class: 'num' }, ['灯数']), h('th', { class: 'num' }, ['功率 W']),
        h('th', { class: 'num' }, ['闪烁 Hz']), h('th', {}, ['状态']),
      ])]),
      h('tbody', {}, res.segments.map((r) => {
        const seg = scheme.segments.find((x) => x.id === r.segmentId)!;
        return h('tr', {}, [
          h('td', {}, [seg.name]),
          h('td', { class: 'num' }, [fmt(r.avgL, 2)]),
          h('td', { class: 'num' }, [fmt(r.minL, 2)]),
          h('td', { class: 'num' }, [fmt(r.maxL, 2)]),
          h('td', { class: 'num' }, [fmt(r.avgE, 1)]),
          h('td', { class: 'num' }, [fmt(r.u0, 2)]),
          h('td', { class: 'num' }, [fmt(r.ul, 2)]),
          h('td', { class: 'num' }, [fmt(r.wallAvgL, 2)]),
          h('td', { class: 'num' }, [String(r.lampCount)]),
          h('td', { class: 'num' }, [Math.round(r.powerW).toLocaleString()]),
          h('td', { class: 'num' }, [r.flickerHz.toFixed(2)]),
          h('td', {}, [
            h('span', { class: `badge ${r.flickerAlarm ? 'bad' : 'ok'}` }, [r.flickerAlarm ? '闪烁报警' : '正常']),
          ]),
        ]);
      })),
    ]);
    host.append(h('div', { class: 'card' }, [
      h('div', { class: 'flex space-between' }, [
        h('h2', { style: 'margin:0' }, ['分段亮度/均匀度/能耗明细']),
        h('span', { class: 'muted mono' }, [
          `总功率 ${(res.totalPowerW / 1000).toFixed(2)} kW · 日能耗 ${res.totalEnergyKwhPerDay.toFixed(1)} kWh · 计算耗时 ${Number(host.dataset.lastMs ?? 0).toFixed(0)} ms`,
        ]),
      ]),
      table,
    ]));
  }

  async function applyAuto(sc: LightingScheme, c: ExteriorCondition): Promise<void> {
    const next = autoDimForCondition(tunnel, sc, c, lums, photos, mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!);
    await store.save('schemes', next);
    toast('已按洞外亮度自动切换调光档位', 'ok');
  }
}

function kpi(label: string, v: string, unit: string, tone?: 'ok' | 'warn' | 'bad'): HTMLElement {
  return h('div', { class: 'kpi' }, [
    h('div', { class: `v ${tone === 'bad' ? 'bad-text' : tone === 'ok' ? 'ok-text' : tone === 'warn' ? 'warn-text' : ''}` }, [
      v, unit ? h('span', { class: 'u' }, [' ', unit]) : null,
    ]),
    h('div', { class: 'l' }, [label]),
  ]);
}

function roadCanvas(res: ComputeResult): HTMLElement {
  const canvas = h('canvas', { class: 'heatmap' });
  requestAnimationFrame(() => renderHeatmap(canvas, res, 'road', canvas.parentElement!.clientWidth || 800));
  return canvas;
}
function wallCanvas(res: ComputeResult): HTMLElement {
  const canvas = h('canvas', { class: 'heatmap' });
  requestAnimationFrame(() => renderHeatmap(canvas, res, 'wall', canvas.parentElement!.clientWidth || 800));
  return canvas;
}
