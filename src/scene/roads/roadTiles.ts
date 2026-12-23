/**
 * V5 道路、鐵路與水系向量分塊：二進位解析、類別樣式與帶狀網格產生（純函式，可單元測試）。
 *
 * 分塊格式（little endian，由 tools/world/build_roads_v01.py 產生）：
 *   'RD01' | nLines u32 | nPolys u32
 *   線：kind u8 | 0 u8 | nPts u16 | nPts × (int16 x, int16 z)
 *   面：kind u8 | 0 u8 | nVerts u16 | nIdx u32 | nVerts × (int16 x, int16 z) | nIdx × u16 | （nIdx 為奇數時補 2 位元組）
 * 座標單位 unit_m（0.5 m），相對分塊中心。kind 的 0x80 位元為橋梁。
 */

export const BRIDGE_FLAG = 0x80;

export const RoadKind = {
  motorway: 1,
  trunk: 2,
  primary: 3,
  secondary: 4,
  tertiary: 5,
  residential: 6,
  minor: 7,
  rail: 10,
  lightRail: 11,
  river: 20,
  canal: 21,
  stream: 22,
  waterArea: 30,
  lake: 31,
} as const;

export type RoadTier = 'a' | 'b' | 'c';

export interface KindStyle {
  /** 遊戲中的寬度（m）。地理水平縮 0.5 倍、道路密度變兩倍，寬度取實際約 0.6–0.7 倍以免鋪滿地面 */
  widthM: number;
  /** 細節層級：a＝國道、省道、主要道路、鐵路、河川（遠距離）；b＝縣道、鄉道、運河（中距離）；c＝巷道、小溪（近距離） */
  tier: RoadTier;
  /** 群組：路面、鐵道、水面 */
  group: 'road' | 'rail' | 'water';
}

export const KIND_STYLE: Readonly<Record<number, KindStyle>> = {
  [RoadKind.motorway]: { widthM: 11, tier: 'a', group: 'road' },
  [RoadKind.trunk]: { widthM: 10, tier: 'a', group: 'road' },
  [RoadKind.primary]: { widthM: 10, tier: 'a', group: 'road' },
  [RoadKind.secondary]: { widthM: 8, tier: 'b', group: 'road' },
  [RoadKind.tertiary]: { widthM: 6.5, tier: 'b', group: 'road' },
  [RoadKind.residential]: { widthM: 4.5, tier: 'c', group: 'road' },
  [RoadKind.minor]: { widthM: 4, tier: 'c', group: 'road' },
  [RoadKind.rail]: { widthM: 5, tier: 'a', group: 'rail' },
  [RoadKind.lightRail]: { widthM: 4, tier: 'a', group: 'rail' },
  [RoadKind.river]: { widthM: 14, tier: 'a', group: 'water' },
  [RoadKind.canal]: { widthM: 6, tier: 'b', group: 'water' },
  [RoadKind.stream]: { widthM: 3, tier: 'c', group: 'water' },
};

export interface RoadLine {
  kind: number;
  bridge: boolean;
  /** 世界座標 x0, z0, x1, z1, … */
  pts: Float32Array;
}
export interface WaterArea {
  kind: number;
  /** 世界座標 x0, z0, … */
  verts: Float32Array;
  index: Uint16Array;
}
export interface RoadTile {
  lines: RoadLine[];
  areas: WaterArea[];
}

/** 解析一個分塊；cx, cz 為分塊中心，unit 為座標單位（m） */
export function parseRoadTile(buf: ArrayBuffer, cx: number, cz: number, unit: number): RoadTile {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'RD01') throw new Error(`道路分塊格式不符：${magic}`);
  const nLines = dv.getUint32(4, true);
  const nPolys = dv.getUint32(8, true);
  let o = 12;
  const lines: RoadLine[] = [];
  for (let i = 0; i < nLines; i++) {
    const k = dv.getUint8(o);
    const n = dv.getUint16(o + 2, true);
    o += 4;
    const pts = new Float32Array(n * 2);
    for (let j = 0; j < n; j++) {
      pts[j * 2] = cx + dv.getInt16(o, true) * unit;
      pts[j * 2 + 1] = cz + dv.getInt16(o + 2, true) * unit;
      o += 4;
    }
    lines.push({ kind: k & ~BRIDGE_FLAG, bridge: (k & BRIDGE_FLAG) !== 0, pts });
  }
  const areas: WaterArea[] = [];
  for (let i = 0; i < nPolys; i++) {
    const k = dv.getUint8(o);
    const nv = dv.getUint16(o + 2, true);
    const ni = dv.getUint32(o + 4, true);
    o += 8;
    const verts = new Float32Array(nv * 2);
    for (let j = 0; j < nv; j++) {
      verts[j * 2] = cx + dv.getInt16(o, true) * unit;
      verts[j * 2 + 1] = cz + dv.getInt16(o + 2, true) * unit;
      o += 4;
    }
    const index = new Uint16Array(ni);
    for (let j = 0; j < ni; j++) index[j] = dv.getUint16(o + j * 2, true);
    o += ni * 2 + (ni % 2 ? 2 : 0);
    areas.push({ kind: k & ~BRIDGE_FLAG, verts, index });
  }
  return { lines, areas };
}

/** 帶狀網格輸出（追加寫入，呼叫端預先估計容量或用動態陣列） */
export interface RibbonSink {
  pos: number[];
  /** u：橫向 −1..1；v：沿線距離（m） */
  uv: number[];
  /** 類別代碼與寬度（m） */
  kindW: number[];
  index: number[];
}

export function createSink(): RibbonSink {
  return { pos: [], uv: [], kindW: [], index: [] };
}

/**
 * 沿折線產生帶狀網格：每段先以 stepM 細分（讓網格貼合地形起伏），
 * 轉角用斜接（miter）並限制最大倍率避免尖角爆開。
 * heightAt(x, z, t) 回傳路面高度；t 為該點在折線上的比例（0..1，橋面內插用）。
 * skip(x, z) 為 true 的點會切斷折線（機場場站內不鋪路）。
 */
export function buildRibbon(
  sink: RibbonSink,
  pts: ArrayLike<number>,
  widthM: number,
  kind: number,
  stepM: number,
  heightAt: (x: number, z: number, t: number) => number,
  skip?: (x: number, z: number) => boolean
): void {
  // 1. 細分
  const n0 = pts.length / 2;
  if (n0 < 2) return;
  let total = 0;
  for (let i = 1; i < n0; i++) total += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  if (total < 0.5) return;
  const xs: number[] = [pts[0]];
  const zs: number[] = [pts[1]];
  const ds: number[] = [0];
  let acc = 0;
  for (let i = 1; i < n0; i++) {
    const ax = pts[i * 2 - 2];
    const az = pts[i * 2 - 1];
    const bx = pts[i * 2];
    const bz = pts[i * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const steps = Math.max(1, Math.ceil(len / stepM));
    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      xs.push(ax + (bx - ax) * f);
      zs.push(az + (bz - az) * f);
      ds.push(acc + len * f);
    }
    acc += len;
  }
  // 2. 依 skip 切成多段後逐段輸出
  const half = widthM * 0.5;
  let run: number[] = [];
  const flush = () => {
    if (run.length >= 2) emitRun(sink, run, xs, zs, ds, total, half, kind, widthM, heightAt);
    run = [];
  };
  for (let i = 0; i < xs.length; i++) {
    if (skip && skip(xs[i], zs[i])) flush();
    else run.push(i);
  }
  flush();
}

/**
 * 挖除水面三角網落在 skip 範圍（機場場站）內的部分：跨越邊界的三角形逐次四等分到
 * 邊長小於 minEdgeM，再沿邊界裁切。完全不碰到範圍時原樣回傳。
 */
export function cutArea(
  verts: ArrayLike<number>,
  index: ArrayLike<number>,
  skip: (x: number, z: number) => boolean,
  minEdgeM = 24
): { verts: ArrayLike<number>; index: ArrayLike<number> } {
  const outV: number[] = Array.from(verts);
  const outI: number[] = [];
  const mids = new Map<string, number>();
  const mid = (a: number, b: number): number => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let m = mids.get(key);
    if (m === undefined) {
      m = outV.length / 2;
      outV.push((outV[a * 2] + outV[b * 2]) / 2, (outV[a * 2 + 1] + outV[b * 2 + 1]) / 2);
      mids.set(key, m);
    }
    return m;
  };
  let touched = false;
  const inside = (i: number) => skip(outV[i * 2], outV[i * 2 + 1]);
  const edge = (a: number, b: number) => Math.hypot(outV[a * 2] - outV[b * 2], outV[a * 2 + 1] - outV[b * 2 + 1]);
  /** 邊上每隔 minEdgeM 取樣，避免長三角形跨過場站卻只看頂點 */
  const edgeHits = (a: number, b: number): boolean => {
    const n = Math.ceil(edge(a, b) / minEdgeM);
    for (let s = 1; s < n; s++) {
      const f = s / n;
      if (skip(outV[a * 2] + (outV[b * 2] - outV[a * 2]) * f, outV[a * 2 + 1] + (outV[b * 2 + 1] - outV[a * 2 + 1]) * f)) return true;
    }
    return false;
  };
  /** 二分法求邊與場站邊界的交點（誤差小於 0.2 m），回傳外側的新頂點 */
  const crossing = (p: number, q: number): number => {
    const [o, n] = inside(p) ? [q, p] : [p, q];
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 7; k++) {
      const f = (lo + hi) / 2;
      if (skip(outV[o * 2] + (outV[n * 2] - outV[o * 2]) * f, outV[o * 2 + 1] + (outV[n * 2 + 1] - outV[o * 2 + 1]) * f)) hi = f;
      else lo = f;
    }
    outV.push(outV[o * 2] + (outV[n * 2] - outV[o * 2]) * lo, outV[o * 2 + 1] + (outV[n * 2 + 1] - outV[o * 2 + 1]) * lo);
    return outV.length / 2 - 1;
  };
  const walk = (a: number, b: number, c: number) => {
    const cx = (outV[a * 2] + outV[b * 2] + outV[c * 2]) / 3;
    const cz = (outV[a * 2 + 1] + outV[b * 2 + 1] + outV[c * 2 + 1]) / 3;
    const corners = Number(inside(a)) + Number(inside(b)) + Number(inside(c));
    if (corners === 0 && !skip(cx, cz) && !edgeHits(a, b) && !edgeHits(b, c) && !edgeHits(c, a)) {
      outI.push(a, b, c);
      return;
    }
    touched = true;
    // 場站是矩形（凸形），三個頂點都在內代表整片在內
    if (corners === 3) return;
    if (Math.max(edge(a, b), edge(b, c), edge(c, a)) < minEdgeM) {
      // 沿邊界裁切：依序走訪三邊，保留外側頂點與邊界交點（最多四邊形）
      const poly: number[] = [];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        if (!inside(p)) poly.push(p);
        if (inside(p) !== inside(q)) poly.push(crossing(p, q));
      }
      for (let k = 2; k < poly.length; k++) outI.push(poly[0], poly[k - 1], poly[k]);
      return;
    }
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    walk(a, ab, ca);
    walk(ab, b, bc);
    walk(ca, bc, c);
    walk(ab, bc, ca);
  };
  for (let i = 0; i < index.length; i += 3) walk(index[i], index[i + 1], index[i + 2]);
  return touched ? { verts: outV, index: outI } : { verts, index };
}

function emitRun(
  sink: RibbonSink,
  run: number[],
  xs: number[],
  zs: number[],
  ds: number[],
  total: number,
  half: number,
  kind: number,
  widthM: number,
  heightAt: (x: number, z: number, t: number) => number
): void {
  const base = sink.pos.length / 3;
  const m = run.length;
  for (let r = 0; r < m; r++) {
    const i = run[r];
    const ip = run[Math.max(0, r - 1)];
    const inx = run[Math.min(m - 1, r + 1)];
    // 前後段方向
    let d0x = xs[i] - xs[ip];
    let d0z = zs[i] - zs[ip];
    let d1x = xs[inx] - xs[i];
    let d1z = zs[inx] - zs[i];
    const l0 = Math.hypot(d0x, d0z);
    const l1 = Math.hypot(d1x, d1z);
    if (l0 > 1e-6) {
      d0x /= l0;
      d0z /= l0;
    }
    if (l1 > 1e-6) {
      d1x /= l1;
      d1z /= l1;
    }
    if (l0 <= 1e-6) {
      d0x = d1x;
      d0z = d1z;
    }
    if (l1 <= 1e-6) {
      d1x = d0x;
      d1z = d0z;
    }
    let tx = d0x + d1x;
    let tz = d0z + d1z;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-6) {
      tx = d1x;
      tz = d1z;
    } else {
      tx /= tl;
      tz /= tl;
    }
    // 法線（左側）與斜接倍率（cos 半角的倒數，上限 2.5）
    const nx = -tz;
    const nz = tx;
    const cosHalf = Math.max(0.4, nx * -d1z + nz * d1x);
    const s = half / cosHalf;
    const y = heightAt(xs[i], zs[i], ds[i] / total);
    sink.pos.push(xs[i] + nx * s, y, zs[i] + nz * s, xs[i] - nx * s, y, zs[i] - nz * s);
    sink.uv.push(-1, ds[i], 1, ds[i]);
    sink.kindW.push(kind, widthM, kind, widthM);
  }
  for (let r = 0; r < m - 1; r++) {
    const a = base + r * 2;
    sink.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}
