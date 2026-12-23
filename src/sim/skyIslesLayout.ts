import raw from './skyIslesLayout.json';

/**
 * 浮光群島配置（虛構奇幻區域）：遊戲端、任務、地圖與建模腳本（tools/blender/sky_isles）共用同一份 JSON。
 * 只含純資料與換算，不依賴 three.js，供物理、任務與測試匯入。
 */
export interface SkyFallSpec {
  angle: number;
  width: number;
}

export interface SkyIsleSpec {
  id: string;
  /** 相對 center 的位置（公尺，+X 東、+Z 南）與島面海拔 */
  x: number;
  z: number;
  alt: number;
  r: number;
  depth: number;
  falls?: SkyFallSpec[];
}

export interface SkyRingSpec {
  name: string;
  x: number;
  z: number;
  alt: number;
  heading_deg: number;
  inner_r: number;
  kind: 'ring' | 'gate';
}

export interface SkyIslesLayout {
  id: string;
  name: string;
  fictional: boolean;
  center: { x: number; z: number };
  radius_m: number;
  isles: SkyIsleSpec[];
  tree: { isle: string; x: number; z: number; height: number };
  sanctuary: { isle: string; angle: number; q: number };
  rings: SkyRingSpec[];
}

export const SKY_ISLES = raw as unknown as SkyIslesLayout;

export interface SkyRingWorld extends SkyRingSpec {
  worldX: number;
  worldZ: number;
}

/** 航路光環（含星環門）的世界座標，依通過順序排列 */
export function skyRings(): SkyRingWorld[] {
  return SKY_ISLES.rings.map((r) => ({ ...r, worldX: SKY_ISLES.center.x + r.x, worldZ: SKY_ISLES.center.z + r.z }));
}

/** 世界座標到群島中心的水平距離（公尺） */
export function skyIslesDistance(x: number, z: number): number {
  return Math.hypot(x - SKY_ISLES.center.x, z - SKY_ISLES.center.z);
}

/** 可飛行範圍由群島中心往北延伸的距離（公尺） */
export const SKY_ISLES_BOUNDS_M = 16000;

/** 以群島為主題的任務編號：進行中即使關閉「奇幻元素」仍顯示群島 */
export const SKY_ISLES_MISSION_ID = 'fantasy-sky-isles';
