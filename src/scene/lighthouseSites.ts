import { getWorldLayout } from '../sim/terrainData';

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

export interface LighthouseSite {
  id: string;
  x: number;
  z: number;
}

/**
 * 燈塔：北海岸、東北角、高雄港口。lon／lat 為原定位置（依公開資料概略設定，需驗證），
 * x／z 為實際擺放的遊戲座標。
 *
 * 位置以全部細部地形離線挑選（院落平緩、臨海的高處）後固定，不在執行時搜尋：
 * 執行時只載入總覽地形，兩者在海岸邊相差數公尺，海岸線改版後會選到實際泡水的位置。
 * 更換地形資料後由 seaScenery.test.ts 檢查，不合格時重新挑選。
 * 旗後原址的山丘不在地形資料內，改放在港口北側的岬角。
 */
export const LIGHTHOUSES: ReadonlyArray<LighthouseSite & { lon: number; lat: number }> = [
  { id: 'fugui_cape', lon: 121.5365, lat: 25.2975, x: 15510, z: -10250 },
  { id: 'bitou_cape', lon: 121.9225, lat: 25.1285, x: 34790, z: -1280 },
  { id: 'sandiao_cape', lon: 121.9962, lat: 25.0097, x: 38550, z: 5310 },
  { id: 'qihou', lon: 120.2695, lat: 22.6145, x: -48820, z: 137140 },
];

/** 院落半徑（公尺）：圍牆外緣到塔心 */
export const LIGHTHOUSE_YARD_M = 16;

/** 是否在燈塔院落內（含 margin 外擴）：房屋、樹木不放置 */
export function isNearLighthouse(x: number, z: number, margin = 0): boolean {
  if (!getWorldLayout()) return false;
  const r = LIGHTHOUSE_YARD_M + margin;
  return LIGHTHOUSES.some((s) => Math.abs(x - s.x) < r && Math.abs(z - s.z) < r && Math.hypot(x - s.x, z - s.z) < r);
}
