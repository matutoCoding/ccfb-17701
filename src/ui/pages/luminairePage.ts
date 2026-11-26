// 页面 2: 灯具库 (IES 导入 / 配光极坐标 / 灯具参数)
import type { Luminaire, Photometry } from '../../core/types.js';
import { store } from '../../state/store.js';
import { h, clear, toast, download } from '../dom.js';
import { parseIes } from '../../core/photometry.js';
import { renderPolarPlot } from '../components.js';

export function renderLuminairePage(root: HTMLElement): void {
  const s = store.state;
  clear(root);

  const selectedId = (root.dataset.photoId as string) || s.photometries[0]?.id;
  const photo = s.photometries.find((p) => p.id === selectedId) ?? s.photometries[0];

  root.append(
    h('div', { class: 'page-head' }, [
      h('h1', {}, ['灯具库']),
      h('p', {}, ['导入 IES LM-63 配光文件, 或使用程序生成的对称/逆光配光; 光通量由光强表数值积分得到。']),
    ]),
  );

  const head = h('div', { class: 'card flex space-between' }, [
    h('div', { class: 'flex' }, [
      h('h2', { style: 'margin:0' }, ['配光数据']),
      h('select', {
        style: 'width:260px',
        onchange: (e: Event) => { root.dataset.photoId = (e.target as HTMLSelectElement).value; renderLuminairePage(root); },
      }, s.photometries.map((p) => h('option', { value: p.id, selected: p.id === photo?.id }, [`${p.name} (${p.source === 'ies-import' ? 'IES' : '程序生成'})`]))),
    ]),
    h('div', { class: 'flex' }, [
      h('button', { class: 'ghost', onclick: () => exportIes(photo) }, ['导出 IES']),
      labelUploadButton(async (file: File) => {
        try {
          const text = await file.text();
          const parsed = parseIes(text);
          parsed.name = file.name.replace(/\.ies$/i, '');
          await store.save('photometries', parsed);
          root.dataset.photoId = parsed.id;
          toast(`IES 导入成功: 积分通量 ${parsed.totalLumens.toFixed(0)} lm`, 'ok');
          renderLuminairePage(root);
        } catch (err) {
          toast(`IES 解析失败: ${(err as Error).message}`, 'bad', 4000);
        }
      }),
    ]),
  ]);
  root.append(head);

  if (photo) {
    const plot = h('canvas', {});
    const lumensKpi = h('div', { class: 'kpi' }, [
      h('div', { class: 'v' }, [Math.round(photo.totalLumens).toLocaleString()]),
      h('div', { class: 'l' }, ['总光通量 lm (数值积分)']),
    ]);
    const gridKpi = h('div', { class: 'kpi' }, [
      h('div', { class: 'v' }, [`${photo.verticalAngles.length}×${photo.horizontalAngles.length}`]),
      h('div', { class: 'l' }, ['γ/C 网格规模']),
    ]);
    const srcKpi = h('div', { class: 'kpi' }, [
      h('div', { class: 'v' }, [photo.source === 'ies-import' ? 'IES' : 'SYN']),
      h('div', { class: 'l' }, ['数据来源']),
    ]);
    root.append(h('div', { class: 'card' }, [
      h('div', { class: 'grid2' }, [
        h('div', {}, [plot, h('p', { class: 'muted' }, ['C=0° 指向行车反方向 (逆光侧), 径向为归一化光强。'])]),
        h('div', {}, [
          h('div', { class: 'grid3' }, [lumensKpi, gridKpi, srcKpi]),
          h('h3', { class: 'mt12' }, ['配光名称']),
          h('input', { value: photo.name, oninput: (e: Event) => void store.save('photometries', { ...photo, name: (e.target as HTMLInputElement).value }) }),
        ]),
      ]),
    ]));
    renderPolarPlot(plot, photo);
  }

  // 灯具实例表
  const lumCard = h('div', { class: 'card' }, [
    h('div', { class: 'flex space-between mb12' }, [
      h('h2', { style: 'margin:0' }, ['灯具参数']),
      h('button', { onclick: () => addLuminaire(photo) }, ['新增灯具']),
    ]),
    h('table', {}, [
      h('thead', {}, [h('tr', {}, [
        h('th', {}, ['名称']), h('th', {}, ['配光']), h('th', {}, ['布光']),
        h('th', { class: 'num' }, ['功率 W']), h('th', { class: 'num' }, ['光通量 lm']),
        h('th', { class: 'num' }, ['安装高 m']), h('th', { class: 'num' }, ['偏角 °']), h('th', {}, ['操作']),
      ])]),
      h('tbody', {}, s.luminaires.map((lum) => h('tr', {}, [
        h('td', {}, [h('input', { value: lum.name, oninput: (e: Event) => void store.save('luminaires', { ...lum, name: (e.target as HTMLInputElement).value }) })]),
        h('td', {}, [h('select', {
          onchange: (e: Event) => void store.save('luminaires', { ...lum, photometryId: (e.target as HTMLSelectElement).value }),
        }, s.photometries.map((p) => h('option', { value: p.id, selected: p.id === lum.photometryId }, [p.name])))]),
        h('td', {}, [h('span', { class: `badge ${lum.beamKind === 'counterbeam' ? 'violet' : 'info'}` }, [lum.beamKind === 'counterbeam' ? '逆光' : '对称'])]),
        h('td', { class: 'num' }, [numInput(lum.powerW, (v) => void store.save('luminaires', { ...lum, powerW: v }))]),
        h('td', { class: 'num' }, [numInput(lum.ratedLumens, (v) => void store.save('luminaires', { ...lum, ratedLumens: v }))]),
        h('td', { class: 'num' }, [numInput(lum.defaultHeight, (v) => void store.save('luminaires', { ...lum, defaultHeight: v }))]),
        h('td', { class: 'num' }, [numInput(lum.defaultTiltDeg, (v) => void store.save('luminaires', { ...lum, defaultTiltDeg: v }))]),
        h('td', {}, [h('button', { class: 'danger small', onclick: () => void store.remove('luminaires', lum.id) }, ['删除'])]),
      ]))),
    ]),
  ]);
  root.append(lumCard);

  function numInput(value: number, on: (v: number) => void): HTMLElement {
    return h('input', { type: 'number', value: String(value), style: 'width:90px', oninput: (e: Event) => on(Number((e.target as HTMLInputElement).value)) });
  }

  async function addLuminaire(ph: Photometry | undefined): Promise<void> {
    if (!ph) return toast('请先导入或选择配光', 'bad');
    const lum: Luminaire = {
      id: store.newId('lum'),
      name: `新灯具 ${s.luminaires.length + 1}`,
      photometryId: ph.id,
      powerW: 150,
      ratedLumens: Math.round(ph.totalLumens),
      defaultHeight: 6.5,
      beamKind: ph.name.includes('逆光') ? 'counterbeam' : 'symmetric',
      defaultTiltDeg: 0,
    };
    await store.save('luminaires', lum);
    toast('已新增灯具', 'ok');
  }
}

function labelUploadButton(onFile: (f: File) => void): HTMLElement {
  const input = h('input', {
    type: 'file', accept: '.ies', style: 'display:none',
    onchange: () => {
      const f = input.files?.[0];
      if (f) onFile(f);
      input.value = '';
    },
  }) as HTMLInputElement;
  return h('span', {}, [h('button', { onclick: () => input.click() }, ['导入 IES 文件']), input]);
}

function exportIes(photo: Photometry | undefined): void {
  if (!photo) return;
  const vs = photo.verticalAngles;
  const hs = photo.horizontalAngles;
  const lines = [
    'IESNA:LM-63-2002',
    '[EXPORT] 隧道照明视觉推演系统导出',
    'TILT=NONE',
    `1 ${photo.totalLumens.toFixed(1)} 1.0 ${vs.length} ${hs.length} 2 1 0.3 0.6 0.1 1 1 0`,
    vs.join(' '),
    hs.join(' '),
    ...photo.candela.map((row) => row.map((v) => v.toFixed(2)).join(' ')),
  ];
  download(`${photo.name}.ies`, lines.join('\n'), 'text/plain');
  toast('IES 文件已导出', 'ok');
}
