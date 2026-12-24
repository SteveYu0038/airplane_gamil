import type { YardItem } from '../harbor/yardData';
import { box, face, fineOf, frameOf, wall, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { TempleKind } from './templeData';
import { TemplePart as P } from './templeParts';
import { bar, gableRoof, hipRoof, ringRoof, skirtRoof, type RoofStyle } from './templeRoof';

/**
 * 廟宇、佛寺、祠堂、教堂與清真寺的立體結構（純函式，可單元測試）。局部座標：a 沿面寬、b 沿進深，正面朝 -b。
 * 格局依閩南式廟宇的一般形式（三川殿、拜殿、正殿、後殿、護龍、鐘鼓樓）簡化；各棟的細部為示意，不代表實際建物。
 * 門窗、彩繪、磚瓦與燈光由著色器計算（templeMaterial.ts）。
 */

const FOLK: RoofStyle = { tile: P.tile, curve: 1.4, lift: 0.55, ridge: 0.75, tail: 0.75 };
const ZEN: RoofStyle = { tile: P.zenTile, curve: 1.45, lift: 0.5, ridge: 0.6, tail: 0 };
const CLAN: RoofStyle = { tile: P.clayTile, curve: 1.25, lift: 0.45, ridge: 0.5, tail: 0.7 };
const scaled = (st: RoofStyle, k: number): RoofStyle => ({ ...st, lift: st.lift * k, ridge: st.ridge * k, tail: st.tail * k });

/** 建物往地下延伸的深度（m），另加占地範圍的地面高差 */
const FOUNDATION_M = 1;

interface Ctx {
  s: YardSink;
  fine: YardSink;
  it: YardItem;
  f: Frame;
  /** 牆底（埋入地面）與臺基頂面的海拔 */
  foot: number;
  floor: number;
}

interface Skin {
  side: number;
  front: number;
  roof: RoofStyle;
}
const FOLK_SKIN: Skin = { side: P.side, front: P.front, roof: FOLK };
const ZEN_SKIN: Skin = { side: P.zenWall, front: P.zenFront, roof: ZEN };
const CLAN_SKIN: Skin = { side: P.brickWall, front: P.brickFront, roof: CLAN };

const flat = (s: YardSink, part: number, seed: number, f: Frame, a0: number, a1: number, b0: number, b1: number, y: number): void =>
  face(s, part, seed, [f(a0, b1, y), f(a1, b1, y), f(a1, b0, y), f(a0, b0, y)], [0, b1 - b0, a1 - a0, b1 - b0, a1 - a0, 0, 0, 0], [a1 - a0, b1 - b0]);

/** 臺基：石砌側面、鋪面頂，正面中央有石階 */
function podium(c: Ctx, a0: number, a1: number, b0: number, b1: number, top: number, steps = true): void {
  box(c.s, P.stone, P.stone, P.paving, c.it.seed, c.f, a0, a1, b0, b1, c.foot, top, c.it.y);
  const rise = top - c.it.y;
  if (!steps || rise < 0.3) return;
  const [w, run, m] = [Math.min(3, (a1 - a0) * 0.22), rise * 2, (a0 + a1) / 2];
  face(c.fine, P.stairs, c.it.seed, [c.f(m - w, b0, top), c.f(m + w, b0, top), c.f(m + w, b0 - run, c.it.y), c.f(m - w, b0 - run, c.it.y)], [0, 0, w * 2, 0, w * 2, run, 0, run], [w * 2, run]);
}

/** 圓柱：六角柱近似 */
function column(s: YardSink, seed: number, f: Frame, a: number, b: number, r: number, y0: number, y1: number): void {
  const o = f(0, 0, 0);
  const at = (k: number): [number, number] => [Math.cos((k / 6) * Math.PI * 2), Math.sin((k / 6) * Math.PI * 2)];
  for (let k = 0; k < 6; k++) {
    const [p, q] = [at(k), at(k + 1)];
    const [m, n] = [f(p[0], p[1], 0), f(q[0], q[1], 0)];
    const [np, nq]: [P3, P3] = [[m[0] - o[0], 0, m[2] - o[2]], [n[0] - o[0], 0, n[2] - o[2]]];
    face(s, P.column, seed, [f(a + q[0] * r, b + q[1] * r, y0), f(a + p[0] * r, b + p[1] * r, y0), f(a + p[0] * r, b + p[1] * r, y1), f(a + q[0] * r, b + q[1] * r, y1)], [r * (k + 1), 0, r * k, 0, r * k, y1 - y0, r * (k + 1), y1 - y0], [r * 6, y1 - y0], [nq, np, np, nq]);
  }
}

/** 正面開間數：奇數，每間約 2.8 m；與著色器相同 */
export const baysOf = (w: number): number => Math.max(1, Math.floor((w / 2.8 - 1) / 2 + 0.5) * 2 + 1);

/** 前排立柱、簷下彩繪枋與燈籠 */
function porch(c: Ctx, a0: number, a1: number, b: number, y0: number, eave: number, lanterns: boolean): void {
  const n = baysOf(a1 - a0);
  const bay = (a1 - a0) / n;
  const h = Math.min(1.1, (eave - y0) * 0.26);
  wall(c.s, P.beam, c.it.seed, c.f, a0, b, a1, b, eave - h, eave + 0.05, eave - h);
  for (let i = 0; i <= n; i++) column(c.fine, c.it.seed, c.f, a0 + Math.min(Math.max(0.24, i * bay), n * bay - 0.24), b + 0.1, 0.22, y0, eave - h);
  if (!lanterns) return;
  for (let i = 0; i < n; i++) {
    const [a, y] = [a0 + (i + 0.5) * bay, eave - h - 0.15];
    box(c.fine, P.lantern, P.lantern, P.lantern, c.it.seed, c.f, a - 0.26, a + 0.26, b - 0.16, b + 0.36, y - 0.62, y);
  }
}

interface Hall {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  /** 地坪、屋簷與屋脊的海拔（m） */
  y: number;
  eave: number;
  ridge: number;
  roof: 'gable' | 'hip' | 'double' | 'three';
  /** 正面留出的步口深度（m）；0 為沒有前廊 */
  porch: number;
  lanterns?: boolean;
}

/** 一座殿：三面牆、內縮的正面、前廊與屋頂 */
function hall(c: Ctx, h: Hall, skin: Skin): void {
  const { s, fine, it, f } = c;
  const seed = it.seed;
  const [w, d] = [h.a1 - h.a0, h.b1 - h.b0];
  const [ma, mb] = [(h.a0 + h.a1) / 2, (h.b0 + h.b1) / 2];
  const at: Frame = (a, b, y) => f(a + ma, b + mb, y);
  const tall = h.eave - h.y;
  wall(s, skin.front, seed, f, h.a0, h.b0 + h.porch, h.a1, h.b0 + h.porch, h.y, h.eave, h.y);
  wall(s, skin.side, seed, f, h.a1, h.b0, h.a1, h.b1, h.y, h.eave, h.y);
  wall(s, skin.side, seed, f, h.a1, h.b1, h.a0, h.b1, h.y, h.eave, h.y);
  wall(s, skin.side, seed, f, h.a0, h.b1, h.a0, h.b0, h.y, h.eave, h.y);
  if (h.porch > 0) porch(c, h.a0, h.a1, h.b0, h.y, h.eave, h.lanterns ?? true);
  const over = Math.min(1.5, 0.5 + tall * 0.16, d * 0.3);
  const k = Math.min(1, 0.45 + w * 0.035);
  const st = scaled(skin.roof, k);
  const rect = { a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1, eave: h.eave, ridge: h.ridge, over, ground: h.y, wall: skin.side };
  if (h.roof === 'gable') gableRoof(s, fine, seed, f, rect, st);
  else if (h.roof === 'three') {
    // 三川脊：中央一段較高，兩側各有自己的脊
    const m = w * 0.21;
    const lift = Math.min(1, (h.ridge - h.eave) * 0.3);
    const wing = { ...rect, ridge: h.ridge - lift };
    gableRoof(s, fine, seed, f, { ...wing, a1: ma - m + 0.2 }, st);
    gableRoof(s, fine, seed, f, { ...wing, a0: ma + m - 0.2 }, st);
    gableRoof(s, fine, seed, f, { ...rect, a0: ma - m, a1: ma + m, eave: h.eave + lift, wall: P.beam }, st);
  } else if (h.roof === 'hip') hipRoof(s, fine, seed, at, w / 2 + over, d / 2 + over, h.eave - 0.25, h.ridge, st, P.beam);
  else {
    // 重簷：下層腰簷、中間一圈彩繪與窗，上層歇山
    const rise = h.ridge - h.eave;
    const [A, B] = [w * 0.37, d * 0.36];
    const [y1, y2] = [h.eave + rise * 0.24, h.eave + rise * 0.42];
    skirtRoof(s, fine, seed, at, w / 2 + over, d / 2 + over, h.eave - 0.25, A, B, y1, st);
    box(s, P.beam, P.beam, -1, seed, at, -A, A, -B, B, y1 - 0.4, y2 + 0.1, y1 - 0.4);
    hipRoof(s, fine, seed, at, A + over * 0.95, B + over * 0.95, y2 - 0.1, h.ridge, st, P.beam);
  }
  if (skin.roof.tail > 0 && w > 6) ridgeDragons(fine, seed, at, h.roof === 'double' ? w * 0.3 : h.roof === 'three' ? w * 0.17 : w * 0.36, h.ridge + st.ridge - 0.1, k);
}

/** 脊上的雙龍與中央的寶塔：起伏的長條，近看才有 */
function ridgeDragons(s: YardSink, seed: number, f: Frame, reach: number, y: number, k: number): void {
  for (const e of [-1, 1]) {
    const path = [0.2, 0.34, 0.48, 0.62, 0.78, 1].map((t, i) => [e * reach * t, 0, y + [0.5, 0.72, 0.3, 0.66, 0.24, 0.62][i] * k - 0.25] as const);
    bar(s, P.ridge, seed + 0.37, f, path, (t) => 0.5 * k * (1 - 0.6 * t), 0.28 * k);
  }
  const [r, h] = [0.3 * k, 1.35 * k];
  box(s, P.ridge, P.ridge, P.ridge, seed + 0.37, f, -r, r, -r, r, y - 0.1, y + h * 0.6);
  box(s, P.ridge, P.ridge, P.ridge, seed + 0.11, f, -r * 0.55, r * 0.55, -r * 0.55, r * 0.55, y + h * 0.6, y + h);
}

/** 單坡鐵皮雨棚：四腳鋼柱 */
function canopy(c: Ctx, a0: number, a1: number, b0: number, b1: number, y: number, eave: number): void {
  const { s, fine, it, f } = c;
  const m = (b0 + b1) / 2;
  const rise = (b1 - b0) * 0.12;
  const [W, l] = [a1 - a0, Math.hypot((b1 - b0) / 2, rise)];
  face(s, P.canopy, it.seed, [f(a1, b0, eave), f(a0, b0, eave), f(a0, m, eave + rise), f(a1, m, eave + rise)], [W, l, 0, l, 0, 0, W, 0], [W, l]);
  face(s, P.canopy, it.seed, [f(a0, b1, eave), f(a1, b1, eave), f(a1, m, eave + rise), f(a0, m, eave + rise)], [0, l, W, l, W, 0, 0, 0], [W, l]);
  for (const a of [a0 + 0.3, a1 - 0.3]) for (const b of [b0 + 0.3, b1 - 0.3]) box(fine, P.canopy, P.canopy, -1, it.seed, f, a - 0.08, a + 0.08, b - 0.08, b + 0.08, y, eave + 0.05);
}

/** 鐘鼓樓：方形樓身，上層開放、歇山頂 */
function belfry(c: Ctx, a: number, b: number, half: number, y: number, top: number, skin: Skin): void {
  const g: Frame = (p, q, h) => c.f(p + a, q + b, h);
  const { s, fine, it } = c;
  const [y1, y2] = [y + (top - y) * 0.46, y + (top - y) * 0.7];
  const st = scaled(skin.roof, 0.55);
  box(s, skin.side, skin.side, P.paving, it.seed, g, -half, half, -half, half, y, y1, y);
  skirtRoof(s, fine, it.seed, g, half + 0.7, half + 0.7, y1 - 0.35, half - 0.25, half - 0.25, y1 + 0.35, { ...st, ridge: 0 });
  const r = half - 0.35;
  box(s, P.storey, P.storey, -1, it.seed, g, -r, r, -r, r, y1 - 0.1, y2, y1);
  hipRoof(s, fine, it.seed, g, half + 0.55, half + 0.55, y2 - 0.15, top, st, P.beam);
}

function emitShrine(c: Ctx): void {
  const { it } = c;
  const [hw, hd] = [it.w / 2, it.d / 2];
  podium(c, -hw, hw, -hd, hd, c.floor);
  const shed = yardRand(it.seed, 1) < 0.38 && it.d > 4;
  const b0 = shed ? -hd + it.d * 0.36 : -hd + 0.15;
  const eave = c.floor + it.h * 0.52;
  hall(c, { a0: -hw + 0.35, a1: hw - 0.35, b0, b1: hd - 0.25, y: c.floor, eave, ridge: it.y + it.h, roof: yardRand(it.seed, 2) < 0.3 ? 'hip' : 'gable', porch: Math.min(1.2, (hd - b0) * 0.3) }, FOLK_SKIN);
  if (shed) canopy(c, -hw, hw, -hd - 0.4, b0 + 0.3, c.floor, eave - 0.1);
}

function emitSmall(c: Ctx): void {
  const { it } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  podium(c, -hw, hw, -hd, hd, c.floor);
  const cut = -hd + it.d * 0.36;
  const eave = c.floor + it.h * 0.5;
  hall(c, { a0: -hw + 0.4, a1: hw - 0.4, b0: cut, b1: hd - 0.3, y: c.floor, eave, ridge: top, roof: yardRand(it.seed, 2) < 0.45 ? 'gable' : 'hip', porch: 0.6, lanterns: false }, FOLK_SKIN);
  // 拜亭：四柱、較低的屋頂
  const [a, b0, e] = [hw * 0.82, -hd + 0.3, eave - 0.45];
  porch(c, -a, a, b0, c.floor, e, true);
  const st = scaled(FOLK, 0.6);
  hipRoof(c.s, c.fine, it.seed, (p, q, y) => c.f(p, q + (b0 + cut) / 2, y), a + 0.6, (cut - b0) / 2 + 0.75, e - 0.1, e + (top - eave) * 0.62, st, P.beam);
}

function emitMedium(c: Ctx): void {
  const { it } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  podium(c, -hw, hw, -hd, hd, c.floor);
  const [b1, b2] = [-hd + it.d * 0.36, -hd + it.d * 0.55];
  const front = c.floor + it.h * 0.42;
  hall(c, { a0: -hw + 0.4, a1: hw - 0.4, b0: -hd + 0.4, b1, y: c.floor, eave: front, ridge: it.y + it.h * 0.74, roof: yardRand(it.seed, 3) < 0.6 ? 'three' : yardRand(it.seed, 3) < 0.8 ? 'hip' : 'gable', porch: Math.min(2, it.d * 0.1) }, FOLK_SKIN);
  // 過水廊：兩殿之間較低的屋頂與側牆
  for (const k of [-1, 1]) {
    const [p, q] = k > 0 ? [b1, b2] : [b2, b1];
    wall(c.s, P.side, it.seed, c.f, k * (hw - 0.6), p, k * (hw - 0.6), q, c.floor, front - 0.4, c.floor);
  }
  canopy(c, -hw + 0.4, hw - 0.4, b1 - 0.4, b2 + 0.4, c.floor, front + 0.1);
  hall(c, { a0: -hw + 0.4, a1: hw - 0.4, b0: b2, b1: hd - 0.4, y: c.floor, eave: c.floor + it.h * 0.46, ridge: top, roof: yardRand(it.seed, 4) < 0.62 ? 'double' : 'hip', porch: 0.5, lanterns: false }, FOLK_SKIN);
}

function emitGreat(c: Ctx): void {
  const { it, s, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  podium(c, -hw, hw, -hd, hd, c.floor);
  const wing = Math.min(5.5, Math.max(2.8, it.w * 0.15));
  const inner = hw - wing - 0.3;
  const at = (t: number) => -hd + it.d * t;
  hall(c, { a0: -inner, a1: inner, b0: at(0) + 0.4, b1: at(0.22), y: c.floor, eave: c.floor + it.h * 0.34, ridge: it.y + it.h * 0.62, roof: 'three', porch: Math.min(2.2, it.d * 0.07) }, FOLK_SKIN);
  hall(c, { a0: -inner + 1.4, a1: inner - 1.4, b0: at(0.35), b1: at(0.68), y: c.floor + 0.5, eave: c.floor + it.h * 0.4, ridge: top, roof: 'double', porch: Math.min(2, it.d * 0.06) }, FOLK_SKIN);
  const back = yardRand(it.seed, 5) < 0.4;
  hall(c, { a0: -inner, a1: inner, b0: at(0.8), b1: at(1) - 0.4, y: c.floor, eave: c.floor + it.h * (back ? 0.62 : 0.36), ridge: it.y + it.h * (back ? 0.98 : 0.68), roof: back ? 'hip' : 'gable', porch: 0.6, lanterns: false }, FOLK_SKIN);
  // 兩側護龍：屋脊沿進深方向
  for (const k of [-1, 1] as const) {
    const [p, q] = [k * (hw - wing), k * (hw - 0.3)];
    const [a0, a1] = [Math.min(p, q), Math.max(p, q)];
    const [b0, b1] = [at(0.16), at(1) - 0.4];
    const [e, r] = [c.floor + it.h * 0.24, it.y + it.h * 0.4];
    const g: Frame = (a, b, y) => f(-b, a, y);
    wall(s, P.side, it.seed, f, k > 0 ? a1 : a0, k > 0 ? b0 : b1, k > 0 ? a1 : a0, k > 0 ? b1 : b0, c.floor, e, c.floor);
    wall(s, P.side, it.seed, f, k > 0 ? a0 : a1, k > 0 ? b1 : b0, k > 0 ? a0 : a1, k > 0 ? b0 : b1, c.floor, e, c.floor);
    wall(s, P.side, it.seed, f, a1, b1, a0, b1, c.floor, e, c.floor);
    gableRoof(s, c.fine, it.seed, g, { a0: b0, a1: b1, b0: -a1, b1: -a0, eave: e, ridge: r, over: 0.5, ground: c.floor, wall: P.side }, scaled(FOLK, 0.6));
    belfry(c, (a0 + a1) / 2, at(0.08), Math.min(2.6, wing * 0.48), c.floor, it.y + it.h * 0.78, FOLK_SKIN);
  }
}

/** 樓閣式：各層逐漸內縮、每層一圈腰簷，頂層為重簷殿堂；大型者正面兩側有鐘鼓樓 */
function emitTiered(c: Ctx, skin: Skin): void {
  const { it, s, fine, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const crown = Math.min(9, Math.max(5.5, it.h * 0.36), it.h * 0.6);
  const body = it.h - crown;
  const n = Math.max(1, Math.round(body / 3.9));
  const each = body / n;
  const st = scaled(skin.roof, 0.7);
  let [A, B] = [hw - 0.8, hd - 0.8];
  for (let i = 0; i < n; i++) {
    const [y0, y1] = [i ? it.y + i * each : c.foot, it.y + (i + 1) * each];
    box(s, P.storey, P.storey, -1, it.seed, f, -A, A, -B, B, y0, y1, it.y + i * each);
    const [a, b] = [A - Math.min(1, A * 0.09), B - Math.min(1, B * 0.09)];
    flat(s, P.paving, it.seed, f, -A, A, -B, B, y1);
    skirtRoof(s, fine, it.seed, f, A + 0.8, B + 0.8, y1 - 0.95, A - 0.02, B - 0.02, y1 - 0.05, { ...st, ridge: 0 });
    // 露臺石欄杆
    box(fine, P.stone, P.stone, -1, it.seed, f, -A, A, -B, B, y1 - 0.05, y1 + 0.9, y1);
    [A, B] = [a, b];
  }
  const y = it.y + body;
  hall(c, { a0: -A, a1: A, b0: -B, b1: B, y, eave: y + crown * 0.42, ridge: top, roof: B > 3.6 ? 'double' : 'hip', porch: Math.min(1.6, B * 0.25) }, skin);
  // 正面入口的門廳
  const e = Math.min(hw * 0.62, 6);
  const gate = c.it.y + Math.min(each, 4.4);
  porch(c, -e, e, -hd - 0.4, c.it.y, gate - 0.6, true);
  hipRoof(s, fine, it.seed, (a, b, h) => f(a, b - hd + 0.4, h), e + 0.6, 1.9, gate - 0.8, gate + 1.6, st, P.beam);
  if (it.w > 17) for (const k of [-1, 1]) belfry(c, k * (hw - 2.6), -hd + 2.6, 2.1, it.y + each - 0.1, it.y + each + Math.min(8.5, crown + each * 0.4), skin);
}

function emitZen(c: Ctx): void {
  const { it } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  podium(c, -hw, hw, -hd, hd, c.floor);
  hall(c, { a0: -hw + 1, a1: hw - 1, b0: -hd + 1, b1: hd - 0.8, y: c.floor, eave: c.floor + it.h * 0.42, ridge: top, roof: it.w * it.d > 420 || (it.w * it.d > 90 && yardRand(it.seed, 2) < 0.6) ? 'double' : 'hip', porch: Math.min(2, it.d * 0.13), lanterns: yardRand(it.seed, 3) < 0.4 }, ZEN_SKIN);
}

/** 佛寺樓房：平屋頂的多層樓房，中央屋頂上有殿堂 */
function emitZenBlock(c: Ctx): void {
  const { it, s, fine, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const crown = Math.min(9.5, Math.max(6, it.h * 0.4), it.h * 0.62);
  const y = top - crown;
  box(s, P.annexWall, P.annexWall, -1, it.seed, f, -hw, hw, -hd, hd, c.foot, y + 0.9, it.y);
  flat(s, P.flat, it.seed, f, -hw, hw, -hd, hd, y);
  skirtRoof(s, fine, it.seed, f, hw + 0.9, hd + 0.9, y - 0.1, hw - 0.1, hd - 0.1, y + 0.95, { ...scaled(ZEN, 0.7), ridge: 0 });
  const [A, B] = [Math.min(hw * 0.62, hd * 1.3), hd * 0.7];
  hall(c, { a0: -A, a1: A, b0: -B, b1: B, y, eave: y + crown * 0.42, ridge: top, roof: B > 3.6 ? 'double' : 'hip', porch: Math.min(1.8, B * 0.25), lanterns: false }, ZEN_SKIN);
  const e = Math.min(hw * 0.5, 5);
  porch(c, -e, e, -hd - 2, it.y, it.y + 3.6, false);
  hipRoof(s, fine, it.seed, (a, b, h) => f(a, b - hd - 0.8, h), e + 0.7, 2, it.y + 3.4, it.y + 5.6, scaled(ZEN, 0.6), P.beam);
}

/** 祠堂：紅磚、紅瓦與燕尾脊；夠大者為兩進加護龍 */
function emitClan(c: Ctx): void {
  const { it, s, f, fine } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  podium(c, -hw, hw, -hd, hd, c.floor);
  const eave = c.floor + it.h * 0.5;
  if (it.d < 10) {
    hall(c, { a0: -hw + 0.3, a1: hw - 0.3, b0: -hd + 0.3, b1: hd - 0.3, y: c.floor, eave, ridge: top, roof: 'three', porch: Math.min(1.4, it.d * 0.16), lanterns: false }, CLAN_SKIN);
    return;
  }
  const wing = it.w > 14 ? 2.8 : 0;
  const inner = hw - wing - 0.3;
  const [b1, b2] = [-hd + it.d * 0.3, hd - it.d * 0.38];
  hall(c, { a0: -inner, a1: inner, b0: -hd + 0.4, b1, y: c.floor, eave: eave - 0.4, ridge: top - 0.9, roof: 'three', porch: 1.3, lanterns: false }, CLAN_SKIN);
  hall(c, { a0: -inner, a1: inner, b0: b2, b1: hd - 0.3, y: c.floor, eave, ridge: top, roof: 'gable', porch: 1.2, lanterns: false }, CLAN_SKIN);
  for (const k of [-1, 1]) {
    const a = k * (wing ? hw - 0.3 : inner);
    wall(s, P.brickWall, it.seed, f, a, k > 0 ? b1 - (wing ? 3 : 0) : b2 + (wing ? 3 : 0), a, k > 0 ? b2 + (wing ? 3 : 0) : b1 - (wing ? 3 : 0), c.floor, eave - 0.9, c.floor);
    if (!wing) continue;
    const [p, q] = [k * (hw - wing), a];
    const g: Frame = (u, v, y) => f(-v, u, y);
    gableRoof(s, fine, it.seed, g, { a0: b1 - 3, a1: b2 + 3, b0: -Math.max(p, q), b1: -Math.min(p, q), eave: eave - 0.9, ridge: eave + 0.6, over: 0.4, ground: c.floor, wall: P.brickWall }, { ...CLAN, lift: 0.1, tail: 0, ridge: 0.3 });
  }
}

/** 八角寶塔：逐層內縮的塔身與腰簷，頂端為相輪 */
function emitPagoda(c: Ctx): void {
  const { it, s, f } = c;
  if (it.w * it.d > 260) {
    emitTiered(c, ZEN_SKIN);
    return;
  }
  const n = Math.max(3, Math.round((it.h - 3.5) / 3.6));
  const each = (it.h - 3.5) / n;
  let r = Math.min(it.w, it.d) / 2 - 0.5;
  const shrink = 1 - 0.36 / n;
  for (let i = 0; i < n; i++) {
    const [y0, y1] = [i ? it.y + i * each : c.foot, it.y + (i + 1) * each];
    for (let k = 0; k < 8; k++) {
      const at = (j: number): [number, number] => [Math.cos(((j + 0.5) / 8) * Math.PI * 2) * r, Math.sin(((j + 0.5) / 8) * Math.PI * 2) * r];
      const [p, q] = [at(k), at(k + 1)];
      wall(s, P.storey, it.seed, f, p[0], p[1], q[0], q[1], y0, y1, it.y + i * each);
    }
    const next = i === n - 1 ? 0 : r * shrink - 0.02;
    ringRoof(s, P.zenTile, it.seed, f, 8, r + 0.95, y1 - 0.5, next, i === n - 1 ? y1 + 1.6 : y1 + 0.35, 0.3);
    r *= shrink;
  }
  box(s, P.lantern, P.lantern, P.lantern, it.seed, f, -0.16, 0.16, -0.16, 0.16, it.y + it.h - 2, it.y + it.h);
}

function emitAnnex(c: Ctx): void {
  const { it, s, fine, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const eave = top - Math.min(3, it.h * 0.34, hd * 0.8);
  box(s, P.annexWall, P.annexWall, -1, it.seed, f, -hw, hw, -hd, hd, c.foot, eave + 0.05, it.y);
  const st = scaled(yardRand(it.seed, 1) < 0.5 ? ZEN : FOLK, 0.55);
  const [A, B] = [hw + 0.8, hd + 0.8];
  if (A >= B) hipRoof(s, fine, it.seed, f, A, B, eave - 0.1, top, st, P.beam);
  else hipRoof(s, fine, it.seed, (a, b, y) => f(-b, a, y), B, A, eave - 0.1, top, st, P.beam);
}

/** 十字架：直立面朝正面 */
function cross(s: YardSink, seed: number, f: Frame, a: number, b: number, y: number, h: number): void {
  const [t, r] = [h * 0.05, h * 0.3];
  box(s, P.cross, P.cross, P.cross, seed, f, a - t, a + t, b - t, b + t, y, y + h);
  box(s, P.cross, P.cross, P.cross, seed, f, a - r, a + r, b - t, b + t, y + h * 0.62, y + h * 0.62 + t * 2);
}

/** 教堂：屋脊沿進深方向，正面為山牆；鐘塔在一側或正中 */
function emitChurch(c: Ctx): void {
  const { it, s, fine, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  const style = yardRand(it.seed, 1);
  const eave = it.y + it.h * (style < 0.75 ? 0.5 : 0.3);
  const g: Frame = (a, b, y) => f(-b, a, y);
  const tower = it.w > 6.5 && style < 0.7;
  const half = Math.min(2.2, it.w * 0.17);
  const ta = style < 0.45 ? (yardRand(it.seed, 2) < 0.5 ? -1 : 1) * (hw - half) : 0;
  wall(s, P.churchFront, it.seed, f, -hw, -hd, hw, -hd, c.foot, eave, it.y);
  wall(s, P.churchWall, it.seed, f, hw, -hd, hw, hd, c.foot, eave, it.y);
  wall(s, P.churchWall, it.seed, f, hw, hd, -hw, hd, c.foot, eave, it.y);
  wall(s, P.churchWall, it.seed, f, -hw, hd, -hw, -hd, c.foot, eave, it.y);
  gableRoof(s, fine, it.seed, g, { a0: -hd, a1: hd, b0: -hw, b1: hw, eave, ridge: top, over: 0.5, ground: it.y, wall: P.churchWall }, { tile: P.churchRoof, curve: 1, lift: 0, ridge: 0, tail: 0 });
  // 正面山牆的壓頂
  for (const k of [-1, 1]) bar(fine, P.churchWall, it.seed, g, [[-hd - 0.32, k * (hw + 0.45), eave - 0.35], [-hd - 0.32, 0, top - 0.02]], () => 0.34, 0.3);
  if (!tower) {
    // 門前的小門廊
    const [pw, pe] = [Math.min(1.9, hw * 0.55), Math.min(eave - 0.2, it.y + 3)];
    gableRoof(s, fine, it.seed, g, { a0: -hd - 2.2, a1: -hd + 0.2, b0: -pw, b1: pw, eave: pe, ridge: pe + pw * 0.8, over: 0.3, ground: it.y, wall: P.churchWall }, { tile: P.churchRoof, curve: 1, lift: 0, ridge: 0, tail: 0 });
    for (const k of [-1, 1]) box(fine, P.churchWall, P.churchWall, -1, it.seed, f, k * pw - 0.16, k * pw + 0.16, -hd - 2.2, -hd - 1.88, c.foot, pe + 0.05, it.y);
    cross(s, it.seed, f, 0, -hd - 0.25, top - 0.4, 2.6);
    return;
  }
  const high = it.y + it.h * (1.2 + 0.3 * yardRand(it.seed, 3));
  const h: Frame = (a, b, y) => f(a + ta, b - hd + half - 0.5, y);
  box(s, P.churchWall, P.churchWall, P.flat, it.seed, h, -half, half, -half, half, c.foot, high, it.y);
  const spire = half * (style < 0.3 ? 3.2 : 1.6);
  for (let k = 0; k < 4; k++) {
    const p = [[-1, -1], [1, -1], [1, 1], [-1, 1]][k];
    const q = [[1, -1], [1, 1], [-1, 1], [-1, -1]][k];
    const r = half + 0.25;
    face(s, P.churchRoof, it.seed, [h(q[0] * r, q[1] * r, high), h(p[0] * r, p[1] * r, high), h(0, 0, high + spire)], [r * 2, spire, 0, spire, r, 0], [r * 2, spire]);
  }
  cross(s, it.seed, h, 0, 0, high + spire - 0.2, 2.2);
}

/** 市區的教會大樓：平屋頂，正面直立的十字架板 */
function emitChapelBlock(c: Ctx): void {
  const { it, s, f } = c;
  const [hw, hd, top] = [it.w / 2, it.d / 2, it.y + it.h];
  box(s, P.annexWall, P.annexWall, -1, it.seed, f, -hw, hw, -hd, hd, c.foot, top + 0.9, it.y);
  flat(s, P.flat, it.seed, f, -hw, hw, -hd, hd, top);
  const a = (yardRand(it.seed, 2) < 0.5 ? -1 : 1) * hw * 0.55;
  const w = Math.min(1.8, hw * 0.3);
  box(s, P.churchWall, P.churchWall, P.flat, it.seed, f, a - w, a + w, -hd - 0.5, -hd + 1.4, c.foot, top + 3.6, it.y);
  cross(s, it.seed, f, a, -hd - 0.6, top - 1.4, 4);
}

/** 半球形圓頂 */
function dome(s: YardSink, seed: number, f: Frame, a: number, b: number, r: number, y: number, tall: number): void {
  const [n, m] = [16, 5];
  const o = f(0, 0, 0);
  const at = (i: number, j: number): [P3, P3] => {
    const [t, u] = [(i / n) * Math.PI * 2, (j / m) * (Math.PI / 2)];
    const [cx, cz] = [Math.cos(t) * Math.cos(u), Math.sin(t) * Math.cos(u)];
    const d = f(cx, cz, 0);
    return [f(a + cx * r, b + cz * r, y + Math.sin(u) * tall), [d[0] - o[0], Math.sin(u), d[2] - o[2]]];
  };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const q = [at(i + 1, j), at(i, j), at(i, j + 1), at(i + 1, j + 1)];
      const [u0, u1, v0, v1] = [i, i + 1, j, j + 1].map((v, k) => (k < 2 ? (v / n) * r * 6.283 : (v / m) * tall));
      face(s, P.dome, seed, q.map((p) => p[0]), [u1, v0, u0, v0, u0, v1, u1, v1], [r * 6.283, tall], q.map((p) => p[1]));
    }
  }
}

function emitMosque(c: Ctx): void {
  const { it, s, f } = c;
  const [hw, hd] = [it.w / 2, it.d / 2];
  const roof = it.y + it.h * 0.55;
  box(s, P.churchFront, P.churchWall, -1, it.seed, f, -hw, hw, -hd, hd, c.foot, roof + 0.8, it.y);
  flat(s, P.flat, it.seed, f, -hw, hw, -hd, hd, roof);
  const r = Math.min(hw, hd) * 0.55;
  box(s, P.churchWall, P.churchWall, -1, it.seed, f, -r, r, -r, r, roof, roof + 1.2, roof);
  dome(s, it.seed, f, 0, 0, r * 0.98, roof + 1.2, r * 1.1);
  for (const k of [-1, 1]) {
    const [a, b, t] = [k * (hw - 0.9), -hd + 0.9, it.y + it.h * 1.5];
    box(s, P.churchWall, P.churchWall, P.flat, it.seed, f, a - 0.8, a + 0.8, b - 0.8, b + 0.8, c.foot, t, it.y);
    dome(s, it.seed, f, a, b, 0.95, t, 1.7);
  }
}

/** 廟埕：石板鋪面；大型者外緣有石欄杆，靠近殿前有天公爐 */
function emitPlaza(c: Ctx): void {
  const { it, s, fine, f } = c;
  const [hw, hd, y] = [it.w / 2, it.d / 2, it.y + 0.12];
  box(s, P.stone, P.stone, P.paving, it.seed, f, -hw, hw, -hd, hd, c.foot, y, it.y);
  // 山坡上以擋土牆撐起的廟埕，三面都有欄杆
  const raised = (it.low ?? 0) > 1.6;
  if (raised) box(fine, P.stone, P.stone, P.stone, it.seed, f, -hw, hw, -hd, -hd + 0.24, y, y + 0.95, y);
  if (raised || (it.w > 11 && yardRand(it.seed, 1) < 0.55)) for (const k of [-1, 1]) box(fine, P.stone, P.stone, P.stone, it.seed, f, k * hw - 0.12, k * hw + 0.12, -hd, hd, y, y + 0.85, y);
  if (it.w > 7 && it.d > 5) {
    const b = hd - Math.min(3, it.d * 0.3);
    const r = Math.min(0.85, 0.4 + it.w * 0.025);
    box(fine, P.stone, P.stone, P.stone, it.seed, f, -r * 1.1, r * 1.1, b - r * 1.1, b + r * 1.1, y, y + 0.35, y);
    ringRoof(fine, P.furnace, it.seed, f, 8, r, y + 0.3, r * 0.75, y + 1.35, 0);
  }
}

/** 金爐：三層收分的爐身、層層腰簷 */
function emitFurnace(c: Ctx): void {
  const { it, s, f } = c;
  let r = Math.max(0.9, Math.min(it.w, it.d) / 2);
  const each = (it.h - 1.2) / 3;
  for (let i = 0; i < 3; i++) {
    const [y0, y1] = [i ? it.y + i * each : c.foot, it.y + (i + 1) * each];
    for (let k = 0; k < 6; k++) {
      const at = (j: number): [number, number] => [Math.cos(((j + 0.5) / 6) * Math.PI * 2) * r, Math.sin(((j + 0.5) / 6) * Math.PI * 2) * r];
      const [p, q] = [at(k), at(k + 1)];
      wall(s, P.furnace, it.seed, f, p[0], p[1], q[0], q[1], y0, y1, it.y + i * each);
    }
    const next = r * 0.74;
    ringRoof(s, P.tile, it.seed, f, 6, r + 0.42, y1 - 0.25, i === 2 ? 0 : next - 0.02, i === 2 ? it.y + it.h : y1 + 0.3, 0.18);
    r = next;
  }
}

/** 牌樓：四柱三間，中央較高 */
function emitGate(c: Ctx): void {
  const { it, s, fine, f } = c;
  const hw = it.w / 2;
  const m = hw * 0.4;
  const st = scaled(FOLK, 0.55);
  const [low, high] = [it.y + it.h * 0.56, it.y + it.h * 0.7];
  for (const a of [-hw + 0.3, -m, m, hw - 0.3]) box(s, P.column, P.column, -1, it.seed, f, a - 0.32, a + 0.32, -0.32, 0.32, c.foot, Math.abs(a) > m + 0.1 ? low : high, it.y);
  const beam = (a0: number, a1: number, y: number, h: number, top: number): void => {
    box(s, P.beam, P.beam, P.beam, it.seed, f, a0, a1, -0.26, 0.26, y - h, y, y - h);
    hipRoof(s, fine, it.seed, (a, b, v) => f(a + (a0 + a1) / 2, b, v), (a1 - a0) / 2 + 0.55, 1.25, y - 0.05, top, st, P.beam);
  };
  beam(-hw + 0.1, -m, low, 1, low + 1.5);
  beam(m, hw - 0.1, low, 1, low + 1.5);
  beam(-m - 0.2, m + 0.2, high, 1.3, it.y + it.h);
}

/** 戲臺：高臺、三面牆與歇山頂 */
function emitStage(c: Ctx): void {
  const { it, s, f } = c;
  const [hw, hd] = [it.w / 2, it.d / 2];
  const y = it.y + 1.2;
  box(s, P.stone, P.stone, P.paving, it.seed, f, -hw, hw, -hd, hd, c.foot, y, it.y);
  const eave = it.y + it.h * 0.68;
  for (const [a0, b0, a1, b1] of [[hw - 0.2, 0, hw - 0.2, hd - 0.2], [hw - 0.2, hd - 0.2, -hw + 0.2, hd - 0.2], [-hw + 0.2, hd - 0.2, -hw + 0.2, 0]]) wall(s, P.side, it.seed, f, a0, b0, a1, b1, y, eave, y);
  porch(c, -hw + 0.2, hw - 0.2, -hd + 0.2, y, eave, false);
  hipRoof(s, c.fine, it.seed, f, hw + 0.8, hd + 0.8, eave - 0.1, it.y + it.h, scaled(FOLK, 0.6), P.beam);
}

/** 臺基高度（m） */
const FLOOR_M: Readonly<Record<number, number>> = { [TempleKind.shrine]: 0.35, [TempleKind.small]: 0.5, [TempleKind.medium]: 0.7, [TempleKind.great]: 0.9, [TempleKind.zen]: 1, [TempleKind.clan]: 0.4 };

export function emitTemple(s: YardSink, it: YardItem, ox: number, oz: number): void {
  const c: Ctx = { s, fine: fineOf(s), it, f: frameOf(it, ox, oz), foot: it.y - (it.low ?? 0) - FOUNDATION_M, floor: it.y + (FLOOR_M[it.kind] ?? 0) };
  switch (it.kind) {
    case TempleKind.shrine:
      return emitShrine(c);
    case TempleKind.small:
      return emitSmall(c);
    case TempleKind.medium:
      return emitMedium(c);
    case TempleKind.great:
      return emitGreat(c);
    case TempleKind.tiered:
      return emitTiered(c, FOLK_SKIN);
    case TempleKind.zen:
      return emitZen(c);
    case TempleKind.zenBlock:
      return emitZenBlock(c);
    case TempleKind.clan:
      return emitClan(c);
    case TempleKind.pagoda:
      return emitPagoda(c);
    case TempleKind.annex:
      return emitAnnex(c);
    case TempleKind.church:
      return emitChurch(c);
    case TempleKind.chapelBlock:
      return emitChapelBlock(c);
    case TempleKind.mosque:
      return emitMosque(c);
    case TempleKind.belfry:
      return belfry(c, 0, 0, Math.min(it.w, it.d) / 2, c.foot, it.y + it.h, FOLK_SKIN);
    case TempleKind.plaza:
      return emitPlaza(c);
    case TempleKind.furnace:
      return emitFurnace(c);
    case TempleKind.gate:
      return emitGate(c);
    case TempleKind.stage:
      return emitStage(c);
  }
}
