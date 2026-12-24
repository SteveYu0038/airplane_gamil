import { SimplexNoise2D } from './noise';
import { airfieldPlan, insidePlan, isNearPlan } from './airfield';
import type { AirfieldPlan } from './airfieldPlan';
import { LandmarkSiteIndex, type WorldLandmarkModel } from './landmarkSites';
import { SKY_ISLES, SKY_ISLES_BOUNDS_M } from './skyIslesLayout';

export interface RunwayConfig {
  centerX: number;
  centerZ: number;
  width: number;
  length: number;
  elevation: number;
  /** 起始位置（重心 Z 座標）：靠近南端跑道頭，機頭朝北（−Z，航向 360°） */
  spawnZ: number;
}

export const WORLD_CONFIG = {
  /** 舊版程序地形（未載入真實地形資料時的退回值與單元測試用） */
  terrainSize: 6400,
  islandRadius: 2050,
  waterLevel: 0,
  maxPeakHeight: 3080,
  /** 北台灣範圍（world_v02 主網格，公尺；+X = 東、-Z = 北）。v03 起僅作為無資料時的退回值與主機場附近的參考範圍 */
  minX: -11800,
  maxX: 36200,
  minZ: -12000,
  maxZ: 66400,
} as const;

// ---------------------------------------------------------------------------
// 北台灣真實地形資料（public/world/，由 Copernicus DEM GLO-90 產生）
// 地理位置水平縮 0.5 倍、高度 0.8 倍；跑道、建築、飛機維持 1:1
// ---------------------------------------------------------------------------
export interface WorldAirport {
  id: string;
  x: number;
  z: number;
  heading_deg: number;
  length_m: number;
  width_m: number;
  elevation_m: number;
  /** 所屬區域（未填 = 北台灣主網格） */
  region?: string;
  /** 平行滑行道在跑道哪一側：1 = 航向右側（預設）、-1 = 左側 */
  taxiway_side?: 1 | -1;
  /** 平行滑行道中心線與跑道中心線的距離（公尺）；未填時沿用 W/2 + 95 */
  taxiway_offset_m?: number;
  /** 跑道編號 [沿航向端, 反向端]；未填時由航向推算 */
  designators?: [string, string];
  /** 中文名稱（選填；未填時使用 src/nav/core.ts 的對照表） */
  name?: string;
  /** 短名稱（選填，小地圖等空間有限處使用） */
  short_name?: string;
  /**
   * 機場場站範圍（選填，跑道座標：cross＝航向右側、along＝沿航向，原點＝跑道中點）。
   * 範圍內不放城市建築與樹木、地表視為機場；flatten = true 時遊戲端把地形壓平到機場標高
   * （v04 起，分塊資料未壓平的機場例如高雄小港改用此欄位，不重寫分塊）。
   */
  site?: { cross: [number, number]; along: [number, number]; flatten: boolean };
  /** 虛構機場（W4 主題島）：地圖與面板標示「虛構」 */
  fictional?: boolean;
}
/**
 * 附加區域（例如金門）：獨立的高度與地表分類網格，位置沿用北台灣投影，內部比例見 projection。
 * 主網格外的取樣依序查詢各區域，都不在範圍內時視為海。
 */
export interface WorldRegionInfo {
  id: string;
  name: string;
  version: string;
  grid: { origin_x: number; origin_z: number; spacing_m: number; cols: number; rows: number };
  height_file: string;
  landcover_file: string;
  projection: { horizontal_scale: number; vertical_scale: number; anchor_game_x: number; anchor_game_z: number; note?: string };
  source?: { dem: string; attribution: string };
  /** 虛構島嶼區域（W4）：地形為程序化產生 */
  fictional?: boolean;
  theme?: string;
}
/** 虛構主題島（W4）；聚落配置由 src/sim/isles/ 產生 */
export interface WorldIsland {
  id: string;
  name: string;
  theme: string;
  fictional: true;
  region: string;
  airport?: string;
  x: number;
  z: number;
  /** 島嶼概略半徑（地圖標示與載入距離用） */
  radius_m: number;
  description?: string;
}
/** 跨海大橋（端點為地面座標；需驗證的數據見 note） */
export interface WorldBridge {
  id: string;
  name: string;
  region?: string;
  a: { x: number; z: number; ground_m: number };
  b: { x: number; z: number; ground_m: number };
  deck_width_m: number;
  towers: number;
  tower_spacing_m: number;
  /** 橋型：未填＝矮塔斜張橋（金門大橋）、girder＝連續梁（澎湖跨海大橋） */
  style?: 'girder';
  note?: string;
}
export interface WorldLandmark {
  id: string;
  name: string;
  x: number;
  z: number;
  ground_m: number;
  region?: string;
  /** 湖泊水面高度（選填，例如日月潭）：此半徑內接近水面的地形不加細部起伏，遊戲端另鋪水面 */
  water_level_m?: number;
  water_radius_m?: number;
  /** v09 起：精細模型與場地範圍（見 landmarkSites.ts） */
  model?: WorldLandmarkModel;
}
export interface WorldSoundZone {
  id: string;
  type: 'airport' | 'city' | 'coast';
  name?: string;
  x: number;
  z: number;
  radius_m: number;
  region?: string;
}
/** PAPI 進場角指示燈（每個進場端一筆；units 1 = 最外側、4 = 最靠跑道） */
export interface WorldPapi {
  airport: string;
  runway: string;
  x: number;
  z: number;
  y: number;
  approach_heading_deg: number;
  glide_deg: number;
  units: Array<{ id: number; x: number; z: number }>;
}
/** world_v03 全島分塊（10 km 一塊，50 m 格距；相鄰分塊共用邊界樣本） */
export interface WorldTilesInfo {
  path: string;
  origin_x: number;
  origin_z: number;
  tile_size_m: number;
  spacing_m: number;
  samples: number;
  tile_cols: number;
  tile_rows: number;
  /** 有資料的分塊（"ix_iz"）；不在清單內的分塊為海，取總覽網格 */
  available: string[];
}
/** 衛星影像涵蓋範圍（像素面積對齊外框；影像列 0 = 北） */
export interface SatelliteDomain {
  file: string;
  min_x: number;
  min_z: number;
  max_x: number;
  max_z: number;
}
/** world_v07 起：Q4 地表色彩（ESA WorldCover 2021 Sentinel-2 合成影像） */
export interface WorldSatelliteInfo {
  path: string;
  /** 台灣本島分塊網格全範圍總覽 */
  overview: SatelliteDomain;
  /** 每個 10 km 分塊的影像邊長（像素）；檔名 t_<ix>_<iz>.webp */
  tile_px: number;
  tiles: string[];
  /** 附加區域（id 對應 regions[].id） */
  regions: Array<SatelliteDomain & { id: string }>;
  attribution: string;
}
export interface WorldTerrainInfo {
  tiles: WorldTilesInfo;
  overview: { file: string; origin_x: number; origin_z: number; spacing_m: number; cols: number; rows: number };
  satellite?: WorldSatelliteInfo;
}
export interface WorldLayout {
  version: string;
  papi?: WorldPapi[];
  /** world_v02 單一主網格（v03 起改用 terrain；測試仍可注入） */
  grid?: { origin_x: number; origin_z: number; spacing_m: number; cols: number; rows: number };
  /** world_v03 起：全島分塊與 500 m 總覽網格 */
  terrain?: WorldTerrainInfo;
  airports: WorldAirport[];
  landmarks: WorldLandmark[];
  sound_zones: WorldSoundZone[];
  collider_naming: Record<string, string>;
  source: { dem: string; attribution: string };
  regions?: WorldRegionInfo[];
  bridges?: WorldBridge[];
  /** v05 起：虛構主題島 */
  islands?: WorldIsland[];
}

/** 地表分類（world_landcover_v02.bin） */
export const LANDCOVER = {
  sea: 0,
  beach: 1,
  farmland: 2,
  urban: 3,
  forest: 4,
  alpine: 5,
  /** 執行期分類（sampleGroundCover）：離岸線較遠的「沙灘」，視為防風林與海岸草地；資料檔沒有這個值 */
  coastal: 6,
  airport: 7,
  /** 港區：碼頭後方的鋪面（tools/world/build_coast_v02.py）；不長樹、不放房屋 */
  port: 8,
} as const;

interface GridData {
  ox: number;
  oz: number;
  sp: number;
  cols: number;
  rows: number;
  heights: Float32Array;
  cover: Uint8Array;
}
interface RegionData extends GridData {
  id: string;
  name: string;
  /** 主題島的主題序號（ISLE_THEMES）；其他區域為 undefined */
  isle?: number;
}
/** 主題島的主題，順序即地形著色器使用的代號 */
export const ISLE_THEMES: readonly string[] = ['NL', 'GR', 'EU', 'JP', 'NO', 'SP', 'SEA', 'ME'];
interface TileSet {
  info: WorldTilesInfo;
  available: Set<string>;
  loaded: Map<string, GridData>;
  /** 進行中的分塊請求（重複請求共用同一個 Promise） */
  pending: Map<string, Promise<void>>;
  baseUrl: string;
}
interface WorldData {
  layout: WorldLayout;
  /** 世界資料根網址（衛星影像等延後載入的資源用）；測試注入時為空字串 */
  baseUrl?: string;
  /** v02 單一主網格（測試注入用；遊戲執行時為 null） */
  main: GridData | null;
  /** v03 500 m 總覽網格：分塊載入前與純海區域的備援，也是地圖底圖 */
  overview: GridData | null;
  tiles: TileSet | null;
  regions: RegionData[];
}
let worldData: WorldData | null = null;

const WORLD_BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
const WORLD_LAYOUT_FILE = 'world_layout_v18.json';

/** 啟動時預先載入各機場周邊多少公尺內的分塊（出發機場可任選，降落與起飛都要精確地形） */
const AIRPORT_PRELOAD_RADIUS_M = 8000;
/**
 * 只預載主機場周邊此距離內的機場（北部）。中南部機場（高雄小港等）在選為出發機場時
 * 由 FlightSession 先載入分塊，或飛近時由地形串流載入，避免首次載入變大。
 */
const PRELOAD_AIRPORTS_WITHIN_M = 80000;

/** 載入台灣地形資料；必須在建場景與物理之前呼叫。失敗時保留程序地形。 */
export async function loadWorldData(baseUrl = `${WORLD_BASE_URL}world/`): Promise<boolean> {
  try {
    const layoutRes = await fetch(baseUrl + WORLD_LAYOUT_FILE);
    if (!layoutRes.ok) throw new Error('world layout http error');
    const layout = (await layoutRes.json()) as WorldLayout;
    if (!layout.terrain) throw new Error('world layout 缺少 terrain（需要 world_v03 以上）');
    const ov = layout.terrain.overview;
    const ovRes = await fetch(baseUrl + ov.file);
    if (!ovRes.ok) throw new Error('world overview http error');
    const overview = decodePacked(ov.origin_x, ov.origin_z, ov.spacing_m, ov.cols, ov.rows, await ovRes.arrayBuffer());
    // 附加區域（金門等）：個別失敗只略過該區域
    const regions = (
      await Promise.all((layout.regions ?? []).map((info) => loadRegion(baseUrl, info).catch((err) => {
        console.warn(`[terrainData] 無法載入區域 ${info.id}：`, err);
        return null;
      })))
    ).filter((r): r is RegionData => r !== null);
    const t = layout.terrain.tiles;
    worldData = {
      layout,
      baseUrl,
      main: null,
      overview,
      tiles: { info: t, available: new Set(t.available), loaded: new Map(), pending: new Map(), baseUrl: baseUrl + t.path },
      regions,
    };
    // 各機場周邊分塊（主機場、松山、花蓮等）先載入，確保起降時地形精確
    await Promise.all(
      layout.airports
        .filter((a) => !a.region && Math.hypot(a.x, a.z) <= PRELOAD_AIRPORTS_WITHIN_M)
        .map((a) => loadTilesAround(a.x, a.z, AIRPORT_PRELOAD_RADIUS_M))
    );
    return true;
  } catch (err) {
    console.warn('[terrainData] 無法載入台灣地形資料，改用程序地形：', err);
    worldData = null;
    return false;
  }
}

/** 高度 uint16（value / 10 − 100）後接地表分類 uint8 的打包格式 */
function decodePacked(ox: number, oz: number, sp: number, cols: number, rows: number, buf: ArrayBuffer): GridData {
  const n = cols * rows;
  if (buf.byteLength !== n * 3) throw new Error('terrain packed size mismatch');
  const raw = new Uint16Array(buf, 0, n);
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) heights[i] = raw[i] / 10 - 100;
  return { ox, oz, sp, cols, rows, heights, cover: new Uint8Array(buf, n * 2, n) };
}

async function loadRegion(baseUrl: string, info: WorldRegionInfo): Promise<RegionData> {
  const [hRes, cRes] = await Promise.all([fetch(baseUrl + info.height_file), fetch(baseUrl + info.landcover_file)]);
  if (!hRes.ok || !cRes.ok) throw new Error('region http error');
  return decodeRegion(info, new Uint16Array(await hRes.arrayBuffer()), new Uint8Array(await cRes.arrayBuffer()));
}

/** 解碼區域網格（高度編碼與主網格相同：value / 10 − 100） */
export function decodeRegion(info: WorldRegionInfo, raw: Uint16Array, cover: Uint8Array): RegionData {
  const { origin_x, origin_z, spacing_m, cols, rows } = info.grid;
  if (raw.length !== cols * rows || cover.length !== cols * rows) throw new Error(`region ${info.id} size mismatch`);
  const heights = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) heights[i] = raw[i] / 10 - 100;
  const isle = info.id.startsWith('isl_') ? ISLE_THEMES.indexOf(info.theme ?? '') : -1;
  return { id: info.id, name: info.name, ox: origin_x, oz: origin_z, sp: spacing_m, cols, rows, heights, cover, ...(isle >= 0 && { isle }) };
}

/** 解碼單一分塊（測試與工具用） */
export function decodeTile(info: WorldTilesInfo, key: string, buf: ArrayBuffer): GridData {
  const [ix, iz] = key.split('_').map(Number);
  const n = info.samples;
  return decodePacked(info.origin_x + ix * info.tile_size_m, info.origin_z + iz * info.tile_size_m, info.spacing_m, n, n, buf);
}

// ---------------------------------------------------------------------------
// 分塊串流
// ---------------------------------------------------------------------------
type TileListener = (rect: WorldRect) => void;
const tileListeners = new Set<TileListener>();

/** 分塊載入完成時通知（地形網格據此重建該範圍） */
export function onTerrainTileLoaded(cb: TileListener): () => void {
  tileListeners.add(cb);
  return () => tileListeners.delete(cb);
}

function tileKeysAround(t: TileSet, x: number, z: number, radius: number): string[] {
  const { origin_x, origin_z, tile_size_m: size, tile_cols, tile_rows } = t.info;
  const keys: string[] = [];
  const ix0 = Math.max(0, Math.floor((x - radius - origin_x) / size));
  const ix1 = Math.min(tile_cols - 1, Math.floor((x + radius - origin_x) / size));
  const iz0 = Math.max(0, Math.floor((z - radius - origin_z) / size));
  const iz1 = Math.min(tile_rows - 1, Math.floor((z + radius - origin_z) / size));
  for (let iz = iz0; iz <= iz1; iz++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      // 與分塊外框的距離
      const cx = Math.max(origin_x + ix * size, Math.min(x, origin_x + (ix + 1) * size));
      const cz = Math.max(origin_z + iz * size, Math.min(z, origin_z + (iz + 1) * size));
      if (Math.hypot(cx - x, cz - z) > radius) continue;
      const key = `${ix}_${iz}`;
      if (t.available.has(key)) keys.push(key);
    }
  }
  return keys;
}

function fetchTile(t: TileSet, key: string): Promise<void> {
  if (t.loaded.has(key)) return Promise.resolve();
  // 已在載入中：等待同一個請求完成（出生點取樣需要分塊確實到位）
  const inflight = t.pending.get(key);
  if (inflight) return inflight;
  const p = fetchTileOnce(t, key);
  t.pending.set(key, p);
  return p;
}

async function fetchTileOnce(t: TileSet, key: string): Promise<void> {
  try {
    const res = await fetch(`${t.baseUrl}t_${key}.bin`);
    if (!res.ok) throw new Error(`tile ${key} http ${res.status}`);
    const grid = decodeTile(t.info, key, await res.arrayBuffer());
    // 資料在等待期間可能被替換（測試或重新載入）
    if (worldData?.tiles !== t) return;
    t.loaded.set(key, grid);
    const rect = { minX: grid.ox, maxX: grid.ox + t.info.tile_size_m, minZ: grid.oz, maxZ: grid.oz + t.info.tile_size_m };
    for (const cb of tileListeners) cb(rect);
  } catch (err) {
    console.warn(`[terrainData] 分塊 ${key} 載入失敗，暫用總覽網格：`, err);
  } finally {
    t.pending.delete(key);
  }
}

/** 載入 (x, z) 周邊 radius 公尺內的分塊；回傳全部完成的 Promise */
export function loadTilesAround(x: number, z: number, radius: number): Promise<void> {
  const t = worldData?.tiles;
  if (!t) return Promise.resolve();
  return Promise.all(tileKeysAround(t, x, z, radius).map((k) => fetchTile(t, k))).then(() => undefined);
}

/** (x, z) 周邊 radius 公尺內的分塊是否都已載入（未使用分塊資料時為 true） */
export function tilesReadyAround(x: number, z: number, radius: number): boolean {
  const t = worldData?.tiles;
  if (!t) return true;
  return tileKeysAround(t, x, z, radius).every((k) => t.loaded.has(k));
}

/** 每幀可呼叫：只在需要新分塊時發出請求，回傳尚未載入的分塊數 */
export function requestTilesAround(x: number, z: number, radius: number): number {
  const t = worldData?.tiles;
  if (!t) return 0;
  let missing = 0;
  for (const k of tileKeysAround(t, x, z, radius)) {
    if (t.loaded.has(k)) continue;
    missing++;
    void fetchTile(t, k);
  }
  return missing;
}

/** 分塊資訊（地形網格用；未載入 v03 資料時為 null） */
export function getTerrainTilesInfo(): WorldTilesInfo | null {
  return worldData?.tiles?.info ?? null;
}

/** 分塊是否已載入（含純海分塊：無資料，視為已就緒） */
export function isTileReady(key: string): boolean {
  const t = worldData?.tiles;
  if (!t) return true;
  return !t.available.has(key) || t.loaded.has(key);
}

/** 測試與工具用：直接注入地形資料 */
export function setWorldDataForTesting(data: {
  layout: WorldLayout;
  /** v02 單一主網格（layout.grid） */
  heights?: Float32Array;
  cover?: Uint8Array;
  /** v03 總覽網格與已解碼的分塊 */
  overview?: { heights: Float32Array; cover: Uint8Array };
  tiles?: Map<string, GridData>;
  /** 附加區域：以 decodeRegion 解碼後傳入 */
  regions?: RegionData[];
} | null): void {
  if (!data) {
    worldData = null;
    return;
  }
  const g = data.layout.grid;
  const main =
    g && data.heights && data.cover
      ? { ox: g.origin_x, oz: g.origin_z, sp: g.spacing_m, cols: g.cols, rows: g.rows, heights: data.heights, cover: data.cover }
      : null;
  const ter = data.layout.terrain;
  const overview =
    ter && data.overview
      ? {
          ox: ter.overview.origin_x,
          oz: ter.overview.origin_z,
          sp: ter.overview.spacing_m,
          cols: ter.overview.cols,
          rows: ter.overview.rows,
          heights: data.overview.heights,
          cover: data.overview.cover,
        }
      : null;
  const tiles = ter
    ? { info: ter.tiles, available: new Set(ter.tiles.available), loaded: data.tiles ?? new Map(), pending: new Map<string, Promise<void>>(), baseUrl: '' }
    : null;
  worldData = { layout: data.layout, main, overview, tiles, regions: data.regions ?? [] };
}

export function isWorldDataLoaded(): boolean {
  return worldData !== null;
}

/** Q4 衛星地表色彩資訊與影像根網址；資料版本不含衛星影像時為 null */
export function getSatelliteInfo(): (WorldSatelliteInfo & { baseUrl: string }) | null {
  const sat = worldData?.layout.terrain?.satellite;
  if (!sat) return null;
  return { ...sat, baseUrl: (worldData?.baseUrl ?? '') + sat.path };
}

/** 世界資料根網址（V5 道路分塊等延後載入的資源用）；未載入或測試注入時為 null */
export function getWorldBaseUrl(): string | null {
  return worldData?.baseUrl ?? null;
}

export function getWorldLayout(): WorldLayout | null {
  return worldData ? worldData.layout : null;
}

/** 所有機場（未載入資料時只有主機場） */
export function getAirports(): WorldAirport[] {
  if (worldData) return worldData.layout.airports;
  return [{ id: 'main', x: 0, z: 1380, heading_deg: 360, length_m: 3000, width_m: 45, elevation_m: 8 }];
}

/** 虛構主題島（world_layout v05 起提供；未載入時為空陣列） */
export function getIslands(): WorldIsland[] {
  return worldData?.layout.islands ?? [];
}

/** 所有 PAPI（world_layout v02 起提供；未載入時為空陣列） */
export function getPapi(): WorldPapi[] {
  return worldData?.layout.papi ?? [];
}

/** 去掉細部起伏標記的分類網格（地圖用），只在第一次取用時產生 */
let classGrid: { from: Uint8Array; cover: Uint8Array } | null = null;

/** 地圖繪製用：唯讀取得台灣本島的高度與地表分類網格（v03 為 500 m 總覽網格；未載入資料時為 null；請勿修改內容） */
export function getWorldGrid(): {
  originX: number;
  originZ: number;
  spacing: number;
  cols: number;
  rows: number;
  heights: Float32Array;
  cover: Uint8Array;
} | null {
  const w = worldData?.main ?? worldData?.overview;
  if (!w) return null;
  if (classGrid?.from !== w.cover) classGrid = { from: w.cover, cover: w.cover.map((b) => b & ~RELIEF_FLIP) };
  return { originX: w.ox, originZ: w.oz, spacing: w.sp, cols: w.cols, rows: w.rows, heights: w.heights, cover: classGrid.cover };
}

/** 附加區域的唯讀網格（地圖用；請勿修改內容） */
export function getWorldRegions(): ReadonlyArray<{
  id: string;
  name: string;
  originX: number;
  originZ: number;
  spacing: number;
  cols: number;
  rows: number;
  heights: Float32Array;
  cover: Uint8Array;
}> {
  if (!worldData) return [];
  return worldData.regions.map((r) => ({
    id: r.id,
    name: r.name,
    originX: r.ox,
    originZ: r.oz,
    spacing: r.sp,
    cols: r.cols,
    rows: r.rows,
    heights: r.heights,
    cover: r.cover,
  }));
}

export interface WorldRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** 各地形網格的範圍（台灣本島在前，其後為附加區域）；未載入資料時為空陣列 */
export function getTerrainRects(): WorldRect[] {
  if (!worldData) return [];
  const rect = (g: GridData) => ({ minX: g.ox, maxX: g.ox + (g.cols - 1) * g.sp, minZ: g.oz, maxZ: g.oz + (g.rows - 1) * g.sp });
  const t = worldData.tiles?.info;
  const main: WorldRect | null = worldData.main
    ? rect(worldData.main)
    : t
      ? { minX: t.origin_x, maxX: t.origin_x + t.tile_cols * t.tile_size_m, minZ: t.origin_z, maxZ: t.origin_z + t.tile_rows * t.tile_size_m }
      : worldData.overview
        ? rect(worldData.overview)
        : null;
  return [...(main ? [main] : []), ...worldData.regions.map(rect)];
}

/** 可飛行範圍：所有地形網格的外接矩形（北台灣 + 附加區域，中間為海） */
let boundsCache: { for: WorldData | null; rect: WorldRect } | null = null;
export function getWorldBounds(): WorldRect {
  if (boundsCache && boundsCache.for === worldData) return boundsCache.rect;
  const rect = computeWorldBounds();
  boundsCache = { for: worldData, rect };
  return rect;
}
function computeWorldBounds(): WorldRect {
  const rects = getTerrainRects();
  if (!rects.length) {
    return { minX: WORLD_CONFIG.minX, maxX: WORLD_CONFIG.maxX, minZ: WORLD_CONFIG.minZ, maxZ: WORLD_CONFIG.maxZ };
  }
  return {
    minX: Math.min(WORLD_CONFIG.minX, ...rects.map((r) => r.minX)),
    maxX: Math.max(WORLD_CONFIG.maxX, ...rects.map((r) => r.maxX)),
    // 浮光群島位於地形網格北緣之外的海上，北界另外延伸
    minZ: Math.min(WORLD_CONFIG.minZ, SKY_ISLES.center.z - SKY_ISLES_BOUNDS_M, ...rects.map((r) => r.minZ)),
    maxZ: Math.max(WORLD_CONFIG.maxZ, ...rects.map((r) => r.maxZ)),
  };
}

function contains(g: GridData, x: number, z: number): boolean {
  return x >= g.ox && z >= g.oz && x <= g.ox + (g.cols - 1) * g.sp && z <= g.oz + (g.rows - 1) * g.sp;
}

/** (x, z) 所在附加區域的代號（金門 kinmen、澎湖 penghu、主題島 isl_*）；本島與海上為 null */
export function regionIdAt(x: number, z: number): string | null {
  return worldData?.regions.find((r) => contains(r, x, z))?.id ?? null;
}

/** 找出包含 (x, z) 的網格：附加區域 → 已載入分塊 → v02 主網格 → 總覽網格；都不包含時回傳 null */
function gridAt(x: number, z: number): GridData | null {
  const w = worldData!;
  for (const r of w.regions) if (contains(r, x, z)) return r;
  const t = w.tiles;
  if (t && t.loaded.size) {
    const ix = Math.floor((x - t.info.origin_x) / t.info.tile_size_m);
    const iz = Math.floor((z - t.info.origin_z) / t.info.tile_size_m);
    const g = t.loaded.get(`${ix}_${iz}`);
    if (g) return g;
  }
  if (w.main && contains(w.main, x, z)) return w.main;
  if (w.overview && contains(w.overview, x, z)) return w.overview;
  return null;
}

/** 分類位元組的最高位元：表示「細部起伏的有無」與「是否為森林、高山」相反（見 hasRelief） */
const RELIEF_FLIP = 0x80;

/** 取地表分類；世界外視為海 */
export function sampleLandcover(x: number, z: number): number {
  return coverByteAt(x, z) & ~RELIEF_FLIP;
}

/**
 * 是否加上細部起伏：原則上是森林與高山。地表分類改用衛星判釋時（tools/world/build_landcover_v01.py），
 * 分類改變的格點以最高位元記錄「與原則相反」，地面高度因此完全不變，離線算好的橋面、壩頂與整地高度仍然吻合。
 */
function hasRelief(x: number, z: number): boolean {
  const b = coverByteAt(x, z);
  const c = b & ~RELIEF_FLIP;
  return (c === LANDCOVER.forest || c === LANDCOVER.alpine) !== b >= RELIEF_FLIP;
}

function coverByteAt(x: number, z: number): number {
  if (!worldData) return getUrbanDistrictFactor(x, z) > 0.5 ? LANDCOVER.urban : LANDCOVER.forest;
  const w = gridAt(x, z);
  if (!w) return LANDCOVER.sea;
  const j = Math.round((x - w.ox) / w.sp);
  const i = Math.round((z - w.oz) / w.sp);
  if (i < 0 || j < 0 || i >= w.rows || j >= w.cols) return LANDCOVER.sea;
  const c = w.cover[i * w.cols + j];
  // 世界資料標示 site 的機場（分塊未壓平、未標機場地表）：場站內一律視為機場
  for (const { site, airport } of layoutSites()) {
    if (siteDistance(site, airport, x, z) <= 0) return LANDCOVER.airport;
  }
  return c;
}

/** 沙灘寬度上限（公尺，離最近的海面格）；資料為 50 m 格，實際可見寬度約 50～110 m */
const BEACH_REACH_M = 90;
/** 離海面這個距離內為防風林與海岸草地，更內陸視為農地（西部平原的低地多為農田與魚塭） */
const COASTAL_REACH_M = 320;

/**
 * 畫面用的地表分類：世界資料把海岸 6 m 以下的低地都標成沙灘，平坦海岸的沙灘因此寬達數百公尺。
 * 這裡只保留靠近海面的部分，往內依序改為 coastal（顏色取自衛星影像，長防風林）與農地。
 * 虛構主題島的沙灘是刻意設計的，不變。地形高度與物理仍使用 sampleLandcover。
 */
export function sampleGroundCover(x: number, z: number): number {
  const c = sampleLandcover(x, z);
  // 資料標為機場的範圍比實際圍界大，圍界外改為周邊的土地使用
  if (c === LANDCOVER.airport) {
    const near = plannedAirfield(x, z);
    return near && !insidePlan(near.plan, near.across, near.along, AIRFIELD_VERGE_M) ? LANDCOVER[near.plan.around] : c;
  }
  if (c === LANDCOVER.sea && worldData && isLandmarkFill(x, z)) return LANDCOVER.port;
  if (c !== LANDCOVER.beach || !worldData) return c;
  const grid = gridAt(x, z);
  if ((grid as RegionData | null)?.isle !== undefined) return c;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    if (sampleLandcover(x + dx * BEACH_REACH_M, z + dz * BEACH_REACH_M) === LANDCOVER.sea) return c;
    if (sampleLandcover(x + dx * BEACH_REACH_M * 0.55, z + dz * BEACH_REACH_M * 0.55) === LANDCOVER.sea) return c;
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    for (const r of [COASTAL_REACH_M, COASTAL_REACH_M * 0.6]) {
      if (sampleLandcover(x + Math.cos(a) * r, z + Math.sin(a) * r) === LANDCOVER.sea) return LANDCOVER.coastal;
    }
  }
  return LANDCOVER.farmland;
}

/** 離島農地的旱作程度：澎湖 1（多為休耕草地）、金門 0.5（高粱、小麥輪作）；依據見 docs/world-fixes-r6.md */
const DRYLAND: Readonly<Record<string, number>> = { penghu: 1, kinmen: 0.5 };
/** (x, z) 的旱作程度 0～1；本島與虛構主題島為 0 */
export function sampleDryland(x: number, z: number): number {
  if (!worldData) return 0;
  for (const r of worldData.regions) if (contains(r, x, z)) return DRYLAND[String(r.id)] ?? 0;
  return 0;
}

function isleRegionAt(x: number, z: number): RegionData | null {
  if (!worldData) return null;
  for (const r of worldData.regions) if (r.isle !== undefined && contains(r, x, z)) return r;
  return null;
}

/** (x, z) 所在主題島的主題序號（ISLE_THEMES）；不在主題島區域時為 −1 */
export function isleThemeAt(x: number, z: number): number {
  return isleRegionAt(x, z)?.isle ?? -1;
}

/** 主題島各分類的比例（四個格點雙線性內插）：地表著色用，邊界才不會是 50 m 的階梯 */
export interface IsleCover {
  farm: number;
  town: number;
  /** 沙灘占陸地格點的比例 */
  sand: number;
  forest: number;
}
export function sampleIsleCover(x: number, z: number): IsleCover {
  const out: IsleCover = { farm: 0, town: 0, sand: 0, forest: 0 };
  const r = isleRegionAt(x, z);
  if (!r) return out;
  const fx = (x - r.ox) / r.sp;
  const fz = (z - r.oz) / r.sp;
  const j = Math.min(Math.floor(fx), r.cols - 2);
  const i = Math.min(Math.floor(fz), r.rows - 2);
  let land = 0;
  for (const [di, dj] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const w = (di ? fz - i : 1 - fz + i) * (dj ? fx - j : 1 - fx + j);
    const c = r.cover[(i + di) * r.cols + j + dj] & ~RELIEF_FLIP;
    if (c !== LANDCOVER.sea) land += w;
    if (c === LANDCOVER.farmland) out.farm += w;
    else if (c === LANDCOVER.urban) out.town += w;
    else if (c === LANDCOVER.beach) out.sand += w;
    else if (c === LANDCOVER.forest) out.forest += w;
  }
  if (land > 0.001) for (const k of ['farm', 'town', 'sand', 'forest'] as const) out[k] /= land;
  return out;
}

/**
 * 主題島的高度：三次內插（Catmull-Rom）。格點存的是由岸線距離算出的連續坡降，三次內插後水線是平滑曲線，
 * 不會出現 50 m 格的折線。陡壁旁的過衝限制在該格四個角的高度範圍附近。
 */
function sampleSmoothGrid(w: GridData, fx: number, fz: number): number {
  const j = Math.min(Math.floor(fx), w.cols - 2);
  const i = Math.min(Math.floor(fz), w.rows - 2);
  const tx = fx - j;
  const tz = fz - i;
  const h = w.heights;
  const cubic = (a: number, b: number, c: number, d: number, t: number): number => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  const j0 = Math.max(j - 1, 0);
  const j3 = Math.min(j + 2, w.cols - 1);
  const row = (r: number): number => {
    const k = Math.max(0, Math.min(w.rows - 1, r)) * w.cols;
    return cubic(h[k + j0], h[k + j], h[k + j + 1], h[k + j3], tx);
  };
  const v = cubic(row(i - 1), row(i), row(i + 1), row(i + 2), tz);
  const k = i * w.cols + j;
  const lo = Math.min(h[k], h[k + 1], h[k + w.cols], h[k + w.cols + 1]);
  const hi = Math.max(h[k], h[k + 1], h[k + w.cols], h[k + w.cols + 1]);
  const over = 1 + 0.05 * (hi - lo);
  return Math.max(lo - over, Math.min(hi + over, v));
}

function sampleWorldGrid(x: number, z: number): number {
  const w = gridAt(x, z);
  if (!w) return -45;
  const fx = (x - w.ox) / w.sp;
  const fz = (z - w.oz) / w.sp;
  if (fx < 0 || fz < 0 || fx > w.cols - 1 || fz > w.rows - 1) return -45;
  if ((w as RegionData).isle !== undefined) return sampleSmoothGrid(w, fx, fz);
  const j = Math.min(Math.floor(fx), w.cols - 2);
  const i = Math.min(Math.floor(fz), w.rows - 2);
  const tx = fx - j;
  const tz = fz - i;
  const k = i * w.cols + j;
  const h = w.heights;
  return (
    h[k] * (1 - tx) * (1 - tz) + h[k + 1] * tx * (1 - tz) + h[k + w.cols] * (1 - tx) * tz + h[k + w.cols + 1] * tx * tz
  );
}

/** 細部起伏從多陡開始出現、多陡時完整（高度差／水平距離）：谷底、台地與水庫底維持平順 */
const RELIEF_SLOPE = [0.04, 0.14] as const;
/** 格點的細部起伏比例：由前後左右的高度差決定；谷底兩側對稱，中央仍為平地 */
function vertexRelief(w: { heights: ArrayLike<number>; cols: number; rows: number; sp: number }, i: number, j: number): number {
  const h = w.heights;
  const [j0, j1] = [Math.max(j - 1, 0), Math.min(j + 1, w.cols - 1)];
  const [i0, i1] = [Math.max(i - 1, 0), Math.min(i + 1, w.rows - 1)];
  const dx = (h[i * w.cols + j1] - h[i * w.cols + j0]) / (j1 - j0);
  const dz = (h[i1 * w.cols + j] - h[i0 * w.cols + j]) / (i1 - i0);
  return smoothstep(RELIEF_SLOPE[0], RELIEF_SLOPE[1], Math.hypot(dx, dz) / w.sp);
}

/** (x, z) 處的細部起伏比例 0～1，由四個格點內插，跨格連續 */
function reliefAt(x: number, z: number): number {
  const w = gridAt(x, z);
  if (!w) return 0;
  const fx = (x - w.ox) / w.sp;
  const fz = (z - w.oz) / w.sp;
  if (fx < 0 || fz < 0 || fx > w.cols - 1 || fz > w.rows - 1) return 0;
  const j = Math.min(Math.floor(fx), w.cols - 2);
  const i = Math.min(Math.floor(fz), w.rows - 2);
  const tx = fx - j;
  const tz = fz - i;
  return (vertexRelief(w, i, j) * (1 - tx) + vertexRelief(w, i, j + 1) * tx) * (1 - tz) + (vertexRelief(w, i + 1, j) * (1 - tx) + vertexRelief(w, i + 1, j + 1) * tx) * tz;
}

/** 跑道局部座標：along = 沿跑道（正向為航向）、across = 橫向 */
function runwayLocal(a: WorldAirport, x: number, z: number): { along: number; across: number } {
  const t = (a.heading_deg * Math.PI) / 180;
  const fx = Math.sin(t);
  const fz = -Math.cos(t);
  const dx = x - a.x;
  const dz = z - a.z;
  return { along: dx * fx + dz * fz, across: -dx * fz + dz * fx };
}

export const RUNWAY_CONFIG: RunwayConfig = {
  centerX: 0,
  // 3,000 × 45 m（ICAO 代碼 E 等級常見規格）：北端維持在 z = −120，向南延伸到 z = 2,880（填海段）
  centerZ: 1380,
  width: 45,
  length: 3000,
  elevation: 8.0,
  spawnZ: 2820, // 南端跑道頭內約 60 m，前方約 2,940 m 可用
};

/** 跑道北端與南端的 Z 座標 */
export const RUNWAY_NORTH_END_Z = RUNWAY_CONFIG.centerZ - RUNWAY_CONFIG.length * 0.5;
export const RUNWAY_SOUTH_END_Z = RUNWAY_CONFIG.centerZ + RUNWAY_CONFIG.length * 0.5;

/**
 * River / Coastal Bay channel crossing the metropolis north of the airport
 * (spanned by the signature cross-bay suspension bridge).
 */
export const BAY_CHANNEL = {
  centerZ: -390,
  halfWidth: 115,
} as const;

const terrainNoise = new SimplexNoise2D(421337);
const detailNoise = new SimplexNoise2D(998123);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Returns 0 inside the flat airport runway + taxiway + terminal apron plateau,
 * smoothly blending to 1 outside.
 */
export function getAirportBlendFactor(x: number, z: number): number {
  // Asymmetric east apron for parallel taxiway, terminal building, jet bridges & control tower
  const minX = RUNWAY_CONFIG.centerX - (RUNWAY_CONFIG.width * 0.5 + 48);
  const maxX = RUNWAY_CONFIG.centerX + (RUNWAY_CONFIG.width * 0.5 + 175);
  const halfL = RUNWAY_CONFIG.length * 0.5 + 75;

  const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
  const dz = Math.max(0, Math.abs(z - RUNWAY_CONFIG.centerZ) - halfL);
  const dist = Math.hypot(dx, dz);
  return smoothstep(0, 110, dist);
}

/**
 * Returns 0 inside the flat urban metropolis coastal shelves (East CBD, West Marina City,
 * and North Bay Downtown), smoothly blending to 1 in suburban hills/mountains.
 */
export function getUrbanDistrictFactor(x: number, z: number): number {
  // East CBD & Waterfront district (x: 240..980, z: -220..760)
  const dxE = x < 240 ? 240 - x : x > 980 ? x - 980 : 0;
  const dzE = z < -220 ? -220 - z : z > 760 ? z - 760 : 0;
  const dEast = Math.hypot(dxE, dzE);

  // West Harbor & Mid-Rise district (x: -960..-170, z: -220..760)
  const dxW = x < -960 ? -960 - x : x > -170 ? x - -170 : 0;
  const dzW = z < -220 ? -220 - z : z > 760 ? z - 760 : 0;
  const dWest = Math.hypot(dxW, dzW);

  // North Bay Skyline district across the river channel (x: -900..900, z: -980..-560)
  // Leaves an open scenic flight corridor along x in [-115, 115]
  const dxN = x < -900 ? -900 - x : x > 900 ? x - 900 : 0;
  const dzN = z < -980 ? -980 - z : z > -560 ? z - -560 : 0;
  const dNorth = Math.hypot(dxN, dzN);

  const minDist = Math.min(dEast, dWest, dNorth);
  return 1 - smoothstep(0, 120, minDist);
}

/**
 * Checks whether (x, z) lies inside the urban river / coastal bay channel.
 */
export function getBayChannelFactor(x: number, z: number): number {
  // Gentle sinusoidal curve to the coastal river channel
  const channelCenter = BAY_CHANNEL.centerZ + Math.sin(x * 0.0018) * 42;
  const distZ = Math.abs(z - channelCenter);
  const inLength = 1 - smoothstep(1400, 1950, Math.abs(x));
  return (1 - smoothstep(BAY_CHANNEL.halfWidth * 0.65, BAY_CHANNEL.halfWidth + 45, distZ)) * inLength;
}

/**
 * Checks whether (x, z) is on the paved commercial runway surface.
 */
export function isOnRunway(x: number, z: number): boolean {
  const halfW = RUNWAY_CONFIG.width * 0.5;
  const halfL = RUNWAY_CONFIG.length * 0.5;
  if (Math.abs(x - RUNWAY_CONFIG.centerX) <= halfW && Math.abs(z - RUNWAY_CONFIG.centerZ) <= halfL) return true;
  if (!worldData) return false;
  for (const a of worldData.layout.airports) {
    if (a.id === 'main') continue;
    const { along, across } = runwayLocal(a, x, z);
    if (Math.abs(along) <= a.length_m * 0.5 && Math.abs(across) <= a.width_m * 0.5) return true;
  }
  return false;
}

/**
 * 機場場站範圍（跑道座標：cross = 航向右側、along = 沿航向，原點 = 跑道中點）。
 * 依 OSM 實際配置（需驗證），同一機場可有多塊矩形：範圍內不放城市建築與樹木；flatten = true 時地形壓平到機場標高。
 */
export const AIRPORT_SITES: ReadonlyArray<{
  airport: string;
  cross: readonly [number, number];
  along: readonly [number, number];
  flatten: boolean;
  /** 壓平範圍外緣的過渡寬度（公尺，預設 150） */
  blendM?: number;
}> = [
  // 主機場：航廈、停機坪、貨運與維修區在跑道東側（桃園國際機場 05L/23R 側 OSM 配置，見 docs/airport-main-v06.md）；
  // 周邊台地最高約 43 m，過渡放寬到 320 m 避免形成陡坡
  { airport: 'main', cross: [24, 1290], along: [-1520, 1500], flatten: true, blendM: 320 },
  // 以下範圍依場站模型（機場套件 v07，docs/airports-regional-v07.md）的鋪面、建物與道路外緣
  { airport: 'songshan', cross: [24, 800], along: [-1345, 1345], flatten: true },
  { airport: 'hualien', cross: [-660, -24], along: [-1385, 1385], flatten: true },
  { airport: 'kinmen', cross: [-640, -24], along: [-1550, 1550], flatten: true },
  // 高雄沿用世界資料的 site 欄位；澎湖的平行滑行道往北延伸到跑道頭，分兩塊
  { airport: 'penghu', cross: [-110, 830], along: [-1910, 200], flatten: true },
  { airport: 'penghu', cross: [24, 380], along: [150, 1530], flatten: true },
];

let lakeCache: { data: WorldData | null; lakes: WorldLandmark[] } | null = null;
/** 世界資料標示水面高度的湖泊 */
export function getLakes(): WorldLandmark[] {
  if (!lakeCache || lakeCache.data !== worldData) {
    lakeCache = { data: worldData, lakes: (worldData?.layout.landmarks ?? []).filter((l) => l.water_level_m !== undefined) };
  }
  return lakeCache.lakes;
}
/** 比水面低超過這個高度的地方不屬於該湖泊（日月潭半徑內還有低 200～300 m 的明湖、明潭水庫） */
const LAKE_DEPTH_M = 40;
/** 高度 y 的地面是否在 (x, z) 所在湖泊的水面附近或以下（岸邊 0.8 m 內不種樹，樹才不會浮在湖中） */
export function isAtLakeLevel(x: number, z: number, y: number): boolean {
  for (const l of getLakes()) {
    if (y < l.water_level_m! + 0.8 && y > l.water_level_m! - LAKE_DEPTH_M && Math.hypot(x - l.x, z - l.z) <= (l.water_radius_m ?? 3000)) return true;
  }
  return false;
}
/** (x, z) 是否為湖面（在湖泊半徑內，且原始高度與水面相差 1.2 m 內） */
function isLakeSurface(x: number, z: number, rawHeight: number): boolean {
  for (const l of getLakes()) {
    if (Math.abs(rawHeight - l.water_level_m!) > 1.2) continue;
    if (Math.hypot(x - l.x, z - l.z) <= (l.water_radius_m ?? 3000)) return true;
  }
  return false;
}

type AirportSite = (typeof AIRPORT_SITES)[number];
let siteCache: { data: WorldData | null; all: Array<{ site: AirportSite; airport: WorldAirport }>; layout: Array<{ site: AirportSite; airport: WorldAirport }> } | null = null;
function buildSiteCache() {
  if (siteCache && siteCache.data === worldData) return siteCache;
  const all: Array<{ site: AirportSite; airport: WorldAirport }> = [];
  const fromLayout: Array<{ site: AirportSite; airport: WorldAirport }> = [];
  const airports = worldData?.layout.airports ?? [];
  for (const site of AIRPORT_SITES) {
    const airport = airports.find((ap) => ap.id === site.airport);
    if (airport) all.push({ site, airport });
  }
  for (const airport of airports) {
    if (!airport.site || AIRPORT_SITES.some((s) => s.airport === airport.id)) continue;
    const entry = { site: { airport: airport.id, ...airport.site }, airport };
    all.push(entry);
    fromLayout.push(entry);
  }
  siteCache = { data: worldData, all, layout: fromLayout };
  return siteCache;
}
/** 全部機場場站（內建 AIRPORT_SITES＋世界資料的 site 欄位） */
function allSites() {
  return buildSiteCache().all;
}
/** 世界資料 site 欄位定義的場站 */
function layoutSites() {
  return buildSiteCache().layout;
}

/** 與機場場站矩形的距離（公尺，內部為 0） */
function siteDistance(site: AirportSite, a: WorldAirport, x: number, z: number): number {
  const { along, across } = runwayLocal(a, x, z);
  const dc = Math.max(site.cross[0] - across, 0, across - site.cross[1]);
  const da = Math.max(site.along[0] - along, 0, along - site.along[1]);
  return Math.hypot(dc, da);
}

/** 跑道地帶：中心線兩側半寬與跑道頭外延伸（公尺；ICAO Annex 14 第 3 章 4E 儀器跑道 140／60 m，含跑道端安全區取 300 m，需驗證） */
const RUNWAY_STRIP_HALF_M = 140;
const RUNWAY_STRIP_END_M = 300;
/** 機場草皮範圍的場站外擴（公尺） */
const AIRFIELD_MARGIN_M = 150;
/** 圍界外的草皮邊帶寬度（公尺）：蓋過外環道路，農田與市街從道路外側開始 */
export const AIRFIELD_VERGE_M = 30;
/** 有圍界規劃（airfieldPlan.ts）且 (x, z) 在其附近的機場；沒有時為 null */
function plannedAirfield(x: number, z: number): { plan: AirfieldPlan; across: number; along: number } | null {
  for (const a of worldData?.layout.airports ?? []) {
    if (Math.abs(x - a.x) > 3200 || Math.abs(z - a.z) > 3200) continue;
    const plan = airfieldPlan(a.id);
    if (!plan) continue;
    const { along, across } = runwayLocal(a, x, z);
    if (isNearPlan(plan, across, along)) return { plan, across, along };
  }
  return null;
}
/**
 * 是否在機場範圍或其外 margin 公尺內：房屋、樹木、世界道路不進入。
 * 六座實際機場以圍界為準；沒有圍界規劃的虛構機場以場站矩形為準。
 */
export function isInAirfield(x: number, z: number, margin = 0): boolean {
  const near = plannedAirfield(x, z);
  if (near) return insidePlan(near.plan, near.across, near.along, margin);
  return isInAirportSite(x, z, margin);
}
/**
 * 是否為機場用地：地表畫機場草皮，河道不進入。六座實際機場以圍界（外加 margin 公尺）為準。
 * 其餘為場站、跑道地帶、土地覆蓋標為機場：場站矩形多從跑道一側起算，跑道本身與另一側靠跑道地帶與土地覆蓋判定。
 */
export function isAirfieldGround(x: number, z: number, margin = 0): boolean {
  const near = plannedAirfield(x, z);
  if (near) return insidePlan(near.plan, near.across, near.along, margin);
  if (sampleLandcover(x, z) === LANDCOVER.airport || isInAirportSite(x, z, AIRFIELD_MARGIN_M)) return true;
  for (const a of worldData?.layout.airports ?? []) {
    const { along, across } = runwayLocal(a, x, z);
    if (Math.abs(across) <= RUNWAY_STRIP_HALF_M && Math.abs(along) <= a.length_m * 0.5 + RUNWAY_STRIP_END_M) return true;
  }
  return false;
}

/** 是否在機場場站範圍內（含 margin 外擴），城市建築、樹木不放置 */
export function isInAirportSite(x: number, z: number, margin = 30): boolean {
  if (!worldData) return false;
  for (const { site, airport } of allSites()) {
    if (siteDistance(site, airport, x, z) <= margin) return true;
  }
  return false;
}

let landmarkCache: { data: WorldData | null; index: LandmarkSiteIndex } | null = null;
function landmarkSites(): LandmarkSiteIndex {
  if (!landmarkCache || landmarkCache.data !== worldData) {
    landmarkCache = { data: worldData, index: new LandmarkSiteIndex(worldData?.layout.landmarks ?? []) };
  }
  return landmarkCache.index;
}
/** 是否在地標場地內（含 margin 外擴）：城市建築、樹木、道路不放置 */
export function isInLandmarkSite(x: number, z: number, margin = 0): boolean {
  return landmarkSites().contains(x, z, margin);
}
/**
 * 是否為地標場地墊高的海面：地標模型為 1:1、本島水平比例 0.5，水邊的地標（例如高雄流行音樂中心）會伸到港池上。
 * 這些地方視為港區鋪面，也不再鋪河道水面。
 */
export function isLandmarkFill(x: number, z: number): boolean {
  return landmarkSites().fillsSea(x, z) && sampleWorldGrid(x, z) < 0;
}
/** 矩形範圍附近是否有地標場地 */
export function hasLandmarkSiteNear(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  return landmarkSites().touchesRect(minX, minZ, maxX, maxZ);
}

/** 跑道兩側與跑道頭外不放任何房屋、樹木的範圍（公尺） */
const RUNWAY_CLEAR_HALF_M = 260;
const RUNWAY_CLEAR_END_M = 400;
/**
 * 進場面：跑道頭外 60 m 起，以 2% 坡度往外升高，兩側各向外擴 15%，長 3 km。
 * 數值參考 ICAO Annex 14 Vol. I 第 4 章精確進場跑道的障礙物限制面（需驗證）。
 */
const APPROACH_START_M = 60;
const APPROACH_LENGTH_M = 3000;
const APPROACH_SLOPE = 0.02;
const APPROACH_HALF_M = 140;
const APPROACH_SPREAD = 0.15;

/** (x, z) 處障礙物頂端允許的最高海拔（公尺）；不受跑道限制的地方為 Infinity，完全淨空處為 −Infinity */
export function approachCeiling(x: number, z: number): number {
  if (isInFlightCorridor(x, z)) return -Infinity;
  let top = Infinity;
  for (const a of getAirports()) {
    const { along, across } = runwayLocal(a, x, z);
    const d = Math.abs(along) - a.length_m * 0.5;
    if (d > APPROACH_START_M + APPROACH_LENGTH_M) continue;
    if (a.id !== 'main' && d < RUNWAY_CLEAR_END_M && Math.abs(across) < RUNWAY_CLEAR_HALF_M) return -Infinity;
    if (d < APPROACH_START_M || Math.abs(across) > APPROACH_HALF_M + (d - APPROACH_START_M) * APPROACH_SPREAD) continue;
    top = Math.min(top, a.elevation_m + (d - APPROACH_START_M) * APPROACH_SLOPE);
  }
  return top;
}

/** 高 topM 的房屋或樹木放在 (x, z) 是否會妨礙任一跑道的起降（跑道周邊淨空，或頂端超出進場面） */
export function isInAnyRunwayCorridor(x: number, z: number, topM = 12): boolean {
  const ceiling = approachCeiling(x, z);
  return ceiling === -Infinity || (ceiling !== Infinity && sampleTerrainHeight(x, z) + topM > ceiling);
}

/**
 * Checks whether (x, z) is inside the obstacle-free runway approach/departure corridor.
 */
export function isInFlightCorridor(x: number, z: number): boolean {
  return (
    Math.abs(x - RUNWAY_CONFIG.centerX) < 128 &&
    z > RUNWAY_NORTH_END_Z - 900 &&
    z < RUNWAY_SOUTH_END_Z + 650
  );
}

/**
 * Samples deterministic metropolis + coastal mountain terrain height at (x, z).
 */
export function sampleTerrainHeight(x: number, z: number): number {
  if (worldData) {
    let h = sampleWorldGrid(x, z);
    // 細部起伏：只加在森林與高山的坡地，避免影響城市、農田、機場與谷底的平坦地面；湖面（日月潭等）保持平坦
    if (h > 40 && !isLakeSurface(x, z, h)) {
      const relief = hasRelief(x, z) ? reliefAt(x, z) : 0;
      if (relief > 0) h += detailNoise.fbm(x * 0.006, z * 0.006, 3) * 6 * relief;
    }
    // 地標場地壓平（在機場場站之前，機場高度優先）
    h = landmarkSites().flatten(x, z, h);
    // 機場場站壓平：場站內精確平坦，外緣平滑過渡（預設 150 m）
    for (const { site, airport: a } of allSites()) {
      if (!site.flatten) continue;
      const f = smoothstep(0, site.blendM ?? 150, siteDistance(site, a, x, z));
      if (f < 1) h = a.elevation_m * (1 - f) + h * f;
    }
    // 主機場沿用既有平台形狀（精確平坦）
    const airportBlend = getAirportBlendFactor(x, z);
    return RUNWAY_CONFIG.elevation * (1 - airportBlend) + h * airportBlend;
  }
  return sampleProceduralHeight(x, z);
}

/** 舊版程序地形（無地形資料時使用） */
function sampleProceduralHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const normR = r / WORLD_CONFIG.islandRadius;

  // Natural coastline variation
  const coastWarp = terrainNoise.fbm(x * 0.00068, z * 0.00068, 3) * 0.22;
  const effectiveR = normR + coastWarp;

  const islandMask = 1 - smoothstep(0.42, 1.02, effectiveR);
  const seabedDrop = smoothstep(0.92, 1.32, effectiveR) * -32;

  // Gentle rolling foothills surrounding the metropolis
  const hills = (terrainNoise.fbm(x * 0.0011, z * 0.0011, 5) * 0.5 + 0.5) * 46;

  // Dramatic distant mountain range framing the far north, northwest, and northeast horizon
  const ridgeVal = terrainNoise.ridged(x * 0.00085 + 2.4, z * 0.00085 - 1.5, 4);
  const peakNW = Math.exp(-(((x + 860) * (x + 860) + (z + 1260) * (z + 1260)) / (540 * 540)));
  const peakNE = Math.exp(-(((x - 920) * (x - 920) + (z + 1180) * (z + 1180)) / (520 * 520)));
  const peakFarN = Math.exp(-(((x - 60) * (x - 60) + (z + 1480) * (z + 1480)) / (490 * 490)));
  const mountainEnvelope = Math.min(1.25, peakNW * 1.15 + peakNE * 1.05 + peakFarN * 1.1);

  const mountains =
    ridgeVal * (35 + mountainEnvelope * 245) * smoothstep(0.08, 0.38, islandMask);

  const micro = detailNoise.fbm(x * 0.005, z * 0.005, 3) * 3.2 * islandMask;
  let height = -14 + islandMask * (22 + hills + mountains) + micro + seabedDrop;

  // Flatten coastal urban metropolis shelves to clean city elevation (8.0m)
  const urbanBlend = getUrbanDistrictFactor(x, z);
  if (urbanBlend > 0.001) {
    height = height * (1 - urbanBlend) + RUNWAY_CONFIG.elevation * urbanBlend;
  }

  // Carve the scenic coastal bay / urban river channel between airport south shore and north downtown
  const channelBlend = getBayChannelFactor(x, z);
  if (channelBlend > 0.001) {
    height = height * (1 - channelBlend) + -11.5 * channelBlend;
  }

  // Strictly carve and preserve the flat airport runway & terminal plateau
  const airportBlend = getAirportBlendFactor(x, z);
  height = RUNWAY_CONFIG.elevation * (1 - airportBlend) + height * airportBlend;

  return height;
}

/**
 * Computes approximate terrain surface slope magnitude (0 = flat, > 0.7 = steep cliff).
 */
export function sampleTerrainSlope(x: number, z: number): number {
  const eps = 5;
  const hL = sampleTerrainHeight(x - eps, z);
  const hR = sampleTerrainHeight(x + eps, z);
  const hD = sampleTerrainHeight(x, z - eps);
  const hU = sampleTerrainHeight(x, z + eps);
  const dx = (hR - hL) / (2 * eps);
  const dz = (hU - hD) / (2 * eps);
  return Math.hypot(dx, dz);
}

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

function lerpColor(a: RGBColor, b: RGBColor, t: number): RGBColor {
  const c = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * c,
    g: a.g + (b.g - a.g) * c,
    b: a.b + (b.b - a.b) * c,
  };
}

const COL_DEEP_BED: RGBColor = { r: 0.04, g: 0.19, b: 0.32 };
const COL_SAND: RGBColor = { r: 0.84, g: 0.74, b: 0.52 };
const COL_URBAN_GROUND: RGBColor = { r: 0.34, g: 0.37, b: 0.40 };
const COL_GRASS_LOW: RGBColor = { r: 0.19, g: 0.45, b: 0.19 };
const COL_GRASS_HIGH: RGBColor = { r: 0.12, g: 0.31, b: 0.15 };
const COL_ROCK: RGBColor = { r: 0.33, g: 0.33, b: 0.35 };
const COL_ROCK_DARK: RGBColor = { r: 0.21, g: 0.22, b: 0.25 };
const COL_SNOW: RGBColor = { r: 0.93, g: 0.96, b: 0.99 };

/**
 * Returns height-, slope-, and urban-zone-based sRGB color (0..1) for terrain vertex coloring.
 */
export function sampleBiomeColor(
  height: number,
  slope: number,
  x: number,
  z: number
): RGBColor {
  if (worldData) return sampleWorldBiomeColor(height, slope, x, z);
  const variation = detailNoise.noise2D(x * 0.007, z * 0.007) * 0.03;

  let base: RGBColor;
  if (height < -1.0) {
    base = lerpColor(COL_DEEP_BED, COL_SAND, smoothstep(-14, -1.0, height));
  } else if (height < 4.5) {
    base = lerpColor(COL_SAND, COL_GRASS_LOW, smoothstep(1.2, 4.5, height));
  } else if (height < 60) {
    base = lerpColor(COL_GRASS_LOW, COL_GRASS_HIGH, smoothstep(10, 60, height));
  } else if (height < 130) {
    base = lerpColor(COL_GRASS_HIGH, COL_ROCK, smoothstep(60, 118, height));
  } else if (height < 168) {
    base = lerpColor(COL_ROCK, COL_SNOW, smoothstep(130, 168, height));
  } else {
    base = { ...COL_SNOW };
  }

  // Blend urban concrete/pavement ground tone inside city blocks (keeping parks green)
  const urbanZone = getUrbanDistrictFactor(x, z);
  if (urbanZone > 0.2 && height > 4.5 && height < 14 && !isInFlightCorridor(x, z)) {
    // Carve out lush urban green park patches deterministically
    const parkSignal = detailNoise.noise2D(x * 0.0038 + 4.2, z * 0.0038 - 1.9);
    if (parkSignal < 0.32) {
      base = lerpColor(base, COL_URBAN_GROUND, urbanZone * 0.72);
    }
  }

  // Steep slopes expose mountain rock faces
  const cliffFactor = smoothstep(0.32, 0.78, slope);
  if (height > 3.0 && cliffFactor > 0.01) {
    const rockTint = height > 95 ? COL_ROCK_DARK : COL_ROCK;
    base = lerpColor(base, rockTint, cliffFactor * 0.9);
  }

  // High snow peaks
  if (height > 148 && slope < 0.55) {
    const snowCap = smoothstep(148, 175, height) * (1 - smoothstep(0.24, 0.55, slope));
    base = lerpColor(base, COL_SNOW, snowCap);
  }

  return {
    r: Math.max(0, Math.min(1, base.r + variation)),
    g: Math.max(0, Math.min(1, base.g + variation)),
    b: Math.max(0, Math.min(1, base.b + variation)),
  };
}

// ---------------------------------------------------------------------------
// 北台灣地表配色（依地表分類）
// ---------------------------------------------------------------------------
// 田區配色（重複項目代表出現比例：以稻田為主，魚塭、埤塘較少）
const FARM_PATCHES: RGBColor[] = [
  { r: 0.33, g: 0.52, b: 0.2 }, // 稻田（成熟綠）
  { r: 0.33, g: 0.52, b: 0.2 },
  { r: 0.36, g: 0.55, b: 0.21 },
  { r: 0.47, g: 0.62, b: 0.27 }, // 秧苗（淺綠）
  { r: 0.47, g: 0.62, b: 0.27 },
  { r: 0.58, g: 0.55, b: 0.35 }, // 收割後
  { r: 0.4, g: 0.5, b: 0.24 }, // 旱作
  { r: 0.4, g: 0.5, b: 0.24 },
  { r: 0.3, g: 0.42, b: 0.45 }, // 魚塭、埤塘
];
/** 金門田區：以高粱、花生、地瓜等旱作為主，幾乎沒有水田與魚塭（一般描述，需驗證） */
const KINMEN_FARM_PATCHES: RGBColor[] = [
  { r: 0.4, g: 0.52, b: 0.22 }, // 高粱（生長期）
  { r: 0.4, g: 0.52, b: 0.22 },
  { r: 0.56, g: 0.42, b: 0.26 }, // 高粱（成熟，紅褐）
  { r: 0.36, g: 0.49, b: 0.24 }, // 花生、地瓜
  { r: 0.36, g: 0.49, b: 0.24 },
  { r: 0.63, g: 0.56, b: 0.39 }, // 休耕、收割後
  { r: 0.5, g: 0.55, b: 0.3 }, // 牧草
];
const COL_COASTAL: RGBColor = { r: 0.42, g: 0.47, b: 0.28 };
const COL_URBAN: RGBColor = { r: 0.43, g: 0.43, b: 0.44 };
const COL_PARK: RGBColor = { r: 0.24, g: 0.44, b: 0.2 };
const COL_FOREST_LOW: RGBColor = { r: 0.16, g: 0.36, b: 0.16 };
const COL_FOREST_HIGH: RGBColor = { r: 0.12, g: 0.27, b: 0.15 };
const COL_ALPINE_GRASS: RGBColor = { r: 0.44, g: 0.46, b: 0.33 };
const COL_AIRFIELD: RGBColor = { r: 0.4, g: 0.53, b: 0.28 };

function hash2(ix: number, iz: number): number {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** 港區鋪面底色（混凝土與柏油的平均） */
const COL_PORT: RGBColor = { r: 0.47, g: 0.46, b: 0.44 };

/**
 * 沙灘底色：西部與北部為灰褐細沙，東部為深灰礫灘，澎湖為偏白的貝殼沙，金門為淺黃沙。
 * 依一般印象設定，需驗證；主題島沿用原本的淺黃沙。
 */
const COL_SAND_WEST: RGBColor = { r: 0.66, g: 0.59, b: 0.47 };
const COL_SAND_EAST: RGBColor = { r: 0.47, g: 0.46, b: 0.43 };
const COL_SAND_PENGHU: RGBColor = { r: 0.86, g: 0.8, b: 0.67 };
const COL_SAND_KINMEN: RGBColor = { r: 0.8, g: 0.71, b: 0.54 };
function beachColor(x: number, z: number): RGBColor {
  const g = gridAt(x, z) as Partial<RegionData> | null;
  if (g?.id === 'penghu') return COL_SAND_PENGHU;
  if (g?.id === 'kinmen') return COL_SAND_KINMEN;
  if (g?.id) return COL_SAND;
  // 東海岸：中央山脈以東。以由北（z≈0、x≈31 km）向南往西偏的斜線粗分，蘭陽平原以南才算礫灘
  const east = smoothstep(-2500, 2500, x - (24000 - z * 0.2)) * smoothstep(18000, 30000, z);
  return lerpColor(COL_SAND_WEST, COL_SAND_EAST, east);
}

function sampleWorldBiomeColor(height: number, slope: number, x: number, z: number): RGBColor {
  const variation = detailNoise.noise2D(x * 0.004, z * 0.004) * 0.035;
  const c = sampleGroundCover(x, z);
  let base: RGBColor;
  if (height < -1.0 || c === LANDCOVER.sea) {
    base = lerpColor(COL_DEEP_BED, beachColor(x, z), smoothstep(-20, -1.0, height));
  } else if (c === LANDCOVER.beach) {
    base = beachColor(x, z);
  } else if (c === LANDCOVER.port) {
    base = COL_PORT;
  } else if (c === LANDCOVER.coastal) {
    base = COL_COASTAL;
  } else if (c === LANDCOVER.airport || isInAirportSite(x, z, 60)) {
    // 場站範圍（含原始土地覆蓋為農田、都市的主機場東側）一律為機場草皮
    base = COL_AIRFIELD;
  } else if (c === LANDCOVER.farmland) {
    // 田區拼布：以約 140 m 的格子隨機配色，格子略為歪斜
    const px = Math.floor((x + z * 0.18) / 140);
    const pz = Math.floor((z - x * 0.12) / 110);
    const patches = gridAt(x, z) === worldData ? FARM_PATCHES : KINMEN_FARM_PATCHES;
    base = patches[Math.floor(hash2(px, pz) * patches.length) % patches.length];
  } else if (c === LANDCOVER.urban) {
    const park = detailNoise.noise2D(x * 0.003 + 4.2, z * 0.003 - 1.9);
    base = park > 0.55 ? COL_PARK : COL_URBAN;
  } else if (c === LANDCOVER.alpine) {
    base = lerpColor(COL_ALPINE_GRASS, COL_ROCK, smoothstep(0.3, 0.7, slope));
  } else {
    base = lerpColor(COL_FOREST_LOW, COL_FOREST_HIGH, smoothstep(200, 1600, height));
    base = lerpColor(base, COL_ALPINE_GRASS, smoothstep(2100, 2500, height) * 0.6);
  }
  const cliff = smoothstep(0.55, 1.1, slope);
  if (height > 3 && cliff > 0.01) base = lerpColor(base, height > 1200 ? COL_ROCK_DARK : COL_ROCK, cliff * 0.75);
  return {
    r: Math.max(0, Math.min(1, base.r + variation)),
    g: Math.max(0, Math.min(1, base.g + variation)),
    b: Math.max(0, Math.min(1, base.b + variation)),
  };
}
