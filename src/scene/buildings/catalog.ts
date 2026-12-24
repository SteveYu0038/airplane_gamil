import { FACADE_TYPES, type FacadeType } from './facadeAtlas';

/**
 * 城市套件各款建築的規格：底面尺寸、高度與底色。配置（城市、市郊）與繪製共用。
 * 數值與 tools/blender/build_city_kit_v04.py 一致；種類為遊戲設定，非實際建物資料。
 */

/** 各類建築的寬、深（公尺，與套件外框一致；深度不含前埕） */
export const FOOTPRINT: Record<FacadeType, { w: number; d: number }> = {
  TW_Apartment_5F_A: { w: 18.4, d: 15.4 },
  TW_Apartment_6F_B: { w: 20.2, d: 16.2 },
  TW_Apartment_4F_C: { w: 17.4, d: 14.4 },
  TW_Townhouse_Row: { w: 24.0, d: 16.4 },
  TW_Arcade_Row: { w: 24.8, d: 14.8 },
  TW_Apartment_8F_D: { w: 24.4, d: 18.4 },
  TW_Huasha_12F: { w: 28.4, d: 20.4 },
  TW_South_Townhouse_Row: { w: 24.0, d: 16.4 },
  TW_South_Arcade_Row: { w: 24.8, d: 14.8 },
  TW_Baroque_Row: { w: 24.6, d: 16.6 },
  TW_Residential_20F: { w: 32.0, d: 24.2 },
  TW_Office_28F: { w: 32.0, d: 32.0 },
  TW_Factory_Metal: { w: 29.0, d: 32.0 },
  TW_Sanheyuan: { w: 27.2, d: 30.0 },
  TW_Office_Glass_24F: { w: 40.0, d: 35.2 },
  TW_Office_Stone_16F: { w: 29.1, d: 25.1 },
  TW_Residential_30F: { w: 30.0, d: 22.0 },
  TW_Complex_15F: { w: 48.4, d: 17.4 },
  TW_Mall_9F: { w: 47.0, d: 40.9 },
  TW_Minnan_House: { w: 16.1, d: 17.1 },
  TW_Coral_House: { w: 16.1, d: 17.1 },
  TW_Yanglou: { w: 16.0, d: 13.6 },
  TW_Shop_Narrow_4F: { w: 4.9, d: 11.6 },
  TW_Shop_Narrow_5F: { w: 5.5, d: 11.8 },
  TW_Shop_Duo_3F: { w: 9.6, d: 12.0 },
  TW_Walkup_5F_E: { w: 11.9, d: 12.2 },
  TW_Corner_7F: { w: 14.6, d: 14.7 },
  TW_Office_Small_10F: { w: 12.6, d: 14.8 },
  TW_Elevator_9F: { w: 22.8, d: 16.4 },
  TW_Hotel_14F: { w: 14.6, d: 19.0 },
  TW_Residential_26F_B: { w: 26.4, d: 24.6 },
  TW_Office_Slab_18F: { w: 44.0, d: 20.7 },
};

/** 高樓與中高樓的原始高度（公尺）：依配置的高度縮放，並判斷進場面淨空 */
export const TOWER_HEIGHT_M: Partial<Record<FacadeType, number>> = {
  TW_Huasha_12F: 43,
  TW_Residential_20F: 68.5,
  TW_Office_28F: 111.4,
  TW_Office_Glass_24F: 98,
  TW_Office_Stone_16F: 73,
  TW_Residential_30F: 110.6,
  TW_Complex_15F: 54.4,
  TW_Mall_9F: 49,
  TW_Office_Small_10F: 40,
  TW_Elevator_9F: 33,
  TW_Hotel_14F: 50,
  TW_Residential_26F_B: 97,
  TW_Office_Slab_18F: 76,
};

export type Tint = readonly [number, number, number];

/** 外牆底色的微調（乘在貼圖上）：洗石子、磁磚與水泥的深淺與冷暖 */
export const TINTS: ReadonlyArray<Tint> = [
  [1, 1, 1],
  [1.06, 1.02, 0.95],
  [0.88, 0.88, 0.88],
  [1.02, 0.95, 0.88],
  [0.92, 0.96, 1],
  [0.8, 0.79, 0.76],
  [1.08, 1.06, 1.02],
];
/** 高樓外牆：玻璃帷幕偏藍、石材偏暖或偏灰 */
export const TOWER_TINTS: ReadonlyArray<Tint> = [
  [1, 1, 1],
  [0.9, 0.96, 1.05],
  [1.08, 1.03, 0.95],
  [0.82, 0.83, 0.85],
  [1.1, 1.09, 1.07],
  [0.94, 0.9, 0.84],
  [1.14, 0.94, 0.84],
  [1.24, 1.21, 1.16],
  [0.74, 0.8, 0.88],
  [0.9, 1.02, 0.95],
];
export const METAL_TINTS: ReadonlyArray<Tint> = [
  [1, 1, 1],
  [0.78, 0.92, 1.15],
  [0.8, 1.05, 0.92],
  [1.08, 1.06, 1],
  [0.86, 0.84, 0.82],
];

export const TYPE_INDEX: ReadonlyMap<FacadeType, number> = new Map(FACADE_TYPES.map((t, i) => [t, i]));

export type Weighted = ReadonlyArray<readonly [FacadeType, number]>;

/** 依權重抽選；r 為 0–1 的亂數 */
export function weighted(list: Weighted, r: number): FacadeType {
  const sum = list.reduce((s, [, w]) => s + w, 0);
  let t = r * sum;
  for (const [n, w] of list) if ((t -= w) <= 0) return n;
  return list[list.length - 1][0];
}
