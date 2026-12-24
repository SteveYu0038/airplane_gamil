import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { DARK, DARKWOOD, door, HOUSE, IRON, LARGE, OAK, RUBBLE, SMALL, STONE, window, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 藍灣島：白色方屋、圓頂廳、鐘牆、帆布風車、柱廊與港邊酒館 */
/** 石灰牆：乘上各棟的塗裝色（聚落配置的 tints），多為白色，少數赭黃、粉紅、淡藍 */
const LIME = skin(M.plaster, 0xf4f1ea, { paint: true });
/** 屋頂平台：每棟不同，刷白、水泥灰、陶磚紅或淡灰藍（isleMaterial.ts 依棟的亂數選） */
const ROOF = skin(M.plaster, 0xf4f1ea, { param: 1 });
const REDTILE = skin(M.pantile, 0xb8623e, { param: 1 });
const BLUE = 0x2a5f97;
const FLOOR = skin(M.cobble, 0xcfc6b4);

const blueWin = (w: number, y0: number, y1: number, opt: Partial<Opening> = {}): Omit<Opening, 'u'> => window(w, y0, y1, BLUE, PANES.four, { shutter: skin(M.plank, BLUE), sill: LIME, ...opt });

/** 有女兒牆的方盒：屋頂平台可走，牆角略為收圓 */
function cube(b: Build, x: number, z: number, w: number, d: number, y0: number, y1: number, m: Skin, open: ReadonlyArray<readonly Opening[] | undefined> = [], par = 0.55): void {
  b.walls(x, z, w, d, y0, y1 + par, m, open);
  const [a, c] = [w / 2, d / 2];
  const top = y1 + par;
  if (b.lod === 2) {
    b.quad([x - a, top, z + c], [x + a, top, z + c], [x + a, top, z - c], [x - a, top, z - c], ROOF);
    return;
  }
  const t = 0.26;
  b.quad([x - a + t, y1, z + c - t], [x + a - t, y1, z + c - t], [x + a - t, y1, z - c + t], [x - a + t, y1, z - c + t], ROOF);
  const o: V2[] = [[-a, c], [a, c], [a, -c], [-a, -c]];
  const i: V2[] = [[-a + t, c - t], [a - t, c - t], [a - t, -c + t], [-a + t, -c + t]];
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4;
    b.quad([x + o[k][0], top, z + o[k][1]], [x + o[j][0], top, z + o[j][1]], [x + i[j][0], top, z + i[j][1]], [x + i[k][0], top, z + i[k][1]], m);
    b.quad([x + i[j][0], y1, z + i[j][1]], [x + i[k][0], y1, z + i[k][1]], [x + i[k][0], top, z + i[k][1]], [x + i[j][0], top, z + i[j][1]], shaded(m, 0.95));
  }
}

function dome(b: Build, x: number, z: number, r: number, y: number, m: Skin, k = 0.92): void {
  const n = [8, 5, 3][b.lod];
  b.lathe(x, z, Array.from({ length: n + 1 }, (_, i): V2 => [r * Math.cos((i / n) * Math.PI * 0.5), y + r * k * Math.sin((i / n) * Math.PI * 0.5)]), b.seg(20), m);
}

/** 桶形拱頂：拱軸沿深度方向，前後為半圓山牆 */
function barrel(b: Build, x: number, z: number, w: number, d: number, y0: number, y1: number, rise: number, front: readonly Opening[], back: readonly Opening[] = []): void {
  const n = [10, 6, 4][b.lod];
  const arch: V2[] = Array.from({ length: n + 1 }, (_, i): V2 => [w / 2 + Math.cos((i / n) * Math.PI) * (w / 2), y1 + Math.sin((i / n) * Math.PI) * rise]);
  const line: V2[] = [[0, y0], [w, y0], ...arch];
  b.facade([x - w / 2, z + d / 2], [x + w / 2, z + d / 2], y0, y1 + rise, LIME, { outline: line, open: front });
  b.facade([x + w / 2, z - d / 2], [x - w / 2, z - d / 2], y0, y1 + rise, LIME, { outline: line, open: back });
  b.grid(n, 1, (i, j) => { const a = (i / n) * Math.PI; return [[x - Math.cos(a) * (w / 2), y1 + Math.sin(a) * rise, z + (j ? -d / 2 : d / 2)], i * 0.8, j * d]; }, LIME);
}

/** 棚架：木柱、橫木與藤蔓 */
function pergola(b: Build, x: number, z: number, w: number, d: number, y: number, h: number): void {
  for (const s of [-1, 1]) for (const q of [-1, 1]) b.box(x + s * (w / 2 - 0.1), z + q * (d / 2 - 0.1), 0.16, 0.16, y - 0.2, y + h, OAK);
  if (b.lod < 2) for (let i = 0; i <= 5; i++) b.bar([x - w / 2 + (w * i) / 5, y + h, z - d / 2 - 0.2], [x - w / 2 + (w * i) / 5, y + h, z + d / 2 + 0.2], 0.1, 0.12, OAK);
  b.box(x, z, w * 0.94, d * 0.92, y + h + 0.05, y + h + 0.32, skin(M.leaf, 0x5c8a3e, { param: 1 }), { bottom: skin(M.leaf, 0x3c5a2c) });
}

function bougainvillea(b: Build, x: number, z: number, h: number): void {
  if (b.lod === 2) return;
  const n = b.seg(7);
  const green = skin(M.leaf, 0x55803a);
  // 綠葉底叢與沿牆攀高的花簇
  b.lathe(x, z, [[0.4, -0.1], [0.7, h * 0.16], [0.6, h * 0.42], [0, h * 0.56]], n, green);
  const blobs: ReadonlyArray<readonly [number, number, number, number, number]> = [[-0.45, 0.5, 0.05, 0.62, 0xc04488], [0.42, 0.62, -0.05, 0.6, 0xd15a9a], [-0.1, 0.86, -0.1, 0.66, 0xb43a7c], [0.75, 0.94, -0.2, 0.45, 0xcc5292]];
  for (const [dx, k, dz, r, tint] of b.lod ? blobs.slice(0, 3) : blobs) b.lathe(x + dx, z + dz, [[0, h * k - r * 0.75], [r * 0.85, h * k - r * 0.3], [r, h * k + r * 0.15], [r * 0.6, h * k + r * 0.6], [0, h * k + r * 0.75]], n, skin(M.leaf, tint));
}

export const GR_KIT: IsleKit = {
  /** 單層方屋：屋頂平台與外梯 */
  gr_house: {
    ...HOUSE, house: true, w: 9.5, d: 8,
    draw: (b) => {
      cube(b, -0.8, 0, 7.4, 7, -3.5, 3.3, LIME, [[{ u: 1.7, ...blueWin(0.95, 1.1, 2.3) }, door(4, 1.05, 2.25, BLUE), { u: 6, ...blueWin(0.95, 1.1, 2.3) }], spread(2, 7, blueWin(0.85, 1.2, 2.3)), spread(2, 7.4, blueWin(0.7, 1.6, 2.3)), spread(2, 7, blueWin(0.85, 1.2, 2.3))]);
      b.at(3.7, 0, 0, 0, () => b.stairs(0, 1.2, -2.4, 3.2, 3.3, 0, LIME));
      b.box(-2.6, -2, 0.7, 0.7, 3.3, 4.9, LIME);
      pergola(b, -1.4, 1.2, 4, 3, 3.3, 2.1);
    },
  },
  /** 兩層退縮方屋 */
  gr_house2: {
    ...HOUSE, house: true, w: 10, d: 9,
    draw: (b) => {
      cube(b, 0, 0, 9.6, 8.6, -4, 3.4, LIME, [[{ u: 1.6, ...blueWin(0.95, 1.1, 2.3) }, door(4.6, 1.1, 2.3, BLUE, { arch: 0.4 }), { u: 7.8, ...blueWin(0.95, 1.1, 2.3) }], spread(2, 8.6, blueWin(0.85, 1.2, 2.3)), spread(2, 9.6, blueWin(0.7, 1.6, 2.3)), spread(2, 8.6, blueWin(0.85, 1.2, 2.3))]);
      cube(b, -1.6, -1.7, 6.4, 5.2, 3.4, 6.5, LIME, [[door(1.5, 1, 5.7, BLUE, { y0: 3.45 }), { u: 4.4, ...blueWin(1, 4.4, 5.6) }], spread(1, 5.2, blueWin(0.9, 4.4, 5.6)), spread(2, 6.4, blueWin(0.7, 4.7, 5.5)), spread(1, 5.2, blueWin(0.9, 4.4, 5.6))]);
      bougainvillea(b, -4.4, 4.7, 3.2);
      b.rail([[-4.6, 3.95, 4.2], [4.6, 3.95, 4.2]], 0.5, skin(M.timber, BLUE), 1.2, 0.05);
    },
  },
  /** 三層錯落的合院群 */
  gr_house3: {
    ...HOUSE, house: true, w: 14, d: 11,
    draw: (b) => {
      cube(b, 2, 0, 10, 10, -4.5, 3.5, LIME, [[...spread(2, 6, blueWin(0.95, 1.1, 2.4)), door(7.6, 1.2, 2.3, BLUE, { arch: 0.5 })], spread(3, 10, blueWin(0.85, 1.2, 2.3)), spread(3, 10, blueWin(0.7, 1.6, 2.3)), undefined]);
      cube(b, -4.6, -1, 4.4, 8, -4.5, 5, LIME, [spread(1, 4.4, blueWin(1, 3, 4.2)), undefined, spread(1, 4.4, blueWin(0.7, 3.2, 4.2)), spread(2, 8, blueWin(0.85, 3, 4.2))]);
      cube(b, 3.4, -2, 6, 5.4, 3.5, 6.8, LIME, [spread(2, 6, blueWin(1, 4.6, 5.9)), spread(1, 5.4, blueWin(0.9, 4.6, 5.9)), spread(2, 6, blueWin(0.7, 4.8, 5.8)), undefined]);
      pergola(b, -0.8, 2.6, 3.8, 3.4, 3.5, 2.2);
      bougainvillea(b, 0.6, 5.4, 2.9);
      b.box(-4.6, -3, 0.8, 0.8, 5, 6.7, LIME);
    },
  },
  /** 一室小屋：填在大屋之間，屋頂是上層人家的露臺 */
  gr_cell: {
    ...HOUSE, house: true, w: 5.4, d: 5.2,
    draw: (b) => {
      cube(b, 0, 0, 5, 4.8, -4, 3, LIME, [[door(1.3, 1, 2.2, BLUE), { u: 3.4, ...blueWin(0.85, 1.1, 2.2) }], spread(1, 4.8, blueWin(0.8, 1.2, 2.2)), undefined, spread(1, 4.8, blueWin(0.8, 1.2, 2.2))]);
      b.box(1.7, -1.6, 0.6, 0.6, 3, 4.3, LIME);
    },
  },
  /** 並排的兩座拱頂：一長一短，前方小院 */
  gr_twin: {
    ...HOUSE, house: true, w: 10.4, d: 10,
    draw: (b) => {
      const w = 4.9;
      const eye: Opening = { u: w / 2, w: 0.7, y0: 3.8, y1: 4.1, arch: 0.32, fill: glass(BLUE, PANES.two) };
      const win = blueWin(0.8, 1.2, 2.3, { shutter: undefined });
      barrel(b, -2.5, 0, w, 9.6, -3.5, 3.1, 1.75, [door(1.6, 1.05, 2.25, BLUE, { arch: 0.4 }), { u: 3.5, ...win }, eye], [{ u: w / 2, ...win }]);
      barrel(b, 2.5, -1.3, w, 7, -3.5, 2.8, 1.75, [{ u: 1.4, ...win }, { u: 3.4, ...win }], [{ u: w / 2, ...win }]);
      b.facade([4.95, 2.2], [4.95, -4.8], -3.5, 2.8, LIME, { open: spread(2, 7, win) });
      b.facade([-4.95, -4.8], [-4.95, 4.8], -3.5, 3.1, LIME, { open: spread(2, 9.6, win) });
      b.facade([-0.05, 4.8], [-0.05, 2.2], -3.5, 3.1, LIME);
      b.box(2.5, 4.6, 4.9, 0.3, -3.5, 1, LIME);
      b.box(4.8, 3.4, 0.3, 2.4, -3.5, 1, LIME);
      bougainvillea(b, 4.1, 3.9, 2.6);
    },
  },
  /** 新古典式兩層宅：粉彩牆、白色轉角與簷線、紅瓦四坡頂 */
  gr_neo: {
    ...HOUSE, house: true, w: 9.6, d: 8.6,
    draw: (b) => {
      const trim = skin(M.ashlar, 0xf1ebdc);
      const wall = skin(M.plaster, 0xf2e6cb, { paint: true });
      const w = blueWin(0.95, 1.1, 2.6, { trim });
      const up = blueWin(0.95, 4.5, 6.1, { trim });
      b.walls(0, 0, 8.8, 7.8, -4, 7, wall, [[{ u: 1.6, ...w }, door(4.4, 1.2, 2.5, BLUE, { trim }), { u: 7.2, ...w }, { u: 1.6, ...up }, { u: 4.4, w: 1.1, y0: 3.75, y1: 6.1, fill: glass(BLUE, PANES.six), trim }, { u: 7.2, ...up }], spread(2, 7.8, up), spread(3, 8.8, up), spread(2, 7.8, up)]);
      b.box(0, 0, 9.2, 8.2, 6.85, 7.15, trim, { bottom: shaded(trim, 0.6) });
      b.hip(0, 0, 8.8, 7.8, 7.15, 9.1, 1.4, REDTILE, { eave: 0.35, under: shaded(trim, 0.6) });
      if (b.lod < 2) {
        b.box(0, 0, 9, 8, 3.45, 3.65, trim);
        for (const s of [-1, 1]) b.box(s * 4.3, 3.82, 0.45, 0.24, -3.5, 6.85, trim);
        // 二樓陽台
        b.box(0, 4.4, 2.4, 1, 3.6, 3.75, trim, { bottom: shaded(trim, 0.6) });
        b.rail([[-1.15, 3.75, 3.95], [-1.15, 3.75, 4.85], [1.15, 3.75, 4.85], [1.15, 3.75, 3.95]], 0.9, IRON, 0.4, 0.04);
      }
    },
  },
  /** L 形小院：矮屋、院牆拱門與屋頂平台 */
  gr_court: {
    ...HOUSE, house: true, w: 11.6, d: 11,
    draw: (b) => {
      const win = blueWin(0.9, 1.1, 2.3);
      cube(b, -3.4, 0, 4.4, 10.4, -4, 3.3, LIME, [spread(1, 4.4, win), spread(1, 10.4, win), spread(1, 4.4, blueWin(0.7, 1.6, 2.3)), spread(3, 10.4, win)]);
      cube(b, 2.2, -2.9, 6.8, 4.6, -4, 4.3, LIME, [[door(1.6, 1, 2.2, BLUE), { u: 4.4, ...win }], spread(1, 4.6, win), spread(2, 6.8, blueWin(0.7, 1.6, 2.3)), undefined]);
      b.walls(2.2, 4.9, 6.8, 0.4, -4, 2.2, LIME, [[{ u: 3.4, w: 1.2, y0: 0.02, y1: 1.4, arch: 0.55, fill: skin(M.plank, BLUE), deep: 0.2 }]]);
      b.box(5.4, 2.1, 0.4, 5.4, -4, 2.2, LIME);
      pergola(b, 0.8, 0.9, 3.6, 2.8, 0, 2.4);
      b.at(-0.7, 0, 1.4, 0, () => b.stairs(-0.1, 0.9, -2, 2.6, 3.3, 0.1, LIME));
      b.lathe(-3.6, -3.4, [[0.3, 3.3], [0.3, 4.7], [0.45, 4.9], [0, 5.3]], b.seg(8), LIME);
    },
  },
  /** 三層疊落的方屋：每層退縮成露臺，外梯相連 */
  gr_stack: {
    ...HOUSE, house: true, w: 11.4, d: 9.4,
    draw: (b) => {
      cube(b, 0, 0, 11, 9, -4.5, 3.4, LIME, [[...spread(2, 5, blueWin(0.95, 1.1, 2.3)), door(6.2, 1.2, 2.3, BLUE, { arch: 0.5 }), { u: 9, w: 2.2, y0: 0.1, y1: 1.7, arch: 1, fill: DARK, deep: 0.9 }], spread(2, 9, blueWin(0.85, 1.2, 2.3)), spread(3, 11, blueWin(0.7, 1.6, 2.3)), spread(2, 9, blueWin(0.85, 1.2, 2.3))]);
      cube(b, 1.4, -1.3, 7.8, 6, 3.4, 6.6, LIME, [[door(1.4, 1, 5.7, BLUE, { y0: 3.45 }), ...spread(2, 7.8, blueWin(0.95, 4.5, 5.7)).slice(1)], spread(2, 6, blueWin(0.85, 4.5, 5.6)), spread(2, 7.8, blueWin(0.7, 4.8, 5.6)), spread(1, 6, blueWin(0.85, 4.5, 5.6))]);
      cube(b, 2.9, -2, 4.4, 4.4, 6.6, 9.4, LIME, [[door(1.2, 0.95, 8.8, BLUE, { y0: 6.65 }), { u: 3.2, ...blueWin(0.8, 7.6, 8.7) }], spread(1, 4.4, blueWin(0.8, 7.6, 8.6)), undefined, spread(1, 4.4, blueWin(0.8, 7.6, 8.6))], 0.4);
      pergola(b, -3.7, -1.8, 2.6, 4, 3.4, 2.2);
      bougainvillea(b, -5, 4.9, 3);
    },
  },
  /** 藍頂小屋：圓頂與單鐘拱（不含宗教符號） */
  gr_rotunda: {
    ...HOUSE, house: true, farM: 14000, w: 8.6, d: 12,
    draw: (b) => {
      const blue = skin(M.plaster, 0x2f6fb0);
      cube(b, 0, 0, 7.6, 7.6, -4.5, 4.6, LIME, [[door(3.8, 1.3, 2.4, BLUE, { arch: 0.6 })], spread(1, 7.6, { w: 0.8, y0: 2, y1: 3.2, arch: 0.4, fill: glass(BLUE, PANES.four) }), undefined, spread(1, 7.6, { w: 0.8, y0: 2, y1: 3.2, arch: 0.4, fill: glass(BLUE, PANES.four) })], 0.4);
      b.lathe(0, -3.8, [[2.4, -4.5], [2.4, 3.6]], b.seg(14), LIME, { from: 90, to: 270 });
      b.lathe(0, -3.8, [[2.4, 3.6], [1.7, 4.7], [0, 5.2]], b.seg(14), blue, { from: 90, to: 270 });
      b.lathe(0, 0, [[3, 4.6], [3, 6.2], [3.2, 6.3], [3.2, 6.5], [3, 6.5]], b.seg(18), LIME);
      dome(b, 0, 0, 3, 6.5, blue, 0.96);
      b.lathe(0, 0, [[0.4, 9.2], [0.4, 9.7], [0, 10.1]], 8, LIME);
      // 正面上方的單鐘拱
      const line: V2[] = [[0, 0], [2.4, 0], [2.4, 2.1], [1.9, 2.9], [1.2, 3.2], [0.5, 2.9], [0, 2.1]];
      const bell: Opening[] = [{ u: 1.2, w: 1, y0: 5.6, y1: 6.7, arch: 0.5, fill: null, deep: 0.5 }];
      const out = line.map(([u, v]): V2 => [u, v + 4.9]);
      b.facade([-1.2, 3.75], [1.2, 3.75], 4.9, 8.1, LIME, { outline: out, open: bell });
      b.facade([1.2, 3.25], [-1.2, 3.25], 4.9, 8.1, LIME, { outline: out, open: bell.map((o) => ({ ...o, deep: 0 })) });
      for (let i = 1; i < out.length; i++) { const [p, q] = [out[i], out[(i + 1) % out.length]]; b.quad([p[0] - 1.2, p[1], 3.75], [p[0] - 1.2, p[1], 3.25], [q[0] - 1.2, q[1], 3.25], [q[0] - 1.2, q[1], 3.75], shaded(LIME, 0.97)); }
      if (b.lod < 2) b.lathe(0, 3.5, [[0.34, 5.75], [0.26, 6], [0.2, 6.35], [0, 6.5]], b.seg(10), skin(M.metal, 0xa9874a));
    },
  },
  /** 桶形拱頂屋 */
  gr_vault: {
    ...HOUSE, house: true, w: 7, d: 10,
    draw: (b) => {
      const w = 6.4;
      const n = [10, 6, 4][b.lod];
      const arch: V2[] = Array.from({ length: n + 1 }, (_, i): V2 => [w / 2 - Math.cos(Math.PI - (i / n) * Math.PI) * (w / 2), 3 + Math.sin((i / n) * Math.PI) * 2.1]);
      const line: V2[] = [[0, -3.5], [w, -3.5], ...arch];
      b.facade([-w / 2, 4.8], [w / 2, 4.8], -3.5, 5, LIME, { outline: line, open: [door(3.2, 1.15, 2.3, BLUE, { arch: 0.45 }), { u: 1.35, ...blueWin(0.75, 1.2, 2.3, { shutter: undefined }) }, { u: 5.05, ...blueWin(0.75, 1.2, 2.3, { shutter: undefined }) }, { u: 3.2, w: 0.8, y0: 3.7, y1: 4.1, arch: 0.35, fill: glass(BLUE, PANES.two) }] });
      b.facade([w / 2, -4.8], [-w / 2, -4.8], -3.5, 5, LIME, { outline: line, open: [{ u: 3.2, ...blueWin(0.8, 1.4, 2.4) }] });
      b.facade([w / 2, 4.8], [w / 2, -4.8], -3.5, 3, LIME, { open: spread(2, 9.6, blueWin(0.8, 1.2, 2.3)) });
      b.facade([-w / 2, -4.8], [-w / 2, 4.8], -3.5, 3, LIME, { open: spread(2, 9.6, blueWin(0.8, 1.2, 2.3)) });
      b.grid(n, 1, (i, j) => { const a = (i / n) * Math.PI; return [[-Math.cos(a) * (w / 2), 3 + Math.sin(a) * 2.1, j ? -4.8 : 4.8], i * 0.8, j * 9.6]; }, LIME);
    },
  },
  /** 港邊酒館：柱廊、布棚與露天座 */
  gr_taverna: {
    ...HOUSE, house: true, w: 13, d: 13, lamps: [[-4, 2.6, 5.5], [4, 2.6, 5.5]],
    draw: (b) => {
      cube(b, 0, -2.4, 12, 7.6, -3.5, 3.5, LIME, [[...spread(3, 12, { w: 1.9, y0: 0.05, y1: 1.9, arch: 0.8, fill: glass(BLUE, PANES.eight), deep: 0.3 })], spread(2, 7.6, blueWin(0.9, 1.2, 2.3)), spread(3, 12, blueWin(0.7, 1.6, 2.3)), spread(2, 7.6, blueWin(0.9, 1.2, 2.3))]);
      cube(b, 2.4, -3.2, 6.4, 5.4, 3.5, 6.6, LIME, [spread(2, 6.4, blueWin(1, 4.5, 5.7)), spread(1, 5.4, blueWin(0.9, 4.5, 5.7)), spread(2, 6.4, blueWin(0.7, 4.8, 5.6)), spread(1, 5.4, blueWin(0.9, 4.5, 5.7))]);
      const awn = skin(M.cloth, 0x2f6ba6, { param: 5 });
      b.quad([-6, 2.55, 5.4], [6, 2.55, 5.4], [6, 3.3, 1.45], [-6, 3.3, 1.45], awn);
      b.quad([6, 2.5, 5.4], [-6, 2.5, 5.4], [-6, 3.25, 1.45], [6, 3.25, 1.45], shaded(awn, 0.6));
      for (const x of [-5.8, -2, 2, 5.8]) b.box(x, 5.2, 0.12, 0.12, -0.3, 2.6, skin(M.timber, 0xeeeade));
      if (b.lod < 2) for (let i = 0; i < 6; i++) {
        const [x, z] = [-4.8 + (i % 4) * 3.1 + (i > 3 ? 1.5 : 0), 2.7 + (i > 3 ? 1.6 : 0)];
        b.box(x, z, 0.8, 0.8, 0.7, 0.76, skin(M.plank, 0xe9e4d6));
        b.box(x, z, 0.1, 0.1, 0, 0.7, OAK);
        for (const s of [-1, 1]) { b.box(x + s * 0.75, z, 0.4, 0.4, 0, 0.45, skin(M.plank, BLUE)); b.box(x + s * 0.93, z, 0.05, 0.4, 0.45, 0.92, skin(M.plank, BLUE)); }
      }
    },
  },
  /** 主建築：藍色圓頂廳與柱廊（不含宗教符號） */
  gr_dome: {
    ...LARGE, house: true, w: 26, d: 26, lamps: [[-7, 3.2, 12], [7, 3.2, 12]],
    draw: (b) => {
      const blue = skin(M.plaster, 0x2f6fb0);
      const pale = skin(M.ashlar, 0xe9e2d2);
      b.box(0, 1, 25, 24, -5, 0.45, pale, { top: FLOOR });
      b.stairs(0, 9, 13, 14.8, 0.45, -0.6, pale);
      cube(b, 0, 0, 15, 15, 0.45, 8, LIME, [undefined, spread(3, 15, { w: 1.1, y0: 3.4, y1: 5.6, arch: 0.55, fill: glass(BLUE, PANES.eight) }), spread(3, 15, { w: 1.1, y0: 3.4, y1: 5.6, arch: 0.55, fill: glass(BLUE, PANES.eight) }), spread(3, 15, { w: 1.1, y0: 3.4, y1: 5.6, arch: 0.55, fill: glass(BLUE, PANES.eight) })]);
      // 半圓後堂與四角小圓頂
      for (const [x, z] of [[-9, 0], [9, 0]] as V2[]) cube(b, x, z, 4.6, 10, 0.45, 5, LIME, [undefined, spread(2, 10, { w: 0.9, y0: 2, y1: 3.6, arch: 0.45, fill: glass(BLUE, PANES.four) }), undefined, spread(2, 10, { w: 0.9, y0: 2, y1: 3.6, arch: 0.45, fill: glass(BLUE, PANES.four) })]);
      b.lathe(0, -7.5, [[4.4, 0.45], [4.4, 6], [4.6, 6.1], [4.6, 6.5]], b.seg(18), LIME, { from: 90, to: 270 });
      b.lathe(0, -7.5, [[4.4, 6.5], [3.9, 7.8], [2.4, 9], [0, 9.5]], b.seg(18), blue, { from: 90, to: 270 });
      const drum = 5.4;
      b.lathe(0, 0, [[drum, 8], [drum, 11.6], [drum + 0.35, 11.7], [drum + 0.35, 12.1], [drum, 12.1]], b.seg(24), LIME);
      if (b.lod < 2) for (let k = 0; k < 12; k++) b.at(0, 0, 0, k * 30, () => b.facade([-0.55, drum + 0.06], [0.55, drum + 0.06], 8.8, 11.4, LIME, { open: [{ u: 0.55, w: 0.75, y0: 9, y1: 10.7, arch: 0.38, fill: glass(BLUE, PANES.four), deep: 0.05 }] }));
      dome(b, 0, 0, drum, 12.1, blue, 0.94);
      b.lathe(0, 0, [[0.7, 17], [0.7, 17.9], [0.85, 18], [0.4, 18.6], [0, 18.9]], 10, LIME);
      for (const [x, z] of [[-5.6, 5.6], [5.6, 5.6], [-5.6, -5.6], [5.6, -5.6]] as V2[]) {
        b.lathe(x, z, [[1.5, 8.4], [1.5, 9.9], [1.65, 10]], b.seg(12), LIME);
        dome(b, x, z, 1.6, 10, blue);
      }
      // 前方柱廊：五道拱
      b.facade([-11.3, 11.4], [11.3, 11.4], 0.45, 5.4, LIME, { open: spread(5, 22.6, { w: 3.2, y0: 0.45, y1: 2.6, arch: 1.5, fill: null, deep: 0.7 }, 0.4) });
      b.facade([11.3, 10.7], [-11.3, 10.7], 0.45, 5.4, LIME, { open: spread(5, 22.6, { w: 3.2, y0: 0.45, y1: 2.6, arch: 1.5, fill: null, deep: 0 }, 0.4) });
      for (const s of [-1, 1]) b.box(s * 11.05, 9.4, 0.5, 4, 0.45, 5.4, LIME);
      b.box(0, 9.5, 23.2, 4.6, 5.4, 5.9, LIME, { bottom: shaded(LIME, 0.7) });
      b.facade([-7.5, 7.56], [7.5, 7.56], 0.45, 5.3, LIME, { open: [{ u: 7.5, w: 2.6, y0: 0.46, y1: 3, arch: 1.3, fill: skin(M.plank, BLUE), deep: 0.05 }, { u: 2.8, w: 1.1, y0: 1.8, y1: 3.4, arch: 0.5, fill: glass(BLUE, PANES.four), deep: 0.05 }, { u: 12.2, w: 1.1, y0: 1.8, y1: 3.4, arch: 0.5, fill: glass(BLUE, PANES.four), deep: 0.05 }] });
    },
  },
  /** 鐘牆：三口鐘的拱形牆 */
  gr_bell: {
    ...HOUSE, farM: 12000, w: 6, d: 3,
    draw: (b) => {
      const line: V2[] = [[0, -3], [5.6, -3], [5.6, 6.6], [4.6, 6.6], [4.1, 9], [3.4, 9.2], [2.8, 10], [2.2, 9.2], [1.5, 9], [1, 6.6], [0, 6.6]];
      const bells: Opening[] = [...[1.65, 3.95].map((u) => ({ u, w: 1.1, y0: 4, y1: 5.4, arch: 0.55, fill: null, deep: 1.1 })), { u: 2.8, w: 1.1, y0: 7, y1: 8.1, arch: 0.55, fill: null, deep: 1.1 }, { u: 2.8, w: 1.7, y0: 0, y1: 1.9, arch: 0.85, fill: null, deep: 1.1 }];
      b.facade([-2.8, 0.55], [2.8, 0.55], -3, 10, LIME, { outline: line, open: bells });
      b.facade([2.8, -0.55], [-2.8, -0.55], -3, 10, LIME, { outline: line.map(([u, v]): V2 => [5.6 - u, v]), open: bells.map((o) => ({ ...o, u: 5.6 - o.u, deep: 0 })) });
      const e = line.slice(1);
      for (let i = 0; i < e.length; i++) { const [p, q] = [e[i], e[(i + 1) % e.length]]; if (i < e.length - 1) b.quad([p[0] - 2.8, p[1], 0.55], [p[0] - 2.8, p[1], -0.55], [q[0] - 2.8, q[1], -0.55], [q[0] - 2.8, q[1], 0.55], shaded(LIME, 0.97)); }
      b.quad([-2.8, -3, -0.55], [-2.8, -3, 0.55], [-2.8, 6.6, 0.55], [-2.8, 6.6, -0.55], LIME);
      if (b.lod < 2) for (const [x, y] of [[-1.15, 5.3], [1.15, 5.3], [0, 8]] as V2[]) b.lathe(x, 0, [[0.38, y - 0.75], [0.3, y - 0.5], [0.24, y - 0.15], [0, y]], b.seg(10), skin(M.metal, 0xa9874a));
    },
  },
  /** 帆布風車：圓柱石身、茅草錐頂 */
  gr_mill: {
    ...LARGE, farM: 16000, w: 9, d: 9,
    draw: (b) => {
      b.lathe(0, 0, [[3.5, -4], [3.4, 0], [3.1, 7.4]], b.seg(20), LIME);
      b.lathe(0, 0, [[3.7, 7.1], [3.5, 7.5], [1.8, 9.6], [0, 10.8]], b.seg(18), skin(M.thatch, 0x8d7a5c));
      b.at(0, 0, 0, 65, () => b.facade([-0.7, 3.5], [0.7, 3.5], 0, 2.7, LIME, { open: [door(0.7, 1, 2.1, BLUE, { deep: 0.05 })] }));
      for (const [a, y] of [[-60, 3], [120, 5], [20, 5.2]] as V2[]) b.at(0, 0, 0, a, () => b.box(0, 3.22 - y * 0.03, 0.55, 0.2, y, y + 0.7, skin(M.plank, BLUE)));
      b.bar([0, 7.9, 1.2], [0, 8, 4.4], 0.34, 0.34, OAK, true);
    },
    spin: { part: 'gr_sails', hub: [0, 8, 4.3], rps: 0.25 },
  },
  gr_sails: {
    ...LARGE, farM: 16000, w: 0, d: 0,
    draw: (b) => {
      const r = 5.6;
      const n = b.lod === 2 ? 8 : 12;
      const cloth = skin(M.cloth, 0xf0eadb);
      const p = (a: number, q: number, z = 0): V3 => [Math.sin(a) * q, Math.cos(a) * q, z];
      for (let i = 0; i < n; i++) {
        const [a, c] = [(i / n) * 6.2832, ((i + 0.62) / n) * 6.2832];
        b.bar(p(a, 0), p(a, r), 0.11, 0.11, OAK);
        if (b.lod < 2) b.bar(p(a, r), p(a + 6.2832 / n, r), 0.03, 0.03, IRON);
        b.tri(p(a, 0.7, 0.03), p(c, r * 0.9, 0.25), p(a, r * 0.97, 0.03), cloth);
        b.tri(p(a, 0.7, 0.02), p(a, r * 0.97, 0.02), p(c, r * 0.9, 0.24), shaded(cloth, 0.8));
      }
      b.lathe(0, 0, [[0, 0]], 4, OAK);
      b.box(0, 0, 0.5, 0.7, -0.25, 0.25, DARKWOOD);
    },
  },
  /** 鴿舍塔：上層有幾何孔洞 */
  gr_dovecote: {
    ...HOUSE, farM: 5000, w: 5, d: 5,
    draw: (b) => {
      const s = skin(M.rubble, 0xb9ab92);
      const tri = (y: number): Opening[] => spread(4, 4.6, { w: 0.42, y0: y, y1: y + 0.45, arch: 0.35, pointed: true, fill: DARK, deep: 0.2, upTo: 1 }, 0.3);
      b.walls(0, 0, 4.6, 4.6, -3, 3.4, s, [[door(2.3, 0.9, 1.9, 0x6b5a45)]]);
      b.walls(0, 0, 4.6, 4.6, 3.4, 6.6, LIME, [[...tri(3.8), ...tri(4.7), ...tri(5.6)], [...tri(3.8), ...tri(4.7), ...tri(5.6)], undefined, [...tri(3.8), ...tri(4.7), ...tri(5.6)]]);
      b.box(0, 0, 5, 5, 6.6, 6.75, s);
      for (const x of [-2.2, 2.2]) for (const z of [-2.2, 2.2]) b.lathe(x, z, [[0.24, 6.75], [0, 7.6]], 4, LIME, { hard: true, turn: 45 });
    },
  },
  gr_table: {
    ...SMALL, farM: 700, w: 3, d: 3,
    draw: (b) => {
      b.lathe(0, 0, [[0.05, 0], [0.05, 2.3]], 6, OAK);
      b.lathe(0, 0, [[1.7, 2.15], [0, 2.75]], b.seg(8), skin(M.cloth, 0xf2ecdc), { hard: true });
      b.lathe(0, 0, [[0.55, 0.68], [0.55, 0.74], [0, 0.74]], b.seg(10), skin(M.plank, 0xe9e4d6));
      for (const [x, z] of [[1, 0], [-1, 0.2], [0.1, 1]] as V2[]) b.box(x, z, 0.4, 0.4, -0.2, 0.45, skin(M.plank, BLUE));
    },
  },
  /** 乾砌石小屋：梯田間的農具間 */
  gr_shed: {
    ...HOUSE, farM: 3500, w: 6, d: 5,
    draw: (b) => {
      b.walls(0, 0, 5.4, 4.2, -2.5, 2.5, RUBBLE, [[door(2.7, 1, 1.9, 0x5b6e7c)], spread(1, 4.2, { w: 0.5, y0: 1.3, y1: 1.8, fill: DARK })]);
      b.box(0, 0, 5.8, 4.6, 2.5, 2.75, STONE);
    },
  },
};
