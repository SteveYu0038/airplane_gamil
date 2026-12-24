import { getWorldBaseUrl } from '../../sim/terrainData';
import type { YardItem } from '../harbor/yardData';
import { parseSites } from '../power/siteData';
import type { TileManifest } from '../tiles/tileFeed';

/**
 * 各地廟宇、佛寺、祠堂、教堂與清真寺的資料（第六輪補修二十九）。
 * 由 tools/world/build_temples_v01.py 產生，每 20 km 一塊，靠近才下載。
 * 位置與大小為 OpenStreetMap 與 CC BY 4.0 建物資料的衍生；類型、朝向、樓層、廟埕與附屬設施為推估。
 */
export const TEMPLE_DIR = 'temples/v01/';

/** 種類，與建置腳本一致 */
export const TempleKind = {
  shrine: 60,
  small: 61,
  medium: 62,
  great: 63,
  tiered: 64,
  zen: 65,
  zenBlock: 66,
  clan: 67,
  pagoda: 68,
  annex: 69,
  church: 70,
  chapelBlock: 71,
  mosque: 72,
  belfry: 73,
  plaza: 74,
  furnace: 75,
  gate: 76,
  stage: 77,
  tree: 78,
} as const;

async function get(path: string): Promise<Response> {
  const base = getWorldBaseUrl();
  if (base === null) throw new Error('世界資料尚未載入');
  const r = await fetch(`${base}${TEMPLE_DIR}${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

/** 每項的 low 為占地範圍內的地面高差（m），y 為範圍內最高的地面 */
export const parseTemples = (buf: ArrayBuffer): YardItem[] => parseSites(buf).items;
export const loadTempleManifest = (): Promise<TileManifest> => get('manifest.json').then((r) => r.json());
export const loadTempleTile = (ix: number, iz: number): Promise<YardItem[]> => get(`t_${ix}_${iz}.bin`).then(async (r) => parseTemples(await r.arrayBuffer()));
