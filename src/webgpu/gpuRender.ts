// WebGPU 行车视景渲染: 全屏 fragment shader 光线步进隧道几何,
// 亮度直接取自逐点计算网格, 色调映射随人眼适应亮度动态变化
import type { LampInstance, Tunnel } from '../core/types.js';

export const RENDER_WGSL = /* wgsl */ `
struct Cam {
  pos: vec3<f32>,
  pitch: f32,
  aspect: f32,
  viewH: f32,
  adaptL: f32,
  time: f32,
  viewW: f32,
  height: f32,
  grad: f32,
  _pad: f32,
  _pad2: f32,
  _pad3: f32,
};
@group(0) @binding(0) var<uniform> cam: Cam;
struct Lamp { x: f32, y: f32, z: f32, tilt: f32, flux: f32 };
@group(0) @binding(1) var<storage, read> lamps: array<Lamp>;
struct Grid { xMin: f32, xMax: f32, dx: f32, width: f32, ny: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(2) var<uniform> grid: Grid;
@group(0) @binding(3) var<storage, read> roadL: array<f32>;
@group(0) @binding(4) var<storage, read> wallL: array<f32>;
struct Sky { top: vec3<f32>, ground: vec3<f32>, road: vec3<f32>, sunDir: vec3<f32>, sunColor: vec3<f32>, sunOn: f32, pad: vec2<f32> };
@group(0) @binding(5) var<uniform> sky: Sky;

fn roadIndex(x: f32, y: f32) -> i32 {
  let fi = clamp((x - grid.xMin) / grid.dx, 0.0, (grid.xMax - grid.xMin) / grid.dx - 0.001);
  let yMin = -grid.width * 0.5;
  let fj = clamp((y - yMin) / (grid.width / grid.ny), 0.0, grid.ny - 1.001);
  return i32(fi) * i32(grid.ny) + i32(fj);
}

// 适应亮度 -> 显示值: 对数归一, 模拟人眼对场景对比度的相对感知
// 适应亮时 (洞外) 洞内低亮度物体映射为近黑; 适应暗时 (洞内) 灯光路面清晰可见
fn toneMap(L: f32) -> vec3<f32> {
  let adapted = max(cam.adaptL, 0.02);
  // 以适应亮度为白点参考, 对数压缩 6 个数量级
  let ratio = clamp((log2(L + 0.01) - log2(adapted) + 6.0) / 7.5, 0.0, 1.0);
  let v = pow(ratio, 1.6);
  return vec3<f32>(v * 1.02, v, v * 0.96);
}

// 洞外天空/山体按工况色直接显示 (颜色已按亮度预缩放)
fn toneMapColor(c: vec3<f32>) -> vec3<f32> {
  return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn intersectTunnel(ro: vec3<f32>, rd: vec3<f32>) -> vec4<f32> {
  // 返回 xyz=交点, w: 0=洞内路面 1=左墙 2=右墙 3=顶棚 4=天空 5=洞外地面
  // 渲染采用纵坡近似水平; 洞内结构仅在射线先穿过洞口断面 (x=xMin, |y|<halfW, 0<z<H) 时可见
  let halfW = grid.width * 0.5;
  var best = 1e9; var kind = 4.0; var hit = vec3<f32>(0.0);

  // 射线能否进入洞口: 求在 x=xMin 处的断面坐标 (相机已在洞内则直接可见)
  var portalVisible = false;
  if (ro.x >= grid.xMin) {
    portalVisible = true;
  } else if (rd.x > 1e-5) {
    let tp = (grid.xMin - ro.x) / rd.x;
    if (tp > 0.0) {
      let py = ro.y + rd.y * tp;
      let pz = ro.z + rd.z * tp;
      portalVisible = abs(py) < halfW && pz > 0.0 && pz < cam.height;
    }
  }

  // 地面 z=0: 射线向下 (rd.z<0) 即相交, 洞内外连续
  if (rd.z < -1e-5) {
    let t = -ro.z / rd.z;
    if (t > 0.05) {
      let p = ro + rd * t;
      let inside = p.x > grid.xMin && p.x < grid.xMax && abs(p.y) < halfW;
      // 洞内地面需洞口可见; 洞外地面 (kind=5) 总是可达
      if ((inside && portalVisible) || (!inside && abs(p.y) < halfW * 20.0)) {
        best = t; hit = p;
        kind = select(5.0, 0.0, inside);
      }
    }
  }
  // 洞内结构 (墙/顶): 必须洞口可见
  if (portalVisible) {
    for (var s = 0; s < 2; s++) {
      let yWall = select(halfW, -halfW, s == 0);
      if (abs(rd.y) > 1e-6) {
        let t = (yWall - ro.y) / rd.y;
        if (t > 0.05 && t < best) {
          let p = ro + rd * t;
          if (p.x > grid.xMin && p.x < grid.xMax && p.z > 0.0 && p.z < cam.height) {
            best = t; kind = select(2.0, 1.0, s == 0); hit = p;
          }
        }
      }
    }
    if (rd.z > 1e-5) {
      let t = (cam.height - ro.z) / rd.z;
      if (t > 0.05 && t < best) {
        let p = ro + rd * t;
        if (p.x > grid.xMin && p.x < grid.xMax && abs(p.y) < halfW) {
          best = t; kind = 3.0; hit = p;
        }
      }
    }
  }
  return vec4<f32>(hit, kind);
}

@fragment
fn fsMain(@builtin(position) sp: vec4<f32>) -> @location(0) vec4<f32> {
  // WebGPU 帧缓冲原点左上 (y 向下); 相机朝 +x, +z 为上
  let ndcX = (sp.x / cam.viewW) * 2.0 - 1.0;
  let ndcY = 1.0 - (sp.y / cam.viewH) * 2.0; // 屏幕顶部 ndcY=+1
  let tanHalf = tan(0.5 * 0.9599);
  // 屏幕顶部 -> 朝上 (rd.z>0), pitch 正=抬头
  let rd = normalize(vec3<f32>(
    1.0,
    ndcX * cam.aspect * tanHalf,
    ndcY * tanHalf + cam.pitch,
  ));
  let ro = cam.pos;
  let hit = intersectTunnel(ro, rd);
  var color: vec3<f32>;
  if (hit.w > 4.5) {
    // 天空/山体: 地平线 rd.z=0 以上为蓝天, 以下为山体色
    if (rd.z > 0.0) {
      // 地平线以上快速过渡到蓝天 (rd.z 0~0.25 即完成), 避免整片被山体色主导
      let t = clamp(rd.z * 6.0, 0.0, 1.0);
      color = mix(sky.ground * 0.5 + sky.top * 0.5, sky.top, t);
    } else {
      color = sky.ground;
    }
    if (sky.sunOn > 0.5) {
      let d = max(dot(rd, normalize(sky.sunDir)), 0.0);
      color = color + sky.sunColor * pow(d, 600.0) * 3.0 + sky.sunColor * pow(d, 8.0) * 0.25;
    }
  } else if (hit.w > 3.5) {
    // 洞外地面: 用工况路面色, 近亮远暗
    let distT = length(hit.xyz - ro);
    let fog = clamp(1.0 - distT / 400.0, 0.25, 1.0);
    color = sky.road * fog;
  } else if (hit.w < 0.5) {
    let L = roadL[roadIndex(hit.x, hit.y)];
    color = toneMap(L);
    // 灯具辉光
    for (var i = 0u; i < arrayLength(&lamps); i++) {
      let lp = lamps[i];
      let d = vec3<f32>(lp.x, lp.y, lp.z) - ro;
      let proj = dot(d, rd);
      if (proj > 0.0) {
        let perp = length(d - rd * proj);
        let glow = exp(-perp * perp * 0.6) * clamp(lp.flux, 0.0, 2.0) * 0.5;
        color = color + vec3<f32>(1.0, 0.92, 0.75) * glow;
      }
    }
  } else if (hit.w < 2.5) {
    // 墙面: 用最近墙亮度网格 (沿 x 采样)
    let x = clamp(hit.x, grid.xMin + 0.1, grid.xMax - 0.1);
    let idx = clamp(i32((x - grid.xMin) / 2.0), 0, i32(arrayLength(&wallL)) - 1);
    color = toneMap(wallL[idx]) * vec3<f32>(0.92, 0.9, 0.85);
  } else {
    // 顶棚: 暗灰 + 灯辉光
    color = vec3<f32>(0.03, 0.03, 0.035);
    for (var i = 0u; i < arrayLength(&lamps); i++) {
      let lp = lamps[i];
      let d = vec3<f32>(lp.x, lp.y, lp.z) - ro;
      let proj = dot(d, rd);
      if (proj > 0.0) {
        let perp = length(d - rd * proj);
        color = color + vec3<f32>(1.0, 0.9, 0.7) * exp(-perp * perp * 0.4) * clamp(lp.flux, 0.0, 2.0) * 0.4;
      }
    }
  }
  // 暗适应黑场: 曝光收敛需要时间, 进洞瞬间整体偏黑 (由 adaptL 状态驱动)
  return vec4<f32>(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}

@vertex
fn vsMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0), vec2<f32>(3.0, 1.0), vec2<f32>(-1.0, 1.0));
  return vec4<f32>(p[vi], 0.0, 1.0);
}
`;

export interface RenderScene {
  tunnel: Tunnel;
  lamps: LampInstance[];
  roadL: Float32Array;
  wallL: Float32Array;
  xMin: number;
  xMax: number;
  dx: number;
  ny: number;
  skyTop: [number, number, number];
  skyGround: [number, number, number];
  roadSky: [number, number, number];
  sunDir: [number, number, number];
  sunColor: [number, number, number];
  sunOn: boolean;
}

export interface CameraState {
  x: number;
  y: number;
  eyeHeight: number;
  pitch: number;
  adaptL: number;
}

export class TunnelRenderer {
  private device: GPUDevice;
  private context: GPUCanvasContext;
  private pipeline: GPURenderPipeline;
  private camBuf: GPUBuffer;
  private gridBuf: GPUBuffer;
  private skyBuf: GPUBuffer;
  private sceneHeight = 7.2;
  private sceneGrad = 0;
  private lampBuf: GPUBuffer | null = null;
  private roadBuf: GPUBuffer | null = null;
  private wallBuf: GPUBuffer | null = null;
  private lampCount = 0;
  private format: GPUTextureFormat;
  private frameCount = 0;
  private lastFpsT = performance.now();
  fps = 0;

  private constructor(device: GPUDevice, canvas: HTMLCanvasElement) {
    this.device = device;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context = canvas.getContext('webgpu')!;
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' });
    const module = device.createShaderModule({ code: RENDER_WGSL });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vsMain' },
      fragment: { module, entryPoint: 'fsMain', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.camBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.gridBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Sky: 6 个 vec3 (各 16B) + sunOn f32, 对齐后 96B
    this.skyBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  static async create(canvas: HTMLCanvasElement): Promise<TunnelRenderer | null> {
    if (!('gpu' in navigator)) return null;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      return new TunnelRenderer(device, canvas);
    } catch {
      return null;
    }
  }

  uploadScene(scene: RenderScene): void {
    const device = this.device;
    this.sceneHeight = scene.tunnel.height;
    this.sceneGrad = scene.tunnel.gradient / 100;
    const lampData = new Float32Array(scene.lamps.length * 5);
    scene.lamps.forEach((l, i) => lampData.set([l.x, l.y, l.z, l.tiltDeg, Math.min(l.fluxScale, 2)], i * 5));
    this.lampBuf?.destroy();
    this.lampBuf = device.createBuffer({ size: Math.max(16, Math.ceil(lampData.byteLength / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.lampBuf, 0, lampData);
    this.lampCount = scene.lamps.length;

    this.roadBuf?.destroy();
    const rSize = Math.max(16, Math.ceil(scene.roadL.byteLength / 16) * 16);
    this.roadBuf = device.createBuffer({ size: rSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.roadBuf, 0, scene.roadL as Float32Array<ArrayBuffer>);

    this.wallBuf?.destroy();
    const wSize = Math.max(16, Math.ceil(scene.wallL.byteLength / 16) * 16);
    this.wallBuf = device.createBuffer({ size: wSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.wallBuf, 0, scene.wallL as Float32Array<ArrayBuffer>);

    const grid = new Float32Array([scene.xMin, scene.xMax, scene.dx, scene.tunnel.width, scene.ny, 0, 0, 0]);
    device.queue.writeBuffer(this.gridBuf, 0, grid);
    const sky = new Float32Array([
      ...scene.skyTop, 0,
      ...scene.skyGround, 0,
      ...scene.roadSky, 0,
      ...scene.sunDir, 0,
      ...scene.sunColor, 0,
      scene.sunOn ? 1 : 0, 0, 0, 0,
    ]);
    device.queue.writeBuffer(this.skyBuf, 0, sky);
  }

  render(cam: CameraState, canvas: HTMLCanvasElement): void {
    // Cam 布局 (与 WGSL struct 一一对应):
    // pos.xyz, pitch, aspect, viewH, adaptL, time, viewW, height, grad, pad×3
    const camData = new Float32Array([
      cam.x, cam.y, cam.eyeHeight, cam.pitch,
      canvas.width / canvas.height, canvas.height, cam.adaptL, performance.now() / 1000,
      canvas.width, this.sceneHeight, this.sceneGrad, 0, 0, 0, 0, 0,
      0, 0, 0, 0,
    ]);
    this.device.queue.writeBuffer(this.camBuf, 0, camData);
    const bind = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.lampBuf! } },
        { binding: 2, resource: { buffer: this.gridBuf } },
        { binding: 3, resource: { buffer: this.roadBuf! } },
        { binding: 4, resource: { buffer: this.wallBuf! } },
        { binding: 5, resource: { buffer: this.skyBuf } },
      ],
    });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);

    this.frameCount++;
    const now = performance.now();
    if (now - this.lastFpsT >= 1000) {
      this.fps = (this.frameCount * 1000) / (now - this.lastFpsT);
      this.frameCount = 0;
      this.lastFpsT = now;
    }
  }

  get lampTotal(): number {
    return this.lampCount;
  }
}
