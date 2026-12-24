import { box, createYardSink, face, fineOf, wall, type Frame, type P3, type YardSink } from '../harbor/yardMesh';
import { lathe } from '../power/plantMesh';
import { strut } from '../power/siteMesh';
import { CoasterLine, type TrackFrame } from './ropeway';
import { HALT_M, LEG_SPREAD, ROPE_GAUGE_M, TowerFlag, type TowerItem, type Wheel } from './towerData';
import { TowerPart as P } from './towerParts';

/**
 * 纜車塔柱與車站、雲霄飛車軌道、摩天輪支架與轉盤，以及會移動的車廂（純函式，可單元測試）。
 * 局部座標：+a 沿路線方向、+b 往右；造型為常見形式的示意，不是個別設施的量測模型。
 */
const FOOT_M = 2.2;
const G = ROPE_GAUGE_M / 2;

/** 纜車塔柱：鋼管塔身、橫擔、兩側的托索輪組與檢修平台 */
export function emitPylon(s: YardSink, it: TowerItem, f: Frame): void {
  const d = fineOf(s);
  const top = it.y + it.h;
  const r = 0.36 + it.h * 0.012;
  box(s, P.concrete, P.concrete, P.concrete, it.seed, f, -1.5, 1.5, -1.5, 1.5, it.y - FOOT_M, it.y + 0.6, it.y);
  lathe(s, P.support, it, f, [[r * 1.25, 0.2], [r * 0.8, it.h + 0.9]], 12);
  box(s, P.support, P.support, P.support, it.seed, f, -0.28, 0.28, -G - 0.5, G + 0.5, top + 0.45, top + 1.0, top);
  for (const e of [-1, 1]) {
    // 輪組在鋼索下方
    box(s, P.steel, P.steel, P.steel, it.seed, f, -1.5, 1.5, e * G - 0.09, e * G + 0.09, top - 0.62, top - 0.4, top);
    strut(s, P.support, f(0, e * G, top + 0.5), f(0, e * G + e * 0.28, top - 0.5), 0.1, 0.1, 4, it.seed);
    for (let k = 0; k < 4; k++) {
      const a = -1.2 + k * 0.8;
      strut(d, P.rubber, f(a, e * G - 0.1, top - 0.27), f(a, e * G + 0.1, top - 0.27), 0.24, 0.24, 8, it.seed);
    }
    const [b0, b1] = [e * G + e * 0.4, e * G + e * 1.1];
    face(d, P.deck, it.seed, e > 0 ? [f(-1.6, b1, top - 0.7), f(1.6, b1, top - 0.7), f(1.6, b0, top - 0.7), f(-1.6, b0, top - 0.7)] : [f(-1.6, b0, top - 0.7), f(1.6, b0, top - 0.7), f(1.6, b1, top - 0.7), f(-1.6, b1, top - 0.7)], [0, 0.7, 3.2, 0.7, 3.2, 0, 0, 0], [3.2, 0.7]);
    face(d, P.handrail, it.seed, [f(1.6, b1, top - 0.7), f(-1.6, b1, top - 0.7), f(-1.6, b1, top + 0.4), f(1.6, b1, top + 0.4)], [3.2, 0, 0, 0, 0, 1.1, 3.2, 1.1], [3.2, 1.1]);
  }
  face(d, P.ladder, it.seed, [f(r + 0.25, 0.22, it.y + 0.6), f(r + 0.25, -0.22, it.y + 0.6), f(r + 0.1, -0.22, top + 0.4), f(r + 0.1, 0.22, top + 0.4)], [0.44, 0, 0, 0, 0, it.h, 0.44, it.h], [0.44, it.h]);
}

/** 弧形屋頂：沿 a 方向延伸、跨 b 方向，兩面都看得到 */
function archRoof(s: YardSink, seed: number, f: Frame, a0: number, a1: number, half: number, eave: number, rise: number): void {
  const n = 10;
  const at = (k: number, a: number, dy: number): P3 => {
    const u = (k / n) * 2 - 1;
    return f(a, u * half, eave + rise * (1 - u * u) + dy);
  };
  const L = a1 - a0;
  const w = (half * 2 * 1.12) / n;
  for (let k = 0; k < n; k++) {
    face(s, P.haltRoof, seed, [at(k + 1, a0, 0.25), at(k + 1, a1, 0.25), at(k, a1, 0.25), at(k, a0, 0.25)], [0, w * (k + 1), L, w * (k + 1), L, w * k, 0, w * k], [L, w * n]);
    face(s, P.white, seed, [at(k, a0, 0), at(k, a1, 0), at(k + 1, a1, 0), at(k + 1, a0, 0)], [0, w * k, L, w * k, L, w * (k + 1), 0, w * (k + 1)], [L, w * n]);
    // 兩端的封邊
    face(s, P.white, seed, [at(k, a1, 0), at(k, a1, 0.25), at(k + 1, a1, 0.25), at(k + 1, a1, 0)], [0, 0, 0, 0.25, w, 0.25, w, 0], [w, 0.25]);
    face(s, P.white, seed, [at(k + 1, a0, 0), at(k + 1, a0, 0.25), at(k, a0, 0.25), at(k, a0, 0)], [w, 0, w, 0.25, 0, 0.25, 0, 0], [w, 0.25]);
  }
}

/** 纜車站：月台、弧形屋頂、驅動大輪與一側的站房；端點車站的 +a 朝向路線 */
export function emitHalt(s: YardSink, it: TowerItem, f: Frame): void {
  const d = fineOf(s);
  const [hl, hw, y] = [HALT_M.l / 2, HALT_M.w / 2, it.y];
  const end = (it.flags & TowerFlag.end) > 0;
  const floor = y + 0.75;
  box(s, P.concrete, P.concrete, P.deck, it.seed, f, -hl, hl, -hw, hw, y - FOOT_M - 2, floor, y);
  for (const a of [-hl + 1.5, 0, hl - 1.5]) for (const b of [-hw + 0.4, hw - 0.4]) strut(s, P.white, f(a, b, floor), f(a, b, y + 6.5), 0.2, 0.2, 6, it.seed);
  archRoof(s, it.seed, f, -hl - 1, hl + 1, hw + 0.9, y + 6.4, 2.3);
  // 端牆與站房
  if (end) box(s, P.haltWall, P.haltWall, P.haltRoof, it.seed, f, -hl - 5, -hl, -hw, hw, y - FOOT_M - 2, y + 6.2, y);
  box(s, P.haltWall, P.haltWall, P.haltRoof, it.seed, f, -hl + 1, hl - 5, hw + 0.2, hw + 5.4, y - FOOT_M - 2, y + 4.4, y);
  // 鋼索的導引樑與大輪
  for (const e of [-1, 1]) box(s, P.support, P.support, P.support, it.seed, f, -hl + 1, hl - 0.4, e * G - 0.16, e * G + 0.16, y + it.h + 0.25, y + it.h + 0.65, y);
  if (end) {
    const o = 0;
    strut(s, P.steel, f(o, 0, y + it.h - 0.1), f(o, 0, y + it.h + 0.12), G, G, 20, it.seed);
    strut(s, P.support, f(o, 0, floor), f(o, 0, y + it.h), 0.55, 0.45, 8, it.seed);
  }
  for (const b of [-0.9, 0.9]) face(d, P.handrail, it.seed, [f(hl - 1, b, floor), f(-hl + 4, b, floor), f(-hl + 4, b, floor + 1.1), f(hl - 1, b, floor + 1.1)], [HALT_M.l - 5, 0, 0, 0, 0, 1.1, HALT_M.l - 5, 1.1], [HALT_M.l - 5, 1.1]);
}

const add = (p: P3, q: P3, k: number): P3 => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
const cross = (p: P3, q: P3): P3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];

/** 軌道中心到車輪軌的半寬、主樑低於軌面的距離 */
const RAIL_HALF = 0.55;
const SPINE_DROP = 0.8;
/** 支柱與其他軌道的水平距離至少要有這麼多（m） */
const BENT_CLEAR_M = 2.6;

/** 雲霄飛車：雙軌、主樑、枕樑、支柱、爬升段走道與月台 */
export function emitCoaster(s: YardSink, it: TowerItem, f: Frame): void {
  const line = new CoasterLine(it.coaster!);
  const d = fineOf(s);
  const o = f(0, 0, 0);
  const at = (q: TrackFrame): P3 => [q.x - it.x + o[0], q.y, q.z - it.z + o[2]];
  const n = line.frames.length;
  const seed = it.seed;
  const rows = line.frames.map((q) => {
    const c = at(q);
    const right = cross(q.t as P3, q.up as P3);
    return { l: add(c, right, -RAIL_HALF), r: add(c, right, RAIL_HALF), spine: add(c, q.up as P3, -SPINE_DROP), right };
  });
  rows.forEach((p, i) => {
    const q = rows[(i + 1) % n];
    strut(s, P.rail, p.l, q.l, 0.085, 0.085, 4, seed);
    strut(s, P.rail, p.r, q.r, 0.085, 0.085, 4, seed);
    strut(s, P.rail, p.spine, q.spine, 0.24, 0.24, 5, seed);
    strut(d, P.rail, p.spine, p.l, 0.06, 0.06, 4, seed);
    strut(d, P.rail, p.spine, p.r, 0.06, 0.06, 4, seed);
  });
  const path = it.coaster!;
  for (let i = 0; i < n; i += 4) {
    const [x, y, z, ground] = path[i];
    const p = rows[i];
    if (y - ground < 1.2) continue;
    const blocked = (px: number, pz: number) => path.some((q, j) => Math.min(Math.abs(i - j), n - Math.abs(i - j)) > 5 && q[1] < y && Math.hypot(q[0] - px, q[2] - pz) < BENT_CLEAR_M);
    const tall = y - ground - SPINE_DROP;
    if (tall > 8) {
      // 高處為兩支外張的斜柱
      const l = Math.hypot(p.right[0], p.right[2]) || 1;
      for (const e of [-1, 1]) {
        const [ox, oz] = [(p.right[0] / l) * e * tall * 0.17, (p.right[2] / l) * e * tall * 0.17];
        if (!blocked(x + ox, z + oz)) strut(s, P.support, [p.spine[0] + ox, ground - FOOT_M, p.spine[2] + oz], p.spine, 0.26, 0.2, 6, seed);
      }
    } else if (!blocked(x, z)) strut(s, P.support, [p.spine[0], ground - FOOT_M, p.spine[2]], p.spine, 0.24, 0.22, 6, seed);
  }
  // 爬升段的檢修走道
  for (let i = Math.ceil(n * 0.08); i < n * 0.25; i++) {
    const [p, q] = [rows[i], rows[i + 1]];
    const [a0, a1, b0, b1] = [add(p.r, p.right, 0.35), add(q.r, q.right, 0.35), add(p.r, p.right, 1.05), add(q.r, q.right, 1.05)];
    face(d, P.deck, seed, [a0, a1, b1, b0].reverse() as P3[], [0, 0.7, 2.5, 0.7, 2.5, 0, 0, 0], [2.5, 0.7]);
    face(d, P.handrail, seed, [b0, b1, [b1[0], b1[1] + 1.1, b1[2]], [b0[0], b0[1] + 1.1, b0[2]]], [0, 0, 2.5, 0, 2.5, 1.1, 0, 1.1], [2.5, 1.1]);
  }
  emitBoarding(s, it, line, at);
}

/** 列車長度約 14 公尺，停在起點之前 */
export const TRAIN = { cars: 6, pitch: 2.35 } as const;

function emitBoarding(s: YardSink, it: TowerItem, line: CoasterLine, at: (q: TrackFrame) => P3): void {
  const q = line.frame(-(TRAIN.cars * TRAIN.pitch) / 2);
  const c = at(q);
  const l = Math.hypot(q.t[0], q.t[2]) || 1;
  const [ca, sa] = [q.t[0] / l, q.t[2] / l];
  const g: Frame = (a, b, y) => [c[0] + a * ca - b * sa, y, c[2] + a * sa + b * ca];
  const path = it.coaster!;
  const ground = Math.min(...[...path.slice(-7), ...path.slice(0, 3)].map((k) => k[3]));
  const floor = q.y + 0.25;
  // 坡地上的月台離地較高，下方為候車大廳
  const side = floor - ground > 3.4 ? P.haltWall : P.concrete;
  for (const e of [-1, 1]) {
    const [b0, b1] = e < 0 ? [-4.4, -1.15] : [1.15, 4.4];
    box(s, side, side, P.deck, it.seed, g, -10, 10, b0, b1, ground - FOOT_M, floor, ground);
    for (const a of [-9, 0, 9]) strut(s, P.support, g(a, e * 4.1, floor), g(a, e * 4.1, floor + 3.9), 0.14, 0.14, 6, it.seed);
    face(fineOf(s), P.handrail, it.seed, [g(10, e * 4.4, floor), g(-10, e * 4.4, floor), g(-10, e * 4.4, floor + 1.1), g(10, e * 4.4, floor + 1.1)], [20, 0, 0, 0, 0, 1.1, 20, 1.1], [20, 1.1]);
  }
  archRoof(s, it.seed, g, -11, 11, 5.2, floor + 3.8, 1.3);
}

/** 摩天輪支架：兩側的 A 字型斜柱、輪軸與下方的乘車月台 */
export function emitWheelBase(s: YardSink, it: TowerItem, f: Frame): void {
  const w = it.wheel!;
  const H = w.hub - it.y;
  const spread = H * LEG_SPREAD;
  const r = 0.5 + H * 0.011;
  for (const e of [-1, 1]) {
    const [b0, b1] = [e * (3.6 + H * 0.075), e * 3.3];
    for (const k of [-1, 1]) {
      strut(s, P.leg, f(k * spread, b0, it.y - FOOT_M), f(0, b1, w.hub), r * 1.3, r * 0.85, 12, it.seed);
      box(s, P.concrete, P.concrete, P.concrete, it.seed, f, k * spread - 2.2, k * spread + 2.2, b0 - 2, b0 + 2, it.y - FOOT_M, it.y + 0.8, it.y);
      // 往外側的斜撐
      strut(s, P.leg, f(k * spread * 0.3, b0 + e * H * 0.16, it.y - FOOT_M), f(0, b1, w.hub - 1), r * 0.8, r * 0.6, 10, it.seed);
    }
    const t = 0.42;
    strut(s, P.leg, f(-spread * (1 - t), b0 + (b1 - b0) * t, it.y + H * t), f(spread * (1 - t), b0 + (b1 - b0) * t, it.y + H * t), r * 0.6, r * 0.6, 8, it.seed);
  }
  strut(s, P.hub, f(0, -4.6, w.hub), f(0, 4.6, w.hub), 1.5, 1.5, 20, it.seed);
  // 乘車月台在最低的車廂下方
  const top = w.hub - w.r - POD_DROP - 0.35;
  box(s, P.haltWall, P.haltWall, P.deck, it.seed, f, -12, 12, -6.5, 6.5, it.y - FOOT_M, top, it.y);
  for (const e of [-1, 1]) wall(fineOf(s), P.handrail, it.seed, f, -12 * e, -6.5 * e, 12 * e, -6.5 * e, top, top + 1.1, top);
}

/** 摩天輪車廂底部低於吊點的距離（m） */
export const POD_DROP = 3.3;
/** 轉盤桁架的深度、兩片輪圈離中心面的距離（m） */
export const RIM = { deep: 3, half: 1.9 } as const;

/** 轉盤：以輪心為原點、輪面為 XY 平面；輻條另以細線繪製 */
export function wheelRotor(w: Wheel): YardSink {
  const s = createYardSink();
  const seed = w.style / 4 + 0.01;
  const n = w.n * 2;
  const at = (k: number, r: number, z: number): P3 => [Math.cos((k / n) * Math.PI * 2) * r, Math.sin((k / n) * Math.PI * 2) * r, z];
  const [R, r] = [w.r, w.r - RIM.deep];
  const arc = (Math.PI * 2 * R) / n;
  for (let k = 0; k < n; k++) {
    for (const e of [-1, 1]) {
      const z = e * RIM.half;
      strut(s, P.rim, at(k, R, z), at(k + 1, R, z), 0.24, 0.24, 6, k / n);
      strut(s, P.rim, at(k, r, z), at(k + 1, r, z), 0.17, 0.17, 4, k / n);
      face(s, P.truss, seed, [at(k, r, z), at(k + 1, r, z), at(k + 1, R, z), at(k, R, z)], [k * arc, 0, (k + 1) * arc, 0, (k + 1) * arc, RIM.deep, k * arc, RIM.deep], [arc, RIM.deep]);
    }
    // 兩片輪圈之間的橫桿
    if (k % 2 === 0) strut(s, P.leg, at(k, R, -RIM.half), at(k, R, RIM.half), 0.13, 0.13, 6, seed);
    strut(s, P.leg, at(k, r, -RIM.half), at(k, r, RIM.half), 0.1, 0.1, 4, seed);
  }
  for (const e of [-1, 1]) strut(s, P.hub, [0, 0, e * 2.2], [0, 0, e * 2.7], 2.3, 2.3, 24, seed);
  return s;
}

/** 輻條：兩側花鼓到內圈，每條為起點與終點（以輪心為原點） */
export function wheelSpokes(w: Wheel): Array<readonly [P3, P3]> {
  const out: Array<readonly [P3, P3]> = [];
  const r = w.r - RIM.deep;
  for (let k = 0; k < w.n * 2; k++) {
    const [t, e] = [(k / (w.n * 2)) * Math.PI * 2, k % 2 ? 1 : -1];
    // 切線方向錯開，像自行車輪的輻條
    const h = t + (Math.floor(k / 2) % 2 ? 0.5 : -0.5);
    for (const z of [e]) out.push([[Math.cos(h) * 2.1, Math.sin(h) * 2.1, z * 2.45], [Math.cos(t) * r, Math.sin(t) * r, z * RIM.half]]);
  }
  return out;
}

const ORIGIN = { x: 0, z: 0, y: 0, w: 1, d: 1, h: 1, angle: 0, seed: 0.3, kind: 0, ring: null };

/** 蛋形車廂：drop 為底部低於吊點的距離；上方為吊臂 */
function pod(s: YardSink, drop: number, r: number, long: number, tall: number, n: number): void {
  const f: Frame = (a, b, y) => [a * long, y - drop, b];
  const p = ([k, v]: readonly [number, number]): [number, number] => [k * r, v * tall];
  lathe(s, P.cabin, ORIGIN, f, ([[0.03, 0], [0.72, 0.02], [0.95, 0.14], [1, 0.45], [0.95, 0.76], [0.74, 0.95], [0.03, 1]] as const).map(p), n);
}

/** 循環式纜車的車廂：原點在握索器，+x 為前進方向 */
export function gondolaCabin(): YardSink {
  const s = createYardSink();
  pod(s, 4.7, 0.98, 1.12, 2.25, 14);
  strut(s, P.steel, [0, -2.45, 0], [0, -0.15, 0], 0.07, 0.06, 6);
  strut(s, P.steel, [-0.45, 0, 0], [0.45, 0, 0], 0.1, 0.1, 6);
  strut(s, P.steel, [-0.5, -2.35, 0], [0.5, -2.35, 0], 0.06, 0.06, 4);
  return s;
}

/** 兩車連動的大型車廂 */
export function jigCabin(): YardSink {
  const s = createYardSink();
  const f: Frame = (a, b, y) => [a, y, b];
  const [l, w, y0, y1] = [2.3, 1.45, -5.0, -2.5];
  box(s, P.cabin, P.cabin, P.white, 0.3, f, -l, l, -w, w, y0, y1, y0);
  face(s, P.steel, 0.3, [f(-l, -w, y0), f(l, -w, y0), f(l, w, y0), f(-l, w, y0)], [0, 0, 1, 0, 1, 1, 0, 1], [1, 1]);
  for (const e of [-1, 1]) strut(s, P.steel, [e * 1.2, y1, 0], [0, -0.2, 0], 0.09, 0.09, 6);
  strut(s, P.steel, [-1.1, 0, 0], [1.1, 0, 0], 0.13, 0.13, 6);
  return s;
}

/** 摩天輪車廂：原點在輪緣的吊點，x 沿輪面 */
export function wheelCabin(): YardSink {
  const s = createYardSink();
  pod(s, POD_DROP, 1.15, 1.2, 2.6, 12);
  strut(s, P.steel, [0, 0, -RIM.half], [0, 0, RIM.half], 0.12, 0.12, 6);
  for (const e of [-1, 1]) strut(s, P.steel, [0, 0, e * 0.7], [0, -0.75, e * 0.45], 0.07, 0.07, 4);
  return s;
}

/** 雲霄飛車的車廂：原點在軌面中心，+x 為前進方向；兩排座椅 */
export function coasterCar(): YardSink {
  const s = createYardSink();
  const f: Frame = (a, b, y) => [a, y, b];
  const [l, w] = [1.05, 0.78];
  box(s, P.car, P.car, P.seat, 0.3, f, -l, l, -w, w, 0.12, 0.5, 0.12);
  // 側板前低後高
  for (const e of [-1, 1]) {
    const pts: P3[] = [f(-l, e * w, 0.5), f(l, e * w, 0.5), f(l, e * w, 0.72), f(-l, e * w, 1.0)];
    face(s, P.car, 0.3, e < 0 ? [...pts].reverse() : pts, [0, 0, 2, 0, 2, 0.2, 0, 0.5], [2, 0.5]);
  }
  for (const a of [-0.75, 0.3]) for (const b of [-0.38, 0.38]) box(s, P.seat, P.seat, P.seat, 0.3, f, a - 0.12, a + 0.12, b - 0.3, b + 0.3, 0.5, 1.55, 0.5);
  for (const a of [-0.7, 0.7]) box(s, P.rubber, P.rubber, P.rubber, 0.3, f, a - 0.2, a + 0.2, -RAIL_HALF - 0.12, RAIL_HALF + 0.12, -0.14, 0.13, 0);
  return s;
}
