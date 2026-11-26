// 配光数据: IES 解析 / 程序生成 / 光强插值 / 光通量积分
import type { Photometry } from './types.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** 双线性插值查光强 (cd), C 角自动循环 */
export function lookupCandela(p: Photometry, cDeg: number, gammaDeg: number): number {
  const gamma = clamp(gammaDeg, p.verticalAngles[0], p.verticalAngles[p.verticalAngles.length - 1]);
  let c = ((cDeg % 360) + 360) % 360;
  const hs = p.horizontalAngles;
  const cyclic = hs.length > 1 && Math.abs(hs[hs.length - 1] - hs[0]) >= 359.999;

  let i0 = bisect(hs, c);
  let i1 = i0 + 1;
  let c0 = hs[i0];
  let c1 = i1 < hs.length ? hs[i1] : hs[i0] + 360;
  if (!cyclic && i1 >= hs.length) {
    i1 = hs.length - 1;
    c1 = hs[i1];
    c = c0;
  }
  if (cyclic && i1 >= hs.length) {
    i1 = 0;
    c1 = hs[0] + 360;
  }
  const fc = c1 === c0 ? 0 : (c - c0) / (c1 - c0);

  const vs = p.verticalAngles;
  const j0 = bisect(vs, gamma);
  const j1 = Math.min(j0 + 1, vs.length - 1);
  const fv = vs[j1] === vs[j0] ? 0 : (gamma - vs[j0]) / (vs[j1] - vs[j0]);

  const a = p.candela[i0][j0] * (1 - fv) + p.candela[i0][j1] * fv;
  const b = p.candela[i1][j0] * (1 - fv) + p.candela[i1][j1] * fv;
  return a * (1 - fc) + b * fc;
}

function bisect(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  if (v <= arr[0]) return 0;
  if (v >= arr[hi]) return Math.max(0, hi - 1);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v && v < arr[mid + 1]) return mid;
    if (v < arr[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 数值积分总光通量 Φ = ∫∫ I(γ,C) sinγ dγ dC
 *  注意 horizontalAngles 含 0 和 360 时末行是首行的循环副本, 不重复积分 */
export function integrateFlux(p: Photometry): number {
  let flux = 0;
  const hs = p.horizontalAngles;
  const vs = p.verticalAngles;
  for (let i = 0; i < hs.length; i++) {
    const isCyclicDup = i === hs.length - 1 && hs.length > 1 && Math.abs(hs[i] - hs[0]) >= 359.999;
    if (isCyclicDup) break;
    const c0 = hs[i] * D2R;
    const c1 = (i + 1 < hs.length ? hs[i + 1] : hs[i] + 360) * D2R;
    for (let j = 0; j < vs.length - 1; j++) {
      const g0 = vs[j] * D2R;
      const g1 = vs[j + 1] * D2R;
      const I0 = p.candela[i][j];
      const I1 = p.candela[i][j + 1];
      // ∫ sinγ dγ 在区间上的解析值, I 取梯形均值
      const sinInt = Math.cos(g0) - Math.cos(g1);
      const Iavg = 0.5 * (I0 + I1);
      flux += Iavg * (c1 - c0) * sinInt;
    }
  }
  return flux;
}

/**
 * 生成对称配光 (余弦幂分布): I(γ)=I0 cos^n γ, γ<=90°
 * 解析通量 Φ = 2π I0/(n+1), 据此反解 I0 使总通量等于 targetLumens
 */
export function makeSymmetricPhotometry(id: string, name: string, targetLumens: number, n: number): Photometry {
  const vertical: number[] = [];
  const horizontal = [0, 45, 90, 135, 180, 225, 270, 315, 360];
  for (let g = 0; g <= 90; g += 2.5) vertical.push(g);
  vertical.push(90);
  const I0 = (targetLumens * (n + 1)) / (2 * Math.PI);
  const candela: number[][] = [];
  for (let h = 0; h < horizontal.length; h++) {
    const row: number[] = [];
    for (const g of vertical) {
      const v = g <= 90 ? I0 * Math.cos(g * D2R) ** n : 0;
      row.push(v);
    }
    candela.push(row);
  }
  const p: Photometry = {
    id,
    name,
    source: 'synthetic',
    verticalAngles: vertical,
    horizontalAngles: horizontal,
    candela,
    totalLumens: 0,
  };
  p.totalLumens = integrateFlux(p);
  return p;
}

/**
 * 生成逆光配光: 光束轴向行车反方向倾斜 tiltDeg 的余弦幂分布,
 * 叠加 15% 宽散分量保证顺光侧仍有基础光。
 */
export function makeCounterbeamPhotometry(
  id: string,
  name: string,
  targetLumens: number,
  n: number,
  tiltDeg: number,
): Photometry {
  const vertical: number[] = [];
  const horizontal = [];
  for (let c = 0; c <= 360; c += 15) horizontal.push(c);
  for (let g = 0; g <= 180; g += 2.5) vertical.push(g);
  // 先归一化生成, 再缩放到目标通量
  const axis = vecNorm([-Math.sin(tiltDeg * D2R), 0, -Math.cos(tiltDeg * D2R)]);
  const candela: number[][] = [];
  for (const c of horizontal) {
    const row: number[] = [];
    for (const g of vertical) {
      const d = dirFromCG(c * D2R, g * D2R);
      const cosA = clamp(dot(d, axis), 0, 1);
      const main = cosA ** n; // 截止在 90° 外
      const spill = 0.15 * Math.max(0, -d[2]) ** 2; // 向下宽散
      row.push(main + spill);
    }
    candela.push(row);
  }
  const proto: Photometry = {
    id,
    name,
    source: 'synthetic',
    verticalAngles: vertical,
    horizontalAngles: horizontal,
    candela,
    totalLumens: 0,
  };
  const rawFlux = integrateFlux(proto);
  const scale = targetLumens / rawFlux;
  for (const row of proto.candela) for (let i = 0; i < row.length; i++) row[i] *= scale;
  proto.totalLumens = integrateFlux(proto);
  return proto;
}

/** C 角(绕灯轴方位, C=0 指向行车反方向 -x)与 gamma(与向下轴夹角) -> 单位方向 */
export function dirFromCG(c: number, gamma: number): [number, number, number] {
  const sg = Math.sin(gamma);
  // gamma=0 指向 -z; C=0 偏向 -x (逆光侧)
  const x = -sg * Math.cos(c);
  const y = sg * Math.sin(c);
  const z = -Math.cos(gamma);
  return [x, y, z];
}

export function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vecNorm(a: number[]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * 解析 IES LM-63-1995/2002 关键字段 (TILT=NONE 常见格式)。
 * 支持 candela 乘系数、换行/逗号空白分隔。
 */
export function parseIes(text: string): Photometry {
  const raw = text.replace(/\r/g, '');
  const lines = raw.split('\n');
  let idx = 0;
  let tiltLine = '';
  while (idx < lines.length) {
    const t = lines[idx].trim();
    idx++;
    if (t.startsWith('TILT=')) {
      tiltLine = t;
      break;
    }
  }
  if (!tiltLine) throw new Error('IES 解析失败: 未找到 TILT 行');
  if (tiltLine.toUpperCase() !== 'TILT=NONE') {
    throw new Error('仅支持 TILT=NONE 格式');
  }
  const nums: number[] = [];
  const pushTokens = (s: string) => {
    for (const tok of s.split(/[\s,]+/)) {
      if (tok !== '' && !Number.isNaN(Number(tok))) nums.push(Number(tok));
    }
  };
  // 标签行之后全部数值化 (跳过可能残留的关键字行)
  for (; idx < lines.length; idx++) {
    const t = lines[idx].trim();
    if (t === '' || t.startsWith('[') || /^[A-Za-z]/.test(t)) continue;
    pushTokens(t);
  }
  let k = 0;
  const nLamps = nums[k++];
  const lumensPerLamp = nums[k++];
  const multiplier = nums[k++];
  const nVertical = nums[k++];
  const nHorizontal = nums[k++];
  const photometricType = nums[k++]; // 1=英尺坎德拉 2=米
  const units = nums[k++];
  void nLamps; void lumensPerLamp; void photometricType; void units;
  k += 3; // 宽长高
  k += 2; // 镇流器系数、预留
  k++; // 输入功率
  const verticalAngles = nums.slice(k, k + nVertical);
  k += nVertical;
  const horizontalAngles = nums.slice(k, k + nHorizontal);
  k += nHorizontal;
  const candela: number[][] = [];
  for (let h = 0; h < nHorizontal; h++) {
    const row = nums.slice(k, k + nVertical).map((v) => v * multiplier);
    k += nVertical;
    candela.push(row);
  }
  const p: Photometry = {
    id: `ies-${Date.now()}-${Math.floor(performanceId())}`,
    name: 'IES 导入灯具',
    source: 'ies-import',
    verticalAngles,
    horizontalAngles,
    candela,
    totalLumens: 0,
  };
  p.totalLumens = integrateFlux(p);
  return p;
}

// 测试环境无 performance?.now 时的兜底
function performanceId(): number {
  if (typeof performance !== 'undefined' && performance.now) return performance.now();
  return Math.floor(Math.random() * 1e6);
}

export { D2R, R2D };
