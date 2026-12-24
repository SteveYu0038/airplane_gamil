import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { DARK, DARKWOOD, HOUSE, hull, LARGE, OAK, SMALL, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 金塔島：金色尖塔群、層疊屋頂大殿、高腳屋、水上市集 */
const GILT = skin(M.metal, 0xe2ae42);
const WHITEWASH = skin(M.plaster, 0xf2ede0);
const TEAK = skin(M.plank, 0x7a4f34);
const TEAK2 = skin(M.plank, 0x5f4231);
const POST = skin(M.timber, 0x4e3626);
const ORANGE = skin(M.kawara, 0xc05f2c);
const GREENTILE = skin(M.kawara, 0x3f7a4e);
const RED = skin(M.plaster, 0xa8362a);
const ATTAP = skin(M.thatch, 0x937c58);

/** 陡峭、雙層、往下收平的屋頂；屋脊兩端有翹起的脊飾。深度方向為 z */
function sweep(b: Build, w: number, d: number, y: number, rise: number, m: Skin, opt: { wall?: Skin; horn?: number; border?: Skin } = {}): void {
  const { horn = 1.1, border = GILT } = opt;
  b.at(0, 0, 0, 90, () => b.gable(0, 0, d, w, y, y + rise, m, { wall: opt.wall, eave: 0.9, side: 0.7, thick: 0.16, bend: rise * 0.09, tip: 0.25, edge: border, under: shaded(POST, 0.6), ridge: border }));
  if (b.lod === 2) return;
  for (const s of [-1, 1]) {
    let p: V3 = [0, y + rise + 0.2, s * (d / 2 + 0.6)];
    const step = b.lod ? 2 : 1;
    for (let i = 0; i < 4; i += step) { const q: V3 = [0, p[1] + step * horn * (0.2 + i * 0.12), p[2] + step * s * horn * (0.28 - i * 0.12)]; b.bar(p, q, 0.13 - i * 0.02, 0.18 - i * 0.03, border, i + step > 3); p = q; }
  }
}

/** 層疊尖塔：方形折角基座、覆缽、環節與尖頂 */
function spire(b: Build, h: number, base: number, m: Skin): void {
  const n = b.seg(20);
  const s = h / 30;
  let y = -4;
  // 折角方座
  const steps: V2[] = [[base, 1.6], [base * 0.88, 1.5], [base * 0.77, 1.5], [base * 0.67, 1.3]];
  let top = 1.2;
  steps.forEach(([r, t], i) => {
    const c = r * 0.72;
    const e = r * 0.86;
    const ring: V2[] = b.lod === 2 ? [[-r, r], [r, r], [r, -r], [-r, -r]] : [[-c, r], [c, r], [c, e], [e, e], [e, c], [r, c], [r, -c], [e, -c], [e, -e], [c, -e], [c, -r], [-c, -r], [-c, -e], [-e, -e], [-e, -c], [-r, -c], [-r, c], [-e, c], [-e, e], [-c, e]];
    b.prism(ring, y, top + t * s, i ? m : WHITEWASH, m, 0.12);
    y = top + t * s - 0.02;
    top += t * s;
  });
  const r = base * 0.6;
  const prof: V2[] = [[r, 0], [r * 0.98, 0.5], [r * 0.86, 0.9], [r * 0.9, 1.5], [r * 0.84, 3], [r * 0.66, 5.2], [r * 0.5, 6.6], [r * 0.46, 7.2], [r * 0.56, 7.4], [r * 0.56, 7.8], [r * 0.4, 8]];
  let k = 8;
  let q = r * 0.4;
  const rings = b.lod === 2 ? 3 : 9;
  for (let i = 0; i < rings; i++) { const dy = 6.2 / rings; prof.push([q, k + dy * 0.12], [q, k + dy * 0.62], [q * 0.8, k + dy]); k += dy; q *= 1 - 0.7 / rings; }
  prof.push([q, k], [q * 0.8, k + 1.4], [q * 1.2, k + 2], [q * 0.35, k + 4], [0.05, k + 7]);
  b.lathe(0, 0, prof.map(([a, c]): V2 => [a, top + c * s]), n, m);
  // 頂端的寶傘
  b.lathe(0, 0, [[q * 1.7, top + (k + 4.6) * s], [q * 1.1, top + (k + 5) * s], [0.05, top + (k + 5.2) * s]], 10, m);
}

/** 尖塔群：中央大塔、四座角塔、八座小塔，白牆圍廊與四面門樓 */
function spireGroup(b: Build): void {
  const pave = skin(M.cobble, 0xd9cdb2, { param: 6 });
  b.box(0, 0, 66, 66, -9, 0.4, WHITEWASH, { top: pave });
  b.box(0, 0, 44, 44, 0.4, 1.9, WHITEWASH, { top: pave });
  spire(b, 40, 10.5, GILT);
  for (const [x, z] of [[-16, 16], [16, 16], [-16, -16], [16, -16]] as V2[]) b.at(x, 1.7, z, 0, () => spire(b, 19, 4.2, GILT));
  if (b.lod < 2) for (const [x, z] of [[0, 18], [0, -18], [18, 0], [-18, 0]] as V2[]) b.at(x, 1.7, z, 0, () => spire(b, 11, 2.4, WHITEWASH));
  for (let k = 0; k < 4; k++) b.at(0, 0, 0, k * 90, () => {
    // 圍廊
    for (const s of [-1, 1]) {
      b.walls(s * 18.8, 30.5, 25, 3.6, 0.4, 3.6, WHITEWASH, [undefined, undefined, spread(7, 25, { w: 2.2, y0: 0.5, y1: 2.4, arch: 0.6, pointed: true, fill: shaded(RED, 0.6), deep: 0.8, upTo: 1 }), undefined]);
      b.gable(s * 18.8, 30.5, 25, 3.6, 3.6, 6.2, ORANGE, { eave: 0.7, side: 0, bend: 0.2, edge: GILT, ridge: GILT, wall: RED });
    }
    // 門樓：兩層疊頂
    b.at(0, 0, 31, 0, () => {
      b.walls(0, 0, 8.4, 6, 0.4, 5.4, WHITEWASH, [[{ u: 4.2, w: 2.8, y0: 0.42, y1: 3.2, arch: 1.4, pointed: true, fill: null, deep: 6, trim: GILT }], undefined, [{ u: 4.2, w: 2.8, y0: 0.42, y1: 3.2, arch: 1.4, pointed: true, fill: null, deep: 0 }], undefined]);
      sweep(b, 9.6, 6.6, 5.4, 4.4, ORANGE, { wall: RED });
      b.at(0, 1.5, 0, 0, () => sweep(b, 6.4, 5.4, 6, 4.4, GREENTILE, { wall: GILT, horn: 1.4 }));
      if (b.lod < 2) b.at(0, 9.6, 0, 0, () => b.lathe(0, 0, [[0.9, 1], [0.8, 2], [0.3, 3.6], [0.1, 5], [0, 6.6]], 8, GILT));
      b.stairs(0, 5, 3, 7.5, 0.4, -2.4, WHITEWASH);
    });
  });
}

/** 大殿：三層疊頂、列柱與金色山牆 */
function hall(b: Build): void {
  b.box(0, 0, 18, 32, -4, 1.4, WHITEWASH, { top: skin(M.cobble, 0xd9cdb2, { param: 6 }) });
  for (const [z, a] of [[16, 0], [-16, 180]] as V2[]) b.at(0, 0, z, a, () => b.stairs(0, 6, 0, 2.6, 1.4, 0, WHITEWASH));
  b.walls(0, 0, 10.6, 23, 1.4, 7.4, WHITEWASH, [[{ u: 5.3, w: 2.2, y0: 1.42, y1: 4.6, arch: 1, pointed: true, fill: skin(M.plank, 0x8a2f22), trim: GILT }], spread(6, 23, { w: 1.2, y0: 2.6, y1: 4.8, arch: 0.6, pointed: true, fill: glass(0xb98a34, PANES.eight), trim: GILT }), undefined, spread(6, 23, { w: 1.2, y0: 2.6, y1: 4.8, arch: 0.6, pointed: true, fill: glass(0xb98a34, PANES.eight), trim: GILT })]);
  const nz = b.lod === 2 ? 4 : 9;
  for (const s of [-1, 1]) for (let i = 0; i < nz; i++) b.lathe(s * 7.4, -13.4 + (26.8 * i) / (nz - 1), [[0.42, 1.4], [0.36, 5.4], [0.55, 5.8]], b.lod ? 5 : 8, i % 2 ? RED : GILT);
  for (const z of [-13.4, 13.4]) for (const x of [-3.6, 3.6]) b.lathe(x, z, [[0.42, 1.4], [0.36, 6.6]], b.lod ? 5 : 8, GILT);
  sweep(b, 15.6, 28, 5.8, 5, ORANGE, { wall: RED });
  b.at(0, 0, 0, 0, () => sweep(b, 11.4, 23, 8.2, 6.4, GREENTILE, { wall: GILT, horn: 1.5 }));
  b.at(0, 0, 0, 0, () => sweep(b, 8.6, 17, 10.8, 6.6, ORANGE, { wall: GILT, horn: 1.9 }));
}

/** 高腳屋：陡頂、前廊與樓梯；over＝建在水上 */
function stilt(b: Build, w: number, d: number, wall: Skin, roof: Skin, over: boolean, wing = false): void {
  const y = over ? 1.6 : 2.2;
  // 遠處只留四隻角柱，前廊欄杆細於一個像素時不畫
  const far = b.lod > 0;
  for (const x of far ? [-w / 2 + 0.2, w / 2 - 0.2] : [-w / 2 + 0.2, 0, w / 2 - 0.2]) for (const z of far ? [-d / 2 + 0.2, d / 2 + 2.2] : [-d / 2 + 0.2, 0, d / 2 - 0.2, d / 2 + 2.2]) b.lathe(x, z, [[0.17, over ? -6 : -2], [0.15, y]], b.lod ? 3 : 7, POST);
  b.box(0, 1.2, w + 0.5, d + 2.9, y, y + 0.2, TEAK2, { bottom: DARKWOOD });
  const f = y + 0.2;
  const win = (n: number, l: number): Opening[] => spread(n, l, { w: 0.9, y0: f + 0.9, y1: f + 2, fill: glass(0x6b4a30, PANES.four), shutter: TEAK2, trim: POST });
  b.walls(0, 0, w, d, f, f + 2.7, wall, [[{ u: w / 2, w: 1.2, y0: f + 0.02, y1: f + 2.1, fill: skin(M.shoji, 0x5a3b28, { param: 3 }), trim: POST }, { u: w * 0.18, w: 0.9, y0: f + 0.9, y1: f + 2, fill: glass(0x6b4a30, PANES.four), trim: POST }, { u: w * 0.82, w: 0.9, y0: f + 0.9, y1: f + 2, fill: glass(0x6b4a30, PANES.four), trim: POST }], win(2, d), win(2, w), win(2, d)]);
  for (const x of [-w / 2, w / 2]) b.box(x, d / 2 + 2.3, 0.16, 0.16, f, f + 2.3, POST);
  sweep(b, w + 0.4, d + 1.2, f + 2.7, w * 0.62, roof, { wall, horn: 0.6, border: POST });
  b.quad([-w / 2 - 0.5, f + 2.2, d / 2 + 2.8], [w / 2 + 0.5, f + 2.2, d / 2 + 2.8], [w / 2 + 0.5, f + 2.95, d / 2 + 0.2], [-w / 2 - 0.5, f + 2.95, d / 2 + 0.2], roof);
  b.quad([w / 2 + 0.5, f + 2.12, d / 2 + 2.8], [-w / 2 - 0.5, f + 2.12, d / 2 + 2.8], [-w / 2 - 0.5, f + 2.87, d / 2 + 0.2], [w / 2 + 0.5, f + 2.87, d / 2 + 0.2], shaded(POST, 0.6));
  if (!far) for (const s of [-1, 1]) b.rail([[s < 0 ? -w / 2 : 0.8, f, d / 2 + 2.4], [s < 0 ? -0.8 : w / 2, f, d / 2 + 2.4]], 0.9, POST, 1, 0.07);
  b.stairs(0, 1.3, d / 2 + 2.6, d / 2 + (over ? 4 : 4.8), f, over ? -0.5 : 0, TEAK2);
  if (wing) b.at(w * 0.78, 0, -1, 0, () => { for (const z of [-2, 2]) b.lathe(1.4, z, [[0.17, over ? -6 : -2], [0.15, y]], 6, POST); b.walls(0, 0, 3.6, 5, y, f + 2.3, wall, [win(1, 3.6), win(1, 5)]); sweep(b, 4, 5.4, f + 2.3, 2, roof, { wall, horn: 0.4, border: POST }); });
}

export const SEA_KIT: IsleKit = {
  sea_spires: { ...LARGE, house: true, farM: 34000, w: 72, d: 72, lamps: [[-6, 6, 36], [6, 6, 36], [-12, 4, 12], [12, 4, 12], [-12, 4, -12], [12, 4, -12]], draw: spireGroup },
  sea_hall: { ...LARGE, house: true, farM: 20000, w: 20, d: 38, lamps: [[-4, 3.4, 15.4], [4, 3.4, 15.4]], draw: hall },
  sea_stilt: { ...HOUSE, house: true, w: 8, d: 13, draw: (b) => stilt(b, 6.4, 7, TEAK, ORANGE, false) },
  sea_stilt2: { ...HOUSE, house: true, w: 12, d: 13, draw: (b) => stilt(b, 7, 7.4, TEAK2, skin(M.kawara, 0x8a4a30), false, true) },
  sea_attap: { ...HOUSE, house: true, w: 7.4, d: 12, draw: (b) => stilt(b, 5.8, 6, skin(M.weave, 0xb89a66), ATTAP, false) },
  sea_water: { ...HOUSE, house: true, w: 8, d: 12, draw: (b) => stilt(b, 6.2, 6.6, skin(M.plank, 0x4f7d86), skin(M.kawara, 0x9a5233), true) },
  sea_water2: { ...HOUSE, house: true, w: 7.4, d: 12, draw: (b) => stilt(b, 5.8, 6, skin(M.weave, 0xb89a66), ATTAP, true) },
  sea_water3: { ...HOUSE, house: true, w: 12, d: 13, draw: (b) => stilt(b, 6.8, 7, skin(M.plank, 0xb0713c), ORANGE, true, true) },
  /** 市集亭：開放柱廊 */
  sea_sala: {
    ...HOUSE, house: true, w: 10, d: 14, lamps: [[0, 3, 0]],
    draw: (b) => {
      b.box(0, 0, 9, 13, -2, 0.7, WHITEWASH, { top: TEAK2 });
      for (const x of [-3.6, 3.6]) for (const z of [-5.4, -1.8, 1.8, 5.4]) b.lathe(x, z, [[0.26, 0.7], [0.22, 3.9]], b.lod ? 5 : 8, RED);
      sweep(b, 8.6, 13, 3.8, 3.4, ORANGE, { wall: RED });
      sweep(b, 5.6, 10.6, 5.3, 3.4, GREENTILE, { wall: GILT, horn: 1.2 });
    },
  },
  /** 水上市集小船：遮陽傘與蔬果 */
  sea_market: {
    ...SMALL, farM: 2600, lods: [150, 480], w: 2.4, d: 7,
    draw: (b) => {
      hull(b, 6.4, 1.5, 0.45, 0.25, skin(M.plank, 0x6b4a33), skin(M.plank, 0x8a6848), { sheer: 0.6, stern: 0.3 });
      b.box(0, -0.8, 0.07, 0.07, 0, 2.2, POST);
      b.lathe(0, -0.8, [[1.25, 1.75], [0, 2.4]], b.seg(10), { ...skin(M.cloth, 0xffffff), paint: true }, { hard: true });
      b.lathe(0, -0.8, [[0, 2.3], [1.25, 1.72]], b.seg(10), shaded({ ...skin(M.cloth, 0xffffff), paint: true }, 0.55));
      if (b.lod < 2) for (let i = 0; i < 5; i++) b.lathe(((i % 2) - 0.5) * 0.4, 0.2 + i * 0.42, [[0.28, 0.15], [0.24, 0.5], [0, 0.62]], 6, skin(M.leaf, [0xd8662c, 0x6f9a3c, 0xd9b23a, 0xb8372c, 0x8fae4a][i]));
    },
  },
  /** 長尾船 */
  sea_longtail: {
    ...HOUSE, farM: 4500, lods: [200, 700], w: 3, d: 14,
    draw: (b) => {
      hull(b, 13, 1.9, 0.6, 0.35, { ...skin(M.plank, 0xffffff, { param: 1 }), paint: true }, skin(M.plank, 0xa07c50), { sheer: 1.7, stern: 0.35 });
      for (const x of [-0.75, 0.75]) for (const z of [-3.4, -0.8, 1.8]) b.box(x, z, 0.07, 0.07, 0.4, 2.2, POST);
      b.grid(4, 1, (i, j) => { const u = -1 + i / 2; return [[u * 1.05, 2.2 + 0.25 * (1 - u * u), j ? -4 : 2.4], i, j * 6]; }, skin(M.cloth, 0x3f7a8a, { param: 6 }));
    },
  },
  /** 門柱燈籠 */
  sea_lamp: { ...SMALL, w: 0.6, d: 0.6, lamps: [[0, 2.8, 0]], draw: (b) => { b.box(0, 0, 0.14, 0.14, -0.6, 3.1, POST); b.bar([0, 3.05, 0], [0, 3.05, 0.6], 0.09, 0.09, POST); b.lathe(0, 0.5, [[0.08, 2.5], [0.24, 2.62], [0.26, 2.85], [0.1, 3]], 8, skin(M.lamp, 0xffb469)); } },
  /** 穀倉 */
  sea_barn: {
    ...HOUSE, house: true, w: 6, d: 7,
    draw: (b) => {
      for (const x of [-1.7, 1.7]) for (const z of [-2, 2]) b.lathe(x, z, [[0.2, -2], [0.16, 1.7]], 6, POST);
      b.walls(0, 0, 3.8, 4.8, 1.7, 3.4, skin(M.weave, 0xb89a66), [[{ u: 1.9, w: 0.9, y0: 1.75, y1: 3, fill: DARK }]]);
      b.box(0, 0, 3.9, 4.9, 1.55, 1.7, POST);
      sweep(b, 4.6, 6, 3.4, 3.4, ATTAP, { wall: skin(M.weave, 0x9a7f52), horn: 0.5, border: OAK });
    },
  },
};
