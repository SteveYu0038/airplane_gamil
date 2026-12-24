import { spread, type Build, type Opening, type V2, type V3 } from './build';
import { DARK, door, HOUSE, IRON, LARGE, OAK, SMALL, type IsleKit } from './common';
import { M, shaded, skin, type Skin } from './skins';

/** 櫻嶼：溫泉街木造旅館、町屋、五重塔、海上門、紅拱橋與庭園小件 */
const TILE = skin(M.kawara, 0x596069);
/** 民家的屋瓦：每棟不同，燻銀、深灰、青灰或赤褐釉瓦（isleMaterial.ts 依棟的亂數選） */
const HOUSE_TILE = skin(M.kawara, 0x596069, { param: 1 });
const SHINGLE = skin(M.slate, 0x6f5a45);
const CEDAR = skin(M.plank, 0x5a4334);
const POST = skin(M.timber, 0x4a372b);
const SHIKKUI = skin(M.plaster, 0xeeeadd);
const LATTICE = skin(M.shoji, 0x4a3527, { glow: 1 });
const RED = skin(M.timber, 0xb5402b);
const BASE = skin(M.rubble, 0x9a958a);

/** 一片一片的格子門窗 */
const panes = (n: number, l: number, y0: number, y1: number, upTo = 2): Opening[] => spread(n, l, { w: l / n - 0.22, y0, y1, fill: LATTICE, deep: 0.12, upTo });
/** 一整面格子門窗：近處分片，遠處併成一片（格子數相同） */
const panel = (n: number, l: number, y0: number, y1: number): Opening[] => [...panes(n, l, y0, y1, 0), { u: l / 2, w: l - 0.3, y0, y1, fill: { ...LATTICE, param: Math.min(n * 4, 120) }, from: 1 }];

/** 腰簷：樓層間往外斜的一圈小屋頂 */
function skirt(b: Build, w: number, d: number, y: number, out: number, drop: number, m: Skin = TILE): void {
  const o: V2[] = [[-w / 2 - out, d / 2 + out], [w / 2 + out, d / 2 + out], [w / 2 + out, -d / 2 - out], [-w / 2 - out, -d / 2 - out]];
  const i: V2[] = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4;
    b.quad([o[k][0], y, o[k][1]], [o[j][0], y, o[j][1]], [i[j][0], y + drop, i[j][1]], [i[k][0], y + drop, i[k][1]], m);
    b.quad([o[k][0], y - 0.14, o[k][1]], [o[j][0], y - 0.14, o[j][1]], [o[j][0], y, o[j][1]], [o[k][0], y, o[k][1]], POST);
    if (!b.lod) b.quad([o[j][0], y - 0.14, o[j][1]], [o[k][0], y - 0.14, o[k][1]], [i[k][0], y + 0.05, i[k][1]], [i[j][0], y + 0.05, i[j][1]], shaded(POST, 0.7));
  }
}

/** 入母屋造：下段四坡、上段山牆 */
function irimoya(b: Build, w: number, d: number, y: number, rise: number, m: Skin = TILE, eave = 1.1, lift = 0.35): void {
  const k = 0.52;
  const [gw, gd] = [w - d * (1 - k) * 0.85, d * k];
  const y1 = y + rise * (1 - k) * 0.95;
  // 下段：四面梯形，角落上翹
  const n = [6, 4, 2][b.lod];
  const o: V2[] = [[-w / 2 - eave, d / 2 + eave], [w / 2 + eave, d / 2 + eave], [w / 2 + eave, -d / 2 - eave], [-w / 2 - eave, -d / 2 - eave]];
  const i: V2[] = [[-gw / 2, gd / 2], [gw / 2, gd / 2], [gw / 2, -gd / 2], [-gw / 2, -gd / 2]];
  for (let q = 0; q < 4; q++) {
    const j = (q + 1) % 4;
    const p = (a: number, v: number): V3 => {
      const u = a / n;
      const c = Math.abs(u * 2 - 1) ** 3;
      const [ox, oz] = [o[q][0] + (o[j][0] - o[q][0]) * u, o[q][1] + (o[j][1] - o[q][1]) * u];
      const [ix, iz] = [i[q][0] + (i[j][0] - i[q][0]) * u, i[q][1] + (i[j][1] - i[q][1]) * u];
      return [ox + (ix - ox) * v, y - eave * 0.28 + lift * c * (1 - v) + (y1 - y + eave * 0.28) * (0.72 * v + 0.28 * v * v), oz + (iz - oz) * v];
    };
    const L = Math.hypot(o[j][0] - o[q][0], o[j][1] - o[q][1]);
    b.grid(n, b.lod ? 1 : 2, (a, v) => [p(a, v / (b.lod ? 1 : 2)), (a / n) * L, (v / (b.lod ? 1 : 2)) * (d * 0.3)], m);
    for (let a = 0; a < n; a++) { const [s, t] = [p(a, 0), p(a + 1, 0)]; b.quad([s[0], s[1] - 0.2, s[2]], [t[0], t[1] - 0.2, t[2]], t, s, POST); }
    if (b.lod < 2) b.quad([o[j][0], y - eave * 0.28 - 0.2, o[j][1]], [o[q][0], y - eave * 0.28 - 0.2, o[q][1]], [o[q][0] * 0.8, y + 0.1, o[q][1] * 0.75], [o[j][0] * 0.8, y + 0.1, o[j][1] * 0.75], shaded(POST, 0.75));
    if (!b.lod) b.bar([o[q][0], y - eave * 0.28 + lift + 0.1, o[q][1]], [i[q][0], y1 + 0.1, i[q][1]], 0.24, 0.22, m, true);
  }
  b.gable(0, 0, gw, gd, y1, y + rise, m, { eave: 0.12, side: 0.45, thick: 0.2, edge: POST, wall: SHIKKUI, ridge: shaded(m, 0.85) });
  if (b.lod < 2) for (const s of [-1, 1]) b.box(s * (gw / 2 + 0.45), 0, 0.3, 0.7, y + rise + 0.1, y + rise + 0.85, shaded(m, 0.8));
}

/** 外廊與欄杆 */
function engawa(b: Build, w: number, z: number, y: number, m: Skin): void {
  b.box(0, z + 0.55, w, 1.1, y - 0.16, y, m, { bottom: shaded(POST, 0.6) });
  b.rail([[-w / 2, y, z + 1.05], [w / 2, y, z + 1.05]], 0.95, m, 1.1, 0.07);
}

/** 旅館：木造三層，每層外廊與格子窗 */
function ryokan(b: Build, w: number, d: number, floors: number): void {
  b.box(0, 0, w + 0.6, d + 0.6, -2.5, 0.45, BASE);
  const g = 3.2;
  const n = Math.round(w / 1.9);
  b.walls(0, 0, w, d, 0.45, 0.45 + g, CEDAR, [[...panes(n, w, 0.75, 2.75).filter((_, i) => i !== Math.floor(n / 2)), { u: (w / n) * (Math.floor(n / 2) + 0.5), w: w / n - 0.15, y0: 0.46, y1: 2.75, fill: skin(M.shoji, 0x3a2a20, { param: 6, glow: 1 }), deep: 0.5 }], panel(3, d, 0.9, 2.6), panel(n - 2, w, 1.1, 2.6), panel(3, d, 0.9, 2.6)]);
  let y = 0.45 + g;
  let [cw, cd] = [w, d];
  for (let f = 1; f < floors; f++) {
    skirt(b, cw, cd, y - 0.35, 1.15, 0.55);
    cw -= 0.7;
    cd -= 0.7;
    b.walls(0, 0, cw, cd, y, y + 2.9, f % 2 ? SHIKKUI : CEDAR, [panel(n, cw, y + 0.45, y + 2.45), panel(3, cd, y + 0.6, y + 2.3), panel(n - 1, cw, y + 0.7, y + 2.3), panel(3, cd, y + 0.6, y + 2.3)]);
    if (b.lod < 2) engawa(b, cw, cd / 2, y + 0.25, f % 2 ? RED : POST);
    y += 2.9;
  }
  irimoya(b, cw, cd, y, cd * 0.52);
  // 玄關：唐破風
  b.at(0, 0, d / 2, 0, () => {
    for (const s of [-1, 1]) b.box(s * 1.9, 2.3, 0.26, 0.26, -0.6, 3, POST);
    const c = (u: number): number => 3.0 + 1.15 * Math.cos(Math.min(1, Math.abs(u)) * Math.PI * 0.62) ** 1 - 0.1 * Math.abs(u);
    b.grid(b.lod ? 6 : 12, 1, (i, j) => { const u = -1.25 + (2.5 * i) / (b.lod ? 6 : 12); return [[u * 2.3, c(u), j ? -0.2 : 2.9], i * 0.4, j * 3]; }, TILE);
    b.grid(b.lod ? 6 : 12, 1, (i, j) => { const u = -1.25 + (2.5 * i) / (b.lod ? 6 : 12); return [[u * 2.3, c(u) - (j ? 0 : 0.32), 2.9], i * 0.4, j * 0.3]; }, POST);
    b.box(0, 1.4, 3.6, 2.6, -0.6, 0.3, BASE);
    // 暖簾
    b.quad([-1.6, 1.7, 2.2], [1.6, 1.7, 2.2], [1.6, 2.65, 2.2], [-1.6, 2.65, 2.2], skin(M.cloth, 0x2b4a6e, { param: 0 }));
  });
}

/** 町屋：窄面寬兩層，格子門與腰簷 */
function machiya(b: Build, w: number, d: number, wall: Skin, noren: number): void {
  b.box(0, 0, w + 0.2, d + 0.2, -2, 0.25, BASE);
  const n = Math.max(3, Math.round(w / 1.6));
  const side = (y0: number, y1: number, k: number): Opening[] => panes(4, d, y0, y1).filter((_, i) => i % 2 === k).map((o) => ({ ...o, w: 1.1, upTo: 0 }));
  b.walls(0, 0, w, d, 0.25, 3, CEDAR, [panel(n, w, 0.35, 2.4), side(1, 2.2, 0), panel(n - 1, w, 0.9, 2.3), side(1, 2.2, 1)]);
  skirt(b, w, d, 2.75, 0.95, 0.5, HOUSE_TILE);
  b.walls(0, 0, w, d, 3, 5.5, wall, [panel(n, w, 3.55, 5.05), side(3.9, 4.9, 1), panel(n - 1, w, 3.8, 5), side(3.9, 4.9, 0)]);
  if (b.lod === 0) {
    // 露明的柱、梁與簷下的燈籠
    for (const s of [-1, 1]) {
      for (let i = 0; i <= 4; i++) b.box(s * (w / 2 + 0.02), -d / 2 + (d * i) / 4, 0.12, 0.16, 3, 5.5 + (d * 0.27) * (1 - Math.abs(i / 2 - 1)) - 0.12, POST);
      b.box(s * (w / 2 + 0.03), 0, 0.1, d, 5.42, 5.6, POST);
      b.lathe(s * w * 0.36, d / 2 + 0.7, [[0.12, 1.85], [0.21, 2.05], [0.21, 2.3], [0.12, 2.5]], 8, skin(M.lamp, 0xe8c08a));
    }
    b.box(0, d / 2 + 1.0, w * 0.7, 0.4, -0.3, 0.42, POST);
  }
  b.gable(0, 0, w, d, 5.5, 5.5 + d * 0.27, HOUSE_TILE, { wall, eave: 0.8, side: 0.25, edge: POST, ridge: shaded(HOUSE_TILE, 0.85), under: shaded(POST, 0.7) });
  if (b.lod < 2) b.quad([-w * 0.22, 1.75, d / 2 + 0.35], [w * 0.22, 1.75, d / 2 + 0.35], [w * 0.22, 2.55, d / 2 + 0.35], [-w * 0.22, 2.55, d / 2 + 0.35], skin(M.cloth, noren));
}

function pagoda(b: Build): void {
  b.box(0, 0, 11, 11, -4, 1.1, skin(M.ashlar, 0xaaa392));
  b.stairs(0, 3.2, 5.5, 7.6, 1.1, -0.4, skin(M.ashlar, 0xaaa392));
  let y = 1.1;
  for (let k = 0; k < 5; k++) {
    const w = 6.8 - k * 0.72;
    const h = k ? 2.2 : 3.4;
    b.walls(0, 0, w, w, y, y + h, SHIKKUI, [0, 1, 2, 3].map(() => [{ u: w / 2, w: w * 0.3, y0: y + 0.12, y1: y + h - 0.65, fill: skin(M.plank, 0x7d2f22), deep: 0.12 }, ...[w * 0.18, w * 0.82].map((u) => ({ u, w: w * 0.18, y0: y + 0.7, y1: y + h - 0.7, fill: LATTICE, deep: 0.1, upTo: 1 }))]));
    if (b.lod < 2) {
      const h0 = w / 2;
      for (const u of [-1, -0.33, 0.33, 1]) for (let q = 0; q < 4; q++) b.at(0, 0, 0, q * 90, () => b.box(u * (h0 - 0.05), h0 + 0.03, 0.26, 0.2, y, y + h, RED));
      if (k) for (let q = 0; q < 4; q++) b.at(0, 0, 0, q * 90, () => { b.box(0, h0 + 0.55, w + 1.9, 1.1, y - 0.05, y + 0.08, RED); b.rail([[-h0 - 0.95, y + 0.08, h0 + 1.02], [h0 + 0.95, y + 0.08, h0 + 1.02]], 0.7, RED, 1.2, 0.07); });
      // 斗拱
      b.box(0, 0, w + 0.9, w + 0.9, y + h - 0.45, y + h - 0.15, RED, { bottom: shaded(RED, 0.6) });
      b.box(0, 0, w + 1.8, w + 1.8, y + h - 0.15, y + h + 0.12, shaded(RED, 0.85), { bottom: shaded(RED, 0.5) });
    }
    y += h;
    const last = k === 4;
    b.hip(0, 0, w, w, y + 0.1, y + (last ? 3.2 : 1.75), 0, TILE, { eave: 2.1, thick: 0.18, bend: 0.22, lift: 0.55, cap: TILE, under: shaded(POST, 0.8), edge: POST });
    y += last ? 3.2 : 1.15;
  }
  // 相輪
  const m = skin(M.metal, 0x8a7a48);
  b.lathe(0, 0, [[0.6, y], [0.6, y + 0.35], [0.12, y + 0.5], [0.1, y + 8.6], [0, y + 8.9]], b.seg(8), m);
  if (b.lod < 2) for (let i = 0; i < 9; i++) b.lathe(0, 0, [[0.62 - i * 0.03, y + 1.4 + i * 0.6], [0.7 - i * 0.035, y + 1.5 + i * 0.6], [0.62 - i * 0.03, y + 1.6 + i * 0.6], [0.1, y + 1.6 + i * 0.6]], 10, m);
  b.lathe(0, 0, [[0.05, y + 7.4], [0.35, y + 7.8], [0.05, y + 8.3]], 8, m);
}

export const JP_KIT: IsleKit = {
  jp_ryokan: { ...LARGE, farM: 14000, house: true, w: 20, d: 15, lamps: [[-2.4, 2.6, 8.4], [2.4, 2.6, 8.4]], draw: (b) => ryokan(b, 17, 10, 3) },
  jp_ryokan2: { ...HOUSE, farM: 12000, house: true, w: 16, d: 14, lamps: [[0, 2.6, 7.6]], draw: (b) => ryokan(b, 13, 9, 2) },
  jp_ryokan4: { ...LARGE, farM: 16000, house: true, w: 25, d: 17, lamps: [[-2.4, 2.6, 9.2], [2.4, 2.6, 9.2]], draw: (b) => ryokan(b, 22, 12, 4) },
  jp_machiya: { ...HOUSE, house: true, w: 7.4, d: 11, draw: (b) => machiya(b, 7, 9, SHIKKUI, 0x2b4a6e) },
  jp_machiya2: { ...HOUSE, house: true, w: 6, d: 12, draw: (b) => machiya(b, 5.6, 10, CEDAR, 0x7d2f2a) },
  jp_machiya3: { ...HOUSE, house: true, w: 9.4, d: 11, draw: (b) => machiya(b, 9, 9, skin(M.plaster, 0xd8c39a), 0x5a6e46) },
  /** 妻入町屋：山牆朝街，兩層格子窗與屋號布簾 */
  jp_tsuma: {
    ...HOUSE, house: true, w: 7.2, d: 12,
    draw: (b) => {
      const [w, d] = [6.6, 10.4];
      b.box(0, 0, w + 0.2, d + 0.2, -2, 0.25, BASE);
      b.walls(0, 0, w, d, 0.25, 5.3, CEDAR, [[...panel(4, w, 0.35, 2.4), ...panel(4, w, 3.5, 4.9)], panes(4, d, 3.7, 4.8, 0), panel(3, w, 3.7, 4.9), panes(4, d, 3.7, 4.8, 0)]);
      b.at(0, 0, 0, 90, () => b.gable(0, 0, d, w, 5.3, 7.9, HOUSE_TILE, { wall: SHIKKUI, eave: 0.7, side: 0.8, edge: POST, ridge: shaded(HOUSE_TILE, 0.85), under: shaded(POST, 0.7) }));
      // 正面腰簷與簷下布簾
      b.quad([-w / 2 - 0.3, 2.75, d / 2 + 1.1], [w / 2 + 0.3, 2.75, d / 2 + 1.1], [w / 2 + 0.3, 3.3, d / 2], [-w / 2 - 0.3, 3.3, d / 2], HOUSE_TILE);
      b.quad([w / 2 + 0.3, 2.62, d / 2 + 1.1], [-w / 2 - 0.3, 2.62, d / 2 + 1.1], [-w / 2 - 0.3, 3.1, d / 2], [w / 2 + 0.3, 3.1, d / 2], shaded(POST, 0.7));
      if (b.lod === 2) return;
      b.quad([-w / 2 + 0.3, 1.7, d / 2 + 0.7], [w / 2 - 0.3, 1.7, d / 2 + 0.7], [w / 2 - 0.3, 2.6, d / 2 + 0.7], [-w / 2 + 0.3, 2.6, d / 2 + 0.7], skin(M.cloth, 0x6a2f3a));
      for (const u of [-1, 0, 1]) b.box(u * (w / 2 - 0.1), d / 2 + 0.03, 0.16, 0.12, 5.25, u ? 5.7 : 7.6, POST);
      b.box(0, d / 2 + 0.04, w, 0.12, 5.2, 5.4, POST);
    },
  },
  /** 長屋：一層連棟的小店，木瓦屋頂壓石 */
  jp_nagaya: {
    ...HOUSE, house: true, w: 13.4, d: 8,
    draw: (b) => {
      const [w, d] = [12.8, 6.4];
      b.box(0, 0, w + 0.2, d + 0.2, -2, 0.25, BASE);
      b.walls(0, 0, w, d, 0.25, 3, CEDAR, [panel(8, w, 0.35, 2.35), panel(2, d, 1.2, 2.3), panel(5, w, 1, 2.3), panel(2, d, 1.2, 2.3)]);
      b.gable(0, 0, w, d, 3, 4.9, SHINGLE, { wall: SHIKKUI, eave: 1, side: 0.4, edge: POST, ridge: shaded(SHINGLE, 0.7), under: shaded(POST, 0.7) });
      if (b.lod === 2) return;
      for (const [x, c] of [[-4.3, 0x2b4a6e], [0, 0x7d2f2a], [4.3, 0x5a6e46]]) b.quad([x - 1.2, 1.7, d / 2 + 0.4], [x + 1.2, 1.7, d / 2 + 0.4], [x + 1.2, 2.5, d / 2 + 0.4], [x - 1.2, 2.5, d / 2 + 0.4], skin(M.cloth, c));
      if (b.lod === 0) for (const s of [-1, 1]) for (let i = 0; i < 7; i++) b.box(-5.6 + i * 1.86, s * 2.3, 0.34, 0.26, 3.6, 3.84, BASE);
    },
  },
  /** 三層樓的望樓町屋：上層內縮，四坡頂 */
  jp_yagura: {
    ...HOUSE, house: true, farM: 11000, w: 8.6, d: 10.6,
    draw: (b) => {
      const [w, d] = [7.8, 9];
      b.box(0, 0, w + 0.2, d + 0.2, -2, 0.25, BASE);
      b.walls(0, 0, w, d, 0.25, 3, CEDAR, [panel(5, w, 0.35, 2.4), panel(3, d, 1, 2.3), panel(4, w, 0.9, 2.3), panel(3, d, 1, 2.3)]);
      skirt(b, w, d, 2.75, 0.95, 0.5, HOUSE_TILE);
      b.walls(0, 0, w - 0.4, d - 0.4, 3, 5.6, SHIKKUI, [panel(5, w - 0.4, 3.55, 5.05), panel(2, d - 0.4, 3.8, 5), panel(3, w - 0.4, 3.8, 5), panel(2, d - 0.4, 3.8, 5)]);
      skirt(b, w - 0.4, d - 0.4, 5.4, 0.85, 0.75, HOUSE_TILE);
      b.walls(0, -0.4, w * 0.62, d * 0.55, 5.8, 8.2, CEDAR, [panel(3, w * 0.62, 6.5, 7.8), panel(3, d * 0.55, 6.5, 7.8), panel(3, w * 0.62, 6.5, 7.8), panel(3, d * 0.55, 6.5, 7.8)]);
      b.box(0, 0, w - 0.4, d - 0.4, 5.6, 6.15, HOUSE_TILE);
      b.hip(0, -0.4, w * 0.62, d * 0.55, 8.2, 9.8, 1.2, HOUSE_TILE, { eave: 0.8, thick: 0.18, edge: POST, under: shaded(POST, 0.7) });
      if (b.lod < 2) b.quad([-w * 0.22, 1.75, d / 2 + 0.35], [w * 0.22, 1.75, d / 2 + 0.35], [w * 0.22, 2.55, d / 2 + 0.35], [-w * 0.22, 2.55, d / 2 + 0.35], skin(M.cloth, 0xd8ccb0));
    },
  },
  /** 土藏：厚牆倉庫，腰部為菱格瓦 */
  jp_kura: {
    ...HOUSE, house: true, w: 7, d: 9,
    draw: (b) => {
      b.box(0, 0, 6.4, 8.2, -2, 0.4, BASE);
      b.walls(0, 0, 6, 7.8, 0.4, 2.2, skin(M.tile, 0x4a4e54), [[{ u: 3, w: 1.6, y0: 0.42, y1: 2.15, fill: skin(M.plank, 0x3b2d22), deep: 0.35 }]]);
      b.walls(0, 0, 5.9, 7.7, 2.2, 5.4, SHIKKUI, [[{ u: 2.95, w: 0.9, y0: 3.4, y1: 4.4, fill: DARK, trim: SHIKKUI }], undefined, [{ u: 2.95, w: 0.8, y0: 3.4, y1: 4.3, fill: DARK }]]);
      b.at(0, 0, 0, 90, () => b.gable(0, 0, 7.7, 5.9, 5.4, 7.8, HOUSE_TILE, { wall: SHIKKUI, eave: 0.5, side: 0.5, ridge: shaded(HOUSE_TILE, 0.85) }));
    },
  },
  /** 茅草民家 */
  jp_minka: {
    ...HOUSE, house: true, w: 16, d: 12,
    draw: (b) => {
      b.box(0, 0, 13, 8.4, -2, 0.45, BASE);
      b.walls(0, 0, 12.6, 8, 0.45, 3, skin(M.plaster, 0xcdb78c), [panel(7, 12.6, 0.6, 2.5), panel(3, 8, 0.9, 2.3), panel(4, 12.6, 0.9, 2.3), panel(3, 8, 0.9, 2.3)]);
      b.hip(0, 0, 12.6, 8, 3, 8.6, 5, skin(M.thatch, 0x86745a), { eave: 1.3, thick: 0.55, edge: skin(M.thatch, 0x6a5a44) });
      b.gable(0, 0, 6, 1.6, 8.3, 9.3, skin(M.thatch, 0x5f5240), { eave: 0.2 });
    },
  },
  jp_pagoda: { ...LARGE, farM: 28000, house: true, w: 14, d: 16, lamps: [[-3.4, 2.4, 6.4], [3.4, 2.4, 6.4]], draw: pagoda },
  /** 山門：兩層樓門 */
  jp_gatehouse: {
    ...HOUSE, farM: 9000, w: 11, d: 7,
    draw: (b) => {
      b.box(0, 0, 10, 6, -2, 0.4, skin(M.ashlar, 0xaaa392));
      for (const x of [-3.6, -1.4, 1.4, 3.6]) for (const z of [-1.8, 1.8]) b.lathe(x, z, [[0.28, 0.4], [0.26, 4]], b.seg(8), RED);
      for (const s of [-1, 1]) b.walls(s * 2.5, 0, 2, 3.4, 0.4, 3.8, SHIKKUI, [panel(1, 2, 0.8, 3.2)]);
      b.box(0, 0, 9, 5.2, 4, 4.4, RED, { bottom: shaded(RED, 0.5) });
      b.walls(0, 0, 7.4, 3.8, 4.4, 6.6, SHIKKUI, [panel(5, 7.4, 4.9, 6.2), panel(2, 3.8, 4.9, 6.2), panel(5, 7.4, 4.9, 6.2), panel(2, 3.8, 4.9, 6.2)]);
      b.rail([[-4.4, 4.4, 2.5], [4.4, 4.4, 2.5]], 0.8, RED, 1.1, 0.08);
      irimoya(b, 7.4, 3.8, 6.6, 2.9, TILE, 1.5, 0.5);
    },
  },
  /** 海上門：兩主柱、四副柱、雙層橫梁 */
  jp_seagate: {
    ...LARGE, farM: 22000, w: 18, d: 9,
    draw: (b) => {
      for (const s of [-1, 1]) {
        b.lathe(s * 5.2, 0, [[1.15, -6], [1.0, 1], [0.8, 11.4]], b.seg(14), RED);
        b.lathe(s * 5.2, 0, [[1.2, -6], [1.18, 1.3]], b.seg(14), DARK);
        for (const z of [-3.4, 3.4]) { b.lathe(s * 5.6, z, [[0.55, -6], [0.45, 6.2]], b.seg(10), RED); b.lathe(s * 5.6, z, [[0.62, 6.2], [0.62, 6.5], [0, 6.7]], 8, TILE); }
        for (const y of [2.6, 5.2]) b.bar([s * 5.5, y, -3.9], [s * 5.5, y, 3.9], 0.3, 0.55, RED, true);
      }
      b.bar([-6.8, 8.4, 0], [6.8, 8.4, 0], 0.5, 0.9, RED, true);
      const n = [12, 8, 4][b.lod];
      const top = (u: number): number => 11.4 + 1.1 * Math.abs(u) ** 2.4;
      for (const [w, y0, y1, m] of [[0.9, 0, 0.9, RED], [1.25, 0.9, 1.15, shaded(RED, 0.8)], [1.8, 1.15, 1.5, TILE]] as Array<[number, number, number, Skin]>) for (let i = 0; i < n; i++) {
        const [a, c] = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n];
        const L = 8.6 + y1 * 0.35;
        const f = (u: number, y: number, z: number): V3 => [u * L, top(u) + y, z];
        b.quad(f(a, y0, w / 2), f(c, y0, w / 2), f(c, y1, w / 2), f(a, y1, w / 2), m);
        b.quad(f(c, y0, -w / 2), f(a, y0, -w / 2), f(a, y1, -w / 2), f(c, y1, -w / 2), m);
        b.quad(f(a, y1, w / 2), f(c, y1, w / 2), f(c, y1, -w / 2), f(a, y1, -w / 2), m);
        b.quad(f(a, y0, -w / 2), f(c, y0, -w / 2), f(c, y0, w / 2), f(a, y0, w / 2), shaded(m, 0.6));
        if (!i) b.quad(f(a, y0, -w / 2), f(a, y0, w / 2), f(a, y1, w / 2), f(a, y1, -w / 2), m);
        if (i === n - 1) b.quad(f(c, y0, w / 2), f(c, y0, -w / 2), f(c, y1, -w / 2), f(c, y1, w / 2), m);
      }
      b.box(0, 0, 1.3, 0.5, 8.9, 11.4, RED);
    },
  },
  /** 紅色拱橋 */
  jp_bridge: {
    ...HOUSE, farM: 5000, w: 4.4, d: 17,
    draw: (b) => {
      const n = [14, 8, 4][b.lod];
      const y = (u: number): number => 0.3 + 2.3 * (1 - (2 * u - 1) ** 2);
      const p = (i: number, x: number, h = 0): V3 => [x, y(i / n) + h, 8.2 - (16.4 * i) / n];
      b.grid(1, n, (i, j) => [p(j, i ? 1.7 : -1.7), i * 3.4, j], skin(M.plank, 0x8a6a4c));
      b.grid(1, n, (i, j) => [p(j, i ? -1.7 : 1.7, -0.35), i * 3.4, j], shaded(POST, 0.7));
      for (const s of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          b.bar(p(i, s * 1.7, -0.16), p(i + 1, s * 1.7, -0.16), 0.22, 0.45, RED);
          b.bar(p(i, s * 1.7, 1.05), p(i + 1, s * 1.7, 1.05), 0.14, 0.16, RED);
          if (b.lod < 2) { b.bar(p(i, s * 1.7, 0.6), p(i + 1, s * 1.7, 0.6), 0.09, 0.12, RED); b.box(s * 1.7, p(i, 0)[2], 0.13, 0.13, p(i, 0)[1], p(i, 0)[1] + 1.05, RED); }
        }
        for (const z of [8.2, -8.2]) { b.lathe(s * 1.7, z, [[0.18, -1], [0.18, 1.6], [0.24, 1.7], [0.2, 1.95], [0, 2.2]], 8, RED); }
        for (const z of [-3, 3]) b.box(s * 1.5, z, 0.3, 0.3, -3, 1.9, RED);
      }
    },
  },
  /** 石燈籠 */
  jp_lantern: {
    ...SMALL, w: 0.9, d: 0.9, lamps: [[0, 1.35, 0]],
    draw: (b) => {
      const s = skin(M.ashlar, 0x9b978a);
      b.lathe(0, 0, [[0.42, -0.3], [0.42, 0.18], [0.16, 0.25], [0.14, 0.95], [0.34, 1.1]], 6, s, { hard: true });
      b.lathe(0, 0, [[0.25, 1.1], [0.25, 1.55]], 6, skin(M.lamp, 0xffe2ac), { hard: true });
      b.lathe(0, 0, [[0.56, 1.5], [0.5, 1.62], [0.14, 1.95], [0.12, 2.1], [0, 2.25]], 6, s, { hard: true });
    },
  },
  /** 紙燈籠路燈 */
  jp_lamp: {
    ...SMALL, w: 0.6, d: 0.6, lamps: [[0, 2.35, 0]],
    draw: (b) => {
      b.box(0, 0, 0.16, 0.16, -0.5, 2.1, POST);
      b.box(0, 0, 0.46, 0.46, 2.1, 2.7, skin(M.shoji, 0x3a2a20, { param: 2, glow: 1 }));
      b.hip(0, 0, 0.5, 0.5, 2.7, 2.95, 0, POST, { eave: 0.12, thick: 0.05 });
    },
  },
  /** 茶亭 */
  jp_tea: {
    ...HOUSE, house: true, farM: 5000, w: 7, d: 7,
    draw: (b) => {
      b.box(0, 0, 5.4, 5.4, -2, 0.4, BASE);
      for (const x of [-2.2, 2.2]) for (const z of [-2.2, 2.2]) b.box(x, z, 0.2, 0.2, 0.4, 3, POST);
      b.walls(0, -0.8, 4.4, 2.8, 0.4, 3, skin(M.plaster, 0xcdb78c), [panel(3, 4.4, 0.6, 2.4), panel(1, 2.8, 0.9, 2.2)]);
      b.hip(0, 0, 4.6, 4.6, 3, 5.2, 0, skin(M.thatch, 0x7d6a50), { eave: 1.1, thick: 0.3, bend: 0.1, lift: 0.15 });
      b.lathe(0, 0, [[0.3, 5.3], [0.2, 5.8], [0, 6]], 8, TILE);
    },
  },
  /** 露天溫泉池：石組、木亭與蒸氣 */
  jp_onsen: {
    ...HOUSE, farM: 3000, w: 13, d: 10, lamps: [[4.6, 1.9, -1.5]],
    draw: (b) => {
      const n = 16;
      const r = (k: number): number => 1 + 0.16 * Math.sin(k * 2.3) + 0.1 * Math.sin(k * 5.1);
      const ring = Array.from({ length: n }, (_, k): V2 => [Math.sin((k / n) * 6.2832) * 5 * r(k), Math.cos((k / n) * 6.2832) * 3.4 * r(k)]);
      b.prism(ring, -1.5, 0.28, BASE, skin(M.water, 0x4f8f92));
      if (b.lod < 2) ring.filter((_, k) => !b.lod || k % 2 === 0).forEach(([x, z], k) => b.at(x * 1.04, 0, z * 1.05, k * 47, () => b.lathe(0, 0, [[0.55 + 0.25 * r(k), -0.6], [0.7 * r(k), 0.25], [0.4, 0.55 + 0.2 * Math.sin(k * 3.7)], [0, 0.65 + 0.2 * Math.sin(k * 3.7)]], 6, skin(M.rubble, 0x8a867c), { hard: true })));
      b.at(4.2, 0, -2.6, -30, () => { for (const x of [-1.8, 1.8]) for (const z of [-1.4, 1.4]) b.box(x, z, 0.18, 0.18, -0.6, 2.6, POST); b.gable(0, 0, 4.2, 3.4, 2.6, 3.9, skin(M.slate, 0x5c4a3a), { eave: 0.5, side: 0.4, wall: CEDAR }); });
    },
  },
  /** 竹籬與庭石 */
  jp_garden: {
    ...SMALL, farM: 1400, w: 6, d: 4,
    draw: (b) => {
      const stone = skin(M.rubble, 0x7f7c74);
      for (const [x, z, r, h] of [[-1.6, 0, 0.9, 1.3], [-0.3, 0.6, 0.6, 0.6], [1.9, -0.3, 0.7, 0.9]]) b.lathe(x, z, [[r, -0.4], [r * 0.95, h * 0.5], [r * 0.5, h], [0, h * 1.05]], 7, stone, { hard: true });
      for (const [x, z, r] of [[0.8, 0.9, 0.8], [-2.4, 0.9, 0.6], [2.6, 0.8, 0.55]]) b.lathe(x, z, [[r * 0.8, -0.2], [r, r * 0.45], [r * 0.7, r * 0.95], [0, r * 1.15]], b.seg(10), skin(M.leaf, 0x5b7f3c, { param: x > 2 ? 2 : 0 }));
    },
  },
};
