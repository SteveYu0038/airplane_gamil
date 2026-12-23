import { getWorldLayout, sampleTerrainHeight } from '../sim/terrainData';

/**
 * 燈塔位置（純函式，可單元測試），供燈塔模型與周邊房屋、樹木避讓共用。
 */

/** 台灣本島投影（水平 0.5 倍）：經緯度 → 遊戲座標（與 tools/world 腳本一致） */
export function taiwanLonLatToGame(lon: number, lat: number): { x: number; z: number } {
  return {
    x: (lon - 121.2328) * 111320 * Math.cos((25.0777 * Math.PI) / 180) * 0.5,
    z: 1380 + (25.0777 - lat) * 110950 * 0.5,
  };
}

/** 燈塔：北海岸、東北角、高雄港口（經緯度依公開資料概略設定，需驗證） */
export const LIGHTHOUSES = [
  { id: 'fugui_cape', lon: 121.5365, lat: 25.2975 },
  { id: 'bitou_cape', lon: 121.9225, lat: 25.1285 },
  { id: 'sandiao_cape', lon: 121.9962, lat: 25.0097 },
  { id: 'qihou', lon: 120.2695, lat: 22.6145 },
] as const;

export interface LighthouseSite {
  id: string;
  x: number;
  z: number;
}

/** 院落半徑（公尺）：圍牆外緣到塔心 */
const YARD_M = 16;
const SEARCH_M = 600;
const FALLBACK_M = 1500;
const LAND_M = 3;

function resolve(lon: number, lat: number): { x: number; z: number } | null {
  const p = taiwanLonLatToGame(lon, lat);
  let best: { x: number; z: number } | null = null;
  let bestScore = -Infinity;
  for (let r = 0; r <= FALLBACK_M; r += 100) {
    // 600 m 內挑臨海的高處（燈塔多設在岬角或港口旁的小丘）；都沒有時才往外找最近的陸地
    if (r > SEARCH_M && best) break;
    for (let a = 0; a < (r === 0 ? 1 : 16); a++) {
      const x = p.x + Math.cos((a / 16) * Math.PI * 2) * r;
      const z = p.z + Math.sin((a / 16) * Math.PI * 2) * r;
      const y = sampleTerrainHeight(x, z);
      if (y <= LAND_M) continue;
      let sea = false;
      for (let k = 0; k < 8 && !sea; k++) sea = sampleTerrainHeight(x + Math.cos((k / 8) * Math.PI * 2) * 400, z + Math.sin((k / 8) * Math.PI * 2) * 400) < 0;
      const score = Math.min(y, 90) - r * 0.02 + (sea ? 40 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
  }
  return best;
}

let cache: { layout: unknown; sites: LighthouseSite[] } | null = null;

/** 各燈塔的位置；每份世界資料只決定一次，之後載入細部地形也不會移動 */
export function lighthouseSites(): readonly LighthouseSite[] {
  const layout = getWorldLayout();
  if (!cache || cache.layout !== layout) {
    cache = {
      layout,
      sites: LIGHTHOUSES.flatMap(({ id, lon, lat }) => {
        const p = resolve(lon, lat);
        return p ? [{ id, ...p }] : [];
      }),
    };
  }
  return cache.sites;
}

/** 是否在燈塔院落內（含 margin 外擴）：房屋、樹木不放置 */
export function isNearLighthouse(x: number, z: number, margin = 0): boolean {
  if (!getWorldLayout()) return false;
  const r = YARD_M + margin;
  return lighthouseSites().some((s) => Math.abs(x - s.x) < r && Math.abs(z - s.z) < r && Math.hypot(x - s.x, z - s.z) < r);
}
