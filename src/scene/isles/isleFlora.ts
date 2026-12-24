// 主題島的樹木：各主題的疏密與樹種（純函式）。沿用全島植被系統的樹木模型，只決定種什麼、種多密、樹冠顏色。
// 種類對應：橄欖＝矮闊葉樹（灰綠）、柏木＝窄針葉樹（深綠）、樺木＝闊葉樹（黃綠）、山櫻＝闊葉樹（粉紅）。

import { LANDCOVER } from '../../sim/terrainData';
import { packRgb, Species, type SiteSample } from '../vegetation/vegetationRules';

/** 主題序號（terrainData.ts 的 ISLE_THEMES） */
const enum T {
  NL,
  GR,
  EU,
  JP,
  NO,
  SP,
  SEA,
  ME,
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const hex = (c: number): number => packRgb(c >> 16, (c >> 8) & 255, c & 255);
/** 指定樹冠顏色（sRGB）：vegetationSystem.ts 的著色器以 −2 以下的值辨識 */
export const vivid = (c: number): number => -2 - hex(c);
export const BLOSSOM = [vivid(0xef9dbf), vivid(0xe683ab), vivid(0xf5bcd2)] as const;
export const OLIVE = [vivid(0x7d8a66), vivid(0x8a9470), vivid(0x6f7d58)] as const;
export const CYPRESS = vivid(0x2f472b);
export const BIRCH = [vivid(0x6c8a40), vivid(0x7d9649)] as const;
export const SPRUCE = vivid(0x2e4a35);

/** 每 8 m 候選點長樹的機率；noise 為約 90 m 尺度的雜訊（0～1），讓樹成叢 */
export function isleDensity(theme: number, s: SiteSample, noise: number): number {
  const { cover, elevation: y, slope } = s;
  if (y < 1.5) return 0;
  const forest = cover === LANDCOVER.forest;
  const farm = cover === LANDCOVER.farmland;
  const town = cover === LANDCOVER.urban;
  const wild = cover === LANDCOVER.alpine;
  const clump = smooth(0.45, 0.75, noise);
  const flat = 1 - 0.92 * smooth(0.75, 1.15, slope);
  let d = 0;
  switch (theme) {
    case T.NL:
      d = forest ? 0.72 : farm ? 0.012 * clump : town ? 0.03 : 0.05 * clump;
      break;
    case T.GR:
      d = forest ? 0.42 : farm ? 0.10 + 0.08 * clump : town ? 0.02 : 0.015 + 0.07 * clump;
      break;
    case T.EU:
      d = forest ? 0.92 : farm ? 0.012 + 0.03 * smooth(0.72, 0.85, noise) : town ? 0.05 : 0.16 * clump;
      break;
    case T.JP:
      d = forest ? 0.53 * (1 - smooth(200, 262, y)) : farm ? 0.012 + 0.03 * clump : town ? 0.045 : 0.3 * clump;
      break;
    case T.NO:
      d = (forest ? 0.85 : farm ? 0.012 : town ? 0.02 : 0.02 + 0.16 * clump) * (1 - smooth(200, 285, y));
      break;
    case T.SP:
      // 椰林：沙洲中央成叢，灘邊只有零星幾棵
      d = town ? 0.14 : cover === LANDCOVER.sea ? 0 : (cover === LANDCOVER.beach ? 0.08 + 0.20 * clump : 0.62 + 0.2 * clump) * smooth(1.5, 2.1, y);
      break;
    case T.SEA:
      d = forest ? 0.74 : farm ? 0.012 + 0.05 * smooth(0.70, 0.85, noise) : town ? 0.08 : 0.3;
      break;
    case T.ME:
      d = farm ? 0.26 + 0.16 * clump : town ? 0.012 : 0;
      break;
  }
  return d * flat;
}

/** 灌木與草叢的機率（沒長樹的候選點） */
export function isleScrub(theme: number, s: SiteSample, noise: number): number {
  if (s.elevation < 2 || s.slope > 0.8 || s.cover === LANDCOVER.farmland || s.cover === LANDCOVER.urban) return 0;
  const k = [0.05, 0.20, 0.05, 0.10, 0.10, 0.16, 0.12, 0.006][theme] ?? 0;
  return k * (0.4 + 1.2 * noise);
}

export interface FloraPick {
  species: Species;
  /** 相對於模型基準高度的倍率 */
  scale: number;
  /** 樹冠顏色（vivid）；undefined＝模型原色 */
  tint?: number;
}

/** 選樹種；r、r2 為互不相關的 0～1 雜湊值，noise 同 isleDensity */
export function islePick(theme: number, s: SiteSample, r: number, r2: number, noise: number): FloraPick {
  const pick = <V>(list: readonly V[]): V => list[Math.min(list.length - 1, Math.floor(r2 * list.length))];
  const size = 0.85 + 0.4 * r2;
  const y = s.elevation;
  switch (theme) {
    case T.GR:
      if (s.cover === LANDCOVER.farmland) return { species: Species.Broadleaf, scale: 0.42 + 0.16 * r2, tint: pick(OLIVE) };
      if (r < 0.34) return { species: Species.Conifer, scale: 0.55 + 0.35 * r2, tint: CYPRESS };
      if (r < 0.62) return { species: Species.Pine, scale: 0.62 * size };
      return { species: Species.Broadleaf, scale: 0.45 * size, tint: pick(OLIVE) };
    case T.EU:
      if (s.cover === LANDCOVER.forest && r < 0.24) return { species: Species.Conifer, scale: 1.05 * size };
      return { species: Species.Broadleaf, scale: 1.05 * size };
    case T.JP: {
      const blossom = s.cover === LANDCOVER.forest ? 0.10 + 0.55 * smooth(0.60, 0.78, noise) * (1 - smooth(110, 190, y)) : 0.8;
      if (r < blossom) return { species: Species.Broadleaf, scale: 0.72 * size, tint: pick(BLOSSOM) };
      const k = (r - blossom) / Math.max(1e-3, 1 - blossom);
      if (k < 0.45) return { species: Species.Conifer, scale: 1.24 * size };
      if (k < 0.58) return { species: Species.Bamboo, scale: 1.12 * size };
      if (k < 0.68) return { species: Species.Pine, scale: 0.8 * size };
      return { species: Species.Broadleaf, scale: 1.18 * size };
    }
    case T.NO:
      if (r < 0.74 - 0.35 * smooth(0.6, 0.8, noise)) return { species: Species.Conifer, scale: 0.95 * size * (1 - 0.45 * smooth(120, 270, y)), tint: SPRUCE };
      return { species: Species.Broadleaf, scale: 0.68 * size, tint: pick(BIRCH) };
    case T.SP:
      if (r < 0.74) return { species: Species.Coconut, scale: size };
      if (r < 0.88) return { species: Species.Pandanus, scale: size };
      return { species: Species.Broadleaf, scale: 0.55 * size };
    case T.SEA:
      if (s.cover !== LANDCOVER.forest) return r < 0.6 ? { species: Species.Coconut, scale: size } : r < 0.75 ? { species: Species.Palm, scale: 0.9 * size } : { species: Species.Broadleaf, scale: 0.7 * size };
      if (r < 0.13) return { species: Species.Coconut, scale: 1.05 * size };
      if (r < 0.22) return { species: Species.Bamboo, scale: 1.15 * size };
      if (r < 0.32) return { species: Species.Palm, scale: size };
      return { species: Species.Broadleaf, scale: 1.16 * size };
    case T.ME:
      return r < 0.86 ? { species: Species.Palm, scale: 0.8 * size } : { species: Species.Acacia, scale: 0.6 * size };
    default:
      return r < 0.1 ? { species: Species.Pine, scale: 0.8 * size } : { species: Species.Broadleaf, scale: size };
  }
}
