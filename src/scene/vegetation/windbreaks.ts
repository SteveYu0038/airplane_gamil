// 農田防風林：與東北季風垂直的木麻黃林帶（金門）。
//
// 只決定位置與樹高，繪製交給 VegetationSystem.plant()：近景模型、遠景圖集與樹影都和周邊樹林相同，
// 樹根隨地形、並避開房屋、道路與水面（PlantedTree.onGround）。
// 林帶的間距、長度與比例為遊戲設定，不代表實際林帶位置，需驗證。

import { LANDCOVER, getWorldLayout, isInAirfield, isInAnyRunwayCorridor, isInLandmarkSite, sampleLandcover } from '../../sim/terrainData';
import type { PlantedTree } from './vegetationSystem';
import { hash2, Species } from './vegetationRules';

/** 林帶走向（單位向量，世界 X 向東、Z 向南）：西北—東南，與東北季風垂直 */
const ALONG = Math.SQRT1_2;
/** 林帶之間的距離、每段長度與有林帶的比例 */
const ROW_M = 240;
const SEGMENT_M = 160;
const SEGMENT_SHARE = 0.3;
/** 同一段內的株距 */
const TREE_M = 5;
/** 缺株比例 */
const GAP = 0.12;
/** 離機場圍界的最小距離（與 VegetationSystem 的樹木相同） */
const AIRFIELD_GAP_M = 26;

export interface WindbreakArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** 區域內農田上的林帶；y 由植被系統依地形決定，這裡填 0 */
export function windbreakRows(area: WindbreakArea, isField: (x: number, z: number) => boolean): PlantedTree[] {
  const out: PlantedTree[] = [];
  // p＝沿林帶、q＝垂直林帶（朝東北）
  const p0 = Math.floor(((area.minX + area.minZ) * ALONG) / SEGMENT_M);
  const p1 = Math.ceil(((area.maxX + area.maxZ) * ALONG) / SEGMENT_M);
  const q0 = Math.floor(((area.minX - area.maxZ) * ALONG) / ROW_M);
  const q1 = Math.ceil(((area.maxX - area.minZ) * ALONG) / ROW_M);
  const n = Math.floor(SEGMENT_M / TREE_M);
  for (let j = q0; j <= q1; j++) {
    for (let i = p0; i < p1; i++) {
      if (hash2(i, j, 71) >= SEGMENT_SHARE) continue;
      // 相鄰林帶略為錯開，不會整片等距
      const q = (j + 0.5 + (hash2(i >> 2, j, 72) - 0.5) * 0.4) * ROW_M;
      for (let k = 0; k < n; k++) {
        if (hash2(i * n + k, j, 73) < GAP) continue;
        const p = i * SEGMENT_M + (k + 0.5 + (hash2(i * n + k, j, 74) - 0.5) * 0.5) * TREE_M;
        const w = q + (hash2(i * n + k, j, 75) - 0.5) * 2.4;
        const x = (p + w) * ALONG;
        const z = (p - w) * ALONG;
        if (x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ || !isField(x, z)) continue;
        out.push({ x, y: 0, z, h: 8.5 + hash2(i * n + k, j, 76) * 4.5, species: Species.Casuarina, onGround: true });
      }
    }
  }
  return out;
}

/** 金門的農田林帶；沒有金門區域資料時為空 */
export function kinmenWindbreaks(): PlantedTree[] {
  const region = getWorldLayout()?.regions?.find((r) => r.id === 'kinmen');
  if (!region) return [];
  const cx = region.projection.anchor_game_x;
  const cz = region.projection.anchor_game_z;
  return windbreakRows(
    { minX: cx - 14000, maxX: cx + 12000, minZ: cz - 9000, maxZ: cz + 5000 },
    (x, z) => sampleLandcover(x, z) === LANDCOVER.farmland && !isInAnyRunwayCorridor(x, z) && !isInAirfield(x, z, AIRFIELD_GAP_M) && !isInLandmarkSite(x, z, 5)
  );
}
