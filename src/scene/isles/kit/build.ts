import { ShapeUtils, Vector2 } from 'three';
import { M, skin, type Skin } from './skins';

/**
 * 主題島建築的幾何組件。純函式，可單元測試。
 *
 * 局部座標：x 向右、y 向上、z 朝正面；單位公尺，地面為 y＝0。
 * 同一段程式以 lod 0／1／2 各跑一次：遠的層級略過窗洞深度、窗台、欄杆等小件，圓形的分段減少。
 */
export type V3 = readonly [number, number, number];
export type V2 = readonly [number, number];

export interface MeshData {
  pos: number[];
  nor: number[];
  uv: number[];
  /** 材質編號、明暗、夜間發光、參數（最高位元＝套用該棟塗裝色） */
  surf: number[];
  tint: number[];
  index: number[];
}

export interface Opening {
  /** 中心沿牆的位置與寬度 */
  u: number;
  w: number;
  y0: number;
  y1: number;
  /** 拱頂高度（y1 為起拱點，向上再加此高度）；0＝平頂 */
  arch?: number;
  /** 尖拱 */
  pointed?: boolean;
  /** 開口內的表面；null＝貫通不封 */
  fill: Skin | null;
  /** 凹入深度 */
  deep?: number;
  /** 窗台、窗套、百葉 */
  sill?: Skin;
  trim?: Skin;
  shutter?: Skin;
  /** 只在 lod 不大於此值時才畫；預設 2 */
  upTo?: number;
  /** 從這一級才有（遠處以一大片取代一排小開口） */
  from?: number;
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v: V3): number => Math.hypot(v[0], v[1], v[2]);
const unit = (v: V3): V3 => {
  const l = len(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

interface Pose {
  x: number;
  y: number;
  z: number;
  c: number;
  s: number;
  k: number;
}

export class Build {
  readonly mesh: MeshData = { pos: [], nor: [], uv: [], surf: [], tint: [], index: [] };
  private pose: Pose = { x: 0, y: 0, z: 0, c: 1, s: 0, k: 1 };

  constructor(readonly lod: 0 | 1 | 2) {}

  get triangles(): number {
    return this.mesh.index.length / 3;
  }

  /** 圓周分段：依層級遞減 */
  seg(n: number): number {
    return Math.max(this.lod === 2 ? 5 : 6, Math.round(n * [1, 0.6, 0.38][this.lod]));
  }

  /** 換到較遠的層級時已小於一個像素的件：兩個方向都很細就不畫 */
  private tiny(...size: [number, number, number]): boolean {
    const [a, b] = [...size].sort((p, q) => p - q);
    return this.lod === 2 ? b < 0.32 : this.lod === 1 && b < 0.085;
  }

  /** 在移動、轉向（度，逆時針由上往下看）後的座標系裡繪製 */
  at(x: number, y: number, z: number, deg: number, draw: () => void, k = 1): void {
    const o = this.pose;
    const a = (deg * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    this.pose = { x: o.x + (x * o.c + z * o.s) * o.k, y: o.y + y * o.k, z: o.z + (z * o.c - x * o.s) * o.k, c: o.c * c - o.s * s, s: o.s * c + o.c * s, k: o.k * k };
    draw();
    this.pose = o;
  }

  vertex(p: V3, n: V3, u: number, v: number, m: Skin): number {
    const o = this.pose;
    const g = this.mesh;
    g.pos.push(o.x + (p[0] * o.c + p[2] * o.s) * o.k, o.y + p[1] * o.k, o.z + (p[2] * o.c - p[0] * o.s) * o.k);
    g.nor.push(n[0] * o.c + n[2] * o.s, n[1], n[2] * o.c - n[0] * o.s);
    g.uv.push(u, v);
    g.surf.push(m.id, Math.round(m.shade * 255), Math.round(m.glow * 255), m.param + (m.paint ? 128 : 0));
    g.tint.push((m.tint >> 16) & 255, (m.tint >> 8) & 255, m.tint & 255, 255);
    return g.pos.length / 3 - 1;
  }

  /** 平面四邊形，從外側看為逆時針；uv 未指定時以公尺計（u 沿 a→b、v 沿 a→d） */
  quad(a: V3, b: V3, c: V3, d: V3, m: Skin, uv?: readonly [number, number, number, number]): void {
    let n = cross(sub(c, a), sub(d, b));
    if (len(n) < 1e-9) return;
    n = unit(n);
    const w0 = len(sub(b, a));
    const w1 = len(sub(c, d));
    const h = len(sub(d, a)) || len(sub(c, b));
    const [u0, v0, u1, v1] = uv ?? [0, 0, Math.max(w0, w1), h];
    // 梯形（斜屋頂的收邊）：上緣置中，紋理才不會歪斜
    const skew = uv ? 0 : (Math.max(w0, w1) - Math.min(w0, w1)) / 2;
    const [lo, hi] = w0 >= w1 ? [0, skew] : [skew, 0];
    const i = this.vertex(a, n, u0 + lo, v0, m);
    this.vertex(b, n, u1 - lo, v0, m);
    this.vertex(c, n, u1 - hi, v1, m);
    this.vertex(d, n, u0 + hi, v1, m);
    this.mesh.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: V3, b: V3, c: V3, m: Skin): void {
    const n = unit(cross(sub(b, a), sub(c, a)));
    const w = len(sub(b, a));
    const along = unit(sub(b, a));
    const t = (sub(c, a)[0] * along[0] + sub(c, a)[1] * along[1] + sub(c, a)[2] * along[2]) || 0;
    const h = Math.sqrt(Math.max(0, len(sub(c, a)) ** 2 - t * t));
    const i = this.vertex(a, n, 0, 0, m);
    this.vertex(b, n, w, 0, m);
    this.vertex(c, n, t, h, m);
    this.mesh.index.push(i, i + 1, i + 2);
  }

  /** 方塊：中心 (x, z)、寬 w（x 向）、深 d（z 向）、底 y0、頂 y1 */
  box(x: number, z: number, w: number, d: number, y0: number, y1: number, m: Skin, opt: { top?: Skin | null; bottom?: Skin; back?: boolean } = {}): void {
    if (this.tiny(w, d, y1 - y0)) return;
    const [a, b, c, e] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    const v = (l: number): [number, number, number, number] => [0, y0, l, y1];
    this.quad([a, y0, e], [b, y0, e], [b, y1, e], [a, y1, e], m, v(w));
    if (opt.back !== false) this.quad([b, y0, c], [a, y0, c], [a, y1, c], [b, y1, c], m, v(w));
    this.quad([b, y0, e], [b, y0, c], [b, y1, c], [b, y1, e], m, v(d));
    this.quad([a, y0, c], [a, y0, e], [a, y1, e], [a, y1, c], m, v(d));
    if (opt.top !== null) this.quad([a, y1, e], [b, y1, e], [b, y1, c], [a, y1, c], opt.top ?? m);
    if (opt.bottom && this.lod < 2) this.quad([a, y0, c], [b, y0, c], [b, y0, e], [a, y0, e], opt.bottom);
  }

  /** 兩點之間的長條，矩形斷面；ends＝兩端封口 */
  bar(p: V3, q: V3, w: number, h: number, m: Skin, ends = false): void {
    if (this.tiny(w, h, len(sub(q, p)))) return;
    const d = unit(sub(q, p));
    const side = unit(Math.abs(d[1]) > 0.98 ? [1, 0, 0] : cross(d, [0, 1, 0]));
    const up = cross(side, d);
    const k = (o: V3, s: number, t: number): V3 => [o[0] + (side[0] * w * s + up[0] * h * t) / 2, o[1] + (side[1] * w * s + up[1] * h * t) / 2, o[2] + (side[2] * w * s + up[2] * h * t) / 2];
    const ring: ReadonlyArray<V2> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const l = len(sub(q, p));
    for (let i = 0; i < 4; i++) {
      const [s0, t0] = ring[i];
      const [s1, t1] = ring[(i + 1) % 4];
      this.quad(k(p, s1, t1), k(p, s0, t0), k(q, s0, t0), k(q, s1, t1), m, [0, 0, i % 2 ? h : w, l]);
    }
    if (ends && this.lod < 2) {
      this.quad(k(p, -1, -1), k(p, 1, -1), k(p, 1, 1), k(p, -1, 1), m);
      this.quad(k(q, 1, -1), k(q, -1, -1), k(q, -1, 1), k(q, 1, 1), m);
    }
  }

  /**
   * 立面：由 p0 走到 p1，外側在 (p1−p0) × 上 的方向（正面牆由左到右）。
   * outline 為 [沿牆距離, 高度] 的多邊形；未指定時為整面矩形。開口在 lod 0 挖洞並做出深度，lod 1 起以貼面表示。
   */
  facade(p0: V2, p1: V2, y0: number, y1: number, m: Skin, opt: { open?: readonly Opening[]; outline?: readonly V2[] } = {}): void {
    const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const [dx, dz] = [(p1[0] - p0[0]) / l, (p1[1] - p0[1]) / l];
    const [nx, nz] = [-dz, dx];
    const at = (u: number, y: number, out = 0): V3 => [p0[0] + dx * u + nx * out, y, p0[1] + dz * u + nz * out];
    const n: V3 = [nx, 0, nz];
    const open = (opt.open ?? []).filter((o) => this.lod >= (o.from ?? 0) && this.lod <= (o.upTo ?? 2));
    const outline = opt.outline ?? [[0, y0], [l, y0], [l, y1], [0, y1]];
    // 貼地的開口（門）：洞的下緣稍微離開牆腳，三角化才不會退化
    const holes = open.filter((o) => this.lod === 0 || o.fill === null).map((o) => this.hole(o, Math.min(...outline.map((q) => q[1])) + 0.01));
    if (!opt.outline && !holes.length) this.quad(at(0, y0), at(l, y0), at(l, y1), at(0, y1), m, [0, y0, l, y1]);
    else {
      const v = (r: readonly V2[]) => r.map(([a, b]) => new Vector2(a, b));
      const ring = v(outline);
      if (ShapeUtils.isClockWise(ring)) ring.reverse();
      const inner = holes.map((h) => v(h).reverse());
      const base = this.mesh.pos.length / 3;
      for (const q of [ring, ...inner].flat()) this.vertex(at(q.x, q.y), n, q.x, q.y, m);
      for (const t of ShapeUtils.triangulateShape(ring, inner)) this.mesh.index.push(base + t[0], base + t[1], base + t[2]);
    }
    for (const o of open) this.fill(o, at, n, m, Math.min(...outline.map((q) => q[1])) + 0.01);
  }

  private hole(o: Opening, floor: number): V2[] {
    const [a, b] = [o.u - o.w / 2, o.u + o.w / 2];
    const lo = Math.max(o.y0, floor);
    if (!o.arch) return [[a, lo], [b, lo], [b, o.y1], [a, o.y1]];
    // 分段取偶數，尖拱的頂點才會落在節點上；一公尺左右的小窗用較少的分段
    const k = (o.w < 1.1 ? [6, 4, 2] : [8, 6, 4])[this.lod];
    const top: V2[] = [];
    for (let i = 0; i <= k; i++) {
      const t = (i / k) * Math.PI;
      const c = Math.cos(t);
      top.push([o.u + (c * o.w) / 2, o.y1 + o.arch * (o.pointed ? 1 - Math.abs(c) ** 1.55 : Math.sin(t))]);
    }
    return [[a, lo], [b, lo], ...top];
  }

  private fill(o: Opening, at: (u: number, y: number, out?: number) => V3, n: V3, wall: Skin, floor: number): void {
    const ring = this.hole(o, floor);
    const deep = this.lod === 0 ? (o.deep ?? 0.18) : o.fill === null ? (o.deep ?? 0.18) : -0.045;
    const [a, b, lo] = [o.u - o.w / 2, o.u + o.w / 2, Math.max(o.y0, floor)];
    const hi = o.y1 + (o.arch ?? 0);
    if (deep > 0) {
      // 洞的側壁；往上的窗台面較亮、往下的過梁面較暗
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length];
        this.quad(at(q[0], q[1]), at(q[0], q[1], -deep), at(p[0], p[1], -deep), at(p[0], p[1]), { ...wall, shade: wall.shade * 0.86 });
      });
    }
    if (o.fill) {
      const f = o.fill;
      const unitUv = f.id === M.glass || f.id === M.shoji;
      if (ring.length === 4) this.quad(at(a, lo, -deep), at(b, lo, -deep), at(b, o.y1, -deep), at(a, o.y1, -deep), f, unitUv ? [0, 0, 1, 1] : [0, 0, o.w, o.y1 - lo]);
      else {
        const base = this.mesh.pos.length / 3;
        const uv = (u: number, y: number): V2 => (unitUv ? [(u - a) / o.w, (y - lo) / (hi - lo)] : [u - a, y - lo]);
        for (const [u, y] of ring) this.vertex(at(u, y, -deep), n, ...uv(u, y), f);
        for (let i = 1; i + 1 < ring.length; i++) this.mesh.index.push(base, base + i, base + i + 1);
      }
    }
    if (o.shutter && this.lod < 2) {
      for (const s of [-1, 1]) {
        const c = o.u + s * (o.w * 0.75 + 0.04);
        const h = o.w * 0.25;
        this.quad(at(c - h, lo, 0.06), at(c + h, lo, 0.06), at(c + h, o.y1, 0.06), at(c - h, o.y1, 0.06), o.shutter);
      }
    }
    if (this.lod > 0) return;
    if (o.sill) this.slab(at, o.u, o.w + 0.24, lo - 0.1, lo, 0.1, o.sill);
    if (o.trim) {
      const t = 0.12;
      if (o.arch) {
        for (let i = 2; i + 1 < ring.length; i++) {
          const [p, q] = [ring[i], ring[i + 1]];
          const e = (r: V2): V2 => {
            const d = Math.hypot(r[0] - o.u, r[1] - o.y1) || 1;
            return [r[0] + ((r[0] - o.u) / d) * t * 1.5, r[1] + ((r[1] - o.y1) / d) * t * 1.5];
          };
          const [pe, qe] = [e(p), e(q)];
          this.quad(at(p[0], p[1], 0.05), at(pe[0], pe[1], 0.05), at(qe[0], qe[1], 0.05), at(q[0], q[1], 0.05), o.trim);
        }
      } else this.slab(at, o.u, o.w + t * 2, o.y1, o.y1 + t * 1.3, 0.07, o.trim);
      for (const s of [-1, 1]) this.quad(at(o.u + s * (o.w / 2 + t / 2) - t / 2, lo, 0.05), at(o.u + s * (o.w / 2 + t / 2) + t / 2, lo, 0.05), at(o.u + s * (o.w / 2 + t / 2) + t / 2, o.y1, 0.05), at(o.u + s * (o.w / 2 + t / 2) - t / 2, o.y1, 0.05), o.trim);
    }
  }

  /** 貼在牆面上的長條（窗台、過梁）：正面與上下兩面 */
  private slab(at: (u: number, y: number, out?: number) => V3, u: number, w: number, y0: number, y1: number, out: number, m: Skin): void {
    const [a, b] = [u - w / 2, u + w / 2];
    this.quad(at(a, y0, out), at(b, y0, out), at(b, y1, out), at(a, y1, out), m);
    this.quad(at(a, y1, out), at(b, y1, out), at(b, y1), at(a, y1), m);
    this.quad(at(a, y0), at(b, y0), at(b, y0, out), at(a, y0, out), shade(m, 0.7));
  }

  /** 四面牆：open 依序為正面、右側、背面、左側的開口（u 由各面的左端起算） */
  walls(x: number, z: number, w: number, d: number, y0: number, y1: number, m: Skin, open: ReadonlyArray<readonly Opening[] | undefined> = []): void {
    const [a, b, c, e] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    this.facade([a, e], [b, e], y0, y1, m, { open: open[0] });
    this.facade([b, e], [b, c], y0, y1, m, { open: open[1] });
    this.facade([b, c], [a, c], y0, y1, m, { open: open[2] });
    this.facade([a, c], [a, e], y0, y1, m, { open: open[3] });
  }

  /**
   * 雙坡屋頂：屋脊沿 x 向；深 d（z 向）、簷口 y0、屋脊 y1；eave／side＝簷口與山牆外挑。
   * bend＞0 時坡面上陡下緩（日式與東南亞屋頂），下緣再向上翹 tip。
   */
  gable(x: number, z: number, w: number, d: number, y0: number, y1: number, m: Skin, opt: { eave?: number; side?: number; thick?: number; under?: Skin; edge?: Skin; bend?: number; tip?: number; ridge?: Skin; wall?: Skin } = {}): void {
    const { eave = 0.4, side = 0.25, thick = 0.16, bend = 0, tip = 0 } = opt;
    const edge = opt.edge ?? shade(m, 0.8);
    const under = opt.under ?? shade(m, 0.5);
    const slope = (y1 - y0) / (d / 2);
    const run = d / 2 + eave;
    const n = bend > 0 ? [6, 4, 2][this.lod] : 1;
    // 由屋脊往簷口：t 0～1
    const prof = (t: number): V2 => {
      const q = t * run;
      const y = y1 - slope * q;
      return [q, y - bend * Math.sin(Math.PI * t) + tip * t ** 4];
    };
    for (const s of [1, -1]) {
      for (let i = 0; i < n; i++) {
        const [t0, t1] = [i / n, (i + 1) / n];
        const [q0, h0] = prof(t0);
        const [q1, h1] = prof(t1);
        const [v0, v1] = [-(t1 * run * Math.hypot(1, slope)), -(t0 * run * Math.hypot(1, slope))];
        // 山牆側的翹起
        const [xa, xb] = [x - w / 2 - side, x + w / 2 + side];
        const A: V3 = [s > 0 ? xa : xb, h1 + thick, z + s * q1];
        const B: V3 = [s > 0 ? xb : xa, h1 + thick, z + s * q1];
        const C: V3 = [B[0], h0 + thick, z + s * q0];
        const D: V3 = [A[0], h0 + thick, z + s * q0];
        this.quad(A, B, C, D, m, [0, v0, xb - xa, v1]);
        const dn = (p: V3): V3 => [p[0], p[1] - thick, p[2]];
        if (this.lod < 2) this.quad(dn(B), dn(A), dn(D), dn(C), under);
        if (this.lod === 2) continue;
        this.quad(dn(A), A, D, dn(D), edge);
        this.quad(B, dn(B), dn(C), C, edge);
        if (i === n - 1) this.quad(dn(A), dn(B), B, A, edge);
      }
    }
    if (opt.ridge && this.lod < 2) this.bar([x - w / 2 - side, y1 + thick + 0.06, z], [x + w / 2 + side, y1 + thick + 0.06, z], 0.3, 0.26, opt.ridge, this.lod === 0);
    if (opt.wall) {
      // 山牆三角形
      for (const s of [1, -1]) {
        const X = x + (s * w) / 2;
        const a: V3 = [X, y0, z + (s * d) / 2];
        const b: V3 = [X, y0, z - (s * d) / 2];
        this.gableEnd(a, b, [X, y1, z], opt.wall, bend, prof, d);
      }
    }
  }

  private gableEnd(a: V3, b: V3, top: V3, m: Skin, bend: number, prof: (t: number) => V2, d: number): void {
    const n = unit(cross(sub(b, a), sub(top, a)));
    const base = this.mesh.pos.length / 3;
    const pts: Array<[V3, number]> = [[a, 0], [b, d]];
    const steps = bend > 0 ? [0.72, 0.4] : [];
    const zc = top[2];
    const dir = Math.sign(b[2] - a[2]);
    for (const t of steps) {
      const [q, h] = prof(t);
      if (q < d / 2) pts.push([[a[0], h, zc + dir * q], d / 2 + q]);
    }
    pts.push([top, d / 2]);
    for (const t of [...steps].reverse()) {
      const [q, h] = prof(t);
      if (q < d / 2) pts.push([[a[0], h, zc - dir * q], d / 2 - q]);
    }
    for (const [p, u] of pts) this.vertex(p, n, u, p[1], m);
    const k = steps.length ? pts.length : 3;
    const apex = pts.findIndex((p) => p[0] === top);
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      if (i === apex || j === apex) continue;
      this.mesh.index.push(base + i, base + j, base + apex);
    }
  }

  /**
   * 四坡屋頂：屋脊長 ridge（沿 x），0＝方錐頂。bend＝坡面下凹深度，lift＝四個翼角上翹高度。
   */
  hip(x: number, z: number, w: number, d: number, y0: number, y1: number, ridge: number, m: Skin, opt: { eave?: number; thick?: number; under?: Skin; edge?: Skin; bend?: number; lift?: number; cap?: Skin } = {}): void {
    const { eave = 0.4, thick = 0.16, bend = 0, lift = 0 } = opt;
    const edge = opt.edge ?? shade(m, 0.8);
    const under = opt.under ?? shade(m, 0.5);
    const slope = (y1 - y0) / (d / 2);
    const drop = bend > 0 ? 0 : slope * eave;
    const [hw, hd] = [w / 2 + eave, d / 2 + eave];
    const curved = bend > 0 || lift > 0;
    const nv = curved ? [5, 3, 1][this.lod] : 1;
    const nu = curved ? [8, 4, 2][this.lod] : 1;
    const corners: V2[] = [[-hw, hd], [hw, hd], [hw, -hd], [-hw, -hd]];
    const tops: V2[] = [[-ridge / 2, 0], [ridge / 2, 0], [ridge / 2, 0], [-ridge / 2, 0]];
    for (let k = 0; k < 4; k++) {
      const [c0, c1, t0, t1] = [corners[k], corners[(k + 1) % 4], tops[k], tops[(k + 1) % 4]];
      const wide = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
      const p = (i: number, j: number): [V3, number, number] => {
        const [u, v] = [i / nu, j / nv];
        const ex = c0[0] + (c1[0] - c0[0]) * u;
        const ez = c0[1] + (c1[1] - c0[1]) * u;
        const rx = t0[0] + (t1[0] - t0[0]) * u;
        const rz = t0[1] + (t1[1] - t0[1]) * u;
        const corner = Math.abs(u * 2 - 1);
        const y = y0 - drop + (y1 - y0 + drop) * v - bend * Math.sin(Math.PI * v) * (1 - 0.25 * v) + lift * corner ** 3 * (1 - v) ** 3;
        const out = lift * 0.35 * corner ** 3 * (1 - v) ** 2;
        const l = Math.hypot(ex, ez) || 1;
        const X = ex + (rx - ex) * v + (ex / l) * out;
        const Z = ez + (rz - ez) * v + (ez / l) * out;
        return [[x + X, y + thick, z + Z], (u - 0.5) * wide * (1 - v) + (u - 0.5) * Math.hypot(t1[0] - t0[0], t1[1] - t0[1]) * v, v * Math.hypot(hd, y1 - y0)];
      };
      this.grid(nu, nv, p, m);
      const dn = (q: V3): V3 => [q[0], q[1] - thick, q[2]];
      for (let i = 0; i < nu && this.lod < 2; i++) {
        const [a, b] = [p(i, 0)[0], p(i + 1, 0)[0]];
        this.quad(dn(a), dn(b), b, a, edge);
      }
      if (this.lod < 2) this.quad(dn(p(nu, 0)[0]), dn(p(0, 0)[0]), [x + c0[0] * 0.62, y0 + (y1 - y0) * 0.12, z + c0[1] * 0.62], [x + c1[0] * 0.62, y0 + (y1 - y0) * 0.12, z + c1[1] * 0.62], under);
    }
    if (opt.cap && this.lod < 2) {
      if (ridge > 0.2) this.bar([x - ridge / 2 - 0.15, y1 + thick + 0.08, z], [x + ridge / 2 + 0.15, y1 + thick + 0.08, z], 0.34, 0.32, opt.cap, true);
      if (this.lod === 0) {
        corners.forEach((c, k) => {
          const e = lift;
          const [mx, mz] = [(c[0] * 1.02 + tops[k][0]) / 2, (c[1] * 1.02 + tops[k][1]) / 2];
          const my = y0 - drop + (y1 - y0 + drop) * 0.5 - bend * 0.87 + lift * 0.12;
          const a: V3 = [x + tops[k][0], y1 + thick, z + tops[k][1]];
          const b: V3 = [x + mx, my + thick + 0.04, z + mz];
          const l = Math.hypot(c[0], c[1]);
          const f: V3 = [x + c[0] + (c[0] / l) * lift * 0.35, y0 - drop + e + thick + 0.04, z + c[1] + (c[1] / l) * lift * 0.35];
          this.bar(a, b, 0.22, 0.2, opt.cap!);
          this.bar(b, f, 0.22, 0.2, opt.cap!, true);
        });
      }
    }
  }

  /** 曲面格網：p(i, j) 傳回 [位置, u, v]；i 由左到右、j 由下到上 */
  grid(nu: number, nv: number, p: (i: number, j: number) => [V3, number, number], m: Skin, smooth = true): void {
    const at: Array<[V3, number, number]> = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) at.push(p(i, j));
    const w = nu + 1;
    const nor: Array<[number, number, number]> = at.map(() => [0, 0, 0]);
    const faces: Array<[number, number, number]> = [];
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const [a, b, c, d] = [j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i];
        for (const t of [[a, b, c], [a, c, d]] as Array<[number, number, number]>) {
          const n = cross(sub(at[t[1]][0], at[t[0]][0]), sub(at[t[2]][0], at[t[0]][0]));
          if (len(n) < 1e-7) continue;
          faces.push(t);
          for (const q of t) for (let k = 0; k < 3; k++) nor[q][k] += n[k];
        }
      }
    }
    if (smooth) {
      const base = this.mesh.pos.length / 3;
      at.forEach(([q, u, v], i) => this.vertex(q, unit(nor[i]), u, v, m));
      for (const t of faces) this.mesh.index.push(base + t[0], base + t[1], base + t[2]);
    } else {
      for (const t of faces) {
        const n = unit(cross(sub(at[t[1]][0], at[t[0]][0]), sub(at[t[2]][0], at[t[0]][0])));
        const base = this.mesh.pos.length / 3;
        for (const q of t) this.vertex(at[q][0], n, at[q][1], at[q][2], m);
        this.mesh.index.push(base, base + 1, base + 2);
      }
    }
  }

  /** 旋轉體：profile 為 [半徑, 高度]，由下往上；hard＝不平滑（多角形塔身）；from／to 為起迄角度（度，0＝正面） */
  lathe(x: number, z: number, profile: readonly V2[], n: number, m: Skin | ((i: number) => Skin), opt: { hard?: boolean; from?: number; to?: number; turn?: number; flute?: number } = {}): void {
    if (typeof m !== 'function') profile = thin(profile, [0, 0.05, 0.3][this.lod]);
    const full = opt.to === undefined;
    const [a0, a1] = [((opt.from ?? 0) + (opt.turn ?? 0)) * (Math.PI / 180), ((opt.to ?? 360) + (opt.turn ?? 0)) * (Math.PI / 180)];
    const rad = Math.max(...profile.map((p) => p[0]));
    const dir = (k: number): V2 => {
      const a = a0 + ((a1 - a0) * (full ? k % n : k)) / n;
      return [Math.sin(a), Math.cos(a)];
    };
    let v = profile[0][1];
    for (let i = 0; i + 1 < profile.length; i++) {
      const [[r0, y0], [r1, y1]] = [profile[i], profile[i + 1]];
      const l = Math.hypot(r1 - r0, y1 - y0);
      if (l < 1e-6) continue;
      const g = typeof m === 'function' ? m(i) : m;
      const nr = (y1 - y0) / l;
      const ny = -(r1 - r0) / l;
      const slope = (j: number): V2 => {
        if (j < 0 || j + 1 >= profile.length) return [nr, ny];
        const [[a, b], [c, d]] = [profile[j], profile[j + 1]];
        const q = Math.hypot(c - a, d - b) || 1;
        return [(d - b) / q, -(c - a) / q];
      };
      // 與上下兩段的夾角小於約 50 度時平滑
      const mix = (j: number): V2 => {
        const o = slope(j);
        return o[0] * nr + o[1] * ny > 0.64 ? [(o[0] + nr) / 2, (o[1] + ny) / 2] : [nr, ny];
      };
      const [n0, n1] = [mix(i - 1), mix(i + 1)];
      const w = rad * (a1 - a0);
      if (opt.hard) {
        for (let k = 0; k < n; k++) {
          const [p, q] = [dir(k), dir(k + 1)];
          const c = Math.cos((a1 - a0) / n / 2);
          const f = [(p[0] + q[0]) / 2 / c, (p[1] + q[1]) / 2 / c];
          const nn = unit([f[0] * nr, ny, f[1] * nr]);
          const b = this.vertex([x + p[0] * r0, y0, z + p[1] * r0], nn, (k / n) * w, v, g);
          this.vertex([x + q[0] * r0, y0, z + q[1] * r0], nn, ((k + 1) / n) * w, v, g);
          this.vertex([x + q[0] * r1, y1, z + q[1] * r1], nn, ((k + 1) / n) * w, v + l, g);
          this.vertex([x + p[0] * r1, y1, z + p[1] * r1], nn, (k / n) * w, v + l, g);
          if (r0 > 1e-4) this.mesh.index.push(b, b + 1, b + 2);
          if (r1 > 1e-4) this.mesh.index.push(b, b + 2, b + 3);
        }
      } else {
        const base = this.mesh.pos.length / 3;
        for (let k = 0; k <= n; k++) {
          const [s, c] = dir(k);
          for (const [r, y, nn, vv] of [[r0, y0, n0, v], [r1, y1, n1, v + l]] as Array<[number, number, V2, number]>) this.vertex([x + s * r, y, z + c * r], unit([s * nn[0], nn[1], c * nn[0]]), (k / n) * w, vv, g);
        }
        for (let k = 0; k < n; k++) {
          const b = base + k * 2;
          if (r0 > 1e-4) this.mesh.index.push(b, b + 2, b + 3);
          if (r1 > 1e-4) this.mesh.index.push(b, b + 3, b + 1);
        }
      }
      v += l;
    }
  }

  /** 圓盤（朝上或朝下） */
  disc(x: number, z: number, y: number, r: number, n: number, m: Skin, up = true): void {
    const base = this.mesh.pos.length / 3;
    const k = up ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.vertex([x + Math.sin(a) * r, y, z + Math.cos(a) * r], [0, k, 0], Math.sin(a) * r, Math.cos(a) * r, m);
    }
    for (let i = 1; i + 1 < n; i++) this.mesh.index.push(...(up ? [base, base + i, base + i + 1] : [base, base + i + 1, base + i]));
  }

  /** 凸多邊形平台：外牆與頂面；ring 為 [x, z]，由上往下看逆時針或順時針皆可 */
  prism(ring: readonly V2[], y0: number, y1: number, m: Skin, top: Skin | null = m, batter = 0): void {
    let area = 0;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      area += p[0] * q[1] - q[0] * p[1];
    });
    // 牆的外側＝(p1−p0) × 上：x 右、z 前時，外環需為由上往下看的逆時針（面積為負）
    const r = area > 0 ? [...ring].reverse() : [...ring];
    const c: V2 = [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
    const rad = Math.max(...r.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
    const hi = r.map(([x, z]): V2 => [c[0] + (x - c[0]) * (1 - batter / rad), c[1] + (z - c[1]) * (1 - batter / rad)]);
    let u = 0;
    r.forEach((p, i) => {
      const j = (i + 1) % r.length;
      const l = Math.hypot(r[j][0] - p[0], r[j][1] - p[1]);
      this.quad([p[0], y0, p[1]], [r[j][0], y0, r[j][1]], [hi[j][0], y1, hi[j][1]], [hi[i][0], y1, hi[i][1]], m, [u, y0, u + l, y1]);
      u += l;
    });
    if (!top) return;
    const base = this.mesh.pos.length / 3;
    for (const [x, z] of hi) this.vertex([x, y1, z], [0, 1, 0], x, z, top);
    for (const t of ShapeUtils.triangulateShape(hi.map(([x, z]) => new Vector2(x, -z)), [])) this.mesh.index.push(base + t[0], base + t[1], base + t[2]);
  }

  /** 階梯：由 z0（高處）往 z1（低處），寬 w */
  stairs(x: number, w: number, z0: number, z1: number, yTop: number, yBottom: number, m: Skin): void {
    const n = Math.max(1, Math.round((yTop - yBottom) / [0.18, 0.45, 1.2][this.lod]));
    const s = Math.sign(z1 - z0);
    const [dz, dy] = [(z1 - z0) / n, (yTop - yBottom) / n];
    for (let i = 0; i < n; i++) {
      const [za, zb, y] = [z0 + dz * i, z0 + dz * (i + 1), yTop - dy * (i + 1) + dy * 0];
      const t = y;
      const [l, r] = s > 0 ? [x - w / 2, x + w / 2] : [x + w / 2, x - w / 2];
      this.quad([l, t, zb], [r, t, zb], [r, t, za], [l, t, za], m);
      this.quad([l, t, za], [r, t, za], [r, t + dy, za], [l, t + dy, za], shade(m, 0.86));
      for (const e of [-1, 1]) {
        const X = x + (e * w) / 2;
        const f: [V3, V3, V3, V3] = [[X, yBottom, za], [X, yBottom, zb], [X, t, zb], [X, t, za]];
        if (e * s > 0) this.quad(f[1], f[0], f[3], f[2], m);
        else this.quad(f[0], f[1], f[2], f[3], m);
      }
    }
  }

  /** 欄杆：立柱、扶手與中欄 */
  rail(pts: readonly V3[], h: number, m: Skin, step = 1.6, w = 0.07): void {
    if (this.lod === 2) return;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      const up = (v: V3, y: number): V3 => [v[0], v[1] + y, v[2]];
      this.bar(up(p, h), up(q, h), w * 1.3, w, m);
      if (this.lod) continue;
      this.bar(up(p, h * 0.52), up(q, h * 0.52), w * 0.7, w * 0.7, m);
      const n = Math.max(1, Math.round(len(sub(q, p)) / step));
      for (let k = i ? 1 : 0; k <= n; k++) {
        const t = k / n;
        const b: V3 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
        this.bar(b, up(b, h), w, w, m);
      }
    }
  }
}

/** 簡化旋轉體的輪廓線：去掉偏離量小於容許值的中間點 */
function thin(line: readonly V2[], tol: number): readonly V2[] {
  if (!tol || line.length < 3) return line;
  const [a, b] = [line[0], line[line.length - 1]];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
  let far = 0;
  let at = 0;
  for (let i = 1; i + 1 < line.length; i++) {
    const d = Math.abs((b[0] - a[0]) * (a[1] - line[i][1]) - (a[0] - line[i][0]) * (b[1] - a[1])) / l;
    if (d > far) [far, at] = [d, i];
  }
  if (far < tol) return [a, b];
  return [...thin(line.slice(0, at + 1), tol).slice(0, -1), ...thin(line.slice(at), tol)];
}

const shade = (m: Skin, k: number): Skin => ({ ...m, shade: m.shade * k });

/** 玻璃窗：frame＝窗框色、panes＝分格樣式 */
export const glass = (frame: number, panes = 0, glow = 1): Skin => skin(M.glass, frame, { param: panes, glow });

/** 一排開口：在牆長 l 內均分 n 個，中心可整體平移 */
export function spread(n: number, l: number, o: Omit<Opening, 'u'>, margin = 0): Opening[] {
  const s = (l - margin * 2) / n;
  return Array.from({ length: n }, (_, i) => ({ ...o, u: margin + s * (i + 0.5) }));
}
