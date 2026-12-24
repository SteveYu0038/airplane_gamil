import type { WorldRect } from '../../sim/terrainData';
import { KIND_STYLE, RAIL_BED, RoadKind, type RoadLine } from '../roads/roadTiles';
import type { BenchAdjuster, BenchProfile, Surface } from '../roads/roadBench';
import { onBorder } from '../roads/roadMerge';
import { DECK_WIDER_M, type Crossing, type CrossingRoad } from './crossingPlan';

/**
 * 平交道處的路面高度（純函式，可單元測試）：坡地上軌道與道路各自做路基，兩者常差數十公分到兩公尺，
 * 道路要漸升（或漸降）到軌面；軌道與道路兩側的擋土牆在平交道處斷開，才不會橫在路上。
 * 引道坡度為遊戲設定（需驗證）。
 */

/** 軌面高於道路不到 LEVEL_MIN_M、道路高於軌面不到 LEVEL_OVER_M 時，由鋪面的邊緣吸收（m） */
const LEVEL_MIN_M = 0.08;
const LEVEL_OVER_M = 0.02;
/** 升降後的路面略低於軌面，鋪面才不會被路面蓋住（m） */
const SINK_M = 0.05;
/** 鋪面範圍內每隔多遠對齊一次軌面（m） */
const FLAT_STEP_M = 1.6;
/** 高差超過此值不升降（m）：軌道與道路實際上應為立體交叉 */
const LEVEL_MAX_M = 2.6;
/** 引道長度：每公尺高差的長度，以及上下限（m） */
const RAMP_PER_M = 14;
const RAMP_MIN_M = 6;
const RAMP_MAX_M = 32;
/** 路在附近就到節點時，引道縮短；平均坡度不超過此值，不足的高差留給鋪面 */
const GRADE_MAX = 0.22;
/** 軌道中心到鋪面邊緣：路面在這段與軌面同高（m） */
const FLAT_M = 1.8;
/** 鋪面邊緣與軌道處的升降量最多相差多少（m）：路太陡時不勉強鋪平 */
const EDGE_MAX_M = 0.7;
/** 引道的漸變曲線（位置、高度的比例），以及設測站的位置 */
const ease = (f: number): number => f * f * (3 - 2 * f);
const EASE_AT: readonly number[] = [0, 0.25, 0.5, 0.75, 1];
/** 牆在路面或鐵路路基的邊緣外再多斷開一些（m） */
const BREAK_M = 0.2;

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** 平交道的一側：與軌面同高的範圍到此為止（u），以及資料線在這一側的端點 */
interface Side {
  from: number;
  u: number;
  x: number;
  z: number;
  /** 由 from 到端點的距離（m） */
  room: number;
}

/** 平交道的兩側；只由平面位置決定 */
function sidesOf(c: Crossing, lines: readonly RoadLine[]): [Side, Side] {
  let [low, high] = [{ u: Infinity, x: 0, z: 0 }, { u: -Infinity, x: 0, z: 0 }];
  for (const r of c.roads) {
    const f = r.ahead ? 1 : -1;
    const p = lines[r.line].pts;
    for (const q of [
      { u: r.u - r.s * f, x: p[0], z: p[1] },
      { u: r.u + (lengthOf(p) - r.s) * f, x: p[p.length - 2], z: p[p.length - 1] }
    ]) {
      if (q.u < low.u) low = q;
      if (q.u > high.u) high = q;
    }
  }
  const flat = FLAT_M * c.slant;
  const [a, b] = [Math.max(low.u, c.from - flat), Math.min(high.u, c.to + flat)];
  return [{ ...low, from: a, room: a - low.u }, { ...high, from: b, room: high.u - b }];
}

/** 引道延續到節點之後：軌面處的高度差與引道全長 */
export interface Spill {
  e: number;
  long: number;
}
export interface CrossingRaise {
  /** 高度折線 [u, 高度差] */
  points: Array<[number, number]>;
  /** 前、後兩側延續到節點之後的引道；在節點前結束時為 null */
  spills: [Spill | null, Spill | null];
}

/**
 * 平交道在道路上的高度折線；不必升降時為 null。
 * 節點離軌道太近時，passes(x, z) 為 true 的節點跟著升降，引道延續到相接的各條路（spills）；否則引道在節點之前結束。
 */
export function crossingRaise(c: Crossing, lines: readonly RoadLine[], surface: Surface, plain: (ln: RoadLine) => Pick<BenchProfile, 'edge'> | null, passes: (x: number, z: number) => boolean = () => false): CrossingRaise | null {
  const benches = new Map<number, Pick<BenchProfile, 'edge'> | null>();
  const height = (id: number, s: number, x: number, z: number): number => {
    let b = benches.get(id);
    if (b === undefined) benches.set(id, (b = plain(lines[id])));
    return b ? b.edge(s, surface(x, z)) : surface(x, z);
  };
  /** 道路在 u 處的高度 */
  const road = (u: number): number => {
    const r = c.roads.reduce((a, b) => (Math.abs(b.u - u) < Math.abs(a.u - u) ? b : a));
    return height(r.line, r.s + (u - r.u) * (r.ahead ? 1 : -1), c.x + c.dx * u, c.z + c.dz * u);
  };
  const tops = c.tracks.map((t) => height(t.line, t.s, c.x + c.dx * t.u, c.z + c.dz * t.u));
  /** 軌面與道路的高差；兩股軌道之間內插，最外側的軌道以外維持軌面的高度 */
  const gap = (u: number): number => {
    let k = 0;
    while (k < tops.length && c.tracks[k].u < u) k++;
    if (k === 0 || k === tops.length) return tops[Math.min(k, tops.length - 1)] - road(u);
    const [p, q] = [c.tracks[k - 1].u, c.tracks[k].u];
    return tops[k - 1] + ((tops[k] - tops[k - 1]) * (u - p)) / (q - p || 1) - road(u);
  };
  const diff = c.tracks.map((t) => gap(t.u));
  if (Math.max(...diff.map(Math.abs)) > LEVEL_MAX_M) return null;
  const sides = sidesOf(c, lines);
  const spills: [Spill | null, Spill | null] = [null, null];
  /** 一側的引道：由外往內 */
  const ramp = (k: 0 | 1, e: number): Array<[number, number]> => {
    const { from, room, u, x, z } = sides[k];
    const out = k ? 1 : -1;
    const long = Math.max(RAMP_MIN_M, Math.min(RAMP_MAX_M, Math.abs(e) * RAMP_PER_M));
    if (long > room && passes(x, z)) {
      spills[k] = { e, long };
      const at = 1 - room / long;
      return [[u, e * ease(at)], ...EASE_AT.filter((f) => f > at + 0.02).map((f): [number, number] => [from + out * long * (1 - f), e * ease(f)])];
    }
    const l = Math.min(room, long);
    const top = Math.max(-l * GRADE_MAX, Math.min(l * GRADE_MAX, e));
    return EASE_AT.map((f) => [from + out * l * (1 - f), top * ease(f)]);
  };
  // 鋪面範圍內逐點與軌面同高：道路本身有坡度時，高度差隨位置改變
  const [from, to] = [sides[0].from, sides[1].from];
  const n = Math.max(2, Math.ceil((to - from) / FLAT_STEP_M));
  const flat = Array.from({ length: n + 1 }, (_, i): [number, number] => {
    const u = from + ((to - from) * i) / n;
    return [u, u < c.tracks[0].u ? clampRaise(gap(u), diff[0]) : u > c.tracks[tops.length - 1].u ? clampRaise(gap(u), diff[tops.length - 1]) : gap(u)];
  });
  if (flat.every(([, e]) => e < LEVEL_MIN_M && e > -LEVEL_OVER_M)) return null;
  for (const p of flat) p[1] -= SINK_M;
  const inner = flat.filter(([u, e], i) => {
    if (i === 0 || i === n) return false;
    const [[a, p], [b, q]] = [flat[i - 1], flat[i + 1]];
    return Math.abs(p + ((q - p) * (u - a)) / (b - a) - e) > 0.004;
  });
  return { points: [...ramp(0, flat[0][1]), ...inner, ...ramp(1, flat[n][1]).reverse()], spills };
}

/** 鋪面邊緣的升降量與軌道處相差不超過 EDGE_MAX_M */
function clampRaise(e: number, track: number): number {
  return Math.max(track - EDGE_MAX_M, Math.min(track + EDGE_MAX_M, e));
}

/** 道路的端點：線的編號與是否為終點 */
type RoadEnd = readonly [line: number, atEnd: boolean];

/** 依位置查詢相接的道路（不含鐵路） */
function endsOf(lines: readonly RoadLine[]): (x: number, z: number) => readonly RoadEnd[] {
  const key = (x: number, z: number): number => Math.round(x * 2) * 4194304 + Math.round(z * 2);
  const map = new Map<number, RoadEnd[]>();
  lines.forEach(({ kind, pts }, i) => {
    if (kind < RoadKind.motorway || kind >= RoadKind.river || RAIL_BED[kind] !== undefined) return;
    for (const [o, atEnd] of [[0, false], [pts.length - 2, true]] as const) {
      const k = key(pts[o], pts[o + 1]);
      const list = map.get(k);
      if (list) list.push([i, atEnd]);
      else map.set(k, [[i, atEnd]]);
    }
  });
  return (x, z) => map.get(key(x, z)) ?? [];
}

/** 節點之後、可能在引道範圍內的一條路 */
interface Reach {
  c: Crossing;
  side: 0 | 1;
  /** 由軌面同高的範圍沿著路到起點、終點的最短距離（m）；到不了時為 Infinity */
  to: [number, number];
  /** 起點、終點的節點可以跟著升降 */
  free: [boolean, boolean];
  total: number;
}

/** 引道在一條路上的高度折線：兩端各由節點往內 */
function spillOver({ to, free, total }: Reach, { e, long }: Spill): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  for (const k of [0, 1] as const) {
    const rest = long - to[k];
    if (!(rest > 0)) continue;
    const l = Math.min(total, rest);
    // 另一端不能升降時，剩下的引道壓縮在這條路之內
    const stretch = free[1 - k] ? 1 : rest / l;
    const n = Math.max(2, Math.ceil(l / 4));
    const points = Array.from({ length: n + 1 }, (_, i): [number, number] => {
      const d = (l * i) / n;
      const gone = Math.min(to[k] + d * stretch, to[1 - k] + total - d);
      return [k ? total - d : d, e * ease(Math.max(0, 1 - gone / long))];
    });
    out.push(k ? points.reverse() : points);
  }
  return out;
}

/** 一個分塊的調整：道路升降到軌面、兩者的擋土牆在平交道處斷開 */
export function crossingLevels(crossings: readonly Crossing[], lines: readonly RoadLine[], surface: Surface, rect?: WorldRect): BenchAdjuster {
  const roads = new Map<RoadLine, Array<{ c: Crossing; r: CrossingRoad }>>();
  const rails = new Map<RoadLine, Array<[number, number]>>();
  const push = <T>(m: Map<RoadLine, T[]>, ln: RoadLine, v: T): void => {
    const list = m.get(ln);
    if (list) list.push(v);
    else m.set(ln, [v]);
  };
  for (const c of crossings) {
    for (const r of c.roads) push(roads, lines[r.line], { c, r });
    for (const t of c.tracks) {
      const sin = Math.abs(c.dx * t.rz - c.dz * t.rx);
      const cos = Math.abs(c.dx * t.rx + c.dz * t.rz);
      const bed = (KIND_STYLE[lines[t.line].kind]?.widthM ?? 4) / 2 + 1;
      const w = (c.half + Math.abs(c.shift) + DECK_WIDER_M + BREAK_M + bed * cos) / sin;
      push(rails, lines[t.line], [t.s - w, t.s + w]);
    }
  }
  const touching = endsOf(lines);
  /** 節點可以跟著升降：相接的都是一般道路，而且不在分塊的邊界上（鄰塊看不到這處平交道） */
  const passes = (x: number, z: number): boolean => !(rect && onBorder(rect, x, z)) && touching(x, z).every(([i]) => !lines[i].bridge && !lines[i].airfield && !lines[i].great);
  // 每條路可能在哪些平交道的引道範圍內：沿著路逐節點往外，取最短距離，節點的升降量才會只有一個值
  const reaches = new Map<RoadLine, Reach[]>();
  for (const c of crossings) {
    const mine = new Set(c.roads.map((r) => r.line));
    sidesOf(c, lines).forEach((from, side) => {
      const found = new Map<number, Reach>();
      const queue = [{ x: from.x, z: from.z, d: from.room }];
      while (queue.length) {
        const { x, z, d } = queue.splice(queue.reduce((m, q, i) => (q.d < queue[m].d ? i : m), 0), 1)[0];
        if (d >= RAMP_MAX_M || !passes(x, z)) continue;
        for (const [id, atEnd] of touching(x, z)) {
          if (mine.has(id)) continue;
          const k = atEnd ? 1 : 0;
          const p = lines[id].pts;
          const far = atEnd ? 0 : p.length - 2;
          let r = found.get(id);
          if (!r) {
            r = { c, side: side as 0 | 1, to: [Infinity, Infinity], free: [true, true], total: lengthOf(p) };
            r.free[1 - k] = passes(p[far], p[far + 1]);
            found.set(id, r);
            push(reaches, lines[id], r);
          }
          if (d >= r.to[k]) continue;
          r.to[k] = d;
          queue.push({ x: p[far], z: p[far + 1], d: d + r.total });
        }
      }
    });
  }
  return (ln, plain) => {
    const raises: Array<Array<readonly [number, number]>> = [];
    for (const r of reaches.get(ln) ?? []) {
      const spill = crossingRaise(r.c, lines, surface, plain, passes)?.spills[r.side];
      if (spill) raises.push(...spillOver(r, spill));
    }
    const own = roads.get(ln);
    if (!own) {
      const breaks = rails.get(ln) ?? [];
      return breaks.length || raises.length ? { raises, breaks } : null;
    }
    const breaks: Array<[number, number]> = [];
    for (const { c, r } of own) {
      const f = r.ahead ? 1 : -1;
      const at = (u: number): number => r.s + (u - r.u) * f;
      const edge = (FLAT_M + BREAK_M) * c.slant;
      const span = [at(c.from - edge), at(c.to + edge)];
      breaks.push([Math.min(...span), Math.max(...span)]);
      const p = crossingRaise(c, lines, surface, plain, passes)?.points.map(([u, e]) => [at(u), e] as const);
      if (p) raises.push(f > 0 ? p : p.reverse());
    }
    return { raises, breaks };
  };
}
