/**
 * 近景樹的顯示範圍：每個植被格子再切成 4×4 小塊，只把相機附近小塊的樹放進近景緩衝。
 *
 * 近景模型每棵數百個三角面，超出 nearM 的樹在著色器裡會縮成一點、畫面上看不到，但頂點照樣要算。
 * 以整個格子（192 m）為單位時，nearM 200 m 會載入約 2.8 倍面積的樹；細分後約 1.6 倍，畫面不變。
 * 只有一部分在範圍內的小塊，再由 vegetationSystem 逐棵挑選。
 */

/** 每邊切成幾塊（小塊編號存成位元遮罩，最多 5） */
export const NEAR_TILES = 4;
/** 相機移動超過此距離才重新判斷（公尺）；判斷時已預留這段距離，移動途中不會缺樹 */
export const NEAR_STEP_M = 24;

/** 樹根在格子內的小塊編號（dx、dz 為距格子西北角的公尺數） */
export function nearTileOf(dx: number, dz: number, cellM: number): number {
  const i = Math.max(0, Math.min(NEAR_TILES - 1, Math.floor((dx / cellM) * NEAR_TILES)));
  const j = Math.max(0, Math.min(NEAR_TILES - 1, Math.floor((dz / cellM) * NEAR_TILES)));
  return j * NEAR_TILES + i;
}

/** 各小塊樹根的最低與最高點（低、高交錯）；沒有樹的小塊低點大於高點 */
export function nearTileHeights(n: number, tileAt: (i: number) => number, y: Float32Array): Float32Array {
  const out = new Float32Array(NEAR_TILES * NEAR_TILES * 2);
  for (let t = 0; t < out.length; t += 2) {
    out[t] = Infinity;
    out[t + 1] = -Infinity;
  }
  for (let i = 0; i < n; i++) {
    const t = tileAt(i) * 2;
    if (y[i] < out[t]) out[t] = y[i];
    if (y[i] > out[t + 1]) out[t + 1] = y[i];
  }
  return out;
}

/** 與相機距離小於 reach 的小塊（位元遮罩）；高度用各小塊樹根的實際範圍，陡坡上下的樹才不會誤判 */
export function nearTileMask(camX: number, camY: number, camZ: number, x0: number, z0: number, cellM: number, heights: Float32Array, reach: number): number {
  const s = cellM / NEAR_TILES;
  let mask = 0;
  for (let t = 0; t < NEAR_TILES * NEAR_TILES; t++) {
    const lo = heights[t * 2];
    const hi = heights[t * 2 + 1];
    if (lo > hi) continue;
    const x = x0 + (t % NEAR_TILES) * s;
    const z = z0 + Math.floor(t / NEAR_TILES) * s;
    const dx = Math.max(0, x - camX, camX - x - s);
    const dy = Math.max(0, lo - camY, camY - hi);
    const dz = Math.max(0, z - camZ, camZ - z - s);
    if (dx * dx + dy * dy + dz * dz < reach * reach) mask |= 1 << t;
  }
  return mask;
}
