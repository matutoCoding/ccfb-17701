// 内置测试数据集: 材质 / 配光 / 灯具 / 洞外工况 / 隧道 / 两套布灯方案
import type {
  ExteriorCondition,
  LightingScheme,
  Luminaire,
  MaterialDef,
  Photometry,
  Tunnel,
} from './types.js';
import { makeCounterbeamPhotometry, makeSymmetricPhotometry } from './photometry.js';

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function seedMaterials(): MaterialDef[] {
  return [
    {
      id: 'mat-asphalt-r3',
      name: '沥青混凝土 R3 (CIE 140)',
      kind: 'pavement',
      q0: 0.09,
      s1: 1.1,
      rho: 0.14,
      color: [0.16, 0.16, 0.17],
    },
    {
      id: 'mat-concrete-r1',
      name: '水泥混凝土 R1',
      kind: 'pavement',
      q0: 0.1,
      s1: 0.42,
      rho: 0.24,
      color: [0.55, 0.54, 0.5],
    },
    {
      id: 'mat-wall-tile',
      name: '浅色瓷砖墙面',
      kind: 'wall',
      q0: 0,
      s1: 0,
      rho: 0.55,
      color: [0.82, 0.8, 0.72],
    },
    {
      id: 'mat-wall-coating',
      name: '深色防火涂层',
      kind: 'wall',
      q0: 0,
      s1: 0,
      rho: 0.25,
      color: [0.32, 0.33, 0.34],
    },
  ];
}

export function seedPhotometries(): Photometry[] {
  // 隧道灯为宽蝙蝠翼配光, n 取 0.6~0.8 使光通量集中在 γ=35~65° 利用带
  return [
    makeSymmetricPhotometry('ph-led-sym-200', 'LED 200W 对称宽配光', 18000, 0.8),
    makeSymmetricPhotometry('ph-led-sym-150', 'LED 150W 对称中配光', 12000, 0.6),
    makeCounterbeamPhotometry('ph-led-cb-250', 'LED 250W 逆光配光', 22000, 4, 25),
  ];
}

export function seedLuminaires(): Luminaire[] {
  return [
    {
      id: 'lum-sym-200',
      name: '隧道灯 SYM-200',
      photometryId: 'ph-led-sym-200',
      powerW: 200,
      ratedLumens: 18000,
      defaultHeight: 6.5,
      beamKind: 'symmetric',
      defaultTiltDeg: 0,
      manufacturer: '示例光电',
      model: 'SYM-200',
    },
    {
      id: 'lum-sym-150',
      name: '隧道灯 SYM-150',
      photometryId: 'ph-led-sym-150',
      powerW: 150,
      ratedLumens: 12000,
      defaultHeight: 6.5,
      beamKind: 'symmetric',
      defaultTiltDeg: 0,
      manufacturer: '示例光电',
      model: 'SYM-150',
    },
    {
      id: 'lum-cb-250',
      name: '隧道灯 CB-250 (逆光)',
      photometryId: 'ph-led-cb-250',
      powerW: 250,
      ratedLumens: 22000,
      defaultHeight: 6.5,
      beamKind: 'counterbeam',
      defaultTiltDeg: 25,
      manufacturer: '示例光电',
      model: 'CB-250',
    },
  ];
}

export function seedConditions(): ExteriorCondition[] {
  return [
    {
      id: 'cond-sun-noon',
      name: '晴天正午',
      season: 'summer',
      time: '12:00',
      sunAltitude: 70,
      sunAzimuth: 180,
      sunIlluminance: 100000,
      skyLuminance: 8000,
      mountainLuminance: 3000,
      roadLuminance: 4000,
      ambientIlluminance: 90000,
    },
    {
      id: 'cond-overcast',
      name: '阴天',
      season: 'spring',
      time: '10:00',
      sunAltitude: 25,
      sunAzimuth: 150,
      sunIlluminance: 0,
      skyLuminance: 2000,
      mountainLuminance: 800,
      roadLuminance: 900,
      ambientIlluminance: 25000,
    },
    {
      id: 'cond-sunset-backlit',
      name: '傍晚逆光',
      season: 'autumn',
      time: '17:40',
      sunAltitude: 8,
      sunAzimuth: 135,
      sunIlluminance: 30000,
      skyLuminance: 600,
      mountainLuminance: 250,
      roadLuminance: 300,
      ambientIlluminance: 8000,
    },
    {
      id: 'cond-night',
      name: '夜间',
      season: 'winter',
      time: '22:00',
      sunAltitude: -18,
      sunAzimuth: 0,
      sunIlluminance: 0,
      skyLuminance: 0.3,
      mountainLuminance: 0.1,
      roadLuminance: 1,
      ambientIlluminance: 2,
    },
  ];
}

export function seedTunnel(): Tunnel {
  return {
    id: 'tun-qingshan',
    name: '青山岭一号隧道',
    chainage: 'K12+350 ~ K13+550',
    portalAzimuth: 135,
    length: 1200,
    gradient: -1.8,
    width: 10.5,
    height: 7.2,
    pavementId: 'mat-asphalt-r3',
    wallId: 'mat-wall-tile',
    designSpeed: 80,
    stoppingDistance: 110,
    exteriorIds: ['cond-sun-noon', 'cond-overcast', 'cond-sunset-backlit', 'cond-night'],
    note: '山区高速新建隧道, 东南向洞口, 入口追尾多发',
  };
}

export function seedSchemes(): LightingScheme[] {
  const now = Date.now();
  // 方案 A: 传统对称布灯 (入口 4m 间距 -> 5.56Hz 落入闪烁带, 用于演示报警)
  const schemeA: LightingScheme = {
    id: 'sch-symmetric',
    name: '方案A · 对称布灯 (SYM)',
    tunnelId: 'tun-qingshan',
    updatedAt: now,
    segments: [
      {
        id: 'a-th', kind: 'threshold', name: '入口段 TH', start: 0, length: 110,
        luminaireId: 'lum-sym-150', spacing: 1.3, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 0, dimLevel: 1,
      },
      {
        id: 'a-tr1', kind: 'transition', name: '过渡段 TR1', start: 110, length: 120,
        luminaireId: 'lum-sym-150', spacing: 3, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 0, dimLevel: 0.7,
      },
      {
        id: 'a-tr2', kind: 'transition', name: '过渡段 TR2', start: 230, length: 120,
        luminaireId: 'lum-sym-150', spacing: 6.5, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 0, dimLevel: 0.5,
      },
      {
        id: 'a-in', kind: 'intermediate', name: '中间段 IN', start: 350, length: 790,
        luminaireId: 'lum-sym-150', spacing: 10, mountingHeight: 6.5, lateralOffset: 0,
        rows: 1, tiltDeg: 0, dimLevel: 0.3,
      },
      {
        id: 'a-ex', kind: 'exit', name: '出口段 EX', start: 1140, length: 60,
        luminaireId: 'lum-sym-150', spacing: 6.5, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 0, dimLevel: 0.7,
      },
    ],
  };
  // 方案 B: 逆光布灯, 更疏更省, 间距全部避开 4~11Hz 闪烁带
  const schemeB: LightingScheme = {
    id: 'sch-counterbeam',
    name: '方案B · 逆光布灯 (CB)',
    tunnelId: 'tun-qingshan',
    updatedAt: now,
    segments: [
      {
        id: 'b-th', kind: 'threshold', name: '入口段 TH', start: 0, length: 110,
        luminaireId: 'lum-cb-250', spacing: 2.3, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 25, dimLevel: 1,
      },
      {
        id: 'b-tr1', kind: 'transition', name: '过渡段 TR1', start: 110, length: 120,
        luminaireId: 'lum-cb-250', spacing: 6.5, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 25, dimLevel: 0.5,
      },
      {
        id: 'b-tr2', kind: 'transition', name: '过渡段 TR2', start: 230, length: 120,
        luminaireId: 'lum-cb-250', spacing: 14, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 25, dimLevel: 0.5,
      },
      {
        id: 'b-in', kind: 'intermediate', name: '中间段 IN', start: 350, length: 790,
        luminaireId: 'lum-sym-150', spacing: 12, mountingHeight: 6.5, lateralOffset: 0,
        rows: 1, tiltDeg: 0, dimLevel: 0.3,
      },
      {
        id: 'b-ex', kind: 'exit', name: '出口段 EX', start: 1140, length: 60,
        luminaireId: 'lum-cb-250', spacing: 12, mountingHeight: 6.5, lateralOffset: 4.2,
        rows: 2, tiltDeg: 25, dimLevel: 0.5,
      },
    ],
  };
  return [schemeA, schemeB];
}
