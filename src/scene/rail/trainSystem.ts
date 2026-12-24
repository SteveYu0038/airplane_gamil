import * as THREE from 'three';
import { getWorldBaseUrl, type WorldRect } from '../../sim/terrainData';
import { pixelAngle } from '../engine/pixelAngle';
import { nightUniforms } from '../night/nightLights';
import { lineSurface } from '../roads/lineSurface';
import type { BenchPlanner } from '../roads/roadBench';
import { MAIN_DIR } from '../roads/roadData';
import { isRailway, type RoadLine } from '../roads/roadTiles';
import { ROAD_LIFT_M, ROAD_LIFT_PER_M, createContactMaterial } from '../roads/trafficMaterials';
import { CLEAR_S, type PassWindow } from './crossingTiming';
import { CONTACT_Y } from './mastMesh';
import { LegPath, RailPath, type RailPoint } from './trainPath';
import { LIVERIES, TRAIN_POSE_GLSL, createCarMaterial, createPantographMaterial, createTrainLightMaterial } from './trainMaterial';
import { createCarGeometries, createPantographGeometry } from './trainMeshes';
import { TRAIN_SPECS, Timetable, parseTrains, serviceOf, type TrainRoute, type TrainType } from './trainSchedule';

/**
 * 行駛中的列車（第六輪補修二十五）：高鐵、台鐵、捷運與輕軌依固定班距行駛並在車站停車。
 * 位置每影格由 CPU 依時刻計算；只處理附近已載入軌道上的車廂。近景為完整模型並投影，遠景為簡化車身，塗裝相同。
 */

const TYPES = Object.keys(TRAIN_SPECS) as TrainType[];
/** 近景模型的距離（m）與每種網格的實例上限：[端車、中間車][近景、遠景] */
const NEAR_M = 420;
const CAPACITY = [[12, 60], [48, 220]] as const;
const CONTACT_CAPACITY = 260;
const PANTO_CAPACITY = 24;
const LIGHT_CAPACITY = 160;
const MARGIN_M = 400;
const RELEASE_M = 1500;
const SCAN_S = 0.5;
const REBUILD_S = 4;
const CONTACT_LIFT_M = 0.02;

interface RouteState {
  route: TrainRoute;
  path: RailPath;
  table: Timetable;
  trains: number;
  headway: number;
  offset: number;
  /** 已取樣的線數 */
  live: number;
  id: number;
}
interface LegRef {
  state: RouteState;
  leg: number;
  box: WorldRect;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  lines: readonly RoadLine[];
  bench?: BenchPlanner;
  skip?: (x: number, z: number) => boolean;
  refs: LegRef[];
}

/** 路線上 s 處的通過時段，以系統時鐘計 */
function passWindow({ route, table, headway, offset }: Pick<RouteState, 'route' | 'table' | 'headway' | 'offset'>, s: number, warn: number): PassWindow {
  const length = Math.max(...route.trains.map((t) => TRAIN_SPECS[t].cars * TRAIN_SPECS[t].pitch));
  const from = table.reach(s) - warn;
  return { from: from - offset, headway, hold: table.reach(s + length) + CLEAR_S - from };
}

const boxDistance = (r: WorldRect, x: number, z: number): number => Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

/** 編組中裝集電弓的車廂 */
export function hasPantograph(type: TrainType, i: number, cars: number): boolean {
  if (type === 'diesel' || type === 'metro' || type === 'medium') return false;
  if (type === 'tram') return i === (cars - 1) / 2;
  return i === 2 || (cars > 6 && i === cars - 3);
}

const _a: RailPoint = { x: 0, y: 0, z: 0 };
const _b: RailPoint = { x: 0, y: 0, z: 0 };

export class TrainSystem {
  readonly group = new THREE.Group();
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private readonly tiles = new Map<string, Tile>();
  /** 分塊鍵值 → 經過的路線段 */
  private readonly legsAt = new Map<string, Array<{ state: RouteState; leg: number }>>();
  private routes: RouteState[] = [];
  /** [車種][端車、中間車][近景、遠景] */
  private readonly cars: THREE.InstancedMesh[][][] = [];
  private readonly contact: THREE.InstancedMesh;
  private readonly body = new Float32Array(CONTACT_CAPACITY * 4);
  private readonly panto: THREE.InstancedMesh;
  private readonly lights: THREE.Points;
  private readonly aim = new Float32Array(LIGHT_CAPACITY * 4);
  private readonly spot = new Float32Array(LIGHT_CAPACITY * 3);
  private readonly uniforms = { uPx: { value: 0.001 }, uFarM: { value: 0 }, uLightM: { value: 0 } };
  private readonly materials: THREE.Material[] = [];
  private reach = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: Array<{ tile: Tile; ref: LegRef }> = [];
  private shown = 0;
  private readonly counts = TYPES.map(() => [[0, 0], [0, 0]]);
  private disposed = false;

  constructor(private readonly surface: (x: number, z: number) => number) {
    this.group.name = 'Trains';
    this.group.userData.noFarShadow = true;
    const add = <T extends THREE.Object3D>(o: T, name: string): T => {
      o.name = name;
      o.frustumCulled = false;
      o.visible = false;
      o.userData.noFarShadow = true;
      this.group.add(o);
      return o;
    };
    for (const type of TYPES) {
      const mat = createCarMaterial(type);
      this.materials.push(mat);
      this.cars.push(
        createCarGeometries(type).map((pair, end) =>
          pair.map((g, lod) => {
            const cap = CAPACITY[end][lod];
            g.setAttribute('aCar', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
            const mesh = add(new THREE.InstancedMesh(g, mat, cap), `Train_${type}_${end}_${lod}`);
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            mesh.count = 0;
            mesh.castShadow = lod === 0;
            mesh.receiveShadow = true;
            return mesh;
          })
        )
      );
    }
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    quad.setAttribute('aBody', new THREE.InstancedBufferAttribute(this.body, 4).setUsage(THREE.DynamicDrawUsage));
    const contactMat = createContactMaterial(this.uniforms, TRAIN_POSE_GLSL);
    const pantoMat = createPantographMaterial();
    const lightMat = createTrainLightMaterial(this.uniforms);
    this.materials.push(contactMat, pantoMat, lightMat);
    this.contact = add(new THREE.InstancedMesh(quad, contactMat, CONTACT_CAPACITY), 'TrainContact');
    this.contact.renderOrder = 2.05;
    this.panto = add(new THREE.InstancedMesh(createPantographGeometry(), pantoMat, PANTO_CAPACITY), 'TrainPantographs');
    this.panto.castShadow = true;
    for (const m of [this.contact, this.panto]) m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const points = new THREE.BufferGeometry();
    points.setAttribute('position', new THREE.BufferAttribute(this.spot, 3).setUsage(THREE.DynamicDrawUsage));
    points.setAttribute('aAim', new THREE.BufferAttribute(this.aim, 4).setUsage(THREE.DynamicDrawUsage));
    this.lights = add(new THREE.Points(points, lightMat), 'TrainLights');
    this.lights.renderOrder = 2.12;
    this.lights.onBeforeRender = (renderer, _s, camera) => {
      this.uniforms.uPx.value = pixelAngle(renderer, camera);
    };
  }

  /** bodyM：列車的顯示距離；lightM：夜間車燈的顯示距離 */
  setDistance(bodyM: number, lightM: number): void {
    this.reach = bodyM;
    this.uniforms.uFarM.value = bodyM;
    this.uniforms.uLightM.value = Math.max(bodyM, lightM);
    this.group.visible = bodyM > 0;
    this.scanTimer = 0;
  }

  /** 第一個分塊載入後才下載路線 */
  private load(): void {
    const base = getWorldBaseUrl();
    if (this.state !== 'idle' || this.reach <= 0 || base === null) return;
    this.state = 'loading';
    void fetch(`${base}${MAIN_DIR}/trains.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((raw) => {
        if (this.disposed) return;
        this.setRoutes(parseTrains(raw));
        this.state = 'ready';
      })
      .catch((e: unknown) => {
        // 讀不到路線資料時只是沒有列車
        this.state = 'error';
        console.warn('列車路線載入失敗', e);
      });
  }

  private setRoutes(routes: readonly TrainRoute[]): void {
    this.routes = routes.map((route, id) => {
      const spec = TRAIN_SPECS[route.trains[0]];
      const table = new Timetable(route.length, route.stops, spec, spec.cars * spec.pitch);
      const { trains, headway } = serviceOf(table, spec);
      const state: RouteState = { route, path: new RailPath(route.legs), table, trains, headway, offset: ((id * 0.618) % 1) * headway, live: 0, id };
      route.legs.forEach((l, leg) => {
        let list = this.legsAt.get(l.tile);
        if (!list) this.legsAt.set(l.tile, (list = []));
        list.push({ state, leg });
      });
      return state;
    });
    for (const [key, t] of this.tiles) t.refs = this.refsOf(key, t.lines);
    this.scanTimer = 0;
  }

  private refsOf(key: string, lines: readonly RoadLine[]): LegRef[] {
    const out: LegRef[] = [];
    for (const { state, leg } of this.legsAt.get(key) ?? []) {
      const ln = lines[state.route.legs[leg].line];
      if (!ln || !isRailway(ln.kind)) continue;
      const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (let i = 0; i < ln.pts.length; i += 2) {
        box.minX = Math.min(box.minX, ln.pts[i]);
        box.maxX = Math.max(box.maxX, ln.pts[i]);
        box.minZ = Math.min(box.minZ, ln.pts[i + 1]);
        box.maxZ = Math.max(box.maxZ, ln.pts[i + 1]);
      }
      out.push({ state, leg, box, dirty: false, builtAt: -1e9 });
    }
    return out;
  }

  addTile(key: string, lines: readonly RoadLine[], skip?: (x: number, z: number) => boolean, bench?: BenchPlanner): void {
    this.tiles.set(key, { lines, skip, bench, refs: this.refsOf(key, lines) });
    this.load();
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    this.queue = this.queue.filter((q) => q.tile !== t);
    for (const r of t.refs) this.drop(r);
    this.tiles.delete(key);
  }

  private drop({ state, leg }: LegRef): void {
    if (!state.path.paths[leg]) return;
    state.path.paths[leg] = null;
    state.live--;
  }

  /** 地形換細節層級：軌道高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) for (const ref of t.refs) if (ref.state.path.paths[ref.leg] && r.maxX >= ref.box.minX && r.minX <= ref.box.maxX && r.maxZ >= ref.box.minZ && r.minZ <= ref.box.maxZ) ref.dirty = true;
  }

  /** 列車路線是否已載入（或確定讀不到） */
  get settled(): boolean {
    return this.state === 'ready' || this.state === 'error';
  }
  get clock(): number {
    return this.time;
  }

  /** 經過某條線 s 處的列車：由到達前 warn 秒到車尾離開 */
  passes(key: string, line: number, s: number, lineM: number, warn: number): PassWindow[] {
    const out: PassWindow[] = [];
    for (const { state, leg } of this.legsAt.get(key) ?? []) {
      const l = state.route.legs[leg];
      const at = (l.back ? lineM - s : s) - l.skip;
      if (l.line !== line || at < 0 || at > l.length) continue;
      out.push(passWindow(state, l.from + at, warn));
    }
    return out;
  }

  getStats(): { routes: number; cars: number; pending: number } {
    return { routes: this.routes.length, cars: this.shown, pending: this.queue.length + (this.state === 'loading' ? 1 : 0) };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.reach <= 0 || this.state !== 'ready') return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < budgetMs) {
      const { tile, ref } = this.queue.shift()!;
      const { state, leg } = ref;
      const def = state.route.legs[leg];
      const ln = tile.lines[def.line];
      if (!state.path.paths[leg]) state.live++;
      state.path.paths[leg] = new LegPath(ln, def, lineSurface(ln, this.surface, tile.bench, tile.skip));
      ref.dirty = false;
      ref.builtAt = this.time;
    }
    this.place(cam);
  }

  /** 夜間車燈看得較遠，軌道也要取樣到那裡 */
  private get range(): number {
    return nightUniforms.uNight.value > 0.001 ? this.uniforms.uLightM.value : this.reach;
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ tile: Tile; ref: LegRef; d: number }> = [];
    const { range } = this;
    for (const tile of this.tiles.values()) {
      for (const ref of tile.refs) {
        const d = boxDistance(ref.box, cam.x, cam.z);
        const has = ref.state.path.paths[ref.leg] !== null;
        if (d > range + RELEASE_M) this.drop(ref);
        else if (d < range + MARGIN_M && (!has || (ref.dirty && this.time - ref.builtAt > REBUILD_S))) want.push({ tile, ref, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  /** 計算每節車廂的位置，寫入實例緩衝；座標相對於相機附近的整數位置 */
  private place(cam: THREE.Vector3): void {
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    this.group.position.set(ox, oy, oz);
    for (const c of this.counts) c[0][0] = c[0][1] = c[1][0] = c[1][1] = 0;
    let [shown, contacts, pantos, lights] = [0, 0, 0, 0];
    const night = nightUniforms.uNight.value > 0.001;
    const { range, reach } = this;
    for (const state of this.routes) {
      if (!state.live) continue;
      const { route, path, table } = state;
      for (let n = 0; n < state.trains; n++) {
        const t = (this.time + state.offset + n * state.headway) % table.total;
        const head = table.at(t);
        const type = route.trains[(n + state.id) % route.trains.length];
        const spec = TRAIN_SPECS[type];
        const length = spec.cars * spec.pitch;
        // 車頭、車身中央與車尾都不在已取樣的軌道上：整列不畫
        if (!path.at(head - 1, _a) && !path.at(head - length / 2, _a) && !path.at(head - length + 1, _a)) continue;
        if (Math.hypot(_a.x - cam.x, _a.y - cam.y, _a.z - cam.z) > range + length) continue;
        const ti = TYPES.indexOf(type);
        const { bands } = LIVERIES[type];
        const band = bands[(n * 7 + state.id) % bands.length];
        for (let i = 0; i < spec.cars; i++) {
          const s = head - spec.pitch * (i + 0.5);
          if (!path.at(s + spec.wheelbase / 2, _a) || !path.at(s - spec.wheelbase / 2, _b)) continue;
          const [x, z] = [(_a.x + _b.x) / 2, (_a.z + _b.z) / 2];
          let y = (_a.y + _b.y) / 2;
          const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
          if (d > range) continue;
          y += ROAD_LIFT_M + d * ROAD_LIFT_PER_M;
          const [first, last] = [i === 0, i === spec.cars - 1];
          let [dx, dy, dz] = [_a.x - _b.x, _a.y - _b.y, _a.z - _b.z];
          const l = Math.hypot(dx, dy, dz) || 1;
          dx /= l;
          dy /= l;
          dz /= l;
          if (night && (first || last) && lights < LIGHT_CAPACITY) {
            const f = first ? 1 : -1;
            const half = (spec.pitch / 2) * f;
            this.spot.set([x + dx * half - ox, y + 1.2 + dy * half - oy, z + dz * half - oz], lights * 3);
            this.aim.set([dx * f, dy * f, dz * f, first ? 1 : 0], lights * 4);
            lights++;
          }
          if (d > reach) continue;
          // 尾端的端車車頭朝後
          const f = last && !first ? -1 : 1;
          const end = first || last ? 0 : 1;
          const lod = d < NEAR_M && this.counts[ti][end][0] < CAPACITY[end][0] ? 0 : 1;
          const c = this.counts[ti][end];
          if (c[lod] >= CAPACITY[end][lod]) continue;
          const mesh = this.cars[ti][end][lod];
          const k = c[lod]++;
          shown++;
          const h = Math.hypot(dx, dz) || 1;
          // +Z＝行車方向、+X＝左側（Y × Z）、+Y＝車頂
          const [zx, zy, zz] = [dx * f, dy * f, dz * f];
          const [xx, xz] = [(dz / h) * f, (-dx / h) * f];
          const [yx, yy, yz] = [zy * xz, zz * xx - zx * xz, -zy * xx];
          const m = mesh.instanceMatrix.array;
          const o = k * 16;
          m[o] = xx;
          m[o + 1] = 0;
          m[o + 2] = xz;
          m[o + 3] = 0;
          m[o + 4] = yx;
          m[o + 5] = yy;
          m[o + 6] = yz;
          m[o + 7] = 0;
          m[o + 8] = zx;
          m[o + 9] = zy;
          m[o + 10] = zz;
          m[o + 11] = 0;
          m[o + 12] = x - ox;
          m[o + 13] = y - oy;
          m[o + 14] = z - oz;
          m[o + 15] = 1;
          const a = mesh.geometry.getAttribute('aCar').array as Float32Array;
          a[k * 4] = band[0];
          a[k * 4 + 1] = band[1];
          a[k * 4 + 2] = band[2];
          a[k * 4 + 3] = first ? 1 : last ? -1 : 0;
          if (contacts < CONTACT_CAPACITY) {
            const e = this.contact.instanceMatrix.array;
            for (let q = 0; q < 16; q++) e[contacts * 16 + q] = m[o + q];
            e[contacts * 16 + 13] += CONTACT_LIFT_M;
            this.body[contacts * 4] = spec.pitch;
            this.body[contacts * 4 + 1] = spec.width;
            this.body[contacts * 4 + 2] = spec.height;
            contacts++;
          }
          if (lod === 0 && pantos < PANTO_CAPACITY && hasPantograph(type, i, spec.cars)) {
            const e = this.panto.instanceMatrix.array;
            const up = CONTACT_Y - spec.height;
            const p = pantos++ * 16;
            for (let q = 0; q < 16; q++) e[p + q] = m[o + q];
            // 高度依車頂到接觸線縮放；接觸線不隨路面抬高
            for (let q = 0; q < 3; q++) {
              e[p + 12 + q] += m[o + 4 + q] * spec.height;
              e[p + 4 + q] *= up - ROAD_LIFT_M - d * ROAD_LIFT_PER_M;
            }
          }
        }
      }
    }
    this.shown = shown;
    const send = (attr: THREE.BufferAttribute, n: number) => {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n * attr.itemSize);
      attr.needsUpdate = true;
    };
    this.cars.forEach((kinds, ti) =>
      kinds.forEach((lods, end) =>
        lods.forEach((mesh, lod) => {
          mesh.count = this.counts[ti][end][lod];
          mesh.visible = mesh.count > 0;
          if (!mesh.count) return;
          send(mesh.instanceMatrix, mesh.count);
          send(mesh.geometry.getAttribute('aCar') as THREE.BufferAttribute, mesh.count);
        })
      )
    );
    this.contact.count = contacts;
    this.contact.visible = contacts > 0;
    if (contacts) {
      send(this.contact.instanceMatrix, contacts);
      send(this.contact.geometry.getAttribute('aBody') as THREE.BufferAttribute, contacts);
    }
    this.panto.count = pantos;
    this.panto.visible = pantos > 0;
    if (pantos) send(this.panto.instanceMatrix, pantos);
    this.lights.visible = lights > 0;
    this.lights.geometry.setDrawRange(0, lights);
    if (lights) for (const n of ['position', 'aAim']) send(this.lights.geometry.getAttribute(n) as THREE.BufferAttribute, lights);
  }

  dispose(): void {
    this.disposed = true;
    for (const m of [...this.cars.flat(2), this.contact, this.panto]) {
      m.geometry.dispose();
      m.dispose();
    }
    this.lights.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.group.clear();
    this.tiles.clear();
    this.queue = [];
  }
}
