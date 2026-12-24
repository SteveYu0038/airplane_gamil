import { KIND_STYLE, type RoadLine } from '../roads/roadTiles';
import type { BenchAdjuster, BenchProfile, Surface } from '../roads/roadBench';
import { DECK_WIDER_M, type Crossing, type CrossingRoad } from './crossingPlan';

/**
 * 平交道處的路面高度（純函式，可單元測試）：坡地上軌道與道路各自做路基，兩者常差數十公分到兩公尺，
 * 道路要漸升（或漸降）到軌面；軌道與道路兩側的擋土牆在平交道處斷開，才不會橫在路上。
 * 引道坡度為遊戲設定（需驗證）。
 */

/** 高差小於此值由鋪面的邊緣吸收（m） */
const LEVEL_MIN_M = 0.08;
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
/** 引道的漸變曲線（位置、高度的比例） */
const EASE: ReadonlyArray<readonly [number, number]> = [[0, 0], [0.25, 0.156], [0.5, 0.5], [0.75, 0.844], [1, 1]];
/** 牆在路面或鐵路路基的邊緣外再多斷開一些（m） */
const BREAK_M = 0.2;

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** 平交道在道路上的高度折線 [u, 高度差]；不必升降時為 null */
export function crossingRaise(c: Crossing, lines: readonly RoadLine[], surface: Surface, plain: (ln: RoadLine) => BenchProfile | null): Array<[number, number]> | null {
  const benches = new Map<number, BenchProfile | null>();
  const height = (id: number, s: number, x: number, z: number): number => {
    let b = benches.get(id);
    if (b === undefined) benches.set(id, (b = plain(lines[id])));
    return b ? b.edge(s, surface(x, z)) : surface(x, z);
  };
  const diff = c.tracks.map((t): [number, number] => {
    const [x, z] = [c.x + c.dx * t.u, c.z + c.dz * t.u];
    const r = c.roads.reduce((a, b) => (Math.abs(b.u - t.u) < Math.abs(a.u - t.u) ? b : a));
    return [t.u, height(t.line, t.s, x, z) - height(r.line, r.s + (t.u - r.u) * (r.ahead ? 1 : -1), x, z)];
  });
  const most = Math.max(...diff.map(([, e]) => Math.abs(e)));
  if (most < LEVEL_MIN_M || most > LEVEL_MAX_M) return null;
  // 資料線兩端的 u：引道不可超過節點，相接的道路不跟著升降
  let [low, high] = [Infinity, -Infinity];
  for (const r of c.roads) {
    const f = r.ahead ? 1 : -1;
    for (const u of [r.u - r.s * f, r.u + (lengthOf(lines[r.line].pts) - r.s) * f]) [low, high] = [Math.min(low, u), Math.max(high, u)];
  }
  /** 一側的引道：由外往內 */
  const ramp = (from: number, limit: number, e: number): Array<[number, number]> => {
    const room = Math.abs(limit - from);
    const l = Math.min(room, Math.max(RAMP_MIN_M, Math.min(RAMP_MAX_M, Math.abs(e) * RAMP_PER_M)));
    const top = Math.max(-l * GRADE_MAX, Math.min(l * GRADE_MAX, e));
    const side = Math.sign(from - limit) || 1;
    return EASE.map(([f, h]) => [from - side * l * (1 - f), top * h]);
  };
  const flat = FLAT_M * c.slant;
  const [a, b] = [Math.max(low, c.from - flat), Math.min(high, c.to + flat)];
  const inner = diff.filter(([u]) => u > a && u < b);
  return [...ramp(a, low, diff[0][1]), ...inner, ...ramp(b, high, diff[diff.length - 1][1]).reverse()];
}

/** 一個分塊的調整：道路升降到軌面、兩者的擋土牆在平交道處斷開 */
export function crossingLevels(crossings: readonly Crossing[], lines: readonly RoadLine[], surface: Surface): BenchAdjuster {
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
  return (ln, plain) => {
    const own = roads.get(ln);
    if (!own) {
      const breaks = rails.get(ln);
      return breaks ? { raises: [], breaks } : null;
    }
    const raises: Array<Array<readonly [number, number]>> = [];
    const breaks: Array<[number, number]> = [];
    for (const { c, r } of own) {
      const f = r.ahead ? 1 : -1;
      const at = (u: number): number => r.s + (u - r.u) * f;
      const edge = (FLAT_M + BREAK_M) * c.slant;
      const span = [at(c.from - edge), at(c.to + edge)];
      breaks.push([Math.min(...span), Math.max(...span)]);
      const p = crossingRaise(c, lines, surface, plain)?.map(([u, e]) => [at(u), e] as const);
      if (p) raises.push(f > 0 ? p : p.reverse());
    }
    return { raises, breaks };
  };
}
