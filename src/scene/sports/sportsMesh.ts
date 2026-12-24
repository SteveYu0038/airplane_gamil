import type { YardItem } from '../harbor/yardData';
import { box, face, fineOf, frameOf, wall, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { courtCells, courtLamps, infield, type Lamp } from './fieldLayout';
import { emitLine } from './lineMesh';
import { SportFlag, SportKind, type SportItem } from './sportsData';
import { SportPart as P, litSeed } from './sportsParts';
import { archRoof, emitShell, emitStand, emitVault } from './standMesh';

/**
 * 運動場館與校園設施的立體結構（純函式，可單元測試）。局部座標：a 沿長邊、b 沿寬邊；司令台、看台、校門與計分板的 +b 朝外。
 * 平面在本島為實際的一半，器材的寬度依球場大小縮放，高度接近實際；樣式為常見形式的示意，不代表個別場地。
 */
const SINK_M = 0.6;

/** 隨地面傾斜的座標：y 為離地高度 */
function fieldFrame(it: SportItem, ox: number, oz: number): Frame {
  const f = frameOf(it, ox, oz);
  const [ta, tb] = it.tilt ?? [0, 0];
  return (a, b, y) => f(a, b, it.y + ta * a + tb * b + y);
}

/** 細桿 */
const pole = (s: YardSink, part: number, seed: number, f: Frame, a: number, b: number, r: number, y0: number, y1: number): void => box(s, part, part, -1, seed, f, a - r, a + r, b - r, b + r, y0, y1, 0);

/** 兩點之間的方桿 */
function rod(s: YardSink, part: number, seed: number, f: Frame, a0: number, b0: number, y0: number, a1: number, b1: number, y1: number, r: number): void {
  const [da, db] = [a1 - a0, b1 - b0];
  const l = Math.hypot(da, db) || 1;
  const [na, nb] = [(-db / l) * r, (da / l) * r];
  const L = Math.hypot(da, db, y1 - y0);
  for (const [k, m] of [[1, 1], [-1, -1]]) {
    // 側面兩片
    const p: P3[] = [f(a0 + na * k, b0 + nb * k, y0 - r), f(a1 + na * k, b1 + nb * k, y1 - r), f(a1 + na * k, b1 + nb * k, y1 + r), f(a0 + na * k, b0 + nb * k, y0 + r)];
    face(s, part, seed, m > 0 ? p : [...p].reverse(), [0, 0, L, 0, L, r * 2, 0, r * 2], [L, r * 2]);
  }
  face(s, part, seed, [f(a0 + na, b0 + nb, y0 + r), f(a1 + na, b1 + nb, y1 + r), f(a1 - na, b1 - nb, y1 + r), f(a0 - na, b0 - nb, y0 + r)], [0, 0, L, 0, L, r * 2, 0, r * 2], [L, r * 2]);
}

const quad = (s: YardSink, part: number, seed: number, pts: [P3, P3, P3, P3], w: number, h: number): void => face(s, part, seed, pts, [0, 0, w, 0, w, h, 0, h], [w, h]);

/** 足球門：兩柱一橫樑與後方的網；dir 為球門朝向場外的方向（±1） */
function goal(s: YardSink, seed: number, f: Frame, a: number, dir: number, k: number): void {
  const [w, h, deep, r] = [Math.max(1.4, 3.66 * k), Math.max(1.6, 2.44 * Math.min(1, k * 1.45)), Math.max(0.8, 1.6 * k), 0.07];
  for (const b of [-w, w]) {
    pole(s, P.white, seed, f, a, b, r, -SINK_M, h);
    quad(s, P.net, seed, [f(a, b, 0), f(a + dir * deep, b, 0), f(a + dir * deep * 0.5, b, h), f(a, b, h)], deep, h);
  }
  rod(s, P.white, seed, f, a, -w, h, a, w, h, r);
  quad(s, P.net, seed, [f(a + dir * deep, -w, 0), f(a + dir * deep, w, 0), f(a + dir * deep * 0.5, w, h), f(a + dir * deep * 0.5, -w, h)], w * 2, h);
  quad(s, P.net, seed, [f(a, -w, h), f(a, w, h), f(a + dir * deep * 0.5, w, h), f(a + dir * deep * 0.5, -w, h)], w * 2, deep * 0.5);
}

/** 燈具：桿身與面向球場的燈盤，燈面略朝下 */
function lamp(s: YardSink, seed: number, f: Frame, m: Lamp, r: number, w: number, h: number): void {
  pole(s, P.pole, seed, f, m.a, m.b, r, -SINK_M, m.h);
  const [ta, tb] = [-m.db, m.da];
  const at = (k: number, y: number, e: number): P3 => f(m.a + ta * k + m.da * e, m.b + tb * k + m.db * e, m.h + y);
  const e = r + 0.15;
  quad(s, P.lamp, seed, [at(-w, -h, e), at(w, -h, e), at(w, h, e + h * 0.3), at(-w, h, e + h * 0.3)], w * 2, h * 2);
  quad(s, P.pole, seed, [at(w, -h, e - 0.12), at(-w, -h, e - 0.12), at(-w, h, e + h * 0.3 - 0.12), at(w, h, e + h * 0.3 - 0.12)], w * 2, h * 2);
}

/** 籃球場與網球場的燈桿 */
function courtLights(s: YardSink, it: SportItem, f: Frame): void {
  for (const m of courtLamps(it)) lamp(fineOf(s), litSeed(it.seed, (it.flags & SportFlag.lit) > 0), f, m, 0.08, 0.7, 0.25);
}

/** 大型球場的照明燈塔；+a 朝球場 */
function emitMast(s: YardSink, it: SportItem, f0: Frame): void {
  lamp(s, litSeed(it.seed, (it.flags & SportFlag.lit) > 0), (a, b, y) => f0(a, b, it.y + y), { a: 0, b: 0, h: it.h, da: 1, db: 0 }, 0.12 + it.h * 0.006, it.w / 2, it.w * 0.42);
}

function emitTrack(s: YardSink, it: SportItem, f: Frame): void {
  const [la, lb] = infield(it.w, it.d);
  if (lb > 6 && !(it.flags & SportFlag.noGoal)) for (const e of [-1, 1]) goal(fineOf(s), it.seed, f, la * 0.94 * e, e, la / 52);
}

function emitSoccer(s: YardSink, it: SportItem, f: Frame): void {
  for (const e of [-1, 1]) goal(fineOf(s), it.seed, f, it.w * 0.48 * e, e, it.w / 104);
}

/** 籃球架、排球網 */
function emitHoops(s: YardSink, it: SportItem, f: Frame): void {
  const fine = fineOf(s);
  for (const c of courtCells(it.w, it.d, false)) {
    const g: Frame = c.alongA ? (p, q, y) => f(c.a + p, c.b + q, y) : (p, q, y) => f(c.a - q, c.b + p, y);
    if (yardRand(it.seed, c.index + 31) > 0.86) {
      netAcross(fine, it.seed, g, c.halfWide * 0.9, 1.5, 2.35);
      continue;
    }
    for (const e of [-1, 1]) {
      const o = c.halfLong * e;
      pole(fine, P.padded, it.seed, g, o + 0.55 * e, 0, 0.11, -SINK_M, 2.1);
      rod(fine, P.pole, it.seed, g, o + 0.55 * e, 0, 2.1, o - 0.3 * e, 0, 3.05, 0.07);
      const [w, y0, y1, a] = [0.72, 2.75, 3.65, o - 0.32 * e];
      box(fine, P.backboard, P.pole, -1, it.seed, g, a - 0.03, a + 0.03, -w, w, y0, y1, y0);
      face(fine, P.rim, it.seed, [g(a - 0.08 * e, -0.22, 3.05), g(a - 0.08 * e, 0.22, 3.05), g(a - 0.52 * e, 0.22, 3.05), g(a - 0.52 * e, -0.22, 3.05)], [0, 0, 0.44, 0, 0.44, 0.44, 0, 0.44], [0.44, 0.44]);
    }
  }
  courtLights(s, it, f);
}

/** 橫跨球場的網與兩側網柱 */
function netAcross(s: YardSink, seed: number, g: Frame, half: number, y0: number, y1: number): void {
  for (const b of [-half, half]) pole(s, P.pole, seed, g, 0, b, 0.05, -SINK_M, y1);
  quad(s, P.net, seed + 0.0001, [g(0, -half, y0), g(0, half, y0), g(0, half, y1), g(0, -half, y1)], half * 2, y1 - y0);
  // 網頂的白帶
  for (const e of [-1, 1]) {
    const p: P3[] = [g(0.012 * e, -half, y1 - 0.08), g(0.012 * e, half, y1 - 0.08), g(0.012 * e, half, y1), g(0.012 * e, -half, y1)];
    face(s, P.white, seed, e < 0 ? p : p.reverse(), [0, 0, half * 2, 0, half * 2, 0.08, 0, 0.08], [half * 2, 0.08]);
  }
}

function emitTennis(s: YardSink, it: SportItem, f: Frame): void {
  for (const c of courtCells(it.w, it.d, true)) netAcross(fineOf(s), it.seed, c.alongA ? (p, q, y) => f(c.a + p, c.b + q, y) : (p, q, y) => f(c.a - q, c.b + p, y), c.halfWide * 1.12, 0, 0.98);
  courtLights(s, it, f);
}

/** 有頂球場：兩側鋼柱、鋼梁與低坡度屋頂；一部分屋面為光電板 */
function emitRoofed(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const fine = fineOf(s);
  const seed = litSeed(it.seed, (it.flags & SportFlag.lit) > 0);
  const [hw, hd, h] = [it.w / 2, it.d / 2, it.h];
  const n = Math.max(1, Math.round(it.w / 7));
  for (let i = 0; i <= n; i++) {
    const a = -hw + 0.5 + ((it.w - 1) * i) / n;
    for (const b of [-hd + 0.4, hd - 0.4]) pole(s, P.white, seed, f, a, b, 0.17, -it.low! - SINK_M, h);
  }
  const over = 0.7;
  const top = yardRand(it.seed, 3) < 0.62 ? P.solar : P.vaultRoof;
  if (yardRand(it.seed, 4) < 0.35) {
    const rise = Math.min(2.2, it.d * 0.13);
    archRoof(s, top, -1, seed, f, hw, hd + 0.4, h, h, rise, over, 0, 6);
    archRoof(s, P.roofUnder, -1, seed, (a, b, y) => f(-a, b, y - 0.25), hw, hd + 0.4, h, h, rise, over, 0, 4);
    return;
  }
  const [rise, e, L] = [Math.min(1.8, it.d * 0.09), hd + over, (hw + over) * 2];
  const S = Math.hypot(e, rise);
  for (const k of [-1, 1]) {
    const p = (a: number, b: number, y: number): P3 => f(a * k, b * k, y);
    const A = hw + over;
    face(s, top, seed, [p(A, -e, h), p(-A, -e, h), p(-A, 0, h + rise), p(A, 0, h + rise)], [L, 0, 0, 0, 0, S, L, S], [L, S]);
    face(s, P.roofUnder, seed, [p(-A, -e, h - 0.25), p(A, -e, h - 0.25), p(A, 0, h + rise - 0.25), p(-A, 0, h + rise - 0.25)], [0, 0, L, 0, L, S, 0, S], [L, S]);
    // 簷口的收邊
    face(s, P.white, seed, [p(-A, -e, h - 0.35), p(A, -e, h - 0.35), p(A, -e, h + 0.05), p(-A, -e, h + 0.05)], [0, 0, L, 0, L, 0.4, 0, 0.4], [L, 0.4]);
    face(s, P.white, seed, [p(A, -e, h - 0.35), p(A, e, h - 0.35), p(A, e, h + 0.05), p(A, 0, h + rise + 0.05), p(A, -e, h + 0.05)], [0, 0, e * 2, 0, e * 2, 0.4, e, 0.4 + rise, 0, 0.4], [e * 2, 0.4]);
  }
  for (let i = 0; i <= n; i++) {
    const a = -hw + 0.5 + ((it.w - 1) * i) / n;
    rod(fine, P.white, seed, f, a, -hd + 0.4, h - 0.9, a, 0, h + rise - 0.7, 0.09);
    rod(fine, P.white, seed, f, a, 0, h + rise - 0.7, a, hd - 0.4, h - 0.9, 0.09);
  }
}

/** 棒壘球場：選手休息區、界外標桿 */
function emitBaseball(s: YardSink, it: SportItem, f: Frame): void {
  const fine = fineOf(s);
  const e = Math.min(1, Math.max(0.3, (it.w * 0.24) / 27.4));
  if (it.w > 26) {
    for (const k of [-1, 1]) {
      // 沿一、三壘線外側，開口朝場內
      const c = Math.SQRT1_2;
      const at = (p: number, q: number): [number, number] => [(p + q * -1) * c, (p + q) * c * k];
      const g: Frame = (a, b, y) => {
        const [m, n] = at(17 * e + a, 10 * e + b * 1);
        return f(m, n, y);
      };
      const [w, d, h] = [6.5 * e, 1.3, 2.3];
      const flip = k < 0;
      const put = (sink: YardSink, part: number, pts: P3[], uv: number[], dim: [number, number]) => {
        const o = pts.map((_, i) => (flip ? pts.length - 1 - i : i));
        face(sink, part, it.seed, o.map((i) => pts[i]), o.flatMap((i) => [uv[i * 2], uv[i * 2 + 1]]), dim);
      };
      const side = (a0: number, b0: number, a1: number, b1: number, y0: number, y1: number, part: number) => {
        const l = Math.hypot(a1 - a0, b1 - b0);
        put(fine, part, [g(a0, b0, y0), g(a1, b1, y0), g(a1, b1, y1), g(a0, b0, y1)], [0, y0, l, y0, l, y1, 0, y1], [l, y1]);
      };
      side(w, d, -w, d, -SINK_M, h, P.tileWall);
      side(-w, d, -w, -d, -SINK_M, h, P.tileWall);
      side(w, -d, w, d, -SINK_M, h, P.tileWall);
      side(-w, d - 0.1, w, d - 0.1, 0, h, P.inner);
      put(s, P.padded, [g(-w - 0.3, d + 0.3, h), g(w + 0.3, d + 0.3, h), g(w + 0.3, -d - 0.5, h + 0.25), g(-w - 0.3, -d - 0.5, h + 0.25)].reverse(), [0, 3, w * 2, 3, w * 2, 0, 0, 0], [w * 2, 3]);
    }
  }
  // 長度 d 為本壘到標桿的距離
  if (it.w > 34) for (const k of [-1, 1]) pole(fine, P.foulPole, it.seed, f, it.d * Math.SQRT1_2, it.d * Math.SQRT1_2 * k, 0.09, -SINK_M, 5 + it.w * 0.05);
}

/** 司令台：抬高的平台、背牆與挑出的屋頂；旁邊三支旗桿 */
function emitPodium(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const fine = fineOf(s);
  const [hw, hd, foot] = [it.w / 2, it.d / 2, -it.low! - SINK_M];
  const [deck, h] = [1.1, it.h];
  box(s, P.granite, P.granite, P.concrete, it.seed, f, -hw, hw, -hd, hd, foot, deck, 0);
  // 背牆與兩側短牆
  box(s, P.plastic, P.tileWall, -1, it.seed, f, -hw + 0.3, hw - 0.3, hd - 0.35, hd - 0.1, deck, h, 0);
  for (const a of [-hw + 0.3, hw - 0.6]) box(s, P.tileWall, P.tileWall, -1, it.seed, f, a, a + 0.3, hd - hd * 0.9, hd - 0.1, deck, h, 0);
  for (const a of [-hw + 0.5, hw - 0.5]) pole(fine, P.white, it.seed, f, a, -hd + 0.5, 0.15, deck, h);
  // 屋頂：平板或中央隆起
  const over = 0.9;
  const curved = yardRand(it.seed, 5) < 0.4;
  if (curved) {
    archRoof(s, P.vaultRoof, -1, it.seed, (a, b, y) => f(b, -a, y), hd + over, hw + 0.5, h, h, 1.1, 0, 0, 6);
    archRoof(s, P.roofUnder, -1, it.seed, (a, b, y) => f(b, a, y - 0.3), hd + over, hw + 0.5, h, h, 1.1, 0, 0, 4);
  } else {
    box(s, P.white, P.white, P.coping, it.seed, f, -hw - 0.5, hw + 0.5, -hd - over, hd + 0.2, h, h + 0.5, h);
    face(s, P.roofUnder, it.seed, [f(-hw - 0.5, -hd - over, h), f(hw + 0.5, -hd - over, h), f(hw + 0.5, hd + 0.2, h), f(-hw - 0.5, hd + 0.2, h)], [0, 0, it.w + 1, 0, it.w + 1, it.d + 1, 0, it.d + 1], [it.w + 1, it.d + 1]);
  }
  // 兩側階梯
  for (const k of [-1, 1]) {
    const p: P3[] = [f(k * hw, -hd + 0.4, deck), f(k * hw, hd * 0.2, deck), f(k * (hw + 2), hd * 0.2, 0), f(k * (hw + 2), -hd + 0.4, 0)];
    face(fine, P.concrete, it.seed, k > 0 ? p : p.reverse(), [0, 0, 2, 0, 2, 2.3, 0, 2.3], [2, 2.3]);
  }
  const side = yardRand(it.seed, 6) < 0.5 ? 1 : -1;
  for (let i = 0; i < 3; i++) {
    const [a, top] = [side * (hw + 3 + i * 1.3), i === 1 ? 9.5 : 8.6];
    pole(fine, P.white, it.seed, f, a, hd - 0.6, 0.06, foot, top);
    flagCloth(fine, yardRand(it.seed, 9 + i), f, a, hd - 0.6, top - 0.1, 1.5, 1);
  }
}

/** 旗面：略微垂下的一片布，兩面都看得到 */
function flagCloth(s: YardSink, seed: number, f: Frame, a: number, b: number, y: number, w: number, h: number): void {
  quad(s, P.cloth, seed, [f(a, b, y - h), f(a + w, b + 0.25, y - h - 0.22), f(a + w, b + 0.25, y - 0.22), f(a, b, y)], w, h);
}

/** 跑道旁的階梯看台：四階水泥座席 */
function emitSteps(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const [hw, hd, foot, n] = [it.w / 2, it.d / 2, -it.low! - SINK_M, 4];
  const [dh, dd] = [it.h / n, it.d / n];
  for (let i = 0; i < n; i++) {
    const [b0, y1] = [-hd + dd * i, dh * (i + 1)];
    wall(s, P.concrete, it.seed, f, -hw, b0, hw, b0, i ? y1 - dh : foot, y1, 0);
    face(s, i % 2 ? P.concrete : P.plastic, it.seed, [f(-hw, b0 + dd, y1), f(hw, b0 + dd, y1), f(hw, b0, y1), f(-hw, b0, y1)], [0, dd, it.w, dd, it.w, 0, 0, 0], [it.w, dd]);
    wall(s, P.concrete, it.seed, f, hw, b0, hw, b0 + dd, foot, y1, 0);
    wall(s, P.concrete, it.seed, f, -hw, b0 + dd, -hw, b0, foot, y1, 0);
  }
  wall(s, P.concrete, it.seed, f, hw, hd, -hw, hd, foot, it.h, 0);
}

/** 校門：門柱、校名牆、伸縮門與警衛室；+b 朝校外 */
function emitGate(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const fine = fineOf(s);
  const [hw, foot, side] = [it.w / 2, -it.low! - SINK_M, yardRand(it.seed, 1) < 0.5 ? 1 : -1];
  const [r, h] = [0.42, 2.9 + yardRand(it.seed, 2)];
  for (const a of [-hw, hw]) box(s, P.granite, P.granite, P.coping, it.seed, f, a - r, a + r, -r, r, foot, h, 0);
  if (yardRand(it.seed, 3) < 0.32) box(s, P.sign, P.granite, P.coping, it.seed, f, -hw - r, hw + r, -0.3, 0.3, h, h + 0.95, h);
  // 校名牆：門柱外側的一道矮牆
  const [w0, w1] = side > 0 ? [hw + r, hw + r + 4.2] : [-hw - r - 4.2, -hw - r];
  box(s, P.sign, P.granite, P.coping, it.seed, f, w0, w1, -0.1, 0.35, foot, 2.05, 0);
  // 伸縮門：平時半開
  const [g0, g1] = side > 0 ? [-hw + r, hw * 0.1] : [-hw * 0.1, hw - r];
  quad(fine, P.slideGate, it.seed, [f(g0, 0, 0.05), f(g1, 0, 0.05), f(g1, 0, 1.45), f(g0, 0, 1.45)], g1 - g0, 1.4);
  // 警衛室
  const [c0, c1] = side > 0 ? [-hw - r - 2.6, -hw - r - 0.1] : [hw + r + 0.1, hw + r + 2.6];
  box(s, P.vaultWall, P.vaultWall, -1, it.seed, f, c0, c1, -2.8, -0.4, foot, 2.7, 0);
  box(s, P.white, P.white, P.coping, it.seed, f, c0 - 0.35, c1 + 0.35, -3.1, 0, 2.7, 2.95, 2.7);
}

/** 計分板：兩支立柱與面向本壘的顯示面；+b 朝場外 */
function emitScore(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const seed = litSeed(it.seed, (it.flags & SportFlag.lit) > 0);
  const [hw, hd, low] = [it.w / 2, it.d / 2, it.h * 0.36];
  for (const a of [-hw * 0.6, hw * 0.6]) pole(s, P.pole, seed, f, a, 0, 0.3, -it.low! - SINK_M, low);
  wall(s, P.scoreFace, seed, f, -hw, -hd, hw, -hd, low, it.h, low);
  wall(s, P.vaultWall, it.seed, f, hw, -hd, hw, hd, low, it.h, low);
  wall(s, P.vaultWall, it.seed, f, hw, hd, -hw, hd, low, it.h, low);
  wall(s, P.vaultWall, it.seed, f, -hw, hd, -hw, -hd, low, it.h, low);
  face(s, P.coping, seed, [f(-hw, hd, it.h), f(hw, hd, it.h), f(hw, -hd, it.h), f(-hw, -hd, it.h)], [0, it.d, it.w, it.d, it.w, 0, 0, 0], [it.w, it.d]);
}

/** 高爾夫練習場的打擊區：兩層開放式打擊位，面向 -b 的球場 */
function emitTee(s: YardSink, it: SportItem, f0: Frame): void {
  const f: Frame = (a, b, y) => f0(a, b, it.y + y);
  const seed = litSeed(it.seed, (it.flags & SportFlag.lit) > 0);
  const [hw, hd, foot, h] = [it.w / 2, it.d / 2, -it.low! - SINK_M, it.h];
  wall(s, P.vaultWall, it.seed, f, hw, hd, -hw, hd, foot, h, 0);
  for (const y of [0.25, h * 0.5]) {
    const slab = y < 1 ? foot : y - 0.35;
    wall(s, P.white, it.seed, f, -hw, -hd, hw, -hd, slab, y, 0);
    face(s, P.turf, seed, [f(-hw, hd, y), f(hw, hd, y), f(hw, -hd, y), f(-hw, -hd, y)], [0, it.d, it.w, it.d, it.w, 0, 0, 0], [it.w, it.d]);
    if (y > 1) face(s, P.roofUnder, seed, [f(-hw, -hd, slab), f(hw, -hd, slab), f(hw, hd, slab), f(-hw, hd, slab)], [0, 0, it.w, 0, it.w, it.d, 0, it.d], [it.w, it.d]);
    wall(s, P.inner, seed, f, -hw, hd - 0.15, hw, hd - 0.15, y, y + h * 0.5 - 0.4, y);
  }
  for (const [a, k] of [[hw, 1], [-hw, -1]] as const) wall(s, P.vaultWall, it.seed, f, a, -hd * k, a, hd * k, foot, h, 0);
  const n = Math.max(2, Math.round(it.w / 5));
  for (let i = 0; i <= n; i++) pole(fineOf(s), P.white, it.seed, f, -hw + 0.2 + ((it.w - 0.4) * i) / n, -hd + 0.25, 0.12, 0, h);
  box(s, P.white, P.white, P.coping, it.seed, f, -hw - 0.4, hw + 0.4, -hd - 1.4, hd + 0.3, h, h + 0.45, h);
  face(s, P.roofUnder, seed, [f(-hw - 0.4, -hd - 1.4, h), f(hw + 0.4, -hd - 1.4, h), f(hw + 0.4, hd, h), f(-hw - 0.4, hd, h)], [0, 0, it.w, 0, it.w, it.d, 0, it.d], [it.w, it.d]);
}

/** 遊戲場：塔台、溜滑梯與鞦韆，大小依範圍而定 */
function emitPlay(s: YardSink, it: SportItem, f: Frame): void {
  const fine = fineOf(s);
  const [hw, hd] = [it.w / 2, it.d / 2];
  const rnd = (k: number) => yardRand(it.seed, k);
  const tower = (a: number, b: number, k: number): void => {
    const [r, deck, top] = [0.75, 1.3, 2.7];
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pole(fine, P.plastic, rnd(k), f, a + i * r, b + j * r, 0.05, -SINK_M, top);
    box(fine, P.plastic, P.plastic, P.plastic, rnd(k + 1), f, a - r, a + r, b - r, b + r, deck - 0.12, deck, 0);
    const apex = f(a, b, top + 0.9);
    const e = r + 0.2;
    for (const [p, q] of [[[-e, -e], [e, -e]], [[e, -e], [e, e]], [[e, e], [-e, e]], [[-e, e], [-e, -e]]]) face(fine, P.plastic, rnd(k + 2), [f(a + q[0], b + q[1], top), f(a + p[0], b + p[1], top), apex], [e * 2, 0, 0, 0, e, 1.4], [e * 2, 1.4]);
  };
  const slide = (a: number, b: number, dir: number, k: number): void => {
    const [w, run] = [0.32, 2.6];
    const p = (t: number, q: number, y: number): P3 => f(a + dir * (0.75 + run * t), b + q, y);
    for (const [t0, y0, t1, y1] of [[0, 1.3, 0.75, 0.32], [0.75, 0.32, 1, 0.24]]) {
      const pts: P3[] = [p(t0, -w, y0), p(t0, w, y0), p(t1, w, y1), p(t1, -w, y1)];
      face(fine, P.plastic, rnd(k), dir > 0 ? pts : pts.reverse(), [0, 0, 0.6, 0, 0.6, 2, 0, 2], [0.6, 2]);
    }
    for (const q of [-w, w]) quad(fine, P.plastic, rnd(k), [p(0, q, 1.2), p(0.75, q, 0.24), p(0.75, q, 0.5), p(0, q, 1.55)], 2, 0.3);
  };
  const [a0, b0] = [Math.min(0, -hw + 2.4), 0];
  tower(a0, b0, 1);
  slide(a0, b0, 1, 5);
  if (it.w > 10) {
    const a1 = Math.max(a0 + 5.5, hw * 0.35);
    tower(a1, b0 + Math.min(1, hd * 0.2), 11);
    slide(a1, b0 + Math.min(1, hd * 0.2), 1, 15);
  }
  if (it.w * it.d > 70) {
    // 鞦韆：兩端 A 字架與橫桿、兩片座板
    const [b, half, h] = [hd * 0.62, 1.7, 2.1];
    for (const a of [-half, half]) for (const q of [-0.7, 0.7]) rod(fine, P.plastic, rnd(21), f, a, b + q, 0, a, b, h, 0.05);
    rod(fine, P.plastic, rnd(21), f, -half, b, h, half, b, h, 0.05);
    for (const a of [-0.7, 0.7]) {
      quad(fine, P.bars, rnd(22), [f(a - 0.22, b, 0.5), f(a + 0.22, b, 0.5), f(a + 0.22, b, h), f(a - 0.22, b, h)], 0.44, 1.6);
      box(fine, P.padded, P.padded, P.padded, rnd(22), f, a - 0.24, a + 0.24, b - 0.1, b + 0.1, 0.44, 0.5, 0);
    }
  }
  for (let i = 0; i < Math.min(4, Math.floor((it.w * it.d) / 30)); i++) {
    const [a, b] = [(rnd(30 + i) - 0.5) * it.w * 0.8, -hd * (0.45 + 0.4 * rnd(40 + i))];
    box(fine, P.plastic, P.plastic, P.plastic, rnd(50 + i), f, a - 0.35, a + 0.35, b - 0.14, b + 0.14, 0.4, 0.85, 0);
    pole(fine, P.pole, it.seed, f, a, b, 0.07, -SINK_M, 0.4);
  }
}

/** 果嶺旗 */
function emitFlag(s: YardSink, it: SportItem, f: Frame): void {
  const [a, b] = [(yardRand(it.seed, 1) - 0.5) * it.w * 0.4, (yardRand(it.seed, 2) - 0.5) * it.d * 0.4];
  pole(fineOf(s), P.white, it.seed, f, a, b, 0.035, -SINK_M, it.h || 2.2);
  flagCloth(fineOf(s), yardRand(it.seed, 3), f, a, b, 2.2, 0.6, 0.42);
}

const EMIT: Record<number, (s: YardSink, it: SportItem, f: Frame) => void> = {
  [SportKind.track]: emitTrack, [SportKind.soccer]: emitSoccer, [SportKind.hoops]: emitHoops, [SportKind.tennis]: emitTennis, [SportKind.roofed]: emitRoofed, [SportKind.baseball]: emitBaseball, [SportKind.podium]: emitPodium,
  [SportKind.steps]: emitSteps, [SportKind.gate]: emitGate, [SportKind.score]: emitScore, [SportKind.tee]: emitTee, [SportKind.play]: emitPlay, [SportKind.flag]: emitFlag, [SportKind.mast]: emitMast,
};
const WHOLE: Record<number, (s: YardSink, it: SportItem, ox: number, oz: number) => void> = { [SportKind.stand]: emitStand, [SportKind.shell]: emitShell, [SportKind.vault]: emitVault, [SportKind.line]: emitLine };

export function emitSport(s: YardSink, item: YardItem, ox: number, oz: number): void {
  const it = item as SportItem;
  const whole = WHOLE[it.kind];
  if (whole) return whole(s, it, ox, oz);
  EMIT[it.kind]?.(s, it, it.tilt ? fieldFrame(it, ox, oz) : frameOf(it, ox, oz));
}
