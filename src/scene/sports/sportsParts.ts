/** 運動場館的部位代碼，sportsMesh.ts 與 sportsMaterial.ts 共用。net 以後為鏤空的部位（圍網、欄杆），不投影 */
export const SportPart = {
  seats: 0, concrete: 1, facade: 2, parapet: 3, canopy: 4, canopyUnder: 5, white: 6, pole: 7, shellWall: 8, shellRoof: 9, vaultWall: 10, vaultRoof: 11, solar: 12, roofUnder: 13, lamp: 14, padded: 15, plastic: 16, tileWall: 17,
  hedge: 18, granite: 19, sign: 20, backboard: 21, rim: 22, cloth: 23, inner: 24, scoreFace: 25, turf: 26, coping: 27, foulPole: 28,
  net: 40, chain: 41, screen: 42, bars: 43, highnet: 44, slideGate: 45,
} as const;

/** 此代碼以後的部位由透明度決定覆蓋率 */
export const OPEN_PART = 40;

/** 夜間點亮的設施把亂數加 1 */
export const litSeed = (seed: number, lit: boolean): number => (lit ? seed + 1 : seed);
