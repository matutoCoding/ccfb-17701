// WGSL 静态健全性检查: 括号配对 + 入口函数 + 绑定声明 (无 GPU 环境下的防回归)
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPUTE_WGSL } from '../src/webgpu/gpuCompute.js';
import { RENDER_WGSL } from '../src/webgpu/gpuRender.js';

function balance(src: string): Record<string, number> {
  const pairs: Array<[string, string]> = [['{', '}'], ['[', ']'], ['(', ')']];
  const out: Record<string, number> = {};
  for (const [o, c] of pairs) {
    const no = src.split(o).length - 1;
    const nc = src.split(c).length - 1;
    out[o + c] = no - nc;
  }
  return out;
}

test('WGSL 括号全部配对', () => {
  for (const [name, src] of [['compute', COMPUTE_WGSL], ['render', RENDER_WGSL]]) {
    const b = balance(src);
    for (const [k, v] of Object.entries(b)) {
      assert.equal(v, 0, `${name} 括号 ${k} 不配对, 差值 ${v}`);
    }
  }
});

test('compute shader 含 roadKernel 与 7 个绑定', () => {
  assert.match(COMPUTE_WGSL, /@compute\s+@workgroup_size\(64\)\s*fn roadKernel/);
  for (let i = 0; i <= 6; i++) {
    assert.match(COMPUTE_WGSL, new RegExp(`@binding\\(${i}\\)`));
  }
  // 与 CPU 引擎一致的核心公式
  assert.match(COMPUTE_WGSL, /I \* cosG \/ d2/);
  assert.match(COMPUTE_WGSL, /paveQ/);
});

test('render shader 含顶点/片元入口与全部 6 个绑定', () => {
  assert.match(RENDER_WGSL, /@vertex\s+fn vsMain/);
  assert.match(RENDER_WGSL, /@fragment\s+fn fsMain/);
  for (let i = 0; i <= 5; i++) {
    assert.match(RENDER_WGSL, new RegExp(`@binding\\(${i}\\)`));
  }
  assert.match(RENDER_WGSL, /fn toneMap/);
  assert.match(RENDER_WGSL, /fn intersectTunnel/);
});
