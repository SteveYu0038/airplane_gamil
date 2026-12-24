import type { YardItem } from '../harbor/yardData';
import { box, face, fineOf, frameOf, yardRand, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { disk, lathe } from '../power/plantMesh';
import { strut } from '../power/siteMesh';
import { emitCoaster, emitHalt, emitPylon, emitWheelBase } from './rideMesh';
import { TowerFlag, TowerKind, guyAnchors, type TowerItem } from './towerData';
import { TowerPart as P } from './towerParts';

/**
 * 高塔的立體結構（純函式，可單元測試）：鐵塔、拉索塔、單管塔、雷達、水塔、筒倉、觀景塔與煙囪。
 * 外形依台灣常見的形式設定，不是個別構造物的量測模型；桁架以鏤空的面板表示，由著色器計算桿件。
 */
const FOOT_M = 2.2;
/** 超過此高度（m）的鐵塔漆成紅白相間並加裝障礙燈 */
export const MARKED_M = 45;

/** 局部座標的水平環：半徑、高度、序號 */
const ringAt = (f: Frame, n: number, a = 0, b = 0) => (k: number, r: number, y: number): P3 => f(a + Math.cos((k / n) * Math.PI * 2) * r, b + Math.sin((k / n) * Math.PI * 2) * r, y);

/** 環狀平台：走道板、側板與欄杆 */
export function catwalk(s: YardSink, seed: number, f: Frame, a: number, b: number, r0: number, r1: number, y: number, n: number): void {
  const at = ringAt(f, n, a, b);
  const arc = (Math.PI * 2 * r1) / n;
  for (let k = 0; k < n; k++) {
    face(s, P.deck, seed, [at(k + 1, r0, y), at(k + 1, r1, y), at(k, r1, y), at(k, r0, y)], [arc, 0, arc, r1 - r0, 0, r1 - r0, 0, 0], [arc, r1 - r0]);
    face(s, P.steel, seed, [at(k + 1, r1, y - 0.25), at(k, r1, y - 0.25), at(k, r1, y), at(k + 1, r1, y)], [arc, 0, 0, 0, 0, 0.25, arc, 0.25], [arc, 0.25]);
    face(s, P.handrail, seed, [at(k + 1, r1, y), at(k, r1, y), at(k, r1, y + 1.1), at(k + 1, r1, y + 1.1)], [arc * (k + 1), 0, arc * k, 0, arc * k, 1.1, arc * (k + 1), 1.1], [arc * n, 1.1]);
  }
}

/**
 * 方形桁架塔身：分段的梯形面板。u 為 −1～1 的橫向比例、v 為 0～1 的段內比例，尺寸為段寬與段高，桿件粗細由著色器換算。
 * width(t) 為高度比例 t 處的邊長。
 */
function truss(s: YardSink, seed: number, f: Frame, y0: number, h: number, width: (t: number) => number, marked: boolean, panels: number): void {
  const corner: ReadonlyArray<readonly [number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < panels; i++) {
    const [t0, t1] = [i / panels, (i + 1) / panels];
    const [w0, w1] = [width(t0) / 2, width(t1) / 2];
    const band = Math.min(6, Math.floor(((i + 0.5) / panels) * 7));
    const part = !marked ? P.lattice : band % 2 ? P.latticeWhite : P.latticeRed;
    for (let k = 0; k < 4; k++) {
      const [p, q] = [corner[k], corner[(k + 1) % 4]];
      const pts: P3[] = [f(q[0] * w0, q[1] * w0, y0 + h * t0), f(p[0] * w0, p[1] * w0, y0 + h * t0), f(p[0] * w1, p[1] * w1, y0 + h * t1), f(q[0] * w1, q[1] * w1, y0 + h * t1)];
      face(s, part, seed, pts, [1, 0, -1, 0, -1, 1, 1, 1], [w0 + w1, h * (t1 - t0)]);
    }
  }
}

/** 微波天線：鼓形外罩，朝向水平方向 dir */
function dish(s: YardSink, seed: number, f: Frame, a: number, b: number, y: number, dir: number, r: number): void {
  const [c, n] = [Math.cos(dir), Math.sin(dir)];
  strut(s, P.antenna, f(a, b, y), f(a + c * r * 0.9, b + n * r * 0.9, y), r * 0.92, r, 12, seed);
}

/** 基地台的扇形天線：每面三支，立在橫桿外側 */
function sectors(s: YardSink, seed: number, f: Frame, r: number, y: number, tall: number): void {
  for (let k = 0; k < 3; k++) {
    const t = (k * Math.PI * 2) / 3 + 0.4;
    const [c, n] = [Math.cos(t), Math.sin(t)];
    const at = (u: number, o: number, yy: number): P3 => f(c * (r + o) - n * u, n * (r + o) + c * u, yy);
    strut(s, P.steel, at(-1.1, 0, y), at(1.1, 0, y), 0.05);
    strut(s, P.steel, f(0, 0, y), at(0, 0, y), 0.05);
    for (const u of [-0.95, 0, 0.95]) {
      const [w, d] = [0.16, 0.07];
      const g: Frame = (p, q, yy) => at(u + p, 0.12 + q, yy);
      box(s, P.antenna, P.antenna, P.antenna, seed, g, -w, w, -d, d, y - tall / 2, y + tall / 2, y - tall / 2);
    }
  }
}

/** 塔腳旁的機房與圍籬 */
function compound(s: YardSink, it: YardItem, f: Frame, half: number): void {
  const d = fineOf(s);
  const [w, dd] = [3.2, 2.4];
  const a = half + 1.6 + w / 2;
  box(s, P.hut, P.hut, P.coneRoof, it.seed, f, a - w / 2, a + w / 2, -dd / 2, dd / 2, it.y - FOOT_M, it.y + 2.7, it.y);
  const [a0, a1, b1] = [-half - 1.6, a + w / 2 + 1.2, half + 1.6];
  for (const [p, q, u, v] of [[a0, -b1, a1, -b1], [a1, -b1, a1, b1], [a1, b1, a0, b1], [a0, b1, a0, -b1]]) {
    const l = Math.hypot(u - p, v - q);
    const y = it.y - (it.low ?? 0) * 0.5;
    face(d, P.fence, it.seed, [f(u, v, y), f(p, q, y), f(p, q, y + 2.1), f(u, v, y + 2.1)], [l, 0, 0, 0, 0, 2.1, l, 2.1], [l, 2.1]);
  }
}

/** 爬梯：垂直於塔面的鏤空薄片 */
const ladder = (s: YardSink, seed: number, f: Frame, a: number, b: number, y0: number, y1: number): void =>
  face(s, P.ladder, seed, [f(a, b + 0.22, y0), f(a, b - 0.22, y0), f(a, b - 0.22, y1), f(a, b + 0.22, y1)], [0.44, 0, 0, 0, 0, y1 - y0, 0.44, y1 - y0], [0.44, y1 - y0]);

const legWidth = (it: TowerItem) => (t: number): number => {
  const top = Math.max(1, it.w * 0.24);
  // 下段外張、上段近於直立
  return top + (it.w - top) * (1 - t) ** 1.45;
};

function emitLattice(s: YardSink, it: TowerItem, f: Frame): void {
  const d = fineOf(s);
  const roof = (it.flags & TowerFlag.roof) > 0;
  const width = legWidth(it);
  const marked = it.h >= MARKED_M || (!roof && it.seed > 0.72);
  const panels = Math.max(5, Math.min(18, Math.round(it.h / Math.max(2.6, it.w * 0.62))));
  truss(s, it.seed, f, it.y, it.h, width, marked, panels);
  // 基座
  for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const [a, b, e] = [(p * it.w) / 2, (q * it.w) / 2, roof ? 0.2 : 0.45];
    box(s, P.concrete, P.concrete, P.concrete, it.seed, f, a - e, a + e, b - e, b + e, it.y - FOOT_M, it.y + 0.35, it.y);
  }
  ladder(d, it.seed, f, 0, 0, it.y, it.y + it.h * 0.97);
  // 平台與天線：上段一至三層
  const decks = roof ? 1 : it.h > 40 ? 3 : 2;
  for (let k = 0; k < decks; k++) {
    const t = 0.94 - k * 0.15;
    const w = width(t) / 2;
    const y = it.y + it.h * t;
    catwalk(d, it.seed, f, 0, 0, w * 0.7, w + 1.0, y, 8);
    const n = 1 + Math.floor(yardRand(it.seed, 20 + k) * 3);
    for (let j = 0; j < n; j++) {
      const dir = yardRand(it.seed, 30 + k * 5 + j) * Math.PI * 2;
      const r = 0.45 + 0.9 * yardRand(it.seed, 50 + k * 5 + j) * (roof ? 0.5 : 1);
      dish(s, it.seed, f, Math.cos(dir) * w, Math.sin(dir) * w, y + 1.2 + r * 0.6, dir, r);
    }
  }
  if (yardRand(it.seed, 9) < 0.6) sectors(s, it.seed, f, width(1) / 2 + 0.7, it.y + it.h - 1.2, 2.2);
  // 頂端的鞭狀天線與避雷針
  const top = it.y + it.h;
  strut(s, marked ? P.white : P.steel, f(0, 0, top - 0.5), f(0, 0, top + Math.min(9, it.h * 0.16)), 0.12, 0.05, 5, it.seed);
  if (!roof) compound(s, it, f, it.w / 2);
}

function emitGuyed(s: YardSink, it: TowerItem, f: Frame): void {
  const w = Math.min(1.4, it.w);
  truss(s, it.seed, f, it.y, it.h, () => w, true, Math.max(14, Math.round(it.h / 2.6)));
  box(s, P.concrete, P.concrete, P.concrete, it.seed, f, -1.1, 1.1, -1.1, 1.1, it.y - FOOT_M, it.y + 0.5, it.y);
  strut(s, P.white, f(0, 0, it.y + it.h - 0.4), f(0, 0, it.y + it.h * 1.08), 0.09, 0.04, 5, it.seed);
  // 調頻或電視天線：一節一節的環形振子
  for (let k = 0; k < 6; k++) {
    const y = it.y + it.h * (0.97 - k * 0.045);
    const a = w / 2 + 0.7;
    strut(fineOf(s), P.steel, f(w / 2, 0, y), f(a, 0, y), 0.05, 0.05, 4, it.seed);
    strut(fineOf(s), P.antenna, f(a, -0.6, y), f(a, 0.6, y), 0.06, 0.06, 4, it.seed);
  }
  const o = f(0, 0, 0);
  for (const [x, y, z] of guyAnchors(it)) {
    const [dx, dz] = [x - it.x, z - it.z];
    const g: Frame = (a, b, yy) => [o[0] + dx + a, yy, o[2] + dz + b];
    box(s, P.concrete, P.concrete, P.concrete, it.seed, g, -0.9, 0.9, -0.9, 0.9, y - FOOT_M, y + 0.7, y);
  }
  compound(s, it, f, 1.4);
}

/** 拉索固定在塔身的高度比例 */
export const GUY_LEVELS = [0.32, 0.62, 0.92] as const;

function emitMono(s: YardSink, it: TowerItem, f: Frame): void {
  const d = fineOf(s);
  const r = 0.28 + it.h * 0.011;
  lathe(s, P.pole, it, f, [[r * 1.5, -FOOT_M], [r * 1.5, 0.25], [r, 0.3], [r * 0.5, it.h]], 10);
  const tiers = it.seed < 0.5 ? 1 : 2;
  for (let k = 0; k < tiers; k++) {
    const y = it.y + it.h - 1.2 - k * 3.4;
    sectors(s, yardRand(it.seed, k), f, 1.5, y, 2.1);
    catwalk(d, it.seed, f, 0, 0, r * 0.6, 1.35, y - 1.5, 8);
  }
  if (it.seed > 0.35) dish(s, it.seed, f, 0, 0, it.y + it.h - 6.6 - tiers, it.seed * 9, 0.42);
  strut(s, P.steel, f(0, 0, it.y + it.h), f(0, 0, it.y + it.h + 1.8), 0.04, 0.02, 4, it.seed);
  ladder(d, it.seed, f, r + 0.15, 0, it.y + 2.5, it.y + it.h - 2);
  box(s, P.hut, P.hut, P.coneRoof, it.seed, f, 1.6, 3.6, -0.7, 0.7, it.y - FOOT_M, it.y + 1.9, it.y);
}

/** 球面：由 y0 高度處切平的天線罩 */
function radome(s: YardSink, it: YardItem, f: Frame, r: number, y: number, n: number): void {
  const k = 9;
  const t0 = 0.72 * Math.PI;
  const profile = Array.from({ length: k + 1 }, (_, i): [number, number] => {
    const t = t0 * (1 - i / k);
    return [Math.max(0.02, Math.sin(t) * r), y - Math.cos(t0) * r + Math.cos(t) * r];
  });
  lathe(s, P.radome, it, f, profile, n);
}

function emitRadar(s: YardSink, it: TowerItem, f: Frame): void {
  const r = it.d / 2;
  if (it.flags & TowerFlag.roof) {
    // 屋頂的小型雷達罩
    lathe(s, P.steel, it, f, [[r * 0.6, -0.5], [r * 0.6, 1.4]], 12);
    radome(s, it, f, r, 1.3, 20);
    return;
  }
  const h = it.w / 2;
  const top = it.y + it.h;
  // 塔樓、挑出的觀測層與平台
  box(s, P.block, P.block, -1, it.seed, f, -h, h, -h, h, it.y - FOOT_M, top - 4.2, it.y);
  const w = Math.max(h + 1.2, r * 0.86);
  box(s, P.block, P.block, P.deck, it.seed, f, -w, w, -w, w, top - 4.2, top, top - 4.2);
  face(s, P.concrete, it.seed, [f(-w, -w, top - 4.2), f(w, -w, top - 4.2), f(w, w, top - 4.2), f(-w, w, top - 4.2)], [0, 0, w * 2, 0, w * 2, w * 2, 0, w * 2], [w * 2, w * 2]);
  const d = fineOf(s);
  for (const [p, q, u, v] of [[-w, -w, w, -w], [w, -w, w, w], [w, w, -w, w], [-w, w, -w, -w]]) face(d, P.handrail, it.seed, [f(u, v, top), f(p, q, top), f(p, q, top + 1.1), f(u, v, top + 1.1)], [w * 2, 0, 0, 0, 0, 1.1, w * 2, 1.1], [w * 2, 1.1]);
  lathe(s, P.steel, it, f, [[r * 0.72, it.h - 0.1], [r * 0.72, it.h + 1.0]], 18);
  radome(s, it, f, r, it.h + 0.8, 28);
  // 旁邊的機房
  box(s, P.block, P.block, P.deck, yardRand(it.seed, 3), f, h, h + 9, -4, 4, it.y - FOOT_M, it.y + 4.2, it.y);
  strut(s, P.steel, f(-w + 0.5, -w + 0.5, top), f(-w + 0.5, -w + 0.5, top + r * 2.2), 0.08, 0.04, 5, it.seed);
}

function emitWater(s: YardSink, it: TowerItem, f: Frame): void {
  const r = it.w / 2;
  const [H, d] = [it.h, fineOf(s)];
  const style = yardRand(it.seed, 2);
  const deep = Math.min(H * 0.42, it.w * 0.72);
  const n = r > 4 ? 28 : 20;
  if (style < 0.45) {
    // 倒錐形水槽與單支圓柱
    const c = Math.max(0.9, r * 0.3);
    lathe(s, P.tank, it, f, [[c, -FOOT_M], [c, H - deep], [r, H - deep * 0.42], [r, H - 0.35]], n);
    lathe(s, P.tank, it, f, [[r, H - 0.35], [r * 0.6, H + r * 0.12], [0.05, H + r * 0.2]], n);
    catwalk(d, it.seed, f, 0, 0, r * 0.98, r + 0.75, it.y + H - deep * 0.42, n);
  } else {
    // 圓筒水槽與多支立柱、圈梁
    const legs = r > 3.5 ? 8 : 6;
    const bottom = H - deep;
    const at = ringAt(f, legs);
    for (let k = 0; k < legs; k++) {
      strut(s, P.tank, at(k, r * 0.84, it.y - FOOT_M), at(k, r * 0.84, it.y + bottom + 0.2), 0.28, 0.28, 4, it.seed);
      for (const t of [0.36, 0.7]) strut(s, P.tank, at(k, r * 0.84, it.y + bottom * t), at(k + 1, r * 0.84, it.y + bottom * t), 0.2, 0.2, 4, it.seed);
    }
    strut(s, P.pole, f(0, 0, it.y - 1), f(0, 0, it.y + bottom + 0.3), 0.3, 0.3, 6, it.seed);
    lathe(s, P.tank, it, f, [[r * 0.2, bottom - r * 0.1], [r, bottom + r * 0.12], [r, H - 0.3]], n);
    lathe(s, P.tank, it, f, [[r + 0.25, H - 0.3], [r + 0.25, H], [r * 0.55, H + r * 0.16], [0.05, H + r * 0.22]], n);
    catwalk(d, it.seed, f, 0, 0, r * 0.98, r + 0.7, it.y + bottom + r * 0.14, n);
  }
  ladder(d, it.seed, f, r + 0.1, 0, it.y + 2.2, it.y + H);
}

function emitSilo(s: YardSink, it: TowerItem, f: Frame): void {
  const conc = yardRand(it.seed, 4) < 0.45;
  const part = conc ? P.siloConcrete : P.siloSteel;
  const d = fineOf(s);
  // 依外形排成一至三列、每列數支
  const rows = Math.max(1, Math.min(3, Math.round(it.d / 7)));
  const cols = Math.max(1, Math.min(9, Math.round(it.w / (it.d / rows))));
  const r = Math.min(it.w / cols, it.d / rows) / 2 - 0.08;
  const [pa, pb] = [it.w / cols, it.d / rows];
  const n = r > 3.5 ? 24 : 16;
  const legs = !conc && r < 3 ? 2.6 : 0;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const [a, b] = [(i - (cols - 1) / 2) * pa, (j - (rows - 1) / 2) * pb];
      if (legs) {
        // 小型鋼板倉架高，下方為錐斗
        lathe(s, part, it, f, [[0.35, 0.9], [r, legs + r * 0.5], [r, it.h - r * 0.4]], n, a, b);
        const at = ringAt(f, 6, a, b);
        for (let k = 0; k < 6; k++) strut(s, P.steel, at(k, r * 0.96, it.y - FOOT_M), at(k, r * 0.96, it.y + legs + r * 0.6), 0.12, 0.12, 4, it.seed);
      } else lathe(s, part, it, f, [[r, -FOOT_M], [r, it.h - (conc ? 0 : r * 0.42)]], n, a, b);
      if (conc) disk(s, P.deck, it, f, r, it.h - 0.02, n, a, b);
      else lathe(s, P.coneRoof, it, f, [[r + 0.12, it.h - r * 0.42], [0.3, it.h]], n, a, b);
    }
  }
  const [hw, top] = [((cols - 1) * pa) / 2 + 1.4, it.y + it.h];
  if (cols > 1) {
    // 倉頂的輸送廊道與提升機塔
    box(s, P.siloSteel, P.siloSteel, P.coneRoof, it.seed, f, -hw, hw, -1.3, 1.3, top + (conc ? 0 : 0.4), top + 2.9, top);
    if (!conc) for (let i = 0; i < cols; i++) for (const b of [-1.1, 1.1]) strut(s, P.steel, f((i - (cols - 1) / 2) * pa, b, top - r * 0.45), f((i - (cols - 1) / 2) * pa, b, top + 0.5), 0.11, 0.11, 4, it.seed);
    box(s, P.steel, P.steel, P.coneRoof, it.seed, f, -hw - 2.4, -hw, -1.2, 1.2, it.y - FOOT_M, top + 5.2, it.y);
  } else ladder(d, it.seed, f, r + 0.12, 0, it.y + 1.5, top);
}

/** 觀景塔：木造或鋼構的多層平台、折返樓梯與四坡屋頂 */
function emitLookout(s: YardSink, it: TowerItem, f: Frame): void {
  if (it.h > 50) return emitShaft(s, it, f);
  const d = fineOf(s);
  const h = it.w / 2;
  const wood = it.seed < 0.6;
  const [post, deck] = [wood ? P.wood : P.white, wood ? P.wood : P.deck];
  const floors = Math.max(2, Math.round(it.h / 3.4));
  const step = it.h / floors;
  const e = 0.16;
  for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box(s, post, post, -1, it.seed, f, p * h - e, p * h + e, q * h - e, q * h + e, it.y - FOOT_M, it.y + it.h + 2.6, it.y);
  for (let k = 1; k <= floors; k++) {
    const y = it.y + k * step;
    const w = k === floors ? h + 0.7 : h;
    box(s, post, post, deck, it.seed, f, -w, w, -w, k === floors ? w : h * 0.2, y - 0.28, y, y - 0.28);
    if (k < floors) {
      // 斜撐
      strut(s, post, f(-h, -h, y - step), f(h, -h, y - 0.2), 0.07, 0.07, 4, it.seed);
      strut(s, post, f(h, h, y - step), f(-h, h, y - 0.2), 0.07, 0.07, 4, it.seed);
    }
    for (const [p, q, u, v] of [[-w, -w, w, -w], [w, -w, w, w], [w, w, -w, w], [-w, w, -w, -w]]) face(d, P.handrail, it.seed, [f(u, v, y), f(p, q, y), f(p, q, y + 1.15), f(u, v, y + 1.15)], [w * 2, 0, 0, 0, 0, 1.15, w * 2, 1.15], [w * 2, 1.15]);
    // 每層一段樓梯，左右交錯
    const dir = k % 2 ? 1 : -1;
    const y0 = y - step;
    face(s, deck, it.seed, [f(-h * 0.85 * dir, h * 0.25, y0), f(-h * 0.85 * dir, h * 0.95, y0), f(h * 0.85 * dir, h * 0.95, y), f(h * 0.85 * dir, h * 0.25, y)], [0, 0, 1, 0, 1, h * 2, 0, h * 2], [1, h * 2]);
  }
  const [y1, y2, o] = [it.y + it.h + 2.5, it.y + it.h + 2.5 + it.w * 0.34, h + 1.1];
  const c: P3[] = [f(-o, -o, y1), f(o, -o, y1), f(o, o, y1), f(-o, o, y1)];
  const roof = wood ? P.woodRoof : P.coneRoof;
  for (let k = 0; k < 4; k++) face(s, roof, it.seed, [c[(k + 1) % 4], c[k], f(0, 0, y2)], [o * 2, 0, 0, 0, o, o * 1.2], [o * 2, o * 1.2]);
}

/** 高層的塔樓式觀景塔：直向條紋外牆，正面留一道貫穿的開口 */
function emitShaft(s: YardSink, it: TowerItem, f: Frame): void {
  const [h, gap, top] = [it.w / 2, it.w * 0.09, it.y + it.h];
  for (const e of [-1, 1]) {
    const [a0, a1] = e < 0 ? [-h, -gap] : [gap, h];
    box(s, P.copper, P.copper, P.deck, it.seed, f, a0, a1, -h, h, it.y - FOOT_M, top, it.y);
  }
  for (let k = 1; k < 5; k++) box(s, P.white, P.white, P.deck, it.seed, f, -gap, gap, -h * 0.7, h * 0.7, it.y + (it.h * k) / 5, it.y + (it.h * k) / 5 + 1.1);
  box(s, P.block, P.block, P.deck, it.seed, f, -h - 5, h + 5, -h - 4, h + 4, it.y - FOOT_M, it.y + 5, it.y);
}

function emitStack(s: YardSink, it: TowerItem, f: Frame): void {
  const r = it.w / 2;
  const n = 7;
  for (let k = 0; k < n; k++) {
    const at = (t: number): [number, number] => [r * (1 - 0.42 * t), it.h * t];
    lathe(s, k % 2 ? P.white : P.red, it, f, [...(k ? [] : [[r, -FOOT_M] as [number, number]]), at(k / n), at((k + 1) / n)], 20);
  }
  disk(s, P.soot, it, f, r * 0.56, it.h - 0.5, 16);
  catwalk(fineOf(s), it.seed, f, 0, 0, r * 0.6, r * 0.6 + 1.1, it.y + it.h * 0.96, 16);
  ladder(fineOf(s), it.seed, f, r * 0.85, 0, it.y + 2, it.y + it.h * 0.95);
}

const EMIT: Record<number, (s: YardSink, it: TowerItem, f: Frame) => void> = {
  [TowerKind.lattice]: emitLattice,
  [TowerKind.guyed]: emitGuyed,
  [TowerKind.mono]: emitMono,
  [TowerKind.radar]: emitRadar,
  [TowerKind.water]: emitWater,
  [TowerKind.silo]: emitSilo,
  [TowerKind.lookout]: emitLookout,
  [TowerKind.stack]: emitStack,
  [TowerKind.pylon]: emitPylon,
  [TowerKind.halt]: emitHalt,
  [TowerKind.coaster]: emitCoaster,
  [TowerKind.wheel]: emitWheelBase,
};

/** 一座設施；(ox, oz) 為分格原點。只用於淨空的範圍不繪製 */
export function emitTower(s: YardSink, item: YardItem, ox: number, oz: number): void {
  const it = item as TowerItem;
  EMIT[it.kind]?.(s, it, frameOf(it, ox, oz));
}
