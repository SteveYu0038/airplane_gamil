import type { SolidSink } from './bridgeMesh';
import { SHOULDER_M, type BenchProfile, type Grade, type Surface } from './roadBench';
import { RoadKind, type RoadLine } from './roadTiles';

/**
 * 坡地道路的擋土牆、護欄與隧道口（純函式，可單元測試）。路面高度由 roadBench.ts 決定。
 * 牆高依路面與地面的落差；4 m 以上分階，每階之間留平台。斷面尺寸為遊戲設定（需驗證）。
 */

/** 落差小於此值不砌牆（m） */
const WALL_MIN_M = 0.45;
/** 平交道引道架高處：路面兩側直接封到地面 */
const WALL_MIN_RAISED_M = 0.1;
/** 落差超過此值才設護欄（m）；巷道與產業道路較寬鬆 */
const RAIL_MIN_M = 1.2;
const RAIL_MIN_LANE_M = 2.2;
const RAIL_H_M = 0.8;
const RAIL_W_M = 0.3;
/** 牆面收分（每公尺高往外伸出的距離）與埋入地面的深度（m） */
const BATTER = 0.12;
/** 路肩外緣到同高的另一條路面不超過此距離時鋪平（分隔島，m；由近而遠試探） */
const MEDIAN_M = [1.2, 2.6];
/** 牆藏到其他路面之下的深度（m） */
const SUNK_M = 0.16;
const FOOT_M = 1;
const STEP_M = 16;
/** 合併測站後的最大間距（m）：太長的一段會整段歸到同一個串流格 */
const SPAN_MAX_M = 300;
/** 隧道口：淨高、頂板厚、往山裡收窄的長度（m） */
const PORTAL_H_M = 5.6;
const PORTAL_CAP_M = 1.4;
const PORTAL_DEPTH_M = 16;
/** 斷頭視為隧道口的條件：前方 18 m 的地面高出路面（m），或在山腰上（側面的坡度，且前方的地面沒有低太多） */
const PORTAL_RISE_M = 4;
const PORTAL_SIDE = 0.45;
const PORTAL_DROP_M = 12;
/** 洞口混凝土的明暗：牆腳（水漬）、牆面、往山裡的頂板 */
const FOOT = 0.42;
const FACE = 0.64;
const CAP = 0.5;

interface Station {
  s: number;
  x: number;
  z: number;
  y: number;
  /** 路面半寬（m） */
  half: number;
  /** 右側的方向（含斜接倍率）；右側為 (−dz, dx) */
  nx: number;
  nz: number;
}

/** 沿線的測站：原頂點、不超過 STEP_M 的細分點，以及路面變坡的位置 */
function stations(ln: RoadLine, bench: Grade & Partial<Pick<BenchProfile, 'stops'>>): Station[] {
  const p = ln.pts;
  const m = p.length / 2;
  const dir = (i: number): [number, number] | null => {
    if (i < 1 || i >= m) return null;
    const l = Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    return l < 1e-3 ? null : [(p[i * 2] - p[i * 2 - 2]) / l, (p[i * 2 + 1] - p[i * 2 - 1]) / l];
  };
  const out: Station[] = [];
  const add = (x: number, z: number, s: number, dx: number, dz: number, scale: number) => out.push({ s, x, z, y: bench.level(s), half: bench.width(s) * 0.5, nx: -dz * scale, nz: dx * scale });
  const vertex = (i: number, s: number) => {
    const a = dir(i) ?? dir(i + 1);
    const b = dir(i + 1) ?? dir(i);
    if (!a || !b) return;
    const j = i === 0 ? 0 : i === m - 1 ? 2 : -1;
    let [tx, tz] = j >= 0 && ln.joint && (ln.joint[j] !== 0 || ln.joint[j + 1] !== 0) ? [ln.joint[j], ln.joint[j + 1]] : [a[0] + b[0], a[1] + b[1]];
    const l = Math.hypot(tx, tz);
    if (l < 1e-3) [tx, tz] = b;
    else [tx, tz] = [tx / l, tz / l];
    add(p[i * 2], p[i * 2 + 1], s, tx, tz, 1 / Math.max(0.4, tx * b[0] + tz * b[1]));
  };
  let s = 0;
  vertex(0, 0);
  for (let i = 1; i < m; i++) {
    const d = dir(i);
    if (!d) continue;
    const len = Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    const n = Math.ceil(len / STEP_M);
    for (let k = 1; k < n; k++) add(p[i * 2 - 2] + d[0] * ((len * k) / n), p[i * 2 - 1] + d[1] * ((len * k) / n), s + (len * k) / n, d[0], d[1], 1);
    s += len;
    vertex(i, s);
  }
  const stops = bench.stops?.() ?? [];
  return stops.length ? [...out, ...stops.map((d) => stationAt(out, d))].sort((q, r) => q.s - r.s) : out;
}

/** 沿線距離 s 處的測站：由前後兩站內插 */
function stationAt(st: readonly Station[], s: number): Station {
  let k = 1;
  while (k < st.length - 1 && st[k].s < s) k++;
  const [p, q] = [st[k - 1], st[k]];
  const f = Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s || 1)));
  const mix = (u: number, v: number) => u + (v - u) * f;
  return { s, x: mix(p.x, q.x), z: mix(p.z, q.z), y: mix(p.y, q.y), half: mix(p.half, q.half), nx: mix(p.nx, q.nx), nz: mix(p.nz, q.nz) };
}

/** 在區間 [a, b] 內補上端點，並去掉範圍外的測站 */
function between(st: readonly Station[], a: number, b: number): Station[] {
  const out: Station[] = [];
  if (a > st[0].s) out.push(stationAt(st, a));
  for (const t of st) if (t.s >= a && t.s <= b && (!out.length || t.s - out[out.length - 1].s > 0.2)) out.push(t);
  if (b < st[st.length - 1].s) out.push(stationAt(st, b));
  return out;
}

/**
 * 一條坡地道路兩側的擋土牆與護欄。
 * open(x, z, y) 為 true 的位置是別條道路的路面（路口），護欄在該處中斷；cut 為 true 的位置不砌牆。
 * flush(x, z, y) 為 true 的位置是同高的其他路面：兩條路相疊，不需要牆。
 * keep 依每一段的中點決定是否輸出：長路跨越多個串流格時，各格只輸出自己範圍內的部分，相鄰兩格的端面完全重合。
 */
export function emitWalls(
  sink: SolidSink,
  ln: RoadLine,
  bench: BenchProfile,
  surface: Surface,
  open: (x: number, z: number, y: number) => boolean,
  cut?: (x: number, z: number) => boolean,
  keep: (x: number, z: number) => boolean = () => true,
  flush: (x: number, z: number, y: number) => boolean = () => false
): void {
  const st = stations(ln, bench);
  if (st.length < 2) return;
  const spans: Array<[number, number]> = [];
  let from = 0;
  for (const [a, b] of [...bench.tunnels, ...(bench.adjust?.breaks ?? [])].sort((p, q) => p[0] - q[0])) {
    if (a > from) spans.push([from, Math.min(a, bench.total)]);
    from = Math.max(from, b);
  }
  if (from < bench.total) spans.push([from, bench.total]);
  const railMin = ln.kind === RoadKind.residential || ln.kind === RoadKind.minor ? RAIL_MIN_LANE_M : RAIL_MIN_M;
  for (const [a, b] of spans) {
    const part = between(st, a, b);
    for (const side of [1, -1]) {
      // 每個測站：路肩外緣的地面、落差
      const rows = part.map((t): Row => {
        const o = (t.half + SHOULDER_M) * side;
        const [x, z] = [t.x + t.nx * o, t.z + t.nz * o];
        const top = bench.edge(t.s, surface(x, z));
        const gap = top - surface(x, z);
        // 護欄設在臨谷側；靠山側只有落差也大時才設
        const across = top - surface(t.x - t.nx * o, t.z - t.nz * o);
        const least = bench.raised(t.s) > WALL_MIN_RAISED_M ? WALL_MIN_RAISED_M : WALL_MIN_M;
        const small = gap < least;
        const hit = (d: number): boolean => flush(t.x + t.nx * side * d, t.z + t.nz * side * d, top);
        // 路面邊緣就在同高的其他路面上：不砌牆；只隔一條窄縫時鋪平到對面
        const inside = !small && hit(t.half + 0.1);
        const over = small ? -1 : inside || hit(t.half + SHOULDER_M) ? 0 : (MEDIAN_M.find((d) => hit(t.half + SHOULDER_M + d)) ?? -1);
        return { t, top, gap, over, sunk: over === 0, low: small || inside, out: cut?.(x, z) ?? false, rail: over < 0 && gap > railMin && (gap > across || gap > 3) && !open(x, z, top) };
      });
      for (let i = 0; i < rows.length; ) {
        const kind = kindOf(rows[i]);
        let j = i;
        while (j + 1 < rows.length && kindOf(rows[j + 1]) === kind) j++;
        if (kind !== 'none') {
          // 兩端各多取一站：牆頂漸收到地面；接到同高的路面時，牆維持全高並藏到路面之下
          const next = (k: number): Row[] => {
            const r = rows[k];
            if (!r || r.out || (kind === 'flat' && kindOf(r) === 'wall')) return [];
            return [kind === 'flat' ? { ...r, over: Math.max(0, r.over) } : { ...r, sunk: r.over >= 0, over: -1 }];
          };
          const run = [...next(i - 1), ...rows.slice(i, j + 1), ...next(j + 1)];
          if (run.length > 1) wallRun(sink, thin(run), side, surface, keep);
        }
        i = j + 1;
      }
    }
  }
}

/** 測站的做法：不做（地面齊平、別條路的路面上）、鋪平到同高的路面、砌牆 */
const kindOf = (r: Row): 'none' | 'flat' | 'wall' => (r.out || r.low ? 'none' : r.over >= 0 ? 'flat' : 'wall');

interface Row {
  t: Station;
  top: number;
  gap: number;
  rail: boolean;
  low: boolean;
  out: boolean;
  /** 牆頂藏到其他路面之下 */
  sunk: boolean;
  /** 不砌牆，路肩向外鋪平的寬度（m）；0＝外緣就在同高的其他路面上，−1＝照常砌牆 */
  over: number;
}

/** 去掉落在前後兩站連線上的測站（誤差 0.5 m 內）：地形是平面三角形，長直路段只需要少數幾站 */
function thin(rows: readonly Row[]): Row[] {
  const out = [rows[0]];
  let from = 0;
  for (let i = 1; i < rows.length - 1; i++) {
    const [a, b] = [rows[from], rows[i + 1]];
    const same = (k: 'rail' | 'over' | 'sunk') => rows[i][k] === a[k] && rows[i][k] === b[k];
    let skip = same('rail') && same('over') && same('sunk') && b.t.s - a.t.s < SPAN_MAX_M;
    for (let k = from + 1; skip && k <= i; k++) {
      const c = rows[k];
      const f = (c.t.s - a.t.s) / (b.t.s - a.t.s || 1);
      const off = (u: number, v: number, w: number) => Math.abs(u + (v - u) * f - w);
      skip = off(a.top, b.top, c.top) < 0.25 && off(a.gap, b.gap, c.gap) < 0.5 && Math.hypot(off(a.t.x, b.t.x, c.t.x), off(a.t.z, b.t.z, c.t.z)) < 0.22 && off(a.t.nx, b.t.nx, c.t.nx) + off(a.t.nz, b.t.nz, c.t.nz) < 0.12 && off(a.t.half, b.t.half, c.t.half) < 0.15;
    }
    if (skip) continue;
    out.push(rows[i]);
    from = i;
  }
  out.push(rows[rows.length - 1]);
  return out;
}

function wallRun(sink: SolidSink, rows: readonly Row[], side: number, surface: Surface, keep: (x: number, z: number) => boolean): void {
  const highest = Math.max(...rows.map((r) => r.gap));
  const tiers = highest < 4 ? 1 : highest < 8 ? 2 : 3;
  const width = 3 + tiers * 2;
  /** 第 k 站到第 k + 1 站是否輸出 */
  const shown = rows.map(({ t }, k) => k + 1 < rows.length && keep((t.x + rows[k + 1].t.x) / 2, (t.z + rows[k + 1].t.z) / 2));
  let prev = -1;
  rows.forEach(({ t, top: level, gap, rail, over, sunk }, row) => {
    if (!shown[row] && !(row > 0 && shown[row - 1])) return;
    const base = sink.pos.length / 3;
    const put = (o: number, y: number, shade: number) => {
      sink.pos.push(t.x + t.nx * o * side, y, t.z + t.nz * o * side);
      sink.shade.push(shade);
    };
    const edge = t.half + SHOULDER_M;
    const h = rail ? RAIL_H_M : 0.02;
    // 與其他路面相疊處藏到路面之下
    const top = sunk ? level - SUNK_M : level;
    // 路肩與護欄
    put(t.half - 0.3, top + 0.02, 0.5);
    put(edge - RAIL_W_M, top + 0.02, 0.54);
    put(edge - RAIL_W_M, top + h, rail ? 0.8 : 0.52);
    put(edge, top + h, rail ? 0.8 : 0.52);
    // 牆面：各階往外退縮
    const ledge = tiers > 1 ? Math.min(0.9, gap * 0.12) : 0;
    let o = edge;
    let y = top;
    const drop = gap / tiers;
    // 鋪平時各點都在對面的路緣，略低於路面
    if (over >= 0) for (let k = 1; k < tiers * 2; k++) put(edge + over, top - (over ? SUNK_M / 2 : 0), 0.5);
    for (let k = 0; over < 0 && k < tiers; k++) {
      o += drop * BATTER;
      y -= drop;
      const last = k === tiers - 1;
      const foot = last ? Math.min(y, surface(t.x + t.nx * o * side, t.z + t.nz * o * side)) - FOOT_M : y;
      put(o, foot, last ? 0.4 : 0.52);
      if (last) break;
      o += ledge;
      put(o, foot, 0.58);
    }
    if (row > 0 && shown[row - 1]) {
      for (let k = 0; k + 1 < width; k++) {
        const [p, q, u, v] = [prev + k, prev + k + 1, base + k, base + k + 1];
        if (side > 0) sink.index.push(p, q, u, u, q, v);
        else sink.index.push(p, u, q, q, u, v);
      }
    }
    prev = base;
  });
}

/**
 * 沒有接到其他道路、前方或側面是陡坡的一端：資料把隧道切除後留下的洞口。
 * 回傳需要門牆的端點（沿線距離、是否在此進洞）；一般的死巷（平地、巷道）不算；橋梁不會是死巷，巷道等級也算。
 */
export function openPortals(ln: RoadLine, grade: Grade, surface: Surface): Array<[number, boolean]> {
  const lane = ln.kind === RoadKind.residential || ln.kind === RoadKind.minor;
  if (!ln.open || (lane && !ln.bridge)) return [];
  const p = ln.pts;
  const last = p.length - 2;
  const out: Array<[number, boolean]> = [];
  for (const [bit, i, j, s] of [[1, 0, 2, 0], [2, last, last - 2, grade.total]] as const) {
    if (!(ln.open & bit) || grade.inTunnel(s)) continue;
    const l = Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1]) || 1;
    const [dx, dz] = [(p[i] - p[j]) / l, (p[i + 1] - p[j + 1]) / l];
    const y = grade.level(s);
    const rise = surface(p[i] + dx * 18, p[i + 1] + dz * 18) - y;
    const side = Math.abs(surface(p[i] - dz * 12, p[i + 1] + dx * 12) - surface(p[i] + dz * 12, p[i + 1] - dx * 12)) / 24;
    // 沿山腰進洞的隧道；鄉鎮道路常在山腰上結束，不能只看側面的坡度
    if (rise > PORTAL_RISE_M || (side > PORTAL_SIDE && rise > -PORTAL_DROP_M && !lane && ln.kind !== RoadKind.tertiary)) out.push([s, bit === 2]);
  }
  return out;
}

/** 隧道口的位置：洞口中央、往隧道裡的方向（單位向量）、路面海拔與半寬 */
export interface Portal {
  x: number;
  z: number;
  dx: number;
  dz: number;
  y: number;
  half: number;
}

/** 沿線距離 s 處的隧道口。entering 為 true 表示沿線前進時在此進入隧道 */
export function portalAt(ln: RoadLine, grade: Grade, s: number, entering: boolean): Portal | null {
  const t = between(stations(ln, grade), Math.max(0, s - 0.5), Math.min(grade.total, s + 0.5))[0];
  if (!t) return null;
  const l = (Math.hypot(t.nx, t.nz) || 1) * (entering ? 1 : -1);
  return { x: t.x, z: t.z, dx: t.nz / l, dz: -t.nx / l, y: grade.level(s), half: t.half };
}

/** 並行的兩線（雙線鐵路、緊鄰的上下行車道）共用一座隧道口 */
export function mergePortals(list: readonly Portal[]): Portal[] {
  const out: Portal[] = [];
  for (const p of list) {
    const q = out.find((o) => {
      const [ex, ez] = [p.x - o.x, p.z - o.z];
      const side = Math.abs(ex * -o.dz + ez * o.dx);
      return o.dx * p.dx + o.dz * p.dz > 0.9 && Math.abs(ex * o.dx + ez * o.dz) < 14 && side < o.half + p.half + 1 && Math.abs(o.y - p.y) < 3;
    });
    if (!q) {
      out.push({ ...p });
      continue;
    }
    // 以較外側的洞口為準，寬度涵蓋兩線
    const u = (p.x - q.x) * -q.dz + (p.z - q.z) * q.dx;
    const d = Math.min(0, (p.x - q.x) * q.dx + (p.z - q.z) * q.dz);
    const [lo, hi] = [Math.min(-q.half, u - p.half), Math.max(q.half, u + p.half)];
    const c = (lo + hi) / 2;
    q.x += -q.dz * c + q.dx * d;
    q.z += q.dx * c + q.dz * d;
    q.half = (hi - lo) / 2;
    q.y = Math.max(q.y, p.y);
  }
  return out;
}

/** 隧道口：混凝土門牆與往山裡收窄的洞身 */
export function emitPortal(sink: SolidSink, t: Portal, surface: Surface): void {
  const { dx, dz, y, half } = t;
  const [nx, nz] = [-dz, dx];
  const w = half + 1.3;
  const at = (u: number, d: number): [number, number] => [t.x + nx * u + dx * d, t.z + nz * u + dz * d];
  const ground = (u: number, d: number) => surface(...at(u, d));
  // 靠山的一側
  const hill = ground(w, PORTAL_DEPTH_M * 0.5) > ground(-w, PORTAL_DEPTH_M * 0.5) ? 1 : -1;
  const roof = y + PORTAL_H_M + PORTAL_CAP_M;
  const vert = (u: number, d: number, h: number, shade: number): number => {
    const [x, z] = at(u, d);
    sink.pos.push(x, h, z);
    sink.shade.push(shade);
    return sink.shade.length - 1;
  };
  /** 面朝 (fx, fy, fz) 的四邊形 */
  const quad = (q: number[], fx: number, fy: number, fz: number) => {
    const p = (i: number, k: number) => sink.pos[q[i] * 3 + k];
    const [ax, ay, az] = [0, 1, 2].map((k) => p(1, k) - p(0, k));
    const [bx, by, bz] = [0, 1, 2].map((k) => p(2, k) - p(0, k));
    const front = (ay * bz - az * by) * fx + (az * bx - ax * bz) * fy + (ax * by - ay * bx) * fz >= 0;
    if (front) sink.index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    else sink.index.push(q[0], q[2], q[1], q[0], q[3], q[2]);
  };
  const [inner, outer] = [w * hill, -w * hill];
  const back = inner * 0.75;
  const foot = (u: number, d: number) => Math.min(y, ground(u, d)) - FOOT_M;
  const backRoof = roof - 1;
  // 門牆：洞口兩側與上方
  const jamb = half + 0.35;
  const sill = Math.min(foot(outer, 0), foot(inner, 0));
  quad([vert(-w, 0, sill, FOOT), vert(-jamb, 0, sill, FOOT), vert(-jamb, 0, roof, FACE), vert(-w, 0, roof, FACE)], -dx, 0, -dz);
  quad([vert(jamb, 0, sill, FOOT), vert(w, 0, sill, FOOT), vert(w, 0, roof, FACE), vert(jamb, 0, roof, FACE)], -dx, 0, -dz);
  quad([vert(-jamb, 0, y + PORTAL_H_M, FACE), vert(jamb, 0, y + PORTAL_H_M, FACE), vert(jamb, 0, roof, FACE), vert(-jamb, 0, roof, FACE)], -dx, 0, -dz);
  quad([vert(-jamb, 0, sill, FOOT), vert(jamb, 0, sill, FOOT), vert(jamb, 0, y - 0.05, FOOT), vert(-jamb, 0, y - 0.05, FOOT)], -dx, 0, -dz);
  // 洞口內：暗色底板與深處的牆
  quad([vert(-jamb, 0.6, y - 0.1, 0.05), vert(jamb, 0.6, y - 0.1, 0.05), vert(jamb, 0.6, y + PORTAL_H_M + 0.2, 0.02), vert(-jamb, 0.6, y + PORTAL_H_M + 0.2, 0.02)], -dx, 0, -dz);
  // 洞身：臨谷側的牆往山裡收，頂板
  quad([vert(outer, 0, foot(outer, 0), FOOT), vert(back, PORTAL_DEPTH_M, foot(back, PORTAL_DEPTH_M), FOOT), vert(back, PORTAL_DEPTH_M, backRoof, CAP), vert(outer, 0, roof, FACE)], -nx * hill, 0, -nz * hill);
  quad([vert(outer, 0, roof, FACE), vert(inner, 0, roof, FACE), vert(inner, PORTAL_DEPTH_M, backRoof, CAP), vert(back, PORTAL_DEPTH_M, backRoof, CAP)], 0, 1, 0);
  // 靠山側的牆：地面低於頂板時才看得到
  quad([vert(inner, 0, foot(inner, 0), FOOT), vert(inner, PORTAL_DEPTH_M, foot(inner, PORTAL_DEPTH_M), FOOT), vert(inner, PORTAL_DEPTH_M, backRoof, CAP), vert(inner, 0, roof, FACE)], nx * hill, 0, nz * hill);
}
