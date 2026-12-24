import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { DARK, DARKWOOD, door, HOUSE, LARGE, OAK, SMALL, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 沙丘島：穹頂大廳與拱廊、土屋、捕風塔、市集、商隊旅店 */
/** 土牆：乘上各棟的塗裝色（聚落配置的 tints） */
const MUD = skin(M.adobe, 0xd0a878, { paint: true });
const MUD2 = skin(M.adobe, 0xc29468, { paint: true });
const MUD3 = skin(M.adobe, 0xdcbf94, { paint: true });
/** 屋頂平台：每棟的灰土深淺不同（isleMaterial.ts 依棟的亂數選） */
const ROOF = skin(M.adobe, 0xcdae82, { param: 1 });
const TURQ = skin(M.tile, 0x2f8f9a, { param: 1 });
const TURQ_PLAIN = skin(M.tile, 0x2c8794);
const SAND = skin(M.ashlar, 0xd8bd8e);
const SCREEN = skin(M.shoji, 0x6b4a30, { param: 6 });
const POLE = skin(M.timber, 0x6e5238);

const slit = (w: number, y0: number, y1: number): Omit<Opening, 'u'> => ({ w, y0, y1, arch: w * 0.55, pointed: true, fill: SCREEN, deep: 0.28 });

/** 土屋方盒：牆面略內斜、女兒牆與伸出的木梁 */
function block(b: Build, x: number, z: number, w: number, d: number, y0: number, y1: number, m: Skin, open: ReadonlyArray<readonly Opening[] | undefined> = [], par = 0.7): void {
  b.walls(x, z, w, d, y0, y1 + par, m, open);
  const [a, c, t] = [w / 2, d / 2, 0.35];
  const top = y1 + par;
  if (b.lod === 2) { b.quad([x - a, top, z + c], [x + a, top, z + c], [x + a, top, z - c], [x - a, top, z - c], ROOF); return; }
  b.quad([x - a + t, y1, z + c - t], [x + a - t, y1, z + c - t], [x + a - t, y1, z - c + t], [x - a + t, y1, z - c + t], ROOF);
  const o: V2[] = [[-a, c], [a, c], [a, -c], [-a, -c]];
  const i: V2[] = [[-a + t, c - t], [a - t, c - t], [a - t, -c + t], [-a + t, -c + t]];
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4;
    b.quad([x + o[k][0], top, z + o[k][1]], [x + o[j][0], top, z + o[j][1]], [x + i[j][0], top, z + i[j][1]], [x + i[k][0], top, z + i[k][1]], m);
    b.quad([x + i[j][0], y1, z + i[j][1]], [x + i[k][0], y1, z + i[k][1]], [x + i[k][0], top, z + i[k][1]], [x + i[j][0], top, z + i[j][1]], shaded(m, 0.9));
  }
  if (b.lod) return;
  for (let k = 0; k < Math.floor(w / 1.1); k++) b.bar([x - a + 0.6 + k * 1.1, y1 - 0.25, z + c - 0.1], [x - a + 0.6 + k * 1.1, y1 - 0.25, z + c + 0.45], 0.16, 0.16, POLE, true);
  // 牆角的階狀雉堞
  for (const [p, q] of o) b.box(x + p * 0.97, z + q * 0.97, 0.7, 0.7, top, top + 0.55, m);
}

/** 捕風塔：四面直向通風口 */
function badgir(b: Build, x: number, z: number, w: number, y0: number, y1: number, m: Skin): void {
  b.walls(x, z, w, w, y0, y1, m, [0, 1, 2, 3].map(() => spread(3, w, { w: w / 3 - 0.3, y0: y1 - (y1 - y0) * 0.42, y1: y1 - 0.7, arch: b.lod ? 0 : 0.22, pointed: true, fill: DARK, deep: b.lod ? 0 : 0.35 }, 0.12)));
  b.box(x, z, w + 0.36, w + 0.36, y1, y1 + 0.3, m, { bottom: shaded(m, 0.6) });
  if (b.lod < 2) { b.box(x, z, w + 0.24, w + 0.24, y1 - (y1 - y0) * 0.46, y1 - (y1 - y0) * 0.43, m); for (const s of [-1, 1]) b.bar([x + s * w * 0.3, y1 - 0.4, z - w / 2 - 0.5], [x + s * w * 0.3, y1 - 0.4, z + w / 2 + 0.5], 0.13, 0.13, POLE, true); }
}

/** 尖頂穹窿 */
function onion(b: Build, x: number, z: number, r: number, y: number, m: Skin, k = 1.2): void {
  // 民宅的小穹頂用較少的分段：直徑 3 公尺上下，近看仍圓順
  const small = r < 2;
  const n = (small ? [7, 4, 2] : [12, 7, 4])[b.lod];
  const prof: V2[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n; prof.push([r * (Math.cos(t * Math.PI * 0.5) ** 0.85) * (1 + 0.09 * Math.sin(Math.min(1, t * 2.4) * Math.PI)), y + r * k * (0.82 * Math.sin(t * Math.PI * 0.5) + 0.18 * t ** 3)]); }
  b.lathe(x, z, prof, b.seg(small ? 16 : 28), m);
  if (small && b.lod) return;
  b.lathe(x, z, [[0.12, y + r * k - 0.1], [0.3, y + r * k + 0.35], [0.08, y + r * k + 0.7], [0.18, y + r * k + 1], [0.02, y + r * k + 1.9]], 8, skin(M.metal, 0xd8a94a));
}

/** 高拱門廳：外框、尖拱與釉磚 */
function iwan(b: Build, w: number, h: number, z: number, y0: number, deep: number, m: Skin): void {
  b.box(0, z - 1, w, 2, y0, y0 + h, m, { top: SAND });
  b.facade([-w / 2 + 0.02, z + 0.04], [w / 2 - 0.02, z + 0.04], y0, y0 + h - 0.05, TURQ, { open: [{ u: w / 2 - 0.02, w: w * 0.62, y0: y0 + 0.02, y1: y0 + h * 0.48, arch: h * 0.34, pointed: true, fill: shaded(TURQ_PLAIN, 0.75), deep: Math.min(deep, 1.6), trim: SAND }] });
  b.quad([-w * 0.12, y0 + 0.03, z - 1.4], [w * 0.12, y0 + 0.03, z - 1.4], [w * 0.12, y0 + h * 0.34, z - 1.4], [-w * 0.12, y0 + h * 0.34, z - 1.4], skin(M.plank, 0x5a3b28));
  if (b.lod < 2) b.box(0, z, w * 0.24, 0.2, y0, y0 + h * 0.33, skin(M.plank, 0x5a3b28));
}

/** 穹頂大廳：大穹頂、四側小穹頂、高拱門廳、前庭拱廊與水池 */
function domeHall(b: Build): void {
  const pave = skin(M.cobble, 0xdcc9a2, { param: 9 });
  b.box(0, 6, 52, 62, -5, 0.6, SAND, { top: pave });
  b.at(0, 0, -10, 0, () => {
    b.walls(0, 0, 26, 22, 0.6, 11, MUD3, [spread(6, 26, slit(1.5, 5.6, 7.6)), spread(5, 22, slit(1.5, 3.4, 6)), spread(6, 26, slit(1.5, 3.4, 6)), spread(5, 22, slit(1.5, 3.4, 6))]);
    b.box(0, 0, 26.8, 22.8, 11, 11.8, SAND, { bottom: shaded(SAND, 0.6), top: MUD3 });
    b.box(0, 0, 17, 17, 11.8, 14, MUD3);
    b.lathe(0, 0, [[8.6, 14], [8, 15], [8, 18.4], [8.3, 18.6], [8.3, 19]], 16, MUD3, { hard: true });
    if (b.lod < 2) for (let k = 0; k < 16; k++) b.at(0, 0, 0, (k + 0.5) * 22.5, () => b.facade([-0.8, 7.95], [0.8, 7.95], 15.2, 18.2, TURQ, { open: [{ u: 0.8, w: 0.85, y0: 15.6, y1: 16.9, arch: 0.6, pointed: true, fill: glass(0x6b4a30, PANES.four), deep: 0.02 }] }));
    onion(b, 0, 0, 8.3, 19, TURQ, 1.16);
    for (const [x, z] of [[-10, 8], [10, 8], [-10, -8], [10, -8]] as V2[]) { b.lathe(x, z, [[2.4, 11.8], [2.4, 13.6], [2.55, 13.8]], 12, MUD3, { hard: true }); onion(b, x, z, 2.5, 13.8, TURQ_PLAIN, 1.2); }
    iwan(b, 11, 15.5, 12.2, 0.6, 2, SAND);
  });
  // 前庭拱廊
  const arc: Omit<Opening, 'u'> = { w: 2.5, y0: 0.62, y1: 2.8, arch: 1.5, pointed: true, fill: null, deep: 0.6 };
  for (const s of [-1, 1]) {
    b.at(s * 22, 0, 16, -s * 90, () => {
      b.facade([-20, 2], [20, 2], 0.6, 5.6, MUD3, { open: spread(11, 40, arc) });
      b.box(0, -2, 40, 0.6, 0.6, 5.6, MUD3);
      b.box(0, 0, 40, 4.6, 5.6, 6.1, SAND, { bottom: shaded(MUD3, 0.6) });
      if (b.lod < 2) for (let i = 0; i < 9; i++) b.lathe(-17.8 + i * 4.45, 0, [[1.7, 6.1], [1.4, 7], [0.7, 7.7], [0, 7.95]], b.seg(12), MUD3);
    });
  }
  b.facade([-24, 37], [-6, 37], 0.6, 5.6, MUD3, { open: spread(5, 18, arc) });
  b.facade([6, 37], [24, 37], 0.6, 5.6, MUD3, { open: spread(5, 18, arc) });
  for (const s of [-1, 1]) b.box(s * 15, 34.8, 18, 3.8, 5.6, 6.1, SAND, { bottom: shaded(MUD3, 0.6) });
  b.at(0, 0, 0, 0, () => iwan(b, 12, 10, 37.2, 0.6, 2, SAND));
  b.at(0, 0, 0, 180, () => b.facade([-6, -35.1], [6, -35.1], 0.6, 10.6, MUD3));
  // 水池
  b.box(0, 17, 7, 22, 0.6, 1, SAND, { top: skin(M.water, 0x3f7f8a) });
  // 細高瞭望塔兩座
  for (const s of [-1, 1]) b.at(s * 17.5, 0, 4.2, 0, () => {
    b.box(0, 0, 4.4, 4.4, -4, 7, SAND);
    b.lathe(0, 0, [[1.9, 7], [1.5, 22]], 12, MUD3, { hard: true });
    b.lathe(0, 0, [[1.55, 21.6], [2.6, 22.8], [2.6, 23.6], [1.2, 23.6]], 12, TURQ_PLAIN, { hard: true });
    b.lathe(0, 0, [[1.2, 23.6], [1.15, 27]], 8, SAND, { hard: true });
    onion(b, 0, 0, 1.45, 27, TURQ_PLAIN, 1.5);
    if (b.lod < 2) for (const y of [11, 15.6]) b.lathe(0, 0, [[1.86 - (y - 11) * 0.02, y], [1.84 - (y - 11) * 0.02, y + 0.9]], 12, TURQ, { hard: true });
  });
}

/** 商隊旅店：方形中庭、門樓與兩層拱龕 */
function caravanserai(b: Build): void {
  const [w, t] = [30, 6];
  for (let k = 0; k < 4; k++) b.at(0, 0, 0, k * 90, () => {
    b.facade([-w / 2, w / 2], [w / 2, w / 2], -3, 7.2, MUD, { open: spread(8, w, { w: 0.4, y0: 4.6, y1: 5.6, fill: DARK, upTo: 0 }).filter((_, i) => k || (i !== 3 && i !== 4)) });
    b.facade([w / 2 - t, w / 2 - t], [-w / 2 + t, w / 2 - t], 0.1, 7.2, MUD3, { open: [0, 1].flatMap((f) => spread(5, w - 2 * t, { w: 2.2, y0: 0.3 + f * 3.4, y1: 1.9 + f * 3.4, arch: 0.9, pointed: true, fill: DARK, deep: 0.8, upTo: 1 })) });
    b.quad([-w / 2, 6.6, w / 2], [w / 2, 6.6, w / 2], [w / 2 - t, 6.6, w / 2 - t], [-w / 2 + t, 6.6, w / 2 - t], shaded(MUD, 0.92));
    b.lathe(w / 2, w / 2, [[2.6, -3], [2.2, 8.2], [2.4, 8.4], [2.4, 9]], b.seg(14), MUD);
    b.disc(w / 2, w / 2, 8.8, 2.3, 10, shaded(MUD, 0.9));
  });
  b.quad([-w / 2 + t, 0.12, w / 2 - t], [w / 2 - t, 0.12, w / 2 - t], [w / 2 - t, 0.12, -w / 2 + t], [-w / 2 + t, 0.12, -w / 2 + t], skin(M.cobble, 0xcdb48a, { param: 8 }));
  iwan(b, 8, 11, w / 2 + 0.7, -0.4, 2, MUD3);
  b.lathe(0, 0, [[1.4, 0], [1.4, 0.8], [1.1, 0.8], [1.1, 0.4]], 10, SAND);
  b.disc(0, 0, 0.45, 1.1, 10, skin(M.water, 0x3f7f8a));
}

export const ME_KIT: IsleKit = {
  me_house: {
    ...HOUSE, house: true, w: 10, d: 9,
    draw: (b) => {
      block(b, 0, 0, 9, 8, -3, 3.4, MUD, [[door(3, 1.2, 2.1, 0x4f7a86, { arch: 0.4, deep: 0.4 }), { u: 6.4, ...slit(0.7, 1.7, 2.4) }], spread(2, 8, slit(0.5, 2, 2.5)), spread(2, 9, slit(0.5, 2, 2.5)), spread(2, 8, slit(0.5, 2, 2.5))]);
      block(b, -2, -1.6, 4.6, 4.4, 3.4, 6.1, MUD, [spread(2, 4.6, slit(0.6, 4.5, 5.1)), spread(1, 4.4, slit(0.6, 4.5, 5.1))]);
      if (b.lod < 2) for (const [x, z] of [[2.4, 2], [3.2, -2.4]] as V2[]) b.lathe(x, z, [[0.3, 3.4], [0.42, 3.8], [0.2, 4.2]], 7, skin(M.plaster, 0xa8603c));
    },
  },
  me_house2: {
    ...HOUSE, house: true, w: 12, d: 11, lamps: [[-2, 2.7, 5.6]],
    draw: (b) => {
      block(b, 1, 0, 9.6, 10, -3, 6.4, MUD2, [[door(2.7, 1.4, 2.3, 0x5a3b28, { arch: 0.6, deep: 0.45 }), ...[5.6, 8].map((u) => ({ u, ...slit(0.8, 1.6, 2.6) })), ...spread(3, 9.6, slit(0.95, 4, 5.2))], [...spread(3, 10, slit(0.7, 4.1, 5))], spread(3, 9.6, slit(0.6, 4.1, 5)), spread(3, 10, slit(0.7, 4.1, 5))]);
      badgir(b, -4.6, -2.2, 2.8, -3, 12.4, MUD2);
      // 二樓木格凸窗
      if (b.lod < 2) { b.walls(3.4, 5.5, 2.6, 1, 3.6, 6, TEAK_LATTICE, [spread(2, 2.6, { w: 1, y0: 3.9, y1: 5.7, fill: SCREEN, deep: 0.05 })]); b.box(3.4, 5.5, 2.9, 1.2, 6, 6.2, POLE); b.box(3.4, 5.5, 2.7, 1, 3.4, 3.6, POLE, { bottom: DARKWOOD }); }
    },
  },
  me_house3: {
    ...HOUSE, house: true, w: 14, d: 13,
    draw: (b) => {
      // 中庭住宅：三側房間、前牆門廊
      block(b, 0, -4, 13, 4.6, -3, 3.8, MUD3, [spread(4, 13, slit(0.9, 1.2, 2.2))]);
      block(b, -4.6, 2, 3.8, 7.6, -3, 3.5, MUD3, [spread(1, 3.8, slit(0.6, 1.8, 2.5)), spread(3, 7.6, slit(0.8, 1.2, 2.2)), undefined, spread(3, 7.6, slit(0.5, 2, 2.6))]);
      block(b, 4.6, 2, 3.8, 7.6, -3, 5.6, MUD3, [spread(1, 3.8, slit(0.8, 3.4, 4.6)), spread(3, 7.6, slit(0.6, 3.6, 4.5)), undefined, spread(3, 7.6, slit(0.8, 1.2, 2.2))]);
      b.walls(0, 5.5, 5.6, 0.5, -3, 3, MUD3, [[door(2.8, 1.5, 2, 0x4f7a86, { arch: 0.6, deep: 0.3 })]]);
      b.lathe(0, 0.6, [[1.6, 0], [1.6, 0.5], [1.35, 0.5]], 8, TURQ_PLAIN, { hard: true });
      b.disc(0, 0.6, 0.35, 1.4, 8, skin(M.water, 0x3f8f98));
      onion(b, -4.6, -4, 1.7, 4.2, MUD3, 1);
      onion(b, 4.6, -4, 1.7, 4.2, MUD3, 1);
    },
  },
  me_house4: {
    ...HOUSE, house: true, w: 8, d: 8,
    draw: (b) => {
      block(b, 0, 0, 7, 7, -3, 3.3, MUD3, [[door(3.5, 1.2, 2, 0x5a3b28, { arch: 0.5, deep: 0.4 })], spread(2, 7, slit(0.5, 1.9, 2.5)), undefined, spread(2, 7, slit(0.5, 1.9, 2.5))], 0.4);
      b.lathe(0, 0, [[3, 3.3], [2.9, 4.2], [2.3, 5.3], [1.2, 6.1], [0, 6.4]], b.seg(18), MUD3);
    },
  },
  /** 三道並排的筒形拱頂 */
  me_vault: {
    ...HOUSE, house: true, w: 11, d: 9.6,
    draw: (b) => {
      const [w, d] = [10.2, 8.8];
      const n = [8, 5, 3][b.lod];
      b.walls(0, 0, w, d, -3, 3.1, MUD2, [[...spread(2, 6.8, slit(0.7, 1.4, 2.3)), door(8.5, 1.3, 2.1, 0x4f7a86, { arch: 0.5, deep: 0.4 })], spread(2, d, slit(0.5, 1.9, 2.5)), spread(3, w, slit(0.5, 1.9, 2.5)), spread(2, d, slit(0.5, 1.9, 2.5))]);
      for (let k = 0; k < 3; k++) {
        const [r, x] = [w / 6, -w / 3 + (k * w) / 3];
        const arc = (i: number): V2 => [-Math.cos((i / n) * Math.PI) * r, 3.1 + Math.sin((i / n) * Math.PI) * 1.75];
        b.grid(n, 1, (i, j) => { const [u, y] = arc(i); return [[x + u, y, j ? -d / 2 : d / 2], i * 0.7, j * d]; }, MUD3);
        const line = Array.from({ length: n + 1 }, (_, i): V2 => [r - arc(i)[0], arc(i)[1]]);
        const eye: Opening = { u: r, w: 0.7, y0: 3.5, y1: 3.9, arch: 0.4, pointed: true, fill: SCREEN, deep: 0.15, upTo: 1 };
        for (const s of [1, -1]) b.facade([x - r * s, (s * d) / 2], [x + r * s, (s * d) / 2], 3.1, 4.9, MUD3, { outline: line, open: [eye] });
      }
    },
  },
  /** 屋頂有涼棚的退縮兩層屋，外梯通到屋頂 */
  me_awning: {
    ...HOUSE, house: true, w: 10.6, d: 9.6,
    draw: (b) => {
      block(b, 0, 0, 9.8, 8.6, -3, 3.3, MUD3, [[door(7.4, 1.2, 2.1, 0x5a3b28, { arch: 0.5, deep: 0.4 }), ...[1.8, 4.4].map((u) => ({ u, ...slit(0.8, 1.4, 2.4) }))], spread(3, 8.6, slit(0.5, 1.9, 2.5)), spread(3, 9.8, slit(0.5, 1.9, 2.5)), spread(3, 8.6, slit(0.5, 1.9, 2.5))], 0.9);
      block(b, -2.7, -1.9, 4.2, 4.6, 3.3, 6.2, MUD, [spread(2, 4.2, slit(0.7, 4.4, 5.2)), [door(2.3, 1, 5.3, 0x4f7a86, { y0: 3.35 })], undefined, spread(1, 4.6, slit(0.6, 4.4, 5.2))], 0.5);
      for (const [x, z] of [[0.2, 3.2], [4.3, 3.2], [0.2, -0.6], [4.3, -0.6]] as V2[]) b.box(x, z, 0.13, 0.13, 3.3, 5.7, POLE);
      const c = skin(M.cloth, 0xb5673f, { param: 4 });
      b.quad([0, 5.55, 3.5], [4.6, 5.55, 3.5], [4.6, 5.85, -0.9], [0, 5.85, -0.9], c);
      b.quad([4.6, 5.5, 3.5], [0, 5.5, 3.5], [0, 5.8, -0.9], [4.6, 5.8, -0.9], shaded(c, 0.55));
      if (b.lod < 2) b.box(2.2, 1.3, 3.2, 2.4, 3.3, 3.36, skin(M.cloth, 0x8a3428, { param: 3 }));
    },
  },
  /** 四層塔屋：牆身內收，窗框與女兒牆刷白 */
  me_tower: {
    ...HOUSE, house: true, farM: 12000, w: 7.6, d: 7.6,
    draw: (b) => {
      const white = skin(M.plaster, 0xefe6d2);
      const win = (y: number): Omit<Opening, 'u'> => ({ ...slit(0.75, y, y + 1.05), trim: white });
      b.walls(0, 0, 7, 7, -3, 6.2, MUD2, [[door(3.5, 1.2, 2.1, 0x5a3b28, { arch: 0.5, deep: 0.4 }), ...spread(3, 7, win(4.1))], ...[0, 1, 2].map(() => [...spread(2, 7, slit(0.4, 1.8, 2.4)), ...spread(3, 7, win(4.1))])]);
      block(b, 0, 0, 6.6, 6.6, 6.2, 12.2, MUD2, [0, 1, 2, 3].map(() => [...spread(3, 6.6, win(7.2)), ...spread(3, 6.6, win(10))]), 0.8);
      b.box(0, 0, 7.1, 7.1, 6.05, 6.4, white, { bottom: shaded(white, 0.6) });
      if (b.lod < 2) { b.box(0, 0, 6.72, 6.72, 9.1, 9.35, white); for (let k = 0; k < 4; k++) b.at(0, 0, 0, k * 90, () => b.box(0, 3.2, 6.76, 0.36, 12.75, 13.02, white)); }
    },
  },
  me_wind: {
    ...HOUSE, house: true, farM: 12000, w: 13, d: 11,
    draw: (b) => {
      block(b, -1, 0, 10.4, 9.6, -3, 4, MUD, [[door(5.2, 1.6, 2.4, 0x4f7a86, { arch: 0.7, deep: 0.5 }), ...[1.8, 8.6].map((u) => ({ u, ...slit(0.9, 1.6, 2.7) }))], spread(3, 9.6, slit(0.6, 2, 2.8)), spread(3, 10.4, slit(0.6, 2, 2.8)), spread(3, 9.6, slit(0.6, 2, 2.8))]);
      badgir(b, 4.4, -3, 3.4, -3, 14.6, MUD);
      onion(b, -2.4, 0.4, 2.3, 4, MUD3, 1);
    },
  },
  me_hall: { ...LARGE, house: true, farM: 32000, w: 58, d: 78, lamps: [[-4, 4, 38.6], [4, 4, 38.6], [-6, 3, 14], [6, 3, 14], [-6, 3, 24], [6, 3, 24]], draw: domeHall },
  me_khan: { ...LARGE, house: true, farM: 16000, w: 37, d: 38, lamps: [[-3, 3, 16.8], [3, 3, 16.8], [0, 2.5, 4]], draw: caravanserai },
  /** 市集：木架與布棚跨街 */
  me_souk: {
    ...HOUSE, farM: 4000, w: 9, d: 12, lamps: [[0, 2.9, -2.5], [0, 2.9, 2.5]],
    draw: (b) => {
      for (const z of [-5, 0, 5]) { for (const x of [-4, 4]) b.box(x, z, 0.16, 0.16, -0.6, 3.6, POLE); b.bar([-4.3, 3.6, z], [4.3, 3.6, z], 0.13, 0.13, POLE, true); }
      const tint = [0xc77a3a, 0x3f7f8a, 0xe0c89a, 0xa8432f];
      for (let i = 0; i < 4; i++) {
        const [z0, z1] = [-5 + i * 2.5, -5 + (i + 1) * 2.5];
        const n = [6, 4, 2][b.lod];
        const c = skin(M.cloth, tint[i], { param: i % 2 ? 3 : 0 });
        const f = (k: number, z: number): V3 => { const u = -1 + (2 * k) / n; return [u * 4, 3.62 - 0.55 * (1 - u * u) + (i % 2) * 0.12, z]; };
        b.grid(n, 1, (k, j) => [f(k, j ? z0 : z1 - 0.12), k, j * 2.4], c);
        b.grid(n, 1, (k, j) => [f(n - k, j ? z0 : z1 - 0.12), k, j * 2.4], shaded(c, 0.6));
      }
      if (b.lod < 2) for (const s of [-1, 1]) for (const z of [-3.6, -1.2, 1.2, 3.6]) { b.box(s * 3, z, 1.4, 1.9, -0.3, 0.75, skin(M.plank, 0x7a5c40)); for (let i = 0; i < 3 && !b.lod; i++) b.lathe(s * 3, z - 0.6 + i * 0.6, [[0.3, 0.75], [0.26, 0.95], [0, 1.2]], 7, skin(M.leaf, [0xd08a2c, 0xa83a26, 0xd9c060, 0x8a5a34][(i + Math.round(z)) & 3])); }
    },
  },
  /** 城門與土牆塔 */
  me_gate: {
    ...HOUSE, farM: 10000, w: 16, d: 6, lamps: [[-2.6, 3, 2.9], [2.6, 3, 2.9]],
    draw: (b) => {
      for (const s of [-1, 1]) { b.lathe(s * 5.6, 0, [[2.7, -3], [2.2, 8.4], [2.5, 8.7], [2.5, 9.5]], b.seg(16), MUD); b.disc(s * 5.6, 0, 9.2, 2.45, 12, shaded(MUD, 0.9)); if (b.lod < 2) for (let k = 0; k < 8; k++) b.at(s * 5.6, 0, 0, k * 45, () => b.box(0, 2.3, 0.9, 0.4, 9.5, 10.3, MUD)); }
      b.facade([-4, 1.6], [4, 1.6], -3, 7.4, MUD3, { open: [{ u: 4, w: 3.6, y0: 0.02, y1: 2.8, arch: 1.9, pointed: true, fill: null, deep: 3.2, trim: TURQ_PLAIN }] });
      b.facade([4, -1.6], [-4, -1.6], -3, 7.4, MUD3, { open: [{ u: 4, w: 3.6, y0: 0.02, y1: 2.8, arch: 1.9, pointed: true, fill: null, deep: 0 }] });
      b.quad([-4, 7.4, 1.6], [4, 7.4, 1.6], [4, 7.4, -1.6], [-4, 7.4, -1.6], MUD);
      b.box(0, 1.5, 7.6, 0.4, 6.2, 7, TURQ);
    },
  },
  /** 黑帳篷 */
  me_tent: {
    ...HOUSE, farM: 5000, w: 12, d: 8,
    draw: (b) => {
      const c = skin(M.cloth, 0x4a3c33, { param: 6 });
      const n = [8, 5, 3][b.lod];
      const y = (u: number, v: number): number => 0.5 + 2.2 * (1 - Math.abs(v)) ** 0.8 * (0.86 + 0.14 * Math.cos(u * Math.PI * 3));
      for (const s of [1, -1]) {
        b.grid(n, 3, (i, j) => { const u = (-1 + (2 * i) / n) * s; const v = 1 - j / 3; return [[u * 5.4, y(u, v), s * v * 3.6], i * 1.3, j * 1.3]; }, c);
        b.grid(n, 3, (i, j) => { const u = (1 - (2 * i) / n) * s; const v = 1 - j / 3; return [[u * 5.4, y(u, v) - 0.05, s * v * 3.6], i * 1.3, j * 1.3]; }, shaded(c, 0.7));
      }
      for (const x of [-3.6, 0, 3.6]) b.box(x, 0, 0.12, 0.12, -0.4, 2.8, POLE);
      if (b.lod < 2) for (const x of [-5.4, 0, 5.4]) for (const s of [-1, 1]) b.bar([x, 0.55, s * 3.6], [x * 1.1, -0.1, s * 5], 0.03, 0.03, OAK);
      b.box(0, 0.4, 8, 4.4, -0.2, 0.06, skin(M.cloth, 0x9a3a2a, { param: 5 }));
    },
  },
  me_lamp: { ...SMALL, w: 0.5, d: 0.5, lamps: [[0, 2.9, 0]], draw: (b) => { b.box(0, 0, 0.13, 0.13, -0.6, 2.6, POLE); b.lathe(0, 0, [[0.1, 2.6], [0.22, 2.8], [0.22, 3.05], [0.05, 3.35], [0, 3.55]], 6, skin(M.lamp, 0xffc070), { hard: true }); } },
  me_jars: { ...SMALL, farM: 600, w: 1.8, d: 1.2, draw: (b) => { for (const [x, z, k] of [[-0.5, 0, 1], [0.15, 0.25, 0.8], [0.55, -0.15, 1.1]]) b.lathe(x, z, [[0.14 * k, -0.15], [0.32 * k, 0.4 * k], [0.26 * k, 0.75 * k], [0.13 * k, 0.9 * k], [0.18 * k, 1 * k]], b.seg(9), skin(M.plaster, 0xb0683f)); } },
};

const TEAK_LATTICE = skin(M.plank, 0x6b4a30);
