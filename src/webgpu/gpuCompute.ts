// WebGPU 亮度计算管线: compute shader 逐路面/墙面点并行, 公式与 src/core/engine.ts 完全一致
import type { LampInstance, MaterialDef, Photometry, Tunnel, ComputeResult, RoadPoint, WallPoint, SegmentResult, SegmentConfig } from '../core/types.js';
import { lampIntensity } from '../core/engine.js';
import { flickerFrequency, isFlickerAlarm } from '../core/engine.js';
import { D2R } from '../core/photometry.js';

export const COMPUTE_WGSL = /* wgsl */ `
struct Params {
  nx: u32, ny: u32, nLamps: u32, nPhoto: u32,
  cutoff: f32, width: f32, height: f32, gradient: f32,
  xMin: f32, dx: f32, dy: f32, daylightPen: f32, extRoadL: f32,
  eyeHeight: f32, q0: f32, s1: f32, wallRho: f32,
};
@group(0) @binding(0) var<uniform> P: Params;
struct Lamp { x: f32, y: f32, z: f32, tilt: f32, fluxScale: f32, photoIdx: f32, segIdx: f32 };
@group(0) @binding(1) var<storage, read> lamps: array<Lamp>;
struct Photo { offset: u32, nV: u32, nH: u32, v0: f32, dv: f32, h0: f32, dh: f32 };
@group(0) @binding(2) var<storage, read> photos: array<Photo>;
@group(0) @binding(3) var<storage, read> cdTable: array<f32>;
@group(0) @binding(4) var<storage, read_write> outE: array<f32>;
@group(0) @binding(5) var<storage, read_write> outL: array<f32>;
@group(0) @binding(6) var<storage, read_write> outDay: array<f32>;

fn lookupCd(pi: u32, cDeg: f32, gammaDeg: f32) -> f32 {
  let ph = photos[pi];
  var g = clamp(gammaDeg, ph.v0, ph.v0 + (f32(ph.nV) - 1.0) * ph.dv);
  var c = cDeg % 360.0;
  if (c < 0.0) { c = c + 360.0; }
  let fj = clamp((g - ph.v0) / ph.dv, 0.0, f32(ph.nV) - 1.0001);
  let j0 = u32(fj); let fv = fj - f32(j0);
  let fi = clamp((c - ph.h0) / ph.dh, 0.0, f32(ph.nH) - 1.0001);
  let i0 = u32(fi); let fc = fi - f32(i0);
  let base = ph.offset;
  let a = cdTable[base + i0 * ph.nV + j0] * (1.0 - fv) + cdTable[base + i0 * ph.nV + j0 + 1u] * fv;
  let i1 = min(i0 + 1u, ph.nH - 1u);
  let b = cdTable[base + i1 * ph.nV + j0] * (1.0 - fv) + cdTable[base + i1 * ph.nV + j0 + 1u] * fv;
  return a * (1.0 - fc) + b * fc;
}

fn lampInt(l: Lamp, px: f32, py: f32, pz: f32) -> f32 {
  let t = l.tilt * 0.017453293;
  let ux = vec3(-cos(t), 0.0, sin(t));
  let uy = vec3(0.0, 1.0, 0.0);
  let uz = vec3(-sin(t), 0.0, -cos(t));
  var d = vec3(px - l.x, py - l.y, pz - l.z);
  let dl = length(d); d = d / max(dl, 1e-6);
  let cosG = clamp(dot(d, uz), -1.0, 1.0);
  let gamma = acos(cosG) / 0.017453293;
  let hx = dot(d, ux); let hy = dot(d, uy);
  let c = (atan2(-hy, -hx) / 0.017453293 + 360.0) % 360.0;
  return lookupCd(u32(l.photoIdx), c, gamma) * l.fluxScale;
}

fn paveQ(beta: f32, gamma: f32) -> f32 {
  let sigma = 20.0 * 0.017453293;
  let ang = exp(-(beta*beta)/(2.0*sigma*sigma)) * pow(sin(gamma), 2.0);
  return P.q0 * (1.0 + 8.0 * (P.s1/1.1) * ang);
}

@compute @workgroup_size(64)
fn roadKernel(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = P.nx * P.ny;
  if (idx >= total) { return; }
  let i = idx / P.ny; let j = idx % P.ny;
  let px = P.xMin + f32(i) * P.dx;
  let py = -P.width * 0.5 + P.dy * 0.5 + f32(j) * P.dy;
  let pz = (P.gradient * 0.01) * px;
  var E = 0.0; var L = 0.0;
  let obsX = px - P.eyeHeight / tan(1.0 * 0.017453293);
  let obsDx = obsX - px; let obsDy = -py;
  let ol = max(hypot(obsDx, obsDy), 1e-6);
  let oux = obsDx / ol; let ouy = obsDy / ol;
  for (var k = 0u; k < P.nLamps; k++) {
    let l = lamps[k];
    if (abs(l.x - px) > P.cutoff) { continue; }
    let dz = l.z - pz;
    let dx = l.x - px; let dy = l.y - py;
    let d2 = dx*dx + dy*dy + dz*dz;
    let d = sqrt(d2);
    let cosG = clamp(dz / d, 0.0, 1.0);
    let I = lampInt(l, px, py, pz);
    E = E + I * cosG / d2;
    let gamma = acos(cosG);
    let hl = max(hypot(dx, dy), 1e-6);
    let cosB = clamp((dx/hl)*oux + (dy/hl)*ouy, -1.0, 1.0);
    let beta = acos(cosB);
    let r = paveQ(beta, gamma) * pow(cosG, 3.0);
    L = L + I * r / (dz * dz);
  }
  outE[idx] = E;
  outL[idx] = L;
  var day = 0.0;
  if (P.extRoadL > 0.0) {
    day = select(P.extRoadL * exp(-px / P.daylightPen), P.extRoadL, px <= 0.0);
  }
  outDay[idx] = day;
}
`;

export interface GpuPhotoTable {
  photo: { offset: number; nV: number; nH: number; v0: number; dv: number; h0: number; dh: number };
  values: number[];
}

export function buildPhotoTables(photos: Photometry[]): { meta: GpuPhotoTable['photo'][]; flat: number[]; indexMap: Map<string, number> } {
  const meta: GpuPhotoTable['photo'][] = [];
  const flat: number[] = [];
  const indexMap = new Map<string, number>();
  photos.forEach((p, pi) => {
    indexMap.set(p.id, pi);
    const nV = p.verticalAngles.length;
    const nH = p.horizontalAngles.length;
    meta.push({
      offset: flat.length,
      nV,
      nH,
      v0: p.verticalAngles[0],
      dv: nV > 1 ? p.verticalAngles[1] - p.verticalAngles[0] : 1,
      h0: p.horizontalAngles[0],
      dh: nH > 1 ? p.horizontalAngles[1] - p.horizontalAngles[0] : 1,
    });
    for (const row of p.candela) flat.push(...row);
  });
  return { meta, flat, indexMap };
}

export interface GpuComputeInput {
  tunnel: Tunnel;
  lamps: LampInstance[];
  photos: Photometry[];
  pavement: MaterialDef;
  wall: MaterialDef;
  xMin: number;
  xMax: number;
  dx: number;
  dy: number;
  cutoff: number;
  exteriorRoadL: number;
  daylightPen: number;
}

export class GpuLightingCompute {
  private device: GPUDevice;
  private pipeline: GPUComputePipeline;
  private module: GPUShaderModule;

  private constructor(device: GPUDevice) {
    this.device = device;
    this.module = device.createShaderModule({ code: COMPUTE_WGSL });
    this.pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: this.module, entryPoint: 'roadKernel' },
    });
  }

  static async create(): Promise<GpuLightingCompute | null> {
    if (!('gpu' in navigator)) return null;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      return new GpuLightingCompute(device);
    } catch {
      return null;
    }
  }

  get available(): boolean {
    return !!this.device;
  }

  async computeRoad(input: GpuComputeInput): Promise<{ E: Float32Array; L: Float32Array; day: Float32Array; nx: number; ny: number }> {
    const { tunnel, lamps, photos, pavement, dx, dy, cutoff, exteriorRoadL, daylightPen } = input;
    const xMaxGrid = input.xMax + cutoff;
    const nx = Math.floor((xMaxGrid - input.xMin) / dx) + 1;
    const ny = Math.ceil(tunnel.width / dy);
    const total = nx * ny;
    const { meta, flat, indexMap } = buildPhotoTables(photos);

    const lampFloats = lamps.flatMap((l) => [
      l.x, l.y, l.z, l.tiltDeg, l.fluxScale, indexMap.get(l.photometryId) ?? 0, 0, 0,
    ]);
    const params = new Float32Array([
      nx, ny, lamps.length, photos.length,
      cutoff, tunnel.width, tunnel.height, tunnel.gradient,
      input.xMin, dx, dy, daylightPen, exteriorRoadL,
      1.5, pavement.q0, pavement.s1, 0, 0,
    ]);

    const device = this.device;
    const pBuf = device.createBuffer({ size: Math.ceil(params.byteLength / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const lampBuf = device.createBuffer({ size: Math.max(16, Math.ceil((lampFloats.length * 4) / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const photoBuf = device.createBuffer({ size: Math.max(16, Math.ceil((meta.length * 28) / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const cdBuf = device.createBuffer({ size: Math.max(16, Math.ceil((flat.length * 4) / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const outSize = Math.ceil((total * 4) / 16) * 16;
    const eBuf = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const lBuf = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const dBuf = device.createBuffer({ size: outSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });

    device.queue.writeBuffer(pBuf, 0, params);
    device.queue.writeBuffer(lampBuf, 0, new Float32Array(lampFloats));
    const photoArr = new Float32Array(meta.length * 7);
    meta.forEach((m, i) => photoArr.set([m.offset, m.nV, m.nH, m.v0, m.dv, m.h0, m.dh], i * 7));
    device.queue.writeBuffer(photoBuf, 0, photoArr);
    device.queue.writeBuffer(cdBuf, 0, new Float32Array(flat));

    const bind = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: pBuf } },
        { binding: 1, resource: { buffer: lampBuf } },
        { binding: 2, resource: { buffer: photoBuf } },
        { binding: 3, resource: { buffer: cdBuf } },
        { binding: 4, resource: { buffer: eBuf } },
        { binding: 5, resource: { buffer: lBuf } },
        { binding: 6, resource: { buffer: dBuf } },
      ],
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(Math.ceil(total / 64));
    pass.end();

    const readE = device.createBuffer({ size: outSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const readL = device.createBuffer({ size: outSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const readD = device.createBuffer({ size: outSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    encoder.copyBufferToBuffer(eBuf, 0, readE, 0, outSize);
    encoder.copyBufferToBuffer(lBuf, 0, readL, 0, outSize);
    encoder.copyBufferToBuffer(dBuf, 0, readD, 0, outSize);
    device.queue.submit([encoder.finish()]);

    await Promise.all([readE.mapAsync(GPUMapMode.READ), readL.mapAsync(GPUMapMode.READ), readD.mapAsync(GPUMapMode.READ)]);
    const E = new Float32Array(readE.getMappedRange().slice(0, total * 4));
    const L = new Float32Array(readL.getMappedRange().slice(0, total * 4));
    const day = new Float32Array(readD.getMappedRange().slice(0, total * 4));
    readE.unmap(); readL.unmap(); readD.unmap();
    return { E, L, day, nx, ny };
  }

  /** CPU 兜底时复用参考引擎, 结果结构保持一致 */
  static cpuLampIntensity = lampIntensity;
}

/** 把 GPU/CPU 路面数组组装为 ComputeResult 的分段统计 (墙面仍由 CPU 计算) */
export function assembleResult(
  E: Float32Array,
  L: Float32Array,
  day: Float32Array,
  nx: number,
  ny: number,
  input: GpuComputeInput,
  segments: SegmentConfig[],
  wallPoints: WallPoint[],
  luminaires: Map<string, { powerW: number }>,
): ComputeResult {
  const { tunnel, dx, dy } = input;
  const road: RoadPoint[] = [];
  const grid: number[][] = [];
  for (let i = 0; i < nx; i++) {
    grid.push([]);
    for (let j = 0; j < ny; j++) {
      const idx = i * ny + j;
      const x = input.xMin + i * dx;
      const y = -tunnel.width / 2 + dy / 2 + j * dy;
      grid[i].push(L[idx]);
      road.push({ x, y, E: E[idx] + day[idx] / input.pavement.q0, L: L[idx], daylightL: day[idx] });
    }
  }
  const results: SegmentResult[] = [];
  let totalPower = 0;
  for (const seg of segments) {
    const inIdx: number[] = [];
    for (let i = 0; i < nx; i++) {
      const x = input.xMin + i * dx;
      if (x >= seg.start - 1e-9 && x < seg.start + seg.length - 1e-9) {
        for (let j = 0; j < ny; j++) inIdx.push(i * ny + j);
      }
    }
    if (!inIdx.length) continue;
    const Ls = inIdx.map((k) => L[k]);
    const Es = inIdx.map((k) => E[k]);
    const avgL = Ls.reduce((a, b) => a + b, 0) / Ls.length;
    const maxL = Math.max(...Ls);
    const minL = Math.min(...Ls);
    const jc = Math.floor(ny / 2);
    const centerLs: number[] = [];
    for (let i = 0; i < nx; i++) {
      const x = input.xMin + i * dx;
      if (x >= seg.start - 1e-9 && x < seg.start + seg.length - 1e-9) centerLs.push(grid[i][jc]);
    }
    const ul = centerLs.length ? Math.min(...centerLs) / Math.max(...centerLs) : 0;
    const lampCount = input.lamps.filter((l) => l.segmentId === seg.id).length;
    const powerW = lampCount * (luminaires.get(seg.luminaireId)?.powerW ?? 0) * seg.dimLevel;
    totalPower += powerW;
    const wallSeg = wallPoints.filter((w) => w.x >= seg.start - 1e-9 && w.x < seg.start + seg.length - 1e-9);
    const wallAvgL = wallSeg.length ? wallSeg.reduce((a, b) => a + b.L, 0) / wallSeg.length : 0;
    const hz = flickerFrequency(seg.spacing, tunnel.designSpeed);
    results.push({
      segmentId: seg.id,
      kind: seg.kind,
      avgL, maxL, minL,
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
    road, walls: wallPoints, segments: results, nx, ny,
    totalPowerW: totalPower,
    totalEnergyKwhPerDay: (totalPower * 24) / 1000,
  };
}

export { D2R };
