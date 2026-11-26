// 隧道照明视觉推演系统 —— 领域模型
// 长度单位 m, 照度 lux(lm/m²), 亮度 cd/m², 角度内部计算用弧度(接口处标注 deg)

export type Vec3 = [number, number, number];

export type SurfaceKind = 'pavement' | 'wall';

export interface MaterialDef {
  id: string;
  name: string;
  kind: SurfaceKind;
  /** 平均亮度系数 q0 = L/E, sr^-1 */
  q0: number;
  /** 镜面系数 S1 (CIE 140), 控制逆光镜面峰强度 */
  s1: number;
  /** 半球反射率 rho, 墙面漫反射 L = rho/pi * E */
  rho: number;
  /** 显示用 sRGB 0..1 */
  color: Vec3;
}

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** 洞外光环境工况 (季节/时刻驱动) */
export interface ExteriorCondition {
  id: string;
  name: string;
  season: Season;
  /** 时刻 "HH:MM" */
  time: string;
  /** 太阳高度角 deg (地平线=0) */
  sunAltitude: number;
  /** 太阳方位角 deg (北=0, 顺时针) */
  sunAzimuth: number;
  /** 法向太阳直射照度 lux, 阴天/夜间为 0 */
  sunIlluminance: number;
  /** 天空亮度 cd/m² */
  skyLuminance: number;
  /** 山体亮度 cd/m² */
  mountainLuminance: number;
  /** 洞外路面亮度 cd/m² */
  roadLuminance: number;
  /** 天空散射水平照度 lux */
  ambientIlluminance: number;
}

export interface Tunnel {
  id: string;
  name: string;
  /** 里程桩号 */
  chainage: string;
  /** 洞口朝向: 行车方向方位角 deg (北=0 顺时针) */
  portalAzimuth: number;
  /** 隧道总长 m */
  length: number;
  /** 纵坡 % (正=上坡) */
  gradient: number;
  /** 断面净宽 m */
  width: number;
  /** 断面净高 m */
  height: number;
  pavementId: string;
  wallId: string;
  /** 设计车速 km/h */
  designSpeed: number;
  /** 停车视距 m */
  stoppingDistance: number;
  /** 可选洞外工况 id 列表 */
  exteriorIds: string[];
  note?: string;
}

/** 配光数据 (IES LM-63 解析后或程序生成), candela 为绝对光强 */
export interface Photometry {
  id: string;
  name: string;
  source: 'ies-import' | 'synthetic';
  /** 垂直角 gamma deg, 0 = 灯具正下方 */
  verticalAngles: number[];
  /** 水平角 C deg, 0..360 */
  horizontalAngles: number[];
  /** candela[h][v] 绝对光强 cd */
  candela: number[][];
  /** 总光通量 lm (数值积分) */
  totalLumens: number;
}

export type BeamKind = 'symmetric' | 'counterbeam';

export interface Luminaire {
  id: string;
  name: string;
  photometryId: string;
  /** 额定功率 W */
  powerW: number;
  /** 额定光通量 lm */
  ratedLumens: number;
  defaultHeight: number;
  beamKind: BeamKind;
  /** 默认偏角 deg, 逆光为正 (向行车反方向投光) */
  defaultTiltDeg: number;
  manufacturer?: string;
  model?: string;
}

export type SegmentKind = 'approach' | 'threshold' | 'transition' | 'intermediate' | 'exit';

export interface SegmentConfig {
  id: string;
  kind: SegmentKind;
  name: string;
  /** 起点 m, 相对洞口 (洞外 approach 为负) */
  start: number;
  length: number;
  luminaireId: string;
  /** 灯具间距 m */
  spacing: number;
  /** 安装高度 m (路面以上) */
  mountingHeight: number;
  /** 横向偏移 m: 单排=距中心线位置; 双排=两侧距中心线距离 */
  lateralOffset: number;
  rows: 1 | 2;
  /** 偏角 deg, 正=逆光 */
  tiltDeg: number;
  /** 调光系数 0..1 */
  dimLevel: number;
}

export interface LightingScheme {
  id: string;
  name: string;
  tunnelId: string;
  segments: SegmentConfig[];
  updatedAt: number;
}

/** 布灯展开后的单灯实例 */
export interface LampInstance {
  x: number;
  y: number;
  z: number;
  tiltDeg: number;
  fluxScale: number;
  luminaireId: string;
  photometryId: string;
  powerW: number;
  segmentId: string;
}

export interface RoadPoint {
  x: number;
  y: number;
  /** 水平照度 lux */
  E: number;
  /** 路面亮度 cd/m² (灯光部分) */
  L: number;
  /** 洞口日光渗透贡献的亮度 cd/m² */
  daylightL: number;
}

export interface WallPoint {
  x: number;
  z: number;
  side: -1 | 1;
  /** 垂直照度 lux */
  E: number;
  L: number;
}

export interface SegmentResult {
  segmentId: string;
  kind: SegmentKind;
  avgL: number;
  maxL: number;
  minL: number;
  /** 总均匀度 U0 = Lavg/Lmax */
  u0: number;
  /** 纵向均匀度 Ul = 纵向 Lmin/Lmax (车道中心线) */
  ul: number;
  avgE: number;
  wallAvgL: number;
  lampCount: number;
  /** 实际功率 W (含调光) */
  powerW: number;
  /** 日能耗 kWh (24h) */
  energyKwhPerDay: number;
  flickerHz: number;
  flickerAlarm: boolean;
}

export interface ComputeResult {
  road: RoadPoint[];
  walls: WallPoint[];
  segments: SegmentResult[];
  /** 路面网格尺寸 */
  nx: number;
  ny: number;
  totalPowerW: number;
  totalEnergyKwhPerDay: number;
}

/** 黑洞效应量化结果 */
export interface BlackHoleResult {
  /** 驾驶员位置 m */
  driverX: number;
  /** 20° 视场平均亮度 (等效光幕) cd/m² */
  l20: number;
  /** 眩光附加光幕亮度 cd/m² */
  lv: number;
  /** 等效光幕亮度 cd/m² */
  leq: number;
  /** 规范要求入口段亮度 k*L20 cd/m² */
  requiredLth: number;
  /** 入口段实际平均亮度 cd/m² */
  actualLth: number;
  /** 比值 actual/required, >=1 合格 */
  ratio: number;
  pass: boolean;
  /** 视场内各背景面积占比 */
  fractions: { sky: number; mountain: number; road: number; portal: number };
}

export interface DriveState {
  /** 车辆位置 m */
  x: number;
  /** 车速 km/h */
  speedKmh: number;
  /** 当前适应亮度 cd/m² */
  adaptationL: number;
  /** 视场实时平均亮度 cd/m² */
  fieldL: number;
  playing: boolean;
}

export interface ScenarioRuntime {
  conditionId: string;
  /** 各段自动选中的调光档位 map: segmentId -> dimLevel */
  dimMap: Record<string, number>;
}
