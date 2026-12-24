import * as THREE from 'three';
import { YardKind, type YardItem } from './yardData';

/**
 * 港區設施的立體結構（純函式，可單元測試）。每種設施都是少量平面，立面細節（浪板、捲門、窗、貨櫃瓦楞）由著色器計算。
 * 屋脊高度、女兒牆、油槽旋梯與貨櫃尺寸依一般常見形式設定，不是實測值。
 */

/** 部位代碼，與 yardMaterial.ts 一致 */
export const YardPart = { shedWall: 0, metalRoof: 1, blockWall: 2, flatRoof: 3, tankWall: 4, tankRoof: 5, boxSide: 6, boxEnd: 7, boxTop: 8, pile: 9, concrete: 10, steel: 11, lantern: 12, gravel: 13, hallWall: 14, insulator: 15, oilTank: 16, radiator: 17, busbar: 18, siteRoad: 19, siteWall: 20, cladding: 21, frame: 22, stack: 23, stackBand: 24, stackColor: 25, stackGiraffe: 26, domeShell: 27, containment: 28, gallery: 29, duct: 30, paving: 31, reactorWall: 32, soot: 33, steelStack: 34, schoolFront: 35, schoolWall: 36, schoolEnd: 37, officeWall: 38, fabWall: 39, retailWall: 40, hallPanel: 41, greenhouse: 42, deckRoof: 43, helipad: 44 } as const;

export interface YardSink {
  pos: number[];
  normal: number[];
  /** 部位代碼、沿牆距離（m）、離地高度或沿坡距離（m）、亂數 */
  info: number[];
  /** 這面牆的全長與全高（m），供門窗配置 */
  dim: number[];
  index: number[];
  /** 近看才畫的細件（旋梯、欄杆、通風器、水塔、雨庇、防溢堤、燈桿）的索引，與 index 共用頂點 */
  fine: number[];
}

/** 高桿燈照明的影響半徑（m） */
export const FLOOD_R_M = 90;

/**
 * 高桿燈照在各頂點的照度（夜間使用），接在 out 後面：x 為暖色燈、y 為白色燈，燈正下方的水平面為 1。
 * 依距離平方與入射角遞減，不計算遮擋。from 為這項設施的第一個頂點，masts 只需包含附近的燈。
 */
export function floodLight(out: number[], s: YardSink, from: number, masts: readonly YardItem[], ox: number, oz: number): void {
  for (let i = from; i < s.pos.length / 3; i++) {
    const [px, py, pz] = [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]];
    let warm = 0;
    let white = 0;
    for (const m of masts) {
      const [dx, dy, dz] = [m.x - ox - px, m.y + MAST_H_M - py, m.z - oz - pz];
      const flat = dx * dx + dz * dz;
      if (flat > FLOOD_R_M * FLOOD_R_M) continue;
      const r2 = Math.max(16, flat + dy * dy);
      const cos = (dx * s.normal[i * 3] + dy * s.normal[i * 3 + 1] + dz * s.normal[i * 3 + 2]) / Math.sqrt(r2);
      if (cos <= 0) continue;
      const e = Math.min(2, (cos * MAST_H_M * MAST_H_M) / r2) * (1 - flat / (FLOOD_R_M * FLOOD_R_M));
      if (m.seed < WARM_MAST) warm += e;
      else white += e;
    }
    out.push(warm, white);
  }
}

export const createYardSink = (): YardSink => ({ pos: [], normal: [], info: [], dim: [], index: [], fine: [] });

/** 同一組頂點，但三角形寫入細件索引 */
export const fineOf = (s: YardSink): YardSink => ({ ...s, index: s.fine });

export type P3 = readonly [number, number, number];

/** 建物往地下延伸的深度（m） */
const FOUNDATION_M = 1.5;
/** 建物底部的高度：坡地上延伸到下坡側的地面以下 */
export const footOf = (it: YardItem): number => it.y - FOUNDATION_M - (it.low ?? 0);
/** 單跨屋架的最大跨距（m）：更寬的廠房分成並排的多跨屋頂 */
const BAY_M = 26;
/** 屋頂坡度（高／水平） */
const ROOF_SLOPE = 0.16;
export const CONTAINER = { l: 12.19, w: 2.44, h: 2.59 } as const;
export const MAST_H_M = 24;
/** 亂數小於此值的高桿燈為暖色光，其餘為白光 */
export const WARM_MAST = 0.6;

const frac = (v: number) => v - Math.floor(v);
/** 由種子與序號得到 0–1 亂數 */
export const yardRand = (seed: number, k: number) => frac(Math.sin(seed * 917.13 + k * 78.233 + 1.7) * 43758.5453);

/** 局部座標：a 沿長邊、b 沿寬邊、y 為海拔 */
export type Frame = (a: number, b: number, y: number) => P3;

export function frameOf(it: YardItem, ox: number, oz: number): Frame {
  const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
  return (a, b, y) => [it.x - ox + a * c - b * s, y, it.z - oz + a * s + b * c];
}

/** 多邊形面：頂點由外側看為逆時針；uv 為各頂點的沿牆距離與高度 */
export function face(s: YardSink, part: number, seed: number, pts: readonly P3[], uv: readonly number[], dim: readonly [number, number], normal?: readonly P3[]): void {
  const [a, b] = pts;
  const c = pts[pts.length - 1];
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: [number, number, number] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(...n) || 1;
  const base = s.pos.length / 3;
  pts.forEach((p, i) => {
    s.pos.push(p[0], p[1], p[2]);
    const m = normal?.[i];
    if (m) s.normal.push(m[0], m[1], m[2]);
    else s.normal.push(n[0] / l, n[1] / l, n[2] / l);
    s.info.push(part, uv[i * 2], uv[i * 2 + 1], seed);
    s.dim.push(dim[0], dim[1]);
  });
  for (let i = 1; i < pts.length - 1; i++) s.index.push(base, base + i, base + i + 1);
}

/** 直立的牆：由 (a0,b0) 到 (a1,b1)，外側在前進方向的右手邊 */
export function wall(s: YardSink, part: number, seed: number, f: Frame, a0: number, b0: number, a1: number, b1: number, y0: number, y1: number, ground: number): void {
  const l = Math.hypot(a1 - a0, b1 - b0);
  face(s, part, seed, [f(a1, b1, y0), f(a0, b0, y0), f(a0, b0, y1), f(a1, b1, y1)], [l, y0 - ground, 0, y0 - ground, 0, y1 - ground, l, y1 - ground], [l, y1 - ground]);
}

/** 四面牆的方盒，可選頂面 */
export function box(s: YardSink, side: number, end: number, top: number, seed: number, f: Frame, a0: number, a1: number, b0: number, b1: number, y0: number, y1: number, ground = y0): void {
  wall(s, side, seed, f, a0, b0, a1, b0, y0, y1, ground);
  wall(s, end, seed, f, a1, b0, a1, b1, y0, y1, ground);
  wall(s, side, seed, f, a1, b1, a0, b1, y0, y1, ground);
  wall(s, end, seed, f, a0, b1, a0, b0, y0, y1, ground);
  if (top >= 0) face(s, top, seed, [f(a0, b1, y1), f(a1, b1, y1), f(a1, b0, y1), f(a0, b0, y1)], [0, b1 - b0, a1 - a0, b1 - b0, a1 - a0, 0, 0, 0], [a1 - a0, b1 - b0]);
}

function emitShed(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const [hw, hd, y0] = [it.w / 2, it.d / 2, footOf(it)];
  const bays = Math.max(1, Math.ceil(it.d / BAY_M));
  const span = it.d / bays;
  const rise = Math.min((span / 2) * ROOF_SLOPE, it.h * 0.3);
  const eave = it.y + it.h - rise;
  wall(s, P.shedWall, it.seed, f, -hw, -hd, hw, -hd, y0, eave, it.y);
  wall(s, P.shedWall, it.seed, f, hw, hd, -hw, hd, y0, eave, it.y);
  const over = 0.45;
  for (let i = 0; i < bays; i++) {
    const [b0, b1] = [-hd + i * span, -hd + (i + 1) * span];
    const m = (b0 + b1) / 2;
    const top = eave + rise;
    const h = eave - it.y;
    // 山牆：五邊形，兩端各一
    for (const [a, p, q] of [[hw, b0, b1], [-hw, b1, b0]] as const) {
      const [u0, um, u1] = [p + hd, m + hd, q + hd].map((v) => (a > 0 ? v : it.d - v));
      face(s, P.shedWall, it.seed, [f(a, q, y0), f(a, p, y0), f(a, p, eave), f(a, m, top), f(a, q, eave)], [u1, y0 - it.y, u0, y0 - it.y, u0, h, um, h + rise, u1, h], [it.d, h]);
    }
    const slope = Math.hypot(span / 2, rise);
    const drop = (over / (span / 2)) * rise;
    const [e0, e1] = [i === 0 ? over : 0, i === bays - 1 ? over : 0];
    const W = it.w + over * 2;
    face(s, P.metalRoof, it.seed, [f(hw + over, b0 - e0, eave - (e0 ? drop : 0)), f(-hw - over, b0 - e0, eave - (e0 ? drop : 0)), f(-hw - over, m, top), f(hw + over, m, top)], [W, slope, 0, slope, 0, 0, W, 0], [W, slope]);
    face(s, P.metalRoof, it.seed, [f(-hw - over, b1 + e1, eave - (e1 ? drop : 0)), f(hw + over, b1 + e1, eave - (e1 ? drop : 0)), f(hw + over, m, top), f(-hw - over, m, top)], [0, slope, W, slope, W, 0, 0, 0], [W, slope]);
    // 屋脊通風器
    if (it.w * span > 160 && yardRand(it.seed, 3) < 0.7) box(fineOf(s), P.steel, P.steel, P.metalRoof, it.seed, (a, b, y) => f(a, b + m, y), -hw * 0.82, hw * 0.82, -0.55, 0.55, top - 0.15, top + 0.7);
  }
  // 卸貨月台上方的雨庇
  if (it.w > 16 && it.h > 5 && yardRand(it.seed, 4) < 0.6) {
    const side = yardRand(it.seed, 5) < 0.5 ? 1 : -1;
    const [l, y, d] = [hw * 0.72, it.y + Math.min(4.2, it.h * 0.55), 2.6];
    const [p, q] = [side * hd, side * (hd + d)];
    const pts: P3[] = [f(-l, q, y - 0.35), f(l, q, y - 0.35), f(l, p, y), f(-l, p, y)];
    face(fineOf(s), P.metalRoof, it.seed, side > 0 ? pts : [...pts].reverse(), [0, 0, l * 2, 0, l * 2, d, 0, d], [l * 2, d]);
  }
}

export function emitBlock(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  box(s, P.blockWall, P.blockWall, -1, it.seed, f, -hw, hw, -hd, hd, footOf(it), top + 0.8, it.y);
  face(s, P.flatRoof, it.seed, [f(-hw, hd, top), f(hw, hd, top), f(hw, -hd, top), f(-hw, -hd, top)], [0, it.d, it.w, it.d, it.w, 0, 0, 0], [it.w, it.d]);
  if (it.w > 5 && it.d > 4.5) {
    // 樓梯間與水塔
    const [a, b] = [(yardRand(it.seed, 1) - 0.5) * (it.w - 4), (yardRand(it.seed, 2) - 0.5) * (it.d - 3.6)];
    box(s, P.concrete, P.concrete, P.flatRoof, it.seed, f, a - 1.5, a + 1.5, b - 1.3, b + 1.3, top - 0.1, top + 2.5);
    const ta = a > 0 ? a - 2.8 : a + 2.8;
    cylinder(fineOf(s), P.steel, P.steel, it.seed, f, ta, b, 0.65, top + 0.5, top + 2.1, 8, 0.15);
  }
}

/** 圓柱與錐形頂；sin／cos 法線平滑 */
function cylinder(s: YardSink, side: number, roof: number, seed: number, f: Frame, a: number, b: number, r: number, y0: number, y1: number, n: number, cone: number, ground = y0): void {
  const o = f(0, 0, 0);
  const dir = (k: number): P3 => {
    const t = (k / n) * Math.PI * 2;
    const p = f(Math.cos(t), Math.sin(t), 0);
    return [p[0] - o[0], 0, p[2] - o[2]];
  };
  const at = (k: number, rr: number, y: number): P3 => {
    const t = (k / n) * Math.PI * 2;
    return f(a + Math.cos(t) * rr, b + Math.sin(t) * rr, y);
  };
  const arc = (Math.PI * 2 * r) / n;
  const c = f(a, b, y1 + cone);
  const up = cone / r;
  for (let k = 0; k < n; k++) {
    const [d0, d1] = [dir(k), dir(k + 1)];
    face(s, side, seed, [at(k + 1, r, y0), at(k, r, y0), at(k, r, y1), at(k + 1, r, y1)], [arc * (k + 1), y0 - ground, arc * k, y0 - ground, arc * k, y1 - ground, arc * (k + 1), y1 - ground], [arc * n, y1 - ground], [d1, d0, d0, d1]);
    const tilt = (d: P3): P3 => {
      const l = Math.hypot(1, up);
      return [(d[0] * up) / l, 1 / l, (d[2] * up) / l];
    };
    face(s, roof, seed, [at(k + 1, r, y1), at(k, r, y1), c], [arc * (k + 1), r, arc * k, r, arc * (k + 0.5), 0], [arc * n, r], [tilt(d1), tilt(d0), tilt(d0)]);
  }
}

function emitTank(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const r = it.w / 2;
  const top = it.y + it.h;
  const silo = it.kind === YardKind.silo;
  cylinder(s, P.tankWall, P.tankRoof, it.seed, f, 0, 0, r, footOf(it), top, r > 6 ? 32 : r > 3 ? 22 : 14, silo ? r * 0.45 : r * 0.09, it.y);
  if (silo || r < 3) return;
  const d = fineOf(s);
  // 沿罐壁上升的旋梯：踏板面與外側欄杆各一條
  const n = 16;
  const turn = Math.min(Math.PI * 1.5, (it.h / 0.75) / r);
  const t0 = it.seed * Math.PI * 2;
  const at = (k: number, rr: number, dy: number): P3 => {
    const t = t0 + (k / n) * turn;
    return f(Math.cos(t) * rr, Math.sin(t) * rr, it.y + (k / n) * it.h + dy);
  };
  for (let k = 0; k < n; k++) {
    face(d, P.steel, it.seed, [at(k + 1, r, 0), at(k + 1, r + 0.8, 0), at(k, r + 0.8, 0), at(k, r, 0)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
    face(d, P.steel, it.seed, [at(k + 1, r + 0.8, 0.85), at(k, r + 0.8, 0.85), at(k, r + 0.8, 1), at(k + 1, r + 0.8, 1)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
  }
  // 罐頂欄杆
  const m = 24;
  const rail = (k: number, y: number): P3 => f(Math.cos((k / m) * Math.PI * 2) * r * 0.985, Math.sin((k / m) * Math.PI * 2) * r * 0.985, y);
  for (let k = 0; k < m; k++) face(d, P.steel, it.seed, [rail(k + 1, top + 0.92), rail(k, top + 0.92), rail(k, top + 1.05), rail(k + 1, top + 1.05)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
}

/** 貨櫃堆：長邊方向 3 列、橫向兩組各 4 排，中間為車道；每疊 1～5 層，相鄰的疊高度相近 */
export function containerStacks(it: YardItem): Array<{ a: number; b: number; tiers: number; seed: number }> {
  const out: Array<{ a: number; b: number; tiers: number; seed: number }> = [];
  const bays = Math.max(1, Math.floor(it.w / (CONTAINER.l + 0.8)));
  const rows = Math.max(1, Math.floor((it.d - 5) / 2 / (CONTAINER.w + 0.12)));
  const pitch = CONTAINER.l + 0.8;
  for (let g = 0; g < 2; g++) {
    for (let i = 0; i < bays; i++) {
      const base = yardRand(it.seed, 11 + g * 7 + i);
      if (base < 0.1) continue;
      for (let j = 0; j < rows; j++) {
        const v = yardRand(it.seed, 40 + g * 97 + i * 13 + j);
        const tiers = Math.max(0, Math.min(5, Math.round(1 + base * 3.6 + (v - 0.5) * 1.8)));
        if (!tiers) continue;
        const b = (g ? 1 : -1) * (2.5 + CONTAINER.w / 2 + j * (CONTAINER.w + 0.12));
        out.push({ a: (i - (bays - 1) / 2) * pitch, b, tiers, seed: yardRand(it.seed, 300 + g * 97 + i * 13 + j) });
      }
    }
  }
  return out;
}

function emitContainers(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const { l, w, h } = CONTAINER;
  for (const c of containerStacks(it)) {
    const [a0, a1, b0, b1] = [c.a - l / 2, c.a + l / 2, c.b - w / 2, c.b + w / 2];
    const top = it.y + c.tiers * h;
    // 地面略有坡度：最下層往下多延伸一點
    box(s, P.boxSide, P.boxEnd, -1, c.seed, f, a0, a1, b0, b1, it.y - 0.3, top, it.y);
    // 頂面記錄整疊高度，著色器才知道最上層是哪一個貨櫃
    face(s, P.boxTop, c.seed, [f(a0, b1, top), f(a1, b1, top), f(a1, b0, top), f(a0, b0, top)], [0, w, l, w, l, 0, 0, 0], [l, c.tiers * h]);
  }
}

function emitPile(s: YardSink, it: YardItem, f: Frame): void {
  const [na, nb] = [12, 8];
  const [hw, hd] = [it.w / 2, it.d / 2];
  // 長條形料堆：兩端為半圓錐，表面有卸料的起伏
  const height = (a: number, b: number): number => {
    const e = Math.max(0, Math.abs(a) - (hw - hd)) / hd;
    const r = Math.hypot(e, b / hd);
    const lump = 0.86 + 0.14 * Math.sin(a * 0.55 + it.seed * 40) + 0.07 * Math.sin(a * 1.3 + b * 0.9 + it.seed * 17);
    return Math.max(0, 1 - r) * it.h * lump;
  };
  const base = s.pos.length / 3;
  for (let j = 0; j <= nb; j++) {
    for (let i = 0; i <= na; i++) {
      const [a, b] = [(-1 + (2 * i) / na) * hw, (-1 + (2 * j) / nb) * hd];
      const h = height(a, b);
      const e = 0.4;
      const [ga, gb] = [(height(a + e, b) - height(a - e, b)) / (2 * e), (height(a, b + e) - height(a, b - e)) / (2 * e)];
      const l = Math.hypot(ga, 1, gb);
      const o = f(0, 0, 0);
      const n = f(-ga / l, -gb / l, 0);
      s.pos.push(...f(a, b, it.y - (h > 0 ? 0 : 0.4) + h));
      s.normal.push(n[0] - o[0], 1 / l, n[2] - o[2]);
      s.info.push(YardPart.pile, a, h, it.seed);
      s.dim.push(it.w, it.h);
      if (i < na && j < nb) {
        const k = base + j * (na + 1) + i;
        s.index.push(k, k + na + 1, k + 1, k + 1, k + na + 1, k + na + 2);
      }
    }
  }
}

export function emitMast(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const top = it.y + MAST_H_M;
  for (let k = 0; k < 4; k++) {
    const at = (q: number, r: number, y: number): P3 => f(Math.cos((q * Math.PI) / 2) * r, Math.sin((q * Math.PI) / 2) * r, y);
    face(s, P.steel, it.seed, [at(k + 1, 0.32, it.y), at(k, 0.32, it.y), at(k, 0.14, top), at(k + 1, 0.14, top)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
  }
  box(s, P.steel, P.steel, P.steel, it.seed, f, -1.7, 1.7, -0.5, 0.5, top - 0.1, top + 0.35);
  face(s, P.lantern, it.seed, [f(-1.7, -0.5, top - 0.12), f(1.7, -0.5, top - 0.12), f(1.7, 0.5, top - 0.12), f(-1.7, 0.5, top - 0.12)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
}

function emitBund(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const [hw, hd, t] = [it.w / 2, it.d / 2, 0.3];
  const [y0, y1] = [it.y - 0.5, it.y + it.h];
  box(s, P.concrete, P.concrete, -1, it.seed, f, -hw, hw, -hd, hd, y0, y1);
  const ring = (k: number, q: number): P3 => f([-hw, hw, hw, -hw][k % 4] + (q ? [t, -t, -t, t][k % 4] : 0), [-hd, -hd, hd, hd][k % 4] + (q ? [t, t, -t, -t][k % 4] : 0), y1);
  for (let k = 0; k < 4; k++) face(s, P.concrete, it.seed, [ring(k, 0), ring(k, 1), ring(k + 1, 1), ring(k + 1, 0)], [0, 0, 0, 0, 0, 0, 0, 0], [1, 1]);
}

function emitPolygon(s: YardSink, it: YardItem, f: Frame): void {
  const P = YardPart;
  const ring = it.ring!;
  const n = ring.length / 2;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  const metal = Math.abs(area) / 2 > 90;
  const top = it.y + it.h;
  const at = (i: number): [number, number] => [ring[(i % n) * 2], ring[(i % n) * 2 + 1]];
  for (let i = 0; i < n; i++) {
    const [p, q] = area > 0 ? [at(i), at(i + 1)] : [at(i + 1), at(i)];
    wall(s, metal ? P.shedWall : P.blockWall, it.seed, f, p[0], p[1], q[0], q[1], footOf(it), top + 0.6, it.y);
  }
  const contour = Array.from({ length: n }, (_, i) => new THREE.Vector2(...at(i)));
  const base = s.pos.length / 3;
  for (const c of contour) {
    s.pos.push(...f(c.x, c.y, top));
    s.normal.push(0, 1, 0);
    s.info.push(metal ? P.metalRoof : P.flatRoof, c.x, c.y, it.seed);
    s.dim.push(it.w, it.d);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const [a, b, c] = t.map((k) => contour[k]);
    const flip = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    s.index.push(base + t[0], base + t[flip ? 2 : 1], base + t[flip ? 1 : 2]);
  }
}

/** 依種類產生一項設施；座標相對 (ox, oz) */
export function emitYard(s: YardSink, it: YardItem, ox: number, oz: number): void {
  const f = frameOf(it, ox, oz);
  if (it.ring) emitPolygon(s, it, f);
  else if (it.kind === YardKind.shed) emitShed(s, it, f);
  else if (it.kind === YardKind.block) emitBlock(s, it, f);
  else if (it.kind === YardKind.tank || it.kind === YardKind.silo) emitTank(s, it, f);
  else if (it.kind === YardKind.containers) emitContainers(s, it, f);
  else if (it.kind === YardKind.pile) emitPile(s, it, f);
  else if (it.kind === YardKind.mast) emitMast(fineOf(s), it, f);
  else emitBund(fineOf(s), it, f);
}
