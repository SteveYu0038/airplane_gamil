import * as THREE from 'three';
import type { House, Station, StationType } from './stationData';

/**
 * 車站的幾何（純函式，可單元測試）：月台、雨棚、高架車站大廳、站房、天橋與月台設備。
 * 沿月台邊線掃掠，彎道月台與高架站都跟著軌道走；圖樣（地磚、浪板、玻璃、磁磚）由材質逐像素計算。
 * 輸出分兩份：base 為遠近都顯示的量體，detail 為近處才顯示的設備與旅客。
 */

/** 頂點屬性 aSt 的第四個分量 */
export const StationPart = { plain: 0, paving: 1, metal: 2, glass: 3, wall: 4, lamp: 5, under: 6, sign: 7, lit: 8 } as const;

type V3 = readonly [number, number, number];
type RGB = readonly [number, number, number];

export interface MeshArrays {
  position: number[];
  normal: number[];
  color: number[];
  aux: number[];
}
const empty = (): MeshArrays => ({ position: [], normal: [], color: [], aux: [] });

/** 月台面離軌面的高度（m） */
export const PLATFORM_H: Readonly<Record<StationType, number>> = { h: 1.25, s: 1.15, d: 0.92, m: 1.12, l: 1.12, t: 0.34 };
/** 軌道中心到月台邊緣（m）：最寬的車身一半再加 0.13 m 間隙 */
export const CLEAR_M: Readonly<Record<StationType, number>> = { h: 1.82, s: 1.59, d: 1.59, m: 1.73, l: 1.45, t: 1.46 };
/** 月台邊緣對齊軌道時可移動的距離（m） */
const SNAP_M = 1.6;
/** 雨棚的淨高（m）：由月台面算起 */
const CANOPY_M = 3.55;
/** 高架站的結構深度：月台下方到大廳頂板 */
const SLAB_TOP = -0.25;
const SLAB_LOW = -1.75;
const CONCOURSE_M = 4.4;
/** 道路上方的淨高（m） */
const ROAD_CLEAR_M = 4.7;
/** 屋簷高度（軌面以上）與拱高相對於寬度的比例 */
const ROOF: Readonly<Record<StationType, readonly [number, number, number, number]>> = {
  h: [6.9, 0.16, 2.6, 6],
  s: [6.7, 0.11, 1.4, 3.6],
  d: [6.4, 0.1, 1, 2.4],
  m: [5.1, 0.15, 1.3, 2.8],
  l: [5.0, 0.15, 1.1, 2.4],
  t: [3.4, 0, 0, 0],
};

const CONCRETE: RGB = [0.36, 0.355, 0.34];
const PALE: RGB = [0.47, 0.475, 0.47];
const STEEL: RGB = [0.4, 0.415, 0.42];
const DARK: RGB = [0.06, 0.065, 0.07];
const PAVING: RGB = [0.33, 0.325, 0.31];
const GLASS: RGB = [0.05, 0.07, 0.08];
const ROOFS: readonly RGB[] = [
  [0.38, 0.4, 0.41],
  [0.13, 0.27, 0.29],
  [0.44, 0.44, 0.42],
  [0.15, 0.24, 0.36],
  [0.34, 0.16, 0.1],
];
const WALLS: readonly RGB[] = [
  [0.47, 0.42, 0.34],
  [0.46, 0.45, 0.42],
  [0.4, 0.25, 0.17],
  [0.42, 0.4, 0.36],
];
const CLOTHES: readonly RGB[] = [
  [0.05, 0.06, 0.09],
  [0.35, 0.34, 0.32],
  [0.12, 0.16, 0.28],
  [0.3, 0.06, 0.05],
  [0.09, 0.17, 0.12],
  [0.4, 0.3, 0.12],
];

/** 以外側方向決定正反面的四邊形組合 */
class Shape {
  constructor(readonly out: MeshArrays) {}

  /** 頂點依序繞行；facing 為朝外的大致方向，aux 為每點的 (u, v, w)；曲面另給各點的法線 */
  quad(p: readonly [V3, V3, V3, V3], facing: V3, c: RGB, part: number, aux: readonly [V3, V3, V3, V3], normals?: readonly [V3, V3, V3, V3]): void {
    const [a, b, , d] = p;
    const e = [p[2][0] - a[0], p[2][1] - a[1], p[2][2] - a[2]];
    const f = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-6) return;
    const flip = n[0] * facing[0] + n[1] * facing[1] + n[2] * facing[2] < 0;
    n = n.map((v) => (flip ? -v : v) / l);
    for (const i of flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) this.vertex(p[i], normals?.[i] ?? (n as unknown as V3), c, part, aux[i]);
  }

  vertex(p: V3, n: V3, c: RGB, part: number, aux: V3): void {
    const { position, normal, color, aux: x } = this.out;
    position.push(p[0], p[1], p[2]);
    normal.push(n[0], n[1], n[2]);
    color.push(c[0], c[1], c[2]);
    x.push(aux[0], aux[1], aux[2], part);
  }

  /** 平面沒有圖樣座標的四邊形 */
  flat(p: readonly [V3, V3, V3, V3], facing: V3, c: RGB, part: number = StationPart.plain): void {
    this.quad(p, facing, c, part, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
  }

  /**
   * 沿 t 方向的長方體：中心底面 (x, y, z)，沿 t 的長 along、橫向寬 across、高 h。
   * bottom 為 false 時不畫底面。
   */
  box(x: number, y: number, z: number, t: readonly [number, number], along: number, across: number, h: number, c: RGB, part: number = StationPart.plain, bottom = true): void {
    const [ax, az, bx, bz] = [(t[0] * along) / 2, (t[1] * along) / 2, (-t[1] * across) / 2, (t[0] * across) / 2];
    const at = (i: number, j: number, k: number): V3 => [x + ax * i + bx * j, y + h * k, z + az * i + bz * j];
    this.flat([at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)], [0, 1, 0], c, part);
    if (bottom) this.flat([at(-1, -1, 0), at(1, -1, 0), at(1, 1, 0), at(-1, 1, 0)], [0, -1, 0], c, part);
    for (const s of [-1, 1]) {
      this.flat([at(-1, s, 0), at(1, s, 0), at(1, s, 1), at(-1, s, 1)], [bx * s, 0, bz * s], c, part);
      this.flat([at(s, -1, 0), at(s, 1, 0), at(s, 1, 1), at(s, -1, 1)], [ax * s, 0, az * s], c, part);
    }
  }
}

/** 月台沿線的位置 */
interface Frame {
  s: number;
  /** 軌道側、另一側 */
  a: readonly [number, number];
  b: readonly [number, number];
  /** 軌面高度 */
  y: number;
  /** 沿線方向與由 a 指向 b 的方向 */
  t: readonly [number, number];
  n: readonly [number, number];
  w: number;
}

/** 由兩條邊線（每點 ax, az, bx, bz）取任意里程的位置 */
export class EdgePath {
  readonly length: number;
  private readonly d: number[] = [0];
  private readonly count: number;

  constructor(private readonly pts: ArrayLike<number>, private readonly ys: ArrayLike<number>) {
    this.count = pts.length / 4;
    for (let i = 1; i < this.count; i++) {
      const [p, q] = [i * 4 - 4, i * 4];
      this.d.push(this.d[i - 1] + Math.hypot((pts[q] + pts[q + 2] - pts[p] - pts[p + 2]) / 2, (pts[q + 1] + pts[q + 3] - pts[p + 1] - pts[p + 3]) / 2));
    }
    this.length = this.d[this.count - 1];
  }

  /** 各點的里程 */
  get stations(): readonly number[] {
    return this.d;
  }

  at(s: number): Frame {
    const { d, pts, ys, count } = this;
    let k = 1;
    while (k < count - 1 && s > d[k]) k++;
    const f = d[k] > d[k - 1] ? (s - d[k - 1]) / (d[k] - d[k - 1]) : 0;
    const mix = (i: number): number => pts[k * 4 - 4 + i] + (pts[k * 4 + i] - pts[k * 4 - 4 + i]) * f;
    const a = [mix(0), mix(1)] as const;
    const b = [mix(2), mix(3)] as const;
    const w = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n = [(b[0] - a[0]) / w, (b[1] - a[1]) / w] as const;
    // 沿線方向取與橫向垂直、並朝里程增加的一側
    const [cx, cz] = [pts[k * 4] - pts[k * 4 - 4], pts[k * 4 + 1] - pts[k * 4 - 3]];
    const t = (-n[1] * cx + n[0] * cz >= 0 ? [-n[1], n[0]] : [n[1], -n[0]]) as [number, number];
    return { s, a, b, y: ys[k - 1] + (ys[k] - ys[k - 1]) * f, t, n, w };
  }

  /** 由 s0 到 s1 約每 step 公尺一個位置（含兩端） */
  frames(s0: number, s1: number, step: number): Frame[] {
    const n = Math.max(1, Math.round((s1 - s0) / step));
    return Array.from({ length: n + 1 }, (_, i) => this.at(s0 + ((s1 - s0) * i) / n));
  }
}

/** 位置：由 a 往 b 走 u 公尺、軌面以上 h 公尺 */
const at = (f: Frame, u: number, h: number): V3 => [f.a[0] + f.n[0] * u, f.y + h, f.a[1] + f.n[1] * u];

const rand = (seed: number, i: number): number => {
  const v = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** 最近的軌道中心與軌面高度 */
export interface RailNear {
  x: number;
  y: number;
  z: number;
}
export interface StationHeights {
  /** 附近與 (tx, tz) 平行的軌道；沒有時為 null */
  rail(x: number, z: number, tx: number, tz: number): RailNear | null;
  ground(x: number, z: number): number;
}
export interface StationMesh {
  base: MeshArrays;
  detail: MeshArrays;
  /** 網格原點的高度 */
  y: number;
}

type Section = (f: Frame) => readonly [number, number];

/** 斷面沿線掃掠：每點為 (離 a 的距離, 高度)；facing 為斷面內的朝外方向；曲面另給兩邊的斷面法線 */
function sweep(sh: Shape, fr: readonly Frame[], from: Section, to: Section, facing: readonly [number, number], c: RGB, part: number, w = 1, normals?: readonly [Section, Section]): void {
  for (let i = 0; i + 1 < fr.length; i++) {
    const [p, q] = [fr[i], fr[i + 1]];
    const [p0, p1, q0, q1] = [from(p), to(p), from(q), to(q)];
    const lean = (f: Frame, k: 0 | 1): V3 => {
      const [u, h] = normals![k](f);
      return [f.n[0] * u, h, f.n[1] * u];
    };
    const run = (f: Frame, k: number): V3 => (part === StationPart.metal || part === StationPart.under ? [f.s, k, w] : [f.s, k * Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), w]);
    sh.quad([at(p, ...p0), at(q, ...q0), at(q, ...q1), at(p, ...p1)], [p.n[0] * facing[0], facing[1], p.n[1] * facing[0]], c, part, [run(p, 0), run(q, 0), run(q, 1), run(p, 1)], normals && [lean(p, 0), lean(q, 0), lean(q, 1), lean(p, 1)]);
  }
}

/** 斷面兩端的封面 */
function cap(sh: Shape, f: Frame, dir: 1 | -1, u0: number, u1: number, h0: number, h1: number, c: RGB, part: number = StationPart.plain): void {
  sh.quad([at(f, u0, h0), at(f, u1, h0), at(f, u1, h1), at(f, u0, h1)], [f.t[0] * dir, 0, f.t[1] * dir], c, part, [[u0, 0, h1 - h0], [u1, 0, h1 - h0], [u1, h1 - h0, h1 - h0], [u0, h1 - h0, h1 - h0]]);
}

export function buildStation(st: Station, heights: StationHeights): StationMesh | null {
  const base = empty();
  const detail = empty();
  const sh = new Shape(base);
  const fine = new Shape(detail);
  const y0 = heights.ground(st.x, st.z);
  const ground = (x: number, z: number): number => heights.ground(st.x + x, st.z + z) - y0;
  const H = PLATFORM_H[st.type];
  const roof = ROOFS[Math.floor(st.seed * ROOFS.length)];

  const paths: EdgePath[] = [];
  for (const p of st.platforms) {
    const n = p.pts.length / 4;
    const pts = Float32Array.from(p.pts);
    const ys: Array<number | null> = Array.from({ length: n }, (_, i) => {
      const [j, k, o] = [Math.max(0, i - 1) * 4, Math.min(n - 1, i + 1) * 4, i * 4];
      const [tx, tz] = [p.pts[k] - p.pts[j], p.pts[k + 1] - p.pts[j + 1]];
      const l = Math.hypot(tx, tz) || 1;
      let y: number | null = null;
      // 月台邊緣對齊畫面上的軌道：資料經過簡化，兩者相差約 0.2 m
      for (const e of p.island ? [0, 2] : [0]) {
        const r = heights.rail(st.x + p.pts[o + e], st.z + p.pts[o + e + 1], tx / l, tz / l);
        if (!r) continue;
        y ??= r.y - y0;
        const [cx, cz] = [p.pts[o + 2 - e] - p.pts[o + e], p.pts[o + 3 - e] - p.pts[o + e + 1]];
        const side = Math.sign(-tz * cx + tx * cz) || 1;
        const [x, z] = [r.x - st.x - ((tz * side) / l) * CLEAR_M[st.type], r.z - st.z + ((tx * side) / l) * CLEAR_M[st.type]];
        if (Math.hypot(x - p.pts[o + e], z - p.pts[o + e + 1]) < SNAP_M) [pts[o + e], pts[o + e + 1]] = [x, z];
      }
      return y;
    });
    // 查不到軌道的點（相鄰分塊尚未載入）取最近一點的高度
    const known = ys.flatMap((y, i) => (y === null ? [] : [i]));
    if (!known.length) return null;
    paths.push(new EdgePath(pts, ys.map((y, i) => y ?? ys[known.reduce((b, k) => (Math.abs(k - i) < Math.abs(b - i) ? k : b))]!)));
  }

  paths.forEach((path, n) => {
    const { island } = st.platforms[n];
    const fr = path.frames(0, path.length, 10);
    const foot = (f: Frame, q: readonly [number, number]): number => (st.elevated ? SLAB_LOW : Math.min(-0.5, ground(q[0], q[1]) - f.y - 1.2));
    // 月台面：u 為離 a 側的距離、w 為離 b 側的距離（側式月台的背側沒有警示帶）
    for (let i = 0; i + 1 < fr.length; i++) {
      const [p, q] = [fr[i], fr[i + 1]];
      const far = (f: Frame, u: number): number => (island ? f.w - u : 50);
      sh.quad([at(p, 0, H), at(q, 0, H), at(q, q.w, H), at(p, p.w, H)], [0, 1, 0], PAVING, StationPart.paving, [[0, p.s, far(p, 0)], [0, q.s, far(q, 0)], [q.w, q.s, far(q, q.w)], [p.w, p.s, far(p, p.w)]]);
    }
    sweep(sh, fr, (f) => [0, foot(f, f.a)], () => [0, H], [-1, 0], CONCRETE, StationPart.plain);
    sweep(sh, fr, (f) => [f.w, foot(f, f.b)], (f) => [f.w, H], [1, 0], CONCRETE, StationPart.plain);
    for (const [f, d] of [[fr[0], -1], [fr[fr.length - 1], 1]] as const) cap(sh, f, d, 0, f.w, foot(f, f.a), H, CONCRETE);
    // 側式月台背側的圍欄；高架大廳另有側牆
    if (!island && !(st.elevated && st.hall) && st.type !== 't') {
      sweep(sh, fr, (f) => [f.w - 0.1, H], (f) => [f.w - 0.1, H + 1.1], [-1, 0], PALE, StationPart.plain);
      sweep(sh, fr, (f) => [f.w, H], (f) => [f.w, H + 1.1], [1, 0], PALE, StationPart.plain);
      sweep(sh, fr, (f) => [f.w - 0.1, H + 1.1], (f) => [f.w, H + 1.1], [0, 1], PALE, StationPart.plain);
    }
  });

  const stairs = st.bridge && !st.elevated ? footbridge(sh, st, paths, H, roof) : [];
  const covered = !!(st.elevated && st.hall);
  if (covered) hall(sh, st, paths, H, ground, roof);
  paths.forEach((path, n) => {
    const { island } = st.platforms[n];
    const spans = covered ? [] : canopySpans(st, path, stairs.filter((r) => r.platform === n));
    for (const [s0, s1] of spans) canopy(sh, fine, st, path, s0, s1, island, H, roof);
    furnish(fine, st, path, island, covered ? [[0, path.length]] : spans, H, n);
  });
  for (const [i, h] of st.houses.entries()) house(sh, fine, st, h, i, ground, roof);
  return { base, detail, y: y0 };
}

/** 雨棚涵蓋的範圍：依車站規模，避開天橋樓梯 */
export function canopySpans(st: Station, path: EdgePath, stairs: readonly { from: number; to: number }[]): Array<[number, number]> {
  const { type } = st;
  const L = path.length;
  if (type === 't') return L < 28 ? [[Math.max(1, L / 2 - 4.5), Math.min(L - 1, L / 2 + 4.5)]] : [L * 0.25, L * 0.72].map((c): [number, number] => [c - 4.5, c + 4.5]);
  const share = type === 'd' ? 0.24 : st.platforms.length > 1 ? 0.66 : 0.42;
  const half = Math.min(L * share, 125) / 2;
  let spans: Array<[number, number]> = [[L / 2 - half, L / 2 + half]];
  for (const r of stairs) spans = spans.flatMap(([a, b]): Array<[number, number]> => (r.to < a || r.from > b ? [[a, b]] : [[a, r.from], [r.to, b]]));
  return spans.filter(([a, b]) => b - a > 7);
}

/** 月台雨棚：島式為中柱雙翼，側式為背側立柱的單斜屋面 */
function canopy(sh: Shape, fine: Shape, st: Station, path: EdgePath, s0: number, s1: number, island: boolean, H: number, roof: RGB): void {
  const fr = path.frames(s0, s1, 8);
  const top = H + (st.type === 't' ? 2.5 : CANOPY_M);
  const gable = st.seed > 0.55 && st.type !== 't';
  /** 屋面折線：(離 a 的比例, 高度) */
  const line: ReadonlyArray<readonly [number, number]> = island
    ? [[0, top + (gable ? 0 : 0.45)], [0.5, top + (gable ? 0.7 : 0)], [1, top + (gable ? 0 : 0.45)]]
    : [[0, top + 0.45], [1, top]];
  const c: RGB = st.type === 't' ? DARK : roof;
  const u = (f: Frame, k: number): number => 0.12 + (f.w - 0.24) * k;
  for (let i = 0; i + 1 < line.length; i++) {
    const [[k0, h0], [k1, h1]] = [line[i], line[i + 1]];
    sweep(sh, fr, (f) => [u(f, k0), h0 + 0.16], (f) => [u(f, k1), h1 + 0.16], [0, 1], c, StationPart.metal);
    sweep(sh, fr, (f) => [u(f, k0), h0], (f) => [u(f, k1), h1], [0, -1], PALE, StationPart.under);
  }
  for (const [k, h] of [line[0], line[line.length - 1]]) sweep(sh, fr, (f) => [u(f, k), h - 0.04], (f) => [u(f, k), h + 0.22], [k ? 1 : -1, 0], PALE, StationPart.plain);
  for (const [f, d] of [[fr[0], -1], [fr[fr.length - 1], 1]] as const) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [[k0, h0], [k1, h1]] = [line[i], line[i + 1]];
      sh.flat([at(f, u(f, k0), h0 - 0.04), at(f, u(f, k1), h1 - 0.04), at(f, u(f, k1), h1 + 0.22), at(f, u(f, k0), h0 + 0.22)], [f.t[0] * d, 0, f.t[1] * d], PALE);
    }
  }
  // 立柱與橫梁
  const posts = path.frames(s0 + 1, s1 - 1, st.type === 't' ? 3.5 : 9);
  for (const f of posts) {
    const k = island ? 0.5 : 0.84;
    const [px, , pz] = at(f, u(f, k), 0);
    const high = island ? line[1][1] : line[0][1] + (line[1][1] - line[0][1]) * k;
    sh.box(px, f.y + H, pz, f.t, 0.2, 0.2, high - H, STEEL, StationPart.plain, false);
    // 橫梁：由立柱伸到兩側簷口，梁深向簷口收小
    const deep = (q: number): number => 0.03 + 0.27 * (1 - Math.min(1, Math.abs(q - k) / (q < k ? k : 1 - k)));
    for (let i = 0; i + 1 < line.length; i++) {
      const [[k0, h0], [k1, h1]] = [line[i], line[i + 1]];
      const beam = (s: number): readonly [V3, V3, V3, V3] => {
        const o = (p: V3): V3 => [p[0] + f.t[0] * s, p[1], p[2] + f.t[1] * s];
        return [o(at(f, u(f, k0), h0 - deep(k0))), o(at(f, u(f, k1), h1 - deep(k1))), o(at(f, u(f, k1), h1)), o(at(f, u(f, k0), h0))];
      };
      for (const s of [-0.07, 0.07]) fine.flat(beam(s), [f.t[0] * s, 0, f.t[1] * s], STEEL);
    }
  }
  if (st.type === 't' && !island) sweep(sh, fr, (f) => [f.w - 0.2, H + 0.3], (f) => [f.w - 0.2, H + 2.2], [-1, 0], GLASS, StationPart.glass, 1.9);
}

/** 高架車站：結構板、立柱、側牆、拱形屋頂與板下的穿堂層 */
function hall(sh: Shape, st: Station, paths: readonly EdgePath[], H: number, ground: (x: number, z: number) => number, roof: RGB): void {
  const p = st.hall!;
  const n = p.length / 4;
  const ys = Array.from({ length: n }, (_, i) => {
    const [x, z] = [(p[i * 4] + p[i * 4 + 2]) / 2, (p[i * 4 + 1] + p[i * 4 + 3]) / 2];
    let [best, y] = [Infinity, 0];
    for (const path of paths) {
      for (const s of path.stations) {
        const f = path.at(s);
        const d = Math.hypot((f.a[0] + f.b[0]) / 2 - x, (f.a[1] + f.b[1]) / 2 - z);
        if (d < best) [best, y] = [d, f.y];
      }
    }
    return y;
  });
  const path = new EdgePath(p, ys);
  const { type } = st;
  const fr = path.stations.map((s) => path.at(s));
  const shell: RGB = type === 'h' ? [0.5, 0.505, 0.51] : [0.44, 0.45, 0.45];
  // 結構板：上緣略低於橋面，不與軌道重疊
  sweep(sh, fr, () => [0, SLAB_TOP], (f) => [f.w, SLAB_TOP], [0, 1], CONCRETE, StationPart.plain);
  sweep(sh, fr, () => [0, SLAB_LOW], (f) => [f.w, SLAB_LOW], [0, -1], CONCRETE, StationPart.plain);
  const [eave, rise, least, most] = ROOF[type];
  const sill = H + (type === 'h' ? 1.0 : 1.2);
  const panel: RGB = type === 'h' || type === 's' ? shell : [roof[0] * 0.5 + 0.2, roof[1] * 0.5 + 0.2, roof[2] * 0.5 + 0.2];
  for (const side of [0, 1] as const) {
    const u = (f: Frame, inset = 0): number => (side ? f.w - inset : inset);
    const out = side ? 1 : -1;
    sweep(sh, fr, (f) => [u(f), SLAB_LOW], (f) => [u(f), sill], [out, 0], panel, StationPart.plain);
    sweep(sh, fr, (f) => [u(f, 0.15), H - 0.1], (f) => [u(f, 0.15), sill], [-out, 0], shell, StationPart.plain);
    sweep(sh, fr, (f) => [u(f), sill], (f) => [u(f, 0.15), sill], [0, 1], shell, StationPart.plain);
    // 高鐵站側牆到頂為玻璃；其他車站為開放的上半段，簷下一道百葉
    const low = type === 'h' ? sill : eave - 1.1;
    for (const d of [1, -1]) sweep(sh, fr, (f) => [u(f, d === 1 ? 0.04 : 0.1), low], (f) => [u(f, d === 1 ? 0.04 : 0.1), eave], [out * d, 0], GLASS, StationPart.glass, eave - low);
    for (const f of fr) {
      const [x, , z] = at(f, u(f, 0.3), 0);
      sh.box(x, f.y + sill - 0.2, z, f.t, 0.36, 0.36, eave - sill + 0.2, STEEL, StationPart.plain, false);
    }
  }
  // 屋頂：拱形斷面，中央兩格為採光帶
  const K = 8;
  const over = type === 'h' ? 1.6 : 0.7;
  const long = path.frames(-over, path.length + over, 10);
  const bulge = (f: Frame): number => Math.max(least, Math.min(most, f.w * rise));
  const arch = (f: Frame, k: number): readonly [number, number] => [-over + (f.w + over * 2) * (k / K), eave + bulge(f) * (1 - ((2 * k) / K - 1) ** 2)];
  /** 拱面的法線（side 為 -1 時朝下） */
  const slope = (k: number, side: 1 | -1): Section => (f) => {
    const [dx, dh] = [f.w + over * 2, -4 * bulge(f) * ((2 * k) / K - 1)];
    const l = Math.hypot(dx, dh) * side;
    return [-dh / l, dx / l];
  };
  for (let k = 0; k < K; k++) {
    const sky = k === K / 2 - 1 || k === K / 2;
    const lift = (f: Frame, i: number): readonly [number, number] => [arch(f, i)[0], arch(f, i)[1] + 0.22];
    sweep(sh, long, (f) => lift(f, k), (f) => lift(f, k + 1), [0, 1], sky ? GLASS : type === 'h' ? shell : roof, sky ? StationPart.glass : StationPart.metal, 60, [slope(k, 1), slope(k + 1, 1)]);
    sweep(sh, long, (f) => arch(f, k), (f) => arch(f, k + 1), [0, -1], PALE, StationPart.under, 1, [slope(k, -1), slope(k + 1, -1)]);
    for (const [f, d] of [[long[0], -1], [long[long.length - 1], 1]] as const) {
      const [a, b] = [arch(f, k), arch(f, k + 1)];
      const face: V3 = [f.t[0] * d, 0, f.t[1] * d];
      sh.flat([at(f, a[0], a[1] - 0.12), at(f, b[0], b[1] - 0.12), at(f, b[0], b[1] + 0.3), at(f, a[0], a[1] + 0.3)], face, PALE);
      // 高鐵站兩端的山牆玻璃
      if (type === 'h') sh.quad([at(f, a[0], eave - 0.4), at(f, b[0], eave - 0.4), at(f, b[0], b[1]), at(f, a[0], a[1])], face, GLASS, StationPart.glass, [[a[0], 0, 9], [b[0], 0, 9], [b[0], b[1] - eave, 9], [a[0], a[1] - eave, 9]]);
    }
  }
  for (const k of [0, K]) sweep(sh, long, (f) => [arch(f, k)[0], arch(f, k)[1] - 0.12], (f) => [arch(f, k)[0], arch(f, k)[1] + 0.3], [k ? 1 : -1, 0], PALE, StationPart.plain);

  // 穿堂層：中央約一半長度；下方有道路時要留淨高
  const mid = path.length / 2;
  const reach = Math.max(20, Math.min(45, path.length * 0.27));
  const low = SLAB_LOW - CONCOURSE_M;
  const lowest = (f: Frame): number => Math.min(...[0, 0.5, 1].map((k) => ground(f.a[0] + f.n[0] * f.w * k, f.a[1] + f.n[1] * f.w * k))) - f.y;
  const highest = (f: Frame): number => Math.max(...[0, 0.5, 1].map((k) => ground(f.a[0] + f.n[0] * f.w * k, f.a[1] + f.n[1] * f.w * k))) - f.y;
  const bays: Array<{ i: number; floor: number }> = [];
  for (let i = 0; i + 1 < fr.length; i++) {
    if (Math.abs((fr[i].s + fr[i + 1].s) / 2 - mid) > reach) continue;
    const road = (st.bays[i] & 4) !== 0;
    const g = Math.max(highest(fr[i]), highest(fr[i + 1]));
    if (road && low - g < ROAD_CLEAR_M) continue;
    // 高度不足兩層時直接落地
    bays.push({ i, floor: low - g < 3 ? Math.min(lowest(fr[i]), lowest(fr[i + 1])) - 1 : low });
  }
  const has = (i: number): { i: number; floor: number } | undefined => bays.find((b) => b.i === i);
  for (const { i, floor } of bays) {
    const seg = [fr[i], fr[i + 1]];
    const h = SLAB_LOW - floor;
    for (const side of [0, 1] as const) sweep(sh, seg, (f) => [side ? f.w - 0.6 : 0.6, floor], (f) => [side ? f.w - 0.6 : 0.6, SLAB_LOW], [side ? 1 : -1, 0], GLASS, StationPart.glass, h);
    if (floor === low) sweep(sh, seg, () => [0.6, floor], (f) => [f.w - 0.6, floor], [0, -1], PALE, StationPart.under);
    for (const [f, d, next] of [[fr[i], -1, has(i - 1)], [fr[i + 1], 1, has(i + 1)]] as const) if (!next || next.floor > floor + 0.5) cap(sh, f, d, 0.6, f.w - 0.6, floor, next ? next.floor : SLAB_LOW, PALE, StationPart.wall);
  }
  // 地面層出入口：沒有道路的一到兩格
  let lobby = 0;
  for (const { i, floor } of bays) {
    if (floor !== low || lobby >= 2 || st.bays[i] & 4) continue;
    lobby++;
    const seg = [fr[i], fr[i + 1]];
    const foot = Math.min(lowest(seg[0]), lowest(seg[1])) - 1;
    for (const side of [0, 1] as const) {
      const u = (f: Frame): number => (side ? f.w - 1.6 : 1.6);
      sweep(sh, seg, (f) => [u(f), foot], (f) => [u(f), low], [side ? 1 : -1, 0], GLASS, StationPart.glass, low - foot);
      // 出入口上方的站名板
      const f = path.at((seg[0].s + seg[1].s) / 2);
      const face: V3 = [f.n[0] * (side ? 1 : -1), 0, f.n[1] * (side ? 1 : -1)];
      const board = (d: number, h: number): V3 => {
        const q = at(f, side ? f.w - 0.5 : 0.5, h);
        return [q[0] + f.t[0] * d, q[1], q[2] + f.t[1] * d];
      };
      sh.quad([board(-3, low + 0.2), board(3, low + 0.2), board(3, low + 1.5), board(-3, low + 1.5)], face, PALE, StationPart.sign, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
    }
    for (const [f, d] of [[seg[0], -1], [seg[1], 1]] as const) cap(sh, f, d, 1.6, f.w - 1.6, foot, low, PALE, StationPart.wall);
  }
  // 立柱：約每 15 m 一組，避開道路；只能立一側時間距放寬
  let last = -Infinity;
  for (const [i, f] of fr.entries()) {
    const bit = st.bays[i] & 3;
    if (!bit || f.s - last < (bit === 3 ? 14.5 : 19.5)) continue;
    last = f.s;
    const size = type === 'h' ? 1.5 : 1.15;
    for (const side of [0, 1] as const) {
      if (!(bit & (side + 1))) continue;
      const [x, , z] = at(f, side ? f.w - 0.95 : 0.95, 0);
      const foot = ground(x, z) - f.y - 1.5;
      if (SLAB_LOW - foot > 1.5) sh.box(x, f.y + foot, z, f.t, size, size, SLAB_LOW - foot, CONCRETE, StationPart.plain, false);
    }
  }
}

/** 天橋：跨越軌道的封閉通道，並在各月台設樓梯；回傳樓梯佔用的月台範圍 */
function footbridge(sh: Shape, st: Station, paths: readonly EdgePath[], H: number, roof: RGB): Array<{ platform: number; from: number; to: number }> {
  const b = st.bridge!;
  const n = b.length / 3;
  /** 各月台對應的里程 */
  const nodes = Array.from({ length: n }, (_, i) => {
    const [x, z] = [b[i * 3], b[i * 3 + 1]];
    let best = { d: Infinity, platform: 0, s: 0 };
    paths.forEach((path, platform) => {
      for (let s = 0; s <= path.length; s += 2) {
        const f = path.at(s);
        const d = Math.hypot((f.a[0] + f.b[0]) / 2 - x, (f.a[1] + f.b[1]) / 2 - z);
        if (d < best.d) best = { d, platform, s };
      }
    });
    return { ...best, f: paths[best.platform].at(best.s), x, z };
  });
  const floor = Math.max(...nodes.map((o) => o.f.y)) + 7.75;
  const [first, last] = [nodes[0], nodes[n - 1]];
  const len = Math.hypot(last.x - first.x, last.z - first.z);
  if (len < 3) return [];
  const t = [(last.x - first.x) / len, (last.z - first.z) / len] as const;
  const d = [-t[1], t[0]] as const;
  const W = 1.45;
  const [S, E] = [-1.6, len + 1.6];
  const pt = (s: number, k: number, h: number): V3 => [first.x + t[0] * s + d[0] * k, floor + h, first.z + t[1] * s + d[1] * k];
  // 通道：下半為實牆、上半為窗
  for (const k of [-W, W]) {
    const out: V3 = [d[0] * k, 0, d[1] * k];
    sh.flat([pt(S, k, -0.45), pt(E, k, -0.45), pt(E, k, 1.05), pt(S, k, 1.05)], out, PALE);
    sh.quad([pt(S, k, 1.05), pt(E, k, 1.05), pt(E, k, 2.3), pt(S, k, 2.3)], out, GLASS, StationPart.glass, [[0, 0, 1.25], [E - S, 0, 1.25], [E - S, 1.25, 1.25], [0, 1.25, 1.25]]);
  }
  sh.flat([pt(S, -W, -0.45), pt(E, -W, -0.45), pt(E, W, -0.45), pt(S, W, -0.45)], [0, -1, 0], CONCRETE);
  sh.quad([pt(S, -W - 0.3, 2.35), pt(E, -W - 0.3, 2.35), pt(E, W + 0.3, 2.35), pt(S, W + 0.3, 2.35)], [0, 1, 0], roof, StationPart.metal, [[0, 0, 1], [E - S, 0, 1], [E - S, 1, 1], [0, 1, 1]]);
  sh.flat([pt(S, -W - 0.3, 2.3), pt(E, -W - 0.3, 2.3), pt(E, W + 0.3, 2.3), pt(S, W + 0.3, 2.3)], [0, -1, 0], PALE);
  for (const [s, k] of [[S, -1], [E, 1]] as const) sh.flat([pt(s, -W, -0.45), pt(s, W, -0.45), pt(s, W, 2.3), pt(s, -W, 2.3)], [t[0] * k, 0, t[1] * k], PALE);

  const used: Array<{ platform: number; from: number; to: number }> = [];
  for (const o of nodes) {
    const path = paths[o.platform];
    // 樓梯朝月台較長的一側往下
    const way = path.length - o.s > o.s ? 1 : -1;
    const fall = floor - o.f.y - H;
    const run = Math.min(fall * 1.75, (way > 0 ? path.length - o.s : o.s) - W - 1);
    const [cx, cz] = [o.x, o.z];
    // 立柱
    sh.box(cx, o.f.y + H, cz, o.f.t, 0.5, 0.5, fall - 0.45, CONCRETE, StationPart.plain, false);
    if (run < fall * 1.1) continue;
    const half = Math.max(0.65, Math.min(1.05, o.f.w / 2 - 0.85));
    const [q0, q1] = [path.at(o.s + way * W), path.at(o.s + way * (W + run))];
    const c0 = [(q0.a[0] + q0.b[0]) / 2, (q0.a[1] + q0.b[1]) / 2];
    const c1 = [(q1.a[0] + q1.b[0]) / 2, (q1.a[1] + q1.b[1]) / 2];
    const p = (end: 0 | 1, k: number, h: number): V3 => {
      const [c, q, y] = end ? [c1, q1, q1.y + H] : [c0, q0, floor];
      return [c[0] + q.n[0] * k, y + h, c[1] + q.n[1] * k];
    };
    for (const k of [-half, half]) {
      const out: V3 = [q0.n[0] * k, 0, q0.n[1] * k];
      sh.flat([p(0, k, -0.5), p(1, k, -0.1), p(1, k, 1.05), p(0, k, 1.05)], out, PALE);
      sh.quad([p(0, k, 1.05), p(1, k, 1.05), p(1, k, 2.2), p(0, k, 2.2)], out, GLASS, StationPart.glass, [[0, 0, 1.15], [run, 0, 1.15], [run, 1.15, 1.15], [0, 1.15, 1.15]]);
    }
    sh.quad([p(0, -half - 0.2, 2.25), p(1, -half - 0.2, 2.25), p(1, half + 0.2, 2.25), p(0, half + 0.2, 2.25)], [0, 1, 0], roof, StationPart.metal, [[0, 0, 1], [run, 0, 1], [run, 1, 1], [0, 1, 1]]);
    sh.flat([p(0, -half, -0.5), p(1, -half, -0.1), p(1, half, -0.1), p(0, half, -0.5)], [0, -1, 0], CONCRETE);
    const [s0, s1] = [o.s - way * W, o.s + way * (W + run + 1)];
    used.push({ platform: o.platform, from: Math.min(s0, s1), to: Math.max(s0, s1) });
  }
  return used;
}

/** 站房：依輪廓拉高的牆面、屋頂與出入口雨庇；小站為斜屋頂 */
function house(sh: Shape, fine: Shape, st: Station, h: House, id: number, ground: (x: number, z: number) => number, roof: RGB): void {
  const r = h.ring;
  const n = r.length / 2;
  let [low, floor, cx, cz] = [Infinity, -Infinity, 0, 0];
  for (let i = 0; i < n; i++) {
    const g = ground(r[i * 2], r[i * 2 + 1]);
    low = Math.min(low, g);
    floor = Math.max(floor, g);
    cx += r[i * 2] / n;
    cz += r[i * 2 + 1] / n;
  }
  floor = Math.min(floor, low + 2.5) + 0.15;
  const wall = WALLS[Math.floor(rand(st.seed, id + 3) * WALLS.length)];
  const top = floor + h.height;
  const area = Math.abs(THREE.ShapeUtils.area(Array.from({ length: n }, (_, i) => new THREE.Vector2(r[i * 2], r[i * 2 + 1]))));
  const gabled = n === 4 && area < 170 && (st.type === 'd' || rand(st.seed, id + 9) < 0.6);
  const parapet = gabled ? 0 : 0.7;
  let front = { score: -Infinity, i: 0 };
  let u = 0;
  for (let i = 0; i < n; i++) {
    const [ax, az, bx, bz] = [r[i * 2], r[i * 2 + 1], r[((i + 1) % n) * 2], r[((i + 1) % n) * 2 + 1]];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.05) continue;
    const out: V3 = [(bz - az) / l, 0, -(bx - ax) / l];
    const [y0, y1] = [low - 1, top + parapet];
    sh.quad([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], out, wall, StationPart.wall, [[u, y0 - floor, h.height], [u + l, y0 - floor, h.height], [u + l, y1 - floor, h.height], [u, y1 - floor, h.height]]);
    u += l;
    // 正面：背向軌道的長邊
    const away = (out[0] * cx + out[2] * cz) / (Math.hypot(cx, cz) || 1);
    const score = Math.min(l, 30) * (away > 0.5 ? 1 : 0.2);
    if (score > front.score) front = { score, i };
  }
  if (gabled) {
    const e0 = Math.hypot(r[2] - r[0], r[3] - r[1]);
    const e1 = Math.hypot(r[4] - r[2], r[5] - r[3]);
    const s = e0 >= e1 ? 0 : 1;
    const q = (k: number): readonly [number, number] => [r[((k + s) % 4) * 2], r[((k + s) % 4) * 2 + 1]];
    const [a, b, c, d] = [q(0), q(1), q(2), q(3)];
    const wide = Math.min(e0, e1);
    const rise = wide * 0.27;
    const [m0, m1] = [[(a[0] + d[0]) / 2, (a[1] + d[1]) / 2], [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2]];
    const ax = [(b[0] - a[0]) / Math.max(e0, e1), (b[1] - a[1]) / Math.max(e0, e1)];
    const eave = (p: readonly number[], m: readonly number[], end: number): V3 => [p[0] + (p[0] - m[0]) * 0.18 + ax[0] * end, top - rise * 0.18, p[1] + (p[1] - m[1]) * 0.18 + ax[1] * end];
    const ridge = (m: readonly number[], end: number): V3 => [m[0] + ax[0] * end, top + rise, m[1] + ax[1] * end];
    const L = Math.max(e0, e1);
    for (const [p0, p1] of [[a, b], [d, c]] as const) {
      const face: V3 = [p0[0] - m0[0], 1, p0[1] - m0[1]];
      const pts = [eave(p0, m0, -0.6), eave(p1, m1, 0.6), ridge(m1, 0.6), ridge(m0, -0.6)] as const;
      sh.quad(pts, face, roof, StationPart.metal, [[0, 0, 1], [L, 0, 1], [L, 1, 1], [0, 1, 1]]);
      sh.flat(pts.map((p): V3 => [p[0], p[1] - 0.12, p[2]]) as unknown as [V3, V3, V3, V3], [-face[0], -1, -face[2]], PALE);
    }
    for (const [p0, p1, m, k] of [[a, d, m0, -1], [b, c, m1, 1]] as const) {
      const face: V3 = [ax[0] * k, 0, ax[1] * k];
      sh.quad([[p0[0], top, p0[1]], [p1[0], top, p1[1]], [m[0], top + rise, m[1]], [m[0], top + rise, m[1]]], face, wall, StationPart.plain, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
    }
  } else {
    const contour = Array.from({ length: n }, (_, i) => new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
    for (const tri of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const [p, q, w] = tri.map((k): V3 => [r[k * 2], top, r[k * 2 + 1]]);
      sh.quad([p, q, w, w], [0, 1, 0], CONCRETE, StationPart.plain, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
    }
  }
  // 出入口雨庇與站名板
  const { i } = front;
  const [ax, az, bx, bz] = [r[i * 2], r[i * 2 + 1], r[((i + 1) % n) * 2], r[((i + 1) % n) * 2 + 1]];
  const l = Math.hypot(bx - ax, bz - az);
  if (l < 5) return;
  const t = [(bx - ax) / l, (bz - az) / l] as const;
  const out = [t[1], -t[0]] as const;
  const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
  const w = Math.min(l * 0.6, 14);
  sh.box(mx + out[0] * 1.3, floor + 3.05, mz + out[1] * 1.3, t, w, 2.6, 0.28, PALE);
  for (const s of [-1, 1]) fine.box(mx + out[0] * 2.3 + t[0] * s * (w / 2 - 0.4), floor - 0.4, mz + out[1] * 2.3 + t[1] * s * (w / 2 - 0.4), t, 0.22, 0.22, 3.45, STEEL, StationPart.plain, false);
  if (h.height > 4.4) {
    const b = Math.min(w * 0.7, 7) / 2;
    const p = (k: number, y: number): V3 => [mx + out[0] * 0.12 + t[0] * k, floor + y, mz + out[1] * 0.12 + t[1] * k];
    sh.quad([p(-b, 3.5), p(b, 3.5), p(b, 4.6), p(-b, 4.6)], [out[0], 0, out[1]], PALE, StationPart.sign, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
  }
}

/** 月台設備：燈具、座椅、站名牌、指示牌與候車旅客 */
function furnish(fine: Shape, st: Station, path: EdgePath, island: boolean, spans: ReadonlyArray<readonly [number, number]>, H: number, id: number): void {
  const { type } = st;
  const seed = st.seed * 7 + id * 0.37;
  const under = st.elevated && st.hall ? ROOF[type][0] - 0.7 : H + CANOPY_M - 0.35;
  let k = 0;
  for (const [s0, s1] of spans) {
    // 成排的日光燈具
    if (type !== 't') {
      const rows = island ? [0.25, 0.75] : [0.35];
      for (let s = s0 + 2.5; s < s1 - 2; s += 5) {
        const f = path.at(s);
        for (const r of rows) {
          const [x, , z] = at(f, f.w * r, 0);
          fine.box(x, f.y + under, z, f.t, 1.3, 0.16, 0.09, [0.7, 0.7, 0.68], StationPart.lamp);
        }
      }
    }
    for (let s = s0 + 6; s < s1 - 5; s += type === 't' ? 5 : 15, k++) {
      const f = path.at(s);
      const [x, , z] = at(f, f.w * (island ? 0.5 : 0.78), 0);
      // 座椅
      fine.box(x, f.y + H + 0.38, z, f.t, 2.2, island ? 0.9 : 0.45, 0.07, [0.14, 0.2, 0.26], StationPart.lit);
      fine.box(x, f.y + H, z, f.t, 1.6, 0.12, 0.38, STEEL, StationPart.lit, false);
      if (island) fine.box(x, f.y + H + 0.45, z, f.t, 2.2, 0.06, 0.42, [0.14, 0.2, 0.26], StationPart.lit);
      if (type === 't') continue;
      const g = path.at(s + 5);
      const [bx, , bz] = at(g, g.w * (island ? 0.5 : 0.86), 0);
      if (k % 3 === 0) {
        // 立式站名牌：兩面
        for (const d of [1, -1]) {
          const p = (q: number, y: number): V3 => [bx + g.t[0] * q + g.n[0] * 0.06 * d, g.y + H + y, bz + g.t[1] * q + g.n[1] * 0.06 * d];
          fine.quad([p(-1.5, 1.25), p(1.5, 1.25), p(1.5, 2.15), p(-1.5, 2.15)], [g.n[0] * d, 0, g.n[1] * d], PALE, StationPart.sign, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]);
        }
        for (const q of [-1.4, 1.4]) fine.box(bx + g.t[0] * q, g.y + H, bz + g.t[1] * q, g.t, 0.08, 0.08, 1.3, STEEL, StationPart.lit, false);
      } else if (k % 3 === 1) {
        // 自動販賣機
        fine.box(bx, g.y + H, bz, g.t, 1.1, 0.75, 1.85, rand(seed, k) < 0.5 ? [0.4, 0.06, 0.05] : [0.05, 0.15, 0.35], StationPart.lit);
      } else {
        // 垂吊的列車資訊顯示器：橫向懸掛
        const [ux, , uz] = at(g, g.w * 0.5, 0);
        fine.box(ux, g.y + H + 2.55, uz, g.n, Math.min(2.2, g.w * 0.6), 0.18, 0.5, DARK, StationPart.sign);
      }
    }
  }
  // 候車旅客：集中在有雨棚的範圍
  const [a, b] = spans.length ? [Math.max(0, spans[0][0] - 8), Math.min(path.length, spans[spans.length - 1][1] + 8)] : [path.length * 0.3, path.length * 0.7];
  const gap = type === 'd' ? 13 : type === 't' ? 4 : 4.6;
  for (let s = a + 1, i = 0; s < b; s += gap * (0.35 + 1.3 * rand(seed, i * 5 + 1)), i++) {
    const f = path.at(s);
    const near = 0.95 + rand(seed, i * 5 + 2) * Math.max(0.2, f.w * (island ? 0.32 : 0.45) - 0.8);
    const u = island && rand(seed, i * 5 + 3) < 0.5 ? f.w - near : near;
    if (u < 0.5 || u > f.w - 0.35) continue;
    const [x, , z] = at(f, u, 0);
    const turn = rand(seed, i * 5 + 4) * Math.PI;
    const t = [Math.cos(turn), Math.sin(turn)] as const;
    const size = 0.92 + 0.14 * rand(seed, i * 5 + 5);
    const pick = (q: number): RGB => CLOTHES[Math.floor(rand(seed, i * 11 + q) * CLOTHES.length)];
    fine.box(x, f.y + H, z, t, 0.2, 0.3, 0.8 * size, [0.05, 0.055, 0.075], StationPart.lit, false);
    fine.box(x, f.y + H + 0.8 * size, z, t, 0.23, 0.42, 0.6 * size, pick(6), StationPart.lit, false);
    fine.box(x, f.y + H + 1.43 * size, z, t, 0.18, 0.17, 0.23, [0.3, 0.19, 0.13], StationPart.lit, false);
    fine.box(x, f.y + H + 1.6 * size, z, t, 0.21, 0.2, 0.1, [0.02, 0.018, 0.016], StationPart.lit, false);
  }
}

export function toGeometry(m: MeshArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(m.color, 3));
  g.setAttribute('aSt', new THREE.Float32BufferAttribute(m.aux, 4));
  g.computeBoundingSphere();
  return g;
}
