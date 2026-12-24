import { drivable, isOneWay, laneCount } from './carriageway';
import { RoadKind, type RoadLine } from './roadTiles';
import { CAR_GAP_M, SCOOTER_GAP_M, laneCapacity, simulateLane, travelTime, type FlowStop } from './signalFlow';
import { SIGNAL_CYCLE_S, stopOffset } from './signalPlan';

/**
 * 道路車流的規劃（純函式，可單元測試）。
 *
 * 1. 把同一條路在節點切開的線接成「路線」（最長約 4 km），車輛沿路線行駛，經過節點時不會消失。
 * 2. 路線每 PATH_STEP_M 取一點，存成 x、y、z 與「車流密度＋行車範圍半寬」；x、z 為兩側路面邊線的中央，同一份資料給 CPU（近處車輛）與著色器（遠處車輛與車燈）使用。
 * 3. 每一輛車的位置只由時間決定：s = (起始相位 + 車速 × 時間) mod 路線長；沿線有號誌的車道改查「時間 → 位置」的表格
 *    （signalFlow.ts）。CPU 與著色器各自計算，結果相同。
 *
 * 車流密度為遊戲設定（需驗證）；依據與推算見 docs/road-traffic-r6m.md。
 */

export const PATH_STEP_M = 8;
/** 每點的欄位：x, y, z（相對分塊中心）、densityHalf（見 packPath） */
export const PATH_STRIDE = 4;
const ROUTE_MAX_M = 4000;
/** 短於此長度的路線不放車（m）：車輛剛出現就到盡頭 */
export const ROUTE_MIN_M = 90;
/** 時間的循環（秒）：車速調整成在循環內剛好跑完整數圈，循環時不會跳動 */
export const CYCLE_S = 3600;

/** 車種 */
export const VEHICLE = { sedan: 0, suv: 1, van: 2, truck: 3, trailer: 4, bus: 5, scooter: 6 } as const;
export type VehicleKind = (typeof VEHICLE)[keyof typeof VEHICLE];
/** 各車種的長、寬、高（m） */
export const VEHICLE_SIZE: ReadonlyArray<readonly [number, number, number]> = [
  [4.6, 1.8, 1.45],
  [4.5, 1.83, 1.66],
  [5.3, 1.75, 2.35],
  [8.6, 2.45, 3.3],
  [16.2, 2.5, 3.95],
  [11.9, 2.5, 3.25],
  [1.85, 0.7, 1.62],
];

export const hasTraffic = (kind: number): boolean => kind >= RoadKind.motorway && kind <= RoadKind.tertiary;
const isExpress = (kind: number): boolean => kind <= RoadKind.trunk;

/** 每公里、每一行車方向的車輛數（市區）；汽車與機車分開 */
const CARS_PER_KM: Readonly<Record<number, number>> = { [RoadKind.motorway]: 45, [RoadKind.trunk]: 32, [RoadKind.primary]: 24, [RoadKind.secondary]: 13, [RoadKind.tertiary]: 6 };
const SCOOTERS_PER_KM: Readonly<Record<number, number>> = { [RoadKind.primary]: 15, [RoadKind.secondary]: 11, [RoadKind.tertiary]: 7 };
/** 農地與山區相對於市區的比例 */
const RURAL: Readonly<Record<number, number>> = { [RoadKind.motorway]: 0.55, [RoadKind.trunk]: 0.38, [RoadKind.primary]: 0.22, [RoadKind.secondary]: 0.18, [RoadKind.tertiary]: 0.16 };
const WILD: Readonly<Record<number, number>> = { [RoadKind.motorway]: 0.42, [RoadKind.trunk]: 0.22, [RoadKind.primary]: 0.06, [RoadKind.secondary]: 0.045, [RoadKind.tertiary]: 0.04 };

/** 相對密度 0～1；dark 為 roadLight.ts 的明暗程度（0＝市區、約 0.5＝農地、1＝山區） */
export function trafficRatio(kind: number, dark: number): number {
  const [r, w] = [RURAL[kind] ?? 0, WILD[kind] ?? 0];
  return dark < 0.5 ? 1 + (r - 1) * dark * 2 : r + (w - r) * (dark - 0.5) * 2;
}

/** 車速（km/h）：市區、郊區、山區 */
const SPEED: Readonly<Record<number, readonly [number, number, number]>> = {
  [RoadKind.motorway]: [88, 98, 92],
  [RoadKind.trunk]: [72, 80, 72],
  [RoadKind.primary]: [44, 60, 42],
  [RoadKind.secondary]: [40, 54, 38],
  [RoadKind.tertiary]: [36, 46, 34],
};

/** 一條路線由哪些線組成；back 為 true 表示與該線的資料方向相反 */
export interface RouteLeg {
  line: number;
  back: boolean;
}

export type Onward = (line: number, atEnd: boolean) => { line: number; atEnd: boolean } | null;

const lengthOf = (ln: RoadLine): number => {
  let l = 0;
  for (let i = 2; i < ln.pts.length; i += 2) l += Math.hypot(ln.pts[i] - ln.pts[i - 2], ln.pts[i + 1] - ln.pts[i - 1]);
  return l;
};

/** 把相接的線串成路線。onward 為 JunctionPlanner.onward：沿路線走過節點後接續的線 */
export class RouteChainer {
  readonly routes: RouteLeg[][] = [];
  private readonly used: Uint8Array;
  private next = 0;

  constructor(
    private readonly lines: readonly RoadLine[],
    private readonly onward: Onward
  ) {
    this.used = new Uint8Array(lines.length);
  }

  /** 分幀執行；late 回傳 true 時先停下。全部完成回傳 true */
  step(late: () => boolean): boolean {
    while (this.next < this.lines.length) {
      const i = this.next++;
      if (this.used[i] || !hasTraffic(this.lines[i].kind)) continue;
      this.used[i] = 1;
      let left = ROUTE_MAX_M - lengthOf(this.lines[i]);
      const legs: RouteLeg[] = [{ line: i, back: false }];
      left = this.extend(legs, left, true);
      this.extend(legs, left, false);
      this.routes.push(legs);
      if ((this.next & 15) === 0 && late()) return false;
    }
    return true;
  }

  private extend(legs: RouteLeg[], left: number, ahead: boolean): number {
    const first = this.lines[legs[0].line];
    const [express, oneWay] = [isExpress(first.kind), isOneWay(first)];
    while (left > 0) {
      const at = ahead ? legs[legs.length - 1] : legs[0];
      const to = this.onward(at.line, at.back !== ahead);
      if (!to || this.used[to.line] || !hasTraffic(this.lines[to.line].kind) || isExpress(this.lines[to.line].kind) !== express || isOneWay(this.lines[to.line]) !== oneWay) break;
      // 往前：由起點進入為順向；往後：由終點進入為順向
      const back = to.atEnd === ahead;
      if (oneWay && back) break;
      this.used[to.line] = 1;
      left -= lengthOf(this.lines[to.line]);
      if (ahead) legs.push({ line: to.line, back });
      else legs.unshift({ line: to.line, back });
    }
    return left;
  }
}

/** density 0～1 與行車範圍的半寬（m）合成一個數；density 為 0 的地方不顯示車輛（隧道、機場、地標場地） */
export const packPath = (density: number, half: number): number => Math.round(Math.max(0, Math.min(1, density)) * 100) + Math.min(half, 9.9) * 0.1;
export const unpackDensity = (w: number): number => Math.floor(w) / 100;
export const unpackHalf = (w: number): number => (w - Math.floor(w)) * 10;

export interface Route {
  /** 第一點在分塊資料中的編號；共 n + 1 點 */
  offset: number;
  n: number;
  total: number;
  /** 密度為 1 時對應的道路類別 */
  kind: number;
  /** 單向路面的車道數；0＝一條線含雙向 */
  lanes: number;
}

/** 沿一條線的路面：高度、寬度，以及不顯示車輛的位置 */
export interface LineSurface {
  height(s: number, x: number, z: number): number;
  width(s: number): number;
  hidden(s: number, x: number, z: number): boolean;
}

/** 路線的車道數：依長度取最多的一種 */
export function routeLanes(legs: readonly RouteLeg[], lines: readonly RoadLine[]): number {
  const km = [0, 0, 0, 0];
  for (const { line } of legs) km[laneCount(lines[line])] += lengthOf(lines[line]);
  return km.indexOf(Math.max(...km));
}

/** 路線全長（m） */
export const routeTotal = (legs: readonly RouteLeg[], lines: readonly RoadLine[]): number => legs.reduce((a, l) => a + lengthOf(lines[l.line]), 0);

/** 沿路線取樣，寫入 out 的 route.offset 起 n + 1 點，座標相對於 (ox, oz) */
export function sampleRoute(
  legs: readonly RouteLeg[],
  lines: readonly RoadLine[],
  surfaceOf: (line: number) => LineSurface,
  dark: (line: number, x: number, z: number) => number,
  out: Float32Array,
  { offset, n, total, kind }: Route,
  ox: number,
  oz: number
): void {
  const step = total / n;
  let k = 0;
  let from = 0;
  legs.forEach((leg, j) => {
    const ln = lines[leg.line];
    const p = ln.pts;
    const m = p.length / 2;
    const surf = surfaceOf(leg.line);
    const len = lengthOf(ln);
    const scale = CARS_PER_KM[ln.kind] / CARS_PER_KM[kind];
    let s0 = 0;
    for (let i = 1; i < m; i++) {
      const [a, b] = leg.back ? [m - i, m - 1 - i] : [i - 1, i];
      const [ax, az, bx, bz] = [p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]];
      const l = Math.hypot(bx - ax, bz - az);
      const lastSeg = j === legs.length - 1 && i === m - 1;
      while (k <= n && (k * step <= from + s0 + l || (lastSeg && k <= n))) {
        const f = l > 0 ? Math.max(0, Math.min(1, (k * step - from - s0) / l)) : 0;
        const [x, z] = [ax + (bx - ax) * f, az + (bz - az) * f];
        const along = Math.min(len, s0 + l * f);
        const s = leg.back ? len - along : along;
        const o = (offset + k) * PATH_STRIDE;
        // 右側為 (−dz, dx)；反向的路段一定是雙向道路，沒有偏移
        const [shift, half] = drivable(ln, s, surf.width(s) * 0.5);
        out[o] = x - ox - (l > 0 ? (bz - az) / l : 0) * shift;
        out[o + 1] = surf.height(s, x, z);
        out[o + 2] = z - oz + (l > 0 ? (bx - ax) / l : 0) * shift;
        out[o + 3] = packPath(surf.hidden(s, x, z) ? 0 : trafficRatio(ln.kind, dark(leg.line, x, z)) * scale, half);
        k++;
      }
      s0 += l;
    }
    from += len;
  });
}

/** 可重複的亂數（mulberry32） */
export function random(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 路線上的停止線，兩個行車方向分開；位置沿各自的行車方向計算 */
export interface RouteStops {
  cars: FlowStop[];
  scooters: FlowStop[];
}
/** 離路線起點太近的停止線不停車（m）：車輛還沒完全出現 */
const STOP_MIN_M = 20;

export function routeStops(legs: readonly RouteLeg[], lines: readonly RoadLine[]): [RouteStops, RouteStops] {
  const total = routeTotal(legs, lines);
  const out: [RouteStops, RouteStops] = [{ cars: [], scooters: [] }, { cars: [], scooters: [] }];
  let from = 0;
  for (const { line, back } of legs) {
    const ln = lines[line];
    const len = lengthOf(ln);
    for (const atEnd of [false, true]) {
      const a = ln.signals?.[atEnd ? 1 : 0];
      if (!a?.inbound) continue;
      // 車輛朝這一端行駛：線的終點為順向，起點為反向
      const ahead = atEnd !== back;
      const node = from + (atEnd !== back ? len : 0);
      for (const [list, scooter] of [[out[ahead ? 0 : 1].cars, false], [out[ahead ? 0 : 1].scooters, true]] as const) {
        const off = Math.min(len * 0.6, a.base + stopOffset(a.marks, scooter));
        const s = ahead ? node - off : total - node - off;
        if (s > STOP_MIN_M) list.push({ s, greenAt: a.greenAt, greenS: a.greenS });
      }
    }
    from += len;
  }
  for (const d of out) for (const l of [d.cars, d.scooters]) l.sort((a, b) => a.s - b.s);
  return out;
}

/** 車速欄位的絕對值不小於此數時為查表：FLOW_CODE + 表格的週期數 + 16 × 第幾個週期進入 */
export const FLOW_CODE = 1000;

/** 每輛車的欄位：起始相位（m；查表時為表格中的起點）、車速（m/s，負值為反向）、橫向位置（行車範圍半寬的倍率，右側為正）、出現門檻、車種、車色 */
export const CAR_STRIDE = 6;

interface Lane {
  /** 行車方向：1＝沿路線、−1＝反向 */
  dir: 1 | -1;
  /** 離中央的位置（行車範圍半寬的倍率，行進方向右側為正） */
  at: number;
  share: number;
  /** 相對於該路段車速 */
  pace: number;
  /** 大型車的倍率：國道大型車靠右行駛 */
  heavy: number;
}
/** 單向路面依車道數（1～3）由左至右；一條線含雙向的道路每方向一車道 */
const ONE_WAY: ReadonlyArray<readonly Lane[]> = [
  [{ dir: 1, at: 0, share: 1, pace: 1, heavy: 1 }],
  [
    { dir: 1, at: -0.5, share: 0.52, pace: 1.05, heavy: 0.4 },
    { dir: 1, at: 0.5, share: 0.48, pace: 0.93, heavy: 1.6 },
  ],
  [
    { dir: 1, at: -0.667, share: 0.31, pace: 1.07, heavy: 0.15 },
    { dir: 1, at: 0, share: 0.37, pace: 1, heavy: 0.9 },
    { dir: 1, at: 0.667, share: 0.32, pace: 0.9, heavy: 1.9 },
  ],
];
const TWO_WAY: readonly Lane[] = [
  { dir: 1, at: 0.5, share: 1, pace: 1, heavy: 1 },
  { dir: -1, at: 0.5, share: 1, pace: 0.96, heavy: 1 },
];

/** 車色：0～1 對應 vehicleMeshes.ts 的色票；計程車（黃色）另外標記為 2 */
export const TAXI = 2;

/** 國道重型車（大貨車、聯結車）占延車公里約一成；其餘道路較低 */
function pickVehicle(r: number, kind: number, heavy: number, dark: number): VehicleKind {
  const express = isExpress(kind);
  const trailer = (kind === RoadKind.motorway ? 0.055 : express ? 0.035 : 0.01) * heavy;
  const truck = (kind === RoadKind.motorway ? 0.045 : 0.04) * heavy;
  const bus = express ? 0.018 : kind === RoadKind.tertiary ? 0.01 : 0.035 * (1 - dark * 0.7);
  const van = 0.11 + dark * 0.08;
  let t = trailer;
  if (r < t) return VEHICLE.trailer;
  if (r < (t += truck)) return VEHICLE.truck;
  if (r < (t += bus)) return VEHICLE.bus;
  if (r < (t += van)) return VEHICLE.van;
  return r < t + (1 - t) * 0.52 ? VEHICLE.sedan : VEHICLE.suv;
}

/** 在一條路線上安排車輛；density 為沿線最大的相對密度、dark 為沿線平均。有號誌的車道把時間表格加到 tables */
export function placeCars(out: number[], route: Route, density: number, dark: number, seed: number, stops?: readonly [RouteStops, RouteStops], tables: Float32Array[] = []): void {
  const { total, kind } = route;
  if (total < ROUTE_MIN_M || density <= 0) return;
  const rnd = random(seed);
  const [city, open, hill] = SPEED[kind];
  const kmh = dark < 0.5 ? city + (open - city) * dark * 2 : open + (hill - open) * (dark - 0.5) * 2;
  let used = 0;
  /** 沿線有號誌：模擬一個週期的車流，其他週期進入的車輛走同一份表格 */
  const signals = (perKm: number, l: Lane, scooter: boolean, lights: readonly FlowStop[]) => {
    const speed = ((kmh * l.pace) / 3.6) * (0.97 + rnd() * 0.06);
    const want = ((total / 1000) * perKm * l.share * density * SIGNAL_CYCLE_S) / travelTime(lights, total, speed);
    const gap = scooter ? SCOOTER_GAP_M : CAR_GAP_M;
    const n = Math.min(Math.floor(want + rnd()), laneCapacity(lights, scooter ? 0.3 : 6, speed, gap));
    if (!n) return;
    const types = Array.from({ length: n }, () => (scooter ? VEHICLE.scooter : pickVehicle(rnd(), kind, l.heavy, dark)));
    const shift = rnd();
    const flow = simulateLane(
      types.map((t, j) => ({ length: scooter ? 0.3 : VEHICLE_SIZE[t][0], enter: ((j + 0.15 + 0.7 * ((shift + j * 0.618) % 1)) * SIGNAL_CYCLE_S) / n })),
      lights,
      total,
      speed,
      gap
    );
    const samples = flow.table.length / n;
    // 車流量較低的路段與時段，由綠燈末段才到的車開始減少，車隊中間才不會有空缺
    const end = (((lights[0].greenAt + lights[0].greenS - lights[0].s / speed) / SIGNAL_CYCLE_S) % 1 + 1) % 1;
    const first = Math.ceil(end * n);
    types.forEach((type, j) => {
      const gate = Math.max(0.002, ((((j - first + n * 2) % n) + 0.5) / n) * density);
      for (let lap = 0; lap < flow.span; lap++) {
        const taxi = type === VEHICLE.sedan && dark < 0.3 && rnd() < (isExpress(kind) ? 0.04 : 0.12);
        // 停等時機車分兩列交錯
        const at = scooter ? l.at - (j % 2) * 0.15 : l.at + (rnd() - 0.5) * 0.06;
        out.push(used + j * samples, (FLOW_CODE + flow.span + lap * 16) * l.dir, at, gate, type, taxi ? TAXI : rnd());
      }
    });
    tables.push(flow.table);
    used += flow.table.length;
  };
  const lane = (perKm: number, l: Lane, scooter: boolean) => {
    const lights = stops?.[l.dir > 0 ? 0 : 1][scooter ? 'scooters' : 'cars'];
    if (lights?.length) return signals(perKm, l, scooter, lights);
    const n = Math.floor((total / 1000) * perKm * l.share * density + rnd());
    if (!n) return;
    // 同一車道的車速相同，前後車不會重疊；取整數圈
    const want = ((kmh * l.pace * (scooter ? 0.95 : 1)) / 3.6) * (0.96 + rnd() * 0.08);
    const speed = (Math.max(1, Math.round((want * CYCLE_S) / total)) * total) / CYCLE_S;
    const gap = total / n;
    const shift = rnd() * total;
    for (let i = 0; i < n; i++) {
      const type = scooter ? VEHICLE.scooter : pickVehicle(rnd(), kind, l.heavy, dark);
      const taxi = type === VEHICLE.sedan && dark < 0.3 && rnd() < (isExpress(kind) ? 0.04 : 0.12);
      const at = l.at + (scooter ? (rnd() - 0.5) * 0.1 : (rnd() - 0.5) * 0.06);
      // 兩車中心的距離至少為平均間距的三成
      const phase = (shift + (i + (rnd() - 0.5) * 0.7) * gap + total) % total;
      out.push(phase, speed * l.dir, at, Math.max(0.002, rnd() * density), type, taxi ? TAXI : rnd());
    }
  };
  const express = isExpress(kind);
  const lanes = route.lanes ? ONE_WAY[route.lanes - 1] : TWO_WAY;
  for (const l of lanes) lane(CARS_PER_KM[kind], l, false);
  // 機車靠右行駛，每個行車方向一列
  if (!express) for (const l of route.lanes ? lanes.slice(-1) : lanes) lane(SCOOTERS_PER_KM[kind], { ...l, at: 0.94, share: 1 }, true);
}

/** 時間 t（秒）時沿路線的位置（m） */
export function carAt(phase: number, speed: number, total: number, t: number): number {
  const s = (phase + speed * t) % total;
  return s < 0 ? s + total : s;
}

export interface CarPose {
  /** 車身中心（相對分塊中心）；y 為路面高度 */
  x: number;
  y: number;
  z: number;
  /** 車頭方向（單位向量） */
  dx: number;
  dy: number;
  dz: number;
  /** 縮放：1＝完整顯示、0＝不顯示。路線兩端，以及當地車流降到門檻以下（含隧道與機場範圍）時縮小到消失 */
  scale: number;
}

/** 前後輪在路線上的位置連成車身方向，轉彎時逐漸轉向；半軸距（m） */
export const halfBase = (length: number): number => Math.max(2.5, length * 0.38);

/** 車輛的位置與方向。與 trafficMaterials.ts 的著色器版本（tfPose）相同 */
export function carPose(path: Float32Array, route: Route, s: number, dir: number, lateral: number, base: number, gate: number, flow: number, out: CarPose): CarPose {
  const { offset, n, total } = route;
  const step = total / n;
  const read = (d: number, k: number): number => {
    const f = Math.max(0, Math.min(n, d / step));
    const i = Math.min(n - 1, Math.floor(f));
    const o = (offset + i) * PATH_STRIDE + k;
    return path[o] + (path[o + PATH_STRIDE] - path[o]) * (f - i);
  };
  const [a, b] = [Math.max(0, s - base), Math.min(total, s + base)];
  const [x0, y0, z0, x1, y1, z1] = [read(a, 0), read(a, 1), read(a, 2), read(b, 0), read(b, 1), read(b, 2)];
  let [dx, dy, dz] = [(x1 - x0) * dir, (y1 - y0) * dir, (z1 - z0) * dir];
  const l = Math.hypot(dx, dy, dz) || 1;
  [dx, dy, dz] = [dx / l, dy / l, dz / l];
  const at = Math.min(n - 1, Math.floor(s / step));
  const f = s / step - at;
  const [w0, w1] = [path[(offset + at) * PATH_STRIDE + 3], path[(offset + at + 1) * PATH_STRIDE + 3]];
  const flat = Math.hypot(dx, dz) || 1;
  const side = lateral * (unpackHalf(w0) * (1 - f) + unpackHalf(w1) * f);
  // 行進方向右側為 (−dz, dx)
  out.x = (x0 + x1) / 2 - (dz / flat) * side;
  out.y = (y0 + y1) / 2;
  out.z = (z0 + z1) / 2 + (dx / flat) * side;
  out.dx = dx;
  out.dy = dy;
  out.dz = dz;
  // 每個取樣點只有顯示與不顯示，中間 8 m 內漸變；車流量固定的路段不會有縮小的車
  const shown = (w: number) => (unpackDensity(w) * flow >= gate ? 1 : 0);
  out.scale = endScale(s, total) * (shown(w0) * (1 - f) + shown(w1) * f);
  return out;
}

/** 路線兩端的淡入淡出（m）：車輛由小變大，不會突然出現 */
export const END_FADE_M = 14;
export const endScale = (s: number, total: number): number => Math.max(0, Math.min(1, Math.min(s, total - s) / END_FADE_M));

/** 車流隨時段增減：白天（非尖峰）約為尖峰的八成五、夜間約六成五 */
export const timeFactor = (night: number): number => 0.85 + (night <= 0.6 ? (0.15 * night) / 0.6 : 0.15 - ((night - 0.6) / 0.4) * 0.35);

