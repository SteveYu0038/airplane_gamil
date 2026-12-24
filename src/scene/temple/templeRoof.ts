import type { Frame, P3, YardSink } from '../harbor/yardMesh';
import { TemplePart } from './templeParts';

/**
 * 傳統屋頂的曲面（純函式）：屋坡上陡下緩，屋簷與正脊往兩端翹起。
 * 硬山（兩坡）、歇山（四坡加山花）、腰簷（重簷的下層）與屋脊都由這裡產生，局部座標 a 沿面寬、b 沿進深。
 */

/** 屋面上的一點：e 沿屋簷（-1～1）、v 由屋脊（0）往屋簷（1） */
type Surface = (e: number, v: number) => P3;

/** 沿屋簷的取樣位置：兩端較密，才看得出起翹 */
const ACROSS = [-1, -0.82, -0.5, 0, 0.5, 0.82, 1] as const;
const ACROSS_SMALL = [-1, -0.6, 0.6, 1] as const;

/** 屋坡斷面：0 為屋脊、1 為屋簷 */
const drop = (v: number, curve: number): number => (1 - v) ** curve;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 朝上的曲面網格，平滑法線 */
function surface(s: YardSink, part: number, seed: number, es: readonly number[], vs: readonly number[], at: Surface, length: number, slope: number): void {
  const n = es.length;
  const grid = vs.map((v) => es.map((e) => at(e, v)));
  const base = s.pos.length / 3;
  const normal = (i: number, j: number): [number, number, number] => {
    const [p, q] = [grid[j][Math.max(0, i - 1)], grid[j][Math.min(n - 1, i + 1)]];
    const [r, t] = [grid[Math.max(0, j - 1)][i], grid[Math.min(vs.length - 1, j + 1)][i]];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], t[0] - r[0], t[1] - r[1], t[2] - r[2]];
    const m: [number, number, number] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(...m);
    // 攢尖的頂點：沿屋簷方向收成一點，取下一列的法線
    if (l < 1e-6) return j < vs.length - 1 ? normal(n >> 1, j + 1) : [0, 1, 0];
    return [m[0] / l, m[1] / l, m[2] / l];
  };
  const up = normal(n >> 1, vs.length >> 1)[1] >= 0;
  vs.forEach((v, j) =>
    es.forEach((e, i) => {
      const m = normal(i, j);
      const k = up ? 1 : -1;
      s.pos.push(...grid[j][i]);
      s.normal.push(m[0] * k, m[1] * k, m[2] * k);
      s.info.push(part, ((e + 1) / 2) * length, v * slope, seed);
      s.dim.push(length, slope);
      if (i === n - 1 || j === vs.length - 1) return;
      const a = base + j * n + i;
      if (up) s.index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
      else s.index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    })
  );
}

type Node = readonly [a: number, b: number, y: number];

/** 屋脊：沿路徑的長條，高 h(t)、厚 thick；t 為 0～1 的路徑比例 */
export function bar(s: YardSink, part: number, seed: number, f: Frame, path: readonly Node[], h: (t: number) => number, thick: number): void {
  const n = path.length;
  const side = path.map((_, i) => {
    const [p, q] = [path[Math.max(0, i - 1)], path[Math.min(n - 1, i + 1)]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(-(q[1] - p[1]) / l) * (thick / 2), ((q[0] - p[0]) / l) * (thick / 2)] as const;
  });
  const o = f(0, 0, 0);
  const total = path.slice(1).reduce((l, p, i) => l + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
  const tall = Math.max(...path.map((_, i) => h(i / (n - 1))));
  for (const k of [1, -1]) {
    const base = s.pos.length / 3;
    let u = 0;
    path.forEach((p, i) => {
      if (i) u += Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]);
      const [x, z] = [p[0] + side[i][0] * k, p[1] + side[i][1] * k];
      const m = f((side[i][0] * k) / (thick / 2), (side[i][1] * k) / (thick / 2), 0);
      const y = h(i / (n - 1));
      for (const v of [0, y]) {
        s.pos.push(...f(x, z, p[2] + v));
        s.normal.push(m[0] - o[0], 0, m[2] - o[2]);
        s.info.push(part, u, v, seed);
        s.dim.push(total, tall);
      }
      if (i === n - 1) return;
      const a = base + i * 2;
      if (k > 0) s.index.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      else s.index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    });
  }
  const base = s.pos.length / 3;
  path.forEach((p, i) => {
    for (const k of [1, -1]) {
      s.pos.push(...f(p[0] + side[i][0] * k, p[1] + side[i][1] * k, p[2] + h(i / (n - 1))));
      s.normal.push(0, 1, 0);
      s.info.push(part, (i / (n - 1)) * total, tall, seed);
      s.dim.push(total, tall);
    }
    if (i < n - 1) s.index.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 3, base + i * 2 + 1);
  });
}

export interface RoofStyle {
  tile: number;
  /** 屋坡彎曲程度；1 為平直 */
  curve: number;
  /** 兩端起翹（m） */
  lift: number;
  /** 正脊的高度（m）；0 為不做屋脊 */
  ridge: number;
  /** 燕尾伸出屋面兩端的長度（m） */
  tail: number;
}

/** 正脊與兩端翹起的燕尾 */
function mainRidge(s: YardSink, seed: number, f: Frame, half: number, b: number, y: number, st: RoofStyle, small: boolean): void {
  if (st.ridge <= 0) return;
  const reach = half + st.tail;
  const es = small ? [-1, -0.7, 0, 0.7, 1] : [-1, -0.9, -0.72, -0.4, 0, 0.4, 0.72, 0.9, 1];
  const path = es.map((e): Node => {
    const a = e * reach;
    const over = Math.max(0, Math.abs(a) - half) / Math.max(0.01, st.tail);
    return [a, b, y - 0.08 + st.lift * Math.min(1, Math.abs(a) / half) ** 3 + st.tail * 0.75 * over * over];
  });
  bar(s, TemplePart.ridge, seed, f, path, (t) => st.ridge * (1 - 0.72 * Math.max(0, Math.abs(t * 2 - 1) - half / reach) * (reach / Math.max(0.01, st.tail))), 0.34);
}

/** 山牆：由屋簷高度沿屋坡斷面到屋脊；dir 為牆面朝向（沿 a 的正負） */
function gableEnd(s: YardSink, part: number, seed: number, f: Frame, a: number, b0: number, b1: number, top: (b: number) => number, foot: number, ground: number, dir: 1 | -1): void {
  const o = f(0, 0, 0);
  const n = f(dir, 0, 0);
  const steps = [0, 0.18, 0.36, 0.5, 0.64, 0.82, 1].map((t) => lerp(b0, b1, t));
  const base = s.pos.length / 3;
  for (const b of steps) {
    for (const y of [foot, Math.max(foot, top(b))]) {
      s.pos.push(...f(a, b, y));
      s.normal.push(n[0] - o[0], 0, n[2] - o[2]);
      s.info.push(part, b - b0, y - ground, seed);
      s.dim.push(b1 - b0, foot - ground);
    }
  }
  for (let i = 0; i < steps.length - 1; i++) {
    const k = base + i * 2;
    if (dir > 0) s.index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    else s.index.push(k, k + 2, k + 1, k + 2, k + 3, k + 1);
  }
}

export interface RoofBox {
  /** 牆面外緣 */
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  /** 屋簷與屋脊的海拔（m） */
  eave: number;
  ridge: number;
  /** 出簷（m） */
  over: number;
  /** 牆底海拔，供牆面圖樣計算高度 */
  ground: number;
  /** 山牆的部位 */
  wall: number;
}

/** 硬山屋頂：兩坡、兩端山牆 */
export function gableRoof(s: YardSink, fine: YardSink, seed: number, f0: Frame, r: RoofBox, st: RoofStyle): void {
  const [ma, mb] = [(r.a0 + r.a1) / 2, (r.b0 + r.b1) / 2];
  const f: Frame = (a, b, y) => f0(a + ma, b + mb, y);
  const [ha, hb] = [(r.a1 - r.a0) / 2, (r.b1 - r.b0) / 2];
  const [A, B] = [ha + Math.min(0.5, r.over * 0.55), hb + r.over];
  // 屋簷高度定義在牆面上：出簷部分再往下
  const low = r.eave - (r.ridge - r.eave) * 0.16 * (r.over / B) * 2;
  const y = (e: number, v: number) => low + (r.ridge - low) * drop(v, st.curve) + st.lift * Math.abs(e) ** 3 * (0.5 + 0.5 * (1 - v));
  const small = A < 4;
  const vs = small ? [0, 0.45, 1] : [0, 0.28, 0.62, 1];
  for (const k of [-1, 1]) surface(s, st.tile, seed, small ? ACROSS_SMALL : ACROSS, vs, (e, v) => f(e * A, k * v * B, y(e, v)), A * 2, Math.hypot(B, r.ridge - low));
  const e0 = ha / A;
  for (const k of [-1, 1] as const) gableEnd(s, r.wall, seed, f, k * ha, -hb, hb, (b) => y(e0, Math.abs(b) / B) - 0.03, r.eave - 0.02, r.ground, k);
  mainRidge(s, seed, f, A, 0, r.ridge, st, small);
  if (st.ridge > 0 && !small) for (const i of [-1, 1]) for (const k of [-1, 1]) bar(fine, TemplePart.ridge, seed, f, [0, 0.33, 0.66, 0.97].map((v): Node => [i * (A - 0.16), k * v * B, y(1, v) - 0.05]), () => st.ridge * 0.42, 0.26);
}

/** 歇山屋頂：下半為四坡，上半為兩坡與山花；half 尺寸含出簷 */
export function hipRoof(s: YardSink, fine: YardSink, seed: number, f: Frame, A: number, B: number, eave: number, ridge: number, st: RoofStyle, gable: number): void {
  const inset = Math.min(A * 0.42, B * 0.62);
  const G = A - inset;
  const v0 = 0.5;
  const Y = (v: number) => eave + (ridge - eave) * drop(v, st.curve);
  const W = (v: number) => (v <= v0 ? G : lerp(G, A, (v - v0) / (1 - v0)));
  const corner = (e: number, v: number) => st.lift * Math.abs(e) ** 4 * Math.max(0, (v - v0) / (1 - v0)) ** 1.5;
  const crest = (e: number, v: number) => st.lift * 0.7 * Math.abs(e) ** 3 * Math.max(0, 1 - v / v0);
  const small = A < 4;
  const es = small ? ACROSS_SMALL : ACROSS;
  const vs = small ? [0, v0, 1] : [0, 0.25, v0, 0.75, 1];
  const slope = Math.hypot(B, ridge - eave);
  for (const k of [-1, 1]) surface(s, st.tile, seed, es, vs, (e, v) => f(e * W(v), k * v * B, Y(v) + corner(e, v) + crest(e, v)), A * 2, slope);
  const ts = small ? [0, 1] : [0, 0.5, 1];
  for (const k of [-1, 1]) {
    surface(s, st.tile, seed, es, ts, (e, t) => {
      const v = lerp(v0, 1, t);
      return f(k * W(v), e * v * B, Y(v) + corner(e, v));
    }, B * 2, slope * (1 - v0));
  }
  for (const k of [-1, 1] as const) gableEnd(s, gable, seed, f, k * (G - 0.28), -v0 * B, v0 * B, (b) => Y(Math.abs(b) / B) - 0.04, Y(v0) - 0.3, Y(v0) - 2, k);
  mainRidge(s, seed, f, G, 0, ridge, { ...st, lift: st.lift * 0.7 }, small);
  if (st.ridge > 0 && !small) for (const i of [-1, 1]) for (const k of [-1, 1]) bar(fine, TemplePart.ridge, seed, f, [0.02, 0.25, v0, 0.75, 1].map((v): Node => [i * W(v), k * v * B, Y(v) + corner(1, v) + crest(1, v) - 0.05]), (t) => st.ridge * (0.45 + 0.12 * t), 0.26);
}

/** 腰簷：繞著牆身的一圈屋簷；外緣半寬 A0×B0、內緣 A1×B1 */
export function skirtRoof(s: YardSink, fine: YardSink, seed: number, f: Frame, A0: number, B0: number, y0: number, A1: number, B1: number, y1: number, st: RoofStyle): void {
  const small = A0 < 4;
  const es = small ? ACROSS_SMALL : ACROSS;
  const ts = small ? [0, 1] : [0, 0.5, 1];
  const y = (e: number, t: number) => y0 + (y1 - y0) * drop(t, 1.25) + st.lift * Math.abs(e) ** 4 * t ** 1.5;
  const slope = Math.hypot(Math.max(A0 - A1, B0 - B1), y1 - y0);
  for (const k of [-1, 1]) {
    surface(s, st.tile, seed, es, ts, (e, t) => f(e * lerp(A1, A0, t), k * lerp(B1, B0, t), y(e, t)), A0 * 2, slope);
    surface(s, st.tile, seed, es, ts, (e, t) => f(k * lerp(A1, A0, t), e * lerp(B1, B0, t), y(e, t)), B0 * 2, slope);
  }
  if (st.ridge > 0 && !small) for (const i of [-1, 1]) for (const k of [-1, 1]) bar(fine, TemplePart.ridge, seed, f, [0, 0.5, 1].map((t): Node => [i * lerp(A1, A0, t), k * lerp(B1, B0, t), y(1, t) - 0.05]), () => st.ridge * 0.42, 0.24);
}

/** 正多邊形的攢尖或腰簷：外徑 r0 高 y0、內徑 r1 高 y1 */
export function ringRoof(s: YardSink, part: number, seed: number, f: Frame, n: number, r0: number, y0: number, r1: number, y1: number, lift: number): void {
  const at = (k: number, r: number): [number, number] => [Math.cos(((k + 0.5) / n) * Math.PI * 2) * r, Math.sin(((k + 0.5) / n) * Math.PI * 2) * r];
  for (let k = 0; k < n; k++) {
    surface(s, part, seed, [-1, 0, 1], r1 > 0.05 ? [0, 1] : [0, 0.5, 1], (e, t) => {
      const r = lerp(r1, r0, t);
      const [p, q] = [at(k, r), at(k + 1, r)];
      return f(lerp(p[0], q[0], (e + 1) / 2), lerp(p[1], q[1], (e + 1) / 2), y0 + (y1 - y0) * drop(t, 1.3) + lift * Math.abs(e) ** 3 * t);
    }, 2 * r0 * Math.sin(Math.PI / n), Math.hypot(r0 - r1, y1 - y0));
  }
}
