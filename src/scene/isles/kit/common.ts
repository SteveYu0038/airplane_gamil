import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { M, PANES, shaded, skin, type Skin } from './skins';

/**
 * 主題島零件的登記格式與各島共用的小件（路燈、船隻、燈塔、石椅等）。
 * 局部座標：正面朝 +z、地面 y＝0；船隻的水線為 y＝0。
 */
export interface IslePart {
  draw: (b: Build) => void;
  /** 占地寬（x）與深（z），配置時避免重疊 */
  w: number;
  d: number;
  /** 換到第 1、2 級的距離與最遠顯示距離（m，high 畫質） */
  lods: readonly [number, number];
  farM: number;
  /** 夜間光點的位置 */
  lamps?: readonly V3[];
  /** 計入聚落棟數 */
  house?: boolean;
  /** 旋轉件（風車葉片）：名稱與輪轂位置、轉速 */
  spin?: { part: string; hub: V3; tilt?: number; rps: number };
}

export type IsleKit = Record<string, IslePart>;

export const SMALL: Pick<IslePart, 'lods' | 'farM'> = { lods: [130, 420], farM: 1500 };
export const HOUSE: Pick<IslePart, 'lods' | 'farM'> = { lods: [320, 1100], farM: 9000 };
export const LARGE: Pick<IslePart, 'lods' | 'farM'> = { lods: [700, 2600], farM: 26000 };

export const WHITE = skin(M.plaster, 0xf0ede4);
export const OAK = skin(M.timber, 0x5a4230);
export const DARKWOOD = skin(M.timber, 0x3a2c22);
export const PALEWOOD = skin(M.plank, 0x9a8568);
export const DECK = skin(M.plank, 0x8f7c62);
export const STONE = skin(M.ashlar, 0xb3a78f);
export const GREY_STONE = skin(M.ashlar, 0x9a968c);
export const RUBBLE = skin(M.rubble, 0xa89c86);
export const IRON = skin(M.metal, 0x2e3033);
export const GOLD = skin(M.metal, 0xe0b04a);
export const SLATE = skin(M.slate, 0x5a6068);
export const LAMP = skin(M.lamp, 0xfff0cf);
export const DARK = skin(M.plaster, 0x2a2622);
export const PAVE = skin(M.cobble, 0xa39a8a);

/** 帶窗台與窗套的一般窗 */
export const window = (w: number, y0: number, y1: number, frame = 0xf2efe6, panes: number = PANES.six, opt: Partial<Opening> = {}): Omit<Opening, 'u'> => ({ w, y0, y1, fill: glass(frame, panes), sill: skin(M.ashlar, 0xc9c1b0), ...opt });
export const door = (u: number, w: number, h: number, color: number, opt: Partial<Opening> = {}): Opening => ({ u, w, y0: 0, y1: h, fill: skin(M.plank, color, { shade: 0.95 }), deep: 0.22, ...opt });

/** 煙囪：磚身、出挑頂與陶管 */
export function chimney(b: Build, x: number, z: number, y0: number, y1: number, m: Skin, w = 0.75, d = 0.6): void {
  b.box(x, z, w, d, y0, y1, m);
  if (b.lod === 2) return;
  b.box(x, z, w + 0.16, d + 0.16, y1 - 0.28, y1 - 0.12, shaded(m, 0.85));
  if (b.lod) return;
  for (const s of [-1, 1]) b.lathe(x + s * w * 0.24, z, [[0.11, y1], [0.09, y1 + 0.42]], 6, skin(M.plaster, 0xa65f41));
}

/** 半圓形截面的船殼：長 L、寬 B、舷高 H、吃水 D；船艏朝 +z */
export function hull(b: Build, L: number, B: number, H: number, D: number, side: Skin, inside: Skin, opt: { bow?: number; stern?: number; sheer?: number; deck?: number } = {}): void {
  const { bow = 1, stern = 0.62, sheer = 0.5 } = opt;
  const n = [12, 8, 5][b.lod];
  const m = [5, 3, 2][b.lod];
  const half = (t: number): number => {
    // t：0 船艉～1 船艏
    const f = t > 0.55 ? 1 - ((t - 0.55) / 0.45) ** 2.1 * bow : 1 - (1 - stern) * ((0.55 - t) / 0.55) ** 2;
    return Math.max(0.02, (B / 2) * f);
  };
  const top = (t: number): number => H + sheer * (Math.abs(t - 0.45) / 0.55) ** 2;
  const z = (t: number): number => (t - 0.5) * L;
  const at = (s: number, i: number, j: number, k = 1): V3 => {
    const t = i / n;
    const q = j / m;
    const w = half(t) * k;
    return [s * w * Math.sin((q * 0.92 + 0.08) * Math.PI * 0.5) ** 0.7, -D * (1 - 0.5 * Math.max(0, t - 0.7) / 0.3) + (top(t) + D) * q ** 1.25, z(t) + (q - 1) * 0.12 * L * Math.max(0, t - 0.75)];
  };
  for (const s of [1, -1]) {
    b.grid(n, m, (i, j) => [at(s, s > 0 ? n - i : i, j), (i / n) * L, (j / m) * H], side);
    if (b.lod < 2) b.grid(n, 1, (i, j) => { const p = at(s, s > 0 ? i : n - i, m, 0.92); const y = j ? p[1] : opt.deck ?? p[1] - H * 0.55; return [[p[0] * (j ? 1 : 0.9), y, p[2]], (i / n) * L, j * 0.5]; }, inside);
    if (b.lod === 0) for (let i = 0; i < n; i++) b.bar(at(s, i, m, 0.98), at(s, i + 1, m, 0.98), 0.1, 0.1, inside);
  }
  const a = at(1, 0, m), c = at(-1, 0, m), d = at(-1, 0, 0), e = at(1, 0, 0);
  b.quad(d, e, a, c, side);
  // 甲板或艙底
  b.grid(1, n, (i, j) => { const p = at(1, j, m, 0.86); return [[(i ? -1 : 1) * p[0] * (j === 0 ? 0.95 : 0.9), opt.deck ?? p[1] - H * 0.55, p[2]], i * B, (j / n) * L]; }, inside);
}

export function mast(b: Build, z: number, y0: number, y1: number, r: number, m: Skin): void {
  b.lathe(0, z, [[r, y0], [r * 0.6, y1]], b.seg(8), m);
}

/** 三角帆：由桅頂到帆桁兩端，雙面 */
export function sail(b: Build, a: V3, c: V3, d: V3, bulge: number, m: Skin): void {
  const n = [6, 3, 2][b.lod];
  const f = (u: number, v: number): V3 => {
    const w = 1 - v;
    const k = bulge * Math.sin(Math.PI * Math.min(1, u)) * Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.05)) * w;
    return [a[0] * v + (c[0] * (1 - u) + d[0] * u) * w + k, a[1] * v + (c[1] * (1 - u) + d[1] * u) * w, a[2] * v + (c[2] * (1 - u) + d[2] * u) * w];
  };
  b.grid(n, n, (i, j) => [f(i / n, j / n), (i / n) * 4, (j / n) * 6], m);
  b.grid(n, n, (i, j) => [f(1 - i / n, j / n), (i / n) * 4, (j / n) * 6], shaded(m, 0.9));
}

const HULLS = [skin(M.plank, 0x2f5a78, { param: 1 }), skin(M.plank, 0x8c3a2c, { param: 1 }), skin(M.plank, 0xe6e0d2, { param: 1 })];

export const COMMON: IsleKit = {
  /** 街燈：鑄鐵燈柱與四面玻璃燈罩 */
  lamp: {
    ...SMALL, w: 0.5, d: 0.5, lamps: [[0, 3.55, 0]],
    draw: (b) => {
      b.lathe(0, 0, [[0.2, -0.5], [0.2, 0.25], [0.09, 0.45], [0.06, 3.1], [0.16, 3.2]], b.seg(8), IRON);
      b.lathe(0, 0, [[0.14, 3.2], [0.22, 3.75]], 4, LAMP, { hard: true, turn: 45 });
      b.lathe(0, 0, [[0.3, 3.75], [0.05, 4.05], [0.03, 4.25]], 4, IRON, { hard: true, turn: 45 });
    },
  },
  bench: {
    ...SMALL, farM: 700, w: 1.8, d: 0.6,
    draw: (b) => {
      b.box(0, 0, 1.7, 0.45, 0.4, 0.47, DECK);
      b.box(0, -0.2, 1.7, 0.06, 0.55, 0.9, DECK);
      for (const s of [-1, 1]) b.box(s * 0.7, 0, 0.1, 0.45, -0.3, 0.4, IRON);
    },
  },
  crates: {
    ...SMALL, farM: 900, w: 2.6, d: 1.8,
    draw: (b) => {
      const c = skin(M.plank, 0xa07c50);
      b.box(-0.7, 0, 1, 1, -0.3, 0.9, c);
      b.at(0.45, 0, 0.15, 14, () => b.box(0, 0, 0.9, 0.9, -0.3, 0.8, shaded(c, 0.9)));
      b.at(-0.5, 0.9, 0, 9, () => b.box(0, 0, 0.8, 0.8, 0, 0.7, shaded(c, 1.05)));
      for (const [x, z] of [[1.05, -0.45], [0.95, 0.75]] as V2[]) b.lathe(x, z, [[0.27, -0.3], [0.34, 0.45], [0.27, 0.9], [0, 0.9]], b.seg(9), OAK);
    },
  },
  planter: {
    ...SMALL, farM: 800, w: 1.2, d: 1.2,
    draw: (b) => {
      b.lathe(0, 0, [[0.36, -0.2], [0.5, 0.6], [0.44, 0.6], [0.4, 0.5]], b.seg(9), skin(M.plaster, 0xb86f4a));
      b.lathe(0, 0, [[0.4, 0.5], [0.62, 0.85], [0.5, 1.25], [0, 1.5]], b.seg(9), skin(M.leaf, 0x5f8540, { param: 1 }));
    },
  },
  /** 小漁船：駕駛室、桅桿與網具 */
  fishing: {
    ...HOUSE, farM: 5000, lods: [220, 700], w: 4, d: 12, lamps: [[0, 5.3, -1.2]],
    draw: (b) => {
      hull(b, 11, 3.5, 1.1, 0.7, { ...HULLS[0], paint: true, tint: 0xffffff }, skin(M.plank, 0xa88f6b), { sheer: 0.9, deck: 0.62 });
      b.walls(0, -1.6, 1.9, 2.4, 0.6, 2.7, skin(M.plank, 0xe9e4d6), [spread(2, 1.9, { w: 0.7, y0: 1.6, y1: 2.35, fill: glass(0xd9d2c0) }), [{ u: 1.2, w: 0.9, y0: 1.6, y1: 2.3, fill: glass(0xd9d2c0) }], undefined, [{ u: 1.2, w: 0.9, y0: 1.6, y1: 2.3, fill: glass(0xd9d2c0) }]]);
      b.box(0, -1.6, 2.3, 2.9, 2.7, 2.82, skin(M.plaster, 0xc2452f));
      mast(b, 0.6, 0.6, 5.6, 0.08, OAK);
      b.bar([0, 2.2, 0.6], [0, 3.6, 4], 0.08, 0.08, OAK);
      if (b.lod < 2) b.lathe(0, 2.8, [[0.7, 0.6], [0.62, 1.05], [0.2, 1.2]], b.seg(8), skin(M.weave, 0x4d6a58));
    },
  },
  /** 單桅帆船 */
  sailboat: {
    ...HOUSE, farM: 7000, lods: [260, 900], w: 4, d: 13,
    draw: (b) => {
      hull(b, 12, 3.4, 1.05, 0.8, { ...HULLS[2], paint: true, tint: 0xffffff }, skin(M.plank, 0xb08d5d), { sheer: 0.5, deck: 0.8 });
      b.box(0, -0.4, 1.7, 3.6, 0.8, 1.45, skin(M.plaster, 0xeeeae0));
      mast(b, 1, 0.8, 14.5, 0.1, PALEWOOD);
      sail(b, [0, 14, 0.95], [0, 2, 0.8], [0.3, 2.1, -4.6], 0.7, skin(M.cloth, 0xf2ede0));
      sail(b, [0, 12.6, 1.15], [0.2, 1.8, 5.4], [0, 1.9, 1.4], 0.6, skin(M.cloth, 0xf4f0e6));
      b.bar([0, 1.95, 0.9], [0.3, 2, -4.7], 0.12, 0.12, PALEWOOD);
    },
  },
  rowboat: {
    ...SMALL, farM: 1800, lods: [150, 500], w: 2, d: 5,
    draw: (b) => {
      hull(b, 4.4, 1.5, 0.45, 0.25, { ...HULLS[1], paint: true, tint: 0xffffff }, skin(M.plank, 0x9c7a50), { sheer: 0.25 });
      if (b.lod < 2) for (const z of [-1, 0.4]) b.box(0, z, 1.25, 0.28, 0.24, 0.3, PALEWOOD);
    },
  },
  /** 石造燈塔：附平房 */
  lighthouse: {
    ...LARGE, w: 16, d: 12, lamps: [[-3, 19.6, 0]],
    draw: (b) => {
      const w = skin(M.plaster, 0xf1eee6);
      const n = b.seg(20);
      b.lathe(-3, 0, [[3.1, -3], [3.1, 0.6], [2.7, 0.8], [2.6, 1.2], [1.9, 16]], n, w);
      b.lathe(-3, 0, [[1.9, 16], [2.7, 16.6], [2.75, 17], [2.5, 17], [1.6, 17.05]], n, GREY_STONE);
      b.lathe(-3, 0, [[1.55, 17], [1.55, 17.9]], n, skin(M.plaster, 0xb23a2c));
      b.lathe(-3, 0, [[1.5, 17.9], [1.5, 20.4]], 10, LAMP, { hard: true });
      b.lathe(-3, 0, [[1.9, 20.4], [1.7, 20.7], [0.9, 21.6], [0.25, 22], [0.12, 23.4]], n, skin(M.metal, 0xa8392c));
      if (b.lod < 2) {
        for (let i = 0; i < 12; i++) {
          const [p, q] = [i, i + 1].map((k): V3 => [-3 + Math.sin((k / 12) * Math.PI * 2) * 2.6, 17, Math.cos((k / 12) * Math.PI * 2) * 2.6]);
          b.rail([p, q], 1.05, IRON, 1.4, 0.05);
        }
        for (const y of [5, 9.5, 14]) b.at(-3, 0, 0, 30, () => b.box(0, 2.6 - y * 0.047, 0.7, 0.25, y, y + 1.2, DARK));
      }
      b.walls(4, 0, 8, 6, -2.5, 3, w, [[...spread(2, 8, window(0.9, 1, 2.3)), door(4, 1.1, 2.2, 0x35506a)], spread(2, 6, window(0.9, 1, 2.3)), spread(3, 8, window(0.9, 1, 2.3)), undefined]);
      b.gable(4, 0, 8, 6, 3, 5.4, skin(M.pantile, 0xb5583a), { wall: w });
      chimney(b, 6.8, 0, 4.2, 6.4, w);
    },
  },
  /** 碼頭繫船柱 */
  bollard: {
    ...SMALL, farM: 400, w: 0.5, d: 0.5,
    draw: (b) => b.lathe(0, 0, [[0.2, -0.4], [0.16, 0.45], [0.26, 0.55], [0.22, 0.7], [0, 0.72]], b.seg(8), IRON),
  },
  /** 碼頭木吊桿：立柱、斜臂、絞盤與吊貨 */
  crane: {
    ...HOUSE, farM: 4000, lods: [180, 600], w: 3.4, d: 3.4,
    draw: (b) => {
      b.box(0, 0, 2.6, 2.6, -0.6, 0.5, GREY_STONE);
      b.box(0, 0, 0.42, 0.42, 0.5, 7.4, OAK);
      const tip: V3 = [0, 8.6, 5.2];
      b.bar([0, 3, 0.1], tip, 0.3, 0.34, OAK, true);
      b.bar([0, 7.3, -0.1], tip, 0.16, 0.16, OAK);
      b.bar([0, 7.3, 0], [0, 0.6, -1.6], 0.18, 0.18, OAK);
      if (b.lod === 2) return;
      b.bar([tip[0], tip[1] - 0.1, tip[2]], [0, 2.6, 5.2], 0.05, 0.05, DARKWOOD);
      b.box(0, 5.2, 1, 0.9, 1.5, 2.6, skin(M.plank, 0xa07c50));
      b.at(0, 1.5, -0.5, 90, () => b.bar([0, 0, -0.9], [0, 0, 0.9], 0.6, 0.6, DARKWOOD, true));
      b.box(-0.8, -0.5, 0.14, 0.5, 0.5, 2, OAK);
      b.box(0.8, -0.5, 0.14, 0.5, 0.5, 2, OAK);
    },
  },
  /** 馬車（手推車） */
  cart: {
    ...SMALL, farM: 700, w: 1.6, d: 3,
    draw: (b) => {
      b.box(0, 0, 1.2, 2, 0.7, 0.8, DECK);
      for (const s of [-1, 1]) {
        b.box(s * 0.6, 0, 0.06, 2, 0.8, 1.15, DECK);
        b.at(s * 0.72, 0.55, 0, 90, () => b.lathe(0, 0, [[0.55, 0]], 6, OAK));
        for (let i = 0; i < 10; i++) {
          const [p, q] = [i, i + 1].map((k): V3 => [s * 0.72, 0.55 + Math.sin((k / 10) * 6.283) * 0.55, Math.cos((k / 10) * 6.283) * 0.55]);
          b.bar(p, q, 0.08, 0.08, OAK);
        }
        b.bar([s * 0.4, 0.75, 1], [s * 0.4, 0.5, 2.4], 0.07, 0.07, OAK);
      }
      b.lathe(0, 0, [[0.5, 0.8], [0.42, 1.3], [0, 1.5]], b.seg(8), skin(M.thatch, 0xc9ad69));
    },
  },
  /** 晾曬的漁網架 */
  nets: {
    ...SMALL, w: 5, d: 1.4,
    draw: (b) => {
      for (const x of [-2.2, 0, 2.2]) for (const s of [-1, 1]) b.bar([x, -0.4, s * 0.55], [x, 1.9, 0], 0.09, 0.09, OAK);
      b.bar([-2.4, 1.9, 0], [2.4, 1.9, 0], 0.09, 0.09, OAK);
      const net = skin(M.weave, 0x52685c);
      b.quad([-2.2, 0.5, 0.35], [2.2, 0.35, 0.35], [2.2, 1.9, 0.04], [-2.2, 1.9, 0.04], net);
      b.quad([2.2, 0.5, -0.35], [-2.2, 0.35, -0.35], [-2.2, 1.9, -0.04], [2.2, 1.9, -0.04], net);
    },
  },
};
