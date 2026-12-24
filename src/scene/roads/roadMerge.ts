import type { WorldRect } from '../../sim/terrainData';
import { leftHalf } from './carriageway';
import { KIND_STYLE, RAIL_BED, RoadKind, type RoadLine } from './roadTiles';

/**
 * 相疊道路的高度（純函式，可單元測試）。
 *
 * 每條坡地道路各自取靠山側的地面做路基（roadBench.ts），兩條路的路面在平面上相疊或緊鄰時，高的一條的擋土牆會落在低的一條上：
 * 國道與幹道的兩個方向、匝道匯入處、斜交的路口、並行的鐵路。實際上這些路面同高，因此在相疊的範圍內取同一高度：
 * 較窄的路配合較寬的路；寬度相同時兩條都取較高者。離開相疊範圍後逐漸回到自己的高度。
 *
 * 節點的升降量只由位置與節點最寬的路面決定，相接的各條線會得到相同的值。門檻值為遊戲設定（需驗證）。
 */

/** 路面邊緣再加上路肩：在此距離內視為相疊（m） */
const REACH_M = 1;
/** 分塊邊界上兩條路的端點距離：路斜著穿過邊界時較遠；座標以 0.5 m 為單位，取兩格之間的值（m） */
const REACH_BORDER_M = 2.2;
/** 相鄰兩條路的高差超過此值視為上下錯開，不調整（m） */
const MERGE_MAX_M = 3.5;
/** 離開相疊範圍後回到原高度的坡度；鐵路較緩 */
const EASE_ROAD = 0.1;
const EASE_RAIL = 0.03;
/** 相疊範圍內與節點附近，升降量的變化率上限；國道、快速道路與鐵路較緩 */
const GRADE_ROAD = 0.2;
const GRADE_FAST = 0.1;
const GRADE_RAIL = 0.06;
/** 寬度差在此範圍內視為同級（半寬，m） */
const SAME_M = 0.35;
/** 道路與鐵路的方向相差不多時才調整；相交處由平交道處理（rail/crossingLevels.ts） */
const ALONG_COS = 0.82;
/** 落點超出線端不到此距離仍算在旁邊（m） */
const OVER_M = 1;
const NODE_M = 0.6;
/** 最寬道路的半寬（m） */
const MAX_HALF_M = 7;
/** 一處最多查看的相疊道路數 */
const GROUP_MAX = 16;

/** 節點旁多遠之內有坡地道路才調整（m） */
export const BESIDE_M = 14;

const BLOCK_M = 640;
const CELL_M = 40;
const N = BLOCK_M / CELL_M;
/** 格子向外多收的距離（m）：最寬的兩條路相疊的距離 */
const PAD_M = BESIDE_M;

const mergeable = (l: RoadLine): boolean => !l.bridge && !l.airfield && !l.great && l.kind >= RoadKind.motorway && l.kind < RoadKind.river;
const blockKey = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);
const isRail = (l: RoadLine): boolean => RAIL_BED[l.kind] !== undefined;

interface Block {
  /** 每段：線, ax, az, bx, bz, 起點的沿線距離 */
  segs: Float64Array;
  start: Uint32Array;
  items: Uint32Array;
}

/** 點是否在範圍的邊界上（誤差 0.8 m 內） */
export const onBorder = (r: WorldRect, x: number, z: number): boolean => Math.min(Math.abs(x - r.minX), Math.abs(x - r.maxX), Math.abs(z - r.minZ), Math.abs(z - r.maxZ)) < 0.8;

/** 附近的一條路：最近點的沿線距離、垂直距離、方向，以及查詢點在它的左側（true）或右側 */
export interface Near {
  line: number;
  s: number;
  d: number;
  dx: number;
  dz: number;
  left: boolean;
  /** 查詢點超出線端多遠（m）；0＝在線旁 */
  over: number;
  /** 以分塊邊界上的端點表示時的位置 */
  end?: readonly [number, number];
}

/** 一個分塊的道路查詢；區塊第一次查到才建立 */
export class RoadIndex {
  private readonly blocks = new Map<number, Block | null>();
  private byBlock: Map<number, number[]> | null = null;

  constructor(
    readonly lines: readonly RoadLine[],
    /** 分塊的範圍；道路在邊界處切斷 */
    private readonly rect: WorldRect | null = null
  ) {}

  /** 點是否在分塊的邊界上 */
  onBorder(x: number, z: number): boolean {
    return !!this.rect && onBorder(this.rect, x, z);
  }

  /** (x, z) 附近 reach 公尺內的各條路（每條只取最近的一點） */
  near(x: number, z: number, reach: number): Near[] {
    const [i, j] = [Math.floor(x / BLOCK_M), Math.floor(z / BLOCK_M)];
    const b = this.block(i, j);
    if (!b) return [];
    const c = Math.min(N - 1, Math.floor((z - j * BLOCK_M) / CELL_M)) * N + Math.min(N - 1, Math.floor((x - i * BLOCK_M) / CELL_M));
    const out: Near[] = [];
    const g = b.segs;
    for (let n = b.start[c]; n < b.start[c + 1]; n++) {
      const o = b.items[n] * 6;
      const [vx, vz] = [g[o + 3] - g[o + 1], g[o + 4] - g[o + 2]];
      const l = Math.hypot(vx, vz);
      const [wx, wz] = [x - g[o + 1], z - g[o + 2]];
      const t = (wx * vx + wz * vz) / l;
      const over = Math.max(-t, t - l, 0);
      const side = (vx * wz - vz * wx) / l;
      const d = Math.hypot(over, side);
      if (d > reach) continue;
      const line = g[o];
      const near: Near = { line, s: g[o + 5] + Math.max(0, Math.min(l, t)), d, dx: vx / l, dz: vz / l, left: side < 0, over };
      const had = out.findIndex((q) => q.line === line);
      if (had < 0) out.push(near);
      else if (d < out[had].d) out[had] = near;
    }
    return out;
  }

  private block(i: number, j: number): Block | null {
    const k = blockKey(i, j);
    let b = this.blocks.get(k);
    if (b === undefined) this.blocks.set(k, (b = this.build(i, j)));
    return b;
  }

  private build(i: number, j: number): Block | null {
    if (!this.byBlock) {
      this.byBlock = new Map();
      this.lines.forEach((l, id) => {
        if (!mergeable(l)) return;
        let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < l.pts.length; k += 2) {
          x0 = Math.min(x0, l.pts[k]);
          x1 = Math.max(x1, l.pts[k]);
          z0 = Math.min(z0, l.pts[k + 1]);
          z1 = Math.max(z1, l.pts[k + 1]);
        }
        for (let a = Math.floor((x0 - PAD_M) / BLOCK_M); a <= Math.floor((x1 + PAD_M) / BLOCK_M); a++) {
          for (let b = Math.floor((z0 - PAD_M) / BLOCK_M); b <= Math.floor((z1 + PAD_M) / BLOCK_M); b++) {
            const list = this.byBlock!.get(blockKey(a, b));
            if (list) list.push(id);
            else this.byBlock!.set(blockKey(a, b), [id]);
          }
        }
      });
    }
    const own = this.byBlock.get(blockKey(i, j));
    if (!own) return null;
    const [x0, z0] = [i * BLOCK_M, j * BLOCK_M];
    const segs: number[] = [];
    const cells: number[] = [];
    const start = new Uint32Array(N * N + 1);
    const at = (v: number): number => Math.max(0, Math.min(N - 1, Math.floor(v / CELL_M)));
    for (const id of own) {
      const p = this.lines[id].pts;
      let s = 0;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const [ax, az, bx, bz] = [p[k], p[k + 1], p[k + 2], p[k + 3]];
        const l = Math.hypot(bx - ax, bz - az);
        const from = s;
        s += l;
        if (l < 0.05 || Math.max(ax, bx) + PAD_M < x0 || Math.min(ax, bx) - PAD_M > x0 + BLOCK_M || Math.max(az, bz) + PAD_M < z0 || Math.min(az, bz) - PAD_M > z0 + BLOCK_M) continue;
        const n = segs.length / 6;
        segs.push(id, ax, az, bx, bz, from);
        // 逐列求出線段在該列高度範圍內的 x 範圍，長斜線不會佔滿整個外框
        const slope = Math.abs(bz - az) > 1e-6 ? (bx - ax) / (bz - az) : 0;
        const [low, high] = [Math.min(az, bz), Math.max(az, bz)];
        for (let r = at(low - PAD_M - z0); r <= at(high + PAD_M - z0); r++) {
          const xa = slope ? ax + (Math.max(low, Math.min(high, z0 + r * CELL_M - PAD_M)) - az) * slope : ax;
          const xb = slope ? ax + (Math.min(high, Math.max(low, z0 + (r + 1) * CELL_M + PAD_M)) - az) * slope : bx;
          for (let c = at(Math.min(xa, xb) - PAD_M - x0); c <= at(Math.max(xa, xb) + PAD_M - x0); c++) {
            cells.push(r * N + c, n);
            start[r * N + c + 1]++;
          }
        }
      }
    }
    for (let c = 0; c < N * N; c++) start[c + 1] += start[c];
    const fill = start.slice();
    const items = new Uint32Array(cells.length / 2);
    for (let c = 0; c < cells.length; c += 2) items[fill[cells[c]]++] = cells[c + 1];
    return { segs: Float64Array.from(segs), start, items };
  }
}

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};
const halfOf = (l: RoadLine): number => (KIND_STYLE[l.kind]?.widthM ?? 4) / 2;

/** 各測站的位置與方向 */
export interface MergeStation {
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** 調整前的路面高度 */
  y: number;
  /** 路面高於地面（有路基） */
  up: boolean;
}
/** 其他線調整前的路面高度與是否有路基；隧道內為 null */
export type MergeOther = (line: number, s: number, x: number, z: number) => { y: number; up: boolean } | null;

/**
 * 一條線各測站（等距，含兩端）的升降量；不必調整時為 null。都貼著地面的平地道路不調整。
 */
export function mergeLift(id: number, index: RoadIndex, stations: readonly MergeStation[], step: number, plain: MergeOther): Float32Array | null {
  const ln = index.lines[id];
  const n = stations.length - 1;
  const total = n * step;
  const rail = isRail(ln);
  const p = ln.pts;
  const last = p.length - 2;
  const ends = [[p[0], p[1]], [p[last], p[last + 1]]] as const;
  const touches = (l: RoadLine, [x, z]: readonly [number, number]): boolean => {
    const q = l.pts;
    return Math.hypot(q[0] - x, q[1] - z) < NODE_M || Math.hypot(q[q.length - 2] - x, q[q.length - 1] - z) < NODE_M;
  };
  /** 在分塊邊界上切斷的路：改以邊界上的端點表示，兩側的分塊才會得到相同的結果；端點不在附近時為 null */
  const atBorder = (q: Near, x: number, z: number): Near | null => {
    const g = index.lines[q.line].pts;
    for (const o of [0, g.length - 2]) {
      const [ex, ez] = [g[o], g[o + 1]];
      if (!index.onBorder(ex, ez) || Math.hypot(ex - x, ez - z) > BESIDE_M) continue;
      return { ...q, s: o ? lengthOf(g) : 0, d: Math.hypot(ex - x, ez - z), over: 0, end: [ex, ez] };
    }
    return null;
  };
  const want = new Float32Array(n + 1);
  const fixed = new Uint8Array(n + 1);
  let any = false;
  /** 與 (x, z) 處的路面相疊、同級或更寬的路；dirs 為路的方向（節點為相接各路的方向）；node 為測站所在的節點 */
  const beside = (line: number, half: number, x: number, z: number, dirs: ReadonlyArray<Pick<Near, 'dx' | 'dz'>>, node: readonly [number, number] | null, border: boolean): Near[] =>
    index
      .near(x, z, half + MAX_HALF_M + REACH_M)
      .flatMap((q) => (border ? (atBorder(q, x, z) ?? []) : q))
      .filter((q) => {
        if (q.line === line || q.over > OVER_M) return false;
        const other = index.lines[q.line];
        const cos = Math.max(...dirs.map((d) => Math.abs(q.dx * d.dx + q.dz * d.dz)));
        const mixed = isRail(other) !== rail;
        const wide = halfOf(other);
        // 兩側分塊的路在邊界處可能轉折：只以端點的距離判斷，不看方向
        if (border) return !mixed && (rail || wide >= half - SAME_M) && !touches(other, node!) && q.d <= wide + half + REACH_BORDER_M;
        if (mixed ? cos < ALONG_COS : !rail && wide < half - SAME_M) return false;
        // 相接的線在節點同高
        if (node && touches(other, node)) return false;
        return q.d <= (q.left ? leftHalf(other, q.s, wide) : wide) + half * cos + REACH_M;
      });
  stations.forEach((t, k) => {
    const node = k === 0 ? ends[0] : k === n ? ends[1] : null;
    const own = (node && ln.nodeHalf?.[k ? 1 : 0]) || halfOf(ln);
    const border = !!node && index.onBorder(t.x, t.z);
    // 節點的結果不可隨各條線改變：以相接各路的方向判斷
    const dirs = node ? index.near(t.x, t.z, NODE_M).filter((q) => touches(index.lines[q.line], node)) : [t];
    const list = beside(id, own, t.x, t.z, dirs.length ? dirs : [t], node, border);
    if (!list.length) return;
    // 同級的路逐一往外找，整組取最高者；遇到更寬的路則改以它為準
    let half = own;
    let top = t.y;
    let up = node && !border ? index.near(t.x, t.z, BESIDE_M).some((q) => plain(q.line, q.s, t.x, t.z)?.up) : t.up;
    const seen = new Set([id]);
    // 高差與找到它的那條路比較，整組才會得到相同的成員
    const from = list.map(() => t.y);
    for (let i = 0; i < list.length && i < GROUP_MAX; i++) {
      const q = list[i];
      if (seen.has(q.line)) continue;
      seen.add(q.line);
      const other = index.lines[q.line];
      const wide = halfOf(other);
      const same = isRail(other) || rail || Math.abs(wide - half) < SAME_M;
      if (!same && wide < half) continue;
      const [px, pz] = q.end ?? [t.x, t.z];
      const at = plain(q.line, q.s, px, pz);
      if (!at || Math.abs(at.y - from[i]) > MERGE_MAX_M) continue;
      if (!node || border) up ||= at.up;
      top = same ? Math.max(top, at.y) : at.y;
      if (!same) half = wide;
      const side = q.left ? 1 : -1;
      const [x, z] = q.end ?? [t.x - q.dz * q.d * side, t.z + q.dx * q.d * side];
      if (isRail(other) === rail) list.push(...beside(q.line, wide, x, z, [q], node, border));
      while (from.length < list.length) from.push(at.y);
      fixed[k] = 1;
    }
    want[k] = up ? top - t.y : 0;
    if (Math.abs(want[k]) > 0.03) any = true;
  });
  if (!any) return null;
  /** 由各測站往兩側以 grade 的坡度降到 0 的包絡線；升與降分開計算 */
  const envelope = (grade: number): Float32Array => {
    const drop = grade * step;
    const [hi, lo] = [want.map((v) => Math.max(0, v)), want.map((v) => Math.min(0, v))];
    const spread = (k: number, j: number): void => {
      hi[k] = Math.max(hi[k], hi[j] - drop);
      lo[k] = Math.min(lo[k], lo[j] + drop);
    };
    for (let k = 1; k <= n; k++) spread(k, k - 1);
    for (let k = n - 1; k >= 0; k--) spread(k, k + 1);
    return hi.map((v, k) => v + lo[k]);
  };
  // 相疊範圍內只限制變化率（相疊的路改變時不會跳階）；離開相疊範圍後逐漸回到原高度
  const grade = rail ? GRADE_RAIL : ln.kind <= RoadKind.trunk ? GRADE_FAST : GRADE_ROAD;
  const steep = envelope(grade);
  const out = envelope(rail ? EASE_RAIL : EASE_ROAD).map((v, k) => (k === 0 || k === n ? want[k] : fixed[k] ? steep[k] : v));
  // 節點與相疊範圍的高度不變，其餘測站配合它們
  const hold = (k: number, j: number): void => {
    if (k > 0 && k < n && (!fixed[k] || j === 0 || j === n || held[j])) {
      const v = Math.max(out[j] - grade * step, Math.min(out[j] + grade * step, out[k]));
      if (fixed[k] && v !== out[k]) held[k] = 1;
      out[k] = v;
    }
  };
  const held = new Uint8Array(n + 1);
  for (let k = 1; k <= n; k++) hold(k, k - 1);
  held.fill(0);
  for (let k = n - 1; k >= 0; k--) hold(k, k + 1);
  return out;
}
