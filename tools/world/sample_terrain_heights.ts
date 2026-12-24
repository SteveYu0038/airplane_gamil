/**
 * 道路建置用：以遊戲本身的地形函式取樣高度（含細部起伏、機場與地標場地壓平），
 * 讓離線算出的橋面高度與執行期的地面一致。由 build_roads_v06.py 呼叫。
 *
 * 用法：node --import tsx tools/world/sample_terrain_heights.ts <輸入.f64> <輸出.f64>
 * 輸入為 x, z 交錯的 Float64；輸出每點三個 Float64：
 * 地面高度、障礙物頂端允許的最高海拔（進場面，無限制時為 1e9，淨空處為 −1e9）、
 * 執行期是否不鋪路（1＝機場、港區或地標場地內；淡江大橋的場地除外，兩端的引橋要維持高度）。
 * 加上第三個參數 cover 時，每點多輸出第四個值：畫面用的地表分類（sampleGroundCover）。
 * 再加上第四個參數 all 時，淡江大橋的場地也算在內（放置建物時使用）。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { approachCeiling, getAirportBlendFactor, isAirfieldGround, isInLandmarkSite, loadWorldData, loadTilesAround, sampleGroundCover, sampleTerrainHeight } from '../../src/sim/terrainData';
import { isInPortYard } from '../../src/scene/portLayout';

const [, , input, output, extra, sites] = process.argv;
const cols = extra === 'cover' ? 4 : 3;
const base = new URL('../../public/world/', import.meta.url).href;
globalThis.fetch = (async (url: string | URL) => {
  // 重建時，廠區整平（v16）與地表分類（v17）之前的步驟使用當時已有的配置檔
  for (const file of [String(url), String(url).replace('world_layout_v18', 'world_layout_v16'), String(url).replace('world_layout_v18', 'world_layout_v15')]) {
    try {
      return new Response(await readFile(new URL(file)));
    } catch {
      // 檔案不存在：試下一個，都沒有就回傳 404
    }
  }
  return new Response(null, { status: 404 });
}) as typeof fetch;

if (!(await loadWorldData(base))) throw new Error('無法載入世界資料');
await loadTilesAround(0, 100000, 400000);
const buf = await readFile(input);
const pts = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8);
const n = pts.length / 2;
const out = new Float64Array(n * cols);
/** 淡江大橋（遊戲座標）：橋面由地標模型繪製 */
const DANJIANG = { x: 9290, z: -3900, r: 900 };
for (let i = 0; i < n; i++) {
  const x = pts[i * 2];
  const z = pts[i * 2 + 1];
  out[i * cols] = sampleTerrainHeight(x, z);
  out[i * cols + 1] = Math.max(-1e9, Math.min(1e9, approachCeiling(x, z)));
  const landmark = isInLandmarkSite(x, z) && (sites === 'all' || Math.hypot(x - DANJIANG.x, z - DANJIANG.z) > DANJIANG.r);
  out[i * cols + 2] = getAirportBlendFactor(x, z) < 0.999 || isAirfieldGround(x, z) || isInPortYard(x, z) || landmark ? 1 : 0;
  if (cols === 4) out[i * 4 + 3] = sampleGroundCover(x, z);
}
await writeFile(output, new Uint8Array(out.buffer));
console.log(`取樣 ${n} 點`);
