import type { WorldRect } from '../../sim/terrainData';
import { BESIDE_M, mergeLift, type MergeOther, type MergeStation, type RoadIndex } from './roadMerge';
import { KIND_STYLE, RoadKind, type RoadLine } from './roadTiles';

/**
 * 坡地道路的路基（純函式，可單元測試）。
 *
 * 道路直接貼在地形上時，山坡上的路面會跟著山坡傾斜。實際的山區道路是水平的：靠山側挖方、臨谷側填方並砌擋土牆。
 * 遊戲的地形不能挖，因此路面取「靠山側的地面高度」，臨谷側以擋土牆補到地面（roadWalls.ts）。
 * 縱向先平滑，路面不會隨地形格起伏；坡度太陡、牆會高得不合理的路段改為隧道。
 *
 * 相接的道路在節點必須同高：節點高度只由位置與該處最寬的路面決定（RoadLine.nodeHalf），兩條線各自計算也會相同。
 * 門檻值為遊戲設定（需驗證）。
 */

/** 地面坡度小於 FLAT 時路面照舊貼地，大於 LEVEL 時完全水平 */
const FLAT = 0.07;
const LEVEL = 0.13;
/** 沿線有任何一處的地形格（格邊的坡度）超過這個值才計算路基；格內最大坡度為格邊的 √2 倍，因此要低於 FLAT／√2 */
const STEEP = 0.049;
/**
 * 山區的省道、縣道與鄉道比平地窄（m）：地面坡度由 NARROW_FROM 到 NARROW_TO，路寬漸縮為下表。
 * 依據：交通部《公路路線設計規範》表 2.2.1，設計速率 50 km/h 以下每車道 3.00～3.50 m；地形受限處路肩最小 0.25 m。鄉道取稍窄的會車寬度（需驗證）。
 * 遊戲世界的水平距離縮為一半，山坡比實際陡，路面太寬會需要過高的擋土牆。
 */
const NARROW_M: Readonly<Record<number, number>> = { [RoadKind.primary]: 7, [RoadKind.secondary]: 6.4, [RoadKind.tertiary]: 5.5 };
const NARROW_FROM = 0.25;
const NARROW_TO = 0.6;
export const canNarrow = (kind: number): boolean => kind in NARROW_M;
/** 收窄後的路寬倍率 */
const narrowRatio = (kind: number): number => (NARROW_M[kind] ?? 1) / (canNarrow(kind) ? KIND_STYLE[kind].widthM : 1);
const RATIO_OF_HALF = new Map(Object.keys(NARROW_M).map((k) => [KIND_STYLE[+k].widthM * 0.5, narrowRatio(+k)]));
const steepness = (slope: number): number => ramp(NARROW_FROM, NARROW_TO, slope);
/** 路肩寬（m）：擋土牆頂面 */
export const SHOULDER_M = 0.8;
/** 縱向測站間距（m） */
const STATION_M = 8;
const SMOOTH_PASSES = 5;
/** 牆高超過 WALL_MAX_M 或橫坡超過 CLIFF 的路段改為隧道 */
const WALL_MAX_M = 14;
const CLIFF = 1.6;
/** 短於此長度的陡坡不挖隧道；兩座隧道之間短於 GAP 時併成一座（m） */
const TUNNEL_MIN_M = 28;
const TUNNEL_GAP_M = 44;
/** 兩端都是斷頭、夾在兩座隧道之間的短路段不露出地面（m） */
const STUB_M = 40;
/** 隧道口離節點的最短距離（m） */
const PORTAL_CLEAR_M = 12;
/** 升降量在測站前後的轉折超過此值時，路面在該處另設頂點（m） */
const BEND_M = 0.04;
/** 折線端點的容許誤差（m）：端點在節點上時，沿線距離有捨入誤差 */
const END_SLACK_M = 0.01;
/** 路口範圍外回到原縱斷面的距離（m），以及路口範圍最多佔這段距離的比例 */
const PAD_EASE_M = 48;
const PAD_SHARE = 0.35;
/** 平地道路每隔多遠查看旁邊是否有坡地道路（m） */
const BESIDE_STEP_M = 24;

export type Surface = (x: number, z: number) => number;

const ramp = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 沿線的路面高度：坡地道路的路基或橋面 */
export interface Grade {
  readonly total: number;
  level(s: number): number;
  /** 路面寬（m） */
  width(s: number): number;
  inTunnel(s: number): boolean;
}

export interface NodeLevel {
  y: number;
  /** 0＝平地（貼地）、1＝完全水平 */
  weight: number;
  /** 地面坡度 */
  slope: number;
  /** 可收窄的道路在此處收窄的程度：0＝原寬、1＝山區路寬 */
  narrow: number;
}

const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);

/** 節點的路面高度：周圍 half 公尺內最高的地面。wide 為 true 表示路面不收窄 */
export function nodeLevel(surface: Surface, x: number, z: number, half: number, wide: boolean): NodeLevel {
  const c = surface(x, z);
  if (half <= 0) return { y: c, weight: 0, slope: 0, narrow: 0 };
  const r = half + 0.4;
  let top = c;
  for (const [a, b] of RING) top = Math.max(top, surface(x + a * r, z + b * r));
  const slope = (top - c) / r;
  const weight = ramp(FLAT, LEVEL, slope);
  const narrow = wide ? 0 : steepness(slope);
  const width = 1 - (1 - (RATIO_OF_HALF.get(half) ?? 1)) * narrow;
  return { y: c + (top - c) * weight * width, weight, slope, narrow };
}

/** 可以做路基的道路與鐵路；橋梁、水面與機場道路除外 */
const benchable = (ln: RoadLine): boolean => !ln.bridge && !ln.airfield && ln.kind >= RoadKind.motorway && ln.kind < RoadKind.river;

/** 對一條路基的調整：平交道處路面要與軌面同高、擋土牆要斷開 */
export interface BenchAdjust {
  /** 升降的高度（m）：每一處為依沿線距離遞增的折線 [沿線距離, 高度差]，兩端為 0；在節點處中斷的一端除外 */
  raises: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  /** 不砌擋土牆的區間 */
  breaks: ReadonlyArray<readonly [number, number]>;
}
/** 依線查詢調整量；plain 為調整前的路基 */
export type BenchAdjuster = (ln: RoadLine, plain: (ln: RoadLine) => Pick<BenchProfile, 'edge'> | null) => BenchAdjust | null;

/** 一條道路的路基 */
export class BenchProfile implements Grade {
  /** 不鋪路的區間（隧道）：沿線距離 [起, 迄]；小於 0 或大於全長表示延續到節點之後 */
  readonly tunnels: Array<[number, number]> = [];
  /** 平交道處的調整 */
  adjust: BenchAdjust | null = null;
  /** 與相疊的道路同高的升降量（各測站，roadMerge.ts） */
  private lift: Float32Array | null = null;
  private settled = false;
  /** 兩端的路口範圍（m） */
  private readonly pad: readonly [number, number];
  private readonly step: number;
  private readonly y: Float32Array;
  /** 各測站的路寬倍率 */
  private readonly w: Float32Array | null = null;
  private readonly widthM: number;

  constructor(
    ln: RoadLine,
    surface: Surface,
    readonly total: number,
    private readonly a: NodeLevel,
    private readonly b: NodeLevel
  ) {
    const n = Math.max(1, Math.round(total / STATION_M));
    this.step = total / n;
    this.pad = [0, 1].map((k) => Math.min(ln.nodePad?.[k] ?? 0, Math.min(PAD_EASE_M, total / 2) * PAD_SHARE)) as [number, number];
    this.widthM = KIND_STYLE[ln.kind]?.widthM ?? 4;
    const half = this.widthM * 0.5 + 0.4;
    const mid = new Float32Array(n + 1);
    const need = new Float32Array(n + 1);
    const low = new Float32Array(n + 1);
    const cross = new Float32Array(n + 1);
    walk(ln.pts, this.step, n, (k, x, z, dx, dz) => {
      const [c, l, r] = [surface(x, z), surface(x - dz * half, z + dx * half), surface(x + dz * half, z - dx * half)];
      mid[k] = c;
      need[k] = Math.max(c, l, r);
      low[k] = Math.min(l, r);
      cross[k] = Math.abs(l - r) / (half * 2);
    });
    if (canNarrow(ln.kind)) {
      const ratio = narrowRatio(ln.kind);
      const w = Float32Array.from(cross, (v, k) => 1 - (1 - ratio) * (k === 0 ? a.narrow : k === n ? b.narrow : steepness(v)));
      smooth(w, 4);
      for (let k = 0; k <= n; k++) {
        need[k] = mid[k] + (need[k] - mid[k]) * w[k];
        low[k] = mid[k] + (low[k] - mid[k]) * w[k];
      }
      this.w = w;
    }
    // 1. 以兩端節點的連線為基準，平滑縱向的起伏
    const base = (k: number) => a.y + ((b.y - a.y) * k) / n;
    const t = Float32Array.from(need, (v, k) => (k === 0 || k === n ? 0 : v - base(k)));
    smooth(t, SMOOTH_PASSES);
    // 2. 再抬高到不被地面蓋住：先取鄰近最大值再平滑，抬高量才會漸變
    const lack = Float32Array.from(need, (v, k) => (k === 0 || k === n ? 0 : Math.max(0, v - base(k) - t[k])));
    const lift = Float32Array.from(lack, (_, k) => {
      let m = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(n, k + 2); j++) m = Math.max(m, lack[j]);
      return k === 0 || k === n ? 0 : m;
    });
    smooth(lift, 2);
    this.y = Float32Array.from(need, (v, k) => (k === 0 ? a.y : k === n ? b.y : Math.max(v, base(k) + t[k] + lift[k])));
    if (ln.open === 3 && total < STUB_M && ln.kind !== RoadKind.residential && ln.kind !== RoadKind.minor) this.tunnels.push([-1, total + 1]);
    else this.findTunnels(low, cross, n);
  }

  private at(v: Float32Array, s: number): number {
    const f = Math.max(0, Math.min(v.length - 1, s / this.step));
    const k = Math.min(v.length - 2, Math.floor(f));
    return v[k] + (v[k + 1] - v[k]) * (f - k);
  }

  /** 路口範圍內維持節點的高度，之後在 PAD_EASE_M 內回到原本的縱斷面：回傳對應的沿線距離 */
  private settle(s: number): number {
    const { total } = this;
    const long = Math.min(PAD_EASE_M, total / 2);
    const one = (d: number, pad: number): number => (d >= long || pad <= 0 ? d : Math.max(0, d - pad) * (long / (long - pad)));
    return s < total / 2 ? one(s, this.pad[0]) : total - one(total - s, this.pad[1]);
  }

  /** 路面海拔（m） */
  level(s: number): number {
    return this.at(this.y, this.settle(s)) + (this.lift ? this.at(this.lift, s) : 0) + this.raised(s);
  }

  /** 與相疊的道路取同一高度；id 為這條線在 index 的編號，other 為其他線調整前的高度 */
  merge(pts: ArrayLike<number>, id: number, index: RoadIndex, surface: Surface, other: MergeOther): void {
    if (this.settled) return;
    this.settled = true;
    const stations: MergeStation[] = [];
    walk(pts, this.step, this.y.length - 1, (k, x, z, dx, dz) => {
      const ground = surface(x, z);
      const y = this.plainEdge(k * this.step, ground);
      stations.push({ x, z, dx, dz, y, up: y > ground + 0.02 });
    });
    this.lift = mergeLift(id, index, stations, this.step, other);
  }

  /** 平交道引道的升降（m）；相鄰兩處重疊時取變化較大的一處 */
  raised(s: number): number {
    let out = 0;
    for (const p of this.adjust?.raises ?? []) {
      const last = p.length - 1;
      if (s < p[0][0] - END_SLACK_M || s > p[last][0] + END_SLACK_M) continue;
      let k = 1;
      while (k < last && p[k][0] < s) k++;
      const [[a, u], [b, v]] = [p[k - 1], p[k]];
      const e = u + (v - u) * Math.max(0, Math.min(1, (s - a) / (b - a || 1)));
      if (Math.abs(e) > Math.abs(out)) out = e;
    }
    return out;
  }

  /** 路面與牆要另外設測站的位置（沿線距離，未排序） */
  stops(): number[] {
    const out = this.adjust?.raises.flatMap((p) => p.map(([s]) => s)).filter((s) => s > 0 && s < this.total) ?? [];
    if (this.pad[0] > 0) out.push(this.pad[0]);
    if (this.pad[1] > 0) out.push(this.total - this.pad[1]);
    const v = this.lift;
    if (v) for (let k = 1; k < v.length - 1; k++) if (Math.abs(v[k - 1] + v[k + 1] - 2 * v[k]) > BEND_M) out.push(k * this.step);
    return out;
  }

  width(s: number): number {
    return this.w ? this.widthM * this.at(this.w, s) : this.widthM;
  }

  /** 水平的程度：平地上的節點附近漸變為貼地，與相接的平地道路接得起來 */
  weight(s: number): number {
    const near = (n: NodeLevel, d: number) => n.weight + (1 - n.weight) * Math.min(1, d / Math.min(16, this.total));
    return Math.min(near(this.a, s), near(this.b, this.total - s));
  }

  /** 路面邊緣的高度；ground 為該處的地面 */
  edge(s: number, ground: number): number {
    const y = this.mergedEdge(s, ground);
    return this.adjust ? Math.max(ground, y + this.raised(s)) : y;
  }

  /** 不含平交道的升降 */
  mergedEdge(s: number, ground: number): number {
    const y = this.plainEdge(s, ground);
    return this.lift ? Math.max(ground, y + this.at(this.lift, s)) : y;
  }

  /** 調整前的高度 */
  plainEdge(s: number, ground: number): number {
    return Math.max(ground, ground + (this.at(this.y, this.settle(s)) - ground) * this.weight(s));
  }

  inTunnel(s: number): boolean {
    for (const [p, q] of this.tunnels) if (s > p && s < q) return true;
    return false;
  }

  private findTunnels(low: Float32Array, cross: Float32Array, n: number): void {
    const { step, total } = this;
    const clear = Math.ceil(PORTAL_CLEAR_M / step);
    const [ca, cb] = [this.a.slope > CLIFF, this.b.slope > CLIFF];
    const hit = Array.from({ length: n + 1 }, (_, k) => {
      // 節點附近由節點決定，相接的道路才會一致：不是都在隧道裡，就是都在外面
      if (k <= clear || k >= n - clear) return k <= clear && k >= n - clear ? ca && cb : k <= clear ? ca : cb;
      return cross[k] > CLIFF || this.y[k] - low[k] > WALL_MAX_M;
    });
    let from = -1;
    for (let k = 0; k <= n + 1; k++) {
      if (k <= n && hit[k]) {
        if (from < 0) from = k;
        continue;
      }
      if (from < 0) continue;
      const span: [number, number] = [from === 0 ? -1 : (from - 0.5) * step, k > n ? total + 1 : (k - 0.5) * step];
      from = -1;
      const prev = this.tunnels[this.tunnels.length - 1];
      if (prev && span[0] - prev[1] < TUNNEL_GAP_M) prev[1] = span[1];
      else this.tunnels.push(span);
    }
    const keep = this.tunnels.filter(([p, q]) => p < 0 || q > total || q - p >= TUNNEL_MIN_M);
    this.tunnels.length = 0;
    this.tunnels.push(...keep);
  }
}

/** 三點平滑；兩端固定 */
function smooth(v: Float32Array, passes: number): void {
  for (let i = 0; i < passes; i++) {
    let prev = v[0];
    for (let k = 1; k < v.length - 1; k++) {
      const c = v[k];
      v[k] = prev * 0.25 + c * 0.5 + v[k + 1] * 0.25;
      prev = c;
    }
  }
}

/** 沿折線每隔 step 取一點（共 n + 1 點），附上行進方向 */
export function walk(pts: ArrayLike<number>, step: number, n: number, visit: (k: number, x: number, z: number, dx: number, dz: number) => void): void {
  const m = pts.length / 2;
  let i = 1;
  let from = 0;
  let len = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);
  for (let k = 0; k <= n; k++) {
    const s = k * step;
    while (i < m - 1 && (s > from + len || len < 1e-3)) {
      from += len;
      i++;
      len = Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    }
    const l = len || 1;
    const [dx, dz] = [(pts[i * 2] - pts[i * 2 - 2]) / l, (pts[i * 2 + 1] - pts[i * 2 - 1]) / l];
    const f = Math.min(len, Math.max(0, s - from));
    visit(k, pts[i * 2 - 2] + dx * f, pts[i * 2 - 1] + dz * f, dx, dz);
  }
}

const GRID_M = 50;

function boxOf(p: ArrayLike<number>): WorldRect {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < p.length; i += 2) {
    b.minX = Math.min(b.minX, p[i]);
    b.maxX = Math.max(b.maxX, p[i]);
    b.minZ = Math.min(b.minZ, p[i + 1]);
    b.maxZ = Math.max(b.maxZ, p[i + 1]);
  }
  return b;
}

/** 一個道路分塊的路基：先以 50 m 格的坡度篩選，平地的道路不計算；結果保留到地形換細節層級為止 */
export class BenchPlanner {
  private readonly nx: number;
  private readonly corners: Float32Array;
  private readonly cache = new Map<RoadLine, { bench: BenchProfile | null; box: WorldRect }>();
  /** 平交道處的調整（rail/crossingLevels.ts）；要在第一次查詢前設定 */
  adjuster: BenchAdjuster | null = null;
  /** 調整前的路基；調整後的為同一個物件 */
  private readonly raw = new Map<RoadLine, { bench: BenchProfile | null; box: WorldRect }>();
  private index: RoadIndex | null = null;
  private readonly ids = new Map<RoadLine, number>();

  constructor(
    private readonly rect: WorldRect,
    private readonly surface: Surface
  ) {
    this.nx = Math.ceil((rect.maxX - rect.minX) / GRID_M) + 1;
    this.corners = new Float32Array(this.nx * (Math.ceil((rect.maxZ - rect.minZ) / GRID_M) + 1)).fill(NaN);
  }

  /** 地形在 r 範圍內改變：重新計算經過的道路 */
  reset(r: WorldRect): void {
    const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
    const nz = this.corners.length / this.nx;
    const [i0, i1] = [clamp(Math.floor((r.minX - this.rect.minX) / GRID_M), this.nx), clamp(Math.ceil((r.maxX - this.rect.minX) / GRID_M), this.nx)];
    for (let j = clamp(Math.floor((r.minZ - this.rect.minZ) / GRID_M), nz); j <= clamp(Math.ceil((r.maxZ - this.rect.minZ) / GRID_M), nz); j++) this.corners.fill(NaN, j * this.nx + i0, j * this.nx + i1 + 1);
    // 多留 10 m：路面邊緣與節點周圍也取樣地面
    for (const m of [this.cache, this.raw]) for (const [ln, { box: b }] of m) if (b.maxX > r.minX - 10 && b.minX < r.maxX + 10 && b.maxZ > r.minZ - 10 && b.minZ < r.maxZ + 10) m.delete(ln);
  }

  of(ln: RoadLine): BenchProfile | null {
    if (!benchable(ln)) return null;
    let e = this.cache.get(ln);
    if (!e) {
      e = { bench: this.adjusted(ln), box: boxOf(ln.pts) };
      this.cache.set(ln, e);
    }
    return e.bench;
  }

  private corner(i: number, j: number): number {
    const c = j * this.nx + i;
    if (Number.isNaN(this.corners[c])) this.corners[c] = this.surface(this.rect.minX + i * GRID_M, this.rect.minZ + j * GRID_M);
    return this.corners[c];
  }

  private slope(x: number, z: number): number {
    const nz = this.corners.length / this.nx;
    const i = Math.max(0, Math.min(this.nx - 2, Math.floor((x - this.rect.minX) / GRID_M)));
    const j = Math.max(0, Math.min(nz - 2, Math.floor((z - this.rect.minZ) / GRID_M)));
    const [a, b, c, d] = [this.corner(i, j), this.corner(i + 1, j), this.corner(i, j + 1), this.corner(i + 1, j + 1)];
    return Math.max(Math.abs(a - b), Math.abs(c - d), Math.abs(a - c), Math.abs(b - d)) / GRID_M;
  }

  /** 沿線是否有地形坡度超過 limit 的地方 */
  steeper(p: ArrayLike<number>, limit: number): boolean {
    for (let i = 2; i < p.length; i += 2) {
      const [ax, az] = [p[i - 2], p[i - 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(p[i] - ax, p[i + 1] - az) / 40));
      for (let k = 0; k <= n; k++) if (this.slope(ax + ((p[i] - ax) * k) / n, az + ((p[i + 1] - az) * k) / n) > limit) return true;
    }
    return false;
  }

  private steepAround(x: number, z: number, half: number): boolean {
    const r = half + 0.4;
    return this.slope(x - r, z - r) > STEEP || this.slope(x + r, z - r) > STEEP || this.slope(x - r, z + r) > STEEP || this.slope(x + r, z + r) > STEEP;
  }

  /** 相疊的道路取同一高度；要在第一次查詢前設定 */
  mergeBy(index: RoadIndex): void {
    this.index = index;
    index.lines.forEach((l, i) => this.ids.set(l, i));
  }

  private plain(ln: RoadLine): BenchProfile | null {
    if (!benchable(ln)) return null;
    let e = this.raw.get(ln);
    if (!e) this.raw.set(ln, (e = { bench: this.make(ln), box: boxOf(ln.pts) }));
    return e.bench;
  }

  /** 與相疊的道路取同一高度；一律依調整前的高度計算，各條線的結果才會相同 */
  private merged(ln: RoadLine): BenchProfile | null {
    const { index } = this;
    const id = this.ids.get(ln);
    // 平地的道路與坡地道路相疊或相接時也需要路基
    const bench = this.plain(ln) ?? (index && id !== undefined && this.besideBench(ln, id, index) ? this.make(ln, true) : null);
    if (bench && index && id !== undefined) {
      bench.merge(ln.pts, id, index, this.surface, (line, s, x, z) => {
        const b = this.plain(index.lines[line]);
        const y = this.surface(x, z);
        return !b ? { y, up: false } : b.inTunnel(s) ? null : { y: b.plainEdge(s, y), up: true };
      });
    }
    return bench;
  }

  /** 旁邊是否有坡地道路 */
  private besideBench(ln: RoadLine, id: number, index: RoadIndex): boolean {
    if (!benchable(ln)) return false;
    let total = 0;
    for (let i = 2; i < ln.pts.length; i += 2) total += Math.hypot(ln.pts[i] - ln.pts[i - 2], ln.pts[i + 1] - ln.pts[i - 1]);
    if (total < 1) return false;
    const n = Math.max(1, Math.ceil(total / BESIDE_STEP_M));
    let hit = false;
    walk(ln.pts, total / n, n, (_, x, z) => {
      hit ||= index.near(x, z, BESIDE_M).some((q) => q.line !== id && !!this.plain(index.lines[q.line]));
    });
    return hit;
  }

  private adjusted(ln: RoadLine): BenchProfile | null {
    const adjust = this.adjuster?.(ln, (l) => {
      const b = this.merged(l);
      return b && { edge: (s, ground) => b.mergedEdge(s, ground) };
    });
    // 平地的道路要升降時也需要路基
    const bench = this.merged(ln) ?? (adjust?.raises.length ? this.make(ln, true) : null);
    if (bench && adjust) bench.adjust = adjust;
    return bench;
  }

  private make(ln: RoadLine, always = false): BenchProfile | null {
    const p = ln.pts;
    const m = p.length / 2;
    const half = (KIND_STYLE[ln.kind]?.widthM ?? 4) * 0.5;
    const [h0, h1] = [ln.nodeHalf?.[0] || half, ln.nodeHalf?.[1] || half];
    // 節點的高度取自周圍的地面，鄰格是陡坡時也要計算，否則與相接的道路不同高
    if (!always && !this.steeper(p, STEEP) && !this.steepAround(p[0], p[1], h0) && !this.steepAround(p[m * 2 - 2], p[m * 2 - 1], h1)) return null;
    let total = 0;
    for (let i = 1; i < m; i++) total += Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    if (total < 1) return null;
    const wide = ln.nodeWide ?? 0;
    return new BenchProfile(ln, this.surface, total, nodeLevel(this.surface, p[0], p[1], h0, (wide & 1) > 0), nodeLevel(this.surface, p[m * 2 - 2], p[m * 2 - 1], h1, (wide & 2) > 0));
  }
}

/** 溪流沿崖面而下的路段不畫（崖面的水流由岩壁處理）：縱坡超過 STREAM_MAX 的區間 */
export const STREAM_MAX = 1;
const STREAM_STEP_M = 12;
export function steepWater(pts: ArrayLike<number>, surface: Surface): Array<[number, number]> {
  let total = 0;
  for (let i = 2; i < pts.length; i += 2) total += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  const n = Math.max(1, Math.round(total / STREAM_STEP_M));
  const step = total / n;
  const out: Array<[number, number]> = [];
  let last = 0;
  walk(pts, step, n, (k, x, z) => {
    const y = surface(x, z);
    if (k > 0 && Math.abs(y - last) > step * STREAM_MAX) {
      const prev = out[out.length - 1];
      if (prev && (k - 1) * step - prev[1] < STREAM_STEP_M * 2.5) prev[1] = k * step;
      else out.push([(k - 1) * step, k * step]);
    }
    last = y;
  });
  return out;
}
