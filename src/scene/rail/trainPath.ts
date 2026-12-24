import type { LineSurface } from '../roads/trafficPlan';
import { RAIL_BED, type RoadLine } from '../roads/roadTiles';
import type { TrainLeg } from './trainSchedule';

/**
 * 列車行駛的路徑：每條線靠近時才取樣，高度取自畫面上的軌道（路基、橋面、地形）。
 */

const STEP_M = 8;
/** 每點的欄位：x, y, z, 是否顯示 */
const STRIDE = 4;
/** 位置取前後各 EASE_M 的平均，折線的轉折與雙線、單線之間的小偏移不會讓車身抖動 */
const EASE_M = 6;

export interface RailPoint {
  x: number;
  y: number;
  z: number;
}

/** 一條線的取樣：依行車方向排列，已移到自己那條軌道的位置 */
export class LegPath {
  readonly pts: Float32Array;
  readonly n: number;
  /** 線的全長（m） */
  readonly total: number;

  constructor(ln: RoadLine, leg: Pick<TrainLeg, 'back' | 'side'>, surf: LineSurface) {
    const p = ln.pts;
    const m = p.length / 2;
    const d = new Float64Array(m);
    for (let i = 1; i < m; i++) d[i] = d[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    const total = d[m - 1];
    const n = Math.max(1, Math.ceil(total / STEP_M));
    const out = new Float32Array((n + 1) * STRIDE);
    let k = 1;
    for (let i = 0; i <= n; i++) {
      const s = (total * i) / n;
      while (k < m - 1 && s > d[k]) k++;
      const f = d[k] > d[k - 1] ? (s - d[k - 1]) / (d[k] - d[k - 1]) : 0;
      const x = p[k * 2 - 2] + (p[k * 2] - p[k * 2 - 2]) * f;
      const z = p[k * 2 - 1] + (p[k * 2 + 1] - p[k * 2 - 1]) * f;
      out.set([x, surf.height(s, x, z), z, surf.hidden(s, x, z) ? 0 : 1], (leg.back ? n - i : i) * STRIDE);
    }
    const shift = leg.side * (RAIL_BED[ln.kind]?.offset ?? 0);
    if (shift) {
      const c = out.slice();
      for (let i = 0; i <= n; i++) {
        const [a, b] = [Math.max(0, i - 1) * STRIDE, Math.min(n, i + 1) * STRIDE];
        const [dx, dz] = [c[b] - c[a], c[b + 2] - c[a + 2]];
        const l = Math.hypot(dx, dz) || 1;
        // 行進方向右側為 (−dz, dx)
        out[i * STRIDE] -= (dz / l) * shift;
        out[i * STRIDE + 2] += (dx / l) * shift;
      }
    }
    this.pts = out;
    this.n = n;
    this.total = total || 1;
  }

  /** 沿行車方向 s 處（由線的一端算起）的位置；不顯示的位置回傳 false */
  read(s: number, out: RailPoint): boolean {
    const f = Math.max(0, Math.min(this.n, (s / this.total) * this.n));
    const k = Math.min(this.n - 1, Math.floor(f));
    const g = f - k;
    const [o, q] = [k * STRIDE, (k + 1) * STRIDE];
    const p = this.pts;
    out.x = p[o] + (p[q] - p[o]) * g;
    out.y = p[o + 1] + (p[q + 1] - p[o + 1]) * g;
    out.z = p[o + 2] + (p[q + 2] - p[o + 2]) * g;
    return p[(g < 0.5 ? o : q) + 3] !== 0;
  }
}

/** 一條路線的全部線段；只有靠近的線有取樣資料 */
export class RailPath {
  readonly paths: Array<LegPath | null>;

  constructor(readonly legs: readonly TrainLeg[]) {
    this.paths = legs.map(() => null);
  }

  /** 沿路線 s 處的線；在兩條線之間（隧道）時為 −1 */
  legAt(s: number): number {
    const { legs } = this;
    let [a, b] = [0, legs.length - 1];
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (legs[m].from <= s) a = m;
      else b = m - 1;
    }
    const l = legs[a];
    return l && s >= l.from && s <= l.from + l.length ? a : -1;
  }

  private read(s: number, out: RailPoint): boolean {
    const i = this.legAt(s);
    const path = i < 0 ? null : this.paths[i];
    if (!path) return false;
    const l = this.legs[i];
    return path.read(l.skip + s - l.from, out);
  }

  /** 沿路線 s 處的軌道位置；尚未取樣、在隧道內或路線之外回傳 false */
  at(s: number, out: RailPoint): boolean {
    const a = this.read(s - EASE_M, _a);
    const b = this.read(s + EASE_M, _b);
    if (a && b) {
      out.x = (_a.x + _b.x) / 2;
      out.y = (_a.y + _b.y) / 2;
      out.z = (_a.z + _b.z) / 2;
      return true;
    }
    return this.read(s, out);
  }
}

const _a: RailPoint = { x: 0, y: 0, z: 0 };
const _b: RailPoint = { x: 0, y: 0, z: 0 };
