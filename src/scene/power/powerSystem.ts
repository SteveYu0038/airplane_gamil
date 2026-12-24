import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { cloudShadowB } from '../clouds/cloudShadow';
import { pixelAngle } from '../engine/pixelAngle';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import type { Rect } from '../suburb/rectPlacer';
import { TOWER_FLAG, loadPower, type PowerSet } from './powerData';
import { PowerCorridors, WIRE_STRIDE, spanOf, spanOverhang, wiresOf } from './powerLines';
import { createRibbonMaterial, createSolidMaterial, createTowerDepthMaterial, createWireMaterial, type PowerUniforms } from './powerMaterials';
import { createTowerRibbon, createTowerSolid, createWireStrip } from './towerMesh';
import { TOWER, TOWER_SPECS, TOWER_TYPES } from './towerSpec';

/**
 * 輸電鐵塔與電力線（第六輪補修十六）。
 * - 鐵塔為實例化網格，依距離分四級：實體角鋼、完整桿件色帶、簡化色帶、輪廓色帶。
 * - 塔基高度取自畫面上的地形，每 5 km 一格由近而遠計算；地形換細節層級時重算。
 * - 電線為實例化拋物線，掛點與弧垂在載入該檔時計算一次。
 */

export interface PowerSettings {
  /** 鐵塔的顯示距離（m）；電線為其四成五。0＝不顯示 */
  farM: number;
}

export interface PowerStats {
  ready: boolean;
  towers: number;
  wires: number;
  triangles: number;
  pending: number;
}

export const POWER_SOFTWARE_GL: Readonly<PowerSettings> = { farM: 2500 };

const CELL_M = 5000;
/** 各級鐵塔的距離上限與每種塔型的數量上限 */
const LOD_M = [240, 900, 2600, Infinity];
const CAPACITY = [48, 256, 1024, 3072];
/** 電桿只有 11 m 高，再遠就看不到（m） */
const POLE_REACH_M = 3000;
/** 電線：距離小於 WIRE_NEAR_M 用較多分段 */
const WIRE_REACH = 0.45;
const WIRE_NEAR_M = 700;
const WIRE_SEGMENTS = [24, 8];
const WIRE_CAPACITY = [2048, 12288];
/** 相機移動多遠後重新分級 */
const REFILL_M = 30;
const SCAN_S = 0.5;
/** 每影格計算塔基高度的時間上限（ms） */
const BUILD_MS = 0.6;
/** 標示球：兩端皆為紅白塔、跨距達到這個長度的檔（m） */
const BALL_SPAN_M = 180;
const BALL_STEP_M = 32;
const BALL_REACH_M = 2200;
const BALL_CAPACITY = 1024;
const BALL_R = 0.45;
/** 夜間障礙燈的顯示距離為鐵塔的倍數 */
const LIGHT_REACH = 1.4;

interface Cell {
  x: number;
  z: number;
  towers: number[];
  spans: number[];
  /** 電線伸出方格的最遠距離（m） */
  overhang: number;
  /** 塔基高度已計算 */
  built: boolean;
  dirty: boolean;
  lights: GlowPoints | null;
}

/**
 * 桿件與電線不寫深度，畫在雲（順序 3）之前會被遠方的雲蓋住：近處一律畫在雲之後；
 * 遠處的只有相機在雲底以下時才畫在雲之後，從雲上往下看時雲仍會遮住地面的電塔。
 */
const ORDER_BEFORE_CLOUDS = 2.2;
const ORDER_AFTER_CLOUDS = 3.1;

const _m = new THREE.Matrix4();
const _c = new THREE.Color();

export class PowerSystem {
  readonly group = new THREE.Group();
  private readonly uniforms: PowerUniforms = { uPx: { value: 0.001 }, uReach: { value: new THREE.Vector2(1, 1) } };
  private set: PowerSet | null = null;
  private corridors: PowerCorridors | null = null;
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private farM = 0;
  private night = 0;
  private disposed = false;
  private readonly cells: Cell[] = [];
  /** 塔基高度；NaN＝尚未計算 */
  private ground = new Float32Array(0);
  /** 每一檔的電線；塔基改變時清掉重算 */
  private wires: Array<Float32Array | null> = [];
  private spansAt: number[][] = [];
  /** [塔型][分級] */
  private readonly towers: Array<Array<THREE.InstancedMesh>> = [];
  private readonly strips: THREE.Mesh[] = [];
  private balls: THREE.InstancedMesh | null = null;
  private readonly materials: THREE.Material[] = [];
  private queue: Cell[] = [];
  private scanTimer = 0;
  private refill = true;
  private readonly filledAt = new THREE.Vector3(Infinity, 0, 0);
  private triangles = 0;
  private loaded: Promise<void> = Promise.resolve();

  /**
   * surface：畫面上的地面高度；sample：地形資料的高度（遠處尚未建立網格時用於線下避讓）。
   */
  constructor(
    private readonly surface: (x: number, z: number) => number,
    private readonly sample: (x: number, z: number) => number
  ) {
    this.group.name = 'Power';
  }

  apply(s: PowerSettings): void {
    this.farM = s.farM;
    this.uniforms.uReach.value.set(Math.max(1, s.farM), Math.max(1, s.farM * WIRE_REACH));
    this.group.visible = s.farM > 0;
    this.refill = true;
    this.scanTimer = 0;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  /** 載入資料；重複呼叫無作用 */
  load(): void {
    if (this.farM > 0) void this.ensure();
  }

  /** 房屋配置前等資料載入（世界資料已就緒時才呼叫） */
  ensure(): Promise<void> {
    if (this.state !== 'idle') return this.loaded;
    this.state = 'loading';
    this.loaded = loadPower().then((set) => {
      if (this.disposed) return;
      if (set) this.setData(set);
      else this.state = 'error';
    });
    return this.loaded;
  }

  private setData(set: PowerSet): void {
    this.set = set;
    this.corridors = new PowerCorridors(set, this.sample);
    this.ground = new Float32Array(set.count).fill(NaN);
    const spans = set.spans.length / 4;
    this.wires = new Array<Float32Array | null>(spans).fill(null);
    this.spansAt = Array.from({ length: set.count }, () => []);
    const byKey = new Map<string, Cell>();
    const cellOf = (i: number): Cell => {
      const [ix, iz] = [Math.floor(set.at[i * 2] / CELL_M), Math.floor(set.at[i * 2 + 1] / CELL_M)];
      const k = `${ix}_${iz}`;
      let c = byKey.get(k);
      if (!c) byKey.set(k, (c = { x: (ix + 0.5) * CELL_M, z: (iz + 0.5) * CELL_M, towers: [], spans: [], overhang: 0, built: false, dirty: false, lights: null }));
      return c;
    };
    for (let i = 0; i < set.count; i++) cellOf(i).towers.push(i);
    for (let n = 0; n < spans; n++) {
      const [a, b] = [set.spans[n * 4], set.spans[n * 4 + 1]];
      const c = cellOf(a);
      c.spans.push(n);
      c.overhang = Math.max(c.overhang, spanOverhang(set, n, c.x, c.z, CELL_M / 2));
      this.spansAt[a].push(n);
      this.spansAt[b].push(n);
    }
    this.cells.push(...byKey.values());
    this.createMeshes();
    this.state = 'ready';
    this.scanTimer = 0;
  }

  private createMeshes(): void {
    const measure = (renderer: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera) => {
      this.uniforms.uPx.value = pixelAngle(renderer, camera);
    };
    const depth = createTowerDepthMaterial(this.uniforms);
    this.materials.push(depth);
    const place = (mesh: THREE.Mesh, name: string, order: number) => {
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = order;
      mesh.userData.noFarShadow = true;
      mesh.onBeforeRender = measure;
      this.group.add(mesh);
    };
    for (let type = 0; type < TOWER_TYPES; type++) {
      const { height } = TOWER_SPECS[type];
      const solid = createSolidMaterial(this.uniforms, height);
      const ribbon = createRibbonMaterial(this.uniforms, height);
      this.materials.push(solid, ribbon);
      this.towers.push(
        CAPACITY.map((cap, lod) => {
          const geo = lod === 0 ? createTowerSolid(type) : createTowerRibbon(type, (lod - 1) as 0 | 1 | 2);
          geo.setAttribute('aTower', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
          const mesh = new THREE.InstancedMesh(geo, lod === 0 ? solid : ribbon, cap);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.count = 0;
          place(mesh, `PowerTower_${type}_${lod}`, lod === 0 ? 0 : ORDER_AFTER_CLOUDS);
          if (lod === 0) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.customDepthMaterial = depth;
          }
          return mesh;
        })
      );
    }
    const wire = createWireMaterial(this.uniforms);
    this.materials.push(wire);
    WIRE_CAPACITY.forEach((cap, lod) => {
      const geo = createWireStrip(WIRE_SEGMENTS[lod]);
      const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * WIRE_STRIDE), WIRE_STRIDE).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      geo.setAttribute('aTo', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
      geo.setAttribute('aWire', new THREE.InterleavedBufferAttribute(buffer, 2, 6));
      const mesh = new THREE.Mesh(geo, wire);
      place(mesh, `PowerWires_${lod}`, ORDER_AFTER_CLOUDS);
      this.strips.push(mesh);
    });
    const ballMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    ballMat.name = 'PowerMarkerBall';
    this.materials.push(ballMat);
    this.balls = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(BALL_R, 2), ballMat, BALL_CAPACITY);
    this.balls.setColorAt(0, _c.set(0xffffff));
    this.balls.count = 0;
    place(this.balls, 'PowerMarkerBalls', 0);
  }

  /** 地形換細節層級：塔基高度要重算 */
  markDirty(r: WorldRect): void {
    const h = CELL_M / 2;
    for (const c of this.cells) if (c.built && r.maxX >= c.x - h && r.minX <= c.x + h && r.maxZ >= c.z - h && r.minZ <= c.z + h) c.dirty = true;
  }

  getStats(): PowerStats {
    const count = (l: THREE.InstancedMesh[]) => l.reduce((n, m) => n + m.count, 0);
    return {
      ready: this.state === 'ready',
      towers: this.towers.reduce((n, l) => n + count(l), 0),
      wires: this.strips.reduce((n, m) => n + (m.geometry as THREE.InstancedBufferGeometry).instanceCount, 0),
      triangles: this.triangles,
      pending: this.queue.length,
    };
  }

  /** 房屋配置前詢問塔腳與線下走廊；null＝資料尚未載入 */
  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    if (this.state === 'loading') return null;
    return this.corridors && this.farM > 0 ? this.corridors.rects(minX, minZ, maxX, maxZ) : [];
  }

  get waiting(): boolean {
    return this.state === 'loading';
  }

  get enabled(): boolean {
    return this.state === 'ready' && this.farM > 0;
  }

  /** 塔腳或低垂導線的範圍（樹木避讓） */
  covers(x: number, z: number): boolean {
    return this.farM > 0 && this.corridors !== null && this.corridors.covers(x, z);
  }

  update(cam: THREE.Vector3, time: number, dt: number): void {
    if (this.state !== 'ready' || this.farM <= 0) return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < BUILD_MS) this.build(this.queue.shift()!);
    for (const c of this.cells) {
      if (!c.lights) continue;
      c.lights.uniforms.uTime.value = time;
      c.lights.uniforms.uNight.value = this.night;
    }
    if (this.refill || cam.distanceTo(this.filledAt) > REFILL_M) this.fill(cam);
  }

  private distance(c: Cell, cam: THREE.Vector3): number {
    const h = CELL_M / 2;
    return Math.hypot(Math.max(0, Math.abs(cam.x - c.x) - h), Math.max(0, Math.abs(cam.z - c.z) - h));
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ c: Cell; d: number }> = [];
    for (const c of this.cells) {
      const d = this.distance(c, cam);
      if (c.lights) c.lights.points.visible = this.night > 0 && d < this.farM * LIGHT_REACH;
      // 多算一格的範圍，跨格的檔兩端都有高度
      if (d < this.farM * LIGHT_REACH + 1500 && (!c.built || c.dirty)) want.push({ c, d });
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want.map((w) => w.c);
  }

  private build(c: Cell): void {
    const set = this.set!;
    let changed = !c.built;
    const marked: number[] = [];
    for (const i of c.towers) {
      const y = this.surface(set.at[i * 2], set.at[i * 2 + 1]);
      if (set.flags[i] & TOWER_FLAG.marked) marked.push(i);
      if (Math.abs(y - this.ground[i]) < 0.05) continue;
      this.ground[i] = y;
      changed = true;
      for (const n of this.spansAt[i]) this.wires[n] = null;
    }
    c.built = true;
    c.dirty = false;
    if (!changed) return;
    this.refill = true;
    if (c.lights) {
      this.group.remove(c.lights.points);
      c.lights.dispose();
      c.lights = null;
    }
    if (marked.length) {
      c.lights = createGlowPoints(
        'PowerTowerLights',
        marked.map((i) => ({ x: set.at[i * 2], y: this.ground[i] + set.extra[i] + TOWER_SPECS[set.type[i]].height + 0.8, z: set.at[i * 2 + 1], color: 0xff2a1a, size: 5, mode: 1, phase: ((i * 0.618) % 1) * 0.25, nightOnly: 1 })),
        new THREE.Vector3(c.x, 0, c.z)
      );
      c.lights.points.visible = false;
      this.group.add(c.lights.points);
      this.scanTimer = 0;
    }
  }

  /** 依距離把鐵塔與電線分到各級 */
  private fill(cam: THREE.Vector3): void {
    const set = this.set!;
    this.refill = false;
    this.filledAt.copy(cam);
    // 以相機附近的整數位置為原點，避免大座標的浮點誤差
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    const wireM = this.farM * WIRE_REACH;
    const counts = this.towers.map((l) => l.map(() => 0));
    const wireCount = [0, 0];
    const strips = this.strips.map((m) => ((m.geometry.getAttribute('aFrom') as THREE.InterleavedBufferAttribute).data as THREE.InstancedInterleavedBuffer).array as Float32Array);
    let balls = 0;
    for (const c of this.cells) {
      if (!c.built) continue;
      const d0 = this.distance(c, cam);
      const wired = d0 <= wireM + c.overhang;
      if (d0 > this.farM && !wired) continue;
      for (const i of c.towers) {
        const type = set.type[i];
        const [x, y, z] = [set.at[i * 2], this.ground[i], set.at[i * 2 + 1]];
        const dh = Math.hypot(cam.x - x, cam.z - z);
        const top = y + set.extra[i] + TOWER_SPECS[type].height;
        const d = Math.hypot(dh, cam.y > top ? cam.y - top : cam.y < y ? y - cam.y : 0);
        if (d > (type === TOWER.pole ? Math.min(this.farM, POLE_REACH_M) : this.farM)) continue;
        let lod = 0;
        while (d > LOD_M[lod] || (lod < 3 && counts[type][lod] >= CAPACITY[lod])) lod++;
        const n = counts[type][lod];
        if (n >= CAPACITY[lod]) continue;
        counts[type][lod]++;
        const mesh = this.towers[type][lod];
        _m.makeRotationY(-set.heading[i]).setPosition(x - ox, y - oy, z - oz);
        mesh.setMatrixAt(n, _m);
        (mesh.geometry.getAttribute('aTower') as THREE.InstancedBufferAttribute).setXYZW(n, set.extra[i], set.flags[i] & TOWER_FLAG.tension ? 1 : 0, set.flags[i] & TOWER_FLAG.marked ? 1 : 0, 0.82 + 0.3 * ((i * 0.7548) % 1));
      }
      if (!wired) continue;
      for (const n of c.spans) {
        const [a, b] = [set.spans[n * 4], set.spans[n * 4 + 1]];
        const [ga, gb] = [this.ground[a], this.ground[b]];
        if (Number.isNaN(ga) || Number.isNaN(gb)) continue;
        const [ax, az, bx, bz] = [set.at[a * 2], set.at[a * 2 + 1], set.at[b * 2], set.at[b * 2 + 1]];
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((cam.x - ax) * dx + (cam.z - az) * dz) / Math.max(1, dx * dx + dz * dz)));
        const d = Math.hypot(cam.x - ax - dx * t, cam.z - az - dz * t, Math.max(0, cam.y - Math.max(ga, gb) - 60));
        if (d > wireM) continue;
        const w = (this.wires[n] ??= wiresOf(set, n, ga, gb));
        const lod = d < WIRE_NEAR_M && wireCount[0] + w.length / WIRE_STRIDE <= WIRE_CAPACITY[0] ? 0 : 1;
        for (let k = 0; k < w.length && wireCount[lod] < WIRE_CAPACITY[lod]; k += WIRE_STRIDE) {
          const o = wireCount[lod]++ * WIRE_STRIDE;
          const out = strips[lod];
          out[o] = w[k] - ox;
          out[o + 1] = w[k + 1] - oy;
          out[o + 2] = w[k + 2] - oz;
          out[o + 3] = w[k + 3] - ox;
          out[o + 4] = w[k + 4] - oy;
          out[o + 5] = w[k + 5] - oz;
          out[o + 6] = w[k + 6];
          out[o + 7] = w[k + 7];
        }
        if (d < BALL_REACH_M && set.flags[a] & set.flags[b] & TOWER_FLAG.marked) balls = this.addBalls(n, w, balls, ox, oy, oz);
      }
    }
    const farOrder = cam.y < cloudShadowB[0] ? ORDER_AFTER_CLOUDS : ORDER_BEFORE_CLOUDS;
    this.strips[1].renderOrder = farOrder;
    this.triangles = 0;
    this.towers.forEach((l, type) =>
      l.forEach((mesh, lod) => {
        mesh.count = counts[type][lod];
        mesh.visible = mesh.count > 0;
        if (lod > 1) mesh.renderOrder = farOrder;
        mesh.position.set(ox, oy, oz);
        this.triangles += (mesh.count * mesh.geometry.index!.count) / 3;
        if (!mesh.count) return;
        for (const attr of [mesh.instanceMatrix, mesh.geometry.getAttribute('aTower') as THREE.InstancedBufferAttribute]) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, mesh.count * attr.itemSize);
          attr.needsUpdate = true;
        }
      })
    );
    this.strips.forEach((mesh, lod) => {
      const geo = mesh.geometry as THREE.InstancedBufferGeometry;
      geo.instanceCount = wireCount[lod];
      mesh.visible = wireCount[lod] > 0;
      mesh.position.set(ox, oy, oz);
      this.triangles += (wireCount[lod] * geo.index!.count) / 3;
      const { data } = geo.getAttribute('aFrom') as THREE.InterleavedBufferAttribute;
      data.clearUpdateRanges();
      data.addUpdateRange(0, wireCount[lod] * WIRE_STRIDE);
      data.needsUpdate = true;
    });
    const mesh = this.balls!;
    mesh.count = balls;
    mesh.visible = balls > 0;
    mesh.position.set(ox, oy, oz);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    this.triangles += (balls * mesh.geometry.getAttribute('position').count) / 3;
  }

  /** 架空地線上的標示球：紅、白相間 */
  private addBalls(n: number, w: Float32Array, count: number, ox: number, oy: number, oz: number): number {
    const s = spanOf(this.set!, n);
    if (s.length < BALL_SPAN_M) return count;
    const k = w.length - WIRE_STRIDE;
    const steps = Math.floor(s.length / BALL_STEP_M);
    for (let i = 1; i < steps && count < BALL_CAPACITY; i++, count++) {
      const t = i / steps;
      _m.makeTranslation(w[k] + (w[k + 3] - w[k]) * t - ox, w[k + 1] + (w[k + 4] - w[k + 1]) * t - 4 * w[k + 6] * t * (1 - t) - oy, w[k + 2] + (w[k + 5] - w[k + 2]) * t - oz);
      this.balls!.setMatrixAt(count, _m);
      this.balls!.setColorAt(count, _c.setRGB(i % 2 ? 0.55 : 0.8, i % 2 ? 0.05 : 0.8, i % 2 ? 0.03 : 0.78));
    }
    return count;
  }

  dispose(): void {
    this.disposed = true;
    for (const c of this.cells) c.lights?.dispose();
    for (const l of this.towers) {
      for (const m of l) {
        m.geometry.dispose();
        m.dispose();
      }
    }
    for (const m of this.strips) m.geometry.dispose();
    this.balls?.geometry.dispose();
    this.balls?.dispose();
    for (const m of this.materials) m.dispose();
    this.group.clear();
  }
}
