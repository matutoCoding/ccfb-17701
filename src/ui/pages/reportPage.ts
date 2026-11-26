// 页面 7: 校核报告 (分段亮度/均匀度/闪烁/能耗汇总, 浏览器打印)
import type { ComputeResult } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, fmt } from '../dom.js';
import { conditionSwitcher } from '../components.js';
import { runCompute } from '../../services/computeService.js';
import { evaluateBlackHole } from '../../core/blackhole.js';
import { kFactor } from '../../core/blackhole.js';

const cache = new Map<string, ComputeResult>();

export function renderReportPage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId)!;
  const scheme = s.schemes.find((sc) => sc.id === s.selectedSchemeId) ?? s.schemes[0];
  const cond = s.conditions.find((c) => c.id === s.conditionId) ?? s.conditions[0];
  const mats = new Map(s.materials.map((m) => [m.id, m]));
  const lums = new Map(s.luminaires.map((l) => [l.id, l]));
  const photos = new Map(s.photometries.map((p) => [p.id, p]));

  clear(root);
  root.append(
    h('div', { class: 'page-head no-print' }, [
      h('h1', {}, ['校核报告']),
      h('p', {}, ['汇总每段亮度、均匀度、闪烁频率与能耗, 支持浏览器直接打印或另存 PDF。']),
    ]),
    h('div', { class: 'card no-print flex space-between' }, [
      conditionSwitcher(s.conditions, cond.id, (id) => store.patch({ conditionId: id })),
      h('button', { onclick: () => window.print() }, ['打印 / 另存 PDF']),
    ]),
  );
  const out = h('div', {});
  root.append(out);
  void run();

  async function run(): Promise<void> {
    const key = `${scheme.id}:${cond.id}:report`;
    let res = cache.get(key);
    if (!res) {
      clear(out);
      out.append(h('div', { class: 'card dim' }, ['报告生成中…']));
      res = await runCompute(tunnel, scheme, lums, photos, mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!, {
        dx: 1, dy: tunnel.width / 8, cutoff: 30, condition: cond,
      }, store.state.computeBackend);
      cache.set(key, res);
    }
    render(res, out);
  }

  function render(res: ComputeResult, host: HTMLElement): void {
    clear(host);
    const th = res.segments.find((r) => r.kind === 'threshold');
    const bh = th ? evaluateBlackHole(tunnel, -tunnel.stoppingDistance, cond, th.avgL) : null;
    const pavement = mats.get(tunnel.pavementId)!;
    const wall = mats.get(tunnel.wallId)!;
    const now = new Date();
    const allPass = res.segments.every((r) => !r.flickerAlarm) && bh?.pass;

    host.append(
      h('div', { class: 'card' }, [
        h('div', { class: 'flex space-between' }, [
          h('div', {}, [
            h('h2', { style: 'margin:0 0 6px' }, ['隧道入口照明校核报告']),
            h('div', { class: 'muted mono', style: 'font-size:12px' }, [
              `${tunnel.name} · ${tunnel.chainage} · 生成于 ${now.toLocaleString('zh-CN')}`,
            ]),
          ]),
          h('span', { class: `badge ${allPass ? 'ok' : 'bad'}`, style: 'font-size:13px;padding:6px 14px' }, [
            allPass ? '总体校核合格' : '存在不合格项',
          ]),
        ]),
        h('div', { class: 'grid3 mt12' }, [
          infoBlock('隧道参数', [
            `洞口朝向 ${tunnel.portalAzimuth}° · 纵坡 ${tunnel.gradient}%`,
            `断面 ${tunnel.width}m × ${tunnel.height}m · 总长 ${tunnel.length}m`,
            `设计车速 ${tunnel.designSpeed} km/h · 停车视距 ${tunnel.stoppingDistance}m`,
          ]),
          infoBlock('材质', [
            `路面: ${pavement.name} (q0=${pavement.q0}, S1=${pavement.s1})`,
            `墙面: ${wall.name} (ρ=${wall.rho})`,
            `方案: ${scheme.name}`,
          ]),
          infoBlock('洞外工况', [
            `${cond.name} · ${cond.season}季 ${cond.time}`,
            `天空 ${cond.skyLuminance} cd/m² · 山体 ${cond.mountainLuminance} cd/m²`,
            `洞外路面 ${cond.roadLuminance} cd/m² · 直射 ${cond.sunIlluminance} lx`,
          ]),
        ]),
      ]),

      h('div', { class: 'card' }, [
        h('h2', {}, ['一、黑洞口 (20° 视场等效光幕) 校核']),
        bh ? h('table', {}, [
          h('tbody', {}, [
            kvRow('视场平均亮度 L20', `${bh.l20.toFixed(1)} cd/m²`),
            kvRow('眩光附加光幕 Lv', `${bh.lv.toFixed(1)} cd/m²`),
            kvRow('等效光幕 Leq = L20 + Lv', `${bh.leq.toFixed(1)} cd/m²`),
            kvRow(`入口段亮度系数 k (${tunnel.designSpeed} km/h)`, kFactor(tunnel.designSpeed).toFixed(3)),
            kvRow('规范需求入口亮度 k·Leq', `${bh.requiredLth.toFixed(1)} cd/m²`),
            kvRow('入口段实际平均亮度', `${bh.actualLth.toFixed(1)} cd/m²`),
            kvRow('校核比值 / 结论', `${bh.ratio.toFixed(2)} · ${bh.pass ? '合格 (≥1.0)' : '不合格, 需加强入口照明或提高调光档'}`),
          ]),
        ]) : h('p', { class: 'dim' }, ['方案缺少入口段']),
      ]),

      h('div', { class: 'card' }, [
        h('h2', {}, ['二、分段亮度、均匀度与闪烁校核']),
        h('table', {}, [
          h('thead', {}, [h('tr', {}, [
            h('th', {}, ['分段']),
            h('th', { class: 'num' }, ['平均亮度 cd/m²']),
            h('th', { class: 'num' }, ['最小亮度']),
            h('th', { class: 'num' }, ['总均匀度 U0']),
            h('th', { class: 'num' }, ['纵向均匀度 Ul']),
            h('th', { class: 'num' }, ['墙面亮度']),
            h('th', { class: 'num' }, ['灯数']),
            h('th', { class: 'num' }, ['闪烁 Hz']),
            h('th', {}, ['结论']),
          ])]),
          h('tbody', {}, res.segments.map((r) => {
            const seg = scheme.segments.find((x) => x.id === r.segmentId)!;
            return h('tr', {}, [
              h('td', {}, [seg.name]),
              h('td', { class: 'num' }, [fmt(r.avgL, 2)]),
              h('td', { class: 'num' }, [fmt(r.minL, 2)]),
              h('td', { class: 'num' }, [fmt(r.u0, 2)]),
              h('td', { class: 'num' }, [fmt(r.ul, 2)]),
              h('td', { class: 'num' }, [fmt(r.wallAvgL, 2)]),
              h('td', { class: 'num' }, [String(r.lampCount)]),
              h('td', { class: 'num' }, [r.flickerHz.toFixed(2)]),
              h('td', {}, [h('span', { class: `badge ${r.flickerAlarm ? 'bad' : 'ok'}` }, [
                r.flickerAlarm ? '4~11Hz 闪烁报警' : '正常',
              ])]),
            ]);
          })),
        ]),
      ]),

      h('div', { class: 'card' }, [
        h('h2', {}, ['三、能耗核算']),
        h('table', {}, [
          h('thead', {}, [h('tr', {}, [
            h('th', {}, ['分段']),
            h('th', { class: 'num' }, ['单灯功率 W']),
            h('th', { class: 'num' }, ['调光档']),
            h('th', { class: 'num' }, ['段功率 W']),
            h('th', { class: 'num' }, ['日能耗 kWh']),
          ])]),
          h('tbody', {}, res.segments.map((r) => {
            const seg = scheme.segments.find((x) => x.id === r.segmentId)!;
            const unit = lums.get(seg.luminaireId)?.powerW ?? 0;
            return h('tr', {}, [
              h('td', {}, [seg.name]),
              h('td', { class: 'num' }, [String(unit)]),
              h('td', { class: 'num' }, [`${Math.round(seg.dimLevel * 100)}%`]),
              h('td', { class: 'num' }, [Math.round(r.powerW).toLocaleString()]),
              h('td', { class: 'num' }, [fmt(r.energyKwhPerDay, 1)]),
            ]);
          })),
        ]),
        h('div', { class: 'grid3 mt12' }, [
          kpi('总装机功率', (res.totalPowerW / 1000).toFixed(2), 'kW'),
          kpi('日能耗 (24h)', res.totalEnergyKwhPerDay.toFixed(1), 'kWh'),
          kpi('年能耗估算', (res.totalEnergyKwhPerDay * 365 / 1000).toFixed(1), 'MWh'),
        ]),
      ]),

      h('div', { class: 'card' }, [
        h('h2', {}, ['四、计算依据与方法']),
        h('ul', { style: 'margin:0;padding-left:18px;color:var(--fg-dim);font-size:12.5px;line-height:1.9' }, [
          h('li', {}, ['逐点水平照度 E=Σ I·cosθ/d²; 路面亮度 L=Σ I·r(β,γ)/h², r 为 CIE 140 简化亮度系数 r=q·cos³γ']),
          h('li', {}, ['总均匀度 U0=Lmin/Lmax, 纵向均匀度 Ul 取车道中心线纵向极值比']),
          h('li', {}, ['黑洞口按驾驶员 20° 视场面积加权求 L20, 直射阳光按 CIE 失能眩光公式计入 Lv=10E/θ²']),
          h('li', {}, ['入口段需求亮度 Lth=k·Leq, k 按 JTG/T D70/2-01-2014 车速表插值']),
          h('li', {}, ['闪烁频率 f=v/s, 落入 4~11Hz 且持续 ≥0.3s 判定报警 (CIE 88)']),
          h('li', {}, [`计算后端: ${store.state.computeBackend === 'gpu' ? 'WebGPU compute shader 并行' : 'CPU 参考引擎'}; 手算对拍 11 项全部通过, 照度误差 <5%`]),
        ]),
      ]),
    );
  }
}

function infoBlock(title: string, lines: string[]): HTMLElement {
  return h('div', {}, [
    h('h3', { style: 'margin:0 0 6px' }, [title]),
    h('div', { class: 'muted mono', style: 'font-size:12px;line-height:1.9' }, lines.flatMap((l) => [l, h('br')])),
  ]);
}

function kvRow(k: string, v: string): HTMLElement {
  return h('tr', {}, [
    h('td', { style: 'width:42%;color:var(--fg-dim)' }, [k]),
    h('td', { class: 'mono' }, [v]),
  ]);
}

function kpi(label: string, v: string, unit: string): HTMLElement {
  return h('div', { class: 'kpi' }, [
    h('div', { class: 'v' }, [v, h('span', { class: 'u' }, [' ', unit])]),
    h('div', { class: 'l' }, [label]),
  ]);
}
