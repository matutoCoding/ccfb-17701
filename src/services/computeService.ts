// 计算服务: 优先 WebGPU compute, 失败/不可用回退 CPU 参考引擎
import type {
  ComputeResult, ExteriorCondition, LightingScheme, Luminaire, MaterialDef,
  Photometry, Tunnel, WallPoint,
} from '../core/types.js';
import { computeLighting, expandLamps } from '../core/engine.js';
import { verticalIlluminance, wallLuminance } from '../core/reflect.js';
import { lampIntensity } from '../core/engine.js';
import type { LampContrib } from '../core/reflect.js';
import { GpuLightingCompute, assembleResult, type GpuComputeInput } from '../webgpu/gpuCompute.js';
import { evaluateBlackHole } from '../core/blackhole.js';
import { applyAutoDim } from '../core/adaptation.js';

export interface ComputeOptions {
  dx?: number;
  dy?: number;
  cutoff?: number;
  condition?: ExteriorCondition;
}

let gpu: GpuLightingCompute | null | undefined;

export async function initGpuCompute(): Promise<boolean> {
  if (gpu !== undefined) return gpu !== null;
  gpu = await GpuLightingCompute.create();
  return gpu !== null;
}

export function computeWallPoints(
  tunnel: Tunnel,
  scheme: LightingScheme,
  luminaires: Map<string, Luminaire>,
  photos: Map<string, Photometry>,
  wall: MaterialDef,
  xs: number[],
  cutoff: number,
): WallPoint[] {
  const lamps = expandLamps(scheme, luminaires, photos, tunnel.gradient);
  const out: WallPoint[] = [];
  const heights = [0.5, 1.0, 1.5, 2.0, 2.5].filter((h) => h < tunnel.height);
  for (const px of xs) {
    for (const side of [-1, 1] as const) {
      for (const hz0 of heights) {
        const pz = (tunnel.gradient / 100) * px + hz0;
        const near = lamps.filter((lp) => Math.abs(lp.x - px) <= cutoff);
        const contribs: LampContrib[] = near.map((lp) => ({
          lx: lp.x,
          ly: lp.y,
          lz: lp.z,
          intensity: lampIntensity(lp, px, side * tunnel.width / 2, pz, photos.get(lp.photometryId)!),
        }));
        const E = verticalIlluminance(px, pz, side, tunnel.width, contribs);
        out.push({ x: px, z: hz0, side, E, L: wallLuminance(wall, E) });
      }
    }
  }
  return out;
}

export async function runCompute(
  tunnel: Tunnel,
  scheme: LightingScheme,
  luminaires: Map<string, Luminaire>,
  photos: Map<string, Photometry>,
  pavement: MaterialDef,
  wall: MaterialDef,
  opts: ComputeOptions = {},
  backend: 'gpu' | 'cpu' = 'cpu',
): Promise<ComputeResult> {
  const dx = opts.dx ?? 1;
  const dy = opts.dy ?? tunnel.width / 8;
  const cutoff = opts.cutoff ?? 30;
  const exteriorRoadL = opts.condition?.roadLuminance ?? 0;

  if (backend === 'gpu') {
    const ok = await initGpuCompute();
    if (ok && gpu) {
      try {
        const lamps = expandLamps(scheme, luminaires, photos, tunnel.gradient);
        const xMin = Math.min(...scheme.segments.map((s) => s.start));
        const xMax = Math.max(...scheme.segments.map((s) => s.start + s.length));
        const input: GpuComputeInput = {
          tunnel, lamps, photos: [...photos.values()], pavement, wall,
          xMin, xMax, dx, dy, cutoff, exteriorRoadL, daylightPen: 28,
        };
        const { E, L, day, nx, ny } = await gpu.computeRoad(input);
        const wallXs: number[] = [];
        for (let x = xMin; x <= xMax; x += 2) wallXs.push(x);
        const walls = computeWallPoints(tunnel, scheme, luminaires, photos, wall, wallXs, cutoff);
        const lumPower = new Map([...luminaires].map(([id, l]) => [id, { powerW: l.powerW }]));
        const res = assembleResult(E, L, day, nx, ny, input, scheme.segments, walls, lumPower);
        return res;
      } catch (err) {
        console.warn('GPU 计算失败, 回退 CPU:', err);
      }
    }
  }

  return computeLighting(tunnel, scheme, luminaires, photos, pavement, wall, {
    dx, dy, cutoff, exteriorRoadL, daylightPenetration: 28,
  });
}

/** 满档(所有段 dim=1)计算一次, 供自动调光选档 */
export function fullPowerScheme(scheme: LightingScheme): LightingScheme {
  return {
    ...scheme,
    segments: scheme.segments.map((s) => ({ ...s, dimLevel: 1 })),
  };
}

export function autoDimForCondition(
  tunnel: Tunnel,
  scheme: LightingScheme,
  cond: ExteriorCondition,
  luminaires: Map<string, Luminaire>,
  photos: Map<string, Photometry>,
  pavement: MaterialDef,
  wall: MaterialDef,
): LightingScheme {
  const full = fullPowerScheme(scheme);
  const fullRes = computeLighting(tunnel, full, luminaires, photos, pavement, wall, {
    dx: 2, dy: tunnel.width / 6, cutoff: 25, exteriorRoadL: cond.roadLuminance,
  });
  const thSeg = full.segments.find((s) => s.kind === 'threshold');
  const thL = fullRes.segments.find((r) => r.kind === 'threshold')?.avgL ?? 0;
  const bh = thSeg
    ? evaluateBlackHole(tunnel, -tunnel.stoppingDistance, cond, thL)
    : { requiredLth: 0 };
  const fullMap = new Map(fullRes.segments.map((r) => [r.segmentId, r.avgL]));
  const dimMap = applyAutoDim(full.segments, cond, bh.requiredLth, fullMap);
  return {
    ...scheme,
    segments: scheme.segments.map((s) => ({ ...s, dimLevel: dimMap[s.id] ?? s.dimLevel })),
    updatedAt: Date.now(),
  };
}
