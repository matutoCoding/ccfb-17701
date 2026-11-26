// 测试环境小工具: 隔离 Node fs, 浏览器侧 photometry.ts 不依赖它
import { readFileSync as nodeRead } from 'node:fs';
export {
  clamp,
  dirFromCG,
  dot,
  integrateFlux,
  lookupCandela,
  makeCounterbeamPhotometry,
  makeSymmetricPhotometry,
  parseIes,
  vecNorm,
  D2R,
  R2D,
} from '../src/core/photometry.js';

export function readFileSync(path: string): string {
  return nodeRead(path, 'utf-8');
}
