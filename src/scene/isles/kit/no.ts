import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { chimney, DARK, DARKWOOD, DECK, door, HOUSE, LARGE, OAK, RUBBLE, SMALL, window, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 峽灣島：彩色木屋、濱水山牆倉庫、船屋、層疊木構大廳、曬魚架 */
const TURF = skin(M.turf, 0x6d7a3c);
const SLATE = skin(M.slate, 0x5c6166);
const WHITE = skin(M.timber, 0xf0ece2);
const clad = (c: number, lap = 1): Skin => skin(M.plank, c, { param: lap });
/** 雨淋板：顏色由聚落配置的塗裝色決定 */
const PAINTED = skin(M.plank, 0xffffff, { param: 1, paint: true });

const win = (w: number, y0: number, y1: number, opt: Partial<Opening> = {}) => window(w, y0, y1, 0xf4f1e8, PANES.six, { sill: WHITE, trim: WHITE, ...opt });

/** 牆角的白色蓋板 */
function corners(b: Build, w: number, d: number, y0: number, y1: number, m: Skin = WHITE): void {
  if (b.lod === 2) return;
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) b.box(x, z, 0.26, 0.26, y0, y1, m, { top: null });
}

/** 雨淋板木屋：山牆朝前或側向，石砌基座、門廊與煙囪 */
function cabin(b: Build, w: number, d: number, wall: Skin, roof: Skin, opt: { floors?: number; gabled?: boolean; porch?: boolean; doorColor?: number } = {}): void {
  const { floors = 1, gabled = true, porch = false, doorColor = 0x3a5a48 } = opt;
  const base = 0.7;
  const eave = base + 2.7 * floors;
  b.box(0, 0, w + 0.1, d + 0.1, -4, base, RUBBLE);
  const front: Opening[] = [];
  const mid = w / 2;
  front.push(door(mid, 1.05, base + 2.1, doorColor, { y0: base + 0.02, trim: WHITE }));
  for (const s of [0.2, 0.8]) front.push({ u: w * s, ...win(1.05, base + 0.9, base + 2.15) });
  for (let f = 1; f < floors; f++) front.push(...spread(3, w, win(0.95, base + 2.7 * f + 0.75, base + 2.7 * f + 2)));
  const rows = (n: number, l: number) => Array.from({ length: floors }, (_, f) => spread(n, l, win(0.95, base + 2.7 * f + 0.8, base + 2.7 * f + 2.05))).flat();
  b.walls(0, 0, w, d, base, eave, wall, [front, rows(d > 9 ? 3 : 2, d), rows(2, w), rows(d > 9 ? 3 : 2, d)]);
  corners(b, w, d, base, eave);
  const span = gabled ? w : d;
  const rise = span * 0.46;
  const o = { wall, eave: 0.55, side: 0.5, thick: roof.id === M.turf ? 0.34 : 0.18, edge: WHITE, under: shaded(WHITE, 0.6) };
  if (gabled) {
    b.at(0, 0, 0, 90, () => b.gable(0, 0, d, w, eave, eave + rise, roof, o));
    if (b.lod < 2) b.facade([-0.65, d / 2 + 0.03], [0.65, d / 2 + 0.03], eave + 0.35, eave + 1.75, wall, { open: [{ u: 0.65, ...win(0.8, eave + 0.45, eave + 1.5, { deep: 0.02 }) }] });
  } else b.gable(0, 0, w, d, eave, eave + rise, roof, o);
  chimney(b, gabled ? w * 0.14 : w * 0.18, gabled ? -d * 0.15 : 0, eave + rise * 0.5, eave + rise + 1, skin(M.rubble, 0x9d968a), 0.8, 0.7);
  if (porch) {
    b.box(0, d / 2 + 1, 3.6, 2, -3, base, DECK);
    for (const s of [-1, 1]) b.box(s * 1.6, d / 2 + 1.8, 0.16, 0.16, base, base + 2.4, WHITE);
    b.at(0, 0, d / 2 + 0.9, 90, () => b.gable(0, 0, 2, 3.4, base + 2.4, base + 3.5, roof.id === M.turf ? SLATE : roof, { wall, eave: 0.25, side: 0.2, edge: WHITE }));
    b.stairs(0, 1.6, d / 2 + 2, d / 2 + 3.2, base, 0, DECK);
  } else b.stairs(mid - w / 2, 1.5, d / 2, d / 2 + 1.1, base, 0, RUBBLE);
}

/** 濱水山牆倉庫：木樁基座，三層高窄山牆、中央貨門與吊梁 */
function wharf(b: Build, wall: Skin, top: number): void {
  const [w, d] = [7.6, 16];
  if (b.lod < 2) for (const x of [-3.4, 0, 3.4]) for (let i = 0; i < 5; i++) b.lathe(x, -7 + i * 3.6, [[0.2, -5], [0.2, 0.9]], 6, DARKWOOD);
  else b.box(0, 0, 6.8, 14.4, -5, 0.9, DARKWOOD);
  b.box(0, 0.4, w + 0.4, d + 1.6, 0.9, 1.2, DECK, { bottom: DARKWOOD });
  const open: Opening[] = [];
  const n = Math.round((top - 1.2) / 2.6);
  for (let f = 0; f < n; f++) {
    const y = 1.2 + 2.6 * f;
    open.push({ u: w / 2, w: 1.5, y0: y + 0.05, y1: y + 2.05, fill: skin(M.plank, 0x4a5a50), trim: WHITE }, ...[0.17, 0.83].map((s) => ({ u: w * s, ...win(0.95, y + 0.8, y + 2) })));
  }
  b.walls(0, 0, w, d, 1.2, top, wall, [open, spread(4, d, win(0.9, 2, 3.2)), open.filter((o) => o.w < 1), spread(4, d, win(0.9, 2, 3.2))]);
  corners(b, w, d, 1.2, top);
  const rise = w * 0.72;
  b.at(0, 0, 0, 90, () => b.gable(0, 0, d, w, top, top + rise, SLATE, { wall, eave: 0.35, side: 0.35, edge: WHITE }));
  if (b.lod < 2) {
    b.facade([-0.7, d / 2 + 0.03], [0.7, d / 2 + 0.03], top + 0.4, top + 2.3, wall, { open: [{ u: 0.7, w: 1.05, y0: top + 0.45, y1: top + 2, fill: skin(M.plank, 0x4a5a50), trim: WHITE, deep: 0.02 }] });
    b.bar([0, top + rise - 1.2, d / 2 - 0.4], [0, top + rise - 1.2, d / 2 + 1.5], 0.2, 0.24, OAK, true);
    b.bar([0, top + rise - 1.3, d / 2 + 1.35], [0, top + 0.6, d / 2 + 1.35], 0.05, 0.05, DARK);
  }
}

/** 層疊木構大廳：六層退縮屋頂、木瓦牆與龍首脊飾 */
function hall(b: Build): void {
  const tar = skin(M.plank, 0x4a3426);
  const shingle = skin(M.slate, 0x54402f);
  b.box(0, 0, 15, 22, -4, 0.7, RUBBLE);
  // 外圍迴廊
  b.walls(0, 0, 13, 20, 0.7, 2.9, tar, [[{ u: 6.5, w: 2, y0: 0.72, y1: 2.6, arch: 0, fill: null, deep: 0.4 }, ...spread(6, 13, { w: 0.9, y0: 1.6, y1: 2.4, arch: 0.35, fill: DARK, deep: 0.12 }).filter((_, i) => i !== 2 && i !== 3)], spread(10, 20, { w: 1, y0: 1.6, y1: 2.4, arch: 0.35, fill: DARK, deep: 0.12 }), undefined, spread(10, 20, { w: 1, y0: 1.6, y1: 2.4, arch: 0.35, fill: DARK, deep: 0.12 })]);
  // 各層：寬、深、牆底、簷高、屋脊升高
  const tiers: ReadonlyArray<readonly [number, number, number, number, number]> = [[13, 20, 2.9, 2.9, 2.6], [9.2, 15.4, 4.6, 6.3, 3.2], [7, 12.6, 7.8, 9.8, 6.2]];
  tiers.forEach(([w, d, y0, eave, rise], k) => {
    if (k) b.walls(0, 0, w, d, y0, eave, shingle, [spread(3, w, { w: 0.35, y0: eave - 0.8, y1: eave - 0.4, fill: glass(0x3b2d22), deep: 0.08, upTo: 0 }), spread(5, d, { w: 0.35, y0: eave - 0.8, y1: eave - 0.4, fill: glass(0x3b2d22), deep: 0.08, upTo: 0 }), undefined, spread(5, d, { w: 0.35, y0: eave - 0.8, y1: eave - 0.4, fill: glass(0x3b2d22), deep: 0.08, upTo: 0 })]);
    const last = k === tiers.length - 1;
    if (last) b.at(0, 0, 0, 90, () => b.gable(0, 0, d, w, eave, eave + rise, shingle, { wall: shingle, eave: 0.6, side: 0.5, edge: OAK, ridge: OAK }));
    else {
      const [nw, nd] = [tiers[k + 1][0], tiers[k + 1][1]];
      const [o, i]: [V2[], V2[]] = [[[-w / 2 - 0.6, d / 2 + 0.6], [w / 2 + 0.6, d / 2 + 0.6], [w / 2 + 0.6, -d / 2 - 0.6], [-w / 2 - 0.6, -d / 2 - 0.6]], [[-nw / 2, nd / 2], [nw / 2, nd / 2], [nw / 2, -nd / 2], [-nw / 2, -nd / 2]]];
      const y1 = eave + rise * 0.85;
      for (let q = 0; q < 4; q++) { const j = (q + 1) % 4; b.quad([o[q][0], eave - 0.35, o[q][1]], [o[j][0], eave - 0.35, o[j][1]], [i[j][0], y1, i[j][1]], [i[q][0], y1, i[q][1]], shingle); b.quad([o[j][0], eave - 0.36, o[j][1]], [o[q][0], eave - 0.36, o[q][1]], [i[q][0], eave + 0.1, i[q][1]], [i[j][0], eave + 0.1, i[j][1]], shaded(OAK, 0.6)); }
    }
  });
  // 小山牆門廊
  for (const [z, a] of [[10.8, 0], [-10.8, 180]] as V2[]) b.at(0, 0, z, a, () => { b.walls(0, 0, 4.2, 2.4, 0.7, 3.6, tar, [[{ u: 2.1, w: 1.8, y0: 0.72, y1: 2.4, arch: 0.7, fill: skin(M.plank, 0x6b2e22), deep: 0.3 }]]); b.at(0, 0, 0, 90, () => b.gable(0, 0, 2.6, 4.2, 3.6, 6.4, shingle, { wall: tar, eave: 0.4, side: 0.4, edge: OAK, ridge: OAK })); });
  // 尖塔
  b.walls(0, 0, 2.6, 2.6, 14.4, 18.4, shingle, [0, 1, 2, 3].map(() => spread(1, 2.6, { w: 1, y0: 16.7, y1: 17.7, arch: 0.4, fill: DARK, deep: 0.15 })));
  b.hip(0, 0, 2.6, 2.6, 18.4, 26, 0, shingle, { eave: 0.5 });
  // 脊端雕飾：彎曲上揚的獸首
  if (b.lod < 2) for (const [z, y, s] of [[6.9, 16, 1], [-6.9, 16, -1], [12.3, 6.4, 1], [-12.3, 6.4, -1]] as V3[]) {
    let p: V3 = [0, y, z - s * 0.4];
    for (let i = 0; i < 5; i++) { const q: V3 = [0, p[1] + 0.25 + i * 0.12, p[2] + s * (0.5 - i * 0.08)]; b.bar(p, q, 0.2, 0.26 - i * 0.03, OAK, true); p = q; }
  }
}

export const NO_KIT: IsleKit = {
  no_red: { ...HOUSE, house: true, w: 8.4, d: 11, draw: (b) => cabin(b, 7.4, 9, clad(0x9c3a2a), SLATE, { floors: 2 }) },
  no_ochre: { ...HOUSE, house: true, w: 8, d: 11, draw: (b) => cabin(b, 7, 8.6, clad(0xc9963f), SLATE, { floors: 1, porch: true, doorColor: 0x2f4a63 }) },
  no_white: { ...HOUSE, house: true, w: 11, d: 9.5, draw: (b) => cabin(b, 10, 7.4, clad(0xe9e6dc), skin(M.pantile, 0x9a4a35), { floors: 2, gabled: false, doorColor: 0x35586a }) },
  no_blue: { ...HOUSE, house: true, w: 8, d: 10.6, draw: (b) => cabin(b, 7, 8.4, clad(0x4d6f86), SLATE, { floors: 2, doorColor: 0xc9a24a }) },
  no_green: { ...HOUSE, house: true, w: 9.6, d: 10.4, draw: (b) => cabin(b, 8.6, 7, clad(0x5f7a5a), SLATE, { floors: 1, gabled: false, porch: true }) },
  /** 草皮屋頂的原木屋 */
  no_turf: { ...HOUSE, house: true, w: 11, d: 9, draw: (b) => cabin(b, 9.4, 6.4, skin(M.plank, 0x5e4631, { param: 1 }), TURF, { gabled: false }) },
  /** 架高的糧倉 */
  no_store: {
    ...HOUSE, house: true, w: 6, d: 6,
    draw: (b) => {
      for (const x of [-1.8, 1.8]) for (const z of [-1.8, 1.8]) b.lathe(x, z, [[0.4, -2.5], [0.25, 1], [0.55, 1.1], [0.55, 1.25]], 7, RUBBLE);
      b.box(0, 0, 4.2, 4.2, 1.25, 1.6, OAK, { bottom: DARKWOOD });
      b.walls(0, 0, 3.8, 3.8, 1.6, 3.5, skin(M.plank, 0x4e3828, { param: 1 }), [[door(1.9, 0.9, 3.2, 0x6b2e22, { y0: 1.65 })]]);
      b.walls(0, 0, 4.8, 4.8, 3.5, 5.3, skin(M.plank, 0x5a4230), [spread(3, 4.8, { w: 0.6, y0: 4.1, y1: 4.8, arch: 0.2, fill: DARK })]);
      b.box(0, 0, 4.8, 4.8, 3.42, 3.5, DARKWOOD, { bottom: DARKWOOD });
      b.at(0, 0, 0, 90, () => b.gable(0, 0, 4.8, 4.8, 5.3, 7.5, TURF, { wall: skin(M.plank, 0x5a4230), thick: 0.32, eave: 0.6, side: 0.6, edge: OAK }));
      b.stairs(0, 1.1, 2.1, 3.6, 1.6, 0, OAK);
    },
  },
  no_wharf: { ...HOUSE, house: true, w: 7.8, d: 18, draw: (b) => wharf(b, PAINTED, 6.4) },
  no_wharf2: { ...HOUSE, house: true, w: 7.8, d: 18, draw: (b) => wharf(b, PAINTED, 9) },
  no_wharf3: { ...HOUSE, house: true, w: 7.8, d: 18, draw: (b) => wharf(b, PAINTED, 6.4) },
  /** 船屋：半懸在水上，前端開口 */
  no_boat: {
    ...HOUSE, house: true, w: 6, d: 12,
    draw: (b) => {
      const m = skin(M.plank, 0xffffff, { paint: true });
      for (const x of [-2.4, 2.4]) for (const z of [-4.6, 0, 4.6]) b.box(x, z, 0.3, 0.3, -4, 1, DARKWOOD);
      b.walls(0, 0, 5.2, 10.4, 0.3, 3, m, [[{ u: 2.6, w: 3.8, y0: 0.31, y1: 2.6, fill: skin(M.plank, 0x2a211a), deep: 0.8 }], spread(2, 10.4, win(0.8, 1.2, 2.1)), undefined, spread(2, 10.4, win(0.8, 1.2, 2.1))]);
      b.at(0, 0, 0, 90, () => b.gable(0, 0, 10.4, 5.2, 3, 5.6, SLATE, { wall: m, eave: 0.4, side: 0.5, edge: WHITE }));
      b.quad([-1.8, -1.6, 9], [1.8, -1.6, 9], [1.8, 0.35, 5.2], [-1.8, 0.35, 5.2], DECK);
    },
  },
  no_hall: { ...LARGE, house: true, farM: 24000, w: 16, d: 26, lamps: [[-2.6, 2.6, 12.6], [2.6, 2.6, 12.6]], draw: hall },
  /** 曬魚架 */
  no_rack: {
    ...SMALL, farM: 2600, lods: [140, 480], w: 12, d: 6,
    draw: (b) => {
      for (const x of b.lod === 2 ? [-5.4, 5.4] : [-5.4, -1.8, 1.8, 5.4]) {
        for (const s of [-1, 1]) b.bar([x, -0.6, s * 2.6], [x, 4.4, 0], 0.13, 0.13, OAK);
        b.bar([x, 2, -1.45], [x, 2, 1.45], 0.1, 0.1, OAK);
      }
      const n = b.lod === 2 ? 2 : 5;
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const t = i / Math.max(1, n - 1); b.bar([-6, 1.8 + t * 2.4, s * (1.5 - t * 1.45)], [6, 1.8 + t * 2.4, s * (1.5 - t * 1.45)], 0.09, 0.09, OAK); }
      const fish = skin(M.weave, 0xb8ab93);
      for (const y of [2.1, 2.9]) for (const s of [-1, 1]) { const z = s * (1.5 - ((y - 1.8) / 2.4) * 1.45); b.quad([-5.8, y - 0.55, z], [5.8, y - 0.55, z], [5.8, y, z], [-5.8, y, z], fish); b.quad([5.8, y - 0.55, z - 0.02], [-5.8, y - 0.55, z - 0.02], [-5.8, y, z - 0.02], [5.8, y, z - 0.02], shaded(fish, 0.8)); }
    },
  },
  no_woodpile: {
    ...SMALL, farM: 700, w: 3.4, d: 1.2,
    draw: (b) => {
      const end = skin(M.timber, 0xc09a68);
      b.box(0, 0, 3, 0.7, -0.3, 0.2, OAK);
      if (b.lod) b.box(0, 0, 3, 0.6, 0.2, 1.2, end);
      else for (let j = 0; j < 4; j++) for (let i = 0; i < 10; i++) b.at(-1.35 + i * 0.3 + (j % 2) * 0.12, 0.32 + j * 0.25, 0, 0, () => { b.box(0, 0, 0.22, 0.62, -0.11, 0.11, end); });
      b.quad([-1.8, 1.25, 0.6], [1.8, 1.25, 0.6], [1.8, 1.55, -0.6], [-1.8, 1.55, -0.6], skin(M.plank, 0x6b5844));
    },
  },
};
