import { HEAP_BASE, HEAP_TILES } from './cloudAtlas';

/**
 * 積雲配置（純函式，可單元測試）。
 *
 * 世界以 CELL_M 見方的格子劃分（在「隨風漂移」的座標系中），每格依雜湊決定是否有一朵積雲、
 * 大小、雲底高度與組成的雲體（heap，一塊雲體＝一張公告板）。雲量改變時，雜湊值低於雲量的格子才有雲，
 * 並依兩者差距逐步長大，動態天候變化時不會整片突然出現。
 * 門檻另外受低頻的「雲區」影響：雲會成群出現，雲群之間留有晴空，而不是平均撒滿天空。
 *
 * 尺寸依一般理解的晴天積雲（淡積雲、中積雲、濃積雲）：寬約 0.8～4 km，小雲多、大雲少（需驗證）；
 * 雷雨時部分格子長成高聳的積雨雲（數值為遊戲設定，需驗證）。
 */

export const CELL_M = 2000;
/** 雲區（雲群）的尺度（m） */
const CLUSTER_M = 11000;

export interface CloudShape {
  /** 雲中心（漂移座標系，m） */
  x: number;
  z: number;
  /** 雲底高度（海拔 m） */
  baseM: number;
  /** 寬度與厚度（m），已乘上成長比例 */
  widthM: number;
  heightM: number;
  /** 長軸方向（弧度）與短軸比例 */
  axis: number;
  flat: number;
  /** 0..1：雲量剛跨過門檻時從 0 長到 1 */
  grow: number;
  seed: number;
}

/** 一塊雲體（一張公告板） */
export interface Heap {
  /** 單格中心的位置（漂移座標系，y 為海拔） */
  x: number;
  y: number;
  z: number;
  /** 單格在世界中的邊長（m） */
  size: number;
  /** 貼圖集的欄 */
  tile: number;
  /** 左右鏡射 */
  mirror: boolean;
  /** 0..1：濃密程度；越低邊緣侵蝕越多（碎雲較鬆散） */
  density: number;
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

/** 低頻平滑雜訊 0..1（雲區） */
function cluster(x: number, z: number): number {
  const fx = x / CLUSTER_M;
  const fz = z / CLUSTER_M;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(fx - x0);
  const v = s(fz - z0);
  const at = (i: number, j: number) => hash01(x0 + i, z0 + j, 40);
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

/** 格子 (ix, iz) 的積雲；沒有雲時為 null */
export function cellCloud(ix: number, iz: number, w: CloudWeather): CloudShape | null {
  // 雲量 1 時約 85% 的格子有雲（積雲之間仍有空隙）；雲區讓雲成群
  const zone = cluster((ix + 0.5) * CELL_M, (iz + 0.5) * CELL_M);
  const gate = Math.min(1, Math.max(0, hash01(ix, iz, 1) + (0.5 - zone) * 0.7));
  const k = w.cover * 0.85 - gate;
  if (k <= 0) return null;
  const grow = Math.min(1, k * 8);
  const jx = hash01(ix, iz, 2) - 0.5;
  const jz = hash01(ix, iz, 3) - 0.5;
  // 寬度：小雲多、大雲少；雲區中央的雲較大
  const sizeR = Math.pow(hash01(ix, iz, 4), 1.9) * (0.55 + 0.75 * zone);
  let widthM = 800 + 3000 * Math.min(1, sizeR);
  // 高寬比：小雲扁（淡積雲），大雲較常往上長（濃積雲）
  let heightM = widthM * (0.24 + 0.16 * hash01(ix, iz, 5) + 0.42 * Math.min(1, sizeR) * Math.pow(hash01(ix, iz, 7), 2.5));
  // 雲量大時雲較大、較厚
  widthM *= 0.85 + 0.4 * w.cover;
  heightM *= 0.8 + 0.5 * w.cover;
  heightM = Math.min(3200, heightM);
  if (w.towering > 0 && hash01(ix, iz, 6) < 0.18 * w.towering) {
    widthM = Math.max(widthM * 1.6, 3000);
    heightM = Math.max(heightM, 4000 + 4000 * hash01(ix, iz, 7) * w.towering);
  }
  const g = 0.35 + 0.65 * grow;
  return {
    x: (ix + 0.5 + jx * 0.7) * CELL_M,
    z: (iz + 0.5 + jz * 0.7) * CELL_M,
    // 同一氣團的凝結高度相近，雲底高低差很小
    baseM: w.baseM + (hash01(ix, iz, 8) - 0.5) * 90,
    widthM: widthM * g,
    heightM: heightM * g,
    axis: hash01(ix, iz, 10) * Math.PI,
    flat: 0.5 + 0.4 * hash01(ix, iz, 11),
    grow,
    seed: hash01(ix, iz, 9),
  };
}

/** 高寬比最接近的雲體（同類兩種輪流用） */
export function tileFor(ratio: number, pick: number): number {
  let best = 0;
  let cost = Infinity;
  HEAP_TILES.forEach((t, i) => {
    const c = Math.abs(Math.log(t.height / t.width / ratio)) + ((i & 1) === (pick < 0.5 ? 0 : 1) ? 0 : 0.18);
    if (c < cost) {
      cost = c;
      best = i;
    }
  });
  return best;
}

/**
 * 一朵積雲的雲體：中央一到數個較高的雲塔、外圍較矮的雲體，再加少量剝離的碎雲。
 * 每塊雲體的雲底都對齊同一高度（貼圖內雲底位於單格的 HEAP_BASE）。
 */
export function cloudHeaps(c: CloudShape, out: Heap[] = []): Heap[] {
  const ix = Math.floor(c.seed * 1e6);
  const r = (i: number, k: number) => hash01(ix, i, k);
  const n = Math.max(3, Math.min(10, Math.round(2.2 + c.widthM / 480)));
  const cos = Math.cos(c.axis);
  const sin = Math.sin(c.axis);
  const half = c.widthM / 2;
  const add = (u: number, v: number, width: number, height: number, density: number, i: number) => {
    const tile = tileFor(height / width, r(i, 24));
    const size = width / HEAP_TILES[tile].width;
    out.push({
      x: c.x + cos * u - sin * v,
      y: c.baseM + (0.5 - HEAP_BASE) * size + (r(i, 26) - 0.5) * 40,
      z: c.z + sin * u + cos * v,
      size,
      tile,
      mirror: r(i, 25) < 0.5,
      density,
      seed: r(i, 27),
    });
  };
  for (let i = 0; i < n; i++) {
    // 0 是主雲塔（靠中央、最高），其餘沿長軸往外、越外越矮
    const t = i === 0 ? 0 : (i / (n - 1)) * (i % 2 ? 1 : -1);
    const width = c.widthM * (i === 0 ? 0.62 + 0.2 * r(i, 20) : (0.3 + 0.28 * r(i, 20)) * (1 - 0.25 * Math.abs(t)));
    const reach = Math.max(0, half - width / 2);
    const u = t * reach + (r(i, 21) - 0.5) * reach * 0.3;
    const v = (r(i, 22) - 0.5) * 2 * reach * c.flat;
    const height = c.heightM * (i === 0 ? 1 : (0.45 + 0.4 * r(i, 23)) * (1 - 0.35 * Math.abs(t)));
    add(Math.max(-reach, Math.min(reach, u)), v, width, Math.max(height, width * 0.38), 1, i);
  }
  // 剝離的碎雲：貼著雲底外緣、較淡
  const frag = Math.floor(r(0, 30) * 3);
  for (let j = 0; j < frag; j++) {
    const i = 40 + j;
    const a = r(i, 31) * Math.PI * 2;
    const w = Math.max(160, c.widthM * (0.1 + 0.1 * r(i, 32)));
    add(Math.cos(a) * (half - w / 2), Math.sin(a) * (half - w / 2) * c.flat, w, w * 0.4, 0.5 + 0.3 * r(i, 33), i);
  }
  return out;
}

/** 雲海雲堆的格子（m）與最遠距離（m） */
const DECK_CELL_M = 1500;
export const DECK_RADIUS_M = 16000;

/** 層雲雲頂上隆起的雲堆：雲底沉在雲頂面以下，由著色器在雲頂面淡出，看起來像從雲海長出來 */
export function deckHeaps(cx: number, cz: number, topM: number, radiusM = DECK_RADIUS_M): Heap[] {
  const out: Heap[] = [];
  const x0 = Math.floor((cx - radiusM) / DECK_CELL_M);
  const x1 = Math.floor((cx + radiusM) / DECK_CELL_M);
  const z0 = Math.floor((cz - radiusM) / DECK_CELL_M);
  const z1 = Math.floor((cz + radiusM) / DECK_CELL_M);
  for (let ix = x0; ix <= x1; ix++)
    for (let iz = z0; iz <= z1; iz++) {
      const r = (k: number) => hash01(ix, iz, k);
      if (r(60) > 0.45 + 0.5 * cluster(ix * DECK_CELL_M, iz * DECK_CELL_M)) continue;
      const x = (ix + 0.2 + 0.6 * r(61)) * DECK_CELL_M;
      const z = (iz + 0.2 + 0.6 * r(62)) * DECK_CELL_M;
      if (Math.hypot(x - cx, z - cz) > radiusM) continue;
      const width = 1000 + 2200 * r(63) ** 2;
      const tile = r(64) < 0.5 ? 0 : 1;
      const size = width / HEAP_TILES[tile].width;
      const base = topM - HEAP_TILES[tile].height * size * (0.4 + 0.3 * r(65));
      out.push({ x, y: base + (0.5 - HEAP_BASE) * size, z, size, tile, mirror: r(66) < 0.5, density: 1, seed: r(67) });
    }
  return out;
}

/** 太陽被同一朵雲其他雲體遮住的程度：1＝完全照到、越小越暗（下限 0.5：雲內多重散射會補光） */
export function heapSunVisibility(heaps: readonly Heap[], from: number, to: number, sun: readonly [number, number, number], out: number[]): void {
  for (let i = from; i < to; i++) {
    const a = heaps[i];
    let sum = 0;
    for (let j = from; j < to; j++) {
      if (j === i) continue;
      const b = heaps[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y + (b.size - a.size) * 0.1;
      const dz = b.z - a.z;
      const along = dx * sun[0] + dy * sun[1] + dz * sun[2];
      if (along <= 0) continue;
      const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
      const reach = b.size * 0.42;
      // 重疊在一起的雲體不算互相遮蔽，要有一段距離才算
      sum += Math.max(0, 1 - off / reach) * Math.min(1, along / (0.35 * b.size)) * b.density;
    }
    out.push(0.5 + 0.5 * Math.exp(-0.9 * sum));
  }
}
