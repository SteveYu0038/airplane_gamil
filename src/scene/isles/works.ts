import { ShapeUtils, Vector2 } from 'three';
import type { IsleTheme, P2 } from '../../sim/isles/sites';
import type { Build, Opening, V2, V3 } from './kit/build';
import { M, shaded, skin, type Skin } from './kit/skins';
import type { Finish, Work } from './plan/town';

/**
 * 聚落的平台、橋、圍牆、樹籬與基座：由配置（plan/）畫成幾何，與建築共用材質，
 * 每 250 m 一格當成一個零件放進同一個批次，不增加繪製呼叫。
 */
export const WORKS_CELL_M = 250;

const BASE: Readonly<Record<Finish, Skin>> = {
  white: skin(M.plaster, 0xf0ede4),
  rubble: skin(M.rubble, 0xa1957f),
  brick: skin(M.brick, 0x8e5844),
  ashlar: skin(M.ashlar, 0xb0a48c),
  adobe: skin(M.adobe, 0xcda878),
  timber: skin(M.timber, 0x6b4a34),
  plank: skin(M.plank, 0x8a7357),
  cobble: skin(M.cobble, 0xa0978a),
  klinker: skin(M.cobble, 0x96705c, { param: 2 }),
  sand: skin(M.adobe, 0xcdb48c),
  laterite: skin(M.adobe, 0xb07a52),
  hedge: skin(M.leaf, 0x4b6a34),
  lawn: skin(M.turf, 0x6b8a42),
  water: skin(M.water, 0x2c5058),
  soil: skin(M.adobe, 0x80644a),
};
const BY_THEME: Partial<Record<IsleTheme, Partial<Record<Finish, Skin>>>> = {
  JP: { timber: skin(M.timber, 0x9a3f2a), ashlar: skin(M.ashlar, 0x99968c), plank: skin(M.plank, 0x6f5a45) },
  NO: { plank: skin(M.plank, 0x8f8878) },
  GR: { cobble: skin(M.cobble, 0xcfc6b4), ashlar: skin(M.ashlar, 0xbfb29a) },
  SEA: { ashlar: skin(M.ashlar, 0xc4b594), plank: skin(M.plank, 0x7c5f45) },
  ME: { ashlar: skin(M.ashlar, 0xc6aa7e), rubble: skin(M.adobe, 0xbf9a6b) },
  SP: { plank: skin(M.plank, 0x9c8a70) },
};

export const finish = (theme: IsleTheme, f: Finish): Skin => BY_THEME[theme]?.[f] ?? BASE[f];

type Ground = (x: number, z: number) => number;
type Strip = Extract<Work, { kind: 'wall' | 'hedge' | 'fence' }>;
type Slab = Extract<Work, { kind: 'slab' }>;
type Deck = Extract<Work, { kind: 'deck' }>;

/** 折線切成不長於 step 的小段 */
function dense(pts: readonly P2[], step: number): P2[] {
  const out: P2[] = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** 折線兩側平移 d 後的點 */
function sides(pts: readonly P2[], d: number): [P2[], P2[]] {
  const l: P2[] = [];
  const r: P2[] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const k = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [nx, nz] = [-((b[1] - a[1]) / k) * d, ((b[0] - a[0]) / k) * d];
    r.push([p[0] + nx, p[1] + nz]);
    l.push([p[0] - nx, p[1] - nz]);
  });
  return [l, r];
}

/** 沿線的實體：左右側面、頂面與兩端；y(i) 傳回該點的底與頂 */
function extrude(b: Build, pts: readonly P2[], w: number, y: (p: P2, i: number) => V2, side: Skin, top: Skin): void {
  const [l, r] = sides(pts, w / 2);
  let u = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a0, a1] = y(pts[i], i);
    const [b0, b1] = y(pts[i + 1], i + 1);
    const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const v = (p: P2, h: number): V3 => [p[0], h, p[1]];
    // 行進方向右側（由上往下看）與左側
    b.quad(v(r[i], a0), v(r[i + 1], b0), v(r[i + 1], b1), v(r[i], a1), side, [u, 0, u + d, a1 - a0]);
    b.quad(v(l[i + 1], b0), v(l[i], a0), v(l[i], a1), v(l[i + 1], b1), side, [u + d, 0, u, a1 - a0]);
    b.quad(v(r[i], a1), v(r[i + 1], b1), v(l[i + 1], b1), v(l[i], a1), top, [u, 0, u + d, w]);
    u += d;
  }
  if (b.lod === 2) return;
  for (const [i, s] of [[0, 1], [pts.length - 1, -1]] as const) {
    const [h0, h1] = y(pts[i], i);
    const [p, q] = s > 0 ? [l[i], r[i]] : [r[i], l[i]];
    b.quad([p[0], h0, p[1]], [q[0], h0, q[1]], [q[0], h1, q[1]], [p[0], h1, p[1]], side);
  }
}

/** 水平多邊形，朝上 */
function flat(b: Build, pts: readonly P2[], y: number, m: Skin): void {
  const ring = pts.map((p) => new Vector2(p[0], p[1]));
  const base = b.mesh.pos.length / 3;
  for (const p of pts) b.vertex([p[0], y, p[1]], [0, 1, 0], p[0], p[1], m);
  const cw = ShapeUtils.isClockWise(ring);
  for (const [i, j, k] of ShapeUtils.triangulateShape(cw ? [...ring].reverse() : ring, [])) {
    const at = (q: number) => base + (cw ? pts.length - 1 - q : q);
    // three 的平面座標 y 向上、這裡 z 向南，逆時針要反過來才朝上
    b.mesh.index.push(at(i), at(k), at(j));
  }
}

const STEP = [6, 12, 25];

function drawWall(b: Build, w: Strip, ground: Ground, m: Skin): void {
  // 院落的矮籬在一公里外不到一個像素
  if (b.lod === 2 && w.h < 2 && w.pts.length <= 4) return;
  const pts = dense(w.pts, STEP[b.lod]);
  const top = (p: P2): number => w.top ?? ground(p[0], p[1]) + w.h;
  extrude(b, pts, w.w, (p) => [ground(p[0], p[1]) - 0.8, top(p)], m, w.kind === 'hedge' ? m : shaded(m, 1));
  if (!w.crenel || b.lod === 2) return;
  // 雉堞：外緣較高、內緣較矮
  const line = dense(w.pts, w.h > 5 ? 2.6 : 1.8);
  const [l, r] = sides(line, w.w / 2 - 0.3);
  const [mw, mh, md] = w.h > 5 ? [1.5, 1.15, 0.55] : [0.9, 0.5, 0.45];
  for (let i = 0; i + 1 < line.length; i++) {
    const d = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    const deg = (Math.atan2(-(line[i + 1][1] - line[i][1]), line[i + 1][0] - line[i][0]) * 180) / Math.PI;
    for (const e of b.lod === 0 && w.h > 5 ? [l, r] : [w.w > 1 ? r : line]) {
      const [x, z] = [(e[i][0] + e[i + 1][0]) / 2, (e[i][1] + e[i + 1][1]) / 2];
      b.at(x, top(line[i]), z, deg, () => b.box(0, 0, Math.min(mw, d * 0.62), md, -0.05, mh, m));
    }
  }
}

function drawFence(b: Build, w: Strip, ground: Ground, m: Skin): void {
  if (b.lod === 2) return;
  const pts = dense(w.pts, b.lod ? 8 : 2.6);
  const at = (p: P2, h: number): V3 => [p[0], ground(p[0], p[1]) + h, p[1]];
  if (b.lod === 0) for (const p of pts) b.bar(at(p, -0.4), at(p, w.h + 0.08), 0.11, 0.11, m);
  for (let i = 0; i + 1 < pts.length; i++) for (const k of b.lod ? [0.75] : [0.45, 0.9]) b.bar(at(pts[i], w.h * k), at(pts[i + 1], w.h * k), 0.06, 0.13, m);
}

function drawSlab(b: Build, w: Slab, m: Skin, side: Skin): void {
  flat(b, w.pts, w.top, m);
  // 側面朝外：先判斷繞行方向
  let area = 0;
  w.pts.forEach((p, i) => {
    const q = w.pts[(i + 1) % w.pts.length];
    area += p[0] * q[1] - q[0] * p[1];
  });
  const pts = area > 0 ? w.pts : [...w.pts].reverse();
  let u = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < 0.01) return;
    b.quad([q[0], w.bottom, q[1]], [p[0], w.bottom, p[1]], [p[0], w.top, p[1]], [q[0], w.top, q[1]], side, [u + d, w.bottom, u, w.top]);
    u += d;
    // 壓頂石
    if (b.lod < 2) {
      const [ux, uz] = [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
      const k = 0.22;
      b.bar([p[0] - uz * k, w.top + 0.02, p[1] + ux * k], [q[0] - uz * k, w.top + 0.02, q[1] + ux * k], 0.6, 0.28, shaded(finish('EU', 'ashlar'), 0.94));
    }
  });
}

function drawDeck(b: Build, w: Deck, m: Skin, theme: IsleTheme): void {
  const first = w.pts[0];
  const end = w.pts[w.pts.length - 1];
  const total = w.pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - w.pts[i][0], p[1] - w.pts[i][1]), 0);
  const straight = Math.hypot(end[0] - first[0], end[1] - first[1]) > total * 0.995;
  const stone = m.id === M.brick || m.id === M.ashlar;
  if (stone && straight) {
    drawArches(b, w, m, total);
    return;
  }
  const step = w.arch > 0.3 ? 3 : b.lod === 2 ? 40 : 14;
  const pts = dense(w.pts, step);
  let s = 0;
  const h = pts.map((p, i) => {
    if (i) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const t = s / total;
    return w.y + w.arch * 4 * t * (1 - t);
  });
  extrude(b, pts, w.w, (_, i) => [h[i] - 0.32, h[i]], shaded(m, 0.8), { ...m, param: 1 });
  const [l, r] = sides(pts, w.w / 2 - 0.12);
  // 樁柱與橫梁
  if (b.lod < 2) {
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = i ? Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) : 0;
      acc += d;
      if (i && i + 1 < pts.length && acc < (b.lod ? 11 : 5.4)) continue;
      acc = 0;
      for (const e of [l[i], r[i]]) b.bar([e[0], w.bottom, e[1]], [e[0], h[i] + (w.rail ? 0 : 0.45), e[1]], 0.3, 0.3, finish(theme, 'timber'));
    }
  }
  if (w.rail && b.lod < 2) for (const e of [l, r]) b.rail(e.map((p, i): V3 => [p[0], h[i], p[1]]), w.rail, m.id === M.timber ? m : finish(theme, 'timber'), b.lod ? 6 : 1.8, 0.1);
}

/** 石造拱橋：局部座標 x 沿橋、z 為橫向 */
function drawArches(b: Build, w: Deck, m: Skin, l: number): void {
  const [a, e] = [w.pts[0], w.pts[w.pts.length - 1]];
  const deg = (Math.atan2(-(e[1] - a[1]), e[0] - a[0]) * 180) / Math.PI;
  const y = (x: number): number => w.y + w.arch * 4 * (x / l) * (1 - x / l);
  const k = b.lod === 2 ? 4 : 10;
  const rail = Math.max(0.5, w.rail);
  const n = Math.max(1, Math.round(l / 14));
  const span = l / n;
  const open: Opening[] = Array.from({ length: n }, (_, i) => {
    const u = (i + 0.5) * span;
    const top = Math.min(y(u - span * 0.3), y(u + span * 0.3)) - 0.55;
    const arch = Math.min(top + 0.6, span * 0.36);
    return { u, w: span - 2.4, y0: -3, y1: top - arch, arch, fill: null, deep: w.w };
  });
  const curve: V2[] = Array.from({ length: k + 1 }, (_, i): V2 => [l - (l * i) / k, y(l - (l * i) / k) + rail]);
  b.at(a[0], 0, a[1], deg, () => {
    const outline: V2[] = [[0, -3], [l, -3], ...curve];
    b.facade([0, w.w / 2], [l, w.w / 2], -3, 0, m, { outline, open });
    b.facade([l, -w.w / 2], [0, -w.w / 2], -3, 0, m, { outline, open: open.map((o) => ({ ...o, deep: 0 })) });
    const deck = finish('EU', 'cobble');
    for (let i = 0; i < k; i++) {
      const [p, q] = [(l * i) / k, (l * (i + 1)) / k];
      const t = 0.34;
      const hw = w.w / 2;
      b.quad([p, y(p), hw - t], [q, y(q), hw - t], [q, y(q), t - hw], [p, y(p), t - hw], deck);
      for (const s of [1, -1]) {
        const [z0, z1] = [s * hw, s * (hw - t)];
        // 欄牆頂面與內側
        const top: [V3, V3, V3, V3] = [[p, y(p) + rail, Math.max(z0, z1)], [q, y(q) + rail, Math.max(z0, z1)], [q, y(q) + rail, Math.min(z0, z1)], [p, y(p) + rail, Math.min(z0, z1)]];
        b.quad(...top, m);
        if (b.lod === 2) continue;
        if (s > 0) b.quad([q, y(q), z1], [p, y(p), z1], [p, y(p) + rail, z1], [q, y(q) + rail, z1], m);
        else b.quad([p, y(p), z1], [q, y(q), z1], [q, y(q) + rail, z1], [p, y(p) + rail, z1], m);
      }
    }
  });
}

export function drawWork(b: Build, w: Work, ground: Ground, theme: IsleTheme): void {
  const m = finish(theme, w.skin);
  switch (w.kind) {
    case 'wall':
    case 'hedge':
      return drawWall(b, w, ground, m);
    case 'fence':
      return drawFence(b, w, ground, m);
    case 'slab':
      return drawSlab(b, w, m, finish(theme, w.side));
    case 'patch':
      return flat(b, w.pts, w.y, m);
    case 'deck':
      return drawDeck(b, w, m, theme);
    case 'plinth':
      return b.at(w.x, 0, w.z, (w.yaw * 180) / Math.PI, () => b.box(0, 0, w.w, w.d, w.bottom, w.top, m));
  }
}

/** 工程物件所屬分格：以第一點（或中心）決定 */
export function workCell(w: Work): string {
  const p: P2 = 'pts' in w ? w.pts[w.kind === 'slab' ? 0 : w.pts.length >> 1] : [w.x, w.z];
  return `${Math.floor(p[0] / WORKS_CELL_M)}_${Math.floor(p[1] / WORKS_CELL_M)}`;
}
