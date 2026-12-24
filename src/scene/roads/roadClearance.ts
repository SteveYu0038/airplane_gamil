import { KIND_STYLE, type RoadLine, type RoadTile } from './roadTiles';

/**
 * 樹木避讓路面：查詢某處是否壓在平面道路、鐵路或河道帶上。
 * 橋梁與山坡路基由 bridgeSystem 的橋面索引負責，這裡處理全部平面線段。
 * 市區分塊有六萬多段，整塊建索引要數十毫秒，因此分成 1.25 km 的區塊，第一次查到才建。
 */
const BLOCK_M = 1250;
const CELL_M = 50;
const N = BLOCK_M / CELL_M;
/** 路面邊緣外的餘裕（m）：樹幹與護欄、路肩的距離；水邊只留一點 */
const ROAD_PAD_M = 1.5;
const WATER_PAD_M = 0.5;

type Clearance = (x: number, z: number) => boolean;
interface Block {
  /** 每段：ax, az, bx, bz, 半寬（含餘裕） */
  segs: Float32Array;
  start: Uint32Array;
  items: Uint32Array;
}

const cache = new WeakMap<RoadTile, Clearance>();
const blockKey = (bx: number, bz: number): number => bx * 100003 + bz;

/** 線的避讓半寬；不必避讓的線（橋梁、沒有寬度定義）為 0 */
function halfOf(l: RoadLine): number {
  const s = KIND_STYLE[l.kind];
  return !s || l.bridge ? 0 : s.widthM / 2 + (s.group === 'water' ? WATER_PAD_M : ROAD_PAD_M);
}

function buildBlock(lines: readonly RoadLine[], x0: number, z0: number): Block {
  const segs: number[] = [];
  const cells: number[] = [];
  const start = new Uint32Array(N * N + 1);
  for (const l of lines) {
    const h = halfOf(l);
    const p = l.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [ax, az, bx, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
      if (Math.max(ax, bx) + h < x0 || Math.min(ax, bx) - h > x0 + BLOCK_M || Math.max(az, bz) + h < z0 || Math.min(az, bz) - h > z0 + BLOCK_M) continue;
      const s = segs.length;
      segs.push(ax, az, bx, bz, h);
      // 逐列求出線段在該列高度範圍內的 x 範圍，長斜線不會佔滿整個外框
      const k = Math.abs(bz - az) > 1e-6 ? (bx - ax) / (bz - az) : 0;
      const lowZ = Math.min(az, bz);
      const highZ = Math.max(az, bz);
      const j1 = Math.min(N - 1, Math.floor((highZ + h - z0) / CELL_M));
      for (let j = Math.max(0, Math.floor((lowZ - h - z0) / CELL_M)); j <= j1; j++) {
        const xa = k ? ax + (Math.max(lowZ, z0 + j * CELL_M - h) - az) * k : ax;
        const xb = k ? ax + (Math.min(highZ, z0 + (j + 1) * CELL_M + h) - az) * k : bx;
        const i1 = Math.min(N - 1, Math.floor((Math.max(xa, xb) + h - x0) / CELL_M));
        for (let c = Math.max(0, Math.floor((Math.min(xa, xb) - h - x0) / CELL_M)); c <= i1; c++) {
          cells.push(j * N + c, s);
          start[j * N + c + 1]++;
        }
      }
    }
  }
  for (let c = 0; c < N * N; c++) start[c + 1] += start[c];
  const at = start.slice();
  const items = new Uint32Array(cells.length / 2);
  for (let i = 0; i < cells.length; i += 2) items[at[cells[i]]++] = cells[i + 1];
  return { segs: Float32Array.from(segs), start, items };
}

function build(tile: RoadTile): Clearance {
  /** 各區塊內的線（依外框，寧可多不可少） */
  const lines = new Map<number, RoadLine[]>();
  for (const l of tile.lines) {
    const h = halfOf(l);
    if (!h) continue;
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < l.pts.length; i += 2) {
      x0 = Math.min(x0, l.pts[i]);
      x1 = Math.max(x1, l.pts[i]);
      z0 = Math.min(z0, l.pts[i + 1]);
      z1 = Math.max(z1, l.pts[i + 1]);
    }
    for (let bx = Math.floor((x0 - h) / BLOCK_M); bx <= Math.floor((x1 + h) / BLOCK_M); bx++) {
      for (let bz = Math.floor((z0 - h) / BLOCK_M); bz <= Math.floor((z1 + h) / BLOCK_M); bz++) {
        const list = lines.get(blockKey(bx, bz));
        if (list) list.push(l);
        else lines.set(blockKey(bx, bz), [l]);
      }
    }
  }
  const blocks = new Map<number, Block>();
  return (x, z) => {
    const bx = Math.floor(x / BLOCK_M);
    const bz = Math.floor(z / BLOCK_M);
    const key = blockKey(bx, bz);
    let b = blocks.get(key);
    if (!b) {
      const own = lines.get(key);
      if (!own) return false;
      blocks.set(key, (b = buildBlock(own, bx * BLOCK_M, bz * BLOCK_M)));
    }
    const g = b.segs;
    const c = Math.min(N - 1, Math.floor((z - bz * BLOCK_M) / CELL_M)) * N + Math.min(N - 1, Math.floor((x - bx * BLOCK_M) / CELL_M));
    for (let n = b.start[c]; n < b.start[c + 1]; n++) {
      const s = b.items[n];
      const vx = g[s + 2] - g[s];
      const vz = g[s + 3] - g[s + 1];
      const f = Math.max(0, Math.min(1, ((x - g[s]) * vx + (z - g[s + 1]) * vz) / (vx * vx + vz * vz || 1)));
      const dx = x - g[s] - vx * f;
      const dz = z - g[s + 1] - vz * f;
      if (dx * dx + dz * dz < g[s + 4] * g[s + 4]) return true;
    }
    return false;
  };
}

/** 分塊的路面查詢；每個分塊只整理一次 */
export function tileClearance(tile: RoadTile): Clearance {
  let c = cache.get(tile);
  if (!c) cache.set(tile, (c = build(tile)));
  return c;
}
