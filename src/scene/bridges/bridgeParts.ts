import type { AxisPoint, GreatBridge } from '../../sim/greatBridges';
import type { GlowPoint } from '../port/glowPoints';
import glyphData from './glyphs.json';
import { SURF, chamfer, place, surf, type Frame, type Solid, type Surf, type V3 } from './solid';

/** 三座大橋共用的零件：斷面、欄杆、單柱墩、樁帽與字牌 */

export type Lod = 0 | 1 | 2;

/** 一條鋼索：上下兩端與半徑；glow＝夜間打光（上端、下端）、tone 0 白、1 米黃 */
export interface Strand {
  top: V3;
  foot: V3;
  r: number;
  glow: readonly [number, number];
  tone: number;
}

export interface BuildCtx {
  bridge: GreatBridge;
  lod: Lod;
  solid: Solid;
  /** 橋面高程（兩端已依畫面上的地面修正） */
  level: (s: number) => number;
  /** 地形高度（海床為負） */
  ground: (x: number, z: number) => number;
}

export interface BridgeModel {
  bridge: GreatBridge;
  /** 分段界線（里程），含兩端 */
  cuts: readonly number[];
  /** 夜間投光的顏色循環（線性色）；只有一個時不變化 */
  lamps: ReadonlyArray<readonly [number, number, number]>;
  /** 一段的建置步驟；分幀執行 */
  build: (ctx: BuildCtx, s0: number, s1: number) => Array<() => void>;
  strands: (level: (s: number) => number) => Strand[];
  /** 航空障礙燈等光點 */
  lights: (level: (s: number) => number) => GlowPoint[];
}

export type Station = { s: number; f: AxisPoint };

export function stations(b: GreatBridge, from: number, to: number, step: number): Station[] {
  const n = Math.max(1, Math.ceil((to - from) / step - 1e-6));
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = from + ((to - from) * i) / n;
    return { s, f: b.at(s) };
  });
}

/** 右半邊的斷面（由下往上、往中央）鏡射成整個斷面；bottom 為 null 時底部不封閉 */
export function mirror(right: ReadonlyArray<readonly [number, number]>): Array<readonly [number, number]> {
  return [...right, ...right.slice().reverse().map(([u, h]) => [-u, h] as const)];
}
export function mirrorEdges(right: ReadonlyArray<Surf | null>, top: Surf | null, bottom: Surf | null): Array<Surf | null> {
  return [...right, top, ...right.slice().reverse(), bottom];
}

/** 沿橋的扁條：在橫向位置 u(s)、高度 y0～y1（相對橋面），朝外一面；用於燈帶與遠處的欄杆 */
export function strip(ctx: BuildCtx, st: readonly Station[], u: (s: number) => number, y0: number, y1: number, m: Surf): void {
  const { solid, level } = ctx;
  solid.sweep(st, (s) => [[u(s), level(s) + y0], [u(s), level(s) + y1]], [m]);
  solid.sweep(st, (s) => [[-u(s), level(s) + y1], [-u(s), level(s) + y0]], [m]);
}

/** 兩側欄杆：立柱與橫桿；heights 為橫桿高度（相對橋面），base 為立柱底 */
export function railing(ctx: BuildCtx, from: number, to: number, u: (s: number) => number, base: number, heights: readonly number[], spacing: number, m: Surf): void {
  const { solid, level, bridge } = ctx;
  const st = stations(bridge, from, to, 12);
  for (const h of heights) {
    const [w, t] = h === heights[heights.length - 1] ? [0.055, 0.04] : [0.03, 0.025];
    for (const sg of [1, -1]) {
      const ring = (s: number): Array<readonly [number, number]> => {
        const c = u(s) * sg;
        const y = level(s) + h + solid.lift(s, c);
        return [[c - w, y - t], [c + w, y - t], [c + w, y + t], [c - w, y + t]];
      };
      solid.sweep(st, ring, [m, m, m, m]);
    }
  }
  const top = heights[heights.length - 1];
  const n = Math.max(1, Math.round((to - from) / spacing));
  for (let i = 0; i < n; i++) {
    const s = from + ((to - from) * (i + 0.5)) / n;
    const f = bridge.at(s);
    for (const sg of [1, -1]) {
      const y = level(s) + solid.lift(s, u(s) * sg);
      solid.box(f, 0, u(s) * sg, y + base, y + top, 0.05, 0.035, m);
    }
  }
}

/** 墩底高度：水中到海床以下（最深只做到水下 9 m），陸上埋入 4 m */
export const footOf = (ctx: BuildCtx, f: Frame): number => Math.max(-9, ctx.ground(f.x, f.z) - 4);

/** 樁帽：八角形，水中頂面在 top，陸上埋在地面以下不畫 */
export function pileCap(ctx: BuildCtx, f: Frame, ha: number, hb: number, top: number, thick: number): void {
  if (ctx.ground(f.x, f.z) > top - 0.6) return;
  const cut = Math.min(ha, hb) * 0.32;
  const rings = [
    { y: top - thick, at: chamfer(ha, hb, cut) },
    { y: top - 0.25, at: chamfer(ha, hb, cut) },
    { y: top, at: chamfer(ha - 0.25, hb - 0.25, cut) },
  ];
  ctx.solid.loft(f, ctx.lod === 2 ? [rings[0], rings[2]] : rings, surf(SURF.concrete, 0.95, 0, 0), { top: true });
}

/** 矩形單柱墩（切角），頂部向橫向外擴成帽梁；top 為支承墊以下的高度 */
export function wallPier(ctx: BuildCtx, f: Frame, top: number, ha: number, hb: number, flare: number, glow = 0): void {
  const { solid, lod } = ctx;
  const foot = footOf(ctx, f);
  const cap = Math.min(4.2, (top - Math.max(0, foot)) * 0.4);
  const m = surf(SURF.concrete, 0.96, 0, 128 + 40);
  const c = lod === 2 ? 0.02 : 0.45;
  const shine = glow > 0 ? (y: number) => glow * Math.max(0, 1 - (top - y) / 14) : undefined;
  const rings = [
    { y: foot, at: chamfer(ha, hb, c) },
    ...(glow > 0 && lod < 2 ? [{ y: Math.max(foot + 1, top - 14), at: chamfer(ha, hb, c) }] : []),
    { y: top - cap, at: chamfer(ha, hb, c) },
    ...(lod === 0 ? [{ y: top - cap * 0.45, at: chamfer(ha, hb + flare * 0.4, c) }] : []),
    { y: top, at: chamfer(ha, hb + flare, c) },
  ];
  solid.loft(f, rings, m, { top: true, glow: shine });
  // 支承墊
  if (lod === 0) for (const sg of [1, -1]) solid.box(f, 0, sg * (hb + flare) * 0.62, top, top + 0.55, Math.min(0.7, ha * 0.6), 0.75, surf(SURF.steel, 1, 0, 3));
}

const GLYPHS = glyphData.glyphs as Record<string, { v: number[]; t: number[] }>;

/** 一個字：center 為中心，right、up 為字面的水平與垂直方向，size 為高度 */
export function glyph(solid: Solid, ch: string, center: V3, right: V3, up: V3, size: number, m: Surf): void {
  const g = GLYPHS[ch];
  if (!g) return;
  const n: V3 = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
  const base = solid.pos.length / 3;
  for (let i = 0; i < g.v.length; i += 2) {
    const [x, y] = [g.v[i] * size, g.v[i + 1] * size];
    solid.vertex([center[0] + right[0] * x + up[0] * y, center[1] + right[1] * x + up[1] * y, center[2] + right[2] * x + up[2] * y], n, x, y, m);
  }
  for (const i of g.t) solid.index.push(base + i);
}

/** 沿橋方向 a、橫向 b、向上 h 的單位向量（世界座標） */
export const axes = (f: Frame): { along: V3; right: V3 } => ({ along: [f.dx, 0, f.dz], right: [-f.dz, 0, f.dx] });

/** 橋名牌：立在橋台外側的石座，字朝向進橋的車輛 */
export function nameStone(ctx: BuildCtx, s: number, b: number, name: string, toward: 1 | -1): void {
  const { bridge, solid, lod } = ctx;
  const f = bridge.at(s);
  const [x, , z] = place(f, 0, b, 0);
  const y = Math.max(ctx.ground(x, z), 0);
  const half = name.length * 0.95;
  solid.box(f, 0, b, y - 2, y + 0.7, 1.1, half + 0.7, surf(SURF.concrete, 0.9, 0.2, 0));
  solid.box(f, 0, b, y + 0.7, y + 3.4, 0.45, half, surf(SURF.tower, 0.95, 0.75, 0));
  if (lod > 0) return;
  // 面向 −along 的字，閱讀方向為右側；另一面相反
  for (const sg of [toward, -toward] as const) {
    const { along, right } = axes(f);
    const r: V3 = [right[0] * -sg, 0, right[2] * -sg];
    [...name].forEach((ch, i) => {
      const o = (i - (name.length - 1) / 2) * 1.7;
      const c = place(f, 0, b, y + 2.05);
      glyph(solid, ch, [c[0] + along[0] * 0.47 * sg + r[0] * o, c[1], c[2] + along[2] * 0.47 * sg + r[2] * o], r, [0, 1, 0], 1.45, surf(SURF.letter, 1, 1, 1));
    });
  }
}

/** 折線內插：pts 為 [t, 值] 由小到大，段內以平滑曲線相接 */
export function curve(pts: ReadonlyArray<readonly [number, number]>, t: number): number {
  let i = 0;
  while (i < pts.length - 2 && t > pts[i + 1][0]) i++;
  const slope = (k: number): number => {
    const [a, b] = [pts[Math.max(0, k - 1)], pts[Math.min(pts.length - 1, k + 1)]];
    return (b[1] - a[1]) / (b[0] - a[0]);
  };
  const [t0, v0] = pts[i];
  const [t1, v1] = pts[i + 1];
  const w = t1 - t0;
  const x = Math.max(0, Math.min(1, (t - t0) / w));
  const [x2, x3] = [x * x, x * x * x];
  return (2 * x3 - 3 * x2 + 1) * v0 + (x3 - 2 * x2 + x) * w * slope(i) + (3 * x2 - 2 * x3) * v1 + (x3 - x2) * w * slope(i + 1);
}

/** 區間 [a, b] 與 [s0, s1] 的交集；沒有時為 null */
export const overlap = (a: number, b: number, s0: number, s1: number): [number, number] | null => (Math.max(a, s0) < Math.min(b, s1) - 0.01 ? [Math.max(a, s0), Math.min(b, s1)] : null);
