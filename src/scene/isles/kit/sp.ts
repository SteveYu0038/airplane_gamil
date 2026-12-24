import { spread, type Build, type Opening, type V2, type V3 } from './build';
import { DARK, DARKWOOD, DECK, HOUSE, hull, LARGE, mast, OAK, sail, SMALL, type IsleKit } from './common';
import { M, shaded, skin, type Skin } from './skins';

/** 椰影環礁：水上屋、大茅草會館、海灘涼亭、舷外浮桿獨木舟與棧道小件 */
const PALM = skin(M.thatch, 0xa08a62);
const PALM_NEW = skin(M.thatch, 0xb79c68);
const BAMBOO = skin(M.weave, 0xc7ab74);
const WOVEN = { ...BAMBOO, paint: true };
/** 漆成鮮豔顏色的木板：門板、吧台 */
const BRIGHT = skin(M.plank, 0xffffff, { paint: true });
const POLE = skin(M.timber, 0x7d6448);
const PALE = skin(M.plank, 0xa8916d);
const SCREEN = skin(M.shoji, 0x6b5238, { param: 5 });

/** 圓柱的邊數 */
const legs = (b: Build): number => [6, 4, 3][b.lod];

function piles(b: Build, w: number, d: number, nx: number, nz: number, top: number): void {
  if (b.lod === 2) [nx, nz] = [2, 2];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) b.lathe(-w / 2 + (w * i) / Math.max(1, nx - 1), -d / 2 + (d * j) / Math.max(1, nz - 1), [[0.17, -6], [0.15, top]], [7, 4, 3][b.lod], DARKWOOD);
}

/** 水上屋：樁柱平台、草編牆、高聳茅草頂、戶外露台與下水梯 */
function overwater(b: Build, w: number, d: number, round: boolean): void {
  const y = 1.7;
  piles(b, w + 1.6, d + 5, 3, 4, y);
  b.box(0, 1.6, w + 2.4, d + 6, y, y + 0.22, PALE, { bottom: DARKWOOD });
  const f = y + 0.22;
  if (round) {
    b.lathe(0, -0.6, [[w / 2, f], [w / 2, f + 2.5]], b.seg(14), WOVEN);
    if (b.lod < 2) for (let k = 0; k < 6; k++) b.at(0, 0, -0.6, -75 + k * 30, () => b.quad([-0.8, f + 0.25, w / 2 + 0.05], [0.8, f + 0.25, w / 2 + 0.05], [0.8, f + 2.1, w / 2 + 0.05], [-0.8, f + 2.1, w / 2 + 0.05], SCREEN, [0, 0, 1, 1]));
    b.lathe(0, -0.6, [[w / 2 + 1.4, f + 2.0], [w / 2 + 1.3, f + 2.35], [w * 0.36, f + 4.2], [w * 0.12, f + 6.2], [0.3, f + 7], [0, f + 7.2]], b.seg(16), PALM);
    b.lathe(0, -0.6, [[0, f + 2.5], [w / 2 + 1.4, f + 2.0]], b.seg(16), shaded(PALM, 0.45));
  } else {
    b.walls(0, -0.6, w, d, f, f + 2.5, WOVEN, [[...spread(3, w, { w: w / 3 - 0.3, y0: f + 0.1, y1: f + 2.15, fill: SCREEN, deep: 0.15 })], spread(2, d, { w: 1.4, y0: f + 0.7, y1: f + 2, fill: SCREEN }), spread(2, w, { w: 1.1, y0: f + 0.9, y1: f + 2, fill: SCREEN }), spread(2, d, { w: 1.4, y0: f + 0.7, y1: f + 2, fill: SCREEN })]);
    for (const x of [-w / 2, w / 2]) for (const z of [-d / 2 - 0.6, d / 2 - 0.6]) b.lathe(x, z, [[0.14, f], [0.14, f + 2.6]], 6, POLE);
    b.hip(0, -0.6, w, d, f + 2.5, f + 6.4, w * 0.3, PALM, { eave: 1.4, thick: 0.35, bend: 0.25, edge: shaded(PALM, 0.7) });
    b.gable(0, -0.6, w * 0.42, 0.9, f + 6.4, f + 7.1, shaded(PALM, 0.85), { eave: 0.15 });
  }
  const zf = 1.6 + (d + 6) / 2;
  b.rail([[-w / 2 - 1.1, f, zf - 0.1], [-0.9, f, zf - 0.1]], 0.95, POLE, 1.4, 0.08);
  b.rail([[0.9, f, zf - 0.1], [w / 2 + 1.1, f, zf - 0.1]], 0.95, POLE, 1.4, 0.08);
  b.stairs(0, 1.5, zf, zf + 2, f, -0.6, PALE);
  if (b.lod < 2) for (const s of [-1, 1]) { b.box(s * 1.5, zf - 2, 0.7, 1.9, f, f + 0.35, PALE); b.box(s * 1.5, zf - 2, 0.62, 1.8, f + 0.35, f + 0.45, skin(M.cloth, 0xf2ecdc)); }
}

/** 大茅草會館：船形屋脊，兩端向上挑出 */
function longhouse(b: Build): void {
  const [L, W] = [30, 13];
  b.box(0, 0, L + 2, W + 3, -2, 0.9, skin(M.rubble, 0xb9ad96), { top: PALE });
  for (const s of [-1, 1]) for (let i = 0; i < (b.lod === 2 ? 4 : 9); i++) b.lathe(-L / 2 + 1 + ((L - 2) * i) / (b.lod === 2 ? 3 : 8), s * (W / 2), [[0.3, 0.9], [0.26, 3.6]], b.lod ? 5 : 8, POLE);
  b.walls(0, 0, L - 5, W - 3.4, 0.9, 3.8, BAMBOO, [spread(7, L - 5, { w: 2.4, y0: 1.1, y1: 3.1, fill: SCREEN, deep: 0.15 }), [{ u: (W - 3.4) / 2, w: 2.4, y0: 0.92, y1: 3.2, fill: DARK, deep: 0.3 }], spread(7, L - 5, { w: 2.4, y0: 1.1, y1: 3.1, fill: SCREEN, deep: 0.15 }), [{ u: (W - 3.4) / 2, w: 2.4, y0: 0.92, y1: 3.2, fill: DARK, deep: 0.3 }]]);
  const n = [14, 8, 4][b.lod];
  const m = [6, 4, 2][b.lod];
  const ridge = (u: number): number => 11.6 + 3.6 * Math.abs(u) ** 2.2;
  const half = (u: number): number => (W / 2 + 1.9) * (1 - 0.12 * u * u);
  const p = (u: number, v: number, s: number, dy = 0): V3 => [u * (L / 2 + 0.5 + 3.8 * v), 2.9 + (ridge(u) - 2.9) * (0.62 * v + 0.38 * v * v) + dy, s * half(u) * (1 - v) + s * 0.05];
  for (const s of [1, -1]) {
    b.grid(n, m, (i, j) => { const u = (-1 + (2 * i) / n) * s; return [p(u, j / m, s), (i / n) * L, (j / m) * 11]; }, PALM);
    b.grid(n, m, (i, j) => { const u = (1 - (2 * i) / n) * s; return [p(u, j / m, s, -0.45), (i / n) * L, (j / m) * 11]; }, shaded(PALM, 0.45));
    for (let i = 0; i < n; i++) { const [a, c] = [(-1 + (2 * i) / n) * s, (-1 + (2 * (i + 1)) / n) * s]; b.quad(p(a, 0, s, -0.45), p(c, 0, s, -0.45), p(c, 0, s), p(a, 0, s), shaded(PALM, 0.7)); }
    // 山牆：編織圖樣
    const g: V2[] = [];
    for (let j = 0; j <= m; j++) g.push([j / m, 1]);
    for (let j = 0; j < m; j++) {
      const [v0, v1] = [j / m, (j + 1) / m];
      const k = 0.93;
      const q = (v: number, t: number): V3 => { const e = p(s * k, v, 1); return [e[0], e[1] - 0.1, e[2] * t]; };
      const f = skin(M.weave, j % 2 ? 0xb8562f : 0xd9bd84);
      if (s > 0) b.quad(q(v0, 1), q(v0, -1), q(v1, -1), q(v1, 1), f);
      else b.quad(q(v0, -1), q(v0, 1), q(v1, 1), q(v1, -1), f);
    }
    for (const t of [1, -1]) for (let j = 0; j < m; j++) b.bar(p(s, j / m, t, 0.05), p(s, (j + 1) / m, t, 0.05), 0.35, 0.3, POLE);
  }
  for (let i = 0; i < n; i++) b.bar(p(-1 + (2 * i) / n, 1, 1, 0.1), p(-1 + (2 * (i + 1)) / n, 1, 1, 0.1), 0.6, 0.5, shaded(PALM, 0.75));
  b.stairs(0, 5, W / 2 + 1.5, W / 2 + 3, 0.9, 0, skin(M.rubble, 0xb9ad96));
}

/** 舷外浮桿獨木舟 */
function outrigger(b: Build, withSail: boolean): void {
  hull(b, 9, 0.95, 0.5, 0.3, { ...skin(M.plank, 0xffffff), paint: true }, PALE, { sheer: 0.55, stern: 0.2 });
  for (const z of [-1.8, 1.8]) b.bar([-0.3, 0.75, z], [3.1, 0.35, z], 0.12, 0.12, POLE, true);
  b.bar([3.1, 0.12, -3], [3.1, 0.12, 3], 0.26, 0.26, PALE, true);
  if (!withSail) return;
  mast(b, 0.8, 0.3, 6.6, 0.07, POLE);
  sail(b, [0.1, 7.4, -1.6], [0, 1.1, 1.6], [0.1, 3.4, -3.4], 0.5, skin(M.cloth, 0xd8a95a, { param: 7 }));
}

export const SP_KIT: IsleKit = {
  sp_villa: { ...HOUSE, house: true, w: 10, d: 16, lamps: [[-2.8, 2.6, 6.8], [2.8, 2.6, 6.8]], draw: (b) => overwater(b, 6.6, 6, false) },
  sp_villa2: { ...HOUSE, house: true, w: 10, d: 16, lamps: [[2.6, 2.6, 6.8]], draw: (b) => overwater(b, 6.4, 6.4, true) },
  sp_villa3: { ...HOUSE, house: true, w: 13, d: 17, lamps: [[-3.6, 2.6, 7.6], [3.6, 2.6, 7.6]], draw: (b) => overwater(b, 9.4, 7, false) },
  /** 岸上高腳屋 */
  sp_hut: {
    ...HOUSE, house: true, w: 8, d: 9,
    draw: (b) => {
      if (b.lod === 2) b.box(0, 0, 5.4, 6, -2, 1.1, DARKWOOD, { top: null });
      else for (const x of [-2.6, 2.6]) for (const z of [-2.8, 0, 2.8]) b.lathe(x, z, [[0.2, -2], [0.17, 1.1]], legs(b), POLE);
      b.box(0, 0.5, 6.4, 7.4, 1.1, 1.32, PALE, { bottom: DARKWOOD });
      b.walls(0, -0.6, 5.6, 4.8, 1.32, 3.5, BAMBOO, [[{ u: 2.8, w: 1.1, y0: 1.34, y1: 3.2, fill: BRIGHT, trim: BRIGHT, deep: 0.12 }, ...[1, 4.6].map((u): Opening => ({ u, w: 1, y0: 2, y1: 3, fill: SCREEN }))], spread(1, 4.8, { w: 1.6, y0: 2, y1: 3, fill: SCREEN }), spread(2, 5.6, { w: 1.1, y0: 2, y1: 3, fill: SCREEN }), spread(1, 4.8, { w: 1.6, y0: 2, y1: 3, fill: SCREEN })]);
      b.at(0, 0, 0, 90, () => b.gable(0, 0, 7.2, 5.6, 3.5, 6.9, PALM_NEW, { wall: BAMBOO, eave: 0.9, side: 0.7, thick: 0.35, bend: 0.2 }));
      b.stairs(0, 1.2, 4.2, 5.6, 1.32, 0, PALE);
    },
  },
  /** 大家庭的長屋：石砌矮台、前廊與四坡草頂 */
  sp_family: {
    ...HOUSE, house: true, w: 13, d: 10, lamps: [[-3.4, 2.5, 3.9], [3.4, 2.5, 3.9]],
    draw: (b) => {
      b.box(0, 0, 11.6, 8.8, -2, 0.5, skin(M.rubble, 0xb9ad96), { top: PALE });
      b.walls(0, -1, 9.6, 5.2, 0.5, 2.9, BAMBOO, [[{ u: 4.8, w: 1.3, y0: 0.52, y1: 2.5, fill: BRIGHT, trim: BRIGHT, deep: 0.12 }, ...[1.5, 3.2, 6.4, 8.1].map((u): Opening => ({ u, w: 1.1, y0: 1.2, y1: 2.3, fill: SCREEN }))], spread(2, 5.2, { w: 1.2, y0: 1.2, y1: 2.3, fill: SCREEN }), spread(4, 9.6, { w: 1.1, y0: 1.2, y1: 2.3, fill: SCREEN }), spread(2, 5.2, { w: 1.2, y0: 1.2, y1: 2.3, fill: SCREEN })]);
      for (let i = 0; i < 5; i++) b.lathe(-4.8 + i * 2.4, 3.7, [[0.17, 0.5], [0.15, 2.9]], legs(b), POLE);
      b.hip(0, 0, 9.8, 7.6, 2.9, 7.4, 3.6, PALM, { eave: 1.1, thick: 0.35, bend: 0.22, edge: shaded(PALM, 0.7) });
      b.gable(0, 0, 4.4, 0.9, 7.35, 8, shaded(PALM, 0.85), { eave: 0.15 });
      b.stairs(0, 2.2, 4.4, 5.2, 0.5, 0, skin(M.rubble, 0xb9ad96));
    },
  },
  /** 雜貨鋪與果汁攤：木板牆漆成鮮豔顏色、前方布棚 */
  sp_store: {
    ...HOUSE, house: true, w: 8, d: 8, lamps: [[0, 2.7, 3.2]],
    draw: (b) => {
      const wall = { ...skin(M.plank, 0xffffff), paint: true };
      b.box(0, -0.4, 6.8, 6, -2, 0.35, PALE);
      b.walls(0, -0.8, 6, 4.4, 0.35, 3, wall, [[{ u: 2.2, w: 3, y0: 1.2, y1: 2.5, fill: DARK, deep: 0.5 }, { u: 5, w: 1, y0: 0.37, y1: 2.4, fill: DARK, deep: 0.2 }], spread(1, 4.4, { w: 1.2, y0: 1.2, y1: 2.3, fill: SCREEN }), spread(2, 6, { w: 1, y0: 1.4, y1: 2.3, fill: SCREEN }), spread(1, 4.4, { w: 1.2, y0: 1.2, y1: 2.3, fill: SCREEN })]);
      b.at(0, 0, -0.8, 90, () => b.gable(0, 0, 4.4, 6, 3, 5.1, PALM_NEW, { wall, eave: 0.6, side: 0.5, thick: 0.3 }));
      b.box(-0.8, 1.55, 3.2, 0.5, 0.35, 1.2, PALE);
      b.quad([-3.1, 2.35, 3.4], [3.1, 2.35, 3.4], [3.1, 2.95, 1.4], [-3.1, 2.95, 1.4], skin(M.cloth, 0xe8d8b0, { param: 7 }));
      b.quad([3.1, 2.33, 3.4], [-3.1, 2.33, 3.4], [-3.1, 2.93, 1.4], [3.1, 2.93, 1.4], shaded(skin(M.cloth, 0xe8d8b0), 0.6));
      for (const x of [-3, 3]) b.box(x, 3.3, 0.1, 0.1, -0.5, 2.36, POLE);
    },
  },
  /** 開放式海灘亭 */
  sp_fale: {
    ...HOUSE, house: true, w: 9, d: 9, lamps: [[0, 2.7, 0]],
    draw: (b) => {
      b.lathe(0, 0, [[4, -1.5], [4, 0.45]], b.seg(16), skin(M.rubble, 0xb9ad96));
      b.disc(0, 0, 0.45, 4, b.seg(16), PALE);
      for (let k = 0; k < [10, 8, 4][b.lod]; k++) { const a = (k / [10, 8, 4][b.lod]) * 6.2832; b.lathe(Math.sin(a) * 3.4, Math.cos(a) * 3.4, [[0.15, 0.4], [0.14, 2.9]], legs(b), POLE); }
      b.lathe(0, 0, [[4.7, 2.45], [4.6, 2.85], [2.6, 4.9], [0.9, 6.2], [0, 6.5]], b.seg(18), PALM);
      b.lathe(0, 0, [[0, 3.2], [4.7, 2.45]], b.seg(18), shaded(PALM, 0.45));
      if (b.lod < 2) b.lathe(0, 0, [[0.9, 0.45], [0.9, 1.15], [0, 1.15]], 10, BRIGHT);
    },
  },
  sp_hall: { ...LARGE, house: true, farM: 22000, w: 42, d: 20, lamps: [[-6, 2.9, 8], [6, 2.9, 8], [0, 2.9, 8]], draw: longhouse },
  /** 潟湖上的瞭望塔 */
  sp_tower: {
    ...HOUSE, farM: 9000, w: 6, d: 6, lamps: [[0, 9.4, 0]],
    draw: (b) => {
      for (const x of [-1, 1]) for (const z of [-1, 1]) { b.bar([x * 2.2, -5, z * 2.2], [x * 1.4, 8.4, z * 1.4], 0.26, 0.26, POLE); }
      for (const y of [2.4, 5.4]) for (let q = 0; q < 4; q++) b.at(0, 0, 0, q * 90, () => { const r = 2.2 - y * 0.06; b.bar([-r, y, r], [r, y, r], 0.16, 0.16, POLE); if (b.lod < 2) b.bar([-r, y, r], [r - 0.15, y + 2.6, r - 0.15], 0.1, 0.1, POLE); });
      b.box(0, 0, 4.4, 4.4, 8.3, 8.5, PALE, { bottom: DARKWOOD });
      for (let q = 0; q < 4; q++) b.at(0, 0, 0, q * 90, () => { b.rail([[-2.1, 8.5, 2.1], [2.1, 8.5, 2.1]], 1, POLE, 1.2, 0.08); b.box(-1.9, 1.9, 0.14, 0.14, 8.5, 11, POLE); });
      b.hip(0, 0, 4, 4, 11, 13.6, 0, PALM, { eave: 0.9, thick: 0.3, bend: 0.12 });
      if (b.lod < 2) for (let i = 0; i < 16; i++) b.bar([-0.35, i * 0.55, 2.35 - i * 0.045], [0.35, i * 0.55, 2.35 - i * 0.045], 0.08, 0.08, POLE);
    },
  },
  sp_canoe: { ...SMALL, farM: 2600, lods: [160, 520], w: 5, d: 9, draw: (b) => outrigger(b, false) },
  sp_canoe_sail: { ...HOUSE, farM: 5000, lods: [200, 700], w: 5, d: 9, draw: (b) => outrigger(b, true) },
  /** 火炬 */
  sp_torch: { ...SMALL, w: 0.4, d: 0.4, lamps: [[0, 2.3, 0]], draw: (b) => { b.box(0, 0, 0.1, 0.1, -0.5, 2, POLE); b.lathe(0, 0, [[0.09, 1.95], [0.17, 2.3], [0, 2.3]], legs(b), BAMBOO); if (b.lod < 2) b.lathe(0, 0, [[0.08, 2.3], [0.11, 2.45], [0, 2.72]], b.lod ? 3 : 6, skin(M.lamp, 0xffc27a)); } },
  /** 沙灘躺椅與草傘 */
  sp_umbrella: {
    ...SMALL, farM: 1200, w: 3.4, d: 3,
    draw: (b) => {
      b.box(0, 0, 0.12, 0.12, -0.5, 2.4, POLE);
      b.lathe(0, 0, [[1.8, 1.95], [1.6, 2.15], [0, 3]], b.seg(10), PALM);
      b.lathe(0, 0, [[0, 2.3], [1.8, 1.95]], b.seg(10), shaded(PALM, 0.45));
      for (const s of [-1, 1]) { b.box(s * 0.85, 0.5, 0.62, 1.8, 0.28, 0.38, skin(M.cloth, 0xf2ecdc)); b.box(s * 0.85, 0.5, 0.5, 1.5, -0.2, 0.28, POLE, { top: null }); }
    },
  },
  /** 棧道旁的平台與長椅 */
  sp_deck: { ...HOUSE, farM: 5000, w: 9, d: 7, draw: (b) => { piles(b, 7.4, 5.4, 3, 2, 1.5); b.box(0, 0, 9, 7, 1.5, 1.72, PALE, { bottom: DARKWOOD }); b.rail([[-4.4, 1.72, 3.4], [4.4, 1.72, 3.4]], 0.95, POLE, 1.6, 0.08); for (const s of [-1, 1]) b.box(s * 2.6, 2.4, 2.4, 0.5, 1.72, 2.15, DECK); b.box(0, -1, 1.6, 0.8, 1.72, 2.4, OAK); } },
};

export type { Skin };
