import type { LineSurface } from '../roads/trafficPlan';
import { KIND_STYLE, RAIL_BED, RoadKind, isRailway, type RoadLine } from '../roads/roadTiles';
import { CONTACT_Y, FEEDER_OUT, FEEDER_Y, MASTS, MESSENGER_Y } from './mastMesh';

/**
 * 電車線的配置（純函式，可單元測試）：桿位、懸吊線、接觸線、饋電線與吊弦。
 * 桿距約 48 m，彎道縮短到接觸線偏離軌道中心不超過 0.4 m；桿子不設在其他軌道與平面道路上。
 */

const SPAN_M = 48;
const SPAN_MIN_M = 18;
/** 直線接觸線在彎道上偏離軌道中心的上限（m） */
const STAGGER_M = 0.4;
/** 桿子到其他軌道中心的最小距離（m） */
const TRACK_CLEAR_M = 2.2;
const ROAD_CLEAR_M = 0.8;
const CELL_M = 16;
const SAMPLE_M = 7;
const MESSENGER_SAG_M = 0.85;
const FEEDER_SAG_M = 0.6;
/** 吊弦間距（m） */
const DROPPER_M = 8;

const cellKey = (x: number, z: number): number => Math.floor(x / CELL_M) * 40009 + Math.floor(z / CELL_M);

/** 桿子要避開的位置：其他軌道，以及平面道路與鐵路交會處 */
export class RailObstacles {
  /** 每格：線編號, x, z, 半徑 */
  private readonly cells = new Map<number, number[]>();
  private next = 0;
  private phase = 0;

  /** @param avoid 其他不可立桿的地方（車站月台：電車線由雨棚或屋頂懸吊） */
  constructor(
    private readonly lines: readonly RoadLine[],
    private readonly avoid?: (x: number, z: number) => boolean
  ) {}

  /** 分批建立；完成回傳 true */
  step(late: () => boolean): boolean {
    const { lines } = this;
    while (this.phase < 2) {
      while (this.next < lines.length) {
        const id = this.next++;
        const ln = lines[id];
        if (this.phase === 0 ? isRailway(ln.kind) : ln.kind < RoadKind.rail && !ln.bridge && !ln.airfield) this.add(ln, id);
        if ((id & 63) === 0 && late()) return false;
      }
      this.next = 0;
      this.phase++;
    }
    return true;
  }

  private add(ln: RoadLine, id: number): void {
    const p = ln.pts;
    const rail = this.phase === 0;
    const off = rail ? RAIL_BED[ln.kind].offset : 0;
    const r = rail ? TRACK_CLEAR_M : KIND_STYLE[ln.kind].widthM / 2 + ROAD_CLEAR_M;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [dx, dz] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
      const l = Math.hypot(dx, dz) || 1;
      const n = Math.ceil(l / SAMPLE_M);
      for (let k = 0; k <= n; k++) {
        const [x, z] = [p[i] + (dx * k) / n, p[i + 1] + (dz * k) / n];
        for (const s of off ? [-off, off] : [0]) this.put(id, x - (dz / l) * s, z + (dx / l) * s, r, rail);
      }
    }
  }

  private put(id: number, x: number, z: number, r: number, create: boolean): void {
    const key = cellKey(x, z);
    let c = this.cells.get(key);
    if (!c) {
      // 道路只記在有軌道經過的格子
      if (!create) return;
      this.cells.set(key, (c = []));
    }
    c.push(id, x, z, r);
  }

  /** (x, z) 是否被 own 以外的線擋住；onBridge 為 true 時不管平面道路 */
  blocked(x: number, z: number, own: number, onBridge: boolean): boolean {
    if (this.avoid?.(x, z)) return true;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const c = this.cells.get(cellKey(x + i * CELL_M, z + j * CELL_M));
        if (!c) continue;
        for (let k = 0; k < c.length; k += 4) {
          if (c[k] === own) continue;
          const road = !isRailway(this.lines[c[k]].kind);
          if (road && onBridge) continue;
          // 取樣間距造成的空隙：半徑略為放大
          const r = Math.hypot(c[k + 3], SAMPLE_M * 0.4);
          if ((c[k + 1] - x) ** 2 + (c[k + 2] - z) ** 2 < r * r) return true;
        }
      }
    }
    return false;
  }
}

/** 各桿位沿線的距離：含兩端，彎道較密 */
export function mastStations(pts: ArrayLike<number>): number[] {
  const n = pts.length / 2;
  const d = [0];
  for (let i = 1; i < n; i++) d.push(d[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]));
  const total = d[n - 1];
  const dirAt = (s: number): number => {
    let k = 1;
    while (k < n - 1 && s > d[k]) k++;
    return Math.atan2(pts[k * 2 + 1] - pts[k * 2 - 1], pts[k * 2] - pts[k * 2 - 2]);
  };
  const turn = (a: number, b: number): number => Math.abs(((dirAt(b) - dirAt(a) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  const out = [0];
  let s = 0;
  while (total - s > SPAN_MIN_M * 1.5) {
    let step = Math.min(SPAN_M, total - s);
    // 矢高約為 弦長 × 轉角 ÷ 8
    while (step > SPAN_MIN_M && (step * turn(s + 0.5, s + step - 0.5)) / 8 > STAGGER_M) step -= 5;
    s += Math.max(SPAN_MIN_M, step);
    if (total - s < SPAN_MIN_M) break;
    out.push(s);
  }
  if (total > 0) out.push(total);
  return out;
}

export interface MastRun {
  /** 每座桿：x, y, z, 方向 x, 方向 z（桿子的 +Z）, 型式 */
  masts: Float64Array;
  /** 每段線：x0, y0, z0, x1, y1, z1, 弧垂, 線徑 */
  wires: Float64Array;
  /** 吊弦：格式與 wires 相同 */
  droppers: Float64Array;
}
export const MAST_STRIDE = 6;
export const SPAN_STRIDE = 8;

/**
 * 一條線的電車線。hasEnd：起點與終點是否要立桿（同一節點的另一條線已經立桿時為 false）。
 */
export function planRun(ln: RoadLine, id: number, surf: LineSurface, obstacles: RailObstacles, hasEnd: readonly [boolean, boolean]): MastRun {
  const bed = RAIL_BED[ln.kind];
  const type = ln.kind === RoadKind.highSpeed || ln.kind === RoadKind.highSpeedSingle ? 0 : 1;
  const { reach } = MASTS[type];
  const p = ln.pts;
  const at = mastStations(p);
  const masts: number[] = [];
  const wires: number[] = [];
  const droppers: number[] = [];
  const n = p.length / 2;
  const d = [0];
  for (let i = 1; i < n; i++) d.push(d[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]));
  const total = d[n - 1];
  /** 中心線上的位置與方向；頂點處取前後平均 */
  const pose = (s: number): { x: number; z: number; dx: number; dz: number } => {
    const q = (t: number): [number, number] => {
      let k = 1;
      while (k < n - 1 && t > d[k]) k++;
      const f = d[k] > d[k - 1] ? Math.max(0, Math.min(1, (t - d[k - 1]) / (d[k] - d[k - 1]))) : 0;
      return [p[k * 2 - 2] + (p[k * 2] - p[k * 2 - 2]) * f, p[k * 2 - 1] + (p[k * 2 + 1] - p[k * 2 - 1]) * f];
    };
    const [x, z] = q(s);
    const [a, b] = [q(Math.max(0, s - 3)), q(Math.min(total, s + 3))];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x, z, dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l };
  };
  const stations = at.map((s) => {
    const c = pose(s);
    return { s, ...c, y: surf.height(s, c.x, c.z), hidden: surf.hidden(s, c.x, c.z) };
  });
  // 右側（+1）與左側（−1）的軌道；單線先試右側
  const tracks = bed.offset ? ([1, -1] as const) : ([1] as const);
  for (const side of tracks) {
    let prev: { c: [number, number, number]; out: number; dir: [number, number] } | null = null;
    for (const [i, st] of stations.entries()) {
      const [rx, rz] = [-st.dz, st.dx];
      const [tx, tz] = [st.x + rx * bed.offset * side, st.z + rz * bed.offset * side];
      let out = 0;
      const own = (i > 0 || hasEnd[0]) && (i < stations.length - 1 || hasEnd[1]);
      for (const k of bed.offset ? [side] : [1, -1]) {
        if (st.hidden) break;
        const [mx, mz] = [tx + rx * reach * k, tz + rz * reach * k];
        if (obstacles.blocked(mx, mz, id, ln.bridge)) continue;
        out = k;
        // 桿子的 +X 朝外：右側桿 +X＝右 → +Z＝行進方向的反向
        if (own) masts.push(mx, st.y, mz, -st.dx * k, -st.dz * k, type);
        break;
      }
      const c: [number, number, number] = [tx, st.y, tz];
      const f = reach + FEEDER_OUT;
      if (prev && !st.hidden && !stations[i - 1].hidden) {
        const a = prev.c;
        const len = Math.hypot(c[0] - a[0], c[2] - a[2]);
        const sag = MESSENGER_SAG_M * Math.min(1, len / SPAN_M) ** 2;
        wires.push(a[0], a[1] + CONTACT_Y, a[2], c[0], c[1] + CONTACT_Y, c[2], 0, 0.015);
        wires.push(a[0], a[1] + MESSENGER_Y, a[2], c[0], c[1] + MESSENGER_Y, c[2], sag, 0.013);
        if (out && prev.out === out) {
          const [px, pz] = [-prev.dir[1] * f * out, prev.dir[0] * f * out];
          wires.push(a[0] + px, a[1] + FEEDER_Y, a[2] + pz, c[0] + rx * f * out, c[1] + FEEDER_Y, c[2] + rz * f * out, FEEDER_SAG_M * Math.min(1, len / SPAN_M) ** 2, 0.018);
        }
        const m = Math.floor(len / DROPPER_M);
        for (let k = 1; k < m; k++) {
          const t = k / m;
          const [x, y, z] = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
          droppers.push(x, y + CONTACT_Y, z, x, y + MESSENGER_Y - 4 * sag * t * (1 - t), z, 0, 0.008);
        }
      }
      prev = { c, out, dir: [st.dx, st.dz] };
    }
  }
  return { masts: Float64Array.from(masts), wires: Float64Array.from(wires), droppers: Float64Array.from(droppers) };
}

/** 節點的識別（同一點的線共用一座桿） */
export const nodeKey = (x: number, z: number): string => `${Math.round(x)}_${Math.round(z)}`;
