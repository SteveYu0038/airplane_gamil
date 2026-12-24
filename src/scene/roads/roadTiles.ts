/**
 * V5 道路、鐵路與水系向量分塊：二進位解析、類別樣式與帶狀網格產生（純函式，可單元測試）。
 *
 * 分塊格式（little endian，由 tools/world/build_roads_v06.py 產生，鐵路由 build_railway_v01.py 整理）：
 *   'RD02' | nLines u32 | nPolys u32 | nPiers u32
 *   線：kind u8 | 端點旗標 u8 | nPts u16 | nPts × (int16 x, int16 z)
 *       橋梁另有 nPts × int16 橋面海拔（0.1 m；nPts 為奇數時補 2 位元組）；端點旗標 1＝起點接地、2＝終點接地
 *   橋墩：int16 x, int16 z | int8 dx, int8 dz（橋的走向 × 127）| int16 橋面海拔（0.1 m）| kind u8 | 0 u8 | 0 u16
 *   面：kind u8 | 水位旗標 u8（0 無、1 有、2 有且邊緣不是岸）| nVerts u16 | nIdx u32 |（旗標非 0 時：水位 u16（0.1 m）| 0 u16）| nVerts × (int16 x, int16 z) | nIdx × u16 | （nIdx 為奇數時補 2 位元組）
 * 座標單位 unit_m（0.5 m），相對分塊中心。kind 的 0x80 位元為橋梁。
 */

import type { SignalArm } from './signalPlan';

export const BRIDGE_FLAG = 0x80;

/** 夜間明暗程度寫入頂點屬性「道路類別」的小數部分：kind + dark × DARK_PACK，仍可用四捨五入取回類別 */
export const DARK_PACK = 0.45;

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
  /** 雙線鐵路（電氣化）：兩條軌道共用路基 */
  railDouble: 12,
  lightRailDouble: 13,
  /** 高鐵雙線 */
  highSpeed: 14,
  /** 電氣化的單線鐵路 */
  railWired: 15,
  /** 高鐵車站與側線的單線 */
  highSpeedSingle: 16,
  /** 沒有電車線的雙線鐵路 */
  railPlainDouble: 17,
  river: 20,
  canal: 21,
  stream: 22,
  waterArea: 30,
  lake: 31,
  /** 執行期產生的岸邊帶（河道與湖面的邊緣），資料檔沒有這個值 */
  bank: 32,
  /** 魚塭、鹽田與埤塘 */
  pond: 33,
  /** 執行期產生的塘堤，資料檔沒有這個值 */
  pondBank: 34,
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
  [RoadKind.lightRail]: { widthM: 4.4, tier: 'a', group: 'rail' },
  [RoadKind.railDouble]: { widthM: 9.4, tier: 'a', group: 'rail' },
  [RoadKind.lightRailDouble]: { widthM: 8.4, tier: 'a', group: 'rail' },
  [RoadKind.highSpeed]: { widthM: 11, tier: 'a', group: 'rail' },
  [RoadKind.railWired]: { widthM: 5, tier: 'a', group: 'rail' },
  [RoadKind.highSpeedSingle]: { widthM: 5.8, tier: 'a', group: 'rail' },
  [RoadKind.railPlainDouble]: { widthM: 9.4, tier: 'a', group: 'rail' },
  [RoadKind.river]: { widthM: 14, tier: 'a', group: 'water' },
  [RoadKind.canal]: { widthM: 6, tier: 'b', group: 'water' },
  [RoadKind.stream]: { widthM: 3, tier: 'c', group: 'water' },
};

export const isRailway = (kind: number): boolean => kind >= RoadKind.rail && kind <= RoadKind.railPlainDouble;

export interface RailBed {
  /** 雙線時軌道離中心線的距離（m）；單線為 0。與 build_railway_v01.py 的 OFFSET 一致 */
  offset: number;
  /** 軌距的一半（m） */
  gauge: number;
  /** 混凝土版式軌道；否則為道碴 */
  slab: boolean;
  /** 架設電車線 */
  wired: boolean;
}
/** 軌距：台鐵 1,067 mm，高鐵與捷運 1,435 mm */
export const RAIL_BED: Readonly<Record<number, RailBed>> = {
  [RoadKind.rail]: { offset: 0, gauge: 0.5335, slab: false, wired: false },
  [RoadKind.lightRail]: { offset: 0, gauge: 0.7175, slab: true, wired: false },
  [RoadKind.railDouble]: { offset: 2, gauge: 0.5335, slab: false, wired: true },
  [RoadKind.lightRailDouble]: { offset: 1.9, gauge: 0.7175, slab: true, wired: false },
  [RoadKind.highSpeed]: { offset: 2.25, gauge: 0.7175, slab: true, wired: true },
  [RoadKind.railWired]: { offset: 0, gauge: 0.5335, slab: false, wired: true },
  [RoadKind.highSpeedSingle]: { offset: 0, gauge: 0.7175, slab: true, wired: true },
  [RoadKind.railPlainDouble]: { offset: 2, gauge: 0.5335, slab: false, wired: false },
};

export interface RoadLine {
  kind: number;
  bridge: boolean;
  /** 世界座標 x0, z0, x1, z1, … */
  pts: Float32Array;
  /** 橋梁各點的橋面海拔（m） */
  y?: Float32Array;
  /** 橋梁端點：1＝起點接地、2＝終點接地 */
  ends?: number;
  /** 起點與終點的端面方向（沿線前進的單位向量 x, z, x, z；0＝垂直於自己的走向），由 roadJunctions.ts 填入 */
  joint?: Float32Array;
  /** 起點與終點的節點上最寬道路的半寬（m），由 roadJunctions.ts 填入；路基在節點的高度由此決定 */
  nodeHalf?: [number, number];
  /** 起點與終點的路口範圍（m）：與其他方向的路面相疊的長度，路基在這段維持節點的高度；由 roadJunctions.ts 填入 */
  nodePad?: [number, number];
  /** 該端的路面不可收窄（接橋梁、快速道路或鐵路）：1＝起點、2＝終點，由 roadJunctions.ts 填入 */
  nodeWide?: number;
  /** 沒有接到其他道路的一端：1＝起點、2＝終點，由 roadJunctions.ts 填入；資料切除的隧道在此處進洞 */
  open?: number;
  /** 中央分隔道路的其中一個方向（沿線前進就是行車方向），由 carriageway.ts 填入；國道與快速道路一律單向，不需標示 */
  oneway?: boolean;
  /** 沿線等距（leftStep，約 16 m）的路面左緣離中心線的距離（m）：與對向路面在中央分隔帶切齊，由 carriageway.ts 填入 */
  left?: Float32Array;
  leftStep?: number;
  /** 沿線等距（leftStep）的外側路肩寬（m）：路燈立在路肩外（大型橋梁） */
  shoulder?: Float32Array;
  /** 單向路面的車道數，由 carriageway.ts 填入 */
  lanes?: number;
  /** 機場外環、巡場與聯外道路（airfieldRoads.ts）：可以鋪在機場範圍內 */
  airfield?: boolean;
  /** 大型橋梁的車道線（greatBridgeRoads.ts）：橋體另由 scene/bridges/ 繪製，全線設燈 */
  great?: boolean;
  /** 起點側與終點側的號誌路口（停止線、行人穿越道與時相），由 signalPlan.ts 填入 */
  signals?: [SignalArm | undefined, SignalArm | undefined];
}
export interface BridgePier {
  x: number;
  z: number;
  /** 橋的走向（單位向量） */
  dx: number;
  dz: number;
  /** 橋面海拔（m） */
  y: number;
  kind: number;
  /** 機場外環道路的橋墩（可以在機場範圍邊緣） */
  airfield?: boolean;
}
/** 水道流入地下處的箱涵端牆：沿水道橫斷面的折線（x, z 交錯），水道在行進方向右側 */
export type CulvertWall = Float32Array;
export interface WaterArea {
  kind: number;
  /** 世界座標 x0, z0, … */
  verts: Float32Array;
  index: Uint16Array;
  /** 水位（海拔 m）；湖泊與水庫才有，沒有時依地面高度決定 */
  level?: number;
  /** 疊在河面上的水平水面（堰體上游）：邊緣不是岸，不畫岸邊帶 */
  open?: boolean;
}
export interface RoadTile {
  lines: RoadLine[];
  areas: WaterArea[];
  piers: BridgePier[];
  walls?: CulvertWall[];
  /** 設有號誌的節點（世界座標 x, z, …，與線的端點相同） */
  signals?: Float32Array;
}

/** 解析一個分塊；cx, cz 為分塊中心，unit 為座標單位（m） */
export function parseRoadTile(buf: ArrayBuffer, cx: number, cz: number, unit: number): RoadTile {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'RD02') throw new Error(`道路分塊格式不符：${magic}`);
  const nLines = dv.getUint32(4, true);
  const nPolys = dv.getUint32(8, true);
  const nPiers = dv.getUint32(12, true);
  let o = 16;
  const lines: RoadLine[] = [];
  for (let i = 0; i < nLines; i++) {
    const k = dv.getUint8(o);
    const ends = dv.getUint8(o + 1);
    const n = dv.getUint16(o + 2, true);
    o += 4;
    const pts = new Float32Array(n * 2);
    for (let j = 0; j < n; j++) {
      pts[j * 2] = cx + dv.getInt16(o, true) * unit;
      pts[j * 2 + 1] = cz + dv.getInt16(o + 2, true) * unit;
      o += 4;
    }
    if ((k & BRIDGE_FLAG) === 0) {
      lines.push({ kind: k, bridge: false, pts });
      continue;
    }
    const y = new Float32Array(n);
    for (let j = 0; j < n; j++) y[j] = dv.getInt16(o + j * 2, true) * 0.1;
    o += n * 2 + (n % 2 ? 2 : 0);
    lines.push({ kind: k & ~BRIDGE_FLAG, bridge: true, pts, y, ends });
  }
  const piers: BridgePier[] = [];
  for (let i = 0; i < nPiers; i++, o += 12) {
    const dx = dv.getInt8(o + 4);
    const dz = dv.getInt8(o + 5);
    const l = Math.hypot(dx, dz) || 1;
    piers.push({ x: cx + dv.getInt16(o, true) * unit, z: cz + dv.getInt16(o + 2, true) * unit, dx: dx / l, dz: dz / l, y: dv.getInt16(o + 6, true) * 0.1, kind: dv.getUint8(o + 8) });
  }
  const areas: WaterArea[] = [];
  for (let i = 0; i < nPolys; i++) {
    const k = dv.getUint8(o);
    const flag = dv.getUint8(o + 1);
    const level = flag ? dv.getUint16(o + 8, true) * 0.1 : undefined;
    const nv = dv.getUint16(o + 2, true);
    const ni = dv.getUint32(o + 4, true);
    o += level === undefined ? 8 : 12;
    const verts = new Float32Array(nv * 2);
    for (let j = 0; j < nv; j++) {
      verts[j * 2] = cx + dv.getInt16(o, true) * unit;
      verts[j * 2 + 1] = cz + dv.getInt16(o + 2, true) * unit;
      o += 4;
    }
    const index = new Uint16Array(ni);
    for (let j = 0; j < ni; j++) index[j] = dv.getUint16(o + j * 2, true);
    o += ni * 2 + (ni % 2 ? 2 : 0);
    areas.push({ kind: k & ~BRIDGE_FLAG, verts, index, level, ...(flag === 2 ? { open: true } : {}) });
  }
  return { lines, areas, piers };
}

/** 解析號誌節點（world/signals_v01.bin，由 tools/world/build_signals_v01.py 產生）：分塊鍵值 → 相對分塊中心的座標（0.5 m） */
export function parseSignals(buf: ArrayBuffer): Map<string, Int16Array> {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'SG01') throw new Error(`號誌資料格式不符：${magic}`);
  const n = dv.getUint32(4, true);
  const out = new Map<string, Int16Array>();
  let o = 8 + n * 8;
  for (let i = 0; i < n; i++) {
    const count = dv.getUint32(12 + i * 8, true);
    out.set(`${dv.getInt16(8 + i * 8, true)}_${dv.getInt16(10 + i * 8, true)}`, new Int16Array(buf, o, count * 2));
    o += count * 4;
  }
  return out;
}

/** 帶狀網格輸出（追加寫入，呼叫端預先估計容量或用動態陣列） */
export interface RibbonSink {
  pos: number[];
  /** u：橫向 −1..1；v：沿線距離（m） */
  uv: number[];
  /** 類別代碼（小數部分為夜間明暗，見 roadLight.ts）與路燈光色（0 暖、1 白） */
  kindW: number[];
  index: number[];
}

export function createSink(): RibbonSink {
  return { pos: [], uv: [], kindW: [], index: [] };
}

/** 檢查是否進入 skip 範圍的間距（m） */
const SKIP_CHECK_M = 12;

export interface RibbonOptions {
  /** true 的點會切斷折線（機場場站內不鋪路） */
  skip?: (x: number, z: number, s: number) => boolean;
  /** 左右兩側各自貼地（平面道路、山溪），沿斜坡時不會半邊埋進山坡；橋面維持橫向水平 */
  drape?: boolean;
  /** 兩端的端面方向（RoadLine.joint），與相接的線共用時轉折處不留缺口 */
  joint?: ArrayLike<number>;
  /**
   * 地形格點間距（m）：改在地形三角形的邊（x、z、x＋z 為間距整數倍處）切分，不用 stepM。
   * 每一小段都落在同一個三角形內，中心線與地面完全一致，不會被中間隆起的地面蓋住。
   */
  gridM?: number;
  /** 地形格線的起點（離島各自的地形不對齊世界原點） */
  gridAt?: readonly [number, number];
  /** 另外要設頂點的位置（沿線距離）：路面在此變坡 */
  stops?: readonly number[];
  /** 夜間明暗程度（0＝全線設燈、1＝不設燈）；水面與鐵路不給 */
  dark?: (x: number, z: number) => number;
  /** 路燈光色（0 暖、1 白） */
  white?: number;
}

/**
 * 沿折線產生帶狀網格：每段先細分（讓網格貼合地形起伏），
 * 轉角用斜接（miter）並限制最大倍率避免尖角爆開。
 * heightAt(x, z, t) 回傳路面高度；t 為該點在折線上的比例（0..1，橋面內插用）。
 */
export function buildRibbon(
  sink: RibbonSink,
  pts: ArrayLike<number>,
  widthM: number | ((s: number) => number),
  kind: number,
  stepM: number,
  heightAt: (x: number, z: number, t: number) => number,
  { skip, drape = false, joint, gridM = 0, gridAt = [0, 0], stops, dark, white = 0 }: RibbonOptions = {}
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
    const cuts = gridM > 0 ? gridCuts(ax - gridAt[0], az - gridAt[1], bx - gridAt[0], bz - gridAt[1], len, gridM) : evenCuts(len, stepM);
    for (const f of stops?.length ? withStops(cuts, stops, acc, len) : cuts) {
      xs.push(ax + (bx - ax) * f);
      zs.push(az + (bz - az) * f);
      ds.push(acc + len * f);
    }
    acc += len;
  }
  // 2. 依 skip 切成多段後逐段輸出；切點以二分法求到 0.2 m 內，接在範圍邊緣
  const last = xs.length - 1;
  const emit = (run: number[]) => {
    if (run.length >= 2) emitRun(sink, run, xs, zs, ds, total, last, typeof widthM === 'number' ? () => widthM * 0.5 : (s) => widthM(s) * 0.5, kind, white, heightAt, drape, joint, dark);
  };
  if (!skip) {
    emit(xs.map((_, i) => i));
    return;
  }
  let open = !skip(xs[0], zs[0], 0);
  let run: number[] = open ? [0] : [];
  for (let i = 1; i <= last; i++) {
    const [ax, az, dx, dz] = [xs[i - 1], zs[i - 1], xs[i] - xs[i - 1], zs[i] - zs[i - 1]];
    const n = Math.max(1, Math.ceil((ds[i] - ds[i - 1]) / SKIP_CHECK_M));
    for (let k = 1; k <= n; k++) {
      if (!skip(ax + (dx * k) / n, az + (dz * k) / n, ds[i - 1] + ((ds[i] - ds[i - 1]) * k) / n) === open) continue;
      let lo = (k - 1) / n;
      let hi = k / n;
      for (let b = 0; b < 6; b++) {
        const f = (lo + hi) / 2;
        if (!skip(ax + dx * f, az + dz * f, ds[i - 1] + (ds[i] - ds[i - 1]) * f) === open) lo = f;
        else hi = f;
      }
      const f = open ? lo : hi;
      // 切點與相鄰頂點幾乎重合時不另加
      if ((open ? f : 1 - f) * (ds[i] - ds[i - 1]) > 0.3) {
        xs.push(ax + dx * f);
        zs.push(az + dz * f);
        ds.push(ds[i - 1] + (ds[i] - ds[i - 1]) * f);
        run.push(xs.length - 1);
      }
      if (open) {
        emit(run);
        run = [];
      }
      open = !open;
    }
    if (open) run.push(i);
  }
  emit(run);
}

/** 線段切分點（0～1，含終點）：等分成不超過 stepM 的小段 */
function evenCuts(len: number, stepM: number): number[] {
  const n = Math.max(1, Math.ceil(len / stepM));
  return Array.from({ length: n }, (_, i) => (i + 1) / n);
}

/** 加入線段（起點的沿線距離 from、長 len）內的指定位置；太靠近端點的不加 */
function withStops(cuts: readonly number[], stops: readonly number[], from: number, len: number): number[] {
  const own = stops.map((s) => (s - from) / len).filter((f) => f * len > 0.3 && (1 - f) * len > 0.3);
  return own.length ? [...cuts, ...own].sort((p, q) => p - q) : [...cuts];
}

/** 線段切分點（0～1，含終點）：與地形三角形各邊的交點；相距不到 0.5 m 的合併 */
function gridCuts(ax: number, az: number, bx: number, bz: number, len: number, gridM: number): number[] {
  const cuts: number[] = [];
  for (const [a, b] of [[ax, bx], [az, bz], [ax + az, bx + bz]]) {
    const lo = Math.min(a, b) / gridM;
    const hi = Math.max(a, b) / gridM;
    for (let k = Math.floor(lo) + 1; k < hi; k++) cuts.push((k * gridM - a) / (b - a));
  }
  cuts.sort((p, q) => p - q);
  const gap = 0.5 / len;
  const out: number[] = [];
  let last = 0;
  for (const c of cuts) {
    if (c - last < gap || 1 - c < gap) continue;
    out.push(c);
    last = c;
  }
  out.push(1);
  return out;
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

/**
 * 把三角網細分到所有邊都不超過 maxEdgeM（共用邊的切點相同，不會產生裂縫），讓水面貼合地形。
 */
export function subdivideArea(
  verts: ArrayLike<number>,
  index: ArrayLike<number>,
  maxEdgeM: number
): { verts: ArrayLike<number>; index: ArrayLike<number> } {
  const v: number[] = Array.from(verts);
  let tris: number[] = Array.from(index);
  const max2 = maxEdgeM * maxEdgeM;
  const long = (a: number, b: number) => (v[a * 2] - v[b * 2]) ** 2 + (v[a * 2 + 1] - v[b * 2 + 1]) ** 2 > max2;
  let changed = false;
  for (let pass = 0; pass < 12; pass++) {
    const mids = new Map<number, number>();
    const mid = (a: number, b: number): number => {
      const key = a < b ? a * 1e7 + b : b * 1e7 + a;
      let m = mids.get(key);
      if (m === undefined) {
        m = v.length / 2;
        v.push((v[a * 2] + v[b * 2]) / 2, (v[a * 2 + 1] + v[b * 2 + 1]) / 2);
        mids.set(key, m);
      }
      return m;
    };
    const out: number[] = [];
    let any = false;
    for (let i = 0; i < tris.length; i += 3) {
      // 轉到固定順序：長邊數 1 時長邊為 ab；2 時短邊為 ca
      let a = tris[i];
      let b = tris[i + 1];
      let c = tris[i + 2];
      let n = 0;
      for (let r = 0; r < 3; r++) {
        const ab = long(a, b);
        const bc = long(b, c);
        const ca = long(c, a);
        n = Number(ab) + Number(bc) + Number(ca);
        if (n === 0 || n === 3 || (n === 1 && ab) || (n === 2 && !ca)) break;
        [a, b, c] = [b, c, a];
      }
      if (n === 0) {
        out.push(a, b, c);
        continue;
      }
      any = true;
      const mab = mid(a, b);
      if (n === 1) {
        out.push(a, mab, c, mab, b, c);
        continue;
      }
      const mbc = mid(b, c);
      if (n === 2) {
        out.push(mab, b, mbc, a, mab, mbc, a, mbc, c);
        continue;
      }
      const mca = mid(c, a);
      out.push(a, mab, mca, mab, b, mbc, mca, mbc, c, mab, mbc, mca);
    }
    tris = out;
    if (!any) break;
    changed = true;
  }
  return changed ? { verts: v, index: tris } : { verts, index };
}

/**
 * 找出水面的岸線：只屬於一個三角形的邊，串成折線（世界座標 x, z, …）。
 * 沿折線前進時水面固定在左側（帶狀網格 u < 0 的一側），岸邊帶才知道哪一側是陸地。
 * 相鄰多邊形的共用邊（同一條河常拆成多個多邊形）與分塊邊界上的切口不是岸，會略過。
 */
export function shoreLines(areas: ReadonlyArray<{ verts: ArrayLike<number>; index: ArrayLike<number> }>, onTileEdge: (x: number, z: number) => boolean): number[][] {
  // 頂點以 0.5 m 對齊後編號（座標範圍 ±524 km 內可用整數精確表示）
  const ids = new Map<number, number>();
  const px: number[] = [];
  const pz: number[] = [];
  const idOf = (x: number, z: number): number => {
    const key = (Math.round(x * 2) + 0x100000) * 0x200000 + (Math.round(z * 2) + 0x100000);
    let id = ids.get(key);
    if (id === undefined) {
      id = px.length;
      ids.set(key, id);
      px.push(x);
      pz.push(z);
    }
    return id;
  };
  /** 無向邊 → 走向（起點 id × 2^21 ＋ 終點 id）；出現兩次以上為 −1（共用邊） */
  const edges = new Map<number, number>();
  for (const a of areas) {
    const n = a.verts.length / 2;
    const vid = new Int32Array(n);
    for (let i = 0; i < n; i++) vid[i] = idOf(a.verts[i * 2], a.verts[i * 2 + 1]);
    for (let i = 0; i < a.index.length; i += 3) {
      // 統一繞向，讓水面固定在折線的左側（法線側）
      const [i0, i1, i2] = [a.index[i], a.index[i + 1], a.index[i + 2]];
      const v = a.verts;
      const area = (v[i1 * 2] - v[i0 * 2]) * (v[i2 * 2 + 1] - v[i0 * 2 + 1]) - (v[i1 * 2 + 1] - v[i0 * 2 + 1]) * (v[i2 * 2] - v[i0 * 2]);
      const tri = area < 0 ? [i0, i2, i1] : [i0, i1, i2];
      for (let e = 0; e < 3; e++) {
        const p = vid[tri[e]];
        const q = vid[tri[(e + 1) % 3]];
        if (p === q) continue;
        const k = p < q ? p * 0x200000 + q : q * 0x200000 + p;
        edges.set(k, edges.has(k) ? -1 : p * 0x200000 + q);
      }
    }
  }
  const next = new Map<number, number[]>();
  const starts = new Set<number>();
  const ends = new Set<number>();
  for (const e of edges.values()) {
    if (e < 0) continue;
    const p = Math.floor(e / 0x200000);
    const q = e % 0x200000;
    if (onTileEdge(px[p], pz[p]) && onTileEdge(px[q], pz[q])) continue;
    const list = next.get(p);
    if (list) list.push(q);
    else next.set(p, [q]);
    starts.add(p);
    ends.add(q);
  }
  for (const q of ends) starts.delete(q);
  // 先走有明確起點的折線，剩下的是封閉環
  const lines: number[][] = [];
  for (const from of [...starts, ...next.keys()]) {
    const line = [px[from], pz[from]];
    for (let cur = from; ; ) {
      const to = next.get(cur)?.pop();
      if (to === undefined) break;
      line.push(px[to], pz[to]);
      cur = to;
    }
    if (line.length >= 4) lines.push(line);
  }
  return lines;
}

/**
 * 水面多邊形的涵蓋格（cellM 公尺，範圍取多邊形外框）：判斷河道中心線是否已被水面涵蓋，
 * 以及房屋、樹木避開湖泊與寬河道。以掃描線填滿三角形，細長三角形也不會多算。
 */
export function areaMask(areas: ReadonlyArray<{ verts: ArrayLike<number>; index: ArrayLike<number> }>, cellM = 10): (x: number, z: number) => boolean {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const a of areas) {
    for (let i = 0; i < a.verts.length; i += 2) {
      minX = Math.min(minX, a.verts[i]);
      maxX = Math.max(maxX, a.verts[i]);
      minZ = Math.min(minZ, a.verts[i + 1]);
      maxZ = Math.max(maxZ, a.verts[i + 1]);
    }
  }
  if (!(maxX > minX && maxZ > minZ)) return () => false;
  const nx = Math.ceil((maxX - minX) / cellM);
  const nz = Math.ceil((maxZ - minZ) / cellM);
  const bits = new Uint8Array((nx * nz + 7) >> 3);
  for (const a of areas) {
    const v = a.verts;
    for (let i = 0; i < a.index.length; i += 3) {
      const t = [a.index[i], a.index[i + 1], a.index[i + 2]];
      const z0 = Math.min(v[t[0] * 2 + 1], v[t[1] * 2 + 1], v[t[2] * 2 + 1]);
      const z1 = Math.max(v[t[0] * 2 + 1], v[t[1] * 2 + 1], v[t[2] * 2 + 1]);
      const j1 = Math.min(nz - 1, Math.floor((z1 - minZ) / cellM - 0.5));
      for (let j = Math.max(0, Math.ceil((z0 - minZ) / cellM - 0.5)); j <= j1; j++) {
        const z = minZ + (j + 0.5) * cellM;
        let x0 = Infinity;
        let x1 = -Infinity;
        for (let e = 0; e < 3; e++) {
          const p = t[e] * 2;
          const q = t[(e + 1) % 3] * 2;
          const za = v[p + 1];
          const zb = v[q + 1];
          if (za === zb || (z < za && z < zb) || (z > za && z > zb)) continue;
          const x = v[p] + ((v[q] - v[p]) * (z - za)) / (zb - za);
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
        }
        const i1 = Math.min(nx - 1, Math.floor((x1 - minX) / cellM - 0.5));
        for (let k = Math.max(0, Math.ceil((x0 - minX) / cellM - 0.5)); k <= i1; k++) {
          const n = j * nx + k;
          bits[n >> 3] |= 1 << (n & 7);
        }
      }
    }
  }
  return (x, z) => {
    const i = Math.floor((x - minX) / cellM);
    const j = Math.floor((z - minZ) / cellM);
    if (i < 0 || j < 0 || i >= nx || j >= nz) return false;
    const n = j * nx + i;
    return (bits[n >> 3] & (1 << (n & 7))) !== 0;
  };
}

function emitRun(
  sink: RibbonSink,
  run: number[],
  xs: number[],
  zs: number[],
  ds: number[],
  total: number,
  last: number,
  half: (s: number) => number,
  kind: number,
  white: number,
  heightAt: (x: number, z: number, t: number) => number,
  drape: boolean,
  joint?: ArrayLike<number>,
  dark?: (x: number, z: number) => number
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
    // 線的兩端：與相接的線共用端面
    const j = i === 0 ? 0 : i === last ? 2 : -1;
    if (joint && j >= 0 && (joint[j] !== 0 || joint[j + 1] !== 0)) {
      tx = joint[j];
      tz = joint[j + 1];
    }
    // 法線（行進方向右側，u＝−1）與斜接倍率（cos 半角的倒數，上限 2.5）
    const nx = -tz;
    const nz = tx;
    const cosHalf = Math.max(0.4, nx * -d1z + nz * d1x);
    const s = half(ds[i]) / cosHalf;
    const [rx, rz, lx, lz] = [xs[i] + nx * s, zs[i] + nz * s, xs[i] - nx * s, zs[i] - nz * s];
    const t = ds[i] / total;
    const y = drape ? 0 : heightAt(xs[i], zs[i], t);
    sink.pos.push(rx, drape ? heightAt(rx, rz, t) : y, rz, lx, drape ? heightAt(lx, lz, t) : y, lz);
    sink.uv.push(-1, ds[i], 1, ds[i]);
    const code = kind + (dark ? dark(xs[i], zs[i]) * DARK_PACK : 0);
    sink.kindW.push(code, white, code, white);
  }
  for (let r = 0; r < m - 1; r++) {
    const a = base + r * 2;
    sink.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}
