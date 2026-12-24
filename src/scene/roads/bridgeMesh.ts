import { nodeLevel } from './roadBench';
import { KIND_STYLE, RoadKind, isRailway, type BridgePier, type CulvertWall, type RoadLine } from './roadTiles';

/**
 * 橋梁與高架的立體結構（純函式，可單元測試）：橋面高度、梁側與護欄、橋墩。
 * 橋面高度來自道路資料 v02（離線算好），路面標線仍由道路帶狀網格繪製，這裡只畫不透明的混凝土部分。
 * 斷面尺寸依一般公路橋比例推估，是遊戲設定，不是實測值。
 */

/** 梁深（橋面到梁底，m）；與 build_roads_v06.py 的 GIRDER_M 一致 */
export const GIRDER_DEPTH_M = 1.7;
/** 高鐵高架橋的箱型梁較深 */
const HSR_GIRDER_M = 2.4;
const girderDepth = (kind: number): number => (kind === RoadKind.residential || kind === RoadKind.minor ? 1.1 : kind === RoadKind.highSpeed ? HSR_GIRDER_M : GIRDER_DEPTH_M);
/** 箱涵端牆：高出地面、厚度、涵洞口間距（m） */
const CULVERT_TOP_M = 1.0;
const CULVERT_THICK_M = 0.6;
const CULVERT_CELL_M = 4.2;
const PARAPET_H_M = 1.0;
const PARAPET_W_M = 0.35;
const FASCIA_M = 0.9;
/** 護欄是否與其他橋面重疊的檢查間距（m） */
const CHECK_STEP_M = 20;
/** 端點高度修正的影響長度（m） */
const END_BLEND_M = 60;
/** 橋頭高度的最大修正量（m）：坡地上節點取靠山側的地面，與離線資料的差距較大 */
const MAX_FIX_M = 12;

export interface SolidSink {
  pos: number[];
  /** 明暗：護欄 1、梁側 0.92、梁底 0.7、橋墩 0.86 */
  shade: number[];
  index: number[];
}

export const createSolidSink = (): SolidSink => ({ pos: [], shade: [], index: [] });

/** 折線各頂點的沿線距離（m） */
export function lineDistances(pts: ArrayLike<number>): Float64Array {
  const n = pts.length / 2;
  const d = new Float64Array(n);
  for (let i = 1; i < n; i++) d[i] = d[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  return d;
}

/**
 * 橋面高度：回傳「沿線距離 → 海拔」。接地的一端修正為節點的路面高度（畫面上的地面；坡地上與引道的路基同高）
 * （遠處地形較粗時與離線取樣略有差異），修正量在 60 m（短橋為橋長）內漸減為 0。
 */
export function deckProfile(line: RoadLine, surface: (x: number, z: number) => number, d = lineDistances(line.pts)): (s: number) => number {
  const n = d.length;
  const total = d[n - 1];
  const y = line.y;
  const p = line.pts;
  const g0 = nodeLevel(surface, p[0], p[1], line.nodeHalf?.[0] ?? 0, true).y;
  const g1 = nodeLevel(surface, p[n * 2 - 2], p[n * 2 - 1], line.nodeHalf?.[1] ?? 0, true).y;
  if (!y) return (s) => g0 + ((g1 - g0) * s) / (total || 1);
  const ends = line.ends ?? 0;
  const fix = (g: number, h: number) => Math.max(-MAX_FIX_M, Math.min(MAX_FIX_M, g - h));
  const c0 = ends & 1 ? fix(g0, y[0]) : 0;
  const c1 = ends & 2 ? fix(g1, y[n - 1]) : 0;
  // 短橋的修正範圍不超過橋長，另一端的修正量才不會疊加到這一端
  const blend = Math.min(END_BLEND_M, total || 1);
  let k = 1;
  return (s) => {
    if (s < d[k - 1]) k = 1;
    while (k < n - 1 && s > d[k]) k++;
    const len = d[k] - d[k - 1];
    const f = len > 0 ? Math.max(0, Math.min(1, (s - d[k - 1]) / len)) : 0;
    return y[k - 1] + (y[k] - y[k - 1]) * f + c0 * Math.max(0, 1 - s / blend) + c1 * Math.max(0, 1 - (total - s) / blend);
  };
}

/** 把長橋切成不超過約 maxM 的數段；切點落在線段中央，兩側走向相同，接縫不會錯開 */
export function splitLine(line: RoadLine, maxM: number): RoadLine[] {
  const d = lineDistances(line.pts);
  const n = d.length;
  const y = line.y;
  if (!y || d[n - 1] <= maxM) return [line];
  const out: RoadLine[] = [];
  let pts: number[] = [line.pts[0], line.pts[1]];
  let ys: number[] = [y[0]];
  let from = 0;
  let ends = (line.ends ?? 0) & 1;
  const j = line.joint;
  const nh = line.nodeHalf;
  const flush = (last: number, end = false) => {
    const joint = j && new Float32Array([out.length ? 0 : j[0], out.length ? 0 : j[1], end ? j[2] : 0, end ? j[3] : 0]);
    out.push({ kind: line.kind, bridge: true, pts: new Float32Array(pts), y: new Float32Array(ys), ends: ends | last, joint, nodeHalf: nh && [out.length ? 0 : nh[0], end ? nh[1] : 0], airfield: line.airfield });
    ends = 0;
  };
  for (let i = 1; i < n; i++) {
    const len = d[i] - d[i - 1];
    const parts = Math.ceil(len / maxM);
    for (let k = 0; k < parts; k++) {
      const f = (k + 0.5) / parts;
      const s = d[i - 1] + len * f;
      if (s - from < maxM * 0.6 || d[n - 1] - s < maxM * 0.3) continue;
      const x = line.pts[i * 2 - 2] + (line.pts[i * 2] - line.pts[i * 2 - 2]) * f;
      const z = line.pts[i * 2 - 1] + (line.pts[i * 2 + 1] - line.pts[i * 2 - 1]) * f;
      const h = y[i - 1] + (y[i] - y[i - 1]) * f;
      pts.push(x, z);
      ys.push(h);
      flush(0);
      pts = [x, z];
      ys = [h];
      from = s;
    }
    pts.push(line.pts[i * 2], line.pts[i * 2 + 1]);
    ys.push(y[i]);
  }
  flush((line.ends ?? 0) & 2, true);
  return out;
}

/** 橋面範圍的空間索引（40 m 格）：查詢某點是否落在其他橋面上 */
export class DeckIndex {
  private readonly grid = new Map<number, number[]>();
  /** 每段：線索引, ax, az, ay, bx, bz, by, 半寬 */
  private readonly segs: number[] = [];

  /** 加入一條橋；li 為線的編號，查詢時用來排除自己。平面道路要給 surface（地面高度） */
  add(ln: RoadLine, li: number, surface?: (x: number, z: number) => number): void {
    const half = (KIND_STYLE[ln.kind]?.widthM ?? 4) * 0.5;
    const p = ln.pts;
    const y = ln.y ?? (surface && Float32Array.from({ length: p.length / 2 }, (_, i) => surface(p[i * 2], p[i * 2 + 1])));
    if (!y) return;
    for (let i = 1; i < y.length; i++) {
      const id = this.segs.length / 8;
      const [ax, az, bx, bz] = [p[i * 2 - 2], p[i * 2 - 1], p[i * 2], p[i * 2 + 1]];
      this.segs.push(li, ax, az, y[i - 1], bx, bz, y[i], half);
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 20));
      let last = NaN;
      for (let s = 0; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps;
        const z = az + ((bz - az) * s) / steps;
        for (const ox of [-half - 4, half + 4]) {
          for (const oz of [-half - 4, half + 4]) {
            const k = this.key(x + ox, z + oz);
            if (k === last) continue;
            last = k;
            const list = this.grid.get(k);
            if (!list) this.grid.set(k, [id]);
            else if (list[list.length - 1] !== id) list.push(id);
          }
        }
      }
    }
  }

  private key(x: number, z: number): number {
    return Math.floor(x / 40) * 100003 + Math.floor(z / 40);
  }

  /** (x, z) 是否在其他線（不含 self）的橋面上；給 y 時只算高度相差 maxDy 以內的橋面 */
  hit(x: number, z: number, marginM: number, self = -1, y?: number, maxDy = 1.6): boolean {
    const list = this.grid.get(this.key(x, z));
    if (!list) return false;
    const g = this.segs;
    for (const id of list) {
      const o = id * 8;
      if (g[o] === self) continue;
      const vx = g[o + 4] - g[o + 1];
      const vz = g[o + 5] - g[o + 2];
      const f = Math.max(0, Math.min(1, ((x - g[o + 1]) * vx + (z - g[o + 2]) * vz) / (vx * vx + vz * vz || 1)));
      if (Math.hypot(x - g[o + 1] - vx * f, z - g[o + 2] - vz * f) > g[o + 7] + marginM) continue;
      if (y === undefined || Math.abs(g[o + 3] + (g[o + 6] - g[o + 3]) * f - y) < maxDy) return true;
    }
    return false;
  }
}

/** 斷面各點：橫向位置（m）、相對橋面高度（m）、明暗（橋面邊緣較髒） */
const SECTION = (half: number, depth: number, parL: number, parR: number): Array<[number, number, number]> => [
  [-half, -0.02, 0.4],
  [-half, parL, 1],
  [-half - PARAPET_W_M, parL, 1],
  [-half - PARAPET_W_M, -Math.min(FASCIA_M, depth * 0.6), 0.92],
  [-half * 0.55, -depth, 0.7],
  [half * 0.55, -depth, 0.7],
  [half + PARAPET_W_M, -Math.min(FASCIA_M, depth * 0.6), 0.92],
  [half + PARAPET_W_M, parR, 1],
  [half, parR, 1],
  [half, -0.02, 0.4],
];

/**
 * 沿一條橋產生梁側、梁底、橋面底板與護欄。
 * 護欄落在其他橋面上（匝道匯入主線）時降到橋面以下，不會橫在車道上；skip 為 true 的地方切斷。
 */
export function emitDeck(
  sink: SolidSink,
  line: RoadLine,
  self: number,
  height: (s: number) => number,
  decks: DeckIndex,
  skip?: (x: number, z: number) => boolean,
  d = lineDistances(line.pts)
): void {
  const n0 = d.length;
  const total = d[n0 - 1];
  const width = KIND_STYLE[line.kind]?.widthM ?? 4;
  if (n0 < 2 || total < 0.5) return;
  const half = width * 0.5;
  const depth = girderDepth(line.kind);
  // 測站：原頂點，加上每 20 m 的檢查點（狀態沒有變化的稍後略過）
  type St = { x: number; z: number; y: number; nx: number; nz: number; l: boolean; r: boolean; cut: boolean; keep: boolean };
  const st: St[] = [];
  const p = line.pts;
  const dirAt = (i: number): [number, number] => {
    // 頂點處取前後方向的平均
    let x = 0;
    let z = 0;
    for (const k of [i, i + 1]) {
      if (k < 1 || k >= n0) continue;
      const l = d[k] - d[k - 1];
      if (l < 1e-3) continue;
      x += (p[k * 2] - p[k * 2 - 2]) / l;
      z += (p[k * 2 + 1] - p[k * 2 - 1]) / l;
    }
    const l = Math.hypot(x, z) || 1;
    return [x / l, z / l];
  };
  /** 兩端與相接的道路共用端面；回傳方向與斜接倍率 */
  const endAt = (i: number): [number, number, number] => {
    const own = dirAt(i);
    const j = i === 0 ? 0 : 2;
    const [tx, tz] = [line.joint?.[j] ?? 0, line.joint?.[j + 1] ?? 0];
    if (tx === 0 && tz === 0) return [own[0], own[1], 1];
    return [tx, tz, 1 / Math.max(0.4, tx * own[0] + tz * own[1])];
  };
  const add = (x: number, z: number, s: number, dir: [number, number, number?], keep: boolean) => {
    const y = height(s);
    const m = dir[2] ?? 1;
    const nx = -dir[1];
    const nz = dir[0];
    const e = half + 0.2;
    st.push({
      x, z, y, nx: nx * m, nz: nz * m, keep,
      l: !decks.hit(x - nx * e, z - nz * e, -0.3, self, y),
      r: !decks.hit(x + nx * e, z + nz * e, -0.3, self, y),
      cut: skip?.(x, z) ?? false,
    });
  };
  add(p[0], p[1], 0, endAt(0), true);
  for (let i = 1; i < n0; i++) {
    const len = d[i] - d[i - 1];
    if (len < 1e-3) continue;
    const dir: [number, number] = [(p[i * 2] - p[i * 2 - 2]) / len, (p[i * 2 + 1] - p[i * 2 - 1]) / len];
    const steps = Math.ceil(len / CHECK_STEP_M);
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      add(p[i * 2 - 2] + (p[i * 2] - p[i * 2 - 2]) * f, p[i * 2 - 1] + (p[i * 2 + 1] - p[i * 2 - 1]) * f, d[i - 1] + len * f, dir, false);
    }
    add(p[i * 2], p[i * 2 + 1], d[i], i === n0 - 1 ? endAt(i) : dirAt(i), true);
  }
  const same = (a: St, b: St) => a.l === b.l && a.r === b.r && a.cut === b.cut;
  let prev = -1;
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    if (!s.keep && same(s, st[i - 1]) && same(s, st[i + 1])) continue;
    if (s.cut) {
      prev = -1;
      continue;
    }
    const base = sink.pos.length / 3;
    for (const [u, h, shade] of SECTION(half, depth, s.l ? PARAPET_H_M : -0.05, s.r ? PARAPET_H_M : -0.05)) {
      sink.pos.push(s.x + s.nx * u, s.y + h, s.z + s.nz * u);
      sink.shade.push(shade);
    }
    if (prev >= 0) {
      for (let k = 0; k < 10; k++) {
        const q = (k + 1) % 10;
        sink.index.push(prev + k, base + k, prev + q, prev + q, base + k, base + q);
      }
    }
    prev = base;
  }
}

/** 箱涵端牆：高出地面 1 m 的混凝土牆，朝水道的一面有一排暗色涵洞口。groundAt 為畫面上的地面高度 */
export function emitCulvert(sink: SolidSink, wall: CulvertWall, groundAt: (x: number, z: number) => number): void {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < wall.length; i += 2) {
    const y = groundAt(wall[i], wall[i + 1]);
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  const top = hi + CULVERT_TOP_M;
  for (let i = 2; i < wall.length; i += 2) {
    const [ax, az] = [wall[i - 2], wall[i - 1]];
    const len = Math.hypot(wall[i] - ax, wall[i + 1] - az);
    if (len < 0.01) continue;
    const [dx, dz] = [(wall[i] - ax) / len, (wall[i + 1] - az) / len];
    // s 沿牆、b 往水道一側
    const at = (s: number, b: number, y: number, shade: number) => {
      sink.pos.push(ax + dx * s - dz * b, y, az + dz * s + dx * b);
      sink.shade.push(shade);
    };
    const v = sink.pos.length / 3;
    for (const [y, shade] of [[lo - 2.5, 0.7], [top, 0.95]]) {
      at(-0.2, 0, y, shade);
      at(len + 0.2, 0, y, shade);
      at(len + 0.2, CULVERT_THICK_M, y, shade);
      at(-0.2, CULVERT_THICK_M, y, shade);
    }
    for (let k = 0; k < 4; k++) {
      const q = (k + 1) % 4;
      sink.index.push(v + k, v + 4 + k, v + q, v + q, v + 4 + k, v + 4 + q);
    }
    sink.index.push(v + 4, v + 7, v + 6, v + 4, v + 6, v + 5);
    const n = Math.floor((len - 1) / CULVERT_CELL_M);
    for (let k = 0; k < n; k++) {
      const c = (len * (k + 0.5)) / n;
      const o = sink.pos.length / 3;
      for (const [s, y] of [[c - 1.6, lo - 2.4], [c + 1.6, lo - 2.4], [c + 1.6, top - 0.45], [c - 1.6, top - 0.45]]) at(s, CULVERT_THICK_M + 0.05, y, 0.12);
      sink.index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
  }
}

/** 一座橋墩：矩形墩柱與帽梁；groundY 為地面海拔 */
export function emitPier(sink: SolidSink, pier: BridgePier, groundY: number): void {
  const width = KIND_STYLE[pier.kind]?.widthM ?? 4;
  const rail = isRailway(pier.kind);
  const small = pier.kind === RoadKind.residential || pier.kind === RoadKind.minor;
  const top = pier.y - girderDepth(pier.kind) + 0.05;
  if (top - groundY < 1.2) return;
  const cap = rail || small ? 0 : Math.min(1.1, (top - groundY) * 0.3);
  const box = (halfA: number, halfB: number, y0: number, y1: number, halfB1 = halfB) => {
    // A 沿橋的走向、B 橫向；halfB1 為頂面的橫向半寬（帽梁上寬下窄）
    const b = sink.pos.length / 3;
    for (const [y, hb] of [[y0, halfB], [y1, halfB1]] as const) {
      for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        sink.pos.push(pier.x + pier.dx * halfA * a - pier.dz * hb * c, y, pier.z + pier.dz * halfA * a + pier.dx * hb * c);
        sink.shade.push(y === y0 && cap === 0 ? 0.78 : 0.86);
      }
    }
    for (let k = 0; k < 4; k++) {
      const q = (k + 1) % 4;
      sink.index.push(b + k, b + 4 + k, b + q, b + q, b + 4 + k, b + 4 + q);
    }
    // 帽梁底面從下方看得到
    if (halfB1 !== halfB) sink.index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const column = Math.max(0.8, width * (rail ? 0.2 : 0.16));
  box(rail ? 1.1 : small ? 0.6 : 0.9, column, groundY - 3, top - cap);
  if (cap > 0) box(1.0, column, top - cap, top, width * 0.42);
}
