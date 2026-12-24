import type { AxisPoint } from '../../sim/greatBridges';

/**
 * 橋體幾何的組件：沿橋掃掠的斷面、上下疊合的環（墩柱、橋塔）、長條與方塊。純函式，可單元測試。
 * 面的正反依「外側法線」自動決定；明暗、材質與夜間打光寫在頂點屬性，全部共用一個材質（bridgeMaterial.ts）。
 */

/** 材質編號；順序與 bridgeMaterial.ts 的著色器一致 */
export const SURF = {
  concrete: 0,
  tower: 1,
  asphalt: 2,
  paving: 3,
  steel: 4,
  rock: 5,
  led: 6,
  wall: 7,
  letter: 8,
} as const;

/** [材質, 明暗 0～1, 夜間打光 0～1, 參數 0～255]；參數的意義見 bridgeMaterial.ts */
export type Surf = readonly [number, number, number, number];
export const surf = (id: number, shade = 1, glow = 0, param = 0): Surf => [id, shade, glow, param];

export type V3 = readonly [number, number, number];

/** 局部座標：a 沿橋、b 向右、y 為海拔 */
export interface Frame {
  x: number;
  z: number;
  dx: number;
  dz: number;
}
export const place = (f: Frame, a: number, b: number, y: number): V3 => [f.x + f.dx * a - f.dz * b, y, f.z + f.dz * a + f.dx * b];

/** 左右高差在離中心線這個距離內漸變（m） */
const SPLIT_HALF_M = 0.35;

export class Solid {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly mat: number[] = [];
  readonly index: number[] = [];
  /** 橋端左右兩側相接道路高度差的一半（m）：右側抬高、左側降低，高差由中央護欄吸收，兩側路面各自保持平整 */
  split: ((s: number) => number) | null = null;

  /** 座標相對於 origin，避免單精度誤差 */
  constructor(readonly origin: V3) {}

  /** 橫向位置 u 處的高度修正 */
  lift(s: number, u: number): number {
    return this.split ? this.split(s) * Math.max(-1, Math.min(1, u / SPLIT_HALF_M)) : 0;
  }

  get triangles(): number {
    return this.index.length / 3;
  }

  vertex(p: V3, n: V3, u: number, v: number, m: Surf, glow = m[2]): number {
    this.pos.push(p[0] - this.origin[0], p[1] - this.origin[1], p[2] - this.origin[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.mat.push(m[0], Math.round(Math.max(0, Math.min(1, m[1])) * 255), Math.round(Math.max(0, Math.min(1, glow)) * 255), m[3]);
    return this.pos.length / 3 - 1;
  }

  /** 平面四邊形；四點依外側看去的逆時針順序 */
  quad(a: V3, b: V3, c: V3, d: V3, m: Surf, uv: readonly [number, number, number, number] = [0, 0, 1, 1]): void {
    const n = normal(a, b, d, c);
    const [u0, v0, u1, v1] = uv;
    const i = this.vertex(a, n, u0, v0, m);
    this.vertex(b, n, u1, v0, m);
    this.vertex(c, n, u1, v1, m);
    this.vertex(d, n, u0, v1, m);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: V3, b: V3, c: V3, m: Surf): void {
    const n = normal(a, b, c, c);
    const i = this.vertex(a, n, 0, 0, m);
    this.vertex(b, n, 1, 0, m);
    this.vertex(c, n, 0, 1, m);
    this.index.push(i, i + 1, i + 2);
  }

  /** 方塊：中心 (a, b)、底 y0、頂 y1，半長 ha（沿橋）、半寬 hb；bottom＝要不要底面 */
  box(f: Frame, a: number, b: number, y0: number, y1: number, ha: number, hb: number, m: Surf, bottom = false, top: Surf = m): void {
    const p = (sa: number, sb: number, y: number) => place(f, a + ha * sa, b + hb * sb, y);
    const h = y1 - y0;
    this.quad(p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1), m, [0, 0, ha * 2, h]);
    this.quad(p(1, -1, y0), p(-1, -1, y0), p(-1, -1, y1), p(1, -1, y1), m, [0, 0, ha * 2, h]);
    this.quad(p(1, 1, y0), p(1, -1, y0), p(1, -1, y1), p(1, 1, y1), m, [0, 0, hb * 2, h]);
    this.quad(p(-1, -1, y0), p(-1, 1, y0), p(-1, 1, y1), p(-1, -1, y1), m, [0, 0, hb * 2, h]);
    this.quad(p(-1, 1, y1), p(1, 1, y1), p(1, -1, y1), p(-1, -1, y1), top, [0, 0, ha * 2, hb * 2]);
    if (bottom) this.quad(p(-1, -1, y0), p(1, -1, y0), p(1, 1, y0), p(-1, 1, y0), m, [0, 0, ha * 2, hb * 2]);
  }

  /** 兩點之間的長條（矩形斷面，w 寬、h 高）；不含兩端 */
  bar(p: V3, q: V3, w: number, h: number, m: Surf): void {
    const d = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
    const side = unit(Math.abs(d[1]) > 0.98 ? [0, 0, 1] : [d[2], 0, -d[0]]);
    const up = cross(side, d);
    const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const at = (o: V3, s: number, t: number): V3 => [o[0] + side[0] * w * 0.5 * s + up[0] * h * 0.5 * t, o[1] + side[1] * w * 0.5 * s + up[1] * h * 0.5 * t, o[2] + side[2] * w * 0.5 * s + up[2] * h * 0.5 * t];
    const ring: ReadonlyArray<readonly [number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [s0, t0] = ring[k];
      const [s1, t1] = ring[(k + 1) % 4];
      this.outward([at(p, s0, t0), at(q, s0, t0), at(q, s1, t1), at(p, s1, t1)], [side[0] * (s0 + s1) + up[0] * (t0 + t1), side[1] * (s0 + s1) + up[1] * (t0 + t1), side[2] * (s0 + s1) + up[2] * (t0 + t1)], m, [0, 0, len, k % 2 ? h : w]);
    }
  }

  /** 四邊形，朝向 out 的一面為正面 */
  outward(q: readonly [V3, V3, V3, V3], out: V3, m: Surf, uv?: readonly [number, number, number, number]): void {
    const n = normal(q[0], q[1], q[3], q[2]);
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) this.quad(q[0], q[1], q[2], q[3], m, uv);
    else this.quad(q[3], q[2], q[1], q[0], m, uv && [uv[0], uv[3], uv[2], uv[1]]);
  }

  /**
   * 沿橋掃掠：section 傳回斷面上各點 [橫向位置, 高度（海拔）]，順著行進方向看去為逆時針（外側在行走方向的右邊）。
   * edges 為各邊的材質（少一個時最後一點不接回第一點；null 的邊不畫）；vAt 指定該邊起點與終點的 v 座標，未指定時為沿斷面的長度。
   */
  sweep(
    stations: ReadonlyArray<{ s: number; f: AxisPoint }>,
    section: (s: number) => ReadonlyArray<readonly [number, number]>,
    edges: ReadonlyArray<Surf | null>,
    opt: { v?: ReadonlyArray<readonly [number, number] | undefined>; cap?: boolean } = {}
  ): void {
    const secs = stations.map(({ s }) => (this.split ? section(s).map(([u, h]) => [u, h + this.lift(s, u)] as const) : section(s)));
    const n = secs[0].length;
    for (let k = 0; k < edges.length; k++) {
      const m = edges[k];
      if (!m) continue;
      const q = (k + 1) % n;
      let prev = -1;
      for (let i = 0; i < stations.length; i++) {
        const { s, f } = stations[i];
        const [p0, p1] = [secs[i][k], secs[i][q]];
        const [eu, eh] = [p1[0] - p0[0], p1[1] - p0[1]];
        const l = Math.hypot(eu, eh) || 1;
        // 沿橋方向的高度變化也計入法線（變斷面梁底、縱坡）
        const j = Math.min(stations.length - 1, i + 1);
        const o = Math.max(0, j - 1);
        const ds = stations[j].s - stations[o].s || 1;
        const rise = (secs[j][k][1] + secs[j][q][1] - secs[o][k][1] - secs[o][q][1]) / (2 * ds);
        const [nu, nh] = [eh / l, -eu / l];
        const nl = Math.hypot(1, rise * nh);
        const nor: V3 = [(-f.dz * nu - f.dx * rise * nh) / nl, nh / nl, (f.dx * nu - f.dz * rise * nh) / nl];
        // 鋪面以離橋中心線的距離為 v，其餘沿斷面量
        const v = opt.v?.[k] ?? (m[0] === SURF.asphalt || m[0] === SURF.paving ? [p0[0], p1[0]] : [0, l]);
        const a = this.vertex(place(f, 0, p0[0], p0[1]), nor, s, v[0], m);
        this.vertex(place(f, 0, p1[0], p1[1]), nor, s, v[1], m);
        if (prev >= 0) this.index.push(prev, a, a + 1, prev, a + 1, prev + 1);
        prev = a;
      }
    }
    if (opt.cap) {
      for (const i of [0, stations.length - 1]) {
        const { f } = stations[i];
        const m = edges.find((e) => e) ?? surf(0);
        const sg = i === 0 ? -1 : 1;
        const c = secs[i];
        const base = this.pos.length / 3;
        for (const [u, h] of c) this.vertex(place(f, 0, u, h), [f.dx * sg, 0, f.dz * sg], u, h, m);
        for (const [x, y, z] of triangulate(c)) this.index.push(...(sg < 0 ? [base + x, base + y, base + z] : [base + x, base + z, base + y]));
      }
    }
  }

  /**
   * 疊合的環：rings 由下往上，每環為 [沿橋, 橫向] 的點（由上往下看時，自沿橋方向轉向右側為順序），各環點數相同。
   * smooth 為 true 時側面採平滑法線；glow 依高度給夜間打光。
   */
  loft(f: Frame, rings: ReadonlyArray<{ y: number; at: ReadonlyArray<readonly [number, number]> }>, m: Surf, opt: { smooth?: boolean; top?: boolean; bottom?: boolean; glow?: (y: number) => number } = {}): void {
    const n = rings[0].at.length;
    const p = rings.map((r) => r.at.map(([a, b]) => place(f, a, b, r.y)));
    const glow = (y: number) => opt.glow?.(y) ?? m[2];
    const face = (i: number, k: number): V3 => {
      const q = (k + 1) % n;
      return normal(p[i][k], p[i + 1][k], p[i][q], p[i + 1][q]);
    };
    let around = 0;
    for (let k = 0; k < n; k++) {
      const q = (k + 1) % n;
      const wide = Math.max(...rings.map((r) => Math.hypot(r.at[q][0] - r.at[k][0], r.at[q][1] - r.at[k][1])));
      let prev = -1;
      for (let i = 0; i < rings.length; i++) {
        const norAt = (c: number): V3 => {
          const sum = [0, 0, 0];
          for (const r of [i - 1, i]) {
            if (r < 0 || r >= rings.length - 1) continue;
            for (const g of opt.smooth ? [(c + n - 1) % n, c] : [k]) {
              const v = face(r, g);
              sum[0] += v[0];
              sum[1] += v[1];
              sum[2] += v[2];
            }
          }
          return unit(sum as unknown as V3);
        };
        const { y } = rings[i];
        const a = this.vertex(p[i][k], norAt(k), around, y, m, glow(y));
        this.vertex(p[i][q], norAt(q), around + wide, y, m, glow(y));
        if (prev >= 0) this.index.push(prev, a, a + 1, prev, a + 1, prev + 1);
        prev = a;
      }
      around += wide;
    }
    for (const [on, i, up] of [[opt.bottom, 0, -1], [opt.top, rings.length - 1, 1]] as const) {
      if (!on) continue;
      const base = this.pos.length / 3;
      rings[i].at.forEach(([a, b], k) => this.vertex(p[i][k], [0, up, 0], a, b, m, glow(rings[i].y)));
      for (const [x, y, z] of triangulate(rings[i].at)) this.index.push(...(up < 0 ? [base + x, base + y, base + z] : [base + x, base + z, base + y]));
    }
  }
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** 四邊形 a-b-c-d 的法線（以兩條對角線計算，兩點重合時仍正確）；參數順序為 a、b、d、c */
const normal = (a: V3, b: V3, d: V3, c: V3): V3 => {
  const n = cross([c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]);
  if (Math.hypot(n[0], n[1], n[2]) > 1e-9) return unit(n);
  return unit(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]));
};

/** 簡單多邊形的耳切三角化；回傳逆時針（以 [x, y] 平面計）的頂點編號 */
export function triangulate(poly: ReadonlyArray<readonly [number, number]>): Array<[number, number, number]> {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const id = poly.map((_, i) => i);
  if (area < 0) id.reverse();
  const turn = (a: number, b: number, c: number) => (poly[b][0] - poly[a][0]) * (poly[c][1] - poly[a][1]) - (poly[b][1] - poly[a][1]) * (poly[c][0] - poly[a][0]);
  const out: Array<[number, number, number]> = [];
  let guard = poly.length * poly.length;
  while (id.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < id.length; i++) {
      const [a, b, c] = [id[(i + id.length - 1) % id.length], id[i], id[(i + 1) % id.length]];
      if (turn(a, b, c) <= 1e-12) continue;
      if (id.some((q) => q !== a && q !== b && q !== c && turn(a, b, q) >= -1e-12 && turn(b, c, q) >= -1e-12 && turn(c, a, q) >= -1e-12)) continue;
      out.push([a, b, c]);
      id.splice(i, 1);
      cut = true;
      break;
    }
    // 重複點造成的退化角：直接去掉
    if (!cut) id.splice(1, 1);
  }
  if (id.length === 3) out.push([id[0], id[1], id[2]]);
  return out;
}

/** 正多邊形或橢圓的環 */
export const ellipse = (n: number, ra: number, rb: number, a = 0, b = 0, turn = 0): Array<[number, number]> =>
  Array.from({ length: n }, (_, k) => {
    const t = ((k + turn) / n) * Math.PI * 2;
    return [a + Math.cos(t) * ra, b + Math.sin(t) * rb];
  });

/** 切角矩形（八邊形）：半長 ha、半寬 hb、切角 c */
export const chamfer = (ha: number, hb: number, c: number, a = 0, b = 0): Array<[number, number]> => {
  const k = Math.min(c, ha * 0.98, hb * 0.98);
  return [[ha, -hb + k], [ha, hb - k], [ha - k, hb], [-ha + k, hb], [-ha, hb - k], [-ha, -hb + k], [-ha + k, -hb], [ha - k, -hb]].map(([p, q]) => [a + p, b + q]);
};
