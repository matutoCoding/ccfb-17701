// 人眼暗适应动态模型 + 洞外亮度驱动的自动调光档位
import type { ExteriorCondition, SegmentConfig, SegmentKind } from './types.js';

export interface AdaptationState {
  /** 当前适应亮度 cd/m² */
  L: number;
}

export const TAU_LIGHT = 3;   // 明适应时间常数 s (向亮处适应快)
export const TAU_DARK = 12;   // 暗适应时间常数 s (进洞变暗, 适应慢)

/** 一阶滞后适应: dL/dt=(Lfield-L)/τ */
export function stepAdaptation(state: AdaptationState, fieldL: number, dt: number): number {
  const tau = fieldL < state.L ? TAU_DARK : TAU_LIGHT;
  const a = 1 - Math.exp(-dt / tau);
  state.L += (fieldL - state.L) * a;
  return state.L;
}

export const DIM_STEPS = [1, 0.7, 0.5, 0.3, 0.1];

/**
 * 自动选档: 入口段/过渡段按 k·Leq 需求反推最小合格档位;
 * 中间段/出口段按洞外 L20 分级表选档。
 * @param fullPowerL 该段满档(调光=1)时平均亮度
 * @param currentL  当前方案平均亮度
 * @param currentDim 当前调光系数
 */
export function autoDimLevel(
  kind: SegmentKind,
  cond: ExteriorCondition,
  requiredThresholdL: number,
  fullPowerL: number,
): number {
  if (kind === 'threshold' || kind === 'transition') {
    if (fullPowerL <= 0) return 1;
    const need = requiredThresholdL / fullPowerL;
    const pick = DIM_STEPS.find((d) => d >= need);
    return pick ?? 1;
  }
  // 中间段/出口段: 按洞外亮度分级
  const l20proxy = cond.skyLuminance;
  if (kind === 'exit') {
    if (l20proxy > 3000) return 0.7;
    if (l20proxy > 800) return 0.5;
    return 0.3;
  }
  if (l20proxy > 3000) return 0.3;
  if (l20proxy > 800) return 0.3;
  if (l20proxy > 100) return 0.1;
  return 0.1;
}

export function applyAutoDim(
  segments: SegmentConfig[],
  cond: ExteriorCondition,
  requiredThresholdL: number,
  fullPowerLBySeg: Map<string, number>,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const seg of segments) {
    map[seg.id] = autoDimLevel(seg.kind, cond, requiredThresholdL, fullPowerLBySeg.get(seg.id) ?? 0);
  }
  return map;
}
