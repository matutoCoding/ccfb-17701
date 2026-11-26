// 手算对拍测试: 照度反距离平方定律 / 通量积分 / 简化亮度系数 / 闪烁 / 黑洞口 k 系数 / IES 解析
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dirFromCG,
  integrateFlux,
  lookupCandela,
  makeSymmetricPhotometry,
  parseIes,
  readFileSync,
} from './photometry-io.js';
import { horizontalIlluminance, pavementQ, reducedR, roadPointLuminance, type LampContrib } from '../src/core/reflect.js';
import { flickerFrequency, isFlickerAlarm, lampIntensity } from '../src/core/engine.js';
import { expandLamps } from '../src/core/engine.js';
import { kFactor, evaluateBlackHole } from '../src/core/blackhole.js';
import { seedMaterials, seedPhotometries, seedLuminaires, seedTunnel, seedConditions, seedSchemes } from '../src/core/seed.js';
import { computeLighting } from '../src/core/engine.js';
import { stepAdaptation, TAU_DARK } from '../src/core/adaptation.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const D2R = Math.PI / 180;

function pct(actual: number, expected: number): number {
  return Math.abs(actual - expected) / expected;
}

test('1. 余弦配光通量积分与解析值误差 < 0.5%', () => {
  const p = makeSymmetricPhotometry('t1', 't1', 10000, 2);
  // 解析: Φ = 2π I0/(n+1), I0 由生成器反解 => 应回到目标通量
  assert.ok(pct(p.totalLumens, 10000) < 0.005, `flux=${p.totalLumens}`);
  // gamma=0 光强 = I0 = Φ(n+1)/(2π)
  const I0 = (10000 * 3) / (2 * Math.PI);
  assert.ok(pct(lookupCandela(p, 90, 0), I0) < 0.002);
  // gamma=60: I = I0*0.5^2
  assert.ok(pct(lookupCandela(p, 45, 60), I0 * 0.25) < 0.002);
});

test('2. 单点水平照度 = I·cosθ/d² (3-4-5 几何), 误差 < 1%', () => {
  // 灯在 (0,0,3), 点在 (4,0,0): d=5, cosθ=3/5
  const p = makeSymmetricPhotometry('t2', 't2', 10000, 2);
  const I0 = (10000 * 3) / (2 * Math.PI);
  const gamma = Math.atan2(4, 3) / D2R; // 53.13°
  const I = lookupCandela(p, 0, gamma);
  const expectedE = (I * 0.6) / 25;
  const lamps: LampContrib[] = [{ lx: 0, ly: 0, lz: 3, intensity: I }];
  const E = horizontalIlluminance(4, 0, lamps);
  assert.ok(pct(E, expectedE) < 0.01, `E=${E} expected=${expectedE}`);
  // 同场景手算数值: I(53.13°)=I0·cos^2 = I0·0.36 = 1718.87
  const Ihand = I0 * 0.36;
  const Ehand = (Ihand * 0.6) / 25;
  assert.ok(pct(E, Ehand) < 0.005);
  assert.ok(Ehand > 40 && Ehand < 42, `量级检查 Ehand=${Ehand}`);
});

test('3. lampIntensity 方向变换与配光查表一致 (正下方)', () => {
  const p = makeSymmetricPhotometry('t3', 't3', 10000, 2);
  const lamp = {
    x: 0, y: 0, z: 5, tiltDeg: 0, fluxScale: 1,
    luminaireId: 'x', photometryId: p.id, powerW: 1, segmentId: 's',
  };
  const I = lampIntensity(lamp, 0, 0, 0, p);
  const I0 = (10000 * 3) / (2 * Math.PI);
  assert.ok(pct(I, I0) < 0.002);
  // 倾斜 25° 后, 正下方不再是光轴, 光强下降
  const lampTilt = { ...lamp, tiltDeg: 25 };
  const Itilt = lampIntensity(lampTilt, 0, 0, 0, p);
  assert.ok(Itilt < I * 0.95);
});

test('4. 简化亮度系数 r=q·cos³γ 与逐点亮度公式自洽', () => {
  const mat = seedMaterials()[0]; // R3 q0=0.07 s1=1.1
  // 灯正下方点: gamma=0 => lobe=0, q=q0, r=q0
  const r0 = reducedR(mat, 0, 0);
  assert.ok(pct(r0, mat.q0) < 1e-12);
  // 单灯正下方路面亮度 L = I·r/h²
  const h = 6.5;
  const I = 5000;
  const lamps: LampContrib[] = [{ lx: 0, ly: 0, lz: h, intensity: I }];
  const L = roadPointLuminance(mat, 0, 0, -20, 1.5, lamps);
  const Lhand = (I * mat.q0) / (h * h);
  assert.ok(pct(L, Lhand) < 0.002, `L=${L} hand=${Lhand}`);
  // 远侧点 (beta 接近 0, gamma 大) 镜面 lobe 应使 q 增大
  const qFar = pavementQ(mat.q0, mat.s1, 0, 60 * D2R);
  assert.ok(qFar > mat.q0);
});

test('5. 完整引擎简单场景与手算照度误差 < 5%', () => {
  // 单灯 h=5m, 正下方点, 余弦² 配光 10000lm
  const photo = makeSymmetricPhotometry('ph-x', 'x', 10000, 2);
  const photos = new Map([[photo.id, photo]]);
  const lum = {
    id: 'lum-x', name: 'x', photometryId: photo.id, powerW: 200,
    ratedLumens: 10000, defaultHeight: 5, beamKind: 'symmetric' as const, defaultTiltDeg: 0,
  };
  const tunnel = {
    ...seedTunnel(),
    width: 8, height: 6, gradient: 0, designSpeed: 60,
  };
  const scheme = {
    id: 's', name: 's', tunnelId: tunnel.id, updatedAt: 0,
    segments: [{
      id: 'seg', kind: 'intermediate' as const, name: 's', start: -2, length: 4,
      // 横向与网格点对齐 (ys = -3.5..3.5, 步长 1)
      luminaireId: lum.id, spacing: 4, mountingHeight: 5, lateralOffset: -3.5,
      rows: 1 as const, tiltDeg: 0, dimLevel: 1,
    }],
  };
  const mat = seedMaterials()[0];
  const res = computeLighting(
    tunnel, scheme, new Map([[lum.id, lum]]), photos,
    mat, seedMaterials()[2],
    { dx: 0.5, dy: 1, cutoff: 50, exteriorRoadL: 0 },
  );
  // 灯在 x=0, 网格 x 包含 0; 灯与路面点 (0,-3.5) 上下正对
  const under = res.road.find((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y + 3.5) < 1e-9)!;
  assert.ok(under, '未找到灯正下方网格点');
  const I0 = (10000 * 3) / (2 * Math.PI);
  const Ehand = I0 / (5 * 5); // gamma=0 cos=1
  assert.ok(pct(under.E, Ehand) < 0.05, `E=${under.E} hand=${Ehand}`);
  const Lhand = (I0 * mat.q0) / 25;
  assert.ok(pct(under.L, Lhand) < 0.05, `L=${under.L} hand=${Lhand}`);
});

test('6. 闪烁频率 f=v/s 与 4~11Hz 报警随间距即时变化', () => {
  // 80 km/h = 22.22 m/s
  assert.ok(pct(flickerFrequency(4, 80), 22.222 / 4) < 1e-3);
  assert.ok(pct(flickerFrequency(6.5, 80), 22.222 / 6.5) < 1e-3);
  // 4m 间距 => 5.56Hz 报警
  assert.equal(isFlickerAlarm(flickerFrequency(4, 80), 100, 80), true);
  // 调到 6.5m => 3.42Hz 不报警
  assert.equal(isFlickerAlarm(flickerFrequency(6.5, 80), 100, 80), false);
  // 2m 间距 => 11.1Hz 超出上界不报警
  assert.equal(isFlickerAlarm(flickerFrequency(2, 80), 100, 80), false);
  // 落在带内但持续时间 < 0.3s 不报警
  assert.equal(isFlickerAlarm(flickerFrequency(4, 80), 2, 80), false);
});

test('7. 黑洞口 k 系数与规范表一致, 黑洞口判据可触发', () => {
  assert.equal(kFactor(80), 0.028);
  assert.equal(kFactor(40), 0.02);
  assert.ok(pct(kFactor(90), 0.03) < 1e-12); // 线性插值
  const tunnel = seedTunnel();
  const cond = seedConditions()[0]; // 晴天正午
  // 入口段只有 5 cd/m², 远低于 k*L20
  const bh = evaluateBlackHole(tunnel, -100, cond, 5);
  assert.ok(bh.l20 > 1000, `L20=${bh.l20}`);
  assert.ok(bh.requiredLth > 5);
  assert.equal(bh.pass, false);
  // 提到足够亮即合格 (portal 亮度参与 L20 加权, 比值在 1.2 附近)
  const bh2 = evaluateBlackHole(tunnel, -100, cond, bh.requiredLth * 1.2);
  assert.equal(bh2.pass, true);
  assert.ok(bh2.ratio > 1.05 && bh2.ratio < 1.35, `ratio=${bh2.ratio}`);
  // 面积占比之和=1
  const f = bh.fractions;
  assert.ok(Math.abs(f.sky + f.mountain + f.road + f.portal - 1) < 1e-9);
});

test('8. 暗适应一阶滞后: 进洞按 τ=12s 慢适应', () => {
  const s = { L: 4000 };
  stepAdaptation(s, 5, 1); // 1 秒后
  const expected = 5 + (4000 - 5) * Math.exp(-1 / TAU_DARK);
  assert.ok(pct(s.L, expected) < 1e-9);
  assert.ok(s.L < 4000 && s.L > 3000, '1 秒内不应适应完');
  // 明适应更快 (τ=3s, 1 秒后约适应 28%)
  const s2 = { L: 5 };
  stepAdaptation(s2, 4000, 1);
  assert.ok(s2.L > 1000 && s2.L < 4000, `s2.L=${s2.L}`);
});

test('9. IES 文件解析: 通量与标称值误差 < 2%, gamma=0 光强正确', () => {
  const text = readFileSync(join(here, '..', '..', 'public', 'sample.ies'));
  const p = parseIes(text);
  assert.equal(p.source, 'ies-import');
  assert.ok(pct(p.totalLumens, 18000) < 0.02, `flux=${p.totalLumens}`);
  // I0 = 18000*3.2/(2π) = 9167.3
  assert.ok(pct(lookupCandela(p, 0, 0), 9167.3) < 0.01);
  // 60°: I0*cos^2.2(60)=I0*0.5^2.2
  assert.ok(pct(lookupCandela(p, 0, 60), 9167.3 * 0.5 ** 2.2) < 0.02);
});

test('10. 种子双方案全量计算可运行且指标物理合理', () => {
  const tunnel = seedTunnel();
  const photos = new Map(seedPhotometries().map((p) => [p.id, p]));
  const lums = new Map(seedLuminaires().map((l) => [l.id, l]));
  const mats = new Map(seedMaterials().map((m) => [m.id, m]));
  const [a, b] = seedSchemes();
  for (const sch of [a, b]) {
    const res = computeLighting(
      tunnel, sch, lums, photos,
      mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!,
      { dx: 2, dy: tunnel.width / 6, cutoff: 25, exteriorRoadL: 4000 },
    );
    assert.ok(res.road.length > 500);
    assert.equal(res.segments.length, 5);
    for (const s of res.segments) {
      assert.ok(s.avgL > 0);
      assert.ok(s.u0 > 0 && s.u0 <= 1.0001);
      assert.ok(s.ul > 0 && s.ul <= 1.0001);
      assert.ok(s.lampCount > 0);
      assert.ok(s.powerW > 0);
    }
    assert.ok(res.totalPowerW > 0);
  }
  // 布灯展开数量可复算: 首灯位于 start+spacing/2
  const lamps = expandLamps(a, lums, photos, tunnel.gradient);
  const expectedCount = a.segments.reduce((n, s) => {
    const perRow = Math.ceil(s.length / s.spacing - 0.5);
    return n + perRow * s.rows;
  }, 0);
  assert.equal(lamps.length, expectedCount);
});

test('11. dirFromCG 正交归一性', () => {
  for (const g of [0, 30, 60, 90]) {
    const d = dirFromCG(0, g * D2R);
    assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-12);
  }
  const down = dirFromCG(0, 0);
  assert.deepEqual(down.map((v) => Number(v.toFixed(12))), [0, 0, -1]);
});
