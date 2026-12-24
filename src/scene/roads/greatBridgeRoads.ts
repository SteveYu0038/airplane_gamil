import {
  KAOPING_LANE_HALF,
  KINMEN_LANE,
  greatBridges,
  kaopingMedian,
  kaopingOffset,
  kaopingShoulder,
  kinmenMedian,
  kinmenOffset,
  locate,
  nearBridge,
  type GreatBridge,
  type GreatBridgeId,
} from '../../sim/greatBridges';
import type { WorldRect } from '../../sim/terrainData';
import { lineDistances } from './bridgeMesh';
import { KIND_STYLE, RoadKind, type RoadLine, type RoadTile } from './roadTiles';

/**
 * 三座大型橋梁的車道線：分塊載入時換掉資料中的舊線（與橋重疊的平面道路、一般高架橋與橋墩），
 * 依橋軸放上實際配置的車道。標線、車流與路燈沿用道路系統；橋體見 scene/bridges/。
 */

/** 車道線的取樣間距（m） */
const STEP_M = 16;
/** 橋端與既有道路端點的最大距離（m）；在此範圍內直接接到該端點 */
const SNAP_M = 6;
/** 兩個方向的中心線在橋端收攏到同一節點的長度（m） */
const MERGE_M = 36;
/** 平面道路與橋軸平行（夾角餘弦）且在橋面範圍內時視為重疊 */
const PARALLEL = 0.9;

interface Lane {
  kind: number;
  /** 行車方向：1＝沿橋軸、−1＝反向、0＝雙向 */
  way: 1 | -1 | 0;
  /** 中心線離橋軸的距離（該行車方向的右側） */
  offset: (s: number) => number;
  /** 路面左緣離中心線的距離；雙向道路不給 */
  left?: (s: number) => number;
  lanes?: number;
  /** 路面右緣到橋緣護欄的路肩寬度；路燈立在路肩外側 */
  shoulder?: (s: number) => number;
  /** 兩個方向在橋端接到同一節點 */
  merge: boolean;
}

function lanesOf(b: GreatBridge): Lane[] {
  const both = (lane: Omit<Lane, 'way'>): Lane[] => [{ ...lane, way: 1 }, { ...lane, way: -1 }];
  switch (b.id) {
    case 'kinmen_bridge':
      return both({ kind: RoadKind.secondary, offset: kinmenOffset, left: (s) => kinmenOffset(s) - kinmenMedian(s), lanes: 1, merge: true });
    case 'penghu_bridge':
      return [{ kind: RoadKind.primary, way: 0, offset: () => 0, merge: true }];
    case 'kaoping_bridge':
      return both({
        kind: RoadKind.motorway,
        offset: (s) => kaopingOffset(s, b.length),
        left: (s) => Math.min(KAOPING_LANE_HALF, kaopingOffset(s, b.length) - kaopingMedian(s, b.length)),
        lanes: 3,
        shoulder: (s) => kaopingShoulder(s, b.length),
        merge: false,
      });
  }
}

/** 橋端的節點：車道線的端點位置與節點上最寬道路的半寬；橋體依此修正兩端的高度（與 deckProfile 相同） */
export interface BridgeEnd {
  /** 起點側或終點側 */
  atEnd: boolean;
  /** 在橋軸的右側（1）、左側（−1）或中央（0） */
  side: 1 | -1 | 0;
  x: number;
  z: number;
  /** 節點沿橋軸的里程（可能略在橋外）與該處的設計高程 */
  s: number;
  level: number;
  line: RoadLine;
}
const ends = new Map<GreatBridgeId, BridgeEnd[]>();
/** 已載入道路的橋端節點；分塊尚未載入時為空 */
export const bridgeEnds = (id: GreatBridgeId): readonly BridgeEnd[] => ends.get(id) ?? [];

/** 節點沿橋軸的里程與設計高程；橋外依橋端的方向與坡度延伸 */
function nodeOn(b: GreatBridge, x: number, z: number, atEnd: boolean): { s: number; level: number } {
  const e = atEnd ? b.length : 0;
  const p = b.at(e);
  const out = (x - p.x) * p.dx + (z - p.z) * p.dz;
  const inside = atEnd ? out <= 0 : out >= 0;
  const s = inside ? (locate(b, x, z, 60)?.s ?? e) : e + out;
  const slope = (b.level(atEnd ? e : 4) - b.level(atEnd ? e - 4 : 0)) / 4;
  return { s, level: inside ? b.level(s) : b.level(e) + slope * out };
}

/** 切除後短於此長度的殘段一併去掉（m） */
const STUB_M = 14;

/** 節點座標取 0.5 m 的整數倍，與道路資料一致 */
const snap = (x: number, z: number): [number, number] => [Math.round(x * 2) / 2, Math.round(z * 2) / 2];

/** 去掉一條線與橋重疊的部分；沒有重疊時傳回原線 */
function cut(line: RoadLine, b: GreatBridge): RoadLine[] {
  const p = line.pts;
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < p.length; i += 2) [box.minX, box.maxX, box.minZ, box.maxZ] = [Math.min(box.minX, p[i]), Math.max(box.maxX, p[i]), Math.min(box.minZ, p[i + 1]), Math.max(box.maxZ, p[i + 1])];
  if (!nearBridge(b, box, 20)) return [line];
  const n = p.length / 2;
  const over = (x: number, z: number, dx: number, dz: number): boolean => {
    const at = locate(b, x, z, b.half(0) + 6);
    if (!at || at.s < 0.5 || at.s > b.length - 0.5) return false;
    const f = b.at(at.s);
    return Math.abs(f.dx * dx + f.dz * dz) > PARALLEL && Math.abs(at.u) < b.half(at.s) + 2;
  };
  const d = lineDistances(p);
  let hits = 0;
  let count = 0;
  const runs: Array<Array<readonly [number, number]>> = [[]];
  for (let i = 1; i < n; i++) {
    const len = d[i] - d[i - 1];
    if (len < 1e-3) continue;
    const [dx, dz] = [(p[i * 2] - p[i * 2 - 2]) / len, (p[i * 2 + 1] - p[i * 2 - 1]) / len];
    const at = (f: number): readonly [number, number] => [p[i * 2 - 2] + dx * len * f, p[i * 2 - 1] + dz * len * f];
    const steps = Math.max(1, Math.ceil(len / 4));
    let was = over(...at(0), dx, dz);
    if (!was && !runs[runs.length - 1].length) runs[runs.length - 1].push(at(0));
    for (let k = 1; k <= steps; k++) {
      const now = over(...at(k / steps), dx, dz);
      count++;
      if (now) hits++;
      if (now !== was) {
        let [lo, hi] = [(k - 1) / steps, k / steps];
        for (let q = 0; q < 6; q++) {
          const mid = (lo + hi) / 2;
          if (over(...at(mid), dx, dz) === was) lo = mid;
          else hi = mid;
        }
        if (now) {
          runs[runs.length - 1].push(snap(...at(lo)));
          runs.push([]);
        } else runs[runs.length - 1].push(snap(...at(hi)));
      }
      was = now;
    }
    if (!was) runs[runs.length - 1].push(at(1));
  }
  if (!hits) return [line];
  // 一般橋梁：大半在橋上就是同一座橋，整條去掉，否則保留
  if (line.bridge) return hits > count * 0.5 ? [] : [line];
  return runs.filter((r) => r.length > 1 && Math.hypot(r[r.length - 1][0] - r[0][0], r[r.length - 1][1] - r[0][1]) > STUB_M).map((r) => ({ ...line, pts: Float32Array.from(r.flat()) }));
}

/** 離 (x, z) 最近的道路端點；沒有時把經過的道路在該處切開 */
function nodeAt(lines: RoadLine[], x: number, z: number): [number, number] {
  let best = SNAP_M;
  let found: [number, number] | null = null;
  const usable = (l: RoadLine) => l.kind >= RoadKind.motorway && l.kind <= RoadKind.minor && !l.great;
  for (const l of lines) {
    if (!usable(l)) continue;
    for (const o of [0, l.pts.length - 2]) {
      // 級別高的道路優先
      const g = Math.hypot(l.pts[o] - x, l.pts[o + 1] - z) + (l.kind > RoadKind.tertiary ? 1.5 : 0);
      if (g < best) [best, found] = [g, [l.pts[o], l.pts[o + 1]]];
    }
  }
  if (found) return found;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!usable(l) || l.bridge) continue;
    for (let k = 2; k < l.pts.length; k += 2) {
      const [ax, az] = [l.pts[k - 2], l.pts[k - 1]];
      const [vx, vz] = [l.pts[k] - ax, l.pts[k + 1] - az];
      const f = ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1);
      if (f <= 0 || f >= 1 || Math.hypot(ax + vx * f - x, az + vz * f - z) > SNAP_M) continue;
      const node = snap(ax + vx * f, az + vz * f);
      lines.splice(i, 1, { ...l, pts: Float32Array.from([...l.pts.slice(0, k), ...node]) }, { ...l, pts: Float32Array.from([...node, ...l.pts.slice(k)]) });
      return node;
    }
  }
  return snap(x, z);
}

const within = (r: WorldRect, x: number, z: number): boolean => x >= r.minX && x < r.maxX && z >= r.minZ && z < r.maxZ;

/** 把一個方向的車道線放進分塊；跨分塊時在邊界切開，切點兩側相同 */
function addLane(tile: RoadTile, rect: WorldRect, b: GreatBridge, lane: Lane, nodes: readonly [[number, number] | null, [number, number] | null]): void {
  const n = Math.ceil(b.length / STEP_M);
  const sign = lane.way < 0 ? -1 : 1;
  const at = (s: number): [number, number, number] => {
    const p = b.at(s);
    const k = lane.merge ? Math.min(1, s / MERGE_M, (b.length - s) / MERGE_M) : 1;
    const u = lane.offset(s) * sign * k;
    return [p.x - p.dz * u, p.z + p.dx * u, b.level(s)];
  };
  let run: Array<[number, number, number, number]> = [];
  const flush = () => {
    if (run.length > 1) {
      const first = run[0][3] === 0;
      const last = run[run.length - 1][3] === b.length;
      const on = [first ? nodes[0] : null, last ? nodes[1] : null].map((q, i) => q && { q, ...nodeOn(b, q[0], q[1], i === 1) });
      if (on[0]) run[0].splice(0, 3, ...on[0].q, on[0].level);
      if (on[1]) run[run.length - 1].splice(0, 3, ...on[1].q, on[1].level);
      const list = lane.way < 0 ? run.reverse() : run;
      const line: RoadLine = {
        kind: lane.kind,
        bridge: true,
        great: true,
        pts: Float32Array.from(list.flatMap((q) => [q[0], q[1]])),
        y: Float32Array.from(list.map((q) => q[2])),
        ends: lane.way < 0 ? (last ? 1 : 0) | (first ? 2 : 0) : (first ? 1 : 0) | (last ? 2 : 0),
      };
      if (lane.way !== 0) line.oneway = true;
      if (lane.left) {
        const d = lineDistances(line.pts);
        const total = d[d.length - 1];
        const m = Math.max(1, Math.round(total / STEP_M));
        const s0 = list[0][3];
        const along = (f: (s: number) => number) => Float32Array.from({ length: m + 1 }, (_, i) => f(s0 + ((list[list.length - 1][3] - s0) * i) / m));
        line.left = along(lane.left);
        if (lane.shoulder) line.shoulder = along(lane.shoulder);
        line.leftStep = total / m;
        line.lanes = lane.lanes;
      }
      tile.lines.push(line);
      const list2 = ends.get(b.id) ?? [];
      for (const atEnd of [false, true]) {
        const e = on[atEnd ? 1 : 0];
        if (e) list2.push({ atEnd, side: lane.way, x: e.q[0], z: e.q[1], s: e.s, level: e.level, line });
      }
      ends.set(b.id, list2);
    }
    run = [];
  };
  let prev = at(0);
  for (let i = 0; i <= n; i++) {
    const s = (b.length * i) / n;
    const q = at(s);
    const [a, c] = [i > 0 && within(rect, prev[0], prev[1]), within(rect, q[0], q[1])];
    if (i > 0 && a !== c) {
      // 邊界上的交點：兩個分塊以相同的方式計算，座標完全一致
      const edge = [rect.minX, rect.maxX].map((v) => (v - prev[0]) / (q[0] - prev[0])).concat([rect.minZ, rect.maxZ].map((v) => (v - prev[1]) / (q[1] - prev[1])));
      const f = edge.filter((v) => v >= 0 && v <= 1).sort((u, v) => (a ? u - v : v - u))[0] ?? 0;
      const s1 = (b.length * (i - 1 + f)) / n;
      const mid: [number, number, number, number] = [prev[0] + (q[0] - prev[0]) * f, prev[1] + (q[1] - prev[1]) * f, prev[2] + (q[2] - prev[2]) * f, s1];
      for (const [k, lo, hi] of [[0, rect.minX, rect.maxX], [1, rect.minZ, rect.maxZ]] as const) for (const v of [lo, hi]) if (Math.abs(mid[k] - v) < 0.01) mid[k] = v;
      run.push(mid);
      if (a) flush();
    }
    if (c) run.push([...q, s]);
    prev = q;
  }
  flush();
}

/** 分塊載入後呼叫一次：換掉重疊的舊線與橋墩，加入大橋的車道線 */
export function addGreatBridges(tile: RoadTile, rect: WorldRect): RoadTile {
  for (const b of greatBridges()) {
    if (!nearBridge(b, rect, 300)) continue;
    // 跨河的既有高架橋只換掉同級的路線；下方穿越與相鄰的道路保留
    const mine = lanesOf(b);
    const replaced = (l: RoadLine) => (l.kind <= RoadKind.minor && b.id !== 'kaoping_bridge') || (l.bridge && l.kind === mine[0].kind);
    tile.lines = tile.lines.flatMap((l) => (l.great || !replaced(l) || !KIND_STYLE[l.kind] ? [l] : cut(l, b)));
    tile.piers = tile.piers.filter((p) => {
      if (b.id === 'kaoping_bridge' && p.kind !== mine[0].kind) return true;
      const at = locate(b, p.x, p.z, b.half(0) + 6);
      if (!at) return true;
      const f = b.at(at.s);
      return Math.abs(f.dx * p.dx + f.dz * p.dz) < PARALLEL || Math.abs(at.u) > b.half(at.s) + 2;
    });
    ends.set(b.id, bridgeEnds(b.id).filter((e) => !within(rect, e.x, e.z)));
    const nodes = new Map<string, [number, number]>();
    for (const lane of mine) {
      const node = (s: number): [number, number] | null => {
        const p = b.at(s);
        const u = lane.merge ? 0 : lane.offset(s) * (lane.way < 0 ? -1 : 1);
        const [x, z] = [p.x - p.dz * u, p.z + p.dx * u];
        if (!within(rect, x, z)) return null;
        const key = `${s}/${lane.merge ? 0 : lane.way}`;
        if (!nodes.has(key)) nodes.set(key, nodeAt(tile.lines, x, z));
        return nodes.get(key)!;
      };
      addLane(tile, rect, b, lane, [node(0), node(b.length)]);
    }
  }
  return tile;
}
