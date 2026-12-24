/** 高塔與遊樂設施的部位代碼，towerMesh.ts、rideMesh.ts 與 towerMaterial.ts 共用。lattice 以後為鏤空的部位，不投影 */
export const TowerPart = {
  steel: 0, white: 1, red: 2, concrete: 3, pole: 4, antenna: 5, hut: 6, radome: 7, block: 8, tank: 9, siloSteel: 10, siloConcrete: 11, coneRoof: 12, wood: 13, woodRoof: 14, deck: 15,
  cabin: 16, haltWall: 17, haltRoof: 18, rail: 19, support: 20, car: 21, seat: 22, rim: 23, leg: 24, lamp: 25, copper: 26, rubber: 27, hub: 28, soot: 29,
  lattice: 40, latticeRed: 41, latticeWhite: 42, handrail: 43, ladder: 44, fence: 45, truss: 46,
} as const;

/** 此代碼以後的部位由透明度決定覆蓋率 */
export const OPEN_PART = 40;
