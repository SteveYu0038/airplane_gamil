import type { QualityPreset } from '../engine/qualityProfiles';

/** 浮光群島的畫質分級：只影響本區域，離開後不佔用任何繪製 */
export interface SkyIslesQuality {
  /** 距離 LOD 倍率（越大越晚換成簡化模型） */
  lodScale: number;
  /** 小樹：完整模型距離、最遠距離（公尺） */
  treeNearM: number;
  treeFarM: number;
  /** 碎岩與水晶的最遠距離（公尺） */
  debrisFarM: number;
  /** 光點、雲霧、光羽數量 */
  motes: number;
  puffs: number;
  wings: number;
  /** 天鯨數量（含幼鯨） */
  whales: number;
}

export const SKY_ISLES_QUALITY: Readonly<Record<QualityPreset, SkyIslesQuality>> = Object.freeze({
  ultra: { lodScale: 1.5, treeNearM: 900, treeFarM: 14000, debrisFarM: 9000, motes: 1800, puffs: 150, wings: 260, whales: 4 },
  high: { lodScale: 1.15, treeNearM: 620, treeFarM: 10000, debrisFarM: 7000, motes: 1200, puffs: 110, wings: 180, whales: 4 },
  medium: { lodScale: 0.8, treeNearM: 340, treeFarM: 6500, debrisFarM: 4500, motes: 700, puffs: 70, wings: 110, whales: 3 },
  low: { lodScale: 0.5, treeNearM: 0, treeFarM: 3800, debrisFarM: 2600, motes: 250, puffs: 36, wings: 50, whales: 2 },
});

/** 軟體繪製（CI 煙霧測試）：只保留地形與主要建物 */
export const SKY_ISLES_SOFTWARE_GL: Readonly<SkyIslesQuality> = Object.freeze({
  lodScale: 0.2, treeNearM: 0, treeFarM: 1200, debrisFarM: 0, motes: 0, puffs: 0, wings: 0, whales: 1,
});

/** 開始下載模型的距離（相機到群島中心，公尺）；主機場約在 29 km 外，不會觸發 */
export const SKY_ISLES_LOAD_M = 27000;
/** 超過此距離整區隱藏；特效在隱藏前 3 km 內淡出 */
export const SKY_ISLES_SHOW_M = 26000;
