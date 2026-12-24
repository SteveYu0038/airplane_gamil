import { isOneWay } from './carriageway';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

/**
 * 號誌化路口的規劃（純函式，可單元測試）。
 *
 * 資料只有「設有號誌的節點」（world/signals_v01.bin）。分隔道路的一個路口在資料裡是兩到四個節點，
 * 因此先把以短線相連的節點併成一個路口，再決定：
 * 1. 進出路口的每一條路（路臂）要在離節點多遠處畫行人穿越道、停止線與機慢車停等區：以離開其他路面的位置起算。
 * 2. 時相：走向相近的路臂同時放行，分成兩組；所有路口的週期相同，才能讓車流位置只由時間決定（signalFlow.ts）。
 * 3. 號誌桿的位置：每個進入方向在停止線旁的右側路緣，懸臂伸向車道上方。燈箱雙面：正面是近端號誌，
 *    背面是對向駕駛人的遠端左側號誌（規則要求至少一個燈面設在遠端左側）；沒有對向來車時另立一支。
 *
 * 週期、綠燈比例與標線尺寸為遊戲設定；依據見 docs/traffic-signals-r6p.md。
 */

/** 號誌週期（秒）；CYCLE_S 要是它的整數倍 */
export const SIGNAL_CYCLE_S = 90;
export const YELLOW_S = 3;
export const ALL_RED_S = 2;

/** 標線的組合：1＝只有行人穿越道、2＝加停止線、3＝再加機慢車停等區 */
export const MARKS = { none: 0, zebra: 1, stop: 2, box: 3 } as const;
/** 由離開路口的位置起算，沿路臂往外的尺寸（m）：路面在遊戲中取實際寬度的六到七成，標線同比例縮小 */
export const ZEBRA_FROM_M = 1.4;
export const ZEBRA_M = 2.6;
const ZEBRA_GAP_M = 1.3;
export const STOP_LINE_M = 0.35;
export const BOX_M = 3;
/** 第一條停止線的近側邊（m） */
export const STOP_FROM_M = ZEBRA_FROM_M + ZEBRA_M + ZEBRA_GAP_M;
/** 標線所佔的長度（m） */
export const marksLength = (marks: number): number =>
  marks === MARKS.box ? STOP_FROM_M + STOP_LINE_M * 2 + BOX_M : marks === MARKS.stop ? STOP_FROM_M + STOP_LINE_M : marks === MARKS.zebra ? ZEBRA_FROM_M + ZEBRA_M : 0;

/** 停止線離標線起算處的距離（m，近路段中央的一側）：汽車停在最外側的一條，機車停在最內側的一條 */
export const stopOffset = (marks: number, scooter: boolean): number => (marks === MARKS.box && !scooter ? marksLength(marks) : marks >= MARKS.stop ? STOP_FROM_M + STOP_LINE_M : ZEBRA_FROM_M);

export interface SignalArm {
  /** 標線所在的線，與路口在這條線的哪一端 */
  line: number;
  atEnd: boolean;
  /** 該端到「離開其他路面」的距離（m）：標線由此起算 */
  base: number;
  marks: number;
  /** 有車輛由此進入路口 */
  inbound: boolean;
  /** 有車輛由此離開路口 */
  outbound: boolean;
  /** 由路口往外的方向 */
  dx: number;
  dz: number;
  /** 綠燈起點與長度（秒，相對於週期） */
  greenAt: number;
  greenS: number;
}
/** 燈箱的燈面：正面朝 (armZ, −armX)、背面朝 (−armZ, armX) */
export const HEAD = { front: 1, back: 2 } as const;
/** 號誌桿：桿底位置、懸臂方向（單位向量）與長度 */
export interface SignalPost {
  x: number;
  z: number;
  armX: number;
  armZ: number;
  armM: number;
  /** HEAD 的組合 */
  heads: number;
  greenAt: number;
  greenS: number;
  /** 取路面高度用的線與位置 */
  line: number;
  s: number;
}
export interface SignalJunction {
  x: number;
  z: number;
  arms: SignalArm[];
  posts: SignalPost[];
}

/** 以短於此長度的線相連的節點屬於同一個路口（m） */
const LINK_M = 13;
/** 兩端都有號誌的節點可以隔得較遠（m）：分隔道路與分隔道路相交 */
const LINK_SIGNAL_M = 19;
/** 路口範圍的上限：離最初的節點多遠（m） */
const REACH_M = 32;
const HEADING_M = 12;
/** 離開其他路面的距離上限（m） */
const BASE_MAX_M = 22;
/** 同方向的路臂（分隔道路的兩個方向、匝道與主線）：路面重疊是常態，不列入計算 */
const SAME_COS = 0.88;
const STEP_M = 0.5;
/** 號誌桿離路緣（m） */
const CURB_M = 0.7;
const ARM_MAX_M = 5.2;

/** 可以設號誌的道路：快速道路～巷道 */
const signalized = (kind: number): boolean => kind >= RoadKind.trunk && kind <= RoadKind.minor;
/** 決定主線與綠燈比例的權重 */
const WEIGHT: Readonly<Record<number, number>> = { [RoadKind.trunk]: 1.6, [RoadKind.primary]: 1.4, [RoadKind.secondary]: 1.1, [RoadKind.tertiary]: 0.85, [RoadKind.residential]: 0.5, [RoadKind.minor]: 0.42 };

const nodeKey = (x: number, z: number): number => Math.round(x * 2) * 4194304 + Math.round(z * 2);
const halfOf = (ln: RoadLine): number => KIND_STYLE[ln.kind].widthM * 0.5;

interface End {
  line: number;
  atEnd: boolean;
}
interface Node {
  x: number;
  z: number;
  ends: End[];
  signal: boolean;
  /** 所屬路口；−1＝沒有 */
  group: number;
}
/** 路口附近的一段路面 */
interface Strip {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  len: number;
  half: number;
}

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** 由線的一端往內走 d 公尺的位置與方向（往內） */
function inward(p: ArrayLike<number>, atEnd: boolean, d: number): [number, number, number, number] {
  const n = p.length / 2;
  let left = d;
  let last: [number, number, number, number] = [p[0], p[1], 1, 0];
  for (let i = 1; i < n; i++) {
    const [u, v] = atEnd ? [n - i, n - 1 - i] : [i - 1, i];
    const [ax, az] = [p[u * 2], p[u * 2 + 1]];
    const [ex, ez] = [p[v * 2] - ax, p[v * 2 + 1] - az];
    const len = Math.hypot(ex, ez);
    if (len < 1e-3) continue;
    const f = Math.min(1, left / len);
    last = [ax + ex * f, az + ez * f, ex / len, ez / len];
    if (left <= len) return last;
    left -= len;
  }
  return last;
}

/** 由線的一端往內 reach 公尺以內的路面 */
function strips(ln: RoadLine, atEnd: boolean, reach: number): Strip[] {
  const p = ln.pts;
  const n = p.length / 2;
  const out: Strip[] = [];
  let s = 0;
  for (let i = 1; i < n && s < reach; i++) {
    const [u, v] = atEnd ? [n - i, n - 1 - i] : [i - 1, i];
    const [ex, ez] = [p[v * 2] - p[u * 2], p[v * 2 + 1] - p[u * 2 + 1]];
    const len = Math.hypot(ex, ez);
    if (len < 1e-3) continue;
    out.push({ ax: p[u * 2], az: p[u * 2 + 1], dx: ex / len, dz: ez / len, len: Math.min(len, reach - s), half: halfOf(ln) });
    s += len;
  }
  return out;
}

const onStrip = (g: Strip, x: number, z: number, more = 0): boolean => {
  const f = (x - g.ax) * g.dx + (z - g.az) * g.dz;
  return f >= -more && f <= g.len + more && Math.abs((z - g.az) * g.dx - (x - g.ax) * g.dz) < g.half + more;
};

/** 平滑的亂數場 0～1：相鄰路口的時相接近，車隊可以連續通過數個路口 */
function drift(x: number, z: number): number {
  const at = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const [u, v] = [x / 1600, z / 1600];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const s = (f: number) => f * f * (3 - 2 * f);
  const [f, g] = [s(u - i), s(v - j)];
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  return mix(mix(at(i, j), at(i + 1, j), f), mix(at(i, j + 1), at(i + 1, j + 1), f), g);
}

/** 把號誌節點併成路口。signals 為節點的世界座標 x, z, … */
export class SignalPlanner {
  readonly junctions: SignalJunction[] = [];
  private readonly nodes: Node[] = [];
  private readonly index = new Map<number, number>();
  private readonly groups: number[][] = [];
  private scan = 0;
  private grown = false;
  private next = 0;

  constructor(
    private readonly lines: readonly RoadLine[],
    private readonly signals: ArrayLike<number>
  ) {}

  /** 分幀執行；late 回傳 true 時先停下。全部完成回傳 true */
  step(late: () => boolean): boolean {
    if (!this.signals.length) return true;
    while (this.scan < this.lines.length) {
      this.addEnds(this.scan++);
      if ((this.scan & 255) === 0 && late()) return false;
    }
    if (!this.grown) {
      this.grown = true;
      this.grow();
      if (late()) return false;
    }
    while (this.next < this.groups.length) {
      this.solve(this.groups[this.next++]);
      if (late()) return false;
    }
    return true;
  }

  private addEnds(i: number): void {
    const { kind, pts } = this.lines[i];
    if (!signalized(kind) || pts.length < 4) return;
    for (const atEnd of [false, true]) {
      const o = atEnd ? pts.length - 2 : 0;
      const key = nodeKey(pts[o], pts[o + 1]);
      let id = this.index.get(key);
      if (id === undefined) {
        id = this.nodes.length;
        this.index.set(key, id);
        this.nodes.push({ x: pts[o], z: pts[o + 1], ends: [], signal: false, group: -1 });
      }
      this.nodes[id].ends.push({ line: i, atEnd });
    }
  }

  private far(e: End): number {
    const { pts } = this.lines[e.line];
    const o = e.atEnd ? 0 : pts.length - 2;
    return this.index.get(nodeKey(pts[o], pts[o + 1])) ?? -1;
  }

  /** 由號誌節點沿短線往外擴張 */
  private grow(): void {
    const seeds: number[] = [];
    for (let i = 0; i < this.signals.length; i += 2) {
      const id = this.index.get(nodeKey(this.signals[i], this.signals[i + 1]));
      if (id === undefined || this.nodes[id].signal) continue;
      this.nodes[id].signal = true;
      seeds.push(id);
    }
    for (const seed of seeds) {
      if (this.nodes[seed].group >= 0) continue;
      const g = this.groups.length;
      const own = [seed];
      this.nodes[seed].group = g;
      for (let k = 0; k < own.length; k++) {
        for (const e of this.nodes[own[k]].ends) {
          const id = this.far(e);
          const to = this.nodes[id];
          if (!to || to.group >= 0 || to.ends.length < 2) continue;
          const len = lengthOf(this.lines[e.line].pts);
          if (len > (to.signal && this.nodes[own[k]].signal ? LINK_SIGNAL_M : LINK_M) || Math.hypot(to.x - this.nodes[seed].x, to.z - this.nodes[seed].z) > REACH_M) continue;
          to.group = g;
          own.push(id);
        }
      }
      this.groups.push(own);
    }
  }

  private solve(own: number[]): void {
    const { lines, nodes } = this;
    const group = nodes[own[0]].group;
    const arms: Array<SignalArm & { reach: number; x: number; z: number }> = [];
    const inner = new Set<number>();
    for (const id of own) {
      for (const e of nodes[id].ends) {
        const to = this.nodes[this.far(e)];
        const ln = lines[e.line];
        const total = lengthOf(ln.pts);
        if (to?.group === group && total <= REACH_M) {
          inner.add(e.line);
          continue;
        }
        const [hx, hz] = inward(ln.pts, e.atEnd, Math.min(HEADING_M, total));
        const l = Math.hypot(hx - nodes[id].x, hz - nodes[id].z) || 1;
        const oneWay = isOneWay(ln);
        // 線的另一端也是號誌路口時，各用一半
        const reach = to && to.group >= 0 ? total * 0.5 : total - 1;
        arms.push({ line: e.line, atEnd: e.atEnd, base: 0, marks: MARKS.none, inbound: !oneWay || e.atEnd, outbound: !oneWay || !e.atEnd, dx: (hx - nodes[id].x) / l, dz: (hz - nodes[id].z) / l, greenAt: 0, greenS: 0, reach, x: nodes[id].x, z: nodes[id].z });
      }
    }
    if (arms.length < 2) return;
    const cx = own.reduce((a, id) => a + nodes[id].x, 0) / own.length;
    const cz = own.reduce((a, id) => a + nodes[id].z, 0) / own.length;

    // 1. 離開其他路面的位置
    const surfaces = arms.map((a) => strips(lines[a.line], a.atEnd, 40));
    const inside = [...inner].map((i) => strips(lines[i], false, 60));
    const straight = (g: Strip[], a: SignalArm) => g.length > 0 && Math.abs(g[0].dx * a.dx + g[0].dz * a.dz) > SAME_COS;
    arms.forEach((a, i) => {
      const others = arms.flatMap((b, k) => (k === i || b.dx * a.dx + b.dz * a.dz > SAME_COS ? [] : surfaces[k])).concat(inside.filter((g) => !straight(g, a)).flat());
      const { pts } = lines[a.line];
      const half = halfOf(lines[a.line]);
      const limit = Math.min(BASE_MAX_M, a.reach);
      let out = 0;
      for (let s = 0; s <= limit; s += STEP_M) {
        const [x, z, dx, dz] = inward(pts, a.atEnd, s);
        if ([-0.95, -0.5, 0, 0.5, 0.95].some((u) => others.some((g) => onStrip(g, x - dz * half * u, z + dx * half * u)))) out = s + STEP_M;
      }
      a.base = out;
    });
    // 分隔道路兩個方向的穿越道對齊：取離路口中心較遠者
    const ahead = (a: (typeof arms)[number]) => (a.x - cx) * a.dx + (a.z - cz) * a.dz;
    const aligned = arms.map((a) => {
      const reach = Math.max(...arms.filter((b) => b.dx * a.dx + b.dz * a.dz > 0.94 && Math.hypot(b.x - a.x, b.z - a.z) < 24).map((b) => ahead(b) + b.base));
      return Math.min(Math.max(a.base, reach - ahead(a)), Math.max(a.base, BASE_MAX_M));
    });
    arms.forEach((a, i) => {
      const want = !a.inbound ? MARKS.zebra : lines[a.line].kind <= RoadKind.tertiary ? MARKS.box : MARKS.stop;
      for (const base of [aligned[i], a.base]) {
        for (let m = want; m > MARKS.none && a.marks === MARKS.none; m--) {
          if (base + marksLength(m) <= a.reach) {
            a.marks = m;
            a.base = base;
          }
        }
      }
    });

    // 2. 時相：權重最高、走向最直的一對為主線
    const weight = (a: SignalArm) => WEIGHT[lines[a.line].kind];
    let [axis, best] = [arms[0], -Infinity];
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const cos = arms[i].dx * arms[j].dx + arms[i].dz * arms[j].dz;
        const score = weight(arms[i]) + weight(arms[j]) - (cos < 0 ? (1 + cos) * 2 : 2);
        if (score > best) [axis, best] = [arms[i], score];
      }
    }
    const main = arms.map((a) => Math.abs(a.dx * axis.dx + a.dz * axis.dz) > 0.707);
    const top = (on: boolean) => Math.max(0.42, ...arms.filter((_, i) => main[i] === on).map(weight));
    const share = Math.max(0.36, Math.min(0.72, top(true) / (top(true) + top(false))));
    const lost = (YELLOW_S + ALL_RED_S) * 2;
    const long = Math.round((SIGNAL_CYCLE_S - lost) * share);
    const start = drift(cx, cz) * SIGNAL_CYCLE_S;
    arms.forEach((a, i) => {
      a.greenAt = (main[i] ? start : start + long + YELLOW_S + ALL_RED_S) % SIGNAL_CYCLE_S;
      a.greenS = main[i] ? long : SIGNAL_CYCLE_S - lost - long;
    });

    // 3. 號誌桿
    const every = surfaces.concat(inside);
    const covered = (x: number, z: number) => every.some((g) => g.some((q) => onStrip(q, x, z, 0.3)));
    const posts: SignalPost[] = [];
    const opposite = (a: SignalArm, ok: (b: SignalArm) => boolean) => arms.filter((b) => ok(b) && b.dx * a.dx + b.dz * a.dz < -0.7).sort((b, c) => b.dx * a.dx + b.dz * a.dz - c.dx * a.dx - c.dz * a.dz)[0];
    for (const a of arms) {
      if (!a.inbound || lines[a.line].kind > RoadKind.residential) continue;
      const light = { greenAt: a.greenAt, greenS: a.greenS };
      const facing = opposite(a, (b) => b.inbound);
      const near = this.beside(a, true, covered);
      if (near) posts.push({ ...near, heads: HEAD.front + (facing ? HEAD.back : 0), ...light });
      if (facing) continue;
      const exit = opposite(a, (b) => b.outbound);
      const far = exit ? this.beside(exit, false, covered) : this.beyond(a, covered);
      if (far) posts.push({ ...far, heads: HEAD.back, ...light });
    }
    const plain = arms.map(({ line, atEnd, base, marks, inbound, outbound, dx, dz, greenAt, greenS }) => ({ line, atEnd, base, marks, inbound, outbound, dx, dz, greenAt, greenS }));
    for (const a of plain) (lines[a.line].signals ??= [undefined, undefined])[a.atEnd ? 1 : 0] = a;
    this.junctions.push({ x: cx, z: cz, arms: plain, posts });
  }

  /**
   * 路臂旁的號誌桿：進入方向的右側路緣（inbound），或單向出口的左側路緣；兩者由路口往外看都在左側。
   * 被其他路面佔用時往外移。
   */
  private beside(b: SignalArm, inbound: boolean, covered: (x: number, z: number) => boolean): PostPlace | null {
    const ln = this.lines[b.line];
    const total = lengthOf(ln.pts);
    const half = halfOf(ln);
    for (let s = b.base + (inbound ? STOP_FROM_M - 0.6 : 0); s <= Math.min(total, b.base + 12); s += 1) {
      const [x, z, dx, dz] = inward(ln.pts, b.atEnd, s);
      const [px, pz] = [x + dz * (half + CURB_M), z - dx * (half + CURB_M)];
      if (covered(px, pz)) continue;
      return { x: px, z: pz, armX: -dz, armZ: dx, armM: Math.min(ARM_MAX_M, CURB_M + half * (isOneWay(ln) ? 1 : 0.7)), line: b.line, s: b.atEnd ? total - s : s };
    }
    return null;
  }

  /** 丁字路口：沿來車方向穿過路口，立在對面路緣偏左 */
  private beyond(a: SignalArm & { x: number; z: number }, covered: (x: number, z: number) => boolean): PostPlace | null {
    const total = lengthOf(this.lines[a.line].pts);
    const side = halfOf(this.lines[a.line]) * 0.8;
    for (let t = 1; t < 26; t += 0.5) {
      const [x, z] = [a.x - a.dx * t - a.dz * side, a.z - a.dz * t + a.dx * side];
      if (covered(x, z)) continue;
      return { x: x - a.dx * (CURB_M - 0.3), z: z - a.dz * (CURB_M - 0.3), armX: a.dz, armZ: -a.dx, armM: 2.2, line: a.line, s: a.atEnd ? total : 0 };
    }
    return null;
  }
}
type PostPlace = Omit<SignalPost, 'heads' | 'greenAt' | 'greenS'>;

/** 燈號：0 綠、1 黃、2 紅 */
export function signalState(greenAt: number, greenS: number, clock: number): 0 | 1 | 2 {
  const t = (((clock - greenAt) % SIGNAL_CYCLE_S) + SIGNAL_CYCLE_S) % SIGNAL_CYCLE_S;
  return t < greenS ? 0 : t < greenS + YELLOW_S ? 1 : 2;
}
