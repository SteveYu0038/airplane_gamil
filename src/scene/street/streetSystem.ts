import * as THREE from 'three';
import { isInAnyRunwayCorridor, isWorldDataLoaded, sampleTerrainHeight, type WorldRect } from '../../sim/terrainData';
import { FACADE_TYPES } from '../buildings/facadeAtlas';
import type { BuildingField } from '../buildings/buildingField';
import { FOOTPRINT } from '../buildings/catalog';
import type { Plaza } from '../city/cityLayout';
import { linesIn, loadRoadsInRect, signalsIn } from '../roads/roadData';
import type { RoadLine } from '../roads/roadTiles';
import { VEHICLE } from '../roads/trafficPlan';
import { vehicleColor } from '../roads/vehicleMeshes';
import type { SuburbSystem } from '../suburb/suburbSystem';
import type { TerrainStreamer } from '../terrainStreamer';
import type { PlantedTree } from '../vegetation/vegetationSystem';
import { isPlazaStone, townCoreAt } from '../terrainDetail';
import { parkingBays, type Bay } from './parkingLots';
import { SIGN_ARTS, createSignAtlas } from './signAtlas';
import { BIKE_LODS, CAR_LODS, PARKED_TYPES, SIGN_STRIDE, createParkedGeometries, createParkedMaterial, createSignMaterial, parkedCarReach, signGeometry } from './streetModels';
import { RoadGrid, SIGN_TYPES, STREET_CELL_M, planLots, planPlaza, planSigns, planStreets, type ParkedVehicle, type StreetSign, type StreetTree } from './streetPlan';

/**
 * 市街的街道物件（第七輪第三批）：行道樹、停放的汽機車與直立招牌。
 * - 以 240 m 為一格跟隨相機；該處房屋配置完成後才產生，避開房屋與其他道路
 * - 停放車輛全部一個 BatchedMesh（三級 LOD），招牌一個實例網格，合計 2 次繪製（不含陰影）
 * - 行道樹交給植被系統，與周邊樹林共用模型、遠景圖集與樹影
 * 沒有模型檔與圖檔，不增加下載量。
 */

export interface StreetSettings {
  enabled: boolean;
  /** 顯示距離與切換距離的倍率（高畫質＝1） */
  scale: number;
}
export const STREET_OFF: Readonly<StreetSettings> = { enabled: false, scale: 0 };
/** 軟體繪製（CI） */
export const STREET_SOFTWARE_GL: Readonly<StreetSettings> = { enabled: true, scale: 0.3 };

export interface StreetStats {
  cells: number;
  pending: number;
  trees: number;
  /** 目前畫出的停放車輛與招牌 */
  vehicles: number;
  signs: number;
}

/** 最遠距離（公尺，高畫質）：行道樹的產生範圍、汽車、機車、招牌 */
const TREE_M = 1500;
const CAR_M = 620;
const BIKE_M = 300;
const SIGN_M = 640;
const MAX_VEHICLES = 6144;
const MAX_SIGNS = 4096;
const BUDGET_MS = 1.2;
const LEVEL_CHECK_S = 0.25;
const REBASE_M = 4000;
/** 嘉義以南（遊戲 z > 80 km），與市郊房屋樣式的分界一致 */
const SOUTH_Z = 80000;
/** 行道樹的淨空高度（公尺） */
const TREE_TOP_M = 9;

interface Cell {
  key: string;
  x: number;
  z: number;
  state: 'wait' | 'loading' | 'loaded' | 'ready';
  lines: RoadLine[];
  /** 號誌節點的世界座標 x, z, … */
  signals: number[];
  trees: number;
  vehicles: ParkedVehicle[];
  signs: StreetSign[];
  /** 停放車輛在批次中的編號與層級（−1＝沒有畫） */
  ids: Int32Array;
  levels: Int8Array;
  dirty: boolean;
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _c = new THREE.Color();
const _c4 = new THREE.Vector4();

export class StreetSystem {
  readonly group = new THREE.Group();
  private settings: StreetSettings = { ...STREET_OFF };
  private readonly cells = new Map<string, Cell>();
  /** 已交給植被系統的格子：植被自己保存栽植清單，離開再回來不可重複加入 */
  private readonly planted = new Set<string>();
  /** 其他系統提供的停放車輛（機場停車場），依格子分組 */
  private readonly lots = new Map<string, ParkedVehicle[]>();
  private queue: Cell[] = [];
  private batch: THREE.BatchedMesh | null = null;
  /** 各車種各層級的幾何編號 */
  private geometryIds: number[][] = [];
  private readonly free: number[] = [];
  private readonly origin = new THREE.Vector3();
  private signMesh: THREE.Mesh<THREE.InstancedBufferGeometry> | null = null;
  private signBuffer: THREE.InstancedInterleavedBuffer | null = null;
  private atlas: THREE.Texture | null = null;
  private readonly signFar = { value: SIGN_M };
  private readonly scanAt = new THREE.Vector3(Infinity, 0, 0);
  private readonly signAt = new THREE.Vector3(Infinity, 0, 0);
  private signsStale = false;
  private time = 0;
  private nextScan = 0;
  private nextLevels = 0;
  private shownVehicles = 0;
  private shownSigns = 0;
  private disposed = false;

  constructor(
    private readonly terrain: TerrainStreamer,
    private readonly suburbs: SuburbSystem,
    private readonly buildings: BuildingField,
    private readonly plazas: () => readonly Plaza[],
    private readonly plant: (trees: readonly PlantedTree[]) => void,
    /** 校園、醫院與廠區：院落內的停車格，以及某點是否屬於這些用地 */
    private readonly yards: { bays: (r: { minX: number; minZ: number; maxX: number; maxZ: number }) => Bay[]; contains: (x: number, z: number) => boolean }
  ) {
    this.group.name = 'Street';
    terrain.onSurfaceChanged((r) => this.markDirty(r));
  }

  apply(s: StreetSettings): void {
    this.settings = { ...s };
    this.group.visible = s.enabled;
    this.signFar.value = SIGN_M * Math.max(s.scale, 0.01);
    parkedCarReach.value = s.enabled ? CAR_M * s.scale : 0;
    this.nextScan = 0;
    this.signsStale = true;
    if (!s.enabled) for (const c of [...this.cells.values()]) this.release(c);
  }

  getStats(): StreetStats {
    let trees = 0;
    let pending = 0;
    for (const c of this.cells.values()) {
      trees += c.trees;
      if (c.state !== 'ready') pending++;
    }
    return { cells: this.cells.size, pending, trees, vehicles: this.shownVehicles, signs: this.shownSigns };
  }

  /** 加入固定的停放車輛（世界座標，y 已知）；所在格子不必有道路 */
  park(vehicles: readonly ParkedVehicle[]): void {
    const added = new Map<string, ParkedVehicle[]>();
    for (const v of vehicles) {
      const key = `${Math.floor(v.x / STREET_CELL_M)}_${Math.floor(v.z / STREET_CELL_M)}`;
      const list = added.get(key);
      if (list) list.push(v);
      else added.set(key, [v]);
    }
    for (const [key, list] of added) {
      this.lots.set(key, [...(this.lots.get(key) ?? []), ...list]);
      const c = this.cells.get(key);
      if (c?.state === 'ready') this.setVehicles(c, [...c.vehicles, ...list]);
    }
  }

  update(cam: THREE.Vector3, dt: number): void {
    if (!this.settings.enabled || this.disposed || !isWorldDataLoaded()) return;
    this.time += dt;
    if (this.time >= this.nextScan || Math.hypot(cam.x - this.scanAt.x, cam.z - this.scanAt.z) > 80) this.scan(cam);
    this.generate(Math.max(BUDGET_MS, dt * 1000 * 0.04));
    if (this.time < this.nextLevels) return;
    this.nextLevels = this.time + LEVEL_CHECK_S;
    if (!this.batch && [...this.cells.values()].some((c) => c.vehicles.length || c.signs.length)) this.mount();
    if (!this.batch) return;
    if (Math.hypot(cam.x - this.origin.x, cam.z - this.origin.z) > REBASE_M) {
      this.origin.set(Math.round(cam.x), 0, Math.round(cam.z));
      for (const m of [this.batch, this.signMesh!]) {
        m.position.copy(this.origin);
        m.updateMatrixWorld(true);
      }
      for (const c of this.cells.values()) c.dirty = true;
      this.signsStale = true;
    }
    this.updateVehicles(cam);
    if (this.signsStale || cam.distanceTo(this.signAt) > 40) this.updateSigns(cam);
  }

  dispose(): void {
    this.disposed = true;
    if (this.batch) {
      (this.batch.material as THREE.Material).dispose();
      this.batch.dispose();
    }
    if (this.signMesh) {
      this.signMesh.geometry.dispose();
      (this.signMesh.material as THREE.Material).dispose();
    }
    this.atlas?.dispose();
    this.cells.clear();
  }

  private scan(cam: THREE.Vector3): void {
    this.nextScan = this.time + 1;
    this.scanAt.copy(cam);
    const far = TREE_M * Math.max(this.settings.scale, 0.2);
    const S = STREET_CELL_M;
    const distTo = (x: number, z: number) => Math.hypot(Math.max(x - cam.x, 0, cam.x - x - S), Math.max(z - cam.z, 0, cam.z - z - S));
    // 飛得比產生範圍還高時不需要新的格子
    if (cam.y - Math.max(0, sampleTerrainHeight(cam.x, cam.z)) < far) {
      for (let ix = Math.floor((cam.x - far) / S); ix <= Math.floor((cam.x + far) / S); ix++) {
        for (let iz = Math.floor((cam.z - far) / S); iz <= Math.floor((cam.z + far) / S); iz++) {
          const key = `${ix}_${iz}`;
          if (this.cells.has(key) || distTo(ix * S, iz * S) > far) continue;
          this.cells.set(key, { key, x: ix * S, z: iz * S, state: 'wait', lines: [], signals: [], trees: 0, vehicles: [], signs: [], ids: new Int32Array(0), levels: new Int8Array(0), dirty: false });
        }
      }
    }
    for (const c of [...this.cells.values()]) if (distTo(c.x, c.z) > far + S * 1.5) this.release(c);
    this.queue = [...this.cells.values()].filter((c) => c.state !== 'ready').sort((a, b) => distTo(a.x, a.z) - distTo(b.x, b.z));
  }

  private generate(budgetMs: number): void {
    const t0 = performance.now();
    let loading = 0;
    for (const c of this.queue) {
      if (c.state === 'loading') loading++;
      if (c.state === 'wait' && loading < 4 && this.suburbs.state(c.x, c.z, c.x + 1, c.z + 1) !== 'wait') {
        this.load(c);
        loading++;
      }
      if (c.state !== 'loaded') continue;
      const built = this.suburbs.state(c.x, c.z, c.x + 1, c.z + 1);
      if (built === 'wait') continue;
      this.plan(c, built === 'ok');
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  private load(c: Cell): void {
    c.state = 'loading';
    const pad = 40;
    const r = [c.x - pad, c.z - pad, c.x + STREET_CELL_M + pad, c.z + STREET_CELL_M + pad] as const;
    loadRoadsInRect(...r)
      .then((tiles) => {
        c.lines = tiles.flatMap((t) => linesIn(t, ...r));
        c.signals = tiles.flatMap((t) => signalsIn(t, ...r));
      })
      .catch(() => (c.lines = []))
      .finally(() => (c.state = 'loaded'));
  }

  /** 該格的房屋已配置完成：排出街道物件 */
  private plan(c: Cell, built: boolean): void {
    c.state = 'ready';
    const lot = this.lots.get(c.key);
    if (lot) this.setVehicles(c, lot);
    const { lines, signals } = c;
    c.lines = [];
    c.signals = [];
    const placer = this.suburbs.placerAt(c.x + 1, c.z + 1);
    if (!built || !placer || !lines.length) return;
    const r = { minX: c.x, minZ: c.z, maxX: c.x + STREET_CELL_M, maxZ: c.z + STREET_CELL_M };
    const grid = new RoadGrid(lines, r, signals);
    const site = {
      town: (x: number, z: number) => this.suburbs.isTown(x, z),
      built: (x: number, z: number, margin: number) => placer.coversWall(x, z, margin),
    };
    const { trees, vehicles } = planStreets(r, lines, grid, site, c.z > SOUTH_Z);
    for (const p of this.plazas()) if (p.rect.x >= r.minX && p.rect.x < r.maxX && p.rect.z >= r.minZ && p.rect.z < r.maxZ) planPlaza(p.rect, grid, site.town, trees);
    planLots(parkingBays(r, townCoreAt, (x, z) => isPlazaStone(x, z) || this.yards.contains(x, z)), grid, site, vehicles);
    planLots(this.yards.bays(r), grid, { ...site, town: () => true }, vehicles);
    this.buildings.visit(r.minX, r.minZ, r.maxX, r.maxZ, (d, o, ox, oz) => {
      const type = FACADE_TYPES[d[o + 7]];
      if (!SIGN_TYPES.has(type)) return;
      const f = FOOTPRINT[type];
      const [nx, nz] = [Math.sin(d[o + 3]), Math.cos(d[o + 3])];
      const half = (f.d * d[o + 6]) / 2;
      planSigns({ x: d[o] + ox + nx * half, z: d[o + 2] + oz + nz * half, y: d[o + 1], nx, nz, w: f.w * d[o + 4] }, grid, SIGN_ARTS.length, c.signs);
    });
    this.setVehicles(c, lot ? [...lot, ...vehicles] : vehicles);
    c.trees = trees.length;
    if (c.signs.length) this.signsStale = true;
    this.plantTrees(c.key, trees);
  }

  /** 換上新的車輛清單；已畫出的車保留編號（清單只會往後加） */
  private setVehicles(c: Cell, vehicles: ParkedVehicle[]): void {
    const ids = new Int32Array(vehicles.length).fill(-1);
    const levels = new Int8Array(vehicles.length).fill(-1);
    ids.set(c.ids);
    levels.set(c.levels);
    Object.assign(c, { vehicles, ids, levels });
  }

  private plantTrees(key: string, trees: readonly StreetTree[]): void {
    if (!trees.length || this.planted.has(key)) return;
    this.planted.add(key);
    this.plant(trees.filter((t) => !isInAnyRunwayCorridor(t.x, t.z, TREE_TOP_M)).map((t) => ({ ...t, y: 0, onGround: true, street: true })));
  }

  private mount(): void {
    const models = createParkedGeometries();
    const all = models.flat();
    const sum = (f: (g: THREE.BufferGeometry) => number) => all.reduce((s, g) => s + f(g), 0);
    const mesh = new THREE.BatchedMesh(MAX_VEHICLES, sum((g) => g.getAttribute('position').count), sum((g) => g.getIndex()!.count), createParkedMaterial());
    mesh.name = 'Street_Parked';
    mesh.frustumCulled = false;
    mesh.sortObjects = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.noFarShadow = true;
    this.geometryIds = models.map((list) => list.map((g) => mesh.addGeometry(g)));
    all.forEach((g) => g.dispose());
    for (let i = 0; i < MAX_VEHICLES; i++) {
      const id = mesh.addInstance(this.geometryIds[0][0]);
      mesh.setVisibleAt(id, false);
      this.free.push(id);
    }
    this.free.reverse();
    mesh.setColorAt(0, _c.setRGB(1, 1, 1));
    this.batch = mesh;

    this.atlas = createSignAtlas();
    const base = signGeometry();
    const geo = new THREE.InstancedBufferGeometry();
    for (const [k, a] of Object.entries(base.attributes)) geo.setAttribute(k, a);
    this.signBuffer = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX_SIGNS * SIGN_STRIDE), SIGN_STRIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    geo.setAttribute('iSignA', new THREE.InterleavedBufferAttribute(this.signBuffer, 4, 0));
    geo.setAttribute('iSignB', new THREE.InterleavedBufferAttribute(this.signBuffer, 4, 4));
    geo.instanceCount = 0;
    this.signMesh = new THREE.Mesh(geo, createSignMaterial(this.atlas, this.signFar));
    this.signMesh.name = 'Street_Signs';
    this.signMesh.frustumCulled = false;
    this.signMesh.receiveShadow = true;
    this.signMesh.userData.noFarShadow = true;
    this.signMesh.visible = false;
    for (const m of [mesh, this.signMesh]) {
      m.position.copy(this.origin);
      this.group.add(m);
      m.updateMatrixWorld(true);
    }
  }

  private updateVehicles(cam: THREE.Vector3): void {
    const mesh = this.batch!;
    const k = this.settings.scale;
    let shown = 0;
    for (const c of this.cells.values()) {
      if (!c.vehicles.length) continue;
      const near = Math.hypot(Math.max(c.x - cam.x, 0, cam.x - c.x - STREET_CELL_M), Math.max(c.z - cam.z, 0, cam.z - c.z - STREET_CELL_M));
      const live = near < CAR_M * k * 1.05;
      for (let i = 0; i < c.vehicles.length; i++) {
        const v = c.vehicles[i];
        const old = c.levels[i];
        let level = -1;
        if (live) {
          const bike = v.type === VEHICLE.scooter;
          const lods = bike ? BIKE_LODS : CAR_LODS;
          const d = Math.hypot(v.x - cam.x, (v.y ?? cam.y) - cam.y, v.z - cam.z) / k;
          // 已畫出的車多留 6%，不會在邊界來回切換
          if (d < (bike ? BIKE_M : CAR_M) * (old >= 0 ? 1.06 : 1)) level = d < lods[0] * (old === 0 ? 1.06 : 1) ? 0 : d < lods[1] * (old === 1 ? 1.06 : 1) ? 1 : 2;
        }
        if (level < 0) {
          if (c.ids[i] >= 0) this.drop(c, i);
          continue;
        }
        const fresh = c.ids[i] < 0;
        if (fresh || c.dirty) {
          const y = v.flat ? v.y! : this.terrain.surfaceHeight(v.x, v.z);
          if (y === null) {
            if (!fresh) shown++;
            continue;
          }
          v.y = y;
        }
        if (fresh) {
          const id = this.free.pop();
          if (id === undefined) continue;
          c.ids[i] = id;
          mesh.setVisibleAt(id, true);
          vehicleColor(v.type, v.hue, _c);
          mesh.setColorAt(id, _c4.set(_c.r, _c.g, _c.b, 1));
        }
        if (level !== old) {
          c.levels[i] = level;
          mesh.setGeometryIdAt(c.ids[i], this.geometryIds[PARKED_TYPES.indexOf(v.type as (typeof PARKED_TYPES)[number])][level]);
        }
        if (fresh || c.dirty) mesh.setMatrixAt(c.ids[i], this.poseOf(v));
        shown++;
      }
      if (live) c.dirty = false;
    }
    this.shownVehicles = shown;
    mesh.visible = shown > 0;
  }

  /** 車頭朝 +Z；依前後兩點的地面高度傾斜 */
  private poseOf(v: ParkedVehicle): THREE.Matrix4 {
    const reach = v.type === VEHICLE.scooter ? 0.8 : 2;
    const y = v.y!;
    const front = v.flat ? y : (this.terrain.surfaceHeight(v.x + v.dx * reach, v.z + v.dz * reach) ?? y);
    const back = v.flat ? y : (this.terrain.surfaceHeight(v.x - v.dx * reach, v.z - v.dz * reach) ?? y);
    _z.set(v.dx, Math.max(-0.35, Math.min(0.35, (front - back) / (2 * reach))), v.dz).normalize();
    _x.set(0, 1, 0).cross(_z).normalize();
    _y.crossVectors(_z, _x);
    return _m.makeBasis(_x, _y, _z).setPosition(v.x - this.origin.x, (front + back) / 2, v.z - this.origin.z);
  }

  private updateSigns(cam: THREE.Vector3): void {
    const mesh = this.signMesh!;
    const buf = this.signBuffer!;
    this.signsStale = false;
    this.signAt.copy(cam);
    const far = this.signFar.value + 60;
    let n = 0;
    for (const c of this.cells.values()) {
      if (!c.signs.length || Math.hypot(Math.max(c.x - cam.x, 0, cam.x - c.x - STREET_CELL_M), Math.max(c.z - cam.z, 0, cam.z - c.z - STREET_CELL_M)) > far) continue;
      for (const s of c.signs) {
        if (n >= MAX_SIGNS) break;
        if (Math.hypot(s.x - cam.x, s.y - cam.y, s.z - cam.z) > far) continue;
        buf.array.set([s.x - this.origin.x, s.y, s.z - this.origin.z, Math.atan2(-s.nx, -s.nz), s.lift, s.w, s.h, s.art + (s.lit ? 0.5 : 0)], n * SIGN_STRIDE);
        n++;
      }
    }
    buf.clearUpdateRanges();
    buf.addUpdateRange(0, n * SIGN_STRIDE);
    buf.needsUpdate = true;
    mesh.geometry.instanceCount = n;
    mesh.visible = n > 0;
    this.shownSigns = n;
  }

  private drop(c: Cell, i: number): void {
    this.batch!.setVisibleAt(c.ids[i], false);
    this.free.push(c.ids[i]);
    c.ids[i] = c.levels[i] = -1;
  }

  private release(c: Cell): void {
    for (let i = 0; i < c.ids.length; i++) if (c.ids[i] >= 0) this.drop(c, i);
    if (c.signs.length) this.signsStale = true;
    this.cells.delete(c.key);
  }

  private markDirty(r: WorldRect): void {
    for (const c of this.cells.values()) if (c.x <= r.maxX && c.x + STREET_CELL_M >= r.minX && c.z <= r.maxZ && c.z + STREET_CELL_M >= r.minZ) c.dirty = true;
  }
}
