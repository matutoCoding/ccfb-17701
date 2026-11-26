// 页面 1: 隧道档案
import type { Tunnel } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, toast } from '../dom.js';

export function renderTunnelPage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId) ?? s.tunnels[0];
  if (!tunnel) {
    root.append(h('div', { class: 'card' }, ['暂无隧道, 请重置内置数据']));
    return;
  }
  const mats = s.materials;
  const conds = s.conditions;

  const field = (label: string, input: HTMLElement) =>
    h('label', { class: 'field' }, [h('span', {}, [label]), input]);

  const num = (key: keyof Tunnel, step = 'any') =>
    h('input', {
      type: 'number', step, value: String(tunnel[key] ?? ''),
      oninput: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        void store.save('tunnels', { ...tunnel, [key]: v });
      },
    });

  clear(root);
  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['隧道档案']),
      h('p', {}, ['按里程记录洞口几何、断面、材质与设计参数; 洞外光环境按季节/时刻工况维护。']),
    ]),
    h('div', { class: 'card' }, [
      h('div', { class: 'flex space-between mb12' }, [
        h('h2', { style: 'margin:0' }, [tunnel.name]),
        h('div', { class: 'flex' }, [
          h('button', {
            class: 'ghost small',
            onclick: async () => {
              const copy: Tunnel = { ...tunnel, id: store.newId('tun'), name: tunnel.name + ' (副本)' };
              await store.save('tunnels', copy);
              store.patch({ selectedTunnelId: copy.id });
              toast('已复制隧道档案', 'ok');
            },
          }, ['复制档案']),
          h('button', {
            class: 'danger small',
            onclick: async () => {
              if (s.tunnels.length <= 1) return toast('至少保留一条隧道', 'bad');
              await store.remove('tunnels', tunnel.id);
              store.patch({ selectedTunnelId: s.tunnels.find((t) => t.id !== tunnel.id)!.id });
            },
          }, ['删除']),
        ]),
      ]),
      h('div', { class: 'grid4' }, [
        field('隧道名称', h('input', { value: tunnel.name, oninput: (e: Event) => void store.save('tunnels', { ...tunnel, name: (e.target as HTMLInputElement).value }) })),
        field('里程桩号', h('input', { value: tunnel.chainage, oninput: (e: Event) => void store.save('tunnels', { ...tunnel, chainage: (e.target as HTMLInputElement).value }) })),
        field('洞口朝向 (°, 北=0)', num('portalAzimuth')),
        field('设计车速 (km/h)', h('input', { type: 'number', value: String(tunnel.designSpeed), oninput: (e: Event) => void store.save('tunnels', { ...tunnel, designSpeed: Number((e.target as HTMLInputElement).value) }) })),
        field('隧道总长 (m)', num('length')),
        field('纵坡 (%)', num('gradient')),
        field('断面净宽 (m)', num('width')),
        field('断面净高 (m)', num('height')),
        field('停车视距 (m)', num('stoppingDistance')),
        field('路面材质', h('select', {
          onchange: (e: Event) => void store.save('tunnels', { ...tunnel, pavementId: (e.target as HTMLSelectElement).value }),
        }, mats.filter((m) => m.kind === 'pavement').map((m) => h('option', { value: m.id, selected: m.id === tunnel.pavementId }, [m.name])))),
        field('侧墙材质', h('select', {
          onchange: (e: Event) => void store.save('tunnels', { ...tunnel, wallId: (e.target as HTMLSelectElement).value }),
        }, mats.filter((m) => m.kind === 'wall').map((m) => h('option', { value: m.id, selected: m.id === tunnel.wallId }, [m.name])))),
        field('备注', h('input', { value: tunnel.note ?? '', oninput: (e: Event) => void store.save('tunnels', { ...tunnel, note: (e.target as HTMLInputElement).value }) })),
      ]),
    ]),

    h('div', { class: 'card' }, [
      h('h2', {}, ['洞外光环境工况 (季节/时刻)']),
      h('table', {}, [
        h('thead', {}, [h('tr', {}, [
          h('th', {}, ['工况']), h('th', {}, ['季节']), h('th', {}, ['时刻']),
          h('th', { class: 'num' }, ['太阳高度°']), h('th', { class: 'num' }, ['直射照度 lx']),
          h('th', { class: 'num' }, ['天空 cd/m²']), h('th', { class: 'num' }, ['山体 cd/m²']),
          h('th', { class: 'num' }, ['路面 cd/m²']),
        ])]),
        h('tbody', {}, conds.map((c) => h('tr', {}, [
          h('td', {}, [c.name]),
          h('td', {}, [c.season]),
          h('td', { class: 'mono' }, [c.time]),
          h('td', { class: 'num' }, [String(c.sunAltitude)]),
          h('td', { class: 'num' }, [c.sunIlluminance.toFixed(0)]),
          h('td', { class: 'num' }, [c.skyLuminance.toFixed(0)]),
          h('td', { class: 'num' }, [c.mountainLuminance.toFixed(0)]),
          h('td', { class: 'num' }, [c.roadLuminance.toFixed(0)]),
        ]))),
      ]),
      h('p', { class: 'muted mt12' }, ['工况参数可在浏览器开发者存储中扩展; 行车视景与亮度校核页的工况切换直接驱动自动调光与黑洞口校核。']),
    ]),

    h('div', { class: 'card' }, [
      h('h2', {}, ['材质库']),
      h('div', { class: 'grid2' }, mats.map((m) => h('div', { class: 'kpi' }, [
        h('div', { class: 'flex space-between' }, [
          h('b', {}, [m.name]),
          h('span', { class: `badge ${m.kind === 'pavement' ? 'info' : 'violet'}` }, [m.kind === 'pavement' ? '路面' : '墙面']),
        ]),
        h('div', { class: 'muted mt12' }, m.kind === 'pavement'
          ? [`平均亮度系数 q0=${m.q0}, 镜面系数 S1=${m.s1}, 半球反射率 ρ=${m.rho}`]
          : [`朗伯反射率 ρ=${m.rho} (L=ρE/π)`]),
      ]))),
    ]),
  );
}
