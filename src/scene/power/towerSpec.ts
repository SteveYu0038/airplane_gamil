/**
 * 輸電鐵塔的型式與尺寸（純資料，可單元測試）。單位為遊戲公尺，約為實際的 0.75 倍（與世界的垂直比例相近）。
 * 尺寸為推估值，不是實測；基本高度與塔腳尺寸要和 tools/world/build_power_v01.py 相同。
 *
 * 區域座標：原點在塔腳中心，+X 為橫擔方向，+Z 為線路方向。
 */
export const TOWER = { pole: 0, lattice69: 1, lattice161: 2, lattice345: 3, mono69: 4, mono161: 5, single: 6 } as const;
export const TOWER_TYPES = 7;

export interface CrossArm {
  /** 橫擔高度與半寬 */
  y: number;
  half: number;
  /** 0＝兩側；1、−1＝只有一側 */
  side: 0 | 1 | -1;
}

export interface TowerSpec {
  height: number;
  /** 塔腳半寬、塔身開始等寬的高度與半寬、塔頂半寬 */
  foot: number;
  waistY: number;
  waist: number;
  top: number;
  arms: readonly CrossArm[];
  /** 礙子連長度 */
  string: number;
  /** 架空地線的位置；負的一側由對稱得到。null＝沒有地線 */
  earth: { x: number; y: number } | null;
  /** 主材與斜材寬度 */
  leg: number;
  brace: number;
  body: 'lattice' | 'tube';
  /** 導線的等效寬度（m）：345 kV 為四根一束 */
  wire: number;
}

export const TOWER_SPECS: readonly TowerSpec[] = [
  { height: 11, foot: 0.2, waistY: 10, waist: 0.12, top: 0.12, arms: [{ y: 10, half: 0.85, side: 0 }], string: -0.3, earth: null, leg: 0.36, brace: 0.1, body: 'tube', wire: 0.03 },
  { height: 27, foot: 2.2, waistY: 15, waist: 0.75, top: 0.45, arms: [{ y: 16.3, half: 2.5, side: 0 }, { y: 18.9, half: 2.8, side: 0 }, { y: 21.5, half: 2.4, side: 0 }], string: 0.9, earth: { x: 0, y: 27 }, leg: 0.16, brace: 0.07, body: 'lattice', wire: 0.035 },
  { height: 36, foot: 3, waistY: 20, waist: 1.05, top: 0.6, arms: [{ y: 21.6, half: 3.6, side: 0 }, { y: 25.6, half: 4, side: 0 }, { y: 29.6, half: 3.4, side: 0 }], string: 1.4, earth: { x: 0, y: 36 }, leg: 0.2, brace: 0.085, body: 'lattice', wire: 0.05 },
  { height: 44, foot: 4.4, waistY: 23.5, waist: 1.5, top: 1, arms: [{ y: 25.4, half: 5.6, side: 0 }, { y: 31.4, half: 6.4, side: 0 }, { y: 37.4, half: 5.4, side: 0 }], string: 2.4, earth: { x: 4.4, y: 43.4 }, leg: 0.27, brace: 0.11, body: 'lattice', wire: 0.1 },
  { height: 25, foot: 0.5, waistY: 15, waist: 0.36, top: 0.2, arms: [{ y: 16.1, half: 2, side: 0 }, { y: 18.6, half: 2.2, side: 0 }, { y: 21.1, half: 1.9, side: 0 }], string: 0.9, earth: { x: 0, y: 25 }, leg: 0.3, brace: 0.16, body: 'tube', wire: 0.035 },
  { height: 33, foot: 0.65, waistY: 20, waist: 0.46, top: 0.24, arms: [{ y: 21.2, half: 2.7, side: 0 }, { y: 25, half: 3, side: 0 }, { y: 28.8, half: 2.6, side: 0 }], string: 1.4, earth: { x: 0, y: 33 }, leg: 0.4, brace: 0.2, body: 'tube', wire: 0.05 },
  { height: 30, foot: 2.4, waistY: 17, waist: 0.85, top: 0.5, arms: [{ y: 18.3, half: 3, side: 1 }, { y: 21.3, half: 3, side: -1 }, { y: 24.3, half: 2.8, side: 1 }], string: 1.1, earth: { x: 0, y: 30 }, leg: 0.18, brace: 0.075, body: 'lattice', wire: 0.04 },
];

/** 塔身半寬 */
export const bodyHalf = (s: TowerSpec, y: number): number => (y < s.waistY ? s.foot + ((s.waist - s.foot) * y) / s.waistY : s.waist + ((s.top - s.waist) * (y - s.waistY)) / (s.height - s.waistY));

/** 導線的掛點：第 level 層、side 側（+1 為 +X）。單回線塔與電桿每層只有一個位置 */
export function wireAt(type: number, level: number, side: 1 | -1, tension: boolean, out: { x: number; y: number; z: number }): typeof out {
  const s = TOWER_SPECS[type];
  if (type === TOWER.pole) {
    out.x = level === 0 ? 0.8 : level === 1 ? -0.25 : -0.8;
    out.y = s.arms[0].y - s.string;
    out.z = 0;
    return out;
  }
  const a = s.arms[level];
  out.x = a.half * (a.side || side);
  // 耐張塔的礙子連沿線路方向水平掛
  out.y = tension ? a.y - 0.12 - s.string * 0.1 : a.y - s.string;
  out.z = tension ? s.string : 0;
  return out;
}

/** 弧垂（遊戲公尺）；scale 為水平比例。與 build_power_v01.py 相同 */
export const SAG_PER_M2 = 6.7e-5;
export const SAG_MAX = 0.06;
export const sagOf = (length: number, scale: number): number => Math.min(SAG_PER_M2 * (length / scale) ** 2, SAG_MAX * length);
