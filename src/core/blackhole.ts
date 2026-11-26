// 黑洞效应量化: 20° 视场等效光幕亮度 L20、眩光光幕 Lv、入口段 k 系数校核
import type { BlackHoleResult, ExteriorCondition, Tunnel } from './types.js';
import { D2R } from './photometry.js';

/** JTG/T D70/2-01-2014 入口段亮度系数 k (按设计车速插值) */
export function kFactor(speedKmh: number): number {
  const table: Array<[number, number]> = [
    [40, 0.020],
    [60, 0.024],
    [80, 0.028],
    [100, 0.032],
    [120, 0.035],
  ];
  if (speedKmh <= table[0][0]) return table[0][1];
  for (let i = 0; i < table.length - 1; i++) {
    const [s0, k0] = table[i];
    const [s1, k1] = table[i + 1];
    if (speedKmh <= s1) {
      return k0 + ((k1 - k0) * (speedKmh - s0)) / (s1 - s0);
    }
  }
  return table[table.length - 1][1];
}

export interface FieldSample {
  fractions: { sky: number; mountain: number; road: number; portal: number };
  l20: number;
  lv: number;
}

/**
 * 对驾驶员 20° 视场做确定性方向采样, 与洞口几何求交, 得到背景面积加权亮度。
 * 坐标系: x 沿行车方向(洞口 x=0), y 横向, z 竖直, 驾驶员位于 xD<0。
 */
export function sampleField20(
  tunnel: Tunnel,
  driverX: number,
  cond: ExteriorCondition,
  portalInteriorL: number,
  samples = 48,
): FieldSample {
  const eyeH = 1.5;
  const halfAngle = 10 * D2R;
  // 山体天际线仰角 (20° 视场内上半部分主要为天空)
  const skyline = 5 * D2R;
  const counts = { sky: 0, mountain: 0, road: 0, portal: 0 };
  let total = 0;
  let l20 = 0;
  for (let i = 0; i < samples; i++) {
    const ay = -halfAngle + ((2 * halfAngle) * (i + 0.5)) / samples;
    for (let j = 0; j < samples; j++) {
      const az = -halfAngle + ((2 * halfAngle) * (j + 0.5)) / samples;
      if (ay * ay + az * az > halfAngle * halfAngle) continue;
      // 方向: 前向 +x, yaw=ay, pitch=az
      const dy = Math.tan(ay);
      const dz = Math.tan(az);
      const dir = norm([1, dy, dz]);
      total++;
      let kind: keyof typeof counts;
      let L: number;
      // 与洞口平面 x=0 相交
      const tPortal = -driverX / dir[0];
      const yAt = dir[1] * tPortal;
      const zAt = eyeH + dir[2] * tPortal;
      // 与地面 z=0 相交
      const tGround = dir[2] < 0 ? eyeH / -dir[2] : Infinity;
      if (tGround < tPortal) {
        kind = 'road';
        L = cond.roadLuminance;
      } else if (Math.abs(yAt) <= tunnel.width / 2 && zAt >= 0 && zAt <= tunnel.height) {
        kind = 'portal';
        L = portalInteriorL;
      } else if (az > skyline) {
        kind = 'sky';
        L = cond.skyLuminance;
      } else {
        kind = 'mountain';
        L = cond.mountainLuminance;
      }
      counts[kind]++;
      l20 += L;
    }
  }
  const fractions = {
    sky: counts.sky / total,
    mountain: counts.mountain / total,
    road: counts.road / total,
    portal: counts.portal / total,
  };
  l20 /= total;

  // 直射阳光眩光光幕: 太阳进入 20° 视场时按 CIE 失能眩光公式 Lv=10E/θ²
  let lv = 0;
  if (cond.sunIlluminance > 0) {
    const sunEl = cond.sunAltitude * D2R;
    const relAz = ((cond.sunAzimuth - tunnel.portalAzimuth + 540) % 360 - 180) * D2R;
    const theta = Math.acos(Math.min(1, Math.max(-1, Math.sin(sunEl) * Math.cos(relAz))));
    const thetaDeg = theta / D2R;
    if (thetaDeg < 10 && thetaDeg > 0.5) {
      const eyeE = cond.sunIlluminance * Math.cos(theta);
      lv = (10 * eyeE) / (thetaDeg * thetaDeg);
      // 光幕亮度量级收敛: 强直射下不超过天空亮度的 2 倍
      lv = Math.min(lv, cond.skyLuminance * 2);
    }
  }
  return { fractions, l20, lv };
}

export function evaluateBlackHole(
  tunnel: Tunnel,
  driverX: number,
  cond: ExteriorCondition,
  actualThresholdL: number,
): BlackHoleResult {
  const f = sampleField20(tunnel, driverX, cond, Math.max(actualThresholdL, 0.5));
  const leq = f.l20 + f.lv;
  const k = kFactor(tunnel.designSpeed);
  const requiredLth = k * leq;
  const ratio = requiredLth > 0 ? actualThresholdL / requiredLth : 1;
  return {
    driverX,
    l20: f.l20,
    lv: f.lv,
    leq,
    requiredLth,
    actualLth: actualThresholdL,
    ratio,
    pass: ratio >= 1,
    fractions: f.fractions,
  };
}

function norm(a: number[]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
