import { sampleTerrainHeight } from '../../../sim/terrainData';

/** 主題島地形網格的格距（公尺）：與 terrainStreamer.ts 的 CHUNK_SIZE／ISLE_CELLS 相同 */
export const MESH_M = 25;

/**
 * 主題島地面高度：依地形網格的三角形內插，建物與步道才會貼著實際畫出來的地面，
 * 而不是資料本身的平滑曲面。每格沿 (i+1, j)–(i, j+1) 對角線切成兩個三角形，與地形區塊相同。
 */
export function meshGround(): (x: number, z: number) => number {
  const memo = new Map<number, number>();
  const node = (i: number, j: number): number => {
    const k = (i + 16384) * 32768 + (j + 16384);
    let h = memo.get(k);
    if (h === undefined) memo.set(k, (h = sampleTerrainHeight(i * MESH_M, j * MESH_M)));
    return h;
  };
  return (x, z) => {
    const [gx, gz] = [x / MESH_M, z / MESH_M];
    const [i, j] = [Math.floor(gx), Math.floor(gz)];
    const [u, v] = [gx - i, gz - j];
    const [b, c] = [node(i + 1, j), node(i, j + 1)];
    if (u + v <= 1) {
      const a = node(i, j);
      return a + (b - a) * u + (c - a) * v;
    }
    const d = node(i + 1, j + 1);
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  };
}
