// 布灯展开 + 逐点照度/亮度计算引擎 (CPU 参考实现, GPU shader 复用同一公式)
import type {
  LampInstance,
  LightingScheme,
  Luminaire,
  MaterialDef,
  Photometry,
  RoadPoint,
  SegmentConfig,
  SegmentResult,
  Tunnel,
  WallPoint,
  ComputeResult,
} from './types.js';
import { D2R, lookupCandela } from './photometry.js';import { horizontalIlluminance, roadPointLuminance, verticalIlluminance, wallLuminance, type LampContrib } from './reflect.js';

export interface EngineOptions {
  /** 纵向网格步长 m */
  dx?: number;
  /** 横向网格步长 m */
  dy?: number;
  /** 单灯计算截断距离 m */
  cutoff?: number;
  /** 驾驶员眼高 m */
  eyeHeight?: number;
  /** 洞外路面亮度 cd/m², >0 时加入洞口日光渗透 */
  exteriorRoadL?: number;
  /** 日光穿透特征长度 m */
  daylightPenetration?: number;
}

export function expandLamps(
  scheme: LightingScheme,
  luminaires: Map<string, Luminaire>,
  photos: Map<string, Photometry>,
  gradientPct = 0,
): LampInstance[] {
  const lamps: LampInstance[] = [];
  for (const seg of scheme.segments) {
    const lum = luminaires.get(seg.luminaireId);
    if (!lum) continue;
    const photo = photos.get(lum.photometryId);
    if (!photo) continue;
    const fluxScale = (lum.ratedLumens / photo.totalLumens) * seg.dimLevel;
    const end = seg.start + seg.length;
    for (let x = seg.start + seg.spacing / 2; x < end - 1e-6; x += seg.spacing) {
      const roadZ = (gradientPct / 100) * x;
      const ys = seg.rows === 2 ? [-seg.lateralOffset, seg.lateralOffset] : [seg.lateralOffset];
      for (const y of ys) {
        lamps.push({
          x,
          y,
          z: roadZ + seg.mountingHeight,
          tiltDeg: seg.tiltDeg,
          fluxScale,
          luminaireId: seg.luminaireId,
          photometryId: lum.photometryId,
          powerW: lum.powerW,
          segmentId: seg.id,
        });
      }
    }
  }
  return lamps.sort((a, b) => a.x - b.x);
}

/** 计算灯 -> 点方向在灯具局部坐标系中的 C/γ, 返回调光后光强 cd
 *  约定: γ=0 为灯轴正下方, C=0 指向行车反方向(-x), 与 photometry.dirFromCG 一致 */
export function lampIntensity(lamp: LampInstance, px: number, py: number, pz: number, photo: Photometry): number {
  const t = lamp.tiltDeg * D2R;
  // 灯具局部基 (绕 y 轴倾斜 t, 正偏角=逆光=-x): C=0 -> -x, C=90 -> +y, γ=0 -> 下方
  const ux: [number, number, number] = [-Math.cos(t), 0, Math.sin(t)];
  const uy: [number, number, number] = [0, 1, 0];
  const uz: [number, number, number] = [-Math.sin(t), 0, -Math.cos(t)];
  let dx = px - lamp.x;
  let dy = py - lamp.y;
  let dz = pz - lamp.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  const cosGamma = dx * uz[0] + dy * uz[1] + dz * uz[2];
  const gamma = Math.acos(Math.min(1, Math.max(-1, cosGamma))) / D2R;
  const hx = dx * ux[0] + dy * ux[1] + dz * ux[2];
  const hy = dx * uy[0] + dy * uy[1] + dz * uy[2];
  // C=0 对应 -ux: 方向在局部水平面投影 (-hx,-hy)
  const c = ((Math.atan2(-hy, -hx) / D2R) + 360) % 360;
  return lookupCandela(photo, c, gamma) * lamp.fluxScale;
}

export function flickerFrequency(spacing: number, speedKmh: number): number {
  const v = speedKmh / 3.6;
  return spacing > 0 ? v / spacing : 0;
}

export function isFlickerAlarm(hz: number, segmentLength = Infinity, speedKmh = 80): boolean {
  if (hz < 4 || hz > 11) return false;
  // CIE 88: 持续时间不足 0.3s 的区段闪烁可忽略
  const duration = segmentLength / (speedKmh / 3.6);
  return duration >= 0.3;
}

export function computeLighting(
  tunnel: Tunnel,
  scheme: LightingScheme,
  luminaires: Map<string, Luminaire>,
  photos: Map<string, Photometry>,
  pavement: MaterialDef,
  wall: MaterialDef,
  opts: EngineOptions = {},
): ComputeResult {
  const dx = opts.dx ?? 1;
  const dy = opts.dy ?? tunnel.width / 8;
  const cutoff = opts.cutoff ?? 30;
  const eyeHeight = opts.eyeHeight ?? 1.5;
  const daylightPen = opts.daylightPenetration ?? 28;
  const extRoadL = opts.exteriorRoadL ?? 0;

  const lamps = expandLamps(scheme, luminaires, photos, tunnel.gradient);
  const segById = new Map<string, SegmentConfig>();
  for (const s of scheme.segments) segById.set(s.id, s);

  const xMin = Math.min(...scheme.segments.map((s) => s.start));
  const xMax = Math.max(...scheme.segments.map((s) => s.start + s.length));
  // 计算域向外延伸一个截断距离, 消除末排灯的边界伪影 (统计仍只在段范围内)
  const xMaxGrid = xMax + cutoff;

  // ---- 路面网格 ----
  const xs: number[] = [];
  for (let x = xMin; x <= xMaxGrid + 1e-9; x += dx) xs.push(Number(x.toFixed(3)));
  const ys: number[] = [];
  for (let y = -tunnel.width / 2 + dy / 2; y < tunnel.width / 2; y += dy) ys.push(Number(y.toFixed(3)));
  const nx = xs.length;
  const ny = ys.length;

  const road: RoadPoint[] = [];
  const roadLgrid: number[][] = [];
  for (let i = 0; i < nx; i++) {
    roadLgrid.push(new Array(ny).fill(0));
    for (let j = 0; j < ny; j++) {
      const px = xs[i];
      const py = ys[j];
      const pz = (tunnel.gradient / 100) * px;
      const near = lamps.filter((lp) => Math.abs(lp.x - px) <= cutoff);
      const contribs: LampContrib[] = near.map((lp) => ({
        lx: lp.x,
        ly: lp.y,
        lz: lp.z - pz,
        intensity: lampIntensity(lp, px, py, pz, photos.get(lp.photometryId)!),
      }));
      const E0 = horizontalIlluminance(px, py, contribs);
      // 规范观察几何: 眼高 1.5m、俯视角 1° -> 观察距离 ≈86m (路面亮度为观察者视角量)
      const observerX = px - eyeHeight / Math.tan(1 * D2R);
      const L0 = roadPointLuminance(pavement, px, py, observerX, eyeHeight, contribs);
      // 洞口日光渗透: 线性过渡到一个截断距离后指数衰减 (单列, 不混入洞内分段统计)
      let daylightL = 0;
      if (extRoadL > 0 && px > 0) {
        daylightL = extRoadL * Math.exp(-px / daylightPen);
      } else if (px <= 0 && extRoadL > 0) {
        daylightL = extRoadL;
      }
      roadLgrid[i][j] = L0;
      road.push({ x: px, y: py, E: E0 + daylightL / pavement.q0, L: L0, daylightL });
    }
  }

  // ---- 墙面 ----
  const walls: WallPoint[] = [];
  const wallHeights = [0.5, 1.0, 1.5, 2.0, 2.5].filter((h) => h < tunnel.height);
  for (let i = 0; i < nx; i += Math.max(1, Math.round(2 / dx))) {
    const px = xs[i];
    for (const side of [-1, 1] as const) {
      for (const hz of wallHeights) {
        const pz = (tunnel.gradient / 100) * px + hz;
        const near = lamps.filter((lp) => Math.abs(lp.x - px) <= cutoff);
        const contribs: LampContrib[] = near.map((lp) => ({
          lx: lp.x,
          ly: lp.y,
          lz: lp.z,
          intensity: lampIntensity(lp, px, side * tunnel.width / 2, pz, photos.get(lp.photometryId)!),
        }));
        const E = verticalIlluminance(px, pz, side, tunnel.width, contribs);
        walls.push({ x: px, z: hz, side, E, L: wallLuminance(wall, E) });
      }
    }
  }

  // ---- 分段统计 ----
  const results: SegmentResult[] = [];
  let totalPower = 0;
  for (const seg of scheme.segments) {
    const inSeg = road.filter((p) => p.x >= seg.start - 1e-9 && p.x < seg.start + seg.length - 1e-9);
    if (!inSeg.length) continue;
    const Ls = inSeg.map((p) => p.L);
    const Es = inSeg.map((p) => p.E);
    const avgL = Ls.reduce((a, b) => a + b, 0) / Ls.length;
    const maxL = Math.max(...Ls);
    const minL = Math.min(...Ls);
    // 纵向: 车道中心线列 (y 最接近 0)
    const jc = Math.round((ny - 1) / 2);
    const centerLs = xs
      .map((x, i) => ({ x, L: roadLgrid[i][jc] }))
      .filter((p) => p.x >= seg.start - 1e-9 && p.x < seg.start + seg.length - 1e-9)
      .map((p) => p.L);
    const ul = centerLs.length ? Math.min(...centerLs) / Math.max(...centerLs) : 0;
    const lampCount = lamps.filter((l) => l.segmentId === seg.id).length;
    const powerW = lampCount * (luminaires.get(seg.luminaireId)?.powerW ?? 0) * seg.dimLevel;
    totalPower += powerW;
    const wallSeg = walls.filter((w) => w.x >= seg.start - 1e-9 && w.x < seg.start + seg.length - 1e-9);
    const wallAvgL = wallSeg.length ? wallSeg.reduce((a, b) => a + b.L, 0) / wallSeg.length : 0;
    const hz = flickerFrequency(seg.spacing, tunnel.designSpeed);
    results.push({
      segmentId: seg.id,
      kind: seg.kind,
      avgL,
      maxL,
      minL,
      u0: maxL > 0 ? minL / maxL : 0,
      ul,
      avgE: Es.reduce((a, b) => a + b, 0) / Es.length,
      wallAvgL,
      lampCount,
      powerW,
      energyKwhPerDay: (powerW * 24) / 1000,
      flickerHz: hz,
      flickerAlarm: isFlickerAlarm(hz, seg.length, tunnel.designSpeed),
    });
  }

  return {
    road,
    walls,
    segments: results,
    nx,
    ny,
    totalPowerW: totalPower,
    totalEnergyKwhPerDay: (totalPower * 24) / 1000,
  };
}
