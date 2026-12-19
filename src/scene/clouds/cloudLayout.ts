/**
 * V2 積雲配置（純函式，可單元測試）。
 *
 * 世界以 CELL_M 見方的格子劃分（在「隨風漂移」的座標系中），每格依雜湊決定是否有一朵積雲、
 * 大小、雲底高度與組成的雲團（puff）。雲量改變時，雜湊值低於雲量的格子才有雲，
 * 並依兩者差距逐步長大，動態天候變化時不會整片突然出現。
 *
 * 尺寸依一般理解的晴天積雲（淡積雲、中積雲）：寬約 0.7～3 km、厚約為寬的 0.45～0.95（上限 2.5 km）；
 * 雷雨時部分格子長成高聳的積雨雲（雲頂可達數公里，數值為遊戲設定，需驗證）。
 */

export const CELL_M = 2000;

export interface CloudShape {
  /** 雲中心（漂移座標系，m） */
  x: number;
  z: number;
  /** 雲底高度（海拔 m） */
  baseM: number;
  /** 寬度與厚度（m），已乘上成長比例 */
  widthM: number;
  heightM: number;
  /** 0..1：雲量剛跨過門檻時從 0 長到 1 */
  grow: number;
  seed: number;
}

export interface Puff {
  x: number;
  y: number;
  z: number;
  /** 公告板半徑（m） */
  r: number;
  /** 貼圖變化 0..1 */
  seed: number;
}

export interface CloudWeather {
  /** 低空積雲雲量 0..1 */
  cover: number;
  /** 積雲雲底（海拔 m） */
  baseM: number;
  /** 0..1：越大越多積雨雲（雷雨） */
  towering: number;
}

/** 32 位元整數雜湊 → 0..1 */
export function hash01(ix: number, iz: number, k: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 格子 (ix, iz) 的積雲；沒有雲時為 null */
export function cellCloud(ix: number, iz: number, w: CloudWeather): CloudShape | null {
  // 雲量 1 時約 85% 的格子有雲（積雲之間仍有空隙）
  const gate = hash01(ix, iz, 1);
  const k = w.cover * 0.85 - gate;
  if (k <= 0) return null;
  const grow = Math.min(1, k * 12);
  const jx = hash01(ix, iz, 2) - 0.5;
  const jz = hash01(ix, iz, 3) - 0.5;
  const sizeR = hash01(ix, iz, 4);
  // 寬度：小雲多、大雲少
  let widthM = 700 + 2300 * Math.pow(sizeR, 1.5);
  let heightM = Math.min(2500, widthM * (0.45 + 0.5 * hash01(ix, iz, 5)));
  // 雲量大時雲較大、較厚
  widthM *= 0.8 + 0.5 * w.cover;
  heightM *= 0.7 + 0.6 * w.cover;
  if (w.towering > 0 && hash01(ix, iz, 6) < 0.18 * w.towering) {
    widthM *= 1.6;
    heightM = Math.max(heightM, 4000 + 4000 * hash01(ix, iz, 7) * w.towering);
  }
  return {
    x: (ix + 0.5 + jx * 0.6) * CELL_M,
    z: (iz + 0.5 + jz * 0.6) * CELL_M,
    baseM: w.baseM + (hash01(ix, iz, 8) - 0.5) * 160,
    widthM: widthM * (0.35 + 0.65 * grow),
    heightM: heightM * (0.35 + 0.65 * grow),
    grow,
    seed: hash01(ix, iz, 9),
  };
}

/**
 * 一朵積雲的雲團：底部寬而平、往上收窄成圓頂（花椰菜狀）。
 * 雲團中心不低於雲底，著色器另外把雲底以下切平。
 */
export function cloudPuffs(c: CloudShape, out: Puff[] = []): Puff[] {
  const ix = Math.floor(c.seed * 1e6);
  const n = Math.max(6, Math.min(26, Math.round(4 + c.widthM / 110)));
  const halfW = c.widthM * 0.5;
  for (let i = 0; i < n; i++) {
    const h = Math.pow(hash01(ix, i, 11), 1.3); // 0 底 → 1 頂，底部較多
    const ring = (1 - h * 0.75) * halfW; // 越高越窄
    const a = hash01(ix, i, 12) * Math.PI * 2;
    const d = Math.sqrt(hash01(ix, i, 13)) * ring * 0.7;
    const r = Math.max(60, ring * (0.5 + 0.35 * hash01(ix, i, 14)));
    out.push({
      x: c.x + Math.cos(a) * d,
      y: c.baseM + r * 0.55 + h * Math.max(0, c.heightM - r * 1.1),
      z: c.z + Math.sin(a) * d * 0.8,
      r,
      seed: hash01(ix, i, 15),
    });
  }
  return out;
}
