import { tdHash, tdNoise } from '../mountainRules';

/**
 * 市中心停車場的車格位置：與地面著色器（terrainLand.ts 的 tdZone、tdTownGround、tdCityPaving）使用相同公式，
 * 車輛才會停在畫出來的車格內。改動任一邊時要一起改（streetPlan.test.ts 檢查公式）。
 */

/** tdZone(pos, 420)：旋轉後的區內座標、區塊編號與區內 x 軸方向 */
export function townZone(x: number, z: number): { qx: number; qz: number; ix: number; iz: number; c: number; s: number } {
  const size = 420;
  const wx = x + (tdNoise(x / 260 + 2.7, z / 260 + 2.7) - 0.5) * size * 0.45;
  const wz = z + (tdNoise(x / 260 + 88.1, z / 260 + 88.1) - 0.5) * size * 0.45;
  const ix = Math.floor(wx / size);
  const iz = Math.floor(wz / size);
  const a = (tdHash(ix + 5, iz + 5) - 0.5) * 1.9;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const off = tdHash(ix + 9, iz + 9) * 700;
  return { qx: c * x + s * z + off, qz: c * z - s * x + off, ix, iz, c, s };
}

const LOT_W = 17;
const LOT_D = 23;
const BAY_W = 2.5;
/** 兩排車格的中心（公尺，自街廓下緣起） */
const ROWS = [4, 17] as const;
/** 市中心草地比例的上限（tdTownGround 的 wild）：高於此值的街廓一定是鋪面 */
const WILD_MAX = 0.32;

export interface Bay {
  x: number;
  z: number;
  /** 車格長軸方向 */
  dx: number;
  dz: number;
}

/** 矩形內的停車場車格；core 為市中心程度，skip 為不鋪柏油的範圍（石板廣場） */
export function parkingBays(r: { minX: number; minZ: number; maxX: number; maxZ: number }, core: (x: number, z: number) => number, skip: (x: number, z: number) => boolean): Bay[] {
  const out: Bay[] = [];
  const seen = new Set<string>();
  const step = 8;
  for (let px = r.minX + step / 2; px < r.maxX; px += step) {
    for (let pz = r.minZ + step / 2; pz < r.maxZ; pz += step) {
      const t = townZone(px, pz);
      const gx = Math.floor(t.qx / LOT_W);
      const gz = Math.floor(t.qz / LOT_D);
      const key = `${t.ix},${t.iz},${gx},${gz}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = tdHash(gx + t.ix * 13, gz + t.iz * 13);
      if (kind < 0.1 || kind >= 0.42 || tdHash(gx + t.ix * 13 + 90, gz + t.iz * 13 + 90) < WILD_MAX) continue;
      if (core(px, pz) < 0.9 || skip(px, pz)) continue;
      const off = t.qx - (t.c * px + t.s * pz);
      for (let k = Math.ceil((gx * LOT_W) / BAY_W); (k + 1) * BAY_W <= (gx + 1) * LOT_W; k++) {
        for (const row of ROWS) {
          const u = (k + 0.5) * BAY_W - off;
          const v = gz * LOT_D + row - off;
          const x = t.c * u - t.s * v;
          const z = t.s * u + t.c * v;
          if (x < r.minX || x >= r.maxX || z < r.minZ || z >= r.maxZ) continue;
          const at = townZone(x, z);
          if (at.ix === t.ix && at.iz === t.iz && !skip(x, z)) out.push({ x, z, dx: -t.s, dz: t.c });
        }
      }
    }
  }
  return out;
}
