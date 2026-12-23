// V4 全島植被：樹種與密度規則（純函式，便於測試）。
//
// 依據：
// - 地表分類（世界資料 cover，約 50 m 格距）決定「可以長樹的地方」：森林、高山、農田邊緣。
// - Sentinel-2 衛星色彩（Q4 影像，CPU 端降採樣）決定「實際看得到樹冠的地方」：
//   沿用 V3 的植被判斷（綠色主導且飽和），再以亮度區分深色樹冠與較亮的稻田、草地。
// - 樹種依海拔帶與緯度分配。台灣植群帶的海拔區間依一般理解整理（低海拔闊葉林、
//   約 1,500–2,500 m 針闊葉混合、2,500 m 以上針葉林、約 3,500 m 以上森林界線），需驗證；
//   世界資料的高度為實際海拔 × 0.8，換算時先除回實際海拔。
// - 南部（約北緯 23.5° 以南）低海拔農地與海岸多檳榔、椰子，依一般理解設定比例，需驗證。

import { LANDCOVER } from '../../sim/terrainData';

/** 地形垂直比例（世界資料高度 = 實際海拔 × 0.8，見 docs/world-v03.md） */
export const VERTICAL_SCALE = 0.8;

/** 北緯 23.5° 在本島投影的 z（z = 1380 + (25.0777 − 緯度) × 110574 × 0.5） */
export const TROPIC_Z = 1380 + (25.0777 - 23.5) * 110574 * 0.5;

export const enum Species {
  Broadleaf = 0,
  Conifer = 1,
  Palm = 2,
  Bamboo = 3,
}
export const SPECIES_COUNT = 4;
export const SPECIES_NAMES = ['broadleaf', 'conifer', 'palm', 'bamboo'] as const;

export interface SiteSample {
  /** 地表分類（LANDCOVER） */
  cover: number;
  /** 衛星影像植被度 0～1；沒有影像時為 −1 */
  veg: number;
  /** 衛星影像樹冠度（深綠）0～1；沒有影像時為 −1 */
  canopy: number;
  /** 世界高度（公尺，已含 0.8 倍垂直比例） */
  elevation: number;
  /** 坡度（高差／水平距離） */
  slope: number;
  /** 世界 z（判斷緯度） */
  z: number;
  /** 離島的旱作程度（sampleDryland）：澎湖 1、金門 0.5、其他 0；季風強、樹木矮而稀 */
  dryland?: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** 實際海拔（公尺） */
export function realElevation(worldY: number): number {
  return worldY / VERTICAL_SCALE;
}

/**
 * 候選點長樹的機率（0～1）。候選點約每 8 m 一個，1 代表樹冠幾乎連成一片。
 * 機場、沙灘、海面一律 0；都市的行道樹與公園另見 townTreeDensity（須先知道房屋位置）。
 */
export function treeDensity(s: SiteSample): number {
  if (s.elevation < 1.5) return 0;
  const e = realElevation(s.elevation);
  // 森林界線：約 3,300 m 起變稀、3,700 m 以上只剩灌叢（以地表顏色呈現）
  const treeline = 1 - smoothstep(3300, 3700, e);
  if (treeline <= 0) return 0;
  const hasImage = s.veg >= 0;
  const veg = hasImage ? s.veg : 1;
  const canopy = hasImage ? s.canopy : 0.7;
  let d: number;
  switch (s.cover) {
    case LANDCOVER.forest:
      // 影像不是綠色（崩塌地、伐木、道路、溪床）時大幅降低
      d = mix(0.04, 1, veg) * mix(0.55, 1, canopy);
      break;
    case LANDCOVER.alpine:
      d = 0.35 * mix(0.1, 1, veg);
      break;
    case LANDCOVER.farmland:
      // 農田本身不長樹：只有影像看得到深色樹冠（果園、檳榔園、防風林、聚落竹叢）時才放
      d = veg * (0.03 + 0.72 * canopy * canopy);
      break;
    case LANDCOVER.coastal:
      // 沙灘後方的低地：影像偏綠處成片種防風林，其餘為草地與沙地
      d = veg * (0.10 + 0.80 * canopy);
      break;
    default:
      return 0;
  }
  // 澎湖東北季風強，喬木少，多為草地與矮灌叢；金門造林多，只略減
  d *= 1 - 0.75 * smoothstep(0.5, 1, s.dryland ?? 0);
  // 懸崖（約 55° 以上）只零星長樹
  d *= 1 - 0.7 * smoothstep(1.1, 1.6, s.slope);
  return clamp01(d * treeline);
}

/**
 * 市街空地的樹（行道樹、庭院、公園）：成片的公園較密，其餘零星；影像偏綠處加密。
 * 只用在已排除房屋與道路的位置。比例為遊戲設定。
 */
export function townTreeDensity(x: number, z: number, veg: number): number {
  const u = x / 130;
  const v = z / 130;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const s = smoothstep(0, 1, u - i);
  const t = smoothstep(0, 1, v - j);
  const n = mix(mix(hash2(i, j, 21), hash2(i + 1, j, 21), s), mix(hash2(i, j + 1, 21), hash2(i + 1, j + 1, 21), s), t);
  return 0.07 + 0.30 * smoothstep(0.52, 0.85, n) + 0.30 * Math.max(0, veg);
}

/**
 * 依海拔帶、緯度與地表分類選樹種；r 為該候選點的 0～1 雜湊值（與密度用的雜湊不同）。
 */
export function pickSpecies(s: SiteSample, r: number): Species {
  const e = realElevation(s.elevation);
  // 海岸防風林：木麻黃為主（以針葉樹形代表），夾雜闊葉樹
  if (s.cover === LANDCOVER.coastal) return r < 0.72 ? Species.Conifer : Species.Broadleaf;
  // 離島：木麻黃（以針葉樹形代表）與低矮闊葉樹，不種檳榔、竹
  if (s.dryland) return r < 0.45 ? Species.Conifer : Species.Broadleaf;
  const south = smoothstep(TROPIC_Z - 15000, TROPIC_Z + 15000, s.z);
  // 南部低海拔：農地多檳榔園、森林邊緣少量椰子與檳榔
  if (e < 350 && south > 0) {
    const palm = s.cover === LANDCOVER.farmland ? 0.7 * south : 0.12 * south;
    if (r < palm) return Species.Palm;
  }
  // 北部低海拔農地的樹冠多為聚落竹叢與果樹
  if (s.cover === LANDCOVER.farmland && e < 500 && r > 0.72) return Species.Bamboo;
  // 低中海拔山坡的竹林（孟宗竹、桂竹等），約 200–1,200 m
  if (e > 200 && e < 1200 && r > 0.88) return Species.Bamboo;
  // 1,500–2,500 m 針闊葉混合，往上逐漸全為針葉
  const coniferShare = smoothstep(1500, 2500, e);
  const r2 = (r * 7.31) % 1;
  return r2 < coniferShare ? Species.Conifer : Species.Broadleaf;
}

/** 樹高倍率：海拔越高越矮（接近森林界線），各樹種基準高度在模型內 */
export function heightFactor(s: SiteSample, r: number): number {
  const e = realElevation(s.elevation);
  const alpine = 1 - 0.45 * smoothstep(2900, 3600, e);
  const wind = 1 - 0.45 * smoothstep(0.5, 1, s.dryland ?? 0);
  return (0.92 + r * 0.55) * alpine * wind;
}

/** 把 sRGB 顏色（0～255）壓成一個浮點數（24 位元整數，float32 可精確表示）；著色器再拆回 */
export function packRgb(r: number, g: number, b: number): number {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return c(r) * 65536 + c(g) * 256 + c(b);
}

/** 由 32 位元整數座標產生 0～1 雜湊（同一位置每次結果相同） */
export function hash2(ix: number, iz: number, salt: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 衛星像素（sRGB 0～255）→ 植被度、樹冠度；與 V3 地表細節的分類門檻一致（線性色彩空間） */
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function classifyPixel(r8: number, g8: number, b8: number): { veg: number; canopy: number } {
  const r = LIN[r8];
  const g = LIN[g8];
  const b = LIN[b8];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const sat = (mx - mn) / (mx + 1e-4);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const veg = smoothstep(0.004, 0.03, g - Math.max(r, b * 1.05)) * smoothstep(0.26, 0.46, sat);
  // 實測（Q4 影像）：山區森林亮度中位數約 0.06–0.07，平原稻田與草地約 0.11–0.24
  const canopy = 1 - smoothstep(0.075, 0.15, lum);
  return { veg, canopy };
}
