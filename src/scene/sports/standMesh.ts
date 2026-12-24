import { face, fineOf, frameOf, wall, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { SportFlag, type SportItem } from './sportsData';
import { SportPart as P, litSeed } from './sportsParts';

/**
 * 看台與體育館（純函式）。看台依內緣與外緣的斷面產生：前緣矮牆、一層或兩層座席、後方立面與主看台的懸臂屋頂。
 * 層數、屋頂與高度依深度推估，不代表實際場館。
 */
const FOUNDATION_M = 1.2;
/** 前緣矮牆的高度（m） */
const FRONT_M = 1.1;
/** 看台高於此值時分成兩層 */
const TWO_TIER_M = 10;

interface Sect {
  /** 內緣與外緣（相對於分格原點） */
  f: [number, number];
  b: [number, number];
  /** 沿看台的累計長度 */
  u: number;
  depth: number;
  top: number;
  roof: boolean;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 四邊形帶：兩端各有起點與終點；uv 以累計長度與指定的 v 為準 */
function strip(s: YardSink, part: number, seed: number, p0: P3, q0: P3, p1: P3, q1: P3, u0: number, u1: number, v0: number, v1: number, dim: readonly [number, number]): void {
  face(s, part, seed, [p1, p0, q0, q1], [u1, v0, u0, v0, u0, v1, u1, v1], dim);
}

function sectionsOf(it: SportItem, ox: number, oz: number): Sect[] {
  const a = it.path!;
  const n = a.length / 5;
  const [cx, cz] = [it.x - ox, it.z - oz];
  const out: Sect[] = [];
  let u = 0;
  const depths = Array.from({ length: n }, (_, i) => Math.hypot(a[i * 5 + 2] - a[i * 5], a[i * 5 + 3] - a[i * 5 + 1]));
  const deep = [...depths].sort((p, q) => p - q)[Math.floor(n * 0.8)];
  for (let i = 0; i < n; i++) {
    const [fx, fz, bx, bz, roof] = a.subarray(i * 5, i * 5 + 5);
    if (i) u += Math.hypot(fx + bx - a[i * 5 - 5] - a[i * 5 - 3], fz + bz - a[i * 5 - 4] - a[i * 5 - 2]) / 2;
    // 深度取相鄰三段的平均，頂緣才不會忽高忽低
    const near = [-1, 0, 1].map((k) => depths[it.style ? (i + k + n) % n : Math.min(n - 1, Math.max(0, i + k))]);
    const top = mix(2.4, it.h, Math.min(1, (near[0] + near[1] + near[2]) / 3 / deep));
    out.push({ f: [fx + cx, fz + cz], b: [bx + cx, bz + cz], u, depth: depths[i], top, roof: roof > 0 });
  }
  if (it.style) out.push({ ...out[0], u: u + Math.hypot(out[0].f[0] - out[n - 1].f[0], out[0].f[1] - out[n - 1].f[1]) });
  return out;
}

export function emitStand(s: YardSink, it: SportItem, ox: number, oz: number): void {
  const fine = fineOf(s);
  const q = sectionsOf(it, ox, oz);
  const seed = litSeed(it.seed, (it.flags & SportFlag.lit) > 0);
  const foot = it.y - it.low! - FOUNDATION_M;
  const total = q[q.length - 1].u;
  /** 斷面上的點：t 由內緣 0 到外緣 1（可超出），y 為離場地的高度 */
  const at = (c: Sect, t: number, y: number): P3 => [mix(c.f[0], c.b[0], t), it.y + y, mix(c.f[1], c.b[1], t)];
  const two = it.h > TWO_TIER_M;
  // 座席斜面：(起點 t, 起點高, 終點 t, 終點高)；最後一段為頂層走道
  const tiers = (c: Sect): Array<[number, number, number, number]> =>
    two
      ? [[0, FRONT_M, 0.46, Math.max(FRONT_M + 0.4, c.top * 0.40)], [0.54, Math.max(FRONT_M + 1, c.top * 0.40 + 2.6), 0.92, Math.max(FRONT_M + 1.6, c.top)]]
      : [[0, FRONT_M, 0.88, Math.max(FRONT_M + 0.6, c.top)]];
  for (let i = 0; i + 1 < q.length; i++) {
    const [c, d] = [q[i], q[i + 1]];
    const [tc, td] = [tiers(c), tiers(d)];
    // 前緣矮牆
    strip(s, P.parapet, seed, at(c, 0, -it.low! - FOUNDATION_M), at(c, 0, FRONT_M), at(d, 0, -it.low! - FOUNDATION_M), at(d, 0, FRONT_M), c.u, d.u, 0, FRONT_M, [total, FRONT_M]);
    tc.forEach(([t0, y0, t1, y1], k) => {
      const [, e0, , e1] = td[k];
      const slope = Math.hypot((t1 - t0) * c.depth, y1 - y0);
      strip(s, P.seats, seed, at(c, t0, y0), at(c, t1, y1), at(d, t0, e0), at(d, t1, e1), c.u, d.u, 0, slope, [total, slope]);
      const last = k === tc.length - 1;
      const [n1, ny, ne] = last ? [1, y1, e1] : [tc[k + 1][0], y1, e1];
      // 走道與上層的立面
      strip(s, P.concrete, seed, at(c, t1, y1), at(c, n1, ny), at(d, t1, e1), at(d, n1, ne), c.u, d.u, 0, (n1 - t1) * c.depth, [total, c.depth]);
      if (!last) strip(s, P.inner, seed, at(c, n1, ny), at(c, n1, tc[k + 1][1]), at(d, n1, ne), at(d, n1, td[k + 1][1]), c.u, d.u, 0, tc[k + 1][1] - ny, [total, tc[k + 1][1] - ny]);
    });
    // 後方立面：高過頂層走道，作為欄牆
    const [h0, h1] = [tc[tc.length - 1][3] + 1.1, td[td.length - 1][3] + 1.1];
    face(s, P.facade, seed, [[c.b[0], foot, c.b[1]], [d.b[0], foot, d.b[1]], [d.b[0], it.y + h1, d.b[1]], [c.b[0], it.y + h0, c.b[1]]], [c.u, foot - it.y, d.u, foot - it.y, d.u, h1, c.u, h0], [total, h0]);
    strip(s, P.concrete, seed, at(c, 1, h0 - 1.1), at(c, 1, h0), at(d, 1, h1 - 1.1), at(d, 1, h1), c.u, d.u, 0, 1.1, [total, 1.1]);
    if (c.roof && d.roof) {
      // 懸臂屋頂：後高前低，前緣挑出到座席前段
      const [r0, r1] = [h0 + 3.4, h1 + 3.4];
      const [front, back, dip, thick] = [0.2, 1.06, 1.3, 0.45];
      strip(s, P.canopy, seed, at(c, front, r0 + dip), at(c, back, r0), at(d, front, r1 + dip), at(d, back, r1), c.u, d.u, 0, c.depth, [total, c.depth]);
      strip(s, P.canopyUnder, seed, at(d, front, r1 + dip - thick), at(d, back, r1 - thick), at(c, front, r0 + dip - thick), at(c, back, r0 - thick), d.u, c.u, 0, c.depth, [total, c.depth]);
      strip(s, P.lamp, seed, at(c, front, r0 + dip - thick), at(c, front, r0 + dip), at(d, front, r1 + dip - thick), at(d, front, r1 + dip), c.u, d.u, 0, thick, [total, thick]);
      face(s, P.white, seed, [at(c, back, r0 - thick), at(d, back, r1 - thick), at(d, back, r1), at(c, back, r0)], [c.u, 0, d.u, 0, d.u, thick, c.u, thick], [total, thick]);
      if (i % 2 === 0) {
        // 後排立柱與屋頂上方的懸臂梁
        blade(s, seed, at(c, 0.98, h0 - 1), at(c, 1.02, h0 - 1), at(c, 1.02, r0 + 1.5), at(c, 0.98, r0 + 1.5), it, c);
        blade(fine, seed, at(c, 0.98, r0 + 0.1), at(c, 1.02, r0 + 1.5), at(c, front, r0 + dip + 0.35), at(c, front, r0 + dip), it, c);
      }
    }
  }
  // 兩端的側牆；屋頂的側邊
  const ends = it.style ? [] : [q[0], q[q.length - 1]];
  ends.forEach((c, k) => {
    const pts: Array<[number, number]> = [[1, -it.low! - FOUNDATION_M], [0, -it.low! - FOUNDATION_M]];
    for (const [t0, y0, t1, y1] of tiers(c)) pts.push([t0, y0], [t1, y1]);
    pts.push([1, tiers(c).at(-1)![3] + 1.1]);
    // 剖面不是凸多邊形：由外緣底部的扇形展開仍在剖面內
    const list = pts.map(([t, y]) => at(c, t, y));
    const uv = pts.flatMap(([t, y]) => [t * c.depth, y]);
    if (k === 0) {
      list.reverse();
      const pairs = pts.flatMap((_, i) => [uv[(pts.length - 1 - i) * 2], uv[(pts.length - 1 - i) * 2 + 1]]);
      const tail = list.pop()!;
      face(s, P.concrete, seed, [tail, ...list], [...pairs.slice(-2), ...pairs.slice(0, -2)], [c.depth, c.top]);
    } else face(s, P.concrete, seed, list, uv, [c.depth, c.top]);
  });
}

/** 薄板（兩面）：立柱與懸臂梁，朝看台的切線方向微微加厚 */
function blade(s: YardSink, seed: number, a: P3, b: P3, c: P3, d: P3, it: SportItem, sec: Sect): void {
  const l = Math.hypot(sec.b[0] - sec.f[0], sec.b[1] - sec.f[1]) || 1;
  const [tx, tz] = [((sec.b[1] - sec.f[1]) / l) * 0.22, (-(sec.b[0] - sec.f[0]) / l) * 0.22];
  const move = (p: P3, k: number): P3 => [p[0] + tx * k, p[1], p[2] + tz * k];
  const uv = [0, a[1] - it.y, 1, b[1] - it.y, 1, c[1] - it.y, 0, d[1] - it.y];
  face(s, P.white, seed, [a, b, c, d].map((p) => move(p, -1)), uv, [1, 1]);
  face(s, P.white, seed, [d, c, b, a].map((p) => move(p, 1)), uv, [1, 1]);
}

/** 曲面屋頂的體育館：沿輪廓的立面與向中心隆起的屋面 */
const SHELL_RINGS = [1.035, 0.9, 0.7, 0.46, 0.22] as const;

export function emitShell(s: YardSink, it: SportItem, ox: number, oz: number): void {
  const r = it.path!;
  const n = r.length / 2;
  const [cx, cz] = [it.x - ox, it.z - oz];
  const [foot, eave] = [it.y - it.low! - FOUNDATION_M, it.y + it.h * 0.56];
  const rise = it.h * 0.44;
  let [reach, around] = [0, 0];
  const len: number[] = [0];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    reach = Math.max(reach, Math.hypot(r[i * 2], r[i * 2 + 1]));
    len.push((around += Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1])));
  }
  const height = (k: number) => eave + rise * (1 - Math.min(1, k * k));
  const at = (i: number, k: number, y: number): P3 => [cx + r[(i % n) * 2] * k, y, cz + r[(i % n) * 2 + 1] * k];
  const normal = (i: number, k: number): P3 => {
    const [x, z] = [r[(i % n) * 2], r[(i % n) * 2 + 1]];
    const l = Math.hypot(x, z) || 1;
    const m = (2 * rise * k) / l;
    const v = Math.hypot(m, 1);
    return [((x / l) * m) / v, 1 / v, ((z / l) * m) / v];
  };
  const dim: [number, number] = [around, reach];
  // 輪廓在世界座標（x 向東、z 向南）為逆時針或順時針都可能：依面積的正負決定面向
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  const flip = area < 0;
  const quad = (part: number, pts: P3[], uv: number[], nm?: P3[], size: [number, number] = dim) => {
    if (!flip) return face(s, part, it.seed, pts, uv, size, nm);
    const o = pts.map((_, i) => pts.length - 1 - i);
    face(s, part, it.seed, o.map((i) => pts[i]), o.flatMap((i) => [uv[i * 2], uv[i * 2 + 1]]), size, nm && o.map((i) => nm[i]));
  };
  for (let i = 0; i < n; i++) {
    const [u0, u1] = [len[i], len[i + 1]];
    quad(P.shellWall, [at(i + 1, 1, foot), at(i, 1, foot), at(i, 1, eave), at(i + 1, 1, eave)], [u1, foot - it.y, u0, foot - it.y, u0, eave - it.y, u1, eave - it.y], undefined, [around, eave - it.y]);
    // 簷口：出簷的下緣與屋面之間
    quad(P.white, [at(i + 1, 1, eave - 0.9), at(i, 1, eave - 0.9), at(i, SHELL_RINGS[0], eave - 0.1), at(i + 1, SHELL_RINGS[0], eave - 0.1)], [u1, 0, u0, 0, u0, 0.8, u1, 0.8]);
    SHELL_RINGS.forEach((k0, m) => {
      const [y0, k1] = [m ? height(k0) : eave - 0.1, SHELL_RINGS[m + 1] ?? 0];
      const [v0, v1] = [(1 - k0) * reach, (1 - k1) * reach];
      if (k1 > 0) quad(P.shellRoof, [at(i + 1, k0, y0), at(i, k0, y0), at(i, k1, height(k1)), at(i + 1, k1, height(k1))], [u1, v0, u0, v0, u0, v1, u1, v1], [normal(i + 1, k0), normal(i, k0), normal(i, k1), normal(i + 1, k1)]);
      else quad(P.shellRoof, [at(i + 1, k0, y0), at(i, k0, y0), [cx, height(0), cz]], [u1, v0, u0, v0, (u0 + u1) / 2, v1], [normal(i + 1, k0), normal(i, k0), [0, 1, 0]]);
    });
  }
}

/** 沿長邊的拱形屋頂、兩側牆與山牆 */
export function emitVault(s: YardSink, it: SportItem, ox: number, oz: number): void {
  const f = frameOf(it, ox, oz);
  const [hw, hd] = [it.w / 2, it.d / 2];
  const rise = Math.min(it.h * 0.34, it.d * 0.2);
  const [foot, eave] = [it.y - it.low! - FOUNDATION_M, it.y + it.h - rise];
  wall(s, P.vaultWall, it.seed, f, -hw, -hd, hw, -hd, foot, eave, it.y);
  wall(s, P.vaultWall, it.seed, f, hw, hd, -hw, hd, foot, eave, it.y);
  archRoof(s, P.vaultRoof, P.vaultWall, it.seed, f, hw, hd, foot, eave, rise, 0.9, it.y);
  // 入口雨庇
  const fine = fineOf(s);
  const w = Math.min(5, hw * 0.4);
  for (const [b0, b1] of [[-hd - 2.6, -hd]]) {
    face(fine, P.canopy, it.seed, [f(-w, b1, it.y + 3.5), f(w, b1, it.y + 3.5), f(w, b0, it.y + 3.3), f(-w, b0, it.y + 3.3)], [0, 0, w * 2, 0, w * 2, 2.6, 0, 2.6], [w * 2, 2.6]);
    wall(fine, P.white, it.seed, f, -w, b0, w, b0, it.y + 2.9, it.y + 3.3, it.y);
  }
}

/** 拱形屋面與兩端山牆（end 為負時不畫山牆）；座標左右相反（mirror）時為屋面的底側，法線朝下 */
export function archRoof(s: YardSink, roof: number, end: number, seed: number, f: Frame, hw: number, hd: number, foot: number, eave: number, rise: number, over: number, ground: number, n = 8): void {
  const o = f(0, 0, 0);
  const [ea, eb] = [f(1, 0, 0), f(0, 1, 0)];
  const mirror = (ea[0] - o[0]) * (eb[2] - o[2]) - (ea[2] - o[2]) * (eb[0] - o[0]) < 0 ? -1 : 1;
  const r = (hd * hd + rise * rise) / (2 * rise);
  const t1 = Math.asin(Math.min(1, hd / r));
  const at = (k: number) => {
    const t = -t1 + (k / n) * 2 * t1;
    return { b: Math.sin(t) * r, y: eave + Math.cos(t) * r - (r - rise), t };
  };
  const normal = (t: number): P3 => {
    const p = f(0, Math.sin(t), 0);
    return [(p[0] - o[0]) * mirror, Math.cos(t) * mirror, (p[2] - o[2]) * mirror];
  };
  const [L, S, a] = [(hw + over) * 2, r * t1 * 2, hw + over];
  for (let k = 0; k < n; k++) {
    const [p, q] = [at(k), at(k + 1)];
    const [u, v] = [(k / n) * S, ((k + 1) / n) * S];
    face(s, roof, seed, [f(a, p.b, p.y), f(-a, p.b, p.y), f(-a, q.b, q.y), f(a, q.b, q.y)], [L, u, 0, u, 0, v, L, v], [L, S], [normal(p.t), normal(p.t), normal(q.t), normal(q.t)]);
  }
  if (end < 0) return;
  for (const e of [hw, -hw]) {
    const pts: Array<[number, number]> = [[hd, foot], [-hd, foot], ...Array.from({ length: n + 1 }, (_, k): [number, number] => [at(k).b, at(k).y])];
    if (e < 0) pts.reverse();
    face(s, end, seed, pts.map(([b, y]) => f(e, b, y)), pts.flatMap(([b, y]) => [e > 0 ? b + hd : hd - b, y - ground]), [hd * 2, eave - ground]);
  }
}
