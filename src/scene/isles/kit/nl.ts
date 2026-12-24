import { glass, spread, type Build, type Opening, type V2, type V3 } from './build';
import { chimney, DARK, DARKWOOD, door, HOUSE, IRON, LARGE, OAK, SMALL, STONE, window, type IsleKit } from './common';
import { M, PANES, shaded, skin, type Skin } from './skins';

/** 風車島：運河街屋、風車、秤量所、吊橋、農舍與稜堡 */
const BRICK = skin(M.brick, 0xb0593f);
const TRIM = skin(M.ashlar, 0xe6dfcc);
const PAN = skin(M.pantile, 0xbf6a43);
/** 青灰釉瓦與淺橘瓦：街屋屋頂不只一色 */
const PAN_GREY = skin(M.pantile, 0x6d7780);
const PAN_PALE = skin(M.pantile, 0xd08a5c);
const GREEN = 0x24443a;

/** 山牆外形：u 為 0～w 的 [位置, 高度]，由左下往右下 */
function gableLine(kind: 'step' | 'bell' | 'neck' | 'spout', w: number, eave: number, top: number): V2[] {
  const half: V2[] = [];
  if (kind === 'step') {
    const n = 5;
    for (let i = 0; i < n; i++) {
      const x = (w / 2 - 0.45) * (i / n);
      const y = eave + 0.5 + ((top - eave) * (i + 0.4)) / n;
      half.push([x, y - (i ? 0 : 0.4)], [x + (w / 2 - 0.45) / n, y - (i ? 0 : 0.4)]);
    }
    half.push([w / 2 - 0.45, top + 0.5]);
  } else if (kind === 'bell') {
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      half.push([(w / 2 - 0.7) * t ** 0.8 * (0.55 + 0.45 * t), eave + (top - eave) * (1 - (1 - t) ** 2.2)]);
    }
    half.push([w / 2 - 0.7, top + 0.35]);
  } else if (kind === 'neck') half.push([0, eave + 0.3], [w * 0.1, eave + 0.3], [w * 0.13, eave + 1.1], [w * 0.24, eave + 2.0], [w * 0.29, eave + 2.3], [w * 0.29, top + 0.1], [w * 0.36, top + 0.35]);
  else half.push([0, eave], [w * 0.4, top - 0.4], [w * 0.4, top + 0.2]);
  return [[0, -1.2], [w, -1.2], ...half.map(([x, y]): V2 => [w - x, y]), ...[...half].reverse()];
}

/** 運河街屋：窄面寬、深進，正面高窗與裝飾山牆，頂端伸出吊貨梁 */
function canalHouse(b: Build, w: number, d: number, floors: number, kind: 'step' | 'bell' | 'neck' | 'spout', wall: Skin, doorColor: number, roof = PAN, frame = 0xf3efe4): void {
  const fh = [3.7, 3.4, 3.1, 2.8];
  const eave = fh.slice(0, floors).reduce((a, h) => a + h, 0.5);
  const top = eave + w * 0.78;
  const front: Opening[] = [];
  const n = w > 7 ? 3 : 2;
  let y = 0.5;
  for (let f = 0; f < floors; f++) {
    const h = fh[f];
    if (f === 0) {
      const s = w / (n + 1);
      front.push(door(s * 0.72, 1.15, 3.1, doorColor, { trim: TRIM, y0: 0.5 }));
      for (let i = 1; i <= n - (n > 2 ? 0 : 0); i++) if (s * (i + 0.85) < w - 0.7) front.push({ u: s * (i + 0.85), ...window(1.25, y + 0.55, y + h - 0.55, frame, PANES.twelve, { trim: TRIM }) });
    } else front.push(...spread(n, w, window(1.15, y + 0.55, y + h - 0.45, frame, PANES.twelve, { trim: TRIM }), 0.35));
    y += h;
  }
  // 閣樓的貨門與吊梁
  front.push({ u: w / 2, w: 1.2, y0: eave + 0.5, y1: eave + 2.1, arch: 0.35, fill: skin(M.plank, GREEN), trim: TRIM });
  if (top - eave > 5.2) front.push({ u: w / 2, w: 0.7, y0: eave + 3.1, y1: eave + 3.9, fill: glass(frame, PANES.two), trim: TRIM });
  b.facade([-w / 2, d / 2], [w / 2, d / 2], -1.2, eave, wall, { open: front, outline: gableLine(kind, w, eave, top) });
  // 山牆背面與厚度：屋頂前緣縮在山牆後
  b.facade([w / 2, d / 2 - 0.35], [-w / 2, d / 2 - 0.35], eave - 0.2, eave, shaded(wall, 0.8), { outline: gableLine(kind, w, eave, top).map(([u, v]): V2 => [w - u, Math.max(v, eave - 0.2)]) });
  const line = gableLine(kind, w, eave, top).slice(2);
  if (b.lod < 2) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [p, q] = [line[i], line[i + 1]];
      b.quad([p[0] - w / 2, p[1], d / 2], [p[0] - w / 2, p[1], d / 2 - 0.35], [q[0] - w / 2, q[1], d / 2 - 0.35], [q[0] - w / 2, q[1], d / 2], TRIM);
    }
    b.bar([0, eave + 2.75, d / 2 - 0.2], [0, eave + 2.75, d / 2 + 1.1], 0.16, 0.2, DARKWOOD, true);
  }
  if (b.lod === 0) {
    // 白石飾帶與門階
    for (const yy of [0.45, 0.5 + fh[0] - 0.12, eave]) b.box(0, d / 2 + 0.03, w, 0.08, yy, yy + 0.16, TRIM);
    b.stairs((w / (n + 1)) * 0.72 - w / 2, 1.7, d / 2, d / 2 + 0.95, 0.5, 0, STONE);
  }
  const side = [undefined, undefined, [...spread(n, w, window(1.1, 1.4, 3, frame, PANES.six)), ...spread(n, w, window(1.1, eave - 2.4, eave - 0.9, frame, PANES.six))]] as const;
  // 側牆：各樓層的窗（少數封成磚龕）與鐵錨片；獨立或街角的房屋才看得到整面側牆
  const lots = d > 13 ? 4 : 3;
  const flank = (k: number): Opening[] => Array.from({ length: floors }, (_, f) => {
    const y0 = f ? 0.5 + fh[0] + (f - 1) * 3.2 + 0.75 : 1.35;
    return spread(lots, d, window(0.95, y0, y0 + (f ? 1.55 : 1.45), frame, PANES.six, { deep: 0.12 }), 1).filter((_o, i) => (i * 2 + f + k) % 5 > 0).map((o, i) => ((i + f * 3 + k) % 6 === 5 ? { ...o, fill: shaded(wall, 0.82) } : o));
  }).flat();
  // 第 1 級以貼面的窗代替挖洞，面數少、遠看相同
  const decal = (s: 1 | -1): void => {
    for (const o of flank(s > 0 ? 0 : 1)) {
      const x = s * (w / 2 + 0.03);
      const [z0, z1] = s > 0 ? [d / 2 - o.u + o.w / 2, d / 2 - o.u - o.w / 2] : [-d / 2 + o.u - o.w / 2, -d / 2 + o.u + o.w / 2];
      b.quad([x, o.y0, z0], [x, o.y0, z1], [x, o.y1, z1], [x, o.y1, z0], o.fill!, [0, 0, 1, 1]);
    }
  };
  if (b.lod === 1) for (const s of [1, -1] as const) decal(s);
  b.facade([w / 2, d / 2], [w / 2, -d / 2], -1.2, eave, shaded(wall, 0.96), { open: b.lod ? [] : flank(0) });
  b.facade([w / 2, -d / 2], [-w / 2, -d / 2], -1.2, eave, shaded(wall, 0.96), { open: side[2] });
  b.facade([-w / 2, -d / 2], [-w / 2, d / 2], -1.2, eave, shaded(wall, 0.96), { open: b.lod ? [] : flank(1) });
  if (b.lod === 0) for (const s of [-1, 1]) for (let f = 1; f < floors; f++) for (let i = 0; i < 4; i++) b.box(s * (w / 2 + 0.03), d * (0.36 - i * 0.24), 0.05, 0.09, 0.5 + fh[0] + (f - 1) * 3.2 - 0.35, 0.5 + fh[0] + (f - 1) * 3.2 + 0.35, IRON);
  // 屋脊沿深度方向
  b.at(0, 0, -0.18, 90, () => b.gable(0, 0, d - 0.36, w, eave, top - 0.35, roof, { eave: 0.12, side: 0, wall: shaded(wall, 0.96) }));
  chimney(b, w * 0.24, -d * 0.18, eave + w * 0.2, top + 0.9, wall);
}

/** 風車塔身：八角磚座、茅草塔身、環形平台與可轉帽頭 */
function mill(b: Build, tall: number, base: number): void {
  const n = 8;
  const thatch = skin(M.thatch, 0x7d6a50);
  const gallery = base + 0.2;
  b.lathe(0, 0, [[5.1, -1.5], [4.8, gallery]], n, BRICK, { hard: true, turn: 22.5 });
  b.lathe(0, 0, [[4.35, gallery], [3.5, gallery + (tall - gallery) * 0.45], [2.55, tall]], n, thatch, { hard: true, turn: 22.5 });
  b.lathe(0, 0, [[2.75, tall - 0.1], [2.8, tall + 0.3], [2.5, tall + 0.35]], b.seg(16), skin(M.plank, 0xe9e4d6));
  // 帽頭：船形
  const L = 3.4;
  const nv = [5, 3, 2][b.lod];
  for (const s of [1, -1]) b.grid(6, nv, (i, j) => { const t = i / 6; const z = (s > 0 ? 1 - t : t) * 2 * L - L; const v = j / nv; const w = 2.45 * Math.sqrt(Math.max(0.06, 1 - (z / (L + 0.3)) ** 2 * 0.75)); return [[s * w * Math.cos((v * Math.PI) / 2) ** 0.75, tall + 0.3 + 2.5 * Math.sin((v * Math.PI) / 2) * (0.86 + 0.14 * (z / L)), z], t * 7, v * 3.4]; }, thatch);
  b.facade([-2.0, L], [2.0, L], tall, tall + 2.6, skin(M.plank, GREEN), { outline: [[0.6, tall + 0.3], [3.4, tall + 0.3], [3, tall + 1.7], [2, tall + 2.7], [1, tall + 1.7]] });
  b.facade([2.0, -L], [-2.0, -L], tall, tall + 2.6, skin(M.plank, GREEN), { outline: [[0.6, tall + 0.3], [3.4, tall + 0.3], [3, tall + 1.5], [2, tall + 2.3], [1, tall + 1.5]] });
  b.lathe(0, 0, [[0.01, 0]], 5, IRON);
  b.bar([0, tall + 1.45, L - 0.6], [0, tall + 1.6, L + 1.1], 0.5, 0.5, OAK, true);
  // 塔門與窗
  if (b.lod < 2) {
    for (const [a, y] of [[0, 0], [90, 0], [180, 0], [45, gallery], [225, gallery], [0, gallery + 4.2], [180, gallery + 4.2], [90, gallery + 7]] as V2[]) {
      const r = y < gallery ? 4.45 : 4.35 - ((y - gallery) / (tall - gallery)) * 1.75 - 0.3;
      if (y + 2 > tall) continue;
      b.at(0, 0, 0, a, () => {
        if (y === 0 && a === 0) b.box(0, r + 0.05, 1.9, 0.3, 0, 2.7, skin(M.plank, GREEN));
        else b.facade([-0.5, r + 0.35], [0.5, r + 0.35], y + 1.1, y + 2.4, skin(M.plank, 0xe9e4d6), { open: [{ u: 0.5, w: 0.8, y0: y + 1.2, y1: y + 2.3, fill: glass(0xe9e4d6, PANES.six), deep: 0.05 }] });
      });
    }
    // 環形平台與斜撐
    const R = 7.0;
    const p = (k: number, r: number, y: number): V3 => [Math.sin(((k + 0.5) / n) * 6.2832) * r, y, Math.cos(((k + 0.5) / n) * 6.2832) * r];
    for (let k = 0; k < n; k++) {
      const [a, c, d, e] = [p(k, R, gallery), p(k + 1, R, gallery), p(k + 1, 4.2, gallery), p(k, 4.2, gallery)];
      b.quad(a, c, d, e, skin(M.plank, 0x8a7a62));
      b.quad(e, d, c, a, skin(M.plank, 0x4d4336));
      b.rail([a, c], 1.05, skin(M.timber, 0xe6e0d2), 1.8, 0.09);
      b.bar(p(k, 4.75, gallery - 2.8), p(k, R - 0.3, gallery - 0.1), 0.2, 0.2, OAK);
    }
    // 尾桿與絞盤
    b.bar([0, tall + 1.4, -L + 0.3], [0, gallery + 0.3, -6.6], 0.3, 0.3, OAK);
    for (const s of [-1, 1]) b.bar([s * 2.3, tall + 0.6, -1.5], [0, gallery + 1.2, -6.4], 0.16, 0.16, OAK);
  }
}

/** 四片格狀葉片，繞 z 軸旋轉；r＝半徑 */
function sails(b: Build, r: number): void {
  const wood = skin(M.timber, 0x6a5038);
  const cloth = skin(M.cloth, 0xb9a98a);
  b.lathe(0, 0, [[0, 0]], 5, wood);
  b.box(0, 0, 0.9, 0.5, -0.45, 0.45, IRON);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const p = (x: number, y: number, z: number): V3 => [x * c - y * s, x * s + y * c, z];
    b.bar(p(0, 0, 0), p(0, r, 0), 0.34, 0.3, wood, true);
    if (b.lod < 2) {
      const bars = b.lod ? 5 : 13;
      for (let i = 0; i <= bars; i++) b.bar(p(-0.35, r * (0.2 + (0.78 * i) / bars), 0.02), p(2.05, r * (0.2 + (0.78 * i) / bars), 0.14), 0.09, 0.07, wood);
      for (const x of [0.75, 1.4, 2.0]) b.bar(p(x, r * 0.2, 0.08), p(x, r * 0.98, 0.1), 0.08, 0.07, wood);
    }
    // 帆布收到一半：外側仍露出格柵
    const [y0, y1] = [r * 0.24, r * (k % 2 ? 0.94 : 0.94)];
    b.quad(p(0.2, y0, 0.2), p(1.95, y0, 0.24), p(1.95, y1, 0.24), p(0.2, y1, 0.2), cloth);
    b.quad(p(1.95, y0, 0.02), p(0.2, y0, 0.0), p(0.2, y1, 0.0), p(1.95, y1, 0.02), shaded(cloth, 0.75));
  }
}

/** 住宅牆面：磚色或灰泥色，再乘上每棟的深淺 */
const P = (tint: number, m: number = M.brick): Skin => skin(m, tint, { paint: true });

export const NL_KIT: IsleKit = {
  nl_step: { ...HOUSE, house: true, w: 7.6, d: 14, draw: (b) => canalHouse(b, 7.5, 14, 3, 'step', P(0xb25f43), GREEN) },
  nl_step2: { ...HOUSE, house: true, w: 6.4, d: 12, draw: (b) => canalHouse(b, 6.3, 12, 2, 'step', P(0x994b3b), 0x5a1f1c, PAN_PALE) },
  nl_bell: { ...HOUSE, house: true, w: 6.4, d: 13, draw: (b) => canalHouse(b, 6.3, 13, 3, 'bell', P(0x835646), 0x1f3448, PAN_GREY) },
  nl_bell2: { ...HOUSE, house: true, w: 7.1, d: 12, draw: (b) => canalHouse(b, 7, 12, 2, 'bell', P(0xede4cc, M.plaster), GREEN) },
  nl_neck: { ...HOUSE, house: true, w: 6.8, d: 14, draw: (b) => canalHouse(b, 6.7, 14, 4, 'neck', P(0xb27f58), 0x2c2a28) },
  nl_neck2: { ...HOUSE, house: true, w: 6, d: 12, draw: (b) => canalHouse(b, 5.9, 12, 3, 'neck', P(0x74858f, M.plaster), 0xc9b98a, PAN_GREY) },
  nl_spout: { ...HOUSE, house: true, w: 8, d: 15, draw: (b) => canalHouse(b, 7.9, 15, 3, 'spout', P(0xa85540), 0x7a2f24, PAN_PALE) },
  /** 農舍：大茅草屋頂帶磚造山牆 */
  nl_farm: {
    ...HOUSE, house: true, w: 24, d: 15,
    draw: (b) => {
      const wall = P(0xa0523a);
      b.walls(-6.5, 0, 9, 9, -1.2, 3.3, wall, [[...spread(3, 9, window(1.1, 1, 2.6, 0xf2efe6, PANES.six, { shutter: skin(M.plank, GREEN) })).slice(1), door(1.5, 1.1, 2.3, GREEN)], undefined, spread(3, 9, window(1.1, 1, 2.6)), spread(2, 9, window(1.1, 1, 2.6))]);
      b.at(-6.5, 0, 0, 0, () => b.gable(0, 0, 9, 9, 3.3, 8.6, PAN, { wall, side: 0.1 }));
      b.walls(5.6, 0, 14, 13, -1.2, 3.4, P(0x3c4a40, M.plank), [[{ u: 7, w: 3.4, y0: 0, y1: 3.1, fill: skin(M.plank, GREEN) }], undefined, undefined, undefined]);
      b.hip(5.6, 0, 14, 13, 3.4, 10.2, 3.2, skin(M.thatch, 0x8d7656), { eave: 0.7, thick: 0.35 });
      chimney(b, -4.4, 0, 7.4, 9.6, wall);
    },
  },
  /** 秤量所：廣場上的石造公共建築，附鐘塔 */
  nl_weigh: {
    ...LARGE, house: true, w: 18, d: 16, lamps: [[-4, 3.2, 8.9], [4, 3.2, 8.9]],
    draw: (b) => {
      const s = skin(M.ashlar, 0xc9bb9c);
      const w = window(1.5, 5.6, 8.2, 0xf3efe4, PANES.twelve, { trim: TRIM });
      const g = { w: 2.4, y0: 0.2, y1: 2.9, arch: 1.2, fill: skin(M.plank, GREEN), trim: TRIM, deep: 0.45 };
      b.walls(0, 0, 17, 15, -1.2, 9.4, BRICK, [[...spread(4, 17, g), ...spread(5, 17, w)], [...spread(3, 15, g), ...spread(4, 15, w)], [...spread(4, 17, w)], [...spread(3, 15, g), ...spread(4, 15, w)]]);
      for (const y of [4.7, 9.1]) b.box(0, 0, 17.5, 15.5, y, y + 0.35, s, { bottom: shaded(s, 0.7) });
      b.hip(0, 0, 17, 15, 9.4, 14.2, 3, skin(M.slate, 0x4c5560), { eave: 0.7 });
      // 鐘塔
      b.box(0, 0, 4.4, 4.4, 11, 17, BRICK);
      b.box(0, 0, 4.9, 4.9, 17, 17.4, s, { bottom: shaded(s, 0.7) });
      b.lathe(0, 0, [[1.9, 17.4], [1.9, 20.6]], 8, skin(M.plank, 0xe9e4d6), { hard: true, turn: 22.5 });
      b.lathe(0, 0, [[2.4, 20.6], [2.1, 21.1], [1.9, 22], [0.8, 22.9], [0.75, 24.2], [1.1, 24.6], [0.2, 26.4], [0.05, 28.6]], b.seg(12), skin(M.slate, 0x48606a));
      if (b.lod < 2) for (let k = 0; k < 4; k++) b.at(0, 0, 0, k * 90, () => { b.at(0, 14.4, 2.24, 0, () => { b.grid(12, 1, (i, j) => { const a = -(i / 12) * Math.PI * 2; return [[Math.sin(a) * -1.35 * j, Math.cos(a) * 1.35 * j, 0.03], 0, 0]; }, skin(M.plaster, 0xf4f0e2)); b.box(0, 0.05, 0.12, 0.05, 0, 1.1, DARK); b.box(0.35, 0.05, 0.8, 0.05, -0.05, 0.07, DARK); }); b.facade([-0.55, 1.95], [0.55, 1.95], 17.7, 20.2, skin(M.plank, 0xe9e4d6), { open: [{ u: 0.55, w: 0.9, y0: 17.9, y1: 19.4, arch: 0.45, fill: DARK, deep: 0.05 }] }); });
    },
  },
  /** 木造吊橋：跨 9 m 運河，白色門架與平衡梁 */
  nl_drawbridge: {
    ...HOUSE, farM: 6000, w: 6, d: 18,
    draw: (b) => {
      const w = skin(M.timber, 0xeeeade);
      b.box(0, 0, 4.6, 11, 1.0, 1.35, skin(M.plank, 0x7d6b54), { bottom: skin(M.plank, 0x4a3f33) });
      for (const s of [-1, 1]) {
        for (const q of [-1, 1]) b.quad([-2.3 * q * s, 0.0, s * 9], [2.3 * q * s, 0.0, s * 9], [2.3 * q * s, 1.35, s * 5.5], [-2.3 * q * s, 1.35, s * 5.5], skin(M.cobble, 0x9a9284));
        b.box(0, s * 5.7, 5.4, 0.9, -1.5, 1.3, BRICK);
        b.rail([[s * 2.2, 1.35, -5.4], [s * 2.2, 1.35, 5.4]], 1.05, w, 1.6, 0.1);
        // 門架在 −z 側，平衡梁往前拉起橋面
        b.bar([s * 2.5, 0.6, -5.2], [s * 2.1, 7.2, -5.2], 0.34, 0.34, w);
        b.bar([s * 1.9, 7.6, -9.6], [s * 1.9, 7.3, 1.6], 0.3, 0.4, w, true);
        b.bar([s * 1.9, 7.3, 1.5], [s * 2.2, 1.4, 1.5], 0.07, 0.07, IRON);
      }
      b.bar([-2.6, 7.2, -5.2], [2.6, 7.2, -5.2], 0.4, 0.4, w, true);
      b.bar([-1.9, 7.55, -9.4], [1.9, 7.55, -9.4], 0.7, 0.7, w, true);
      b.bar([-2.1, 5.2, -5.2], [2.1, 5.2, -5.2], 0.25, 0.25, w);
    },
  },
  nl_mill: { ...LARGE, w: 15, d: 15, draw: (b) => mill(b, 16.5, 6), spin: { part: 'nl_sails', hub: [0, 18.1, 4.7], rps: 0.17 } },
  nl_mill2: { ...LARGE, w: 15, d: 15, draw: (b) => mill(b, 13, 3.6), spin: { part: 'nl_sails2', hub: [0, 14.6, 4.7], rps: 0.2 } },
  nl_sails: { ...LARGE, w: 0, d: 0, draw: (b) => sails(b, 12.6) },
  nl_sails2: { ...LARGE, w: 0, d: 0, draw: (b) => sails(b, 10.6) },
  /** 起司市場的木架與圓形起司 */
  nl_cheese: {
    ...SMALL, w: 4, d: 2,
    draw: (b) => {
      b.box(0, 0, 3.6, 1.4, 0.35, 0.45, skin(M.plank, 0xa88452));
      const c = skin(M.plaster, 0xe2a32c);
      if (b.lod === 2) b.box(0, 0, 3.4, 1.2, 0.45, 0.8, c);
      else for (let i = 0; i < 8; i += b.lod + 1) for (let j = 0; j < 3; j++) b.lathe(-1.55 + i * 0.44, -0.42 + j * 0.42, [[0.17, 0.45], [0.2, 0.55], [0.17, 0.68], [0, 0.7]], 7, (i + j) % 4 ? c : skin(M.plaster, 0xb23a28));
    },
  },
};
