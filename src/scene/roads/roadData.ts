import { getWorldBaseUrl } from '../../sim/terrainData';
import { areaMask, parseRoadTile, type RoadTile } from './roadTiles';

/**
 * V5 道路分塊的共用載入與快取（道路網格與城市沿街配置共用，同一分塊只下載一次）。
 * 快取保留最近使用的 MAX_CACHED 個分塊；道路系統自己持有顯示中分塊的資料，不受快取淘汰影響。
 */

export interface RoadManifest {
  tiles: string[];
  origin_x: number;
  origin_z: number;
  tile_size_m: number;
  unit_m: number;
}

const MAX_CACHED = 24;
let manifestPromise: Promise<RoadManifest | null> | null = null;
let manifestBase: string | null = null;
const cache = new Map<string, Promise<RoadTile | null>>();

/** 道路分塊清單；沒有道路資料（舊版世界資料、測試）時為 null */
export function loadRoadManifest(): Promise<RoadManifest | null> {
  const base = getWorldBaseUrl();
  if (base === null) return Promise.resolve(null);
  if (!manifestPromise || manifestBase !== base) {
    manifestBase = base;
    cache.clear();
    manifestPromise = fetch(`${base}roads/v03/manifest.json`)
      .then((r) => (r.ok ? (r.json() as Promise<RoadManifest>) : null))
      .catch(() => null);
  }
  return manifestPromise;
}

export function tileCenter(m: RoadManifest, key: string): { cx: number; cz: number } {
  const [ix, iz] = key.split('_').map(Number);
  return { cx: m.origin_x + (ix + 0.5) * m.tile_size_m, cz: m.origin_z + (iz + 0.5) * m.tile_size_m };
}

/** 載入一個分塊（失敗或不存在時為 null） */
export function loadRoadTile(m: RoadManifest, key: string): Promise<RoadTile | null> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const base = getWorldBaseUrl();
  if (base === null || !m.tiles.includes(key)) return Promise.resolve(null);
  const { cx, cz } = tileCenter(m, key);
  const p = fetch(`${base}roads/v03/r_${key}.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((buf) => parseRoadTile(buf, cx, cz, m.unit_m))
    .catch(() => {
      cache.delete(key);
      return null;
    });
  cache.set(key, p);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  return p;
}

/** 載入矩形範圍內的全部分塊（城市沿街配置用）；沒有道路資料時回傳空陣列 */
export async function loadRoadsInRect(minX: number, minZ: number, maxX: number, maxZ: number): Promise<RoadTile[]> {
  const m = await loadRoadManifest();
  if (!m) return [];
  const keys: string[] = [];
  const s = m.tile_size_m;
  for (let ix = Math.floor((minX - m.origin_x) / s); ix <= Math.floor((maxX - m.origin_x) / s); ix++) {
    for (let iz = Math.floor((minZ - m.origin_z) / s); iz <= Math.floor((maxZ - m.origin_z) / s); iz++) {
      const key = `${ix}_${iz}`;
      if (m.tiles.includes(key)) keys.push(key);
    }
  }
  const tiles = await Promise.all(keys.map((k) => loadRoadTile(m, k)));
  return tiles.filter((t): t is RoadTile => t !== null);
}

const waterMasks = new WeakMap<RoadTile, (x: number, z: number) => boolean>();
/** 分塊內某處是否在水面多邊形（湖泊、水庫、寬河道）內；每個分塊只計算一次 */
export function tileWaterMask(tile: RoadTile): (x: number, z: number) => boolean {
  let m = waterMasks.get(tile);
  if (!m) {
    m = tile.areas.length ? areaMask(tile.areas) : () => false;
    waterMasks.set(tile, m);
  }
  return m;
}

/** 多個分塊合起來的水面判斷（房屋配置用） */
export function waterMaskOf(tiles: readonly RoadTile[]): (x: number, z: number) => boolean {
  const masks = tiles.filter((t) => t.areas.length).map(tileWaterMask);
  return (x, z) => masks.some((m) => m(x, z));
}
