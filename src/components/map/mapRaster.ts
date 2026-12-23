// 地圖底圖：由北台灣高度與地表分類網格產生「分層設色 + 地形陰影」影像（每 50 m 一像素）。
// 只在第一次顯示地圖時產生一次（約 150 萬格，桌機約數十毫秒），之後重複使用同一張畫布。

import {
  getWorldGrid,
  getWorldRegions,
  LANDCOVER,
  sampleLandcover,
  sampleTerrainHeight,
  WORLD_CONFIG,
} from '../../sim/terrainData';
import { SKY_ISLES } from '../../sim/skyIslesLayout';

export interface MapRaster {
  canvas: HTMLCanvasElement;
  /** 影像左上角（西北角）的世界座標 */
  originX: number;
  originZ: number;
  /** 每像素代表的公尺數 */
  metersPerPx: number;
  widthM: number;
  heightM: number;
  /** 附加區域（金門等）的底圖；主網格以外各自一張畫布 */
  extras: MapRaster[];
  /** 名稱（主網格為「北台灣」） */
  label: string;
  /** 主網格與所有附加區域的外接範圍（「全圖」用） */
  bounds: { originX: number; originZ: number; widthM: number; heightM: number };
  /** 已載入世界資料時才有浮光群島（虛構奇幻區域） */
  hasSkyIsles: boolean;
}

/** 地圖視圖範圍（世界座標，西北角與寬高） */
export type MapArea = Pick<MapRaster, 'originX' | 'originZ' | 'widthM' | 'heightM'>;

/** 浮光群島的視圖範圍 */
export const SKY_ISLES_AREA: MapArea = {
  originX: SKY_ISLES.center.x - SKY_ISLES.radius_m - 1000,
  originZ: SKY_ISLES.center.z - SKY_ISLES.radius_m - 2500,
  widthM: SKY_ISLES.radius_m * 2 + 2000,
  heightM: SKY_ISLES.radius_m * 2 + 5000,
};

type RGB = [number, number, number];

// 地表分類底色（偏低彩度，讓疊加的航跡、機場與文字清楚）
const COVER_COLORS: Record<number, RGB> = {
  [LANDCOVER.beach]: [196, 184, 140],
  [LANDCOVER.farmland]: [134, 160, 98],
  [LANDCOVER.urban]: [168, 158, 146],
  [LANDCOVER.forest]: [78, 116, 70],
  [LANDCOVER.alpine]: [150, 140, 118],
  [LANDCOVER.airport]: [140, 146, 150],
  [LANDCOVER.port]: [152, 150, 146],
};

const SEA_SHALLOW: RGB = [38, 86, 112];
const SEA_DEEP: RGB = [16, 42, 64];
/** 高山頂部（約 3,000 m）的淡色 */
const SUMMIT: RGB = [214, 208, 196];

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

let cached: MapRaster | null = null;

/** 取得（必要時產生）地圖底圖 */
export function getMapRaster(): MapRaster {
  if (cached) return cached;
  cached = buildRaster();
  return cached;
}

function buildRaster(): MapRaster {
  const grid = getWorldGrid();
  const main = buildGridRaster(grid, '台灣');
  main.extras = getWorldRegions().map((r) => buildGridRaster(r, r.name, true));
  const all: MapArea[] = [main, ...main.extras];
  // 浮光群島在地形網格北緣之外，「全圖」要一併納入；未載入世界資料時沒有這個區域
  main.hasSkyIsles = grid !== null;
  if (main.hasSkyIsles) all.push(SKY_ISLES_AREA);
  const x0 = Math.min(...all.map((r) => r.originX));
  const z0 = Math.min(...all.map((r) => r.originZ));
  const x1 = Math.max(...all.map((r) => r.originX + r.widthM));
  const z1 = Math.max(...all.map((r) => r.originZ + r.heightM));
  main.bounds = { originX: x0, originZ: z0, widthM: x1 - x0, heightM: z1 - z0 };
  return main;
}

type GridLike = {
  originX: number;
  originZ: number;
  spacing: number;
  cols: number;
  rows: number;
  heights: Float32Array;
  cover: Uint8Array;
} | null;

/** @param fadeSea 海面往外框淡出，疊在主網格上時不留方框（附加區域用） */
function buildGridRaster(grid: GridLike, label: string, fadeSea = false): MapRaster {
  let cols: number;
  let rows: number;
  let originX: number;
  let originZ: number;
  let sp: number;
  let heightAt: (i: number, j: number) => number;
  let coverAt: (i: number, j: number) => number;

  if (grid) {
    ({ cols, rows, spacing: sp, originX, originZ } = grid);
    const h = grid.heights;
    const c = grid.cover;
    heightAt = (i, j) => h[i * cols + j];
    coverAt = (i, j) => c[i * cols + j];
  } else {
    // 未載入北台灣資料：以程序地形取樣（±3.2 km，每 25 m 一像素）
    sp = 25;
    const half = WORLD_CONFIG.terrainSize / 2;
    originX = -half;
    originZ = -half;
    cols = rows = Math.round(WORLD_CONFIG.terrainSize / sp) + 1;
    const hs = new Float32Array(cols * rows);
    const cs = new Uint8Array(cols * rows);
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const x = originX + j * sp;
        const z = originZ + i * sp;
        hs[i * cols + j] = sampleTerrainHeight(x, z);
        cs[i * cols + j] = hs[i * cols + j] <= WORLD_CONFIG.waterLevel ? LANDCOVER.sea : sampleLandcover(x, z);
      }
    }
    heightAt = (i, j) => hs[i * cols + j];
    coverAt = (i, j) => cs[i * cols + j];
  }

  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return finish({ canvas, originX, originZ, metersPerPx: sp, widthM: cols * sp, heightM: rows * sp, label });
  }
  const img = ctx.createImageData(cols, rows);
  const data = img.data;

  // 地形陰影：光源方位 315°（西北）、仰角 45°（地圖製圖慣例）；高度誇張 2 倍讓低丘也看得出起伏
  const exaggeration = 2;
  const az = (315 * Math.PI) / 180;
  const alt = (45 * Math.PI) / 180;
  // 光源方向（east, north, up）
  const lx = Math.sin(az) * Math.cos(alt);
  const ly = Math.cos(az) * Math.cos(alt);
  const lz = Math.sin(alt);

  const fadeCells = 0.2 * Math.min(cols, rows);
  for (let i = 0; i < rows; i++) {
    const iu = i > 0 ? i - 1 : i; // 北側
    const id = i < rows - 1 ? i + 1 : i; // 南側
    for (let j = 0; j < cols; j++) {
      const k = (i * cols + j) * 4;
      const cover = coverAt(i, j);
      const h = heightAt(i, j);
      let rgb: RGB;
      if (cover === LANDCOVER.sea) {
        const depth = Math.min(1, Math.max(0, -h / 45));
        rgb = mix(SEA_SHALLOW, SEA_DEEP, depth);
      } else {
        const base = COVER_COLORS[cover] ?? COVER_COLORS[LANDCOVER.forest];
        // 分層設色：海拔越高越偏向淡色岩壁（遊戲高度已是實際 0.8 倍，最高約 3,080 m）
        const t = Math.min(1, Math.max(0, (h - 600) / 2400));
        rgb = mix(base, SUMMIT, t * t * 0.85);
        // 地形陰影
        const jl = j > 0 ? j - 1 : j;
        const jr = j < cols - 1 ? j + 1 : j;
        const dzdx = ((heightAt(i, jr) - heightAt(i, jl)) * exaggeration) / ((jr - jl || 1) * sp);
        // 列號往南遞增，所以「往北」的坡度 = (北 − 南) / 距離
        const dzdy = ((heightAt(iu, j) - heightAt(id, j)) * exaggeration) / ((id - iu || 1) * sp);
        const nlen = Math.hypot(dzdx, dzdy, 1);
        const shade = (-dzdx * lx - dzdy * ly + lz) / nlen;
        const f = 0.45 + 0.75 * Math.max(0, shade);
        rgb = [rgb[0] * f, rgb[1] * f, rgb[2] * f];
      }
      data[k] = rgb[0];
      data[k + 1] = rgb[1];
      data[k + 2] = rgb[2];
      const edge = Math.min(i, j, rows - 1 - i, cols - 1 - j);
      data[k + 3] = fadeSea && cover === LANDCOVER.sea ? 255 * Math.min(1, edge / fadeCells) : 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 網格中心點即像素中心：影像左上角往西北偏半格
  return finish({
    canvas,
    originX: originX - sp / 2,
    originZ: originZ - sp / 2,
    metersPerPx: sp,
    widthM: cols * sp,
    heightM: rows * sp,
    label,
  });
}

function finish(r: Omit<MapRaster, 'extras' | 'bounds' | 'hasSkyIsles'>): MapRaster {
  return { ...r, extras: [], hasSkyIsles: false, bounds: { originX: r.originX, originZ: r.originZ, widthM: r.widthM, heightM: r.heightM } };
}
