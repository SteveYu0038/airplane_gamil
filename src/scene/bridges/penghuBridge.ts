import { PENGHU, greatBridge, penghuSteel } from '../../sim/greatBridges';
import { axes, footOf, glyph, mirror, mirrorEdges, overlap, railing, stations, strip, type BridgeModel, type BuildCtx, type Lod } from './bridgeParts';
import { SURF, chamfer, ellipse, place, surf, type Surf, type V3 } from './solid';

/**
 * 澎湖跨海大橋：六成是拋石海堤，中段為預力 I 型梁橋與兩跨鋼箱梁，兩端各有一座半圓拱門。
 * 尺寸依公路局公開資料（docs/bridges-r7.md）；堤面高程、拱門斷面與舊橋墩位置為推估，需驗證。
 */
const { half: W, lane: LANE } = PENGHU;
/** 拋石護坡：平台高程（含起伏仍低於兩側碼頭面）、坡腳深度與坡比 */
const BERM_Y = 1.85;
const TOE_Y = -3.5;
const SLOPE = 1.7;
/** I 型梁：每跨 6 支；鋼箱梁每跨 4 支 */
const BEAMS = 6;
const BOXES = 4;

/** 西端的道路低於兩側碼頭面：人行道、胸牆與欄杆墊高到碼頭面以上，不被碼頭面蓋住（m） */
const raise = (y: number): number => Math.min(0.86, Math.max(0, PENGHU.quayM + 0.06 - (y + 0.2)));
/** 人行道外緣的構件用這個高程放置 */
const raised = (ctx: BuildCtx): BuildCtx => ({ ...ctx, level: (s) => ctx.level(s) + raise(ctx.level(s)) });

/** 橋面以上：胸牆、人行道、紐澤西護欄（右半邊，由外往內） */
const deckTop = (y: number, lod: Lod, up = raise(y)): Array<readonly [number, number]> =>
  lod === 2
    ? [[W, y + 0.6]]
    : [
        [W, y + 0.62 + up],
        [W - 0.22, y + 0.62 + up],
        [W - 0.22, y + 0.2 + up],
        [LANE + 0.42, y + 0.2 + up],
        ...(lod === 0 ? ([[LANE + 0.36, y + 0.5]] as const) : []),
        [LANE + 0.3, y + 0.9],
        [LANE + 0.14, y + 0.9],
        ...(lod === 0 ? ([[LANE + 0.08, y + 0.32]] as const) : []),
        [LANE, y],
      ];
const topEdges = (lod: Lod): Surf[] => {
  const c = surf(SURF.concrete, 1.08, 0.1);
  return lod === 2 ? [] : [c, c, surf(SURF.paving, 1, 0, 0), ...(lod === 0 ? [c, c, c, c, c] : [c, c, c])];
};
const TOP = (lod: Lod): Surf => surf(SURF.asphalt, lod === 2 ? 1.6 : 1);

/** 平滑的一維亂數：拋石護坡的不規則輪廓 */
const wobble = (s: number, k: number): number => {
  const h = (n: number) => {
    const v = Math.sin(n * 127.1 + k * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const i = Math.floor(s);
  const f = s - i;
  return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f) - 0.5;
};

function dike(ctx: BuildCtx, from: number, to: number): void {
  const { bridge, solid, level, lod } = ctx;
  const rough = lod === 0 ? 0.55 : 0;
  const side = (s: number, k: number): Array<readonly [number, number]> => {
    const y = level(s);
    const berm = Math.min(BERM_Y, y - 0.7);
    const edge = W + 1.7;
    const at = (t: number, q: number): readonly [number, number] => [edge + (berm - TOE_Y) * SLOPE * (1 - t) + rough * wobble(s / 2.6, k + q) * 2, TOE_Y + (berm - TOE_Y) * t + rough * wobble(s / 3.1, k + q + 9)];
    return [at(0, 1), ...(lod === 0 ? [at(0.3, 2), at(0.55, 3), at(0.8, 4)] : []), at(1, 5), [W + 0.35, berm], [W, y - 0.05]];
  };
  const rock = surf(SURF.rock);
  const n = lod === 0 ? 4 : 1;
  const e = mirrorEdges([...Array<Surf>(n).fill(rock), rock, surf(SURF.wall, 0.95), surf(SURF.concrete, 1.05), ...topEdges(lod)], TOP(lod), null);
  const total = n * SLOPE;
  const v: Array<readonly [number, number] | undefined> = e.map((_, i) => (i < n ? [i * total, (i + 1) * total] : i >= e.length - 1 - n && i < e.length - 1 ? [(e.length - 1 - i) * total, (e.length - 2 - i) * total] : undefined));
  solid.sweep(
    stations(bridge, from, to, [3, 24, 90][lod]),
    (s) => {
      const top = deckTop(level(s), lod);
      const [r, l] = [side(s, 0), side(s, 40)];
      return [...r, ...top, ...top.slice().reverse().map(([u, h]) => [-u, h] as const), ...l.slice().reverse().map(([u, h]) => [-u, h] as const)];
    },
    e,
    { v }
  );
}

/** 橋台：海堤開口處的端牆與翼牆 */
function abutment(ctx: BuildCtx, s: number, out: 1 | -1): void {
  const { bridge, solid, level } = ctx;
  const f = bridge.at(s);
  const y = level(s);
  solid.box(f, -out * 1.1, 0, TOE_Y - 1, y - 0.1, 1.2, W + 0.05, surf(SURF.concrete, 0.95, 0, 128 + 30));
  for (const sg of [1, -1]) {
    // 翼牆擋住護坡的切面
    const top: V3 = place(f, 0, sg * (W + 0.3), Math.min(BERM_Y + 0.5, y - 0.4));
    const p = (b: number, h: number, a = 0): V3 => place(f, a, sg * b, h);
    const wide = (BERM_Y - TOE_Y) * SLOPE + W + 2.6;
    solid.outward([p(W, TOE_Y - 1), p(wide, TOE_Y - 1), p(W + 2.2, BERM_Y + 0.35), top], [f.dx * out, 0, f.dz * out], surf(SURF.concrete, 0.92, 0, 128 + 30), [0, 0, 10, 6]);
  }
}

function girders(ctx: BuildCtx, from: number, to: number, all: readonly number[]): void {
  const { bridge, solid, level, lod } = ctx;
  const deck = (s: number): Array<readonly [number, number]> => {
    const y = level(s);
    const low = lod === 2 ? 1.7 : 0.42;
    return mirror([[W - 0.5, y - low], [W, y - 0.3], ...deckTop(y, lod)]);
  };
  const c = surf(SURF.concrete, 1, 0.12, 0);
  solid.sweep(stations(bridge, from, to, [12, 30, 90][lod]), deck, mirrorEdges([c, c, ...topEdges(lod)], TOP(lod), surf(SURF.concrete, 0.7)), { cap: true });
  if (lod === 2) return;
  const [sa, sb] = penghuSteel();
  for (let i = 1; i < all.length; i++) {
    // 各跨之間留 0.3 m 的縫
    const [p, q] = [Math.max(from, all[i - 1] + 0.15), Math.min(to, all[i] - 0.15)];
    if (q - p < 1) continue;
    const steel = all[i - 1] > sa - 1 && all[i] < sb + 1;
    const st = stations(bridge, p, q, 15);
    const count = lod === 1 ? 1 : steel ? BOXES : BEAMS;
    const m = steel ? surf(SURF.steel, 0.95, 0.1, 2) : surf(SURF.concrete, 0.94, 0.08, 0);
    for (let k = 0; k < count; k++) {
      const u = count === 1 ? 0 : -W + 1.5 + ((2 * W - 3) * k) / (count - 1);
      const w = count === 1 ? W - 1.2 : steel ? 0.95 : 0.36;
      const d = steel ? 2.4 : 1.9;
      const y = (s: number, h: number) => level(s) - h;
      if (steel || count === 1) {
        solid.sweep(st, (s) => [[u - w * 0.85, y(s, d)], [u + w * 0.85, y(s, d)], [u + w, y(s, 0.4)], [u - w, y(s, 0.4)]], [m, m, null, m], { cap: true });
      } else {
        // I 型斷面：下翼板、腹板
        solid.sweep(st, (s) => [[u - w, y(s, d)], [u + w, y(s, d)], [u + w, y(s, d - 0.24)], [u + 0.12, y(s, d - 0.46)], [u + 0.12, y(s, 0.7)], [u + 0.42, y(s, 0.42)], [u - 0.42, y(s, 0.42)], [u - 0.12, y(s, 0.7)], [u - 0.12, y(s, d - 0.46)], [u - w, y(s, d - 0.24)]], [m, m, m, m, m, null, m, m, m, m]);
        solid.box(bridge.at(p + 0.2), 0, u, y(p, d), y(p, 0.4), 0.2, 0.3, m, true);
        solid.box(bridge.at(q - 0.2), 0, u, y(q, d), y(q, 0.4), 0.2, 0.3, m, true);
      }
    }
    // 端橫隔梁
    if (lod === 0) for (const s of [p + 0.3, q - 0.3]) solid.box(bridge.at(s), 0, 0, level(s) - (steel ? 1.9 : 1.5), level(s) - 0.42, 0.15, W - 1.5, surf(SURF.concrete, 0.8), true);
  }
}

function pier(ctx: BuildCtx, s: number, kind: 'twin' | 'block'): void {
  const { bridge, solid, level, lod } = ctx;
  const f = bridge.at(s);
  const [sa, sb] = penghuSteel();
  const top = level(s) - (s > sa - 1 && s < sb + 1 ? 2.4 : 1.9) - 0.35;
  const base = 1.3;
  const c = surf(SURF.concrete, 0.96, 0, 128 + 25);
  const foot = Math.max(-9, footOf(ctx, f));
  if (kind === 'block') {
    solid.box(f, 0, 0, foot, Math.min(base, top - 0.8), 2.8, 6.2, c);
    solid.loft(f, [{ y: Math.min(base, top - 0.8), at: chamfer(1.1, 5.0, 0.5) }, { y: top - 0.9, at: chamfer(1.1, 5.0, 0.5) }, { y: top, at: chamfer(1.2, 5.9, 0.5) }], c, { top: true });
  } else {
    // 基礎 11.5 × 13 m，上有兩支圓柱與帽梁
    const cap = [{ y: foot, at: chamfer(5.75, 6.5, 1.2) }, { y: base - 0.25, at: chamfer(5.75, 6.5, 1.2) }, { y: base, at: chamfer(5.5, 6.25, 1.2) }];
    solid.loft(f, lod === 0 ? cap : [cap[0], cap[2]], c, { top: true });
    const n = [18, 10, 6][lod];
    for (const sg of [1, -1]) solid.loft(f, [{ y: base - 0.1, at: ellipse(n, 0.95, 0.95, 0, sg * 3.4) }, { y: top - 1.3, at: ellipse(n, 0.95, 0.95, 0, sg * 3.4) }], c, { smooth: true });
    if (lod === 2) solid.box(f, 0, 0, top - 1.5, top, 1.15, 6, c, true);
    else solid.loft(f, [{ y: top - 1.5, at: chamfer(1.05, 4.7, 0.15) }, { y: top - 0.9, at: chamfer(1.15, 6.0, 0.15) }, { y: top, at: chamfer(1.15, 6.0, 0.15) }], c, { top: true, bottom: true });
  }
  if (lod === 0) for (let k = 0; k < BEAMS; k++) solid.box(f, 0, -W + 1.5 + ((2 * W - 3) * k) / (BEAMS - 1), top, top + 0.36, 0.8, 0.3, surf(SURF.steel, 1, 0, 3));
}

/** 橋頭拱門：直立的兩腳與半圓拱，拱圈兩面沿弧線嵌「澎湖跨海大橋」 */
function gate(ctx: BuildCtx, s: number): void {
  const { bridge, solid, level, lod } = ctx;
  const f = bridge.at(s);
  const y = level(s);
  const [inner, outer, ha] = [W + 0.35, W + 1.95, 0.8];
  const spring = y + 1.6;
  const n = [28, 14, 8][lod];
  // 拱軸上的點：t 由右腳經拱頂到左腳
  const foot = Math.min(y - 2.6, 0.4);
  const path: Array<[number, number, number, number]> = [[1, 0, 0, foot]];
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    path.push([Math.cos(a), Math.sin(a), 0, spring]);
  }
  path.push([-1, 0, 0, foot]);
  const at = (i: number, r: number, a: number): V3 => {
    const [c, u, , base] = path[i];
    return place(f, a, c * r, base + u * r);
  };
  const m = surf(SURF.tower, 1, 0.85, 0);
  for (let i = 1; i < path.length; i++) {
    const [c0, u0] = path[i - 1];
    const [c1, u1] = path[i];
    const { right } = axes(f);
    const radial: V3 = [right[0] * (c0 + c1), u0 + u1, right[2] * (c0 + c1)];
    const back: V3 = [-radial[0], -radial[1], -radial[2]];
    solid.outward([at(i - 1, outer, -ha), at(i - 1, outer, ha), at(i, outer, ha), at(i, outer, -ha)], radial, m, [0, i, 1.6, i + 1]);
    solid.outward([at(i - 1, inner, -ha), at(i - 1, inner, ha), at(i, inner, ha), at(i, inner, -ha)], back, m, [0, i, 1.6, i + 1]);
    for (const sg of [1, -1]) solid.outward([at(i - 1, inner, ha * sg), at(i - 1, outer, ha * sg), at(i, outer, ha * sg), at(i, inner, ha * sg)], [f.dx * sg, 0, f.dz * sg], m, [0, i, 1.6, i + 1]);
  }
  // 柱腳基座：蓋住柱腳與拋石、碼頭面的交界
  if (lod < 2) {
    for (const sg of [1, -1]) {
      const c = (sg * (W + 0.12 + outer + 0.4)) / 2;
      const h = (outer + 0.4 - W - 0.12) / 2;
      const ring = (k: number): Array<[number, number]> => chamfer(ha + 0.45 - k, h - k, 0.12).map(([a, b]) => [a, b + c]);
      solid.loft(f, [{ y: -0.4, at: ring(0) }, { y: PENGHU.quayM + 0.42, at: ring(0) }, { y: PENGHU.quayM + 0.55, at: ring(0.13) }], surf(SURF.concrete, 1.02, 0.35, 0), { top: true });
    }
  }
  if (lod === 0) {
    const mid = (inner + outer) / 2;
    for (const sg of [1, -1] as const) {
      const { right } = axes(f);
      [...'澎湖跨海大橋'].forEach((ch, i) => {
        const a = (2.5 - i) * 0.215;
        // 字的上方為半徑方向；面向 sg 一側的閱讀方向為 −right × sg
        const r: V3 = [right[0] * -sg * Math.cos(a), Math.sin(a), right[2] * -sg * Math.cos(a)];
        const up: V3 = [right[0] * sg * Math.sin(a), Math.cos(a), right[2] * sg * Math.sin(a)];
        const p = place(f, sg * (ha + 0.03), sg * Math.sin(a) * mid, spring + Math.cos(a) * mid);
        glyph(solid, ch, p, r, up, 1.25, surf(SURF.letter, 1, 1, 0));
      });
    }
  }
}

/** 舊橋墩座：基座露出水面不到一公尺，上方墩身在高低不一的位置斷開 */
function oldPier(ctx: BuildCtx, s: number, i: number): void {
  const { solid, lod } = ctx;
  const f = ctx.bridge.at(s);
  const at = -W - 11.5;
  const n = [12, 6, 4][lod];
  const c = surf(SURF.concrete, 0.74, 0, 128 + 12);
  const h = wobble(i * 0.77, 5) + 0.5;
  const base = 0.55 + 0.35 * (wobble(i * 1.31, 8) + 0.5);
  solid.loft(f, [{ y: footOf(ctx, f), at: ellipse(n, 1.9, 3.7, 0, at) }, { y: base, at: ellipse(n, 1.75, 3.5, 0, at) }], c, { top: true });
  if (lod === 2) return;
  // 斷面不平：一側較高、一側較低
  const [lo, hi] = [base + 0.3 + 0.8 * h, base + 0.7 + 1.5 * h];
  solid.loft(f, [{ y: base - 0.1, at: chamfer(0.75, 1.25, 0.3).map(([a, b]) => [a, b + at + 1.05] as const) }, { y: lo, at: chamfer(0.7, 1.1, 0.3).map(([a, b]) => [a, b + at + 1.0] as const) }], c, { top: true });
  solid.loft(f, [{ y: base - 0.1, at: chamfer(0.75, 1.2, 0.3).map(([a, b]) => [a, b + at - 1.15] as const) }, { y: hi, at: chamfer(0.62, 0.95, 0.3).map(([a, b]) => [a, b + at - 1.0] as const) }], c, { top: true });
}

function build(ctx: BuildCtx, s0: number, s1: number): Array<() => void> {
  const { bridge, solid, lod } = ctx;
  const tasks: Array<() => void> = [];
  for (const span of bridge.spans) {
    const o = overlap(span.from, span.to, s0, s1);
    if (!o) continue;
    if (span.kind === 'dike') {
      const n = lod === 0 ? Math.ceil((o[1] - o[0]) / 150) : 1;
      for (let i = 0; i < n; i++) tasks.push(() => dike(ctx, o[0] + ((o[1] - o[0]) * i) / n, o[0] + ((o[1] - o[0]) * (i + 1)) / n));
    } else {
      const all = [span.from, ...bridge.piers.map((p) => p.s).filter((s) => s > span.from && s < span.to), span.to];
      tasks.push(() => girders(ctx, o[0], o[1], all));
      if (span.from >= s0 && span.from < s1) tasks.push(() => abutment(ctx, span.from, 1));
      if (span.to >= s0 && span.to < s1) tasks.push(() => abutment(ctx, span.to, -1));
    }
  }
  if (lod === 0) {
    const n = Math.ceil((s1 - s0) / 160);
    for (let i = 0; i < n; i++) tasks.push(() => railing(raised(ctx), s0 + ((s1 - s0) * i) / n, s0 + ((s1 - s0) * (i + 1)) / n, () => W - 0.11, 0.62, [0.95, 1.25], 2, surf(SURF.steel, 1, 0, 0)));
  } else if (lod === 1) {
    tasks.push(() => strip(raised(ctx), stations(bridge, s0, s1, 60), () => W - 0.05, 1.1, 1.28, surf(SURF.steel, 0.95, 0, 0)));
  }
  tasks.push(() => strip(raised(ctx), stations(bridge, s0, s1, [16, 40, 120][lod]), () => W + 0.03, 0.34, 0.48, surf(SURF.led, 1, 0.7, 0)));
  for (const p of bridge.piers) if (p.s >= s0 && p.s < s1) tasks.push(() => pier(ctx, p.s, p.kind === 'twin' ? 'twin' : 'block'));
  for (const s of PENGHU.gates) if (s >= s0 && s < s1) tasks.push(() => gate(ctx, s));
  // 舊橋（1970 年通車，新橋完工後拆除）留在水面的墩座：圓端的基座與折斷的墩身殘段
  const [a, b] = PENGHU.main;
  const [sa, sb] = penghuSteel();
  for (let i = 0, s = a + 45; s < b - 45; s += 30.5, i++) {
    if (s < s0 || s >= s1 || (s > sa - 10 && s < sb + 10)) continue;
    tasks.push(() => oldPier(ctx, s, i));
  }
  return tasks;
}

export function penghuModel(): BridgeModel {
  const bridge = greatBridge('penghu_bridge');
  return {
    bridge,
    cuts: [0, 640, PENGHU.main[0], 1620, PENGHU.main[1], bridge.length],
    lamps: [[1.0, 0.80, 0.52]],
    build,
    strands: () => [],
    lights: () => [],
  };
}
