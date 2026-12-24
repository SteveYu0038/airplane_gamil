/**
 * 主題島建築的表面（第七輪第六批）。每個頂點帶材質編號、明暗、夜間發光、參數與一個底色，
 * 紋理全部由 isleMaterial.ts 即時計算，不使用貼圖。
 */
export const M = {
  /** 粉刷牆、石灰牆 */
  plaster: 0,
  /** 紅磚（順砌與丁砌交錯） */
  brick: 1,
  /** 方整石 */
  ashlar: 2,
  /** 亂石砌 */
  rubble: 3,
  /** 直向木板；param 1＝橫向雨淋板 */
  plank: 4,
  /** 梁柱等整支木料 */
  timber: 5,
  /** S 形紅瓦；uv 的 v 沿坡面 */
  pantile: 6,
  /** 石板瓦、木瓦 */
  slate: 7,
  /** 茅草 */
  thatch: 8,
  /** 草皮屋頂 */
  turf: 9,
  /** 玻璃窗：uv 為 0～1，底色＝窗框，param＝分格樣式 */
  glass: 10,
  /** 金箔、金屬 */
  metal: 11,
  /** 土坯 */
  adobe: 12,
  /** 日式燻瓦：筒瓦與板瓦相間 */
  kawara: 13,
  /** 格子門窗與紙窗：夜間整面透光 */
  shoji: 14,
  /** 帆布、布篷；param＝條紋寬度（0.1 m，0＝素面） */
  cloth: 15,
  /** 釉面磚（穹頂、門廳），星形格紋 */
  tile: 16,
  /** 卵石、石板鋪面 */
  cobble: 17,
  /** 樹籬、藤蔓、盆栽 */
  leaf: 18,
  /** 竹編、草編牆 */
  weave: 19,
  /** 池水、運河 */
  water: 20,
  /** 燈面：夜間發光 */
  lamp: 21,
} as const;

/** 表面：材質編號、底色（sRGB）、參數 0～127、明暗 0～1、夜間發光 0～1 */
export interface Skin {
  readonly id: number;
  readonly tint: number;
  readonly param: number;
  readonly shade: number;
  readonly glow: number;
  /** 底色乘上該棟的塗裝色（同一模型可有不同牆色） */
  readonly paint: boolean;
}

export const skin = (id: number, tint = 0xffffff, opt: Partial<Omit<Skin, 'id' | 'tint'>> = {}): Skin => ({ id, tint, param: 0, shade: 1, glow: 0, paint: false, ...opt });
/** 換底色 */
export const tinted = (s: Skin, tint: number): Skin => ({ ...s, tint });
export const shaded = (s: Skin, shade: number): Skin => ({ ...s, shade });

/** 窗框分格樣式（glass 的 param），順序與 isleMaterial.ts 的 isPanes 一致：直格 × 橫格 */
export const PANES = { one: 0, two: 1, four: 2, six: 3, eight: 4, twelve: 5, tall: 6, lead: 7 } as const;
