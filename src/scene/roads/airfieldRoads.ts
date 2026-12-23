import type { WorldRect } from '../../sim/terrainData';
import { RING_OFFSET_M, airfieldPlan, insidePlan, isNearPlan } from '../../sim/airfield';
import { RoadKind, type BridgePier, type CulvertWall, type RoadLine, type WaterArea } from './roadTiles';

/**
 * 機場的外環道路、巡場道路與航廈聯外道路（純函式）：由圍界規劃（airfieldPlan.ts）轉成道路線，
 * 加進所在的道路分塊，材質、標線、貼地與房屋避讓都沿用世界道路。
 * 世界道路在外環道路處結束，不會在草皮邊憑空中斷。
 */

/** 橋面比兩岸高出的高度（m） */
const DECK_RISE_M = 2.2;
/** 橋墩間距（m） */
const PIER_STEP_M = 32;

export interface AirportPose {
  id: string;
  x: number;
  z: number;
  heading_deg: number;
}

type Polyline = number[];

/** 取折線沿線距離 from～to 的一段 */
export function sliceLine(pts: ArrayLike<number>, from: number, to: number): Polyline {
  const out: Polyline = [];
  let s = 0;
  const push = (x: number, z: number) => {
    const n = out.length;
    if (n < 2 || Math.hypot(out[n - 2] - x, out[n - 1] - z) > 0.05) out.push(x, z);
  };
  for (let i = 2; i < pts.length; i += 2) {
    const [ax, az, bx, bz] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    const a = Math.max(from, s);
    const b = Math.min(to, s + len);
    if (len > 0 && a <= b) {
      push(ax + ((bx - ax) * (a - s)) / len, az + ((bz - az) * (a - s)) / len);
      push(ax + ((bx - ax) * (b - s)) / len, az + ((bz - az) * (b - s)) / len);
    }
    s += len;
  }
  return out;
}

/** 折線在矩形內的部分（可能分成多段） */
export function clipLine(pts: ArrayLike<number>, r: WorldRect): Polyline[] {
  const out: Polyline[] = [];
  let cur: Polyline | null = null;
  for (let i = 2; i < pts.length; i += 2) {
    const [ax, az, bx, bz] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
    let t0 = 0;
    let t1 = 1;
    for (const [p, q] of [[ax - bx, ax - r.minX], [bx - ax, r.maxX - ax], [az - bz, az - r.minZ], [bz - az, r.maxZ - az]]) {
      if (p === 0) {
        if (q < 0) t1 = -1;
      } else if (p < 0) t0 = Math.max(t0, q / p);
      else t1 = Math.min(t1, q / p);
    }
    if (t0 >= t1) {
      cur = null;
      continue;
    }
    if (!cur || t0 > 0) out.push((cur = [ax + (bx - ax) * t0, az + (bz - az) * t0]));
    cur.push(ax + (bx - ax) * t1, az + (bz - az) * t1);
    if (t1 < 1) cur = null;
  }
  return out;
}

/**
 * 分塊範圍內的機場道路；groundAt 供過河橋決定橋面高度。順序即繪製順序：外環道路最後，蓋住接上來的路。
 * outer 為 false 時只鋪巡場道路：周邊沒有世界道路（離島道路資料讀不到）時，外環與聯外道路沒有可以銜接的對象。
 */
export function airfieldLines(airports: readonly AirportPose[], rect: WorldRect, groundAt: (x: number, z: number) => number, outer = true): { lines: RoadLine[]; piers: BridgePier[]; walls: CulvertWall[] } {
  const out: RoadLine[] = [];
  const piers: BridgePier[] = [];
  const walls: CulvertWall[] = [];
  const inside = (x: number, z: number) => x >= rect.minX && x < rect.maxX && z >= rect.minZ && z < rect.maxZ;
  for (const a of airports) {
    const plan = airfieldPlan(a.id);
    if (!plan) continue;
    if (a.x < rect.minX - 4000 || a.x > rect.maxX + 4000 || a.z < rect.minZ - 4000 || a.z > rect.maxZ + 4000) continue;
    const t = (a.heading_deg * Math.PI) / 180;
    const [fx, fz] = [Math.sin(t), -Math.cos(t)];
    const world = (q: readonly number[]): Polyline => {
      const p: Polyline = [];
      for (let i = 0; i < q.length; i += 2) p.push(a.x - fz * q[i] + fx * q[i + 1], a.z + fx * q[i] + fz * q[i + 1]);
      return p;
    };
    const add = (kind: number, pts: Polyline) => {
      for (const c of clipLine(pts, rect)) out.push({ kind, bridge: false, pts: new Float32Array(c), airfield: true });
    };
    for (const p of plan.patrol) add(RoadKind.minor, world(p));
    if (!outer) continue;
    for (const [kind, p] of plan.access) add(kind, world(p));
    for (const p of plan.culverts) {
      const w = world(p);
      const m = Math.floor(w.length / 4) * 2;
      if (inside(w[m], w[m + 1])) walls.push(new Float32Array(w));
    }
    const ring = world(plan.ring);
    let at = 0;
    for (const [from, to] of plan.bridges) {
      add(RoadKind.primary, sliceLine(ring, at, from));
      const pts = sliceLine(ring, from, to);
      const n = pts.length;
      const deck = Math.max(groundAt(pts[0], pts[1]), groundAt(pts[n - 2], pts[n - 1])) + DECK_RISE_M;
      // 橋跨在兩個分塊之間時，由橋中央所在的分塊鋪整座
      const m = Math.floor(n / 4) * 2;
      if (inside(pts[m], pts[m + 1])) {
        out.push({ kind: RoadKind.primary, bridge: true, pts: new Float32Array(pts), y: new Float32Array(n / 2).fill(deck), ends: 3, airfield: true });
        // 兩端 45 m 為引道，中間的橋跨才放橋墩
        for (let s = from + 50; s < to - 45; s += PIER_STEP_M) {
          const [x0, z0, x1, z1] = sliceLine(ring, s, s + 1);
          const len = Math.hypot(x1 - x0, z1 - z0) || 1;
          piers.push({ x: x0, z: z0, dx: (x1 - x0) / len, dz: (z1 - z0) / len, y: deck, kind: RoadKind.primary, airfield: true });
        }
      }
      at = to;
    }
    add(RoadKind.primary, sliceLine(ring, at, Infinity));
  }
  return { lines: out, piers, walls };
}

/** 埤塘、魚塭要離外環道路中心線多遠（m） */
const POND_CLEAR_M = 10;

/** 去掉碰到機場圍界或外環道路的埤塘與魚塭：機場範圍已整地，外環道路也不必為一座小池塘架橋 */
export function clearPonds(areas: readonly WaterArea[], airports: readonly AirportPose[]): WaterArea[] {
  const near = airports.flatMap((a) => {
    const plan = airfieldPlan(a.id);
    const t = (a.heading_deg * Math.PI) / 180;
    return plan ? [{ a, plan, fx: Math.sin(t), fz: -Math.cos(t) }] : [];
  });
  if (!near.length) return [...areas];
  const hit = (x: number, z: number) =>
    near.some(({ a, plan, fx, fz }) => {
      const [dx, dz] = [x - a.x, z - a.z];
      const [across, along] = [-dx * fz + dz * fx, dx * fx + dz * fz];
      return isNearPlan(plan, across, along) && insidePlan(plan, across, along, RING_OFFSET_M + POND_CLEAR_M);
    });
  return areas.filter((w) => {
    if (w.kind !== RoadKind.pond) return true;
    // 沿三角形各邊每 15 m 取樣，長條形的池塘才不會只有兩端在範圍外而被漏掉
    for (let i = 0; i < w.index.length; i++) {
      const p = w.index[i] * 2;
      const q = w.index[i % 3 === 2 ? i - 2 : i + 1] * 2;
      const [x0, z0, x1, z1] = [w.verts[p], w.verts[p + 1], w.verts[q], w.verts[q + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 15));
      for (let k = 0; k < n; k++) if (hit(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n)) return false;
    }
    return true;
  });
}
