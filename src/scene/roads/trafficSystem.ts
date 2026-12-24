import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { nightUniforms } from '../night/nightLights';
import type { Crossing } from '../rail/crossingPlan';
import { lineSurface } from './lineSurface';
import type { BenchPlanner } from './roadBench';
import { DARK_LIT, type DarkGrid } from './roadLight';
import type { RoadLine } from './roadTiles';
import {
  CAST_M,
  PATH_TEX_W,
  TABLE_ROW,
  ROAD_LIFT_M,
  ROAD_LIFT_PER_M,
  createBeamMaterial,
  createContactMaterial,
  createDepthMaterial,
  createFarMaterial,
  createLightMaterial,
  createVehicleMaterial,
  type TileUniforms,
  type TrafficUniforms,
} from './trafficMaterials';
import { HoldFlow, type HoldLane, type HoldSource } from './crossingFlow';
import { CAR_GAP_M, FLOW_WRAP, SCOOTER_GAP_M, flowAt, type FlowPoint } from './signalFlow';
import { SIGNAL_CYCLE_S, stopOffset } from './signalPlan';
import {
  CAR_STRIDE,
  CYCLE_S,
  FLOW_CODE,
  PATH_STEP_M,
  PATH_STRIDE,
  ROUTE_MIN_M,
  RouteChainer,
  VEHICLE,
  VEHICLE_SIZE,
  carAt,
  carPose,
  halfBase,
  placeCars,
  routeLanes,
  routeStops,
  routeTotal,
  sampleRoute,
  timeFactor,
  unpackDensity,
  type CarPose,
  type Onward,
  type Route,
  type RouteLeg,
} from './trafficPlan';
import { createVehicleGeometries, vehicleColor } from './vehicleMeshes';

/**
 * 道路車流（第六輪補修十二）：國道至鄉道的行駛車輛。
 * - 路線與車位只在靠近時計算，每條路線的高度取自畫面上的路面（橋面、路基、地形）。
 * - 近處（nearM 內）是實體模型，每影格由 CPU 計算位置；更遠處是單一網格的實例，由顯示卡依同一公式計算。
 * - 夜間另有車燈光點與照在路面上的頭燈；距離可到車身顯示距離之外。
 */

/** 實體模型的距離（m）相對於車身顯示距離的比例與上限；近景模型再近一些 */
const NEAR_SHARE = 0.28;
const NEAR_MAX_M = 900;
const DETAIL_SHARE = 0.2;
/** 每種車的實例數上限：近景、中景 */
const CAPACITY = [96, 512] as const;
const MARGIN_M = 300;
const RELEASE_MARGIN_M = 900;
const REBUILD_MIN_INTERVAL_S = 4;
/** 每輛車傳給著色器的欄位數（trafficMaterials.ts 的 aRoute、aCar、aBody、aTint） */
const GPU_STRIDE = 16;

interface RouteState {
  route: Route;
  legs: readonly RouteLeg[];
  box: WorldRect;
  /** 沿線路燈的程度（0～1），決定車身的夜間亮度 */
  lit: number;
  /** CAR_STRIDE 欄；null＝尚未計算 */
  cars: Float32Array | null;
  /** 同樣的車輛，給著色器的格式（GPU_STRIDE 欄） */
  gpu: Float32Array;
  /** 號誌車道的表格在分塊表格中的位置（列）；rows 為 0 表示沒有 */
  tableRow: number;
  tableRows: number;
  /** 需要畫到哪個程度：0＝投影、1＝車身、2＝只有車燈 */
  rank: number;
  /** 經過平交道的車道；空陣列＝路線上沒有平交道 */
  lanes: HoldLane[];
  holds: HoldFlow | null;
  /** 沿線最大的相對車流密度 */
  peak: number;
  /** 第一輛車在分塊緩衝中的編號；−1＝沒有送到顯示卡 */
  first: number;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  key: string;
  rect: WorldRect;
  ox: number;
  oz: number;
  lines: readonly RoadLine[];
  dark: DarkGrid;
  bench?: BenchPlanner;
  skip?: (x: number, z: number) => boolean;
  chainer: RouteChainer;
  crossings: readonly Crossing[];
  routes: RouteState[] | null;
  path: Float32Array;
  /** 號誌車道的時間表格（每列 TABLE_ROW 個數），依路線分配整列 */
  table: Float32Array;
  tableUsed: number;
  tableFree: Array<{ row: number; rows: number }>;
  view: TileView | null;
  /** 目前送到顯示卡的路線 */
  shown: Set<RouteState>;
  /** 路線的內容改變（高度重算、車輛重排），要重新送出 */
  stale: boolean;
}
/** 平交道的狀態（CrossingSystem）：分塊內第 i 處是否要停車 */
export type CrossingGate = (key: string, i: number) => boolean;

/** 一個分塊在顯示卡上的物件 */
interface TileView {
  tex: THREE.DataTexture;
  table: { value: THREE.DataTexture };
  far: THREE.Mesh;
  contact: THREE.Mesh;
  beams: THREE.Mesh;
  lights: THREE.Points;
  buffer: THREE.InstancedInterleavedBuffer | null;
  /** 每輛車落後原本位置的距離（crossingFlow.ts）；負值表示正在煞車 */
  lag: THREE.InstancedBufferAttribute | null;
  /** 要投影的車輛數（排在緩衝最前面） */
  casters: number;
  materials: THREE.Material[];
}

const rectDistance = (r: WorldRect, x: number, z: number): number =>
  Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

/** 遠景車身：三圈四邊形（底、腰線、頂），x、z 為 −0.5～0.5，y 為 0～1 */
export function createBodyGeometry(): THREE.InstancedBufferGeometry {
  const pos: number[] = [];
  for (const y of [0.05, 0.62, 1]) for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) pos.push(x, y, z);
  const index: number[] = [];
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 4; i++) {
      const [a, b] = [r * 4 + i, r * 4 + ((i + 1) % 4)];
      index.push(a, a + 4, b, b, a + 4, b + 4);
    }
  }
  index.push(8, 11, 9, 9, 11, 10);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

/** 貼地的矩形（車底陰影、頭燈）：x、z 為 −0.5～0.5 */
function createQuadGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** 四盞燈：x 為左右、z 為前後 */
function createLampGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, -0.5], 3));
  return g;
}

/** 路口與後方軌道之間短於此距離時停不下車（m） */
const BEYOND_M = 14;

/** 路線上各號誌路口的停止位置與路口中心（沿行車方向的距離）：順向、反向 */
function signalStops(legs: readonly RouteLeg[], lines: readonly RoadLine[], scooter: boolean): [Array<{ stop: number; node: number }>, Array<{ stop: number; node: number }>] {
  const out: ReturnType<typeof signalStops> = [[], []];
  const total = routeTotal(legs, lines);
  let from = 0;
  for (const { line, back } of legs) {
    const to = from + routeTotal([{ line, back }], lines);
    const { signals } = lines[line];
    // 順向由這條線的末端進入路口、反向由起點進入
    const [exit, entry] = [signals?.[back ? 0 : 1], signals?.[back ? 1 : 0]];
    if (exit?.marks) out[0].push({ node: to, stop: to - exit.base - stopOffset(exit.marks, scooter) });
    if (entry?.marks) out[1].push({ node: total - from, stop: total - from - entry.base - stopOffset(entry.marks, scooter) });
    from = to;
  }
  return out;
}

/** 路線經過的平交道：依行車方向與車道分組 */
export function crossingLanes(legs: readonly RouteLeg[], lines: readonly RoadLine[], crossings: readonly Crossing[], cars: ArrayLike<number>): HoldLane[] {
  if (!crossings.length) return [];
  const total = routeTotal(legs, lines);
  /** 順向、反向的停止線；汽車與機車在路口的停止位置不同 */
  const stops: Array<HoldLane['stops']> = [[], [], [], []];
  const signals = [false, true].map((scooter) => signalStops(legs, lines, scooter));
  const add = (back: boolean, s: number, crossing: number): void => {
    signals.forEach((list, k) => {
      // 軌道就在號誌路口內或緊接在後：停在路口的停止線，不停在路口中央
      const near = list[back ? 1 : 0].filter((q) => q.stop < s && q.node > s - BEYOND_M);
      stops[k * 2 + (back ? 1 : 0)].push({ s: near.length ? Math.max(...near.map((q) => q.stop)) : s, crossing });
    });
  };
  crossings.forEach((c, id) => {
    let from = 0;
    for (const { line, back } of legs) {
      const r = c.roads.find((q) => q.line === line);
      const len = routeTotal([{ line, back }], lines);
      if (r) {
        const at = from + (back ? len - r.s : r.s);
        const along = r.ahead !== back ? 1 : -1;
        for (const { dir, stop } of c.approaches) {
          const s = at + (stop - r.u) * along;
          add(dir * along < 0, dir * along > 0 ? s : total - s, id);
        }
        break;
      }
      from += len;
    }
  });
  const out = new Map<string, HoldLane>();
  for (let i = 0; i < cars.length; i += CAR_STRIDE) {
    const ahead = cars[i + 1] > 0;
    const scooter = cars[i + 4] === VEHICLE.scooter;
    const list = stops[(scooter ? 2 : 0) + (ahead ? 0 : 1)];
    if (!list.length) continue;
    const key = `${ahead}${scooter ? 's' : Math.round(cars[i + 2] * 4)}`;
    let lane = out.get(key);
    if (!lane) out.set(key, (lane = { stops: list, cars: [], gapM: scooter ? SCOOTER_GAP_M : CAR_GAP_M }));
    lane.cars.push({ index: i / CAR_STRIDE, length: VEHICLE_SIZE[cars[i + 4]][0] });
  }
  return [...out.values()];
}

const _size = new THREE.Vector2();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _pose: CarPose = { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0, scale: 0 };
const _flow: FlowPoint = { s: 0, brake: false };

export class TrafficSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  /** 號誌時鐘：週期計數、週期內的秒數（號誌燈面共用） */
  readonly clock = { value: new THREE.Vector2() };
  private readonly uniforms: TrafficUniforms = { uClock: this.clock, uTime: { value: 0 }, uFlow: { value: 1 }, uNearM: { value: 0 }, uFarM: { value: 0 }, uLightM: { value: 0 }, uPx: { value: 0.001 }, uCam: { value: new THREE.Vector3() } };
  private readonly bodyGeo = createBodyGeometry();
  private readonly quadGeo = createQuadGeometry();
  private readonly lampGeo = createLampGeometry();
  private readonly nearMat = createVehicleMaterial();
  /** 各車種的近景與中景實例 */
  private readonly models: THREE.InstancedMesh[][];
  private bodyM = 0;
  private lightM = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: Array<{ tile: Tile; state: RouteState }> = [];
  private near = 0;

  constructor(private readonly surface: (x: number, z: number) => number) {
    this.group.name = 'Traffic';
    this.group.userData.noFarShadow = true;
    this.models = createVehicleGeometries().map((pair, type) =>
      pair.map((g, lod) => {
        g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY[lod] * 4), 4).setUsage(THREE.DynamicDrawUsage));
        const mesh = new THREE.InstancedMesh(g, this.nearMat, CAPACITY[lod]);
        mesh.name = `TrafficModel_${type}_${lod}`;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.userData.noFarShadow = true;
        mesh.count = 0;
        mesh.visible = false;
        this.group.add(mesh);
        return mesh;
      })
    );
  }

  /** 平交道的狀態由外部提供 */
  gate: CrossingGate | null = null;

  /** bodyM：車輛的顯示距離；lightM：夜間車燈的顯示距離 */
  setDistance(bodyM: number, lightM: number): void {
    this.bodyM = bodyM;
    this.lightM = bodyM > 0 ? Math.max(bodyM, lightM) : 0;
    this.uniforms.uFarM.value = bodyM;
    this.uniforms.uNearM.value = Math.min(NEAR_MAX_M, bodyM * NEAR_SHARE);
    this.uniforms.uLightM.value = this.lightM;
    this.group.visible = bodyM > 0;
    this.scanTimer = 0;
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], onward: Onward, dark: DarkGrid, skip?: (x: number, z: number) => boolean, bench?: BenchPlanner, crossings: readonly Crossing[] = []): void {
    this.tiles.set(key, {
      key,
      rect,
      ox: (rect.minX + rect.maxX) / 2,
      oz: (rect.minZ + rect.maxZ) / 2,
      lines,
      dark,
      bench,
      skip,
      chainer: new RouteChainer(lines, onward),
      crossings,
      routes: null,
      path: new Float32Array(0),
      table: new Float32Array(TABLE_ROW),
      tableUsed: 0,
      tableFree: [],
      view: null,
      shown: new Set(),
      stale: false,
    });
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    this.queue = this.queue.filter((q) => q.tile !== t);
    this.dropView(t);
    this.tiles.delete(key);
  }

  /** 地形換細節層級：路面高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) {
      for (const s of t.routes ?? []) {
        if (s.cars && r.maxX >= s.box.minX && r.minX <= s.box.maxX && r.maxZ >= s.box.minZ && r.minZ <= s.box.maxZ) s.dirty = true;
      }
    }
  }

  /** 已安排的車輛數、近處的實體模型數、等待計算的路線數 */
  getStats(): { cars: number; near: number; pending: number } {
    let cars = 0;
    let pending = this.queue.length;
    for (const t of this.tiles.values()) {
      if (!t.routes && this.bodyM > 0) pending++;
      for (const s of t.routes ?? []) cars += (s.cars?.length ?? 0) / CAR_STRIDE;
    }
    return { cars, near: this.near, pending };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    const cycles = Math.floor(this.time / SIGNAL_CYCLE_S);
    this.clock.value.set(cycles % FLOW_WRAP, this.time - cycles * SIGNAL_CYCLE_S);
    if (this.bodyM <= 0) return;
    const { uTime, uFlow, uCam } = this.uniforms;
    uTime.value = this.time % CYCLE_S;
    uFlow.value = timeFactor(nightUniforms.uNight.value);
    uCam.value.copy(cam);
    if (budgetMs > 0) this.build(budgetMs);
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = 0.5;
      this.scan(cam);
    }
    this.hold(dt);
    this.updateNear(cam);
  }

  /** 平交道關閉時停等的車輛 */
  private hold(dt: number): void {
    const { gate } = this;
    if (!gate || dt <= 0) return;
    const time = this.uniforms.uTime.value;
    const flow = this.uniforms.uFlow.value;
    const { x: cycle, y: second } = this.clock.value;
    for (const t of this.tiles.values()) {
      const lag = t.view?.lag;
      for (const state of t.shown) {
        const { cars, route, lanes, holds } = state;
        if (!cars || !holds || !lanes.length) continue;
        const was = holds.active;
        if (!was && !lanes.some((l) => l.stops.some((q) => gate(t.key, q.crossing)))) continue;
        const code = (i: number) => Math.abs(cars[i * CAR_STRIDE + 1]) - FLOW_CODE;
        const table = (i: number, back: number): number => {
          const c = code(i);
          const s = second - back;
          return flowAt(t.table, cars[i * CAR_STRIDE], c % 16, Math.floor(c / 16), s < 0 ? (cycle + FLOW_WRAP - 1) % FLOW_WRAP : cycle, s < 0 ? s + SIGNAL_CYCLE_S : s, _flow).s;
        };
        const source: HoldSource = {
          at: (i) => {
            if (code(i) >= 0) return table(i, 0);
            const v = cars[i * CAR_STRIDE + 1];
            const s = carAt(cars[i * CAR_STRIDE], v, route.total, time);
            return v > 0 ? s : route.total - s;
          },
          free: (i) => (code(i) >= 0 ? Math.max(0, Math.min(35, (table(i, 0) - table(i, dt)) / dt)) : Math.abs(cars[i * CAR_STRIDE + 1])),
          shown: (i) => cars[i * CAR_STRIDE + 3] <= state.peak * flow,
          loops: (i) => code(i) < 0,
          closed: (c) => gate(t.key, c),
        };
        holds.active = false;
        for (const l of lanes) holds.step(l, route.total, dt, source);
        if (!lag || state.first < 0) continue;
        const n = holds.lag.length;
        this.writeLag(lag, state);
        lag.addUpdateRange(state.first, n);
        lag.needsUpdate = true;
      }
    }
  }

  private writeLag(out: THREE.InstancedBufferAttribute, { first, holds, gpu }: RouteState): void {
    const a = out.array as Float32Array;
    if (!holds) {
      a.fill(0, first, first + gpu.length / GPU_STRIDE);
      return;
    }
    const { lag, braking } = holds;
    for (let i = 0; i < lag.length; i++) a[first + i] = braking[i] ? -lag[i] - 1e-3 : lag[i];
  }

  /** 目前需要的距離：白天只看得到車身，夜間還有車燈 */
  private get reach(): number {
    return nightUniforms.uNight.value > 0.001 ? this.lightM : this.bodyM;
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ tile: Tile; state: RouteState; d: number }> = [];
    const { reach } = this;
    // 路面海拔不一，高度差只在明顯超出時才扣除
    const above = Math.max(0, cam.y - 1500);
    const casts = cam.y - this.surface(cam.x, cam.z) < 600;
    for (const tile of this.tiles.values()) {
      if (!tile.routes) continue;
      const active = Math.hypot(rectDistance(tile.rect, cam.x, cam.z), above) < reach + RELEASE_MARGIN_M;
      const show = new Set<RouteState>();
      for (const state of tile.routes) {
        const d = active ? Math.hypot(rectDistance(state.box, cam.x, cam.z), above) : Infinity;
        if (d > reach + RELEASE_MARGIN_M) {
          this.freeTable(tile, state);
          state.cars = null;
          state.dirty = false;
          continue;
        }
        if (d < reach + MARGIN_M && (!state.cars || (state.dirty && this.time - state.builtAt > REBUILD_MIN_INTERVAL_S))) want.push({ tile, state, d });
        if (!state.cars || d >= reach + MARGIN_M) continue;
        show.add(state);
        const rank = d < CAST_M + MARGIN_M && casts ? 0 : d < this.bodyM + MARGIN_M ? 1 : 2;
        if (rank !== state.rank) tile.stale = true;
        state.rank = rank;
      }
      if (!active) {
        this.dropView(tile);
        continue;
      }
      if (tile.stale || show.size !== tile.shown.size || [...show].some((s) => !tile.shown.has(s))) this.fill(tile, show);
      if (tile.view) {
        const night = nightUniforms.uNight.value > 0.001;
        const { far, contact, beams, lights } = tile.view;
        const some = tile.shown.size > 0;
        far.visible = contact.visible = some && Math.hypot(rectDistance(tile.rect, cam.x, cam.z), above) < this.bodyM;
        far.castShadow = tile.view.casters > 0;
        beams.visible = lights.visible = some && night;
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  private build(budgetMs: number): void {
    const t0 = performance.now();
    const late = () => performance.now() - t0 > budgetMs;
    for (const t of this.tiles.values()) {
      if (t.routes) continue;
      if (!t.chainer.step(late)) return;
      this.layout(t);
      this.scanTimer = 0;
      if (late()) return;
    }
    while (this.queue.length && !late()) {
      const { tile, state } = this.queue.shift()!;
      this.sample(tile, state);
      // 首批路線排好後立即顯示，其餘隨定期掃描補上
      if (!this.queue.length) this.scanTimer = 0;
    }
  }

  /** 路線接好後，決定各路線在資料貼圖中的位置 */
  private layout(t: Tile): void {
    let offset = 0;
    t.routes = [];
    for (const legs of t.chainer.routes) {
      const total = routeTotal(legs, t.lines);
      if (total < ROUTE_MIN_M) continue;
      const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (const { line } of legs) {
        const { pts } = t.lines[line];
        for (let i = 0; i < pts.length; i += 2) {
          box.minX = Math.min(box.minX, pts[i]);
          box.maxX = Math.max(box.maxX, pts[i]);
          box.minZ = Math.min(box.minZ, pts[i + 1]);
          box.maxZ = Math.max(box.maxZ, pts[i + 1]);
        }
      }
      const n = Math.ceil(total / PATH_STEP_M);
      t.routes.push({ route: { offset, n, total, kind: t.lines[legs[0].line].kind, lanes: routeLanes(legs, t.lines) }, legs, box, lit: 0, cars: null, gpu: new Float32Array(0), tableRow: 0, tableRows: 0, rank: 2, lanes: [], holds: null, first: -1, peak: 1, dirty: false, builtAt: -1e9 });
      offset += n + 1;
    }
    t.path = new Float32Array(Math.max(1, Math.ceil(offset / PATH_TEX_W)) * PATH_TEX_W * PATH_STRIDE);
  }

  private sample(t: Tile, state: RouteState): void {
    const { route, legs } = state;
    sampleRoute(legs, t.lines, (id) => lineSurface(t.lines[id], this.surface, t.bench, t.skip), (_, x, z) => t.dark.at(x, z), t.path, route, t.ox, t.oz);
    state.dirty = false;
    state.builtAt = this.time;
    if (t.view) {
      // 只更新這條路線；一次更新不可跨列
      for (let i = route.offset, end = route.offset + route.n + 1; i < end; ) {
        const row = Math.min(end, (Math.floor(i / PATH_TEX_W) + 1) * PATH_TEX_W);
        t.view.tex.addUpdateRange(i * PATH_STRIDE, (row - i) * PATH_STRIDE);
        i = row;
      }
      t.view.tex.needsUpdate = true;
    }
    if (state.cars) return;
    let most = 0;
    let dark = 0;
    for (let i = 0; i <= route.n; i++) {
      const o = (route.offset + i) * PATH_STRIDE;
      most = Math.max(most, unpackDensity(t.path[o + 3]));
      dark += t.dark.at(t.path[o] + t.ox, t.path[o + 2] + t.oz);
    }
    state.lit = Math.max(0, Math.min(1, (DARK_LIT + 0.15 - dark / (route.n + 1)) / 0.3));
    const out: number[] = [];
    const tables: Float32Array[] = [];
    placeCars(out, route, most, dark / (route.n + 1), Math.round(state.box.minX * 7 + state.box.minZ * 13) + route.offset, routeStops(legs, t.lines), tables);
    state.cars = new Float32Array(out);
    state.peak = most;
    state.lanes = crossingLanes(legs, t.lines, t.crossings, state.cars);
    state.holds = state.lanes.length ? new HoldFlow(out.length / CAR_STRIDE) : null;
    this.storeTable(t, state, tables);
    state.gpu = this.pack(state);
    t.stale = true;
  }

  /** 把路線的時間表格放進分塊的表格；車輛的「起始相位」改為在分塊表格中的位置 */
  private storeTable(t: Tile, state: RouteState, tables: readonly Float32Array[]): void {
    const size = tables.reduce((a, b) => a + b.length, 0);
    if (!size) return;
    const rows = Math.ceil(size / TABLE_ROW);
    const k = t.tableFree.findIndex((f) => f.rows >= rows);
    if (k >= 0) {
      const f = t.tableFree[k];
      state.tableRow = f.row;
      f.row += rows;
      f.rows -= rows;
      if (!f.rows) t.tableFree.splice(k, 1);
    } else {
      state.tableRow = t.tableUsed;
      t.tableUsed += rows;
    }
    state.tableRows = rows;
    if (t.tableUsed * TABLE_ROW > t.table.length) {
      const bigger = new Float32Array(Math.ceil(t.tableUsed * 1.5 + 16) * TABLE_ROW);
      bigger.set(t.table);
      t.table = bigger;
      if (t.view) {
        t.view.table.value.dispose();
        t.view.table.value = this.tableTexture(t);
      }
    }
    let at = state.tableRow * TABLE_ROW;
    for (const b of tables) {
      t.table.set(b, at);
      at += b.length;
    }
    if (t.view) {
      const tex = t.view.table.value;
      for (let r = 0; r < rows; r++) tex.addUpdateRange((state.tableRow + r) * TABLE_ROW, TABLE_ROW);
      tex.needsUpdate = true;
    }
    const cars = state.cars!;
    for (let i = 0; i < cars.length; i += CAR_STRIDE) if (Math.abs(cars[i + 1]) >= FLOW_CODE) cars[i] += state.tableRow * TABLE_ROW;
  }

  private freeTable(t: Tile, state: RouteState): void {
    if (!state.tableRows) return;
    const free = [...t.tableFree, { row: state.tableRow, rows: state.tableRows }].sort((a, b) => a.row - b.row);
    state.tableRows = 0;
    // 相鄰的空列合併
    t.tableFree = [];
    for (const f of free) {
      const last = t.tableFree[t.tableFree.length - 1];
      if (last && last.row + last.rows === f.row) last.rows += f.rows;
      else t.tableFree.push(f);
    }
    const end = t.tableFree[t.tableFree.length - 1];
    if (end.row + end.rows === t.tableUsed) {
      t.tableUsed = end.row;
      t.tableFree.pop();
    }
  }

  private tableTexture(t: Tile): THREE.DataTexture {
    const tex = new THREE.DataTexture(t.table, TABLE_ROW / 4, t.table.length / TABLE_ROW, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    return tex;
  }

  /** 換成著色器的格式；重新送出時只需複製 */
  private pack({ route, cars, lit }: RouteState): Float32Array {
    const n = cars!.length / CAR_STRIDE;
    const out = new Float32Array(n * GPU_STRIDE);
    for (let i = 0; i < n; i++) {
      const [phase, speed, at, gate, type, hue] = cars!.subarray(i * CAR_STRIDE, (i + 1) * CAR_STRIDE);
      const [l, w, h] = VEHICLE_SIZE[type];
      vehicleColor(type, hue, _c);
      out.set([route.offset, route.n, route.total, phase, speed, at, gate, halfBase(l), l, w, h, type, _c.r, _c.g, _c.b, lit], i * GPU_STRIDE);
    }
    return out;
  }

  /** 建立分塊在顯示卡上的物件 */
  private viewOf(t: Tile): TileView {
    if (t.view) return t.view;
    const tex = new THREE.DataTexture(t.path, PATH_TEX_W, t.path.length / PATH_STRIDE / PATH_TEX_W, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const table = { value: this.tableTexture(t) };
    const u: TileUniforms = { ...this.uniforms, uPath: { value: tex }, uTable: table };
    const place = <T extends THREE.Object3D>(o: T, name: string, order: number): T => {
      o.name = name;
      o.position.set(t.ox, 0, t.oz);
      o.updateMatrix();
      o.matrixAutoUpdate = false;
      o.frustumCulled = false;
      o.renderOrder = order;
      o.visible = false;
      o.userData.noFarShadow = true;
      this.group.add(o);
      return o;
    };
    const share = (g: THREE.InstancedBufferGeometry) => {
      const c = new THREE.InstancedBufferGeometry();
      c.setAttribute('position', g.getAttribute('position'));
      c.setIndex(g.index);
      c.instanceCount = 0;
      return c;
    };
    const mats = { far: createFarMaterial(u), depth: createDepthMaterial(u), contact: createContactMaterial(u), beam: createBeamMaterial(u), light: createLightMaterial(u) };
    const far = place(new THREE.Mesh(share(this.bodyGeo), mats.far), 'TrafficFar', 0);
    far.customDepthMaterial = mats.depth;
    far.receiveShadow = false;
    // 陰影圖只涵蓋附近，不必處理整個分塊的車輛
    const { geometry } = far;
    let bodies = 0;
    far.onBeforeShadow = () => {
      bodies = geometry.instanceCount;
      geometry.instanceCount = t.view!.casters;
    };
    far.onAfterShadow = () => {
      geometry.instanceCount = bodies;
    };
    // 道路是 1.8～2 的半透明貼花：陰影與頭燈畫在路面之上，光點最後
    const contact = place(new THREE.Mesh(share(this.quadGeo), mats.contact), 'TrafficContact', 2.04);
    const beams = place(new THREE.Mesh(share(this.quadGeo), mats.beam), 'TrafficBeams', 2.06);
    const lights = place(new THREE.Points(share(this.lampGeo), mats.light), 'TrafficLights', 2.12);
    lights.onBeforeRender = (renderer, _s, camera) => {
      const target = renderer.getRenderTarget();
      const h = target ? target.height : renderer.getDrawingBufferSize(_size).y;
      this.uniforms.uPx.value = 2 / ((camera as THREE.PerspectiveCamera).projectionMatrix.elements[5] * Math.max(1, h));
    };
    t.view = { tex, table, far, contact, beams, lights, buffer: null, lag: null, casters: 0, materials: Object.values(mats) };
    return t.view;
  }

  /** 把要顯示的路線上的車輛送到顯示卡 */
  private fill(t: Tile, show: Set<RouteState>): void {
    t.shown = show;
    t.stale = false;
    // 要投影的排最前面，其次是看得到車身的，最後是只有車燈的
    const order = [...show].sort((a, b) => a.rank - b.rank);
    const upTo = [0, 0, 0];
    for (const s of order) for (let r = s.rank; r < 3; r++) upTo[r] += s.gpu.length / GPU_STRIDE;
    const n = upTo[2];
    if (!n && !t.view) return;
    const view = this.viewOf(t);
    const geos = [view.far, view.contact, view.beams, view.lights].map((m) => m.geometry as THREE.InstancedBufferGeometry);
    view.casters = upTo[0];
    if (!view.buffer || view.buffer.count < n) {
      const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.ceil((n * 1.4) / 256) * 256 * GPU_STRIDE), GPU_STRIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
      for (const g of geos) {
        // 換上較大的緩衝：先釋放舊的
        g.dispose();
        g.setAttribute('aRoute', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
        g.setAttribute('aCar', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
        g.setAttribute('aBody', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
        g.setAttribute('aTint', new THREE.InterleavedBufferAttribute(buffer, 4, 12));
      }
      view.buffer = buffer;
      view.lag = new THREE.InstancedBufferAttribute(new Float32Array(buffer.count), 1).setUsage(THREE.DynamicDrawUsage);
      for (const g of geos) g.setAttribute('aLag', view.lag);
    }
    const out = view.buffer.array as Float32Array;
    let o = 0;
    for (const s of t.routes ?? []) s.first = -1;
    const lag = view.lag!;
    for (const s of order) {
      s.first = o / GPU_STRIDE;
      out.set(s.gpu, o);
      this.writeLag(lag, s);
      o += s.gpu.length;
    }
    lag.clearUpdateRanges();
    if (n) lag.addUpdateRange(0, n);
    lag.needsUpdate = n > 0;
    view.buffer.clearUpdateRanges();
    if (o) view.buffer.addUpdateRange(0, o);
    view.buffer.needsUpdate = o > 0;
    geos.forEach((g, i) => (g.instanceCount = i < 2 ? upTo[1] : n));
  }

  /** 近處車輛：每影格依時間計算位置，填入各車種的實例 */
  private updateNear(cam: THREE.Vector3): void {
    const range = this.uniforms.uNearM.value;
    const flow = this.uniforms.uFlow.value;
    const time = this.uniforms.uTime.value;
    const { x: cycle, y: second } = this.clock.value;
    const counts = this.models.map(() => [0, 0]);
    // 以相機附近為原點，實例矩陣的數值小，單精度下不會抖動
    const [px, pz] = [Math.round(cam.x), Math.round(cam.z)];
    this.near = 0;
    for (const t of this.tiles.values()) {
      if (!t.shown.size || rectDistance(t.rect, cam.x, cam.z) > range) continue;
      const [cx, cz] = [cam.x - t.ox, cam.z - t.oz];
      for (const state of t.shown) {
        const { route, box, cars, lit, holds } = state;
        if (!cars || rectDistance(box, cam.x, cam.z) > range) continue;
        const step = route.total / route.n;
        for (let i = 0; i < cars.length; i += CAR_STRIDE) {
          const code = Math.abs(cars[i + 1]) - FLOW_CODE;
          let s: number;
          let brake = false;
          const late = holds ? holds.lag[i / CAR_STRIDE] : 0;
          if (code >= 0) {
            flowAt(t.table, cars[i], code % 16, Math.floor(code / 16), cycle, second, _flow);
            const at = _flow.s - late;
            if (at <= 0 || at >= route.total) continue;
            s = cars[i + 1] < 0 ? route.total - at : at;
            brake = _flow.brake;
          } else s = carAt(cars[i] - Math.sign(cars[i + 1]) * late, cars[i + 1], route.total, time);
          if (late > 0) brake = holds!.braking[i / CAR_STRIDE] > 0;
          // 先以最近的取樣點粗篩
          const k = (route.offset + Math.round(s / step)) * PATH_STRIDE;
          const [ex, ey, ez] = [t.path[k] - cx, t.path[k + 1] - cam.y, t.path[k + 2] - cz];
          if (ex * ex + ey * ey + ez * ez > (range + 30) * (range + 30)) continue;
          const type = cars[i + 4];
          const p = carPose(t.path, route, s, Math.sign(cars[i + 1]), cars[i + 2], halfBase(VEHICLE_SIZE[type][0]), cars[i + 3], flow, _pose);
          const dist = Math.hypot(p.x - cx, p.y - cam.y, p.z - cz);
          if (dist >= range) continue;
          const k1 = p.scale;
          if (k1 <= 0.01) continue;
          const lod = dist < range * DETAIL_SHARE && counts[type][0] < CAPACITY[0] ? 0 : 1;
          const n = counts[type][lod];
          if (n >= CAPACITY[lod]) continue;
          counts[type][lod]++;
          const mesh = this.models[type][lod];
          const flat = Math.hypot(p.dx, p.dz) || 1;
          // 欄向量：x 軸＝車身左側、y＝上方、z＝車頭
          const [lx, lz] = [(p.dz / flat) * k1, (-p.dx / flat) * k1];
          const [ux, uy, uz] = [((-p.dx * p.dy) / flat) * k1, flat * k1, ((-p.dz * p.dy) / flat) * k1];
          _m.set(lx, ux, p.dx * k1, p.x + t.ox - px, 0, uy, p.dy * k1, p.y + ROAD_LIFT_M + dist * ROAD_LIFT_PER_M, lz, uz, p.dz * k1, p.z + t.oz - pz, 0, 0, 0, 1);
          mesh.setMatrixAt(n, _m);
          const tint = mesh.geometry.getAttribute('aTint').array as Float32Array;
          vehicleColor(type, cars[i + 5], _c).toArray(tint, n * 4);
          tint[n * 4 + 3] = lit + (brake ? 2 : 0);
          this.near++;
        }
      }
    }
    this.models.forEach((pair, type) =>
      pair.forEach((mesh, lod) => {
        const n = counts[type][lod];
        mesh.count = n;
        mesh.visible = n > 0;
        if (!n) return;
        mesh.position.set(px, 0, pz);
        mesh.updateMatrixWorld();
        const tint = mesh.geometry.getAttribute('aTint') as THREE.InstancedBufferAttribute;
        for (const [a, size] of [[mesh.instanceMatrix, 16], [tint, 4]] as const) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, n * size);
          a.needsUpdate = true;
        }
      })
    );
  }

  private dropView(t: Tile): void {
    t.shown = new Set();
    t.stale = false;
    if (!t.view) return;
    const { tex, table, far, contact, beams, lights, materials } = t.view;
    for (const m of [far, contact, beams, lights]) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    materials.forEach((m) => m.dispose());
    tex.dispose();
    table.value.dispose();
    t.view = null;
  }

  dispose(): void {
    for (const k of [...this.tiles.keys()]) this.removeTile(k);
    for (const mesh of this.models.flat()) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.nearMat.dispose();
    for (const g of [this.bodyGeo, this.quadGeo, this.lampGeo]) g.dispose();
  }
}
