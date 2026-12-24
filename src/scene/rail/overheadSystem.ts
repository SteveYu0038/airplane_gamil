import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { pixelAngle } from '../engine/pixelAngle';
import { createRibbonMaterial, createSolidMaterial, createTowerDepthMaterial, createWireMaterial, type PowerUniforms } from '../power/powerMaterials';
import { createWireStrip } from '../power/towerMesh';
import { lineSurface } from '../roads/lineSurface';
import type { BenchPlanner } from '../roads/roadBench';
import { RAIL_BED, type RoadLine } from '../roads/roadTiles';
import { MASTS, createMastRibbon, createMastSolid } from './mastMesh';
import { MAST_STRIDE, RailObstacles, SPAN_STRIDE, nodeKey, planRun, type MastRun } from './mastPlan';

/**
 * 電車線與電車線桿（第六輪補修二十五）。資料由道路分塊的電氣化軌道即時配置，只在靠近時計算。
 * 近處的桿子是實體管件，遠處改為面向相機的色帶；接觸線、吊架線與饋電線沿用電力線的材質。
 */

/** 近景桿的距離（m）與各層級的實例上限 */
const SOLID_M = 260;
const CAPACITY = [320, 2400] as const;
/** 電線、吊弦的顯示距離相對於桿子的比例與上限（m） */
const WIRE_SHARE = 0.4;
const DROPPER_REACH_M = 300;
/** 近景線（分段多）與遠景線、吊弦的上限 */
const WIRE_CAPACITY = [1400, 5200] as const;
const WIRE_SEGMENTS = [7, 2] as const;
const WIRE_NEAR_M = 320;
const MARGIN_M = 250;
const REFILL_M = 30;
const SCAN_S = 0.5;
const REBUILD_S = 4;
const ORDER = 3.1;

interface Run {
  id: number;
  box: WorldRect;
  hasEnd: readonly [boolean, boolean];
  data: MastRun | null;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  rect: WorldRect;
  lines: readonly RoadLine[];
  bench?: BenchPlanner;
  skip?: (x: number, z: number) => boolean;
  obstacles: RailObstacles;
  runs: Run[] | null;
}

const boxDistance = (r: WorldRect, x: number, z: number): number => Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

export class OverheadSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly uniforms: PowerUniforms = { uPx: { value: 0.001 }, uReach: { value: new THREE.Vector2() } };
  /** [型式][近景、遠景] */
  private readonly masts: THREE.InstancedMesh[][] = [];
  private readonly strips: THREE.Mesh[] = [];
  private readonly materials: THREE.Material[] = [];
  private reach = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: Array<{ tile: Tile; run: Run }> = [];
  private refill = false;
  private readonly filledAt = new THREE.Vector3(1e9, 0, 0);
  private triangles = 0;

  constructor(
    private readonly surface: (x: number, z: number) => number,
    private readonly avoid?: (x: number, z: number) => boolean
  ) {
    this.group.name = 'RailOverhead';
    this.createMeshes();
  }

  private createMeshes(): void {
    const measure = (renderer: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera) => {
      this.uniforms.uPx.value = pixelAngle(renderer, camera);
    };
    const place = (mesh: THREE.Mesh, name: string, order: number) => {
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = order;
      mesh.userData.noFarShadow = true;
      mesh.onBeforeRender = measure;
      this.group.add(mesh);
    };
    const [solid, ribbon, depth, wire] = [createSolidMaterial(this.uniforms, 7.5), createRibbonMaterial(this.uniforms, 7.5), createTowerDepthMaterial(this.uniforms), createWireMaterial(this.uniforms)];
    this.materials.push(solid, ribbon, depth, wire);
    MASTS.forEach((spec, type) => {
      this.masts.push(
        CAPACITY.map((cap, lod) => {
          const geo = lod === 0 ? createMastSolid(spec) : createMastRibbon(spec);
          const shade = new Float32Array(cap * 4);
          for (let i = 0; i < cap; i++) shade[i * 4 + 3] = 0.86 + 0.2 * ((i * 0.618) % 1);
          geo.setAttribute('aTower', new THREE.InstancedBufferAttribute(shade, 4));
          const mesh = new THREE.InstancedMesh(geo, lod === 0 ? solid : ribbon, cap);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.count = 0;
          place(mesh, `RailMast_${type}_${lod}`, lod === 0 ? 0 : ORDER);
          if (lod === 0) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.customDepthMaterial = depth;
          }
          return mesh;
        })
      );
    });
    WIRE_CAPACITY.forEach((cap, lod) => {
      const geo = createWireStrip(WIRE_SEGMENTS[lod]);
      const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * SPAN_STRIDE), SPAN_STRIDE).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
      geo.setAttribute('aTo', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
      geo.setAttribute('aWire', new THREE.InterleavedBufferAttribute(buffer, 2, 6));
      const mesh = new THREE.Mesh(geo, wire);
      place(mesh, `RailWires_${lod}`, ORDER);
      this.strips.push(mesh);
    });
  }

  setDistance(m: number): void {
    this.reach = m;
    this.uniforms.uReach.value.set(m, m * WIRE_SHARE);
    this.group.visible = m > 0;
    this.scanTimer = 0;
    this.refill = true;
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], skip?: (x: number, z: number) => boolean, bench?: BenchPlanner): void {
    if (!lines.some((l) => RAIL_BED[l.kind]?.wired)) return;
    this.tiles.set(key, { rect, lines, skip, bench, obstacles: new RailObstacles(lines, this.avoid), runs: null });
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    this.queue = this.queue.filter((q) => q.tile !== t);
    this.tiles.delete(key);
    this.refill = true;
  }

  /** 地形換細節層級：桿腳高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) for (const run of t.runs ?? []) if (run.data && r.maxX >= run.box.minX && r.minX <= run.box.maxX && r.maxZ >= run.box.minZ && r.minZ <= run.box.maxZ) run.dirty = true;
  }

  getStats(): { masts: number; wires: number; triangles: number; pending: number } {
    let pending = this.queue.length;
    if (this.reach > 0) for (const t of this.tiles.values()) if (!t.runs) pending++;
    return {
      masts: this.masts.reduce((n, l) => n + l.reduce((k, m) => k + m.count, 0), 0),
      wires: this.strips.reduce((n, m) => n + (m.geometry as THREE.InstancedBufferGeometry).instanceCount, 0),
      triangles: this.triangles,
      pending,
    };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.reach <= 0) return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
    }
    if (budgetMs > 0) this.build(budgetMs);
    if (this.refill || cam.distanceTo(this.filledAt) > REFILL_M) this.fill(cam);
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ tile: Tile; run: Run; d: number }> = [];
    for (const tile of this.tiles.values()) {
      if (!tile.runs || boxDistance(tile.rect, cam.x, cam.z) > this.reach + MARGIN_M * 4) continue;
      for (const run of tile.runs) {
        const d = boxDistance(run.box, cam.x, cam.z);
        if (d > this.reach + MARGIN_M * 4) run.data = null;
        else if (d < this.reach + MARGIN_M && (!run.data || (run.dirty && this.time - run.builtAt > REBUILD_S))) want.push({ tile, run, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  private build(budgetMs: number): void {
    const t0 = performance.now();
    const late = () => performance.now() - t0 > budgetMs;
    for (const t of this.tiles.values()) {
      if (t.runs) continue;
      if (!t.obstacles.step(late)) return;
      this.layout(t);
      this.scanTimer = 0;
      if (late()) return;
    }
    while (this.queue.length && !late()) {
      const { tile, run } = this.queue.shift()!;
      const ln = tile.lines[run.id];
      run.data = planRun(ln, run.id, lineSurface(ln, this.surface, tile.bench, tile.skip), tile.obstacles, run.hasEnd);
      run.dirty = false;
      run.builtAt = this.time;
      this.refill = true;
    }
  }

  /** 同一節點只由第一條線立桿 */
  private layout(t: Tile): void {
    t.runs = [];
    const nodes = new Set<string>();
    const first = (x: number, z: number): boolean => {
      const k = nodeKey(x, z);
      if (nodes.has(k)) return false;
      nodes.add(k);
      return true;
    };
    t.lines.forEach((ln, id) => {
      if (!RAIL_BED[ln.kind]?.wired) return;
      const p = ln.pts;
      const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (let i = 0; i < p.length; i += 2) {
        box.minX = Math.min(box.minX, p[i]);
        box.maxX = Math.max(box.maxX, p[i]);
        box.minZ = Math.min(box.minZ, p[i + 1]);
        box.maxZ = Math.max(box.maxZ, p[i + 1]);
      }
      t.runs!.push({ id, box, hasEnd: [first(p[0], p[1]), first(p[p.length - 2], p[p.length - 1])], data: null, dirty: false, builtAt: -1e9 });
    });
  }

  /** 把範圍內的桿子與電線寫入實例緩衝；座標相對於相機附近的整數位置 */
  private fill(cam: THREE.Vector3): void {
    this.refill = false;
    this.filledAt.copy(cam);
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    this.group.position.set(ox, oy, oz);
    const counts = MASTS.map(() => [0, 0]);
    const wires = [0, 0];
    const wireM = this.reach * WIRE_SHARE;
    const buffers = this.strips.map((m) => ((m.geometry as THREE.InstancedBufferGeometry).getAttribute('aFrom') as THREE.InterleavedBufferAttribute).data);
    const put = (w: Float64Array, lodOf: (d: number) => number, limit: number) => {
      for (let i = 0; i < w.length; i += SPAN_STRIDE) {
        const d = Math.hypot((w[i] + w[i + 3]) / 2 - cam.x, w[i + 1] - cam.y, (w[i + 2] + w[i + 5]) / 2 - cam.z);
        if (d > limit) continue;
        const lod = lodOf(d);
        if (wires[lod] >= WIRE_CAPACITY[lod]) continue;
        const o = wires[lod]++ * SPAN_STRIDE;
        const a = buffers[lod].array;
        a[o] = w[i] - ox;
        a[o + 1] = w[i + 1] - oy;
        a[o + 2] = w[i + 2] - oz;
        a[o + 3] = w[i + 3] - ox;
        a[o + 4] = w[i + 4] - oy;
        a[o + 5] = w[i + 5] - oz;
        a[o + 6] = w[i + 6];
        a[o + 7] = w[i + 7];
      }
    };
    for (const t of this.tiles.values()) {
      for (const { box, data } of t.runs ?? []) {
        if (!data) continue;
        const d0 = boxDistance(box, cam.x, cam.z);
        if (d0 > this.reach) continue;
        const m = data.masts;
        for (let i = 0; i < m.length; i += MAST_STRIDE) {
          const d = Math.hypot(m[i] - cam.x, m[i + 1] - cam.y, m[i + 2] - cam.z);
          if (d > this.reach) continue;
          const type = m[i + 5];
          const lod = d < SOLID_M && counts[type][0] < CAPACITY[0] ? 0 : 1;
          if (counts[type][lod] >= CAPACITY[lod]) continue;
          const [dx, dz] = [m[i + 3], m[i + 4]];
          // +Z＝(dx, dz)、+X＝Y × Z
          const e = this.masts[type][lod].instanceMatrix.array;
          e.set([dz, 0, -dx, 0, 0, 1, 0, 0, dx, 0, dz, 0, m[i] - ox, m[i + 1] - oy, m[i + 2] - oz, 1], counts[type][lod]++ * 16);
        }
        if (d0 < wireM) put(data.wires, (d) => (d < WIRE_NEAR_M ? 0 : 1), wireM);
        if (d0 < DROPPER_REACH_M) put(data.droppers, () => 1, Math.min(wireM, DROPPER_REACH_M));
      }
    }
    this.triangles = 0;
    this.masts.forEach((l, type) =>
      l.forEach((mesh, lod) => {
        mesh.count = counts[type][lod];
        mesh.visible = mesh.count > 0;
        this.triangles += (mesh.count * mesh.geometry.index!.count) / 3;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
        mesh.instanceMatrix.needsUpdate = true;
      })
    );
    this.strips.forEach((mesh, lod) => {
      const geo = mesh.geometry as THREE.InstancedBufferGeometry;
      geo.instanceCount = wires[lod];
      mesh.visible = wires[lod] > 0;
      this.triangles += (wires[lod] * geo.index!.count) / 3;
      buffers[lod].clearUpdateRanges();
      buffers[lod].addUpdateRange(0, wires[lod] * SPAN_STRIDE);
      buffers[lod].needsUpdate = true;
    });
  }

  dispose(): void {
    for (const l of this.masts) {
      for (const m of l) {
        m.geometry.dispose();
        m.dispose();
      }
    }
    for (const m of this.strips) m.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.group.clear();
    this.tiles.clear();
    this.queue = [];
  }
}
