/**
 * 道路建置用：以遊戲本身的地形函式取樣高度（含細部起伏、機場與地標場地壓平），
 * 讓離線算出的橋面高度與執行期的地面一致。由 build_roads_v02.py 呼叫。
 *
 * 用法：node --import tsx tools/world/sample_terrain_heights.ts <輸入.f64> <輸出.f64>
 * 輸入為 x, z 交錯的 Float64；輸出每點兩個 Float64：地面高度、障礙物頂端允許的最高海拔（進場面，無限制時為 1e9，淨空處為 −1e9）。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { approachCeiling, loadWorldData, loadTilesAround, sampleTerrainHeight } from '../../src/sim/terrainData';

const [, , input, output] = process.argv;
const base = new URL('../../public/world/', import.meta.url).href;
globalThis.fetch = (async (url: string | URL) => {
  try {
    return new Response(await readFile(new URL(String(url))));
  } catch {
    return new Response(null, { status: 404 });
  }
}) as typeof fetch;

if (!(await loadWorldData(base))) throw new Error('無法載入世界資料');
await loadTilesAround(0, 100000, 400000);
const buf = await readFile(input);
const pts = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8);
const out = new Float64Array(pts.length);
for (let i = 0; i < pts.length; i += 2) {
  out[i] = sampleTerrainHeight(pts[i], pts[i + 1]);
  out[i + 1] = Math.max(-1e9, Math.min(1e9, approachCeiling(pts[i], pts[i + 1])));
}
await writeFile(output, new Uint8Array(out.buffer));
console.log(`取樣 ${pts.length / 2} 點`);
