import { lineDistances } from './bridgeMesh';
import { walk } from './roadBench';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

/**
 * 中央分隔的道路：OpenStreetMap 對這類道路每個行車方向各畫一條線，線的走向就是行車方向。
 * 資料沒有單行欄位，因此由幾何判斷：左側 24 m 內有同級道路反向並行，就是單一行車方向的路面
 *（省道約 68%、縣道約 42%、鄉道約 22% 的長度符合，且各線的並行比例幾乎不是 0 就是 1）。
 *
 * 本島水平比例 0.5，但路面依實際寬度繪製，七到九成的分隔道路會與對向路面重疊。
 * 因此同時量出沿線到對向中心線的距離，路面左側在中間切齊並留出分隔帶，車道數依剩下的寬度決定。
 */

const CELL_M = 32;
const STEP_M = 16;
/** 兩條中心線的橫向距離（m） */
const NEAR_M = 1.5;
const FAR_M = 24;
/** 沿線方向的容許差（m） */
const ALONG_M = 10;
const ANTI_COS = -0.95;
/** 並行的長度比例達到此值視為單向 */
const SHARE = 0.5;
/** 中央分隔帶的半寬（m） */
const MEDIAN_HALF_M = 0.35;
/** 左側路面的最小寬度（m） */
const LEFT_MIN_M = 0.5;
/** 量不到對向路面的位置，左側每公尺最多放寬多少（m） */
const FLARE = 0.12;
/** 車道的最小寬度（m） */
const LANE_MIN_M = 2.6;
const LANES_MAX = 3;
/** 右側路面邊線離中心線的位置（路面半寬的倍率）；左側邊線離切齊處的距離（m） */
export const EDGE_U = 0.88;
export const EDGE_LEFT_M = 0.3;

const paired = (ln: RoadLine): boolean => ln.kind >= RoadKind.motorway && ln.kind <= RoadKind.tertiary && !ln.airfield && !ln.great;
const cellKey = (i: number, j: number): number => i * 100003 + j;

/** 單一行車方向的路面：國道、快速道路，以及中央分隔的省道、縣道、鄉道 */
export const isOneWay = (ln: RoadLine): boolean => ln.kind <= RoadKind.trunk || !!ln.oneway;
/** 單向路面的車道數；雙向道路為 0 */
export const laneCount = (ln: RoadLine): number => (isOneWay(ln) ? ln.lanes ?? LANES_MAX : 0);

/** 沿線距離 s 處，路面左緣離中心線的距離（m）；half 為該處的路面半寬 */
export function leftHalf(ln: RoadLine, s: number, half: number): number {
  const v = ln.left;
  if (!v) return half;
  const f = Math.max(0, Math.min(v.length - 1, s / ln.leftStep!));
  const k = Math.min(v.length - 2, Math.floor(f));
  return Math.min(half, v[k] + (v[k + 1] - v[k]) * (f - k));
}

/** 兩側路面邊線之間：中央離道路中心線的距離（右側為正）與半寬（m） */
export function drivable(ln: RoadLine, s: number, half: number): [number, number] {
  const right = half * EDGE_U;
  const left = Math.min(right, leftHalf(ln, s, half) - EDGE_LEFT_M);
  return isOneWay(ln) ? [(right - left) / 2, (right + left) / 2] : [0, right];
}

export class CarriagewayFinder {
  /** 每個取樣點 5 欄：x, z, 走向 x, 走向 z, 線的編號 */
  private readonly at: number[] = [];
  private readonly grid = new Map<number, number[]>();
  private indexed = 0;
  private next = 0;

  constructor(private readonly lines: readonly RoadLine[]) {}

  /** 分幀執行；late 回傳 true 時先停下。全部完成回傳 true */
  step(late: () => boolean): boolean {
    while (this.indexed < this.lines.length) {
      const i = this.indexed++;
      if (paired(this.lines[i])) this.index(i);
      if ((this.indexed & 127) === 0 && late()) return false;
    }
    while (this.next < this.lines.length) {
      const i = this.next++;
      if (!paired(this.lines[i])) continue;
      this.settle(i);
      if (late()) return false;
    }
    this.grid.clear();
    this.at.length = 0;
    return true;
  }

  private index(i: number): void {
    const { pts } = this.lines[i];
    for (let k = 2; k < pts.length; k += 2) {
      const [dx, dz] = [pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]];
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) continue;
      const n = Math.max(1, Math.ceil(len / STEP_M));
      for (let q = 0; q < n; q++) {
        const f = (q + 0.5) / n;
        const [x, z] = [pts[k - 2] + dx * f, pts[k - 1] + dz * f];
        const key = cellKey(Math.floor(x / CELL_M), Math.floor(z / CELL_M));
        const list = this.grid.get(key);
        const id = this.at.length / 5;
        if (list) list.push(id);
        else this.grid.set(key, [id]);
        this.at.push(x, z, dx / len, dz / len, i);
      }
    }
  }

  /** 到左側對向中心線的距離（m）；沒有時為 0。前後相接的兩條線在節點上得到相同的值，車道線才接得起來 */
  private opposite(id: number, x: number, z: number, dx: number, dz: number): number {
    const { at } = this;
    const { kind } = this.lines[id];
    const [ci, cj] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
    let best = Infinity;
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (const q of this.grid.get(cellKey(i, j)) ?? []) {
          const o = q * 5;
          if (at[o + 4] === id || this.lines[at[o + 4]].kind !== kind || dx * at[o + 2] + dz * at[o + 3] > ANTI_COS) continue;
          const [ex, ez] = [at[o] - x, at[o + 1] - z];
          if (Math.abs(ex * dx + ez * dz) > ALONG_M) continue;
          // 對向線在該點的方向上的垂直距離；行進方向左側為 (dz, −dx)，台灣靠右行駛，對向路面在左側
          const left = ex * -at[o + 3] + ez * at[o + 2];
          if (left >= NEAR_M && left <= FAR_M) best = Math.min(best, left);
        }
      }
    }
    return best === Infinity ? 0 : best;
  }

  /** 沿線量測，決定是否單向、左緣的位置與車道數 */
  private settle(i: number): void {
    const ln = this.lines[i];
    const d = lineDistances(ln.pts);
    const total = d[d.length - 1];
    const half = KIND_STYLE[ln.kind].widthM * 0.5;
    const n = Math.max(1, Math.round(total / STEP_M));
    const left = new Float32Array(n + 1).fill(Infinity);
    let match = 0;
    walk(ln.pts, total / n, n, (k, x, z, dx, dz) => {
      const apart = this.opposite(i, x, z, dx, dz);
      if (!apart) return;
      match++;
      left[k] = Math.max(LEFT_MIN_M, apart / 2 - MEDIAN_HALF_M);
    });
    if (ln.kind >= RoadKind.primary) {
      if (match < (n + 1) * SHARE) return;
      ln.oneway = true;
    }
    if (!match) return;
    const flare = (total / n) * FLARE;
    for (let k = 1; k <= n; k++) if (left[k] === Infinity) left[k] = left[k - 1] + flare;
    for (let k = n - 1; k >= 0; k--) if (left[k] === Infinity) left[k] = left[k + 1] + flare;
    let mean = 0;
    for (let k = 0; k <= n; k++) {
      left[k] = Math.min(left[k], half);
      mean += Math.min(half * EDGE_U, left[k] - EDGE_LEFT_M) / (n + 1);
    }
    if (left.some((v) => v < half)) {
      ln.left = left;
      ln.leftStep = total / n;
    }
    ln.lanes = Math.max(1, Math.min(LANES_MAX, Math.floor((half * EDGE_U + mean) / LANE_MIN_M)));
  }
}
