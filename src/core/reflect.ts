// 路面/墙面反射模型
// 路面: CIE 140 简化亮度系数 r(β,γ)=q(β,γ)·cos³γ, q0 平均亮度系数 + S1 镜面 lobe
// 墙面: 朗伯体 L = ρ/π · E
import type { MaterialDef } from './types.js';
import { D2R } from './photometry.js';

/**
 * 路面亮度系数 q(β,γ) (sr^-1)
 * @param q0     平均亮度系数
 * @param s1     镜面系数
 * @param betaRad 入射面与观察面水平夹角
 * @param gammaRad 光线与竖直向下轴夹角 (入射角)
 */
export function pavementQ(q0: number, s1: number, betaRad: number, gammaRad: number): number {
  // CIE 140 R 表解析重建:
  // r(β,γ)=q0·cos³γ·[1 + A·(S1/1.1)·exp(-β²/2σ²)·sin²γ], 正下方 γ=0 时 q 归一到 q0
  // 标定: R3 在 β=0,γ=60° 处 r≈0.22; σ=20° 匹配 R 表宽钝镜面峰, 保证均匀度物理合理
  const A = 8;
  const sigma = 20 * D2R;
  const angular = Math.exp(-(betaRad * betaRad) / (2 * sigma * sigma)) * Math.pow(Math.sin(gammaRad), 2);
  return q0 * (1 + A * (s1 / 1.1) * angular);
}

/** 简化亮度系数 r = q·cos³γ (sr^-1) */
export function reducedR(mat: MaterialDef, betaRad: number, gammaRad: number): number {
  const q = pavementQ(mat.q0, mat.s1, betaRad, gammaRad);
  return q * Math.pow(Math.cos(gammaRad), 3);
}

export function wallLuminance(mat: MaterialDef, ev: number): number {
  return (mat.rho / Math.PI) * ev;
}

/**
 * 单点路面亮度 (cd/m²), 观察者位于车行方向前方、眼高 1.5 m。
 * 对每盏灯: L = I·r / h²  (r 为实际 sr^-1)
 * @param pointX 路面点
 * @param observerX 观察者纵向位置 (应在 pointX 之后, 即 observerX < pointX)
 */
export interface LampContrib {
  lx: number;
  ly: number;
  lz: number;
  /** 该灯在该方向上的光强 cd (已含调光/缩放) */
  intensity: number;
}

export function roadPointLuminance(
  mat: MaterialDef,
  px: number,
  py: number,
  observerX: number,
  eyeHeight: number,
  lamps: LampContrib[],
): number {
  let L = 0;
  // 观察方向水平投影 (点 -> 观察者)
  const obsDx = observerX - px;
  const obsDy = -py;
  const obsLen = Math.hypot(obsDx, obsDy) || 1;
  const obsUx = obsDx / obsLen;
  const obsUy = obsDy / obsLen;
  for (const lamp of lamps) {
    const dx = lamp.lx - px;
    const dy = lamp.ly - py;
    const dz = lamp.lz; // 路面 z=0
    const d2 = dx * dx + dy * dy + dz * dz;
    const d = Math.sqrt(d2);
    const cosGamma = lamp.lz / d;
    const gamma = Math.acos(Math.min(1, Math.max(0, cosGamma)));
    // β: 两竖直平面的水平夹角
    const hLen = Math.hypot(dx, dy) || 1;
    const srcUx = dx / hLen;
    const srcUy = dy / hLen;
    const cosBeta = Math.min(1, Math.max(-1, srcUx * obsUx + srcUy * obsUy));
    const beta = Math.acos(cosBeta);
    const r = reducedR(mat, beta, gamma);
    L += (lamp.intensity * r) / (lamp.lz * lamp.lz);
  }
  void eyeHeight;
  return L;
}

/** 单点水平照度 lux: E = I·cosγ/d² */
export function horizontalIlluminance(px: number, py: number, lamps: LampContrib[]): number {
  let E = 0;
  for (const lamp of lamps) {
    const dx = lamp.lx - px;
    const dy = lamp.ly - py;
    const dz = lamp.lz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const d = Math.sqrt(d2);
    const cosGamma = dz / d;
    if (cosGamma <= 0) continue;
    E += (lamp.intensity * cosGamma) / d2;
  }
  return E;
}

/** 墙面点垂直照度 lux, 墙法向 n (水平单位向量, 指向洞内) */
export function verticalIlluminance(
  px: number,
  pz: number,
  side: number,
  tunnelWidth: number,
  lamps: LampContrib[],
): number {
  const wy = side * tunnelWidth / 2;
  const nx = 0;
  const ny = -side; // 墙面法线指向隧道中心线
  let E = 0;
  for (const lamp of lamps) {
    const dx = lamp.lx - px;
    const dy = lamp.ly - wy;
    const dz = lamp.lz - pz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const d = Math.sqrt(d2);
    const cosInc = (dx * nx + dy * ny + dz * 0) / d;
    if (cosInc <= 0) continue;
    E += (lamp.intensity * cosInc) / d2;
  }
  return E;
}
