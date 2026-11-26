// 页面 3: 布灯方案 (分段配灯 / 间距偏角调光 / 闪烁即时校核)
import type { LightingScheme, SegmentConfig, SegmentKind } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, toast } from '../dom.js';
import { flickerFrequency, isFlickerAlarm } from '../../core/engine.js';

const KIND_LABEL: Record<SegmentKind, string> = {
  approach: '接近段', threshold: '入口段', transition: '过渡段', intermediate: '中间段', exit: '出口段',
};

export function renderSchemePage(root: HTMLElement): void {
  const s = store.state;
  const tunnel = s.tunnels.find((t) => t.id === s.selectedTunnelId)!;
  const schemes = s.schemes.filter((sc) => sc.tunnelId === tunnel.id);
  const scheme = schemes.find((sc) => sc.id === s.selectedSchemeId) ?? schemes[0];
  clear(root);
  if (!scheme) {
    root.append(h('div', { class: 'card' }, ['当前隧道还没有布灯方案']));
    return;
  }

  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['布灯方案']),
      h('p', {}, ['按入口段/过渡段/中间段/出口段分段配灯; 修改间距、排数、偏角或调光后, 灯数、功率与闪烁频率即时重算。']),
    ]),
    h('div', { class: 'card flex space-between' }, [
      h('div', { class: 'flex' }, [
        h('select', {
          style: 'width:280px',
          onchange: (e: Event) => store.patch({ selectedSchemeId: (e.target as HTMLSelectElement).value }),
        }, schemes.map((sc) => h('option', { value: sc.id, selected: sc.id === scheme.id }, [sc.name]))),
        h('input', {
          value: scheme.name, style: 'width:240px',
          onchange: (e: Event) => void store.save('schemes', { ...scheme, name: (e.target as HTMLInputElement).value }),
        }),
      ]),
      h('div', { class: 'flex' }, [
        h('button', { class: 'ghost', onclick: () => duplicateScheme(scheme) }, ['复制方案']),
        h('button', { class: 'danger', onclick: () => removeScheme(scheme.id) }, ['删除方案']),
      ]),
    ]),
  );

  const totalLamps = scheme.segments.reduce((n, seg) => n + lampCount(seg), 0);
  const totalPower = scheme.segments.reduce((w, seg) => {
    const lum = s.luminaires.find((l) => l.id === seg.luminaireId);
    return w + lampCount(seg) * (lum?.powerW ?? 0) * seg.dimLevel;
  }, 0);
  const alarmSegs = scheme.segments.filter((seg) =>
    isFlickerAlarm(flickerFrequency(seg.spacing, tunnel.designSpeed), seg.length, tunnel.designSpeed));

  root.append(h('div', { class: 'grid4' }, [
    kpi('分段数', String(scheme.segments.length), ''),
    kpi('灯具总数', String(totalLamps), '盏'),
    kpi('实际总功率', (totalPower / 1000).toFixed(2), 'kW'),
    kpi('闪烁报警', String(alarmSegs.length), alarmSegs.length ? '段需调整' : '段', alarmSegs.length ? 'bad' : 'ok'),
  ]));

  const card = h('div', { class: 'card' }, [
    h('div', { class: 'flex space-between mb12' }, [
      h('h2', { style: 'margin:0' }, ['分段配灯参数']),
      h('button', { class: 'small', onclick: () => addSegment(scheme) }, ['新增分段']),
    ]),
  ]);
  const table = h('table', {}, [
    h('thead', {}, [h('tr', {}, [
      h('th', {}, ['分段']), h('th', { class: 'num' }, ['起点 m']), h('th', { class: 'num' }, ['长度 m']),
      h('th', {}, ['灯具']), h('th', { class: 'num' }, ['间距 m']), h('th', { class: 'num' }, ['安装高 m']),
      h('th', { class: 'num' }, ['偏移 m']), h('th', { class: 'num' }, ['排数']), h('th', { class: 'num' }, ['偏角°']),
      h('th', {}, ['调光档']), h('th', { class: 'num' }, ['灯数']), h('th', { class: 'num' }, ['闪烁 Hz']), h('th', {}, ['']),
    ])]),
    h('tbody', {}, scheme.segments.map((seg) => segmentRow(seg, tunnel, scheme))),
  ]);
  card.append(table);
  card.append(h('p', { class: 'muted mt12' }, [
    '闪烁带 4~11 Hz (CIE 88), 持续 ≥0.3s 即报警; 调光档 100%/70%/50%/30%/10%, 自动调光在亮度校核与行车视景页按洞外工况选择。',
  ]));
  root.append(card);

  // 布灯纵断面示意
  root.append(h('div', { class: 'card' }, [
    h('h2', {}, ['布灯纵断面示意 (按比例)']),
    layoutSvg(scheme, tunnel),
  ]));
}

function segmentRow(seg: SegmentConfig, tunnel: { designSpeed: number }, scheme: LightingScheme): HTMLElement {
  const s = store.state;
  const update = (patch: Partial<SegmentConfig>) =>
    void store.save('schemes', {
      ...scheme,
      segments: scheme.segments.map((x) => (x.id === seg.id ? { ...x, ...patch } : x)),
    });
  const hz = flickerFrequency(seg.spacing, tunnel.designSpeed);
  const alarm = isFlickerAlarm(hz, seg.length, tunnel.designSpeed);
  const num = (value: number, on: (v: number) => void, width = 78) =>
    h('input', { type: 'number', value: String(value), style: `width:${width}px`, oninput: (e: Event) => on(Number((e.target as HTMLInputElement).value)) });

  return h('tr', {}, [
    h('td', {}, [
      h('select', { onchange: (e: Event) => update({ kind: (e.target as HTMLSelectElement).value as SegmentKind }) },
        (Object.keys(KIND_LABEL) as SegmentKind[]).map((k) => h('option', { value: k, selected: k === seg.kind }, [KIND_LABEL[k]]))),
      h('input', { value: seg.name, style: 'width:90px;margin-top:4px', oninput: (e: Event) => update({ name: (e.target as HTMLInputElement).value }) }),
    ]),
    h('td', { class: 'num' }, [num(seg.start, (v) => update({ start: v }))]),
    h('td', { class: 'num' }, [num(seg.length, (v) => update({ length: v }))]),
    h('td', {}, [h('select', { style: 'width:150px', onchange: (e: Event) => update({ luminaireId: (e.target as HTMLSelectElement).value }) },
      s.luminaires.map((l) => h('option', { value: l.id, selected: l.id === seg.luminaireId }, [l.name])))]),
    h('td', { class: 'num' }, [num(seg.spacing, (v) => update({ spacing: Math.max(0.1, v) }))]),
    h('td', { class: 'num' }, [num(seg.mountingHeight, (v) => update({ mountingHeight: v }))]),
    h('td', { class: 'num' }, [num(seg.lateralOffset, (v) => update({ lateralOffset: v }))]),
    h('td', { class: 'num' }, [h('select', { onchange: (e: Event) => update({ rows: Number((e.target as HTMLSelectElement).value) as 1 | 2 }) },
      [h('option', { value: '1', selected: seg.rows === 1 }, ['单排']), h('option', { value: '2', selected: seg.rows === 2 }, ['双排'])])]),
    h('td', { class: 'num' }, [num(seg.tiltDeg, (v) => update({ tiltDeg: v }), 60)]),
    h('td', {}, [h('select', { onchange: (e: Event) => update({ dimLevel: Number((e.target as HTMLSelectElement).value) }) },
      [1, 0.7, 0.5, 0.3, 0.1].map((d) => h('option', { value: String(d), selected: d === seg.dimLevel }, [`${Math.round(d * 100)}%`])))]),
    h('td', { class: 'num' }, [String(lampCount(seg))]),
    h('td', { class: 'num' }, [
      h('span', { class: `badge ${alarm ? 'bad' : 'info'}` }, [`${hz.toFixed(2)}${alarm ? ' ⚠' : ''}`]),
    ]),
    h('td', {}, [h('button', {
      class: 'ghost small',
      onclick: () => void store.save('schemes', { ...scheme, segments: scheme.segments.filter((x) => x.id !== seg.id) }),
    }, ['删'])]),
  ]);
}

function lampCount(seg: SegmentConfig): number {
  return Math.ceil(seg.length / seg.spacing - 0.5) * seg.rows;
}

function kpi(label: string, v: string, unit: string, tone?: 'ok' | 'bad'): HTMLElement {
  return h('div', { class: 'kpi' }, [
    h('div', { class: `v ${tone === 'bad' ? 'bad-text' : tone === 'ok' ? 'ok-text' : ''}` }, [v, h('span', { class: 'u' }, [' ', unit])]),
    h('div', { class: 'l' }, [label]),
  ]);
}

async function duplicateScheme(scheme: LightingScheme): Promise<void> {
  const copy: LightingScheme = {
    ...scheme,
    id: store.newId('sch'),
    name: scheme.name + ' (副本)',
    updatedAt: Date.now(),
    segments: scheme.segments.map((s) => ({ ...s, id: store.newId('seg') })),
  };
  await store.save('schemes', copy);
  store.patch({ selectedSchemeId: copy.id });
  toast('方案已复制', 'ok');
}

async function removeScheme(id: string): Promise<void> {
  const rest = store.state.schemes.filter((x) => x.id !== id);
  if (!rest.length) return toast('至少保留一个方案', 'bad');
  await store.remove('schemes', id);
  store.patch({ selectedSchemeId: rest[0].id });
}

function addSegment(scheme: LightingScheme): void {
  const last = scheme.segments[scheme.segments.length - 1];
  const seg: SegmentConfig = {
    id: store.newId('seg'),
    kind: 'intermediate',
    name: '新分段',
    start: last ? last.start + last.length : 0,
    length: 50,
    luminaireId: store.state.luminaires[0]?.id ?? '',
    spacing: 8,
    mountingHeight: 6.5,
    lateralOffset: 0,
    rows: 1,
    tiltDeg: 0,
    dimLevel: 0.5,
  };
  void store.save('schemes', { ...scheme, segments: [...scheme.segments, seg] });
}

function layoutSvg(scheme: LightingScheme, tunnel: { length: number }): HTMLElement {
  const W = 900;
  const H = 150;
  const xMax = Math.max(tunnel.length, ...scheme.segments.map((s) => s.start + s.length));
  const X = (x: number) => 30 + (x / xMax) * (W - 50);
  const colors: Record<SegmentKind, string> = {
    approach: '#647181', threshold: '#ef5f5f', transition: '#e8a33d', intermediate: '#4da3ff', exit: '#3fb96b',
  };
  const rows: string[] = [];
  rows.push(`<line x1="30" y1="110" x2="${W - 20}" y2="110" stroke="#2b333f" stroke-width="2"/>`);
  for (const seg of scheme.segments) {
    const x0 = X(seg.start);
    const x1 = X(seg.start + seg.length);
    rows.push(`<rect x="${x0}" y="58" width="${Math.max(2, x1 - x0)}" height="46" rx="4" fill="${colors[seg.kind]}22" stroke="${colors[seg.kind]}" stroke-width="1.5"/>`);
    rows.push(`<text x="${(x0 + x1) / 2}" y="50" fill="#93a1b0" font-size="10" text-anchor="middle" font-family="monospace">${KIND_LABEL[seg.kind]} ${seg.length}m@${seg.spacing}m</text>`);
    const n = lampCount(seg);
    for (let i = 0; i < n; i++) {
      const lx = X(seg.start + seg.spacing / 2 + i * seg.spacing);
      if (lx > x1) break;
      rows.push(`<line x1="${lx}" y1="64" x2="${lx}" y2="100" stroke="#e6edf3" stroke-width="${seg.rows === 2 ? 2 : 1.2}" opacity="0.85"/>`);
      if (seg.rows === 2) rows.push(`<circle cx="${lx}" cy="100" r="2" fill="#a78bfa"/>`);
    }
  }
  rows.push(`<text x="30" y="132" fill="#647181" font-size="10" font-family="monospace">0</text>`);
  rows.push(`<text x="${W - 20}" y="132" fill="#647181" font-size="10" text-anchor="end" font-family="monospace">${xMax}m</text>`);
  const wrap = h('div', { style: 'overflow-x:auto' });
  wrap.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${rows.join('')}</svg>`;
  return wrap;
}
