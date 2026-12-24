import * as THREE from 'three';
import { cliffFoot } from './mountainRules';
import { AIRFIELD_GRASS, setMowDirection } from './terrainDetail';
import {
  LANDCOVER,
  WORLD_CONFIG,
  isleThemeAt,
  sampleIsleCover,
  getAirports,
  getTerrainRects,
  getTerrainTilesInfo,
  getWorldRegions,
  isWorldDataLoaded,
  onTerrainTileLoaded,
  requestTilesAround,
  AIRFIELD_VERGE_M,
  isAirfieldGround,
  sampleBiomeColor,
  sampleDryland,
  sampleGroundCover,
  sampleTerrainHeight,
  type WorldRect,
} from '../sim/terrainData';
import {
  DEFAULT_SATELLITE_RANGE,
  createTerrainSatellite,
  type SatelliteFrame,
  type SatelliteImageListener,
  type SatelliteRange,
} from './terrainSatellite';

/**
 * 地形分塊串流（階段 1）：
 * - 世界切成 2 km × 2 km 的區塊，每塊 40 格（50 m 格距）。
 * - 依相機距離選擇細節層級（每格 1、2、4、8、20 個資料點），遠處自動降低面數。
 * - 區塊邊緣加「裙邊」往下延伸，遮住不同層級之間的接縫。
 * - 每幀最多重建數個區塊，避免卡頓；近的區塊優先。
 * - 附加區域（金門）各自切塊；區域之間是海，由跟隨相機的海面補滿。
 *
 * world_v03（全島 10 km 分塊）起的兩層結構：
 * - 遠景：每個有資料的 10 km 分塊一個粗網格（500 m 格距），相機 NEAR_ON 以外顯示。
 * - 近景：相機附近的 10 km 分塊拆成 25 個 2 km 區塊，依距離選細節層級；全部建好後才隱藏遠景，避免破洞。
 * - 分塊資料載入完成（onTerrainTileLoaded）時重建該範圍。
 * - 每個網格以區塊左上角為物件原點、頂點用相對座標，離主機場 150 km 以上仍不會有浮點抖動
 *   （Three.js 在 CPU 以 64 位元計算模型視圖矩陣，GPU 只處理相對相機的小數值）。
 */
const CHUNK_SIZE = 2000;
const CELLS = 40;
const LOD_STEPS = [1, 2, 4, 8, 20];
/** 進入較細層級的距離門檻（公尺）；離開時乘上 1.15 的緩衝避免來回切換 */
const LOD_DIST = [2600, 6000, 12000, 24000];
const HYSTERESIS = 1.15;
const MAX_BUILDS_PER_FRAME = 4;
/** 遠景粗網格：10 km 分塊、20 格（500 m） */
const FAR_CELLS = 20;
/** 近景啟用／停用的距離（與分塊外框的水平距離，公尺） */
const NEAR_ON = 22000;
const NEAR_OFF = 27000;
/** 分塊資料預載半徑（相機周邊） */
const TILE_PREFETCH_M = 32000;

interface Chunk {
  prefix: string;
  cx: number;
  cz: number;
  x0: number;
  z0: number;
  /** 邊長（公尺）與格數 */
  size: number;
  cells: number;
  lod: number;
  /** 相機在這個距離內一律用最細的格線（m；有大壩的區塊，0＝依一般距離分級） */
  detailM: number;
  mesh: THREE.Mesh | null;
  /** 衛星影像涵蓋範圍（uv1 換算）；null = 只用程序化配色 */
  frame: SatelliteFrame;
  /** 此網格使用的材質（台灣本島近景在分塊影像載入後會換成分塊材質） */
  material: THREE.Material;
}

/** world_v03 的 10 km 分塊：遠景網格＋（靠近時）25 個近景區塊 */
interface TileUnit {
  key: string;
  rect: WorldRect;
  far: Chunk;
  near: Chunk[] | null;
}

export interface TerrainStreamer {
  group: THREE.Group;
  /** 每幀呼叫，傳入相機世界座標 */
  update: (camPos: THREE.Vector3) => void;
  /** 立即把所有區塊建到目前位置應有的層級（初始化用） */
  primeAt: (pos: THREE.Vector3) => void;
  getStats: () => { chunks: number; triangles: number; pending: number; satelliteTiles: number };
  /** 指定需要在 farM 內保持最細格線的地點（水壩嵌在峽谷裡，格線變粗會露出或埋住壩體） */
  setDetailSites: (sites: ReadonlyArray<{ x: number; z: number; r: number }>, farM: number) => void;
  /** 衛星分塊影像的載入／釋放距離與開關（畫質分級用；未指定的欄位維持原值） */
  setSatelliteRange: (range: Partial<SatelliteRange>) => void;
  /**
   * 畫面上地形網格在 (x, z) 的高度（依該區塊目前的細節層級，以同一組三角形內插）；
   * 沒有網格涵蓋時回傳 null。V4 植被用來讓樹根貼齊實際繪製的地面。
   */
  surfaceHeight: (x: number, z: number) => number | null;
  /** (x, z) 所在地形格線的起點：本島對齊世界原點，離島依各自區域 */
  gridOrigin: (x: number, z: number) => readonly [number, number];
  /** 某範圍的網格改變（換細節層級、近景取代遠景）時通知 */
  onSurfaceChanged: (cb: (rect: WorldRect) => void) => void;
  /** 衛星影像解碼完成時通知（見 TerrainSatellite.onImage） */
  onSatelliteImage: (cb: SatelliteImageListener) => void;
  dispose: () => void;
}

/** 要切塊的範圍：主網格 + 各附加區域（名稱前綴用於物件命名） */
function boundsList(): Array<{ prefix: string; regionId: string | null; minX: number; maxX: number; minZ: number; maxZ: number }> {
  if (isWorldDataLoaded()) {
    const rects = getTerrainRects();
    // 區域矩形與「已載入」的區域一一對應；載入失敗的區域已被濾掉，不能用版面 regions 的索引配對
    const loaded = getWorldRegions();
    const regionBounds = rects.slice(1).map((r, i) => ({ prefix: `${loaded[i]?.id ?? `region${i}`}_`, regionId: loaded[i]?.id ?? null, ...r }));
    // v03：台灣本島改由 TileUnit 管理，這裡只列附加區域
    if (getTerrainTilesInfo()) return regionBounds;
    return [{ prefix: '', regionId: null, ...rects[0] }, ...regionBounds];
  }
  const h = WORLD_CONFIG.terrainSize / 2;
  return [{ prefix: '', regionId: null, minX: -h, maxX: h, minZ: -h, maxZ: h }];
}

const _color = new THREE.Color();
/** 海岸草地採用程序化配色的比例，其餘為衛星影像 */
const COASTAL_PROCEDURAL = 0.7;
/** 這個高度以下是灘地與海床（公尺） */
const SHORE_M = 0.8;
/** 農地、市街與樹林的下限：西部海岸有大片高 0.6 公尺的低窪農地與魚塭，不是沙灘 */
const LOWLAND_M = 0.3;

/** 是否畫成沙灘或海床：依高度與地表分類（sampleGroundCover）決定 */
export function isShore(y: number, cover: number): boolean {
  if (y >= SHORE_M) return false;
  return y < LOWLAND_M || cover === LANDCOVER.sea || cover === LANDCOVER.beach || cover === LANDCOVER.coastal;
}

/**
 * 衛星影像區域的程序化權重（頂點顏色 alpha）：海面、沙灘用程序化配色（1），其餘用影像（0）。
 * 遊戲跑道與場站為 1:1，影像中的機場為地理 0.5 倍，因此場站一律不疊影像。
 * 機場草皮為負值（AIRFIELD_GRASS＝−1）：著色器取負的部分作為草皮權重（terrainDetail.ts），
 * 草皮與影像之間內插時經過 0，不會夾一圈程序化配色的亮綠邊。
 */
function proceduralWeight(x: number, z: number, y: number, satellite: boolean): number {
  if (y >= 0.8 && isAirfieldGround(x, z, AIRFIELD_VERGE_M)) return AIRFIELD_GRASS;
  if (!satellite) return 1;
  const c = sampleGroundCover(x, z);
  if (isShore(y, c)) return 1;
  // 海岸草地：影像多為潮間帶、蚵棚與魚塭的灰藍色，鋪在陸地上像積水，只留三成的濃淡變化
  if (c === LANDCOVER.coastal) return COASTAL_PROCEDURAL;
  return c === LANDCOVER.sea || c === LANDCOVER.beach ? 1 : 0;
}

/** 主題島區塊的格數（25 m 格）：岸線與聚落坡面需要比 50 m 更細的格線 */
export const ISLE_CELLS = 80;
/** 主題島 25 m 格的使用距離；再遠改用 50 m 格，與其他地區的最細格線相同 */
const ISLE_FINE_M = 1700;
/** 海床低於此高度時合併格線（主題島） */
const SEABED_MERGE_M = -7;
/** 頂點屬性 aLand.w 的主題代號：（序號＋1）× 6 / 255，低於離島旱地使用的 0.25 */
export const isleCode = (theme: number): number => (theme + 1) * 6;

/** 區塊所屬的主題島：附加區域的區塊由區域西北角排起，最後一排的中心可能超出區域，因此以西北角判斷 */
function chunkIsle(x0: number, z0: number, size: number): number {
  return size === CHUNK_SIZE ? isleThemeAt(x0 + 1, z0 + 1) : -1;
}

function buildChunkGeometry(
  x0: number,
  z0: number,
  size: number,
  cells: number,
  step: number,
  frame: SatelliteFrame = null
): THREE.BufferGeometry {
  const n = cells / step;
  const sp = (size / cells) * step;
  const side = n + 1;
  const skirtCount = 4 * n;
  const vcount = side * side + skirtCount;
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const col = new Float32Array(vcount * 4);
  const uv = new Float32Array(vcount * 2);
  const uv1 = frame ? new Float32Array(vcount * 2) : null;
  // 農地、市街（terrainLand.ts）與沙灘、海床（terrainCoast.ts）權重：由地表分類決定，頂點之間內插成平滑邊界；
  // 農地與市街同時為 1 是港區；第四個分量為離島旱地（sampleDryland）
  const land = new Uint8Array(vcount * 4);
  const fw = frame ? frame.max_x - frame.min_x : 1;
  const fh = frame ? frame.max_z - frame.min_z : 1;
  const eps = Math.max(25, sp * 0.5);
  const isle = chunkIsle(x0, z0, size);

  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const x = x0 + ix * sp;
      const z = z0 + iz * sp;
      const y = sampleTerrainHeight(x, z);
      const hL = sampleTerrainHeight(x - eps, z);
      const hR = sampleTerrainHeight(x + eps, z);
      const hU = sampleTerrainHeight(x, z - eps);
      const hD = sampleTerrainHeight(x, z + eps);
      const dx = (hR - hL) / (2 * eps);
      const dz = (hD - hU) / (2 * eps);
      const inv = 1 / Math.hypot(dx, 1, dz);
      const k = iz * side + ix;
      // 相對區塊原點（x0, 0, z0）的座標
      pos[k * 3] = x - x0;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z - z0;
      nor[k * 3] = -dx * inv;
      nor[k * 3 + 1] = inv;
      nor[k * 3 + 2] = -dz * inv;
      col[k * 4 + 3] = proceduralWeight(x, z, y, frame !== null);
      uv[k * 2] = x / 200;
      uv[k * 2 + 1] = z / 200;
      if (isle >= 0) {
        // 主題島：配色全由著色器決定（terrainIsle.ts），頂點只帶各分類的比例；頂點顏色的紅色為樹林比例
        const m = sampleIsleCover(x, z);
        land[k * 4] = Math.round(m.farm * 255);
        land[k * 4 + 1] = Math.round(m.town * 255);
        land[k * 4 + 2] = Math.round((y < 0 ? 1 : m.sand) * 255);
        land[k * 4 + 3] = isleCode(isle);
        col[k * 4] = m.forest;
        continue;
      }
      const c = sampleBiomeColor(y, Math.hypot(dx, dz), x, z);
      _color.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);
      col[k * 4] = _color.r;
      col[k * 4 + 1] = _color.g;
      col[k * 4 + 2] = _color.b;
      const cover = sampleGroundCover(x, z);
      const foot = frame && y >= 0.8 ? cliffFoot(x, z, y, sampleTerrainHeight) : 0;
      if (foot > 0) {
        // 臨海崖腳：礫灘（顏色由 terrainCoast.ts 決定），不套用影像中的海水與浪花
        land[k * 4 + 2] = Math.round(foot * 255);
        col[k * 4 + 3] = Math.max(col[k * 4 + 3], foot);
      } else if (cover === LANDCOVER.port) {
        // 港區：農地與市街同時為 1（terrainLand.ts 以兩者之和判斷）；水邊的低處由碼頭面蓋住，不畫沙灘
        land[k * 4] = land[k * 4 + 1] = 255;
      } else if (!isShore(y, cover)) {
        if (cover === LANDCOVER.farmland) land[k * 4] = 255;
        else if (cover === LANDCOVER.urban) land[k * 4 + 1] = 255;
        else if (cover === LANDCOVER.beach || cover === LANDCOVER.sea) land[k * 4 + 2] = 255;
        land[k * 4 + 3] = Math.round(sampleDryland(x, z) * 255);
      } else land[k * 4 + 2] = 255;
      if (uv1 && frame) {
        uv1[k * 2] = (x - frame.min_x) / fw;
        uv1[k * 2 + 1] = (z - frame.min_z) / fh;
      }
    }
  }

  const index: number[] = [];
  const quad = (ix: number, iz: number, k: number) => {
    const a = iz * side + ix;
    const b = a + k;
    const c = a + side * k;
    const d = c + k;
    index.push(a, c, b, b, c, d);
  };
  // 主題島：深水下的海床看不見細節，8×8 或 4×4 格併成一格（接縫也在水面下，不會露出）
  const deep = (ix: number, iz: number, k: number): boolean => {
    for (let j = iz; j <= iz + k; j++) for (let i = ix; i <= ix + k; i++) if (pos[(j * side + i) * 3 + 1] > SEABED_MERGE_M) return false;
    return true;
  };
  const fill = (x: number, z: number, k: number) => {
    if (k === 1 || (k <= 8 && isle >= 0 && deep(x, z, k))) return quad(x, z, k);
    // 併格只到 4×4；更小的直接用原格線
    const h = k > 4 ? k / 2 : 1;
    for (let j = 0; j < k; j += h) for (let i = 0; i < k; i += h) fill(x + i, z + j, h);
  };
  const block = isle >= 0 && n % 8 === 0 ? 8 : 1;
  for (let iz = 0; iz < n; iz += block) for (let ix = 0; ix < n; ix += block) fill(ix, iz, block);

  // 裙邊：沿四邊複製邊緣頂點並往下壓，與原邊緣組成垂直帶
  const skirtDepth = 15 + sp * 0.24;
  const edge: number[] = [];
  for (let i = 0; i < n; i++) edge.push(i); // 北邊（iz = 0）由西往東
  for (let i = 0; i < n; i++) edge.push(n + i * side); // 東邊由北往南
  for (let i = 0; i < n; i++) edge.push(side * side - 1 - i); // 南邊由東往西
  for (let i = 0; i < n; i++) edge.push((n - i) * side); // 西邊由南往北
  const base = side * side;
  for (let e = 0; e < skirtCount; e++) {
    const src = edge[e];
    const dst = base + e;
    pos[dst * 3] = pos[src * 3];
    pos[dst * 3 + 1] = pos[src * 3 + 1] - skirtDepth;
    pos[dst * 3 + 2] = pos[src * 3 + 2];
    nor[dst * 3] = nor[src * 3];
    nor[dst * 3 + 1] = nor[src * 3 + 1];
    nor[dst * 3 + 2] = nor[src * 3 + 2];
    for (let ch = 0; ch < 4; ch++) col[dst * 4 + ch] = col[src * 4 + ch];
    for (let ch = 0; ch < 4; ch++) land[dst * 4 + ch] = land[src * 4 + ch];
    uv[dst * 2] = uv[src * 2];
    uv[dst * 2 + 1] = uv[src * 2 + 1];
    if (uv1) {
      uv1[dst * 2] = uv1[src * 2];
      uv1[dst * 2 + 1] = uv1[src * 2 + 1];
    }
  }
  for (let e = 0; e < skirtCount; e++) {
    const a = edge[e];
    const b = edge[(e + 1) % skirtCount];
    const sa = base + e;
    const sb = base + ((e + 1) % skirtCount);
    // 兩面都畫，避免視角在區塊外側時看到缺口
    index.push(a, sa, b, b, sa, sb, a, b, sa, b, sb, sa);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aLand', new THREE.BufferAttribute(land, 4, true));
  if (uv1) geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

/** 範圍內是否有陸地或淺灘（主題島的外海區塊不必用細格線） */
function hasLand(x0: number, z0: number, size: number): boolean {
  for (let z = z0; z <= z0 + size; z += 100) for (let x = x0; x <= x0 + size; x += 100) if (sampleTerrainHeight(x, z) > -2.5) return true;
  return false;
}

export function createTerrainStreamer(material: THREE.MeshStandardMaterial): TerrainStreamer {
  const group = new THREE.Group();
  group.name = 'TerrainStreamer';
  const sat = createTerrainSatellite(material);
  const satRange: SatelliteRange = { ...DEFAULT_SATELLITE_RANGE };

  let detailSites: ReadonlyArray<{ x: number; z: number; r: number }> = [];
  let detailFarM = 0;
  /** 區塊內（含外圍 r 公尺）有指定地點時，在這個距離內保持最細的格線 */
  const detailOf = (c: { x0: number; z0: number; size: number }): number =>
    detailSites.some((s) => s.x > c.x0 - s.r && s.x < c.x0 + c.size + s.r && s.z > c.z0 - s.r && s.z < c.z0 + c.size + s.r) ? detailFarM : 0;

  const makeChunk = (
    prefix: string,
    cx: number,
    cz: number,
    x0: number,
    z0: number,
    size = CHUNK_SIZE,
    cells = CELLS,
    frame: SatelliteFrame = null,
    mat: THREE.Material = material
  ): Chunk => ({
    prefix,
    cx,
    cz,
    x0,
    z0,
    size,
    cells,
    lod: -1,
    detailM: detailOf({ x0, z0, size }),
    mesh: null,
    frame,
    material: mat,
  });

  // 附加區域（與舊版無分塊資料時的整個世界）：固定 2 km 區塊
  const chunks: Chunk[] = [];
  for (const b of boundsList()) {
    const nx = Math.ceil((b.maxX - b.minX) / CHUNK_SIZE);
    const nz = Math.ceil((b.maxZ - b.minZ) / CHUNK_SIZE);
    for (let cz = 0; cz < nz; cz++) {
      for (let cx = 0; cx < nx; cx++) {
        const frame = b.regionId ? sat.regionFrame(b.regionId) : sat.mainFrame;
        const mat = b.regionId ? sat.regionMaterial(b.regionId) : sat.mainMaterial;
        const x0 = b.minX + cx * CHUNK_SIZE;
        const z0 = b.minZ + cz * CHUNK_SIZE;
        const cells = chunkIsle(x0, z0, CHUNK_SIZE) >= 0 && hasLand(x0, z0, CHUNK_SIZE) ? ISLE_CELLS : CELLS;
        chunks.push(makeChunk(b.prefix, cx, cz, x0, z0, CHUNK_SIZE, cells, frame, mat));
      }
    }
  }

  // world_v03：台灣本島 10 km 分塊（純海分塊不建網格，由海面補滿）
  const units: TileUnit[] = [];
  const tiles = getTerrainTilesInfo();
  if (tiles) {
    for (const key of tiles.available) {
      const [ix, iz] = key.split('_').map(Number);
      const x0 = tiles.origin_x + ix * tiles.tile_size_m;
      const z0 = tiles.origin_z + iz * tiles.tile_size_m;
      units.push({
        key,
        rect: { minX: x0, maxX: x0 + tiles.tile_size_m, minZ: z0, maxZ: z0 + tiles.tile_size_m },
        far: makeChunk('far_', ix, iz, x0, z0, tiles.tile_size_m, FAR_CELLS, sat.mainFrame, sat.mainMaterial),
        near: null,
      });
    }
  }

  const surfaceCbs: Array<(rect: WorldRect) => void> = [];
  const notifySurface = (rect: WorldRect) => {
    for (const cb of surfaceCbs) cb(rect);
  };

  /** 區塊網格在 (x, z) 的高度：與 buildChunkGeometry 相同的格點與對角線（b–c）切分 */
  const chunkHeight = (c: Chunk, x: number, z: number): number | null => {
    if (!c.mesh || c.lod < 0) return null;
    const lx = x - c.x0;
    const lz = z - c.z0;
    if (lx < 0 || lz < 0 || lx > c.size || lz > c.size) return null;
    const step = c.cells === FAR_CELLS ? 1 : LOD_STEPS[c.lod];
    const n = c.cells / step;
    const sp = c.size / n;
    const side = n + 1;
    const fx = lx / sp;
    const fz = lz / sp;
    const ix = Math.min(Math.floor(fx), n - 1);
    const iz = Math.min(Math.floor(fz), n - 1);
    const tx = fx - ix;
    const tz = fz - iz;
    const p = (c.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).array;
    const a = iz * side + ix;
    const ha = p[a * 3 + 1];
    const hb = p[(a + 1) * 3 + 1];
    const hc = p[(a + side) * 3 + 1];
    const hd = p[(a + side + 1) * 3 + 1];
    // 三角形 (a, c, b) 與 (b, c, d)
    if (tx + tz <= 1) return ha + (hb - ha) * tx + (hc - ha) * tz;
    return hd + (hc - hd) * (1 - tx) + (hb - hd) * (1 - tz);
  };

  const unitByKey = new Map(units.map((u) => [u.key, u]));
  // 附加區域區塊的空間索引（2 km 格）：surfaceHeight 每秒可能呼叫數萬次，不逐一比對全部區塊
  const chunkIndex = new Map<string, Chunk[]>();
  for (const c of chunks) {
    for (let gz = Math.floor(c.z0 / CHUNK_SIZE); gz <= Math.floor((c.z0 + c.size) / CHUNK_SIZE); gz++) {
      for (let gx = Math.floor(c.x0 / CHUNK_SIZE); gx <= Math.floor((c.x0 + c.size) / CHUNK_SIZE); gx++) {
        const k = `${gx}_${gz}`;
        const list = chunkIndex.get(k);
        if (list) list.push(c);
        else chunkIndex.set(k, [c]);
      }
    }
  }

  const distToRect = (r: WorldRect, cam: THREE.Vector3): number => {
    const dx = Math.max(0, r.minX - cam.x, cam.x - r.maxX);
    const dz = Math.max(0, r.minZ - cam.z, cam.z - r.maxZ);
    return Math.hypot(dx, dz);
  };

  const desiredLod = (c: Chunk, cam: THREE.Vector3): number => {
    const cxm = c.x0 + c.size / 2;
    const czm = c.z0 + c.size / 2;
    // 與區塊外框的水平距離，加上相機高度的一半（高空時整體放寬）
    const dx = Math.max(0, Math.abs(cam.x - cxm) - c.size / 2);
    const dz = Math.max(0, Math.abs(cam.z - czm) - c.size / 2);
    const d = Math.hypot(dx, dz, Math.max(0, cam.y) * 0.5);
    if (d < c.detailM * (c.lod === 0 ? HYSTERESIS : 1)) return 0;
    let lod = LOD_DIST.length;
    for (let i = 0; i < LOD_DIST.length; i++) {
      const limit = (i === 0 && c.cells === ISLE_CELLS ? ISLE_FINE_M : LOD_DIST[i]) * (c.lod >= 0 && c.lod <= i ? HYSTERESIS : 1);
      if (d < limit) {
        lod = i;
        break;
      }
    }
    return lod;
  };

  const setLod = (c: Chunk, lod: number) => {
    // 遠景網格只有一個層級（step 1 = 500 m）
    const step = c.cells === FAR_CELLS ? 1 : LOD_STEPS[lod];
    const geo = buildChunkGeometry(c.x0, c.z0, c.size, c.cells, step, c.frame);
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, c.material);
      c.mesh.name = `Terrain_${c.prefix}${c.cx}_${c.cz}`;
      c.mesh.receiveShadow = true;
      c.mesh.castShadow = false;
      c.mesh.position.set(c.x0, 0, c.z0);
      c.mesh.matrixAutoUpdate = false;
      c.mesh.updateMatrix();
      group.add(c.mesh);
    }
    c.lod = lod;
    notifySurface({ minX: c.x0, maxX: c.x0 + c.size, minZ: c.z0, maxZ: c.z0 + c.size });
  };

  const disposeChunk = (c: Chunk) => {
    if (!c.mesh) return;
    group.remove(c.mesh);
    c.mesh.geometry.dispose();
    c.mesh = null;
    c.lod = -1;
  };

  const nearChunksFor = (u: TileUnit): Chunk[] => {
    const per = Math.round((u.rect.maxX - u.rect.minX) / CHUNK_SIZE);
    const list: Chunk[] = [];
    for (let cz = 0; cz < per; cz++) {
      for (let cx = 0; cx < per; cx++) {
        list.push(
          makeChunk(
            `${u.key}_`,
            cx,
            cz,
            u.rect.minX + cx * CHUNK_SIZE,
            u.rect.minZ + cz * CHUNK_SIZE,
            CHUNK_SIZE,
            CELLS,
            sat.mainFrame,
            sat.tileMaterial(u.key) ?? sat.mainMaterial
          )
        );
      }
    }
    return list;
  };

  /** 分塊資料到達：該範圍內的網格全部標記為需重建 */
  const offTileLoaded = onTerrainTileLoaded((rect) => {
    const overlaps = (c: Chunk) =>
      c.x0 <= rect.maxX && c.x0 + c.size >= rect.minX && c.z0 <= rect.maxZ && c.z0 + c.size >= rect.minZ;
    for (const u of units) {
      if (overlaps(u.far) && u.far.mesh) u.far.lod = -2;
      for (const c of u.near ?? []) if (overlaps(c) && c.mesh) c.lod = -2;
    }
  });

  /** 換掉某分塊近景網格的材質（分塊影像載入完成或釋放） */
  const setNearMaterial = (u: TileUnit, mat: THREE.Material) => {
    for (const c of u.near ?? []) {
      c.material = mat;
      if (c.mesh) c.mesh.material = mat;
    }
  };
  sat.onTileReady((key) => {
    const u = units.find((v) => v.key === key);
    const mat = sat.tileMaterial(key);
    if (u && mat) setNearMaterial(u, mat);
  });

  /** 收集本幀要建的網格；pri 越小越優先 */
  const collect = (cam: THREE.Vector3, todo: Array<{ c: Chunk; lod: number; pri: number }>) => {
    for (const c of chunks) {
      const lod = desiredLod(c, cam);
      if (lod !== c.lod) todo.push({ c, lod, pri: lod < c.lod || c.lod < 0 ? lod : lod + 10 });
    }
    for (const u of units) {
      const d = distToRect(u.rect, cam);
      // 分塊衛星影像：較近才載入，遠離後換回總覽影像並釋放
      if (sat.enabled) {
        if (satRange.tiles && d < satRange.loadM) sat.wantTile(u.key, true);
        else if (!satRange.tiles || d > satRange.releaseM) {
          if (sat.tileMaterial(u.key)) setNearMaterial(u, sat.mainMaterial);
          sat.wantTile(u.key, false);
        }
      }
      if (!u.near && d < NEAR_ON) u.near = nearChunksFor(u);
      else if (u.near && d > NEAR_OFF) {
        u.near.forEach(disposeChunk);
        u.near = null;
      }
      if (u.near) {
        let ready = true;
        for (const c of u.near) {
          const lod = desiredLod(c, cam);
          if (lod !== c.lod) {
            todo.push({ c, lod, pri: lod < c.lod || c.lod < 0 ? lod : lod + 10 });
            if (c.lod < 0 && !c.mesh) ready = false;
          }
        }
        // 近景全部建好才隱藏遠景，避免露出破洞
        if (u.far.mesh && u.far.mesh.visible !== !ready) {
          u.far.mesh.visible = !ready;
          notifySurface(u.rect);
        }
        if (!u.far.mesh) todo.push({ c: u.far, lod: 0, pri: 1 });
      } else {
        if (u.far.lod !== 0) todo.push({ c: u.far, lod: 0, pri: u.far.mesh ? 12 : 6 });
        if (u.far.mesh && !u.far.mesh.visible) {
          u.far.mesh.visible = true;
          notifySurface(u.rect);
        }
      }
    }
  };

  let pending = 0;
  let lastPrefetch = { x: Infinity, z: Infinity };
  const airports = getAirports();
  const update = (cam: THREE.Vector3) => {
    // 相機每移動 2 km 檢查一次周邊分塊是否已載入
    if (tiles && Math.hypot(cam.x - lastPrefetch.x, cam.z - lastPrefetch.z) > 2000) {
      requestTilesAround(cam.x, cam.z, TILE_PREFETCH_M);
      lastPrefetch = { x: cam.x, z: cam.z };
    }
    // 割草條紋與最近機場的跑道平行
    let nearest = Infinity;
    for (const a of airports) {
      const d = (a.x - cam.x) ** 2 + (a.z - cam.z) ** 2;
      if (d >= nearest) continue;
      nearest = d;
      setMowDirection(a.heading_deg);
    }
    const todo: Array<{ c: Chunk; lod: number; pri: number }> = [];
    collect(cam, todo);
    pending = todo.length;
    if (!todo.length) return;
    todo.sort((a, b2) => a.pri - b2.pri);
    for (let i = 0; i < Math.min(MAX_BUILDS_PER_FRAME, todo.length); i++) setLod(todo[i].c, todo[i].lod);
    pending -= Math.min(MAX_BUILDS_PER_FRAME, todo.length);
  };

  const primeAt = (p: THREE.Vector3) => {
    if (tiles) requestTilesAround(p.x, p.z, TILE_PREFETCH_M);
    lastPrefetch = { x: p.x, z: p.z };
    // 近景兩輪：第一輪建立近景清單與遠景，第二輪把近景建到應有層級
    for (let pass = 0; pass < 2; pass++) {
      const todo: Array<{ c: Chunk; lod: number; pri: number }> = [];
      collect(p, todo);
      for (const t of todo) setLod(t.c, t.lod);
    }
    for (const u of units) {
      if (u.near && u.far.mesh && u.far.mesh.visible) {
        u.far.mesh.visible = false;
        notifySurface(u.rect);
      }
    }
    pending = 0;
  };

  const all = () => [...chunks, ...units.flatMap((u) => [u.far, ...(u.near ?? [])])];

  const getStats = () => {
    let triangles = 0;
    let count = 0;
    for (const c of all()) {
      if (!c.mesh) continue;
      count++;
      if (c.mesh.visible && c.mesh.geometry.index) triangles += c.mesh.geometry.index.count / 3;
    }
    return { chunks: count, triangles, pending, satelliteTiles: sat.getStats().tileTextures };
  };

  return {
    group,
    update,
    primeAt,
    getStats,
    surfaceHeight: (x, z) => {
      const near = chunkIndex.get(`${Math.floor(x / CHUNK_SIZE)}_${Math.floor(z / CHUNK_SIZE)}`);
      if (near) {
        for (const c of near) {
          const h = chunkHeight(c, x, z);
          if (h !== null) return h;
        }
      }
      if (tiles) {
        const ix = Math.floor((x - tiles.origin_x) / tiles.tile_size_m);
        const iz = Math.floor((z - tiles.origin_z) / tiles.tile_size_m);
        const u = unitByKey.get(`${ix}_${iz}`);
        if (u) {
          // 近景區塊已建好就以近景為準（遠景隱藏前兩者短暫重疊，取較細者）
          if (u.near) {
            for (const c of u.near) {
              const h = chunkHeight(c, x, z);
              if (h !== null) return h;
            }
          }
          if (u.far.mesh?.visible) return chunkHeight(u.far, x, z);
        }
      }
      return null;
    },
    gridOrigin: (x, z) => {
      const c = chunkIndex.get(`${Math.floor(x / CHUNK_SIZE)}_${Math.floor(z / CHUNK_SIZE)}`)?.find((k) => x >= k.x0 && x <= k.x0 + k.size && z >= k.z0 && z <= k.z0 + k.size);
      return c ? [c.x0, c.z0] : [0, 0];
    },
    onSurfaceChanged: (cb) => {
      surfaceCbs.push(cb);
    },
    onSatelliteImage: (cb) => sat.onImage(cb),
    setDetailSites: (sites, farM) => {
      detailSites = sites;
      detailFarM = farM;
      for (const c of all()) c.detailM = detailOf(c);
    },
    setSatelliteRange: (range) => {
      Object.assign(satRange, range);
      // 釋放距離不得小於載入距離，避免同一分塊每幀來回載入
      satRange.releaseM = Math.max(satRange.releaseM, satRange.loadM + 1000);
    },
    dispose: () => {
      offTileLoaded();
      for (const c of all()) c.mesh?.geometry.dispose();
      sat.dispose();
    },
  };
}
