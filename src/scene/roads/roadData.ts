import { getAirports, getWorldBaseUrl, loadTilesAround, sampleTerrainHeight, type WorldRect } from '../../sim/terrainData';
import { airfieldPlan } from '../../sim/airfield';
import { airfieldLines, clearPonds } from './airfieldRoads';
import { addGreatBridges } from './greatBridgeRoads';
import { areaMask, parseRoadTile, parseSignals, type RoadLine, type RoadTile } from './roadTiles';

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
  /** 不在本島資料夾的分塊（離島）：鍵值 → 資料夾 */
  folders?: Readonly<Record<string, string>>;
}

/** 本島道路資料 */
export const MAIN_DIR = 'roads/v07';
/** 金門縣與澎湖縣的道路資料；分塊方式與原點同本島，鍵值不重複 */
const ISLANDS_DIR = 'roads/islands_v02';
/** 設有號誌的節點（全島與離島一個檔案），需要時才下載 */
const SIGNALS_FILE = 'signals_v01.bin';

const MAX_CACHED = 24;
let manifestPromise: Promise<RoadManifest | null> | null = null;
let manifestBase: string | null = null;
const cache = new Map<string, Promise<RoadTile | null>>();
let signalsPromise: Promise<Map<string, Int16Array> | null> | null = null;

/** 讀不到時道路照常顯示，只是沒有號誌；下一個分塊再試一次 */
function loadSignals(base: string): Promise<Map<string, Int16Array> | null> {
  signalsPromise ??= fetch(`${base}${SIGNALS_FILE}`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(parseSignals)
    .catch(() => {
      signalsPromise = null;
      return null;
    });
  return signalsPromise;
}

/** 道路分塊清單；沒有道路資料（舊版世界資料、測試）時為 null */
export function loadRoadManifest(): Promise<RoadManifest | null> {
  const base = getWorldBaseUrl();
  if (base === null) return Promise.resolve(null);
  if (!manifestPromise || manifestBase !== base) {
    manifestBase = base;
    cache.clear();
    signalsPromise = null;
    const read = (dir: string) =>
      fetch(`${base}${dir}/manifest.json`)
        .then((r) => (r.ok ? (r.json() as Promise<RoadManifest>) : null))
        .catch(() => null);
    manifestPromise = Promise.all([read(MAIN_DIR), read(ISLANDS_DIR)]).then(([main, islands]) => mergeManifests(main, islands, ISLANDS_DIR));
  }
  return manifestPromise;
}

/** 合併本島與離島的分塊清單；離島清單缺少或分塊方式不同時只用本島 */
export function mergeManifests(main: RoadManifest | null, islands: RoadManifest | null, dir: string): RoadManifest | null {
  if (!main || !islands) return main;
  if (islands.origin_x !== main.origin_x || islands.origin_z !== main.origin_z || islands.tile_size_m !== main.tile_size_m || islands.unit_m !== main.unit_m) return main;
  const own = new Set(main.tiles);
  const extra = islands.tiles.filter((k) => !own.has(k));
  return { ...main, tiles: [...main.tiles, ...extra], folders: Object.fromEntries(extra.map((k) => [k, dir])) };
}

export function tileCenter(m: RoadManifest, key: string): { cx: number; cz: number } {
  const [ix, iz] = key.split('_').map(Number);
  return { cx: m.origin_x + (ix + 0.5) * m.tile_size_m, cz: m.origin_z + (iz + 0.5) * m.tile_size_m };
}

/** 離島道路資料讀不到時：機場巡場道路自成一個分塊（不下載），鍵值為前綴＋機場代碼 */
const AIRFIELD_KEY = 'af_';
/** 離島機場道路分塊的半邊長（m） */
const AIRFIELD_HALF_M = 3000;

/** 需要自成分塊的機場道路：鍵值與範圍 */
export function airfieldTiles(m: RoadManifest): Array<{ key: string; rect: WorldRect }> {
  const h = AIRFIELD_HALF_M;
  return getAirports()
    .filter((a) => airfieldPlan(a.id) && !m.tiles.includes(`${Math.floor((a.x - m.origin_x) / m.tile_size_m)}_${Math.floor((a.z - m.origin_z) / m.tile_size_m)}`))
    .map((a) => ({ key: AIRFIELD_KEY + a.id, rect: { minX: a.x - h, maxX: a.x + h, minZ: a.z - h, maxZ: a.z + h } }));
}

/** 加上範圍內的機場外環、巡場與聯外道路，並去掉機場範圍內的埤塘；過河橋的高度需要該處地形，先等地形分塊載入 */
async function withAirfield(tile: RoadTile, rect: WorldRect, outer: boolean): Promise<RoadTile> {
  const near = getAirports().filter((a) => airfieldPlan(a.id) && a.x > rect.minX - 4000 && a.x < rect.maxX + 4000 && a.z > rect.minZ - 4000 && a.z < rect.maxZ + 4000);
  if (!near.length) return tile;
  await Promise.all(near.map((a) => loadTilesAround(a.x, a.z, 2500))).catch(() => undefined);
  const own = airfieldLines(near, rect, sampleTerrainHeight, outer);
  tile.lines.push(...own.lines);
  tile.piers.push(...own.piers);
  tile.walls = own.walls;
  tile.areas = clearPonds(tile.areas, near);
  return tile;
}

/** 載入一個分塊（失敗或不存在時為 null） */
export function loadRoadTile(m: RoadManifest, key: string): Promise<RoadTile | null> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  if (key.startsWith(AIRFIELD_KEY)) {
    const own = airfieldTiles(m).find((t) => t.key === key);
    return own ? withAirfield({ lines: [], areas: [], piers: [] }, own.rect, false) : Promise.resolve(null);
  }
  const base = getWorldBaseUrl();
  if (base === null || !m.tiles.includes(key)) return Promise.resolve(null);
  const { cx, cz } = tileCenter(m, key);
  const roads = fetch(`${base}${m.folders?.[key] ?? MAIN_DIR}/r_${key}.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))));
  const p = Promise.all([roads, loadSignals(base)])
    .then(([buf, signals]) => {
      const h = m.tile_size_m / 2;
      const tile = parseRoadTile(buf, cx, cz, m.unit_m);
      const at = signals?.get(key);
      if (at) tile.signals = Float32Array.from(at, (v, i) => (i % 2 ? cz : cx) + v * m.unit_m);
      const rect = { minX: cx - h, maxX: cx + h, minZ: cz - h, maxZ: cz + h };
      return withAirfield(addGreatBridges(tile, rect), rect, true);
    })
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

/** 取出矩形內的號誌節點：世界座標 x, z, … */
export function signalsIn(tile: RoadTile, x0: number, z0: number, x1: number, z1: number): number[] {
  const out: number[] = [];
  const s = tile.signals ?? [];
  for (let i = 0; i + 1 < s.length; i += 2) if (s[i] >= x0 && s[i] <= x1 && s[i + 1] >= z0 && s[i + 1] <= z1) out.push(s[i], s[i + 1]);
  return out;
}

const lineBoxes = new WeakMap<RoadTile, Float32Array>();
/** 取出與矩形相交的道路；每個道路分塊只計算一次各線的外框 */
export function linesIn(tile: RoadTile, x0: number, z0: number, x1: number, z1: number): RoadLine[] {
  let box = lineBoxes.get(tile);
  if (!box) {
    box = new Float32Array(tile.lines.length * 4);
    tile.lines.forEach((ln, i) => {
      let a = Infinity;
      let b = Infinity;
      let c = -Infinity;
      let d = -Infinity;
      for (let k = 0; k < ln.pts.length; k += 2) {
        a = Math.min(a, ln.pts[k]);
        c = Math.max(c, ln.pts[k]);
        b = Math.min(b, ln.pts[k + 1]);
        d = Math.max(d, ln.pts[k + 1]);
      }
      box!.set([a, b, c, d], i * 4);
    });
    lineBoxes.set(tile, box);
  }
  const b = box;
  return tile.lines.filter((_, i) => b[i * 4] <= x1 && b[i * 4 + 2] >= x0 && b[i * 4 + 1] <= z1 && b[i * 4 + 3] >= z0);
}
