import { isOneWay, leftHalf } from '../roads/carriageway';
import { KIND_STYLE, RAIL_BED, RoadKind, type RoadLine } from '../roads/roadTiles';
import { MARKS, ZEBRA_FROM_M, marksLength, type SignalJunction } from '../roads/signalPlan';

/**
 * 平交道的位置與配置（純函式，可單元測試）：平面道路與地面鐵路的線相交處。
 *
 * 圖資沒有平交道的點位，因此由兩種線的交點推得。同一條路跨過的各股軌道併成一處；資料切割而重複的交點只算一次。
 * 尺寸依據：停止線離近端鋼軌至少 3 m、單股一條、雙股以上兩條（道路交通標誌標線號誌設置規則第 157、170 條），
 * 鋪面每側比路面寬 0.3 m（鐵路立體交叉及平交道防護設施設置標準與費用分擔規則第 17 條）。說明見 docs/crossings-r6zb.md。
 */

/** 平交道的一股軌道：與道路中心線相交的位置與走向 */
export interface CrossingTrack {
  /** 相交處沿道路方向的位置（m，由平交道中心起算） */
  u: number;
  /** 軌道方向（單位向量） */
  rx: number;
  rz: number;
  /** 軌距的一半（m） */
  gauge: number;
  /** 所在的鐵路線與沿線距離 */
  line: number;
  s: number;
}
/** 經過平交道的道路線：沿線距離 s 處對應沿道路方向的位置 u；ahead 為線的方向是否與平交道的道路方向相同 */
export interface CrossingRoad {
  line: number;
  s: number;
  u: number;
  ahead: boolean;
}
/** 道路上的一點：路面中心位置與平交道的道路方向（單位向量） */
export interface Spot {
  x: number;
  z: number;
  dx: number;
  dz: number;
}
/** 一個進入方向：dir 為 1 時沿道路方向行駛 */
export interface Approach {
  dir: 1 | -1;
  /** 停止線的 u（m） */
  stop: number;
  /** 是否畫停止線：位於號誌路口內的輕軌軌道沿用路口的停止線 */
  painted: boolean;
  /** 停止線、遮斷桿與警報機處的路面中心：路在平交道前後常有轉折 */
  line: Spot;
  gate: Spot;
  post: Spot;
}
export interface Crossing {
  x: number;
  z: number;
  /** 道路方向（單位向量）；單行道為行車方向 */
  dx: number;
  dz: number;
  /** 路面半寬，以及路面中心在資料線右側多遠（m） */
  half: number;
  shift: number;
  kind: number;
  oneWay: boolean;
  /** 依 u 排列 */
  tracks: CrossingTrack[];
  roads: CrossingRoad[];
  /** 最外側軌道中心在路面範圍內的 u（m）：斜交時含兩側路緣 */
  from: number;
  to: number;
  /** 沿道路方向的距離相對於垂直軌道的距離：斜交時大於 1 */
  slant: number;
  approaches: Approach[];
  /** 鐵路設有遮斷桿與警報；輕軌與路面共用號誌，不設 */
  guarded: boolean;
  /** 有電車線：大路設限高門 */
  wired: boolean;
}

/** 停止線中心與最外側軌道中心的垂直距離（m）；第二條再退 STOP_PAIR_M */
export const STOP_M = 4.3;
export const STOP_PAIR_M = 0.65;
/** 遮斷桿、警報機與最外側軌道中心的垂直距離（m） */
export const GATE_M = 3.1;
export const POST_M = 3.7;
/** 限高門離最外側軌道中心的距離（m） */
export const PORTAL_M = 15;
/** 鋪面比路面每側加寬（m） */
export const DECK_WIDER_M = 0.3;

const CELL_M = 48;
/** 線在節點斷開時仍要算相交（m） */
const TOUCH_M = 0.4;
/** 交角的正弦下限：再斜就是並行的路 */
const SIN_MIN = 0.42;
/** 同一處平交道的相鄰軌道最多隔這麼遠（m） */
const LINK_M = 15;
const SIDE_M = 3;
const CHORD_M = 5;
const TRACKS_MAX = 8;
const SPAN_MAX_M = 45;

const crossable = (ln: RoadLine): boolean => !ln.bridge && !ln.airfield && ln.kind >= RoadKind.trunk && ln.kind <= RoadKind.minor;
/** 高鐵全線與道路立體交叉 */
const atGrade = (ln: RoadLine): boolean => !ln.bridge && RAIL_BED[ln.kind] !== undefined && ln.kind !== RoadKind.highSpeed && ln.kind !== RoadKind.highSpeedSingle;
const isLight = (kind: number): boolean => kind === RoadKind.lightRail || kind === RoadKind.lightRailDouble;

interface Hit {
  x: number;
  z: number;
  road: number;
  s: number;
  /** 道路線的方向 */
  dx: number;
  dz: number;
  /** 在道路線的端點上 */
  end: boolean;
  rail: number;
  rs: number;
  rx: number;
  rz: number;
}

const key = (i: number, j: number): number => (i + 32768) * 65536 + (j + 32768);

/** 分幀推算一個分塊的平交道 */
export class CrossingPlanner {
  crossings: Crossing[] = [];
  private readonly cells = new Map<number, number[]>();
  /** 每段：線, 起點 x, z, 終點 x, z, 起點的沿線距離 */
  private readonly segs: number[] = [];
  private readonly hits: Hit[] = [];
  private phase = 0;
  private next = 0;

  constructor(private readonly lines: readonly RoadLine[]) {}

  step(late: () => boolean): boolean {
    const { lines } = this;
    while (this.phase < 2) {
      while (this.next < lines.length) {
        const id = this.next++;
        const ln = lines[id];
        if (this.phase === 0 ? atGrade(ln) : crossable(ln)) this.walk(id, ln);
        if ((id & 63) === 0 && late()) return false;
      }
      this.next = 0;
      this.phase++;
    }
    if (this.phase === 2) {
      this.crossings = groupHits(this.hits, lines);
      this.cells.clear();
      this.phase++;
    }
    return true;
  }

  private walk(id: number, ln: RoadLine): void {
    const p = ln.pts;
    let s = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [ax, az, bx, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) continue;
      const [i0, i1] = [Math.floor(Math.min(ax, bx) / CELL_M), Math.floor(Math.max(ax, bx) / CELL_M)];
      const [j0, j1] = [Math.floor(Math.min(az, bz) / CELL_M), Math.floor(Math.max(az, bz) / CELL_M)];
      if (this.phase === 0) {
        const n = this.segs.length / 6;
        this.segs.push(id, ax, az, bx, bz, s);
        for (let a = i0; a <= i1; a++) {
          for (let b = j0; b <= j1; b++) {
            const list = this.cells.get(key(a, b));
            if (list) list.push(n);
            else this.cells.set(key(a, b), [n]);
          }
        }
      } else {
        const seen = new Set<number>();
        for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) for (const n of this.cells.get(key(a, b)) ?? []) seen.add(n);
        for (const n of seen) this.meet(id, i, p.length, ax, az, (bx - ax) / len, (bz - az) / len, len, s, n * 6);
      }
      s += len;
    }
  }

  private meet(id: number, i: number, size: number, ax: number, az: number, dx: number, dz: number, len: number, s: number, o: number): void {
    const q = this.segs;
    const [ex, ez] = [q[o + 3] - q[o + 1], q[o + 4] - q[o + 2]];
    const el = Math.hypot(ex, ez);
    const [rx, rz] = [ex / el, ez / el];
    const sin = dx * rz - dz * rx;
    if (Math.abs(sin) < SIN_MIN) return;
    const [wx, wz] = [q[o + 1] - ax, q[o + 2] - az];
    const f = (wx * rz - wz * rx) / sin;
    const g = (wx * dz - wz * dx) / sin;
    if (f < -TOUCH_M || f > len + TOUCH_M || g < -TOUCH_M || g > el + TOUCH_M) return;
    const end = (i === 0 && f < 1) || (i + 4 >= size && f > len - 1);
    this.hits.push({ x: ax + dx * f, z: az + dz * f, road: id, s: s + Math.max(0, Math.min(len, f)), dx, dz, end, rail: q[o], rs: q[o + 5] + Math.max(0, Math.min(el, g)), rx, rz });
  }
}

/** 同一條路上相鄰的交點併成一處 */
function groupHits(hits: readonly Hit[], lines: readonly RoadLine[]): Crossing[] {
  const root = hits.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  const order = hits.map((_, i) => i).sort((a, b) => hits[a].x - hits[b].x);
  for (let a = 0; a < order.length; a++) {
    const p = hits[order[a]];
    for (let b = a + 1; b < order.length; b++) {
      const q = hits[order[b]];
      const [ex, ez] = [q.x - p.x, q.z - p.z];
      if (ex > LINK_M) break;
      if (Math.abs(ez) > LINK_M || Math.abs(p.dx * q.dx + p.dz * q.dz) < 0.9) continue;
      // 分隔道路的兩個方向各自成為一處
      if (p.road !== q.road && (Math.abs(ex * p.dz - ez * p.dx) > SIDE_M || !(p.end || q.end))) continue;
      root[find(order[a])] = find(order[b]);
    }
  }
  const groups = new Map<number, Hit[]>();
  hits.forEach((h, i) => {
    const r = find(i);
    const list = groups.get(r);
    if (list) list.push(h);
    else groups.set(r, [h]);
  });
  const out: Crossing[] = [];
  for (const g of groups.values()) {
    const c = crossingOf(g, lines);
    if (c) out.push(c);
  }
  return out;
}

/** 路在平交道處的方向：前後各 CHORD_M 的弦，資料點恰在鐵路旁轉折時不會偏向一側 */
function chord(p: ArrayLike<number>, h: Hit): [number, number] {
  const at = (s: number): [number, number] => {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [ex, ez] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
      const l = Math.hypot(ex, ez);
      if (s <= l || i + 5 >= p.length) {
        const f = l > 0 ? Math.max(0, Math.min(1, s / l)) : 0;
        return [p[i] + ex * f, p[i + 1] + ez * f];
      }
      s -= l;
    }
    return [p[0], p[1]];
  };
  const [a, b] = [at(Math.max(0, h.s - CHORD_M)), at(h.s + CHORD_M)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return l > 1 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [h.dx, h.dz];
}

function crossingOf(hits: readonly Hit[], lines: readonly RoadLine[]): Crossing | null {
  const roads = [...new Set(hits.map((h) => h.road))];
  // 路只到鐵路旁為止：不是平交道
  if (roads.length === 1 && hits.every((h) => h.end)) return null;
  const main = hits.reduce((a, b) => (KIND_STYLE[lines[b.road].kind].widthM > KIND_STYLE[lines[a.road].kind].widthM ? b : a));
  const ln = lines[main.road];
  const [dx, dz] = chord(ln.pts, main);
  // 分隔道路的左緣較近：路面中心往右偏
  const right = KIND_STYLE[ln.kind].widthM / 2;
  const left = leftHalf(ln, main.s, right);
  const [shift, half] = [(right - left) / 2, (right + left) / 2];
  const oneWay = isOneWay(ln);
  // 各股軌道：雙線的線展開為兩股
  const raw: Array<{ u: number; h: Hit }> = [];
  for (const h of hits) {
    const at = (h.x - main.x) * dx + (h.z - main.z) * dz;
    const { offset } = RAIL_BED[lines[h.rail].kind];
    const sin = dx * h.rz - dz * h.rx;
    // 路面中心偏離資料線時，斜交的軌道位置跟著改變
    const slide = (shift * (dx * h.rx + dz * h.rz)) / sin;
    for (const o of offset ? [-offset, offset] : [0]) raw.push({ u: at + slide + o / sin, h });
  }
  raw.sort((a, b) => a.u - b.u);
  const kept = raw.filter((r, i) => i === 0 || r.u - raw[i - 1].u > 1.2);
  if (kept.length > TRACKS_MAX || kept[kept.length - 1].u - kept[0].u > SPAN_MAX_M) return null;
  const mid = (kept[0].u + kept[kept.length - 1].u) / 2;
  const tracks = kept.map(({ u, h }): CrossingTrack => ({ u: u - mid, rx: h.rx, rz: h.rz, gauge: RAIL_BED[lines[h.rail].kind].gauge, line: h.rail, s: h.rs }));
  // 路緣處的軌道位置
  const reach = (t: CrossingTrack): number => Math.abs((half * (dx * t.rx + dz * t.rz)) / (dx * t.rz - dz * t.rx));
  const seen = new Set<number>();
  const c = {
    x: main.x + dx * mid - dz * shift,
    z: main.z + dz * mid + dx * shift,
    dx,
    dz,
    half,
    shift,
    kind: ln.kind,
    oneWay,
    tracks,
    roads: hits.flatMap((h) => {
      if (seen.has(h.road)) return [];
      seen.add(h.road);
      return [{ line: h.road, s: h.s, u: (h.x - main.x) * dx + (h.z - main.z) * dz - mid, ahead: h.dx * dx + h.dz * dz > 0 }];
    }),
    from: Math.min(...tracks.map((t) => t.u - reach(t))),
    to: Math.max(...tracks.map((t) => t.u + reach(t))),
    slant: 1 / Math.min(...tracks.map((t) => Math.abs(dx * t.rz - dz * t.rx))),
    guarded: hits.some((h) => !isLight(lines[h.rail].kind)),
    wired: hits.some((h) => RAIL_BED[lines[h.rail].kind].wired),
  };
  return { ...c, approaches: approachesOf(c, lines) };
}

/** 沿路離平交道中心 u 處的路面中心；線在此斷開時接到另一條，再遠則由端點延伸。inside 為 false 表示超出資料線 */
export function spotAt(c: Pick<Crossing, 'x' | 'z' | 'dx' | 'dz' | 'shift' | 'roads'>, lines: readonly RoadLine[], u: number): Spot & { inside: boolean } {
  let best: (Spot & { inside: boolean }) | null = null;
  let miss = Infinity;
  for (const r of c.roads) {
    const p = lines[r.line].pts;
    const f = r.ahead ? 1 : -1;
    let s = r.s + (u - r.u) * f;
    let over = Math.max(0, -s);
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [ex, ez] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
      const l = Math.hypot(ex, ez);
      if (l < 1e-3) continue;
      const last = i + 5 >= p.length;
      if (s > l && !last) {
        s -= l;
        continue;
      }
      over = Math.max(over, s - l);
      if (over < miss) {
        miss = over;
        const [dx, dz] = [(ex / l) * f, (ez / l) * f];
        best = { x: p[i] + (ex * s) / l - dz * c.shift, z: p[i + 1] + (ez * s) / l + dx * c.shift, dx, dz, inside: over <= 0 };
      }
      break;
    }
  }
  return best ?? { x: c.x + c.dx * u, z: c.z + c.dz * u, dx: c.dx, dz: c.dz, inside: false };
}

function approachesOf(c: Omit<Crossing, 'approaches'>, lines: readonly RoadLine[]): Approach[] {
  const out: Approach[] = [];
  for (const dir of c.oneWay ? ([1] as const) : ([1, -1] as const)) {
    const at = (m: number): number => (dir > 0 ? c.from : c.to) - dir * m * c.slant;
    out.push({ dir, stop: at(STOP_M), painted: true, line: spotAt(c, lines, at(STOP_M)), gate: spotAt(c, lines, at(GATE_M)), post: spotAt(c, lines, at(POST_M)) });
  }
  return out;
}

/** 路口與平交道相鄰時，號誌桿離最外側軌道中心的垂直距離（m） */
const SIGNAL_M = 5.6;
/** 路口停止線與軌道之間至少要停得下一輛車（m） */
const ROOM_M = 9;
/** 路口範圍：最外側的標線起點再加上這段距離（m） */
const INSIDE_M = 3;

/**
 * 路口緊鄰平交道：標線與號誌桿不可落在軌道上。號誌桿移到平交道外側，
 * 紅燈時車輛改停在平交道的停止線前，不會停在軌道上。
 */
export function clearSignals(crossings: readonly Crossing[], junctions: readonly SignalJunction[], lines: readonly RoadLine[]): void {
  const at = new Map<number, Array<{ c: Crossing; r: CrossingRoad }>>();
  for (const c of crossings) {
    for (const r of c.roads) {
      const list = at.get(r.line);
      if (list) list.push({ c, r });
      else at.set(r.line, [{ c, r }]);
    }
  }
  if (!at.size) return;
  for (const j of junctions) {
    const reach = Math.max(0, ...j.arms.map((a) => a.base)) + INSIDE_M;
    for (const c of crossings) if (!c.guarded && Math.hypot(c.x - j.x, c.z - j.z) < reach) for (const p of c.approaches) p.painted = false;
    for (const a of j.arms) {
      for (const { c, r } of at.get(a.line) ?? []) {
        const total = lengthOf(lines[a.line].pts);
        const node = a.atEnd ? total - r.s : r.s;
        // 由路口往外看，平交道近側與遠側的軌道
        const out = a.atEnd !== r.ahead ? 1 : -1;
        const [near, far] = out > 0 ? [c.from - r.u, c.to - r.u] : [r.u - c.to, r.u - c.from];
        if (node + near - 2 > a.base + marksLength(a.marks) + ROOM_M || node + far < a.base) continue;
        a.marks = MARKS.none;
        a.base = Math.max(a.base, node + far + STOP_M * c.slant - ZEBRA_FROM_M);
      }
    }
    for (const p of j.posts) {
      for (const { c, r } of at.get(p.line) ?? []) {
        const f = r.ahead ? 1 : -1;
        const u = r.u + (p.s - r.s) * f;
        const room = SIGNAL_M * c.slant;
        if (u < c.from - room || u > c.to + room) continue;
        // 往離開路口的一側移
        const away = (spotAt(c, lines, u + 1).x - spotAt(c, lines, u).x) * (p.x - j.x) + (spotAt(c, lines, u + 1).z - spotAt(c, lines, u).z) * (p.z - j.z) > 0;
        const to = away ? c.to + room : c.from - room;
        const [a, b] = [spotAt(c, lines, u), spotAt(c, lines, to)];
        p.x += b.x - a.x;
        p.z += b.z - a.z;
        p.s = Math.max(0, Math.min(lengthOf(lines[p.line].pts), r.s + (to - r.u) * f));
      }
    }
  }
}

function lengthOf(p: ArrayLike<number>): number {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
}
