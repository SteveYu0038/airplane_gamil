/** 廟宇、佛寺、教堂的部位代碼，與 templeMaterial.ts 一致 */
export const TemplePart = {
  /** 琉璃瓦（廟宇）、佛寺屋瓦、紅瓦（祠堂）、灰瓦 */
  tile: 0,
  zenTile: 1,
  clayTile: 2,
  greyTile: 3,
  /** 屋脊的剪黏與脊飾 */
  ridge: 4,
  /** 廟宇正面、側面與背面 */
  front: 5,
  side: 6,
  /** 臺基、石欄杆、鋪面、石階 */
  stone: 7,
  paving: 8,
  stairs: 9,
  column: 10,
  /** 簷下的彩繪枋與斗栱 */
  beam: 11,
  lantern: 12,
  /** 樓閣式廟宇的樓層 */
  storey: 13,
  /** 佛寺的牆面與正面 */
  zenWall: 14,
  zenFront: 15,
  /** 祠堂的紅磚牆與正面 */
  brickWall: 16,
  brickFront: 17,
  churchWall: 18,
  churchFront: 19,
  churchRoof: 20,
  cross: 21,
  dome: 22,
  flat: 23,
  furnace: 24,
  /** 附屬樓房、教會大樓 */
  annexWall: 25,
  /** 鐵皮雨棚 */
  canopy: 26,
} as const;
