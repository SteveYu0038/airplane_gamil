import { canNarrow } from './roadBench';
import { KIND_STYLE, RoadKind, isRailway, type RoadLine } from './roadTiles';

/**
 * 道路節點的銜接：路口與匝道匯入處的標線、轉折處的端面、繪製順序（純函式，可單元測試）。
 *
 * 道路資料在每個節點切斷。相接的兩條線各自以垂直於自己走向的端面結束時，轉折處會留下楔形缺口，
 * 因此兩者改用同一個端面方向（寫入 RoadLine.joint）。資料簡化後有些相接的端點相隔 1～5 m（全島約 2,300 處，
 * 多在橋頭），先把它們接起來。
 *
 * 三條以上的道路在節點相接時，各自把標線畫到底會互相交錯，因此每個節點先找出
 * 走向最直的一對作為主線，其餘是匯入的支線；支線的邊線與車道線從節點往外，落在其他路面內的部分不畫，
 * 主線的邊線在支線開口處也不畫。結果以「離兩端各幾公尺內不畫」表示，每條線只有 6 個數字。
 *
 * 繪製順序：平面道路先於橋面、支線先於主線，主線的車道線才不會被支線的路面蓋住。
 */

/** 每條線的數字順序：起點側左、中、右，終點側左、中、右（m，0～255）。左＝帶狀網格 u < 0 的一側 */
export const TRIMS = 6;
const MAX_TRIM_M = 250;
const STEP_M = 2;
/** 相隔不超過這個距離、走向相接的兩個斷頭視為同一點 */
const WELD_M = 5;
/** 主線兩段的夾角上限（cos；約 40 度） */
const THROUGH_COS = -0.766;
/** 路面邊線在半寬的 0.88 處，與材質一致 */
const EDGE_U = 0.88;

export interface JunctionPlan {
  /** 繪製順序（線的編號） */
  order: Uint32Array;
  trims: Uint8Array;
  /** 接在橋梁兩端的平面道路（線的編號）：橋上的護欄要避開這些路面 */
  approaches: number[];
}

interface Arm {
  line: number;
  /** 節點在這條線的終點 */
  atEnd: boolean;
  /** 由節點往外的方向 */
  dx: number;
  dz: number;
}
interface Node {
  /** 有標線的道路 */
  arms: Arm[];
  /** 巷道、鐵路（只處理端面銜接） */
  lanes: Arm[];
  rails: Arm[];
  /** 主線的兩條；三條以上才有，undefined＝尚未計算 */
  through?: [Arm, Arm] | null;
}
/** 由節點往外的路線展開成線段（跨越資料的切點），s 為離節點的距離 */
interface Seg {
  line: number;
  atEnd: boolean;
  /** 這條線的起算位置 */
  from: number;
  s: number;
  len: number;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  half: number;
}

/** 有標線的道路（國道～鄉道）；巷道與鐵路不參與 */
export const hasMarks = (kind: number): boolean => kind >= RoadKind.motorway && kind <= RoadKind.tertiary;

const isLane = (kind: number): boolean => kind === RoadKind.residential || kind === RoadKind.minor;

const halfOf = (l: RoadLine): number => (KIND_STYLE[l.kind]?.widthM ?? 4) * 0.5;

/** 由節點往外約 12 m 處的方向；太近會受短線段影響 */
function heading(l: RoadLine, atEnd: boolean): [number, number] {
  const p = l.pts;
  const n = p.length / 2;
  const at = (i: number) => (atEnd ? n - 1 - i : i) * 2;
  let dx = 0;
  let dz = 0;
  for (let i = 1; i < n; i++) {
    dx = p[at(i)] - p[at(0)];
    dz = p[at(i) + 1] - p[at(0) + 1];
    if (Math.hypot(dx, dz) >= 12) break;
  }
  const len = Math.hypot(dx, dz) || 1;
  return [dx / len, dz / len];
}

/** (x, z) 是否在路面內；只看離節點 reach 公尺內的部分 */
function onSurface(path: readonly Seg[], x: number, z: number, reach: number): boolean {
  for (let i = 0; i < path.length; i++) {
    const g = path[i];
    if (g.s > reach) return false;
    const f = (x - g.ax) * g.dx + (z - g.az) * g.dz;
    // 路面在節點處是平的端面，不向外延伸
    if (f < 0 && i === 0) continue;
    const c = Math.max(0, Math.min(g.len, f));
    if (Math.hypot(x - g.ax - g.dx * c, z - g.az - g.dz * c) < g.half) return true;
  }
  return false;
}

/** (x, z) 到路線中心線的距離（m） */
function gapTo(path: readonly Seg[], x: number, z: number): number {
  let best = Infinity;
  for (const g of path) {
    const c = Math.max(0, Math.min(g.len, (x - g.ax) * g.dx + (z - g.az) * g.dz));
    best = Math.min(best, Math.hypot(x - g.ax - g.dx * c, z - g.az - g.dz * c));
  }
  return best;
}

/** 節點處第一段的方向（由節點往外） */
function firstDir(l: RoadLine, atEnd: boolean): [number, number] {
  const p = l.pts;
  const n = p.length / 2;
  const at = (i: number) => (atEnd ? n - 1 - i : i) * 2;
  for (let i = 1; i < n; i++) {
    const dx = p[at(i)] - p[at(0)];
    const dz = p[at(i) + 1] - p[at(0) + 1];
    const len = Math.hypot(dx, dz);
    if (len > 1e-3) return [dx / len, dz / len];
  }
  return [1, 0];
}

/** 夾角的餘弦超過此值視為同一走向；斜交時路口範圍的放大上限 */
const PAD_COS = 0.9;
const PAD_SIN = 0.5;

/** 分幀計算一個分塊的節點銜接：step() 每次處理到時限為止，完成後取 plan */
export class JunctionPlanner {
  plan: JunctionPlan | null = null;
  private readonly nodes: Node[] = [];
  private readonly trims: Uint8Array;
  /** 在任一端為支線 */
  private readonly joins: Uint8Array;
  /** 每條線兩端的節點編號（−1＝沒有） */
  private readonly nodeOf: Int32Array;
  private readonly index = new Map<number, number>();
  private readonly approaches = new Set<number>();
  /** 只有一條線的節點（斷頭）與其 8 m 格索引 */
  private readonly loose: number[] = [];
  private readonly looseGrid = new Map<number, number[]>();
  private weldNext = 0;
  private next = 0;
  private scan = 0;

  constructor(private readonly lines: readonly RoadLine[]) {
    this.trims = new Uint8Array(lines.length * TRIMS);
    this.joins = new Uint8Array(lines.length);
    this.nodeOf = new Int32Array(lines.length * 2).fill(-1);
  }

  /** 全部完成回傳 true；late() 為 true 時先停下 */
  step(late: () => boolean): boolean {
    if (this.plan) return true;
    while (this.scan < this.lines.length) {
      this.addEnds(this.scan++);
      if ((this.scan & 127) === 0 && late()) return false;
      if (this.scan === this.lines.length) this.findLoose();
    }
    while (this.weldNext < this.loose.length) {
      this.weld(this.loose[this.weldNext++]);
      if ((this.weldNext & 127) === 0 && late()) return false;
    }
    while (this.next < this.nodes.length) {
      const node = this.nodes[this.next++];
      this.join(node);
      if (node.arms.length > 2) this.solve(node);
      if ((node.arms.length > 2 || (this.next & 63) === 0) && late()) return false;
    }
    const rank = (l: RoadLine, i: number) => (l.bridge ? 2 : 0) + (this.joins[i] ? 0 : 1);
    const order = new Uint32Array(this.lines.length);
    let n = 0;
    for (let r = 0; r < 4; r++) this.lines.forEach((l, i) => rank(l, i) === r && (order[n++] = i));
    this.plan = { order, trims: this.trims, approaches: [...this.approaches] };
    return true;
  }

  private addEnds(i: number): void {
    const l = this.lines[i];
    const group = hasMarks(l.kind) ? 'arms' : isLane(l.kind) ? 'lanes' : isRailway(l.kind) ? 'rails' : null;
    if (!group || l.pts.length < 4) return;
    for (const atEnd of [false, true]) {
      const o = atEnd ? l.pts.length - 2 : 0;
      // 座標為 0.5 m 的整數倍，可精確比對
      const key = Math.round(l.pts[o] * 2) * 4194304 + Math.round(l.pts[o + 1] * 2);
      const [dx, dz] = heading(l, atEnd);
      let id = this.index.get(key);
      if (id === undefined) {
        id = this.nodes.length;
        this.index.set(key, id);
        this.nodes.push({ arms: [], lanes: [], rails: [] });
      }
      this.nodes[id][group].push({ line: i, atEnd, dx, dz });
      this.nodeOf[i * 2 + (atEnd ? 1 : 0)] = id;
    }
  }

  private endOf(node: Node): { arm: Arm; rail: boolean; x: number; z: number } {
    const rail = node.rails.length > 0;
    const arm = (rail ? node.rails : node.arms.length ? node.arms : node.lanes)[0];
    const p = this.lines[arm.line].pts;
    const o = arm.atEnd ? p.length - 2 : 0;
    return { arm, rail, x: p[o], z: p[o + 1] };
  }

  private static cell(x: number, z: number): number {
    return Math.floor(x / 8) * 1048576 + Math.floor(z / 8);
  }

  private findLoose(): void {
    this.nodes.forEach((n, i) => {
      if (n.arms.length + n.lanes.length + n.rails.length !== 1) return;
      this.loose.push(i);
      const { x, z } = this.endOf(n);
      const k = JunctionPlanner.cell(x, z);
      const list = this.looseGrid.get(k);
      if (list) list.push(i);
      else this.looseGrid.set(k, [i]);
    });
  }

  /** 把相隔很近、走向相接的另一個斷頭併入這個節點；橋的端點不動，兩邊同類時取中點 */
  private weld(id: number): void {
    const node = this.nodes[id];
    if (node.arms.length + node.lanes.length + node.rails.length !== 1) return;
    const a = this.endOf(node);
    let best = -1;
    let near = WELD_M;
    for (let gx = -1; gx <= 1; gx++) {
      for (let gz = -1; gz <= 1; gz++) {
        for (const j of this.looseGrid.get(JunctionPlanner.cell(a.x + gx * 8, a.z + gz * 8)) ?? []) {
          const other = this.nodes[j];
          if (j === id || other.arms.length + other.lanes.length + other.rails.length !== 1) continue;
          const b = this.endOf(other);
          const gap = Math.hypot(b.x - a.x, b.z - a.z);
          if (b.rail !== a.rail || b.arm.line === a.arm.line || gap >= near || a.arm.dx * b.arm.dx + a.arm.dz * b.arm.dz > -0.5) continue;
          near = gap;
          best = j;
        }
      }
    }
    if (best < 0) return;
    const other = this.nodes[best];
    const b = this.endOf(other);
    const [ba, bb] = [this.lines[a.arm.line].bridge, this.lines[b.arm.line].bridge];
    const f = ba === bb ? 0.5 : ba ? 0 : 1;
    for (const { arm } of [a, b]) this.lines[arm.line].pts.set([a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f], arm.atEnd ? this.lines[arm.line].pts.length - 2 : 0);
    for (const g of ['arms', 'lanes', 'rails'] as const) node[g].push(...other[g].splice(0));
    this.nodeOf[b.arm.line * 2 + (b.arm.atEnd ? 1 : 0)] = id;
  }

  /** 節點兩側接續的線共用端面方向；橋梁兩端的平面道路另外記下 */
  private join(node: Node): void {
    const { arms, lanes, rails } = node;
    const every = [...arms, ...lanes, ...rails];
    const half = Math.max(0, ...every.map((a) => halfOf(this.lines[a.line])));
    for (const a of every) (this.lines[a.line].nodeHalf ??= [0, 0])[a.atEnd ? 1 : 0] = half;
    const wide = every.some((a) => this.lines[a.line].bridge) || !every.some((a) => halfOf(this.lines[a.line]) === half && canNarrow(this.lines[a.line].kind));
    if (wide) for (const a of every) this.lines[a.line].nodeWide = (this.lines[a.line].nodeWide ?? 0) | (a.atEnd ? 2 : 1);
    if (arms.length + lanes.length > 2) this.pads([...arms, ...lanes]);
    if (every.length === 1) this.lines[every[0].line].open = (this.lines[every[0].line].open ?? 0) | (every[0].atEnd ? 2 : 1);
    const road = arms.length + lanes.length;
    // 道路等級在此改變時（一條有標線、一條巷道）視為同一條路
    const pairs = [road === 2 ? [...arms, ...lanes] : arms.length > 1 ? this.throughOf(node) : null, road > 2 && lanes.length > 1 ? this.straightest(lanes) : null, rails.length > 1 ? this.straightest(rails) : null];
    for (const pair of pairs) if (pair) this.miter(pair[0], pair[1]);
    const all = [...arms, ...lanes];
    if (all.some((a) => this.lines[a.line].bridge)) for (const a of all) if (!this.lines[a.line].bridge) this.approaches.add(a.line);
  }

  /** 三條以上的路相接：每條路在其他方向的路面範圍內與節點同高 */
  private pads(every: readonly Arm[]): void {
    for (const a of every) {
      let pad = 0;
      for (const b of every) {
        const cos = a.dx * b.dx + a.dz * b.dz;
        const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
        // 延續的同一條路與順著匯入的匝道不算（後者由 roadMerge.ts 處理）
        if (b === a || Math.abs(cos) > PAD_COS) continue;
        pad = Math.max(pad, halfOf(this.lines[b.line]) / Math.max(PAD_SIN, sin));
      }
      if (pad > 0) (this.lines[a.line].nodePad ??= [0, 0])[a.atEnd ? 1 : 0] = pad;
    }
  }

  private miter(a: Arm, b: Arm): void {
    const [ax, az] = firstDir(this.lines[a.line], a.atEnd);
    const [bx, bz] = firstDir(this.lines[b.line], b.atEnd);
    // 夾角小於約 107 度的急彎維持各自的端面，避免斜接尖角
    if (ax * bx + az * bz > -0.3) return;
    const len = Math.hypot(ax - bx, az - bz);
    const [tx, tz] = [(ax - bx) / len, (az - bz) / len];
    for (const [arm, sign] of [[a, 1], [b, -1]] as const) {
      const l = this.lines[arm.line];
      // 存成沿線前進的方向：起點為往外，終點為往內的反向
      const f = arm.atEnd ? -sign : sign;
      l.joint ??= new Float32Array(4);
      l.joint.set([tx * f, tz * f], arm.atEnd ? 2 : 0);
    }
  }

  /** 主線（只有兩條時就是這兩條） */
  private throughOf(node: Node): [Arm, Arm] | null {
    if (node.through === undefined) node.through = this.straightest(node.arms);
    return node.through;
  }

  /** 夾角最接近 180 度的一對；道路等級高、等級相同者優先 */
  private straightest(arms: Arm[]): [Arm, Arm] | null {
    let through: [Arm, Arm] | null = null;
    let best = Infinity;
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const [a, b] = [arms[i], arms[j]];
        const cos = a.dx * b.dx + a.dz * b.dz;
        if (cos > THROUGH_COS) continue;
        const [ka, kb] = [this.lines[a.line].kind, this.lines[b.line].kind];
        const score = Math.max(ka, kb) + (ka === kb ? 0 : 0.5) + (1 + cos) * 2;
        if (score < best) {
          best = score;
          through = [a, b];
        }
      }
    }
    return through;
  }

  /** 沿路線走過節點後接續的線：兩條相接時取另一條，三條以上只沿主線前進 */
  onward(line: number, atEnd: boolean): Arm | null {
    const id = this.nodeOf[line * 2 + (atEnd ? 1 : 0)];
    if (id < 0) return null;
    const node = this.nodes[id];
    const pair = node.arms.length === 2 ? node.arms : node.arms.length > 2 ? this.throughOf(node) : null;
    if (!pair) return null;
    const is = (a: Arm) => a.line === line && a.atEnd === atEnd;
    return is(pair[0]) ? pair[1] : is(pair[1]) ? pair[0] : null;
  }

  private pathOf(arm: Arm, reach: number): Seg[] {
    const out: Seg[] = [];
    let s = 0;
    let at: Arm | null = arm;
    for (let hop = 0; at && s < reach && hop < 16; hop++) {
      const l = this.lines[at.line];
      const p = l.pts;
      const n = p.length / 2;
      const from = s;
      for (let i = 1; i < n && s < reach; i++) {
        const u = (at.atEnd ? n - i : i - 1) * 2;
        const v = (at.atEnd ? n - 1 - i : i) * 2;
        const len = Math.hypot(p[v] - p[u], p[v + 1] - p[u + 1]);
        if (len < 1e-3) continue;
        out.push({ line: at.line, atEnd: at.atEnd, from, s, len, ax: p[u], az: p[u + 1], dx: (p[v] - p[u]) / len, dz: (p[v + 1] - p[u + 1]) / len, half: halfOf(l) });
        s += len;
      }
      at = this.onward(at.line, !at.atEnd);
      if (at?.line === arm.line) break;
    }
    return out;
  }

  private solve(node: Node): void {
    const through = this.throughOf(node);
    // 多數是平面路口，三十公尺內就分開；小角度匯入時才展開完整長度
    const near = node.arms.map((a) => this.pathOf(a, 40));
    let far: Seg[][] | null = null;
    node.arms.forEach((a, i) => {
      const partner = through && (a === through[0] ? through[1] : a === through[1] ? through[0] : null);
      const others = node.arms.map((_, k) => k).filter((k) => k !== i && node.arms[k] !== partner);
      // 主線只在支線岔出的那一側開口：另一側的邊線在節點附近也會被支線的路面碰到，但應該連續
      const left = (k: number) => a.dx * node.arms[k].dz - a.dz * node.arms[k].dx > 0;
      const sides = partner ? [others.filter(left), [], others.filter((k) => !left(k))] : [others, others, others];
      if (this.trim(near[i], sides.map((o) => o.map((k) => near[k])), partner !== null, 24)) return;
      far ??= node.arms.map((b) => this.pathOf(b, MAX_TRIM_M + 40));
      this.trim(far[i], sides.map((o) => o.map((k) => far![k])), partner !== null, MAX_TRIM_M);
    });
  }

  /**
   * 由節點沿路線往外走，標線落在 others（左、中、右各自的對象）路面內的部分不畫；主線的車道線照畫。
   * 走到 limit 仍未離開時回傳 false（limit 為上限時照樣寫入）。
   */
  private trim(path: readonly Seg[], others: ReadonlyArray<ReadonlyArray<readonly Seg[]>>, isThrough: boolean, limit: number): boolean {
    const open = others.map((o) => o.length > 0);
    const len = [0, 0, 0];
    let s = 0;
    for (const g of path) {
      for (; s <= g.s + g.len && s < limit && (open[0] || open[1] || open[2]); s += STEP_M) {
        const x = g.ax + g.dx * (s - g.s);
        const z = g.az + g.dz * (s - g.s);
        for (let k = 0; k < 3; k++) {
          // k 為由節點往外看的左、中、右；帶狀網格的左側（u < 0）在前進方向的 (−dz, dx)，寫入時再換成線本身的左右
          if (!open[k]) continue;
          const off = (1 - k) * g.half * EDGE_U;
          const px = x - g.dz * off;
          const pz = z + g.dx * off;
          if (others[k].some((o) => onSurface(o, px, pz, s + 40))) len[k] = s + STEP_M;
          else if (s >= g.half) open[k] = false; // 節點附近的端面有缺角，超過半寬才算離開
        }
      }
    }
    if (s >= limit && (open[0] || open[1] || open[2])) {
      if (limit < MAX_TRIM_M) return false;
      // 一路重疊到上限：是距離很近的雙向分隔道路，不是匯入。到兩者拉開到固定間距為止
      const apart = this.settledAt(path, others.flat(), limit);
      for (let k = 0; k < 3; k++) if (open[k]) len[k] = Math.min(len[k], apart);
    }
    let last = -1;
    for (const g of path) {
      if (g.line === last) continue;
      last = g.line;
      const o = g.line * TRIMS + (g.atEnd ? 3 : 0);
      for (let k = 0; k < 3; k++) {
        const d = Math.min(255, Math.round(len[k] - g.from));
        if (d <= 0) continue;
        const at = o + (g.atEnd ? 2 - k : k);
        this.trims[at] = Math.max(this.trims[at], d);
        if (!isThrough) this.joins[g.line] = 1;
      }
    }
    return true;
  }

  /** 沿路線與最近的另一條路的中心距離，第一次達到終點處八成五的位置 */
  private settledAt(path: readonly Seg[], others: ReadonlyArray<readonly Seg[]>, limit: number): number {
    const gaps: number[] = [];
    let s = 0;
    for (const g of path) {
      for (; s <= g.s + g.len && s < limit; s += STEP_M * 4) {
        const x = g.ax + g.dx * (s - g.s);
        const z = g.az + g.dz * (s - g.s);
        gaps.push(Math.min(...others.map((o) => gapTo(o, x, z))));
      }
    }
    const end = gaps[gaps.length - 1] * 0.85;
    return Math.max(0, gaps.findIndex((d) => d >= end)) * STEP_M * 4;
  }
}
