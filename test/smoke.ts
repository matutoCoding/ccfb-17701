// 冒烟检查: 种子方案指标量级 (编译到 dist-test 后 node 运行)
import {
  seedMaterials, seedPhotometries, seedLuminaires, seedTunnel,
  seedConditions, seedSchemes,
} from '../src/core/seed.js';
import { computeLighting } from '../src/core/engine.js';
import { evaluateBlackHole } from '../src/core/blackhole.js';

const tunnel = seedTunnel();
const photos = new Map(seedPhotometries().map((p) => [p.id, p]));
const lums = new Map(seedLuminaires().map((l) => [l.id, l]));
const mats = new Map(seedMaterials().map((m) => [m.id, m]));
const cond = seedConditions()[0];

for (const sch of seedSchemes()) {
  const res = computeLighting(
    tunnel, sch, lums, photos,
    mats.get(tunnel.pavementId)!, mats.get(tunnel.wallId)!,
    { dx: 2, dy: tunnel.width / 6, cutoff: 25, exteriorRoadL: cond.roadLuminance },
  );
  console.log(`\n=== ${sch.name} ===  总功率 ${(res.totalPowerW / 1000).toFixed(2)} kW, 日能耗 ${res.totalEnergyKwhPerDay.toFixed(1)} kWh`);
  for (const s of res.segments) {
    console.log(
      `${s.kind.padEnd(12)} Lavg=${s.avgL.toFixed(2).padStart(8)} U0=${s.u0.toFixed(2)} Ul=${s.ul.toFixed(2)} ` +
      `墙L=${s.wallAvgL.toFixed(2).padStart(7)} 灯数=${s.lampCount} f=${s.flickerHz.toFixed(2)}Hz${s.flickerAlarm ? ' ⚠闪烁' : ''}`,
    );
  }
  const th = res.segments.find((s) => s.kind === 'threshold')!;
  const bh = evaluateBlackHole(tunnel, -100, cond, th.avgL);
  console.log(`黑洞校核: L20=${bh.l20.toFixed(0)} Leq=${bh.leq.toFixed(0)} 需求Lth=${bh.requiredLth.toFixed(1)} 实际=${bh.actualLth.toFixed(1)} 比值=${bh.ratio.toFixed(2)} ${bh.pass ? '合格' : '不合格(黑洞)'}`);
  console.log('视场占比:', Object.entries(bh.fractions).map(([k, v]) => `${k}=${(v * 100).toFixed(0)}%`).join(' '));
}
