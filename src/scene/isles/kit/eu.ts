import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { chimney, DARK, DARKWOOD, door, GREY_STONE, HOUSE, IRON, LARGE, OAK, RUBBLE, SMALL, STONE, window, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 古堡島：山丘古堡、半木構街屋、鐘樓市集、石橋與農舍 */
const CASTLE = skin(M.ashlar, 0xb09f80);
const TILE = skin(M.slate, 0x8a4b36);
const BLUESLATE = skin(M.slate, 0x4e5866);
const BEAM = skin(M.timber, 0x3b2d22);

/** 牆面的木構架：立柱、橫梁與斜撐，貼在 facade 外側 */
function framing(b: Build, p0: V2, p1: V2, y0: number, y1: number, bays: number, brace: boolean): void {
  if (b.lod === 2) return;
  const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const [dx, dz] = [(p1[0] - p0[0]) / l, (p1[1] - p0[1]) / l];
  const at = (u: number, y: number): V3 => [p0[0] + dx * u - dz * 0.05, y, p0[1] + dz * u + dx * 0.05];
  const plate = (a: V2, c: V2, w: number): void => {
    // 貼面的木條：只畫朝外的一面，加上薄薄的凸出
    const [ux, uy] = [c[0] - a[0], c[1] - a[1]];
    const k = Math.hypot(ux, uy);
    const [px, py] = [(-uy / k) * (w / 2), (ux / k) * (w / 2)];
    b.quad(at(a[0] - px, a[1] - py), at(c[0] - px, c[1] - py), at(c[0] + px, c[1] + py), at(a[0] + px, a[1] + py), BEAM, [0, 0, k, w]);
  };
  for (const y of [y0 + 0.11, y1 - 0.11, ...(b.lod ? [] : [(y0 + y1) / 2 - 0.55])]) plate([0, y], [l, y], 0.22);
  for (let i = 0; i <= bays; i++) {
    const u = Math.min(l - 0.1, Math.max(0.1, (l * i) / bays));
    // 往上的木條方向需由右至左，面才朝外
    plate([u, y0], [u, y1], 0.2);
  }
  if (brace && !b.lod) for (const [i, s] of [[0, 1], [bays - 1, -1]] as V2[]) {
    const [u0, u1] = [(l * i) / bays, (l * (i + 1)) / bays];
    plate(s > 0 ? [u0 + 0.1, y0 + 0.2] : [u1 - 0.1, y0 + 0.2], s > 0 ? [u1 - 0.1, y1 - 0.2] : [u0 + 0.1, y1 - 0.2], 0.17);
  }
}

/** 半木構街屋：底層石砌、上層出挑，屋脊垂直街道（gabled）或平行街道 */
function timberHouse(b: Build, w: number, d: number, floors: number, wall: Skin, roof: Skin, doorColor: number, gabled: boolean, shop: boolean): void {
  const g = 3.1;
  const h = 2.75;
  const eave = g + h * (floors - 1);
  const over = 0.42;
  const front: Opening[] = shop
    ? [{ u: w * 0.36, w: w * 0.46, y0: 0.8, y1: 2.45, fill: glass(0x4a3626, PANES.lead), deep: 0.2 }, door(w * 0.8, 1.05, 2.2, doorColor)]
    : [door(w * 0.28, 1.05, 2.15, doorColor, { arch: 0.25 }), { u: w * 0.68, ...window(1.5, 1, 2.2, 0x4a3626, PANES.lead) }];
  b.walls(0, 0, w, d, -2, g, skin(M.rubble, 0xa99c84), [front, spread(2, d, window(0.8, 1.1, 2.1, 0x4a3626, PANES.lead)), spread(2, w, window(0.8, 1.1, 2.1, 0x4a3626, PANES.lead)), spread(2, d, window(0.8, 1.1, 2.1, 0x4a3626, PANES.lead))]);
  let [cw, cd, cz] = [w, d, 0];
  for (let f = 1; f < floors; f++) {
    const [y0, y1] = [g + h * (f - 1), g + h * f];
    cd += over;
    cz += over / 2;
    const n = Math.max(2, Math.round(cw / 1.9));
    const win = (k: number, l: number) => spread(k, l, { w: 0.85, y0: y0 + 0.85, y1: y1 - 0.45, fill: glass(0x4a3626, PANES.lead), deep: 0.12 });
    b.walls(0, cz, cw, cd, y0, y1, wall, [win(n, cw), win(2, cd), win(2, cw), win(2, cd)]);
    const [x0, x1, z0, z1] = [-cw / 2, cw / 2, cz + cd / 2, cz - cd / 2];
    framing(b, [x0, z0], [x1, z0], y0, y1, n * 2, true);
    framing(b, [x1, z0], [x1, z1], y0, y1, 5, true);
    framing(b, [x1, z1], [x0, z1], y0, y1, 5, false);
    framing(b, [x0, z1], [x0, z0], y0, y1, 5, true);
    if (b.lod < 2) {
      b.quad([x0, y0, z0 - over], [x1, y0, z0 - over], [x1, y0, z0], [x0, y0, z0], shaded(BEAM, 0.7));
      for (let i = 0; i <= 4 && !b.lod; i++) b.bar([x0 + 0.1 + ((cw - 0.2) * i) / 4, y0 - 0.5, z0 - over + 0.02], [x0 + 0.1 + ((cw - 0.2) * i) / 4, y0 - 0.05, z0 - 0.04], 0.16, 0.16, BEAM);
    }
  }
  if (gabled) {
    b.at(0, 0, cz, 90, () => b.gable(0, 0, cd, cw, eave, eave + cw * 0.72, roof, { wall, eave: 0.35, side: 0.4, edge: BEAM, ridge: shaded(roof, 0.8) }));
    if (b.lod < 2) {
      const [z, t] = [cz + cd / 2, eave + cw * 0.72];
      b.at(0, 0, z, 0, () => {
        framing(b, [-cw * 0.32, 0], [cw * 0.32, 0], eave, eave + 1.5, 4, false);
        b.facade([-0.5, 0.02], [0.5, 0.02], eave + 0.35, eave + 1.5, wall, { open: [{ u: 0.5, w: 0.75, y0: eave + 0.4, y1: eave + 1.4, fill: glass(0x4a3626, PANES.lead), deep: 0.02 }] });
        b.bar([0, eave + 1.5, 0.05], [0, t - 0.4, 0.05], 0.18, 0.05, BEAM);
      });
    }
    chimney(b, cw * 0.27, cz - cd * 0.2, eave + 0.8, eave + cw * 0.72 + 0.7, skin(M.brick, 0x8d4b38), 0.9, 0.7);
  } else {
    b.gable(0, cz, cw, cd, eave, eave + cd * 0.52, roof, { wall, eave: 0.4, side: 0.3, edge: BEAM, ridge: shaded(roof, 0.8) });
    chimney(b, cw * 0.4, cz, eave + cd * 0.3, eave + cd * 0.52 + 1.1, skin(M.brick, 0x8d4b38), 0.7, 1.1);
    if (b.lod < 2) {
      // 老虎窗
      for (const x of cw > 8 ? [-cw * 0.24, cw * 0.24] : [0]) {
        const zf = cz + cd / 2 - cd * 0.12;
        const y = eave + cd * 0.52 * 0.24;
        b.facade([x - 0.7, zf], [x + 0.7, zf], y - 0.2, y + 1.15, wall, { open: [{ u: 0.7, w: 0.9, y0: y + 0.1, y1: y + 1.05, fill: glass(0x4a3626, PANES.lead), deep: 0.08 }] });
        b.at(x, 0, zf - cd * 0.13, 90, () => b.gable(0, 0, cd * 0.26, 1.4, y + 1.15, y + 2.0, roof, { wall, eave: 0.12, side: 0.12 }));
        for (const s of [-1, 1]) b.quad(...(s > 0 ? [[x + 0.7, y - 0.2, zf], [x + 0.7, y + 0.9, zf - cd * 0.22], [x + 0.7, y + 1.15, zf - cd * 0.22], [x + 0.7, y + 1.15, zf]] : [[x - 0.7, y + 1.15, zf], [x - 0.7, y + 1.15, zf - cd * 0.22], [x - 0.7, y + 0.9, zf - cd * 0.22], [x - 0.7, y - 0.2, zf]]) as [V3, V3, V3, V3], wall);
      }
    }
  }
}

/** 城垛：沿線排列的齒 */
function battlement(b: Build, p0: V2, p1: V2, y: number, m: Skin, t = 0.5): void {
  const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const a = (Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]) * 180) / Math.PI;
  b.at(p0[0], 0, p0[1], a, () => {
    if (b.lod === 2) { b.box(l / 2, 0, l, t, y, y + 1.05, m); return; }
    b.box(l / 2, 0, l, t, y, y + 0.75, m);
    const n = Math.max(1, Math.round(l / 2.1));
    for (let i = 0; i < n; i++) b.box(((i + 0.5) / n) * l, 0, (l / n) * 0.56, t, y + 0.75, y + 1.6, m);
  });
}

function towerRound(b: Build, x: number, z: number, r: number, y0: number, y1: number, roof: Skin | null, m: Skin = CASTLE): void {
  const n = b.seg(20);
  b.lathe(x, z, [[r * 1.14, y0], [r, y0 + (y1 - y0) * 0.25], [r, y1 - 1.6], [r + 0.55, y1 - 0.7], [r + 0.55, y1]], n, m);
  if (roof) {
    b.lathe(x, z, [[r + 1.0, y1 - 0.15], [r + 0.8, y1 + 0.3], [r * 0.5, y1 + r * 1.7], [0.12, y1 + r * 3], [0.05, y1 + r * 3 + 1.4]], n, roof);
  } else {
    b.disc(x, z, y1 - 0.4, r + 0.5, n, shaded(m, 0.8));
    const k = b.lod === 2 ? 0 : 10;
    b.lathe(x, z, [[r + 0.55, y1], [r + 0.55, y1 + 0.7], [r + 0.1, y1 + 0.7], [r + 0.1, y1 - 0.4]], n, m);
    for (let i = 0; i < k; i++) b.at(x, 0, z, (i / k) * 360, () => b.box(0, r + 0.32, (r * 6.28) / k / 1.8, 0.45, y1 + 0.7, y1 + 1.6, m));
  }
  if (b.lod < 2) for (let i = 0; i < 6; i++) {
    const y = y0 + (y1 - y0) * (0.35 + (i % 3) * 0.2);
    b.at(x, 0, z, i * 62 + 20, () => b.facade([-0.35, r + 0.03], [0.35, r + 0.03], y, y + 2, m, { open: [{ u: 0.35, w: 0.34, y0: y + 0.15, y1: y + 1.6, arch: 0.18, fill: i % 2 ? DARK : glass(0x3a3028, PANES.one, 0.8), deep: 0.02 }] }));
  }
}

function towerSquare(b: Build, x: number, z: number, w: number, y0: number, y1: number, roof: Skin | null, open?: readonly Opening[]): void {
  b.walls(x, z, w, w, y0, y1, CASTLE, [open, open, open, open]);
  b.box(x, z, w + 0.9, w + 0.9, y1, y1 + 0.5, CASTLE, { bottom: shaded(CASTLE, 0.6) });
  const h = (w + 0.9) / 2 - 0.25;
  for (const [p, q] of [[[-h, h], [h, h]], [[h, h], [h, -h]], [[h, -h], [-h, -h]], [[-h, -h], [-h, h]]] as Array<[V2, V2]>) battlement(b, [x + p[0], z + p[1]], [x + q[0], z + q[1]], y1 + 0.5, CASTLE);
  if (roof) b.hip(x, z, w - 0.8, w - 0.8, y1 + 1, y1 + w * 1.05, 0, roof, { eave: 0 });
}

/** 古堡：外郭城牆、門樓、六座塔、主樓與大廳 */
function castle(b: Build): void {
  const g = -9;
  const ring: V2[] = [[-34, 24], [-9, 31], [9, 31], [33, 22], [38, -6], [20, -30], [-16, -32], [-38, -10]];
  const wallH = 8;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    if (i === 1) return;
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [nx, nz] = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
    b.facade(p, q, g, wallH, CASTLE, { open: spread(Math.floor(l / 7), l, { w: 0.3, y0: 3.4, y1: 5, fill: DARK, deep: 0.3, upTo: 0 }) });
    const [pi, qi]: [V2, V2] = [[p[0] - nx * 2, p[1] - nz * 2], [q[0] - nx * 2, q[1] - nz * 2]];
    b.facade(qi, pi, 0, wallH - 1.1, CASTLE);
    b.quad([p[0], wallH - 1.1, p[1]], [q[0], wallH - 1.1, q[1]], [qi[0], wallH - 1.1, qi[1]], [pi[0], wallH - 1.1, pi[1]], shaded(CASTLE, 0.85));
    battlement(b, [p[0] - nx * 0.25, p[1] - nz * 0.25], [q[0] - nx * 0.25, q[1] - nz * 0.25], wallH - 0.2, CASTLE);
  });
  for (const i of [0, 3, 4, 5, 6, 7]) towerRound(b, ring[i][0], ring[i][1], i === 5 ? 4.6 : 3.8, g, i === 5 ? 16 : 12.5, i % 2 ? BLUESLATE : null);
  // 庭院地面
  b.prism(ring.map(([x, z]): V2 => [x * 0.95, z * 0.95]), -1, 0.05, CASTLE, skin(M.cobble, 0xa89d86));
  // 門樓：雙塔夾拱門
  for (const s of [-1, 1]) towerRound(b, s * 7, 31.5, 3.6, g, 14.5, BLUESLATE);
  const gate: Opening = { u: 5, w: 4.2, y0: 0.05, y1: 3.2, arch: 2.1, pointed: true, fill: null, deep: 5 };
  b.facade([-5, 33], [5, 33], g, 12, CASTLE, { open: [gate, ...[2.3, 7.7].map((u) => ({ u, ...window(0.7, 7.4, 9.2, 0x3a3028, PANES.lead) }))] });
  b.facade([5, 28], [-5, 28], g, 12, CASTLE, { open: [{ ...gate, deep: 0 }] });
  b.quad([-5, 12, 33], [5, 12, 33], [5, 12, 28], [-5, 12, 28], CASTLE);
  battlement(b, [-4, 32.7], [4, 32.7], 12, CASTLE);
  if (b.lod < 2) for (let i = 0; i < 6; i++) b.box(-1.8 + i * 0.72, 31.4, 0.12, 0.12, 2.4, 5.4, IRON);
  // 主樓
  const win = spread(2, 13, window(1.0, 6, 8.4, 0x3a3028, PANES.lead, { arch: 0.5, trim: STONE }));
  const hi = spread(3, 13, window(0.9, 13, 15.4, 0x3a3028, PANES.lead, { arch: 0.45, trim: STONE }));
  towerSquare(b, -11, -9, 13, -2, 24, BLUESLATE, [...win, ...hi, ...spread(2, 13, window(0.7, 19.5, 21, 0x3a3028, PANES.lead))]);
  for (const [x, z] of [[-17.5, -2.5], [-4.5, -15.5]] as V2[]) towerRound(b, x, z, 1.9, 13, 28.5, BLUESLATE);
  // 大廳：尖拱窗、陡屋頂、扶壁
  const hall = spread(5, 24, window(1.7, 2.6, 6, 0x3a3028, PANES.lead, { arch: 1.5, pointed: true, trim: STONE }));
  b.walls(10, -8, 24, 11.5, -1, 9.4, CASTLE, [hall, [{ u: 5.75, ...window(3, 3, 6.2, 0x3a3028, PANES.lead, { arch: 2.4, pointed: true, trim: STONE }) }], hall, undefined]);
  b.gable(10, -8, 24, 11.5, 9.4, 18, BLUESLATE, { wall: CASTLE, eave: 0.4, side: 0, ridge: IRON });
  if (b.lod < 2) for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) b.box(-2 + i * 4.8, -8 + s * 6.3, 1, 1.4, -1, 7.6, CASTLE);
  // 庭院側翼：馬廄與廚房
  b.walls(-24, 8, 9, 18, -1, 5, RUBBLE, [undefined, [...spread(4, 18, window(0.9, 1.2, 2.6, 0x3a3028, PANES.lead)), door(9, 2.4, 2.8, 0x4c3626, { arch: 0.8 })]]);
  b.at(-24, 0, 8, 90, () => b.gable(0, 0, 18, 9, 5, 10, TILE, { wall: RUBBLE }));
  b.walls(24, 9, 8, 14, -1, 4.6, RUBBLE, [undefined, undefined, undefined, [...spread(3, 14, window(0.9, 1.2, 2.6, 0x3a3028, PANES.lead)), door(9.3, 1.4, 2.4, 0x4c3626)]]);
  b.at(24, 0, 9, 90, () => b.gable(0, 0, 14, 8, 4.6, 9, TILE, { wall: RUBBLE }));
  chimney(b, 24, 4.5, 6, 10.8, CASTLE, 1.2, 1.2);
  // 庭院水井
  b.lathe(2, 12, [[1.3, 0], [1.3, 0.9], [1, 0.9], [1, 0.3]], b.seg(12), CASTLE);
  for (const s of [-1, 1]) b.box(2 + s * 1.15, 12, 0.18, 0.18, 0.9, 2.8, OAK);
  b.gable(2, 12, 3, 2.2, 2.8, 3.9, TILE);
  // 旗桿
  for (const [x, z, y] of [[-11, -9, 38], [20, -30, 31]] as V3[]) {
    b.bar([x, y - 5, z], [x, y + 3, z], 0.14, 0.14, OAK);
    const f = skin(M.cloth, 0xa22f2c, { param: 9 });
    b.quad([x, y + 1, z], [x + 4, y + 0.7, z + 0.5], [x + 4, y + 2.5, z + 0.5], [x, y + 2.9, z], f);
    b.quad([x + 4, y + 0.7, z + 0.45], [x, y + 1, z - 0.05], [x, y + 2.9, z - 0.05], [x + 4, y + 2.5, z + 0.45], f);
  }
}

/** 灰泥牆：乘上各棟的塗裝色（聚落配置的 tints） */
const COB = skin(M.plaster, 0xefe6d0, { paint: true });
const OCH = skin(M.plaster, 0xe0c48e, { paint: true });
const PINK = skin(M.plaster, 0xdcae94, { paint: true });

export const EU_KIT: IsleKit = {
  eu_house: { ...HOUSE, house: true, w: 7.2, d: 10.5, draw: (b) => timberHouse(b, 7, 9.5, 3, COB, TILE, 0x3f5b46, true, false) },
  eu_house2: { ...HOUSE, house: true, w: 9.2, d: 9.5, draw: (b) => timberHouse(b, 9, 8.6, 2, OCH, TILE, 0x7a2f24, false, false) },
  eu_house3: { ...HOUSE, house: true, w: 6.4, d: 11, draw: (b) => timberHouse(b, 6.2, 10, 3, PINK, shaded(TILE, 0.85), 0x2f4a63, true, true) },
  eu_shop: { ...HOUSE, house: true, w: 8.4, d: 10, draw: (b) => timberHouse(b, 8.2, 9, 3, COB, BLUESLATE, 0x5a3524, false, true) },
  /** 石造茅草農舍 */
  eu_cottage: {
    ...HOUSE, house: true, w: 12, d: 7.5,
    draw: (b) => {
      const s = skin(M.rubble, 0xc0ae8c, { paint: true });
      b.walls(0, 0, 11, 6, -2, 2.6, s, [[{ u: 2, ...window(1, 1, 2.1, 0xf2efe6, PANES.lead) }, door(5, 1, 2.05, 0x3f6b52), { u: 8.4, ...window(1, 1, 2.1, 0xf2efe6, PANES.lead) }], undefined, spread(3, 11, window(0.8, 1, 2)), undefined]);
      b.gable(0, 0, 11, 6, 2.6, 6.8, skin(M.thatch, 0xa88d62), { wall: s, eave: 0.7, side: 0.35, thick: 0.4 });
      for (const x of [-5, 5]) chimney(b, x, 0, 4.5, 8, s, 0.9, 1);
      if (b.lod < 2) b.lathe(1.2, 3.3, [[0.3, 0], [0.55, 1], [0.35, 2]], 7, skin(M.leaf, 0x4d7034, { param: 3 }));
    },
  },
  /** 石造穀倉 */
  eu_barn: {
    ...HOUSE, house: true, w: 18, d: 10,
    draw: (b) => {
      b.walls(0, 0, 17, 9, -2, 4, { ...RUBBLE, paint: true }, [[{ u: 8.5, w: 3.6, y0: 0, y1: 3.4, fill: skin(M.plank, 0x4b3a2b), deep: 0.35 }, ...[3, 14].map((u) => ({ u, w: 0.4, y0: 1.6, y1: 2.9, fill: DARK }))]]);
      b.gable(0, 0, 17, 9, 4, 9.6, TILE, { wall: skin(M.plank, 0x5e4a38), eave: 0.5, side: 0.3 });
    },
  },
  /** 鐘樓與市集廳：底層開放柱廊 */
  eu_clock: {
    ...LARGE, house: true, w: 20, d: 12, lamps: [[-6, 3, 6.3], [6, 3, 6.3]],
    draw: (b) => {
      const s = skin(M.ashlar, 0xc2b290);
      const arcade = (n: number, l: number) => spread(n, l, { w: 2.5, y0: 0.05, y1: 2.4, arch: 1.25, fill: null, deep: 0.5 });
      b.box(1.8, 0, 17, 11, -2, 0.05, s, { top: skin(M.cobble, 0xa89d86) });
      b.walls(1.8, 0, 16, 10, 0.05, 4.4, s, [arcade(4, 16), arcade(3, 10), arcade(4, 16), undefined]);
      b.box(1.8, 0, 9, 4, 0, 4.3, shaded(s, 0.75));
      b.walls(1.8, 0, 16.8, 10.8, 4.4, 8.2, COB, [spread(6, 16.8, window(1, 5.4, 7.3, 0x4a3626, PANES.lead)), spread(3, 10.8, window(1, 5.4, 7.3, 0x4a3626, PANES.lead)), spread(6, 16.8, window(1, 5.4, 7.3, 0x4a3626, PANES.lead))]);
      framing(b, [-6.6, 5.4], [10.2, 5.4], 4.4, 8.2, 12, true);
      framing(b, [10.2, 5.4], [10.2, -5.4], 4.4, 8.2, 8, true);
      framing(b, [10.2, -5.4], [-6.6, -5.4], 4.4, 8.2, 12, true);
      b.hip(1.8, 0, 16.8, 10.8, 8.2, 14.6, 8, TILE, { eave: 0.6 });
      // 鐘塔
      b.walls(-7.4, 0, 5.4, 5.4, -2, 20, s, [[door(2.7, 1.5, 2.4, 0x4c3626, { arch: 0.7 }), ...[7.6, 12].map((y) => ({ u: 2.7, ...window(0.8, y, y + 1.8, 0x3a3028, PANES.lead, { arch: 0.4 }) }))]]);
      for (const y of [6, 14.6, 19.6]) b.box(-7.4, 0, 6, 6, y, y + 0.4, s, { bottom: shaded(s, 0.6) });
      b.walls(-7.4, 0, 5, 5, 20, 23.6, s, [0, 1, 2, 3].map(() => spread(2, 5, { w: 1.3, y0: 20.5, y1: 22.2, arch: 0.65, fill: DARK, deep: 0.4 })));
      b.hip(-7.4, 0, 5, 5, 23.6, 33, 0, BLUESLATE, { eave: 0.5 });
      if (b.lod < 2) for (let k = 0; k < 4; k++) b.at(-7.4, 17.4, 0, k * 90, () => {
        b.grid(14, 1, (i, j) => { const a = (i / 14) * Math.PI * 2; return [[Math.sin(a) * 1.5 * (j ? 0 : 1), Math.cos(a) * 1.5 * (j ? 0 : 1), 2.76], 0, 0]; }, skin(M.plaster, 0xf4eedb));
        b.box(0, 2.8, 0.13, 0.06, 0, 1.2, DARK);
        b.box(-0.4, 2.8, 0.85, 0.06, -0.06, 0.07, DARK);
      });
    },
  },
  eu_castle: { ...LARGE, house: true, farM: 34000, w: 86, d: 76, lamps: [[-3, 4.5, 34], [3, 4.5, 34], [10, 3, 4], [-14, 3, 10]], draw: castle },
  /** 市集攤位 */
  eu_stall: {
    ...SMALL, farM: 1200, w: 3.4, d: 2.6,
    draw: (b) => {
      for (const x of [-1.5, 1.5]) for (const z of [-1, 1]) b.box(x, z, 0.1, 0.1, -0.4, z > 0 ? 2.1 : 2.6, OAK);
      const c = skin(M.cloth, 0xffffff, { param: 4, paint: true });
      b.quad([-1.8, 2.05, 1.4], [1.8, 2.05, 1.4], [1.8, 2.7, -1.2], [-1.8, 2.7, -1.2], c);
      b.quad([1.8, 2.0, 1.4], [-1.8, 2.0, 1.4], [-1.8, 2.65, -1.2], [1.8, 2.65, -1.2], shaded(c, 0.6));
      b.box(0, 0.5, 3, 0.9, 0.55, 0.85, DARKWOOD);
      if (b.lod < 2) for (let i = 0; i < 5; i++) b.lathe(-1.2 + i * 0.6, 0.5, [[0.24, 0.85], [0.2, 1.08], [0, 1.16]], 7, skin(M.leaf, [0xc8472f, 0xd9a13a, 0x6f9a3c, 0xc96b2a, 0x8a3b4a][i]));
    },
  },
  /** 石拱橋：三孔 */
  eu_bridge: {
    ...HOUSE, farM: 8000, w: 7, d: 46,
    draw: (b) => {
      const s = skin(M.ashlar, 0xa99b80);
      const deck = (u: number): number => 4.4 - 3.0 * (Math.abs(u - 23) / 23) ** 1.7;
      const line: V2[] = [[0, -3], [46, -3], ...Array.from({ length: 13 }, (_, i): V2 => [46 - (46 * i) / 12, deck(46 - (46 * i) / 12) + 0.9])];
      const arches: Opening[] = [[9.5, 8, -0.8, 1.7], [23, 11.5, -0.8, 3.7], [36.5, 8, -0.8, 1.7]].map(([u, w, y1, a]) => ({ u, w, y0: -3, y1, arch: a, fill: null, deep: 5 }));
      b.facade([2.5, 23], [2.5, -23], -3, 5, s, { outline: line, open: arches });
      b.facade([-2.5, -23], [-2.5, 23], -3, 5, s, { outline: line, open: arches.map((o) => ({ ...o, deep: 0 })) });
      b.grid(1, 12, (i, j) => { const u = (46 * j) / 12; return [[i ? 2.1 : -2.1, deck(u), 23 - u], i * 4.2, u]; }, skin(M.cobble, 0x9c927e));
      b.grid(12, 1, (i, j) => { const u = (46 * i) / 12; return [[-2.1, deck(u) + j * 0.9, 23 - u], u, j]; }, s, false);
      b.grid(12, 1, (i, j) => { const u = 46 - (46 * i) / 12; return [[2.1, deck(u) + j * 0.9, 23 - u], u, j]; }, s, false);
      for (const x of [-2.3, 2.3]) for (let i = 0; i < 12; i++) { const [p, q] = [(46 * i) / 12, (46 * (i + 1)) / 12]; b.quad([x - 0.2, deck(p) + 0.9, 23 - p], [x + 0.2, deck(p) + 0.9, 23 - p], [x + 0.2, deck(q) + 0.9, 23 - q], [x - 0.2, deck(q) + 0.9, 23 - q], s); }
      if (b.lod < 2) for (const z of [7, -7]) for (const x of [-3, 3]) b.prism([[x - 0.8, z - 1.1], [x + 0.8, z - 1.1], [x + 0.8, z + 1.1], [x - 0.8, z + 1.1]], -3, 1.4, s);
    },
  },
  /** 水井 */
  eu_well: {
    ...SMALL, w: 3, d: 3,
    draw: (b) => {
      b.lathe(0, 0, [[1.15, -0.5], [1.15, 0.85], [0.85, 0.85], [0.85, 0.2]], b.seg(12), GREY_STONE);
      for (const s of [-1, 1]) b.box(s, 0, 0.16, 0.16, 0.8, 2.5, OAK);
      b.gable(0, 0, 2.6, 1.9, 2.5, 3.4, TILE);
      b.bar([-1, 1.9, 0], [1, 1.9, 0], 0.16, 0.16, OAK);
    },
  },
  /** 乾草堆 */
  /** 菜圃的木造工具屋 */
  eu_shed: {
    ...SMALL, farM: 2200, w: 3, d: 2.6,
    draw: (b) => {
      const wall = skin(M.plank, 0x6d563f);
      b.walls(0, 0, 2.7, 2.2, -0.8, 2, wall, [[door(0.9, 0.85, 1.75, 0x4d5b46)], undefined, undefined, spread(1, 2.2, { w: 0.6, y0: 1, y1: 1.6, fill: glass(0xe6dfcc, PANES.four) })]);
      b.gable(0, 0, 2.7, 2.2, 2, 2.95, TILE, { wall, eave: 0.25, side: 0.2 });
      if (!b.lod) b.lathe(1.75, 0.6, [[0.32, -0.2], [0.38, 0.4], [0.33, 0.85], [0, 0.85]], 9, skin(M.plank, 0x5a4634));
    },
  },
  eu_hay: { ...SMALL, farM: 2200, w: 4, d: 4, draw: (b) => b.lathe(0, 0, [[1.7, -0.4], [1.95, 1], [1.5, 2.4], [0, 3.5]], b.seg(10), skin(M.thatch, 0xc7a75f)) },
};
