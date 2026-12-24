import * as THREE from 'three';
import { isOnDam } from '../dams/damData';
import { isInLandmarkSite, regionIdAt, sampleTerrainHeight, tilesReadyAround, isWorldDataLoaded, type WorldRect } from '../../sim/terrainData';
import { toUniform } from '../landmarks/landmarkSystem';
import { createGltfLoader } from '../loaders/gltf';
import { pickKitLevel } from '../port/kitBatch';
import { loadRoadsInRect, waterMaskOf } from '../roads/roadData';
import type { RoadTile } from '../roads/roadTiles';
import type { TerrainStreamer } from '../terrainStreamer';
import { mountainUniforms } from '../terrainMountain';
import { createCliffMaterial } from './cliffMaterial';
import { CLIFF_CELL_M, CLIFF_MODELS, CRAG_FAR_M, planCliffCell, type CliffItem, type CliffModel } from './cliffPlan';

/**
 * 山區與海崖的立體岩石（第七輪第二批）：崖面突岩、崖腳落石堆、岸邊巨礫。
 *
 * - 依相機位置以 256 m 為一格串流；配置見 cliffPlan.ts，避開道路、河面與地標場地
 * - 全部岩石一個 BatchedMesh、一種材質，合計一次繪製（不含陰影）；三級 LOD
 * - 模型 cliff_kit.glb（約 0.5 MiB、無貼圖）進入山區才下載，不計入首次載入
 * - 岩石貼著畫面上的地形高度；地形換細節層級時重新貼合
 */

export interface CliffSettings {
  enabled: boolean;
  /** 顯示距離與切換距離的倍率（high＝1） */
  scale: number;
}
export const CLIFFS_OFF: Readonly<CliffSettings> = { enabled: false, scale: 0 };
/** 軟體繪製（CI） */
export const CLIFFS_SOFTWARE_GL: Readonly<CliffSettings> = { enabled: true, scale: 0.35 };

export interface CliffStats {
  ready: boolean;
  cells: number;
  pending: number;
  shown: number;
}

const MODEL_URL = '/models/cliff_kit.glb';
const MAX_INSTANCES = 4096;
/** 各款的 LOD 切換距離（公尺，high 畫質） */
const CRAG_LODS = [120, 390] as const;
const TALUS_LODS = [70, 220] as const;
/** 巨礫依大小換級：倍率 × 邊長 */
const BOULDER_LODS = [12, 38] as const;
const GEN_BUDGET_MS = 1.2;
const REBASE_M = 6000;
const LEVEL_CHECK_S = 0.25;
const RETRY_S = 20;
const MAX_TRIES = 3;

interface Cell {
  cx: number;
  cz: number;
  state: 'new' | 'roads' | 'ready';
  retryAt: number;
  items: CliffItem[];
  ids: Int32Array;
  levels: Int8Array;
  dirty: boolean;
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

/** 岩塊的世界矩陣（y 為地面高度） */
export function cliffMatrix(it: CliffItem, y: number, out: THREE.Matrix4): THREE.Matrix4 {
  const kind = CLIFF_MODELS[it.model].kind;
  if (kind === 'crag') {
    // 模型 −Z 朝崖外、+Y 沿坡面往上；往鉛直方向扶正兩成，頂端才會突出崖面
    _z.set(it.gx, -1, it.gz).normalize(); // 朝山體內
    _y.copy(UP).addScaledVector(_z, -UP.dot(_z)).normalize().lerp(UP, 0.2).normalize();
    _x.crossVectors(_y, _z).normalize();
    _z.crossVectors(_x, _y).normalize();
    out.makeBasis(_x, _y, _z);
    out.multiply(_r.makeRotationZ(it.yaw));
    out.scale(_x.set(it.sx, it.sy, it.sz));
    // 模型原點在底部中央：中段對齊取樣點
    const half = CLIFF_MODELS[it.model].sizeM * 0.45;
    _x.set(0, -half, 0.6).applyMatrix4(out);
    return out.setPosition(it.x + _x.x, y + _x.y, it.z + _x.z);
  }
  // 落石堆貼坡面、巨礫直立並埋入地面一部分
  if (kind === 'talus') {
    _y.set(-it.gx, 1, -it.gz).normalize();
    _x.set(Math.cos(it.yaw), 0, -Math.sin(it.yaw));
    _z.crossVectors(_x, _y).normalize();
    _x.crossVectors(_y, _z).normalize();
    out.makeBasis(_x, _y, _z);
  } else out.makeRotationY(it.yaw);
  out.scale(_x.set(it.sx, it.sy, it.sz));
  return out.setPosition(it.x, y - (kind === 'talus' ? 0.3 : it.sy * 0.12), it.z);
}

/** 突岩所在的坡面背對相機（留 0.2 餘量，山脊上露出一截的仍保留） */
export function facesAway(it: Pick<CliffItem, 'x' | 'y' | 'z' | 'gx' | 'gz'>, cam: { x: number; y: number; z: number }, d: number): boolean {
  const n = Math.hypot(it.gx, 1, it.gz);
  return (cam.y - it.y - (cam.x - it.x) * it.gx - (cam.z - it.z) * it.gz) / (n * Math.max(d, 1)) < -0.2;
}

/** 物件半徑（道路避讓用） */
const radiusOf = (it: CliffItem): number => {
  const m = CLIFF_MODELS[it.model];
  return m.kind === 'crag' ? 24 * Math.max(1, it.sx) : (m.sizeM * it.sz) / 2;
};

/** 篩掉壓到道路、鐵路與水面的岩塊 */
export function clearOfRoads(items: readonly CliffItem[], tiles: readonly RoadTile[]): CliffItem[] {
  if (!tiles.length || !items.length) return [...items];
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const it of items) {
    x0 = Math.min(x0, it.x);
    x1 = Math.max(x1, it.x);
    z0 = Math.min(z0, it.z);
    z1 = Math.max(z1, it.z);
  }
  const PAD = 64;
  const segs: number[] = [];
  for (const t of tiles) {
    for (const l of t.lines) {
      const p = l.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        if (Math.max(p[i], p[i + 2]) < x0 - PAD || Math.min(p[i], p[i + 2]) > x1 + PAD || Math.max(p[i + 1], p[i + 3]) < z0 - PAD || Math.min(p[i + 1], p[i + 3]) > z1 + PAD) continue;
        segs.push(p[i], p[i + 1], p[i + 2], p[i + 3]);
      }
    }
  }
  const wet = waterMaskOf(tiles);
  return items.filter((it) => {
    const r = radiusOf(it) + 9;
    for (let i = 0; i < segs.length; i += 4) {
      const dx = segs[i + 2] - segs[i];
      const dz = segs[i + 3] - segs[i + 1];
      const k = Math.max(0, Math.min(1, ((it.x - segs[i]) * dx + (it.z - segs[i + 1]) * dz) / Math.max(dx * dx + dz * dz, 1e-6)));
      if (Math.hypot(it.x - segs[i] - dx * k, it.z - segs[i + 1] - dz * k) < r) return false;
    }
    return !wet(it.x, it.z);
  });
}

export class CliffSystem {
  readonly group = new THREE.Group();
  private settings: CliffSettings = { ...CLIFFS_OFF };
  private readonly cells = new Map<string, Cell>();
  private mesh: THREE.BatchedMesh | null = null;
  private readonly geometryIds = new Map<CliffModel, number[]>();
  private readonly free: number[] = [];
  private readonly far = { value: CRAG_FAR_M };
  private readonly origin = new THREE.Vector3();
  private readonly lastScan = new THREE.Vector3(Infinity, 0, 0);
  private loadState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  private tries = 0;
  private retryAt = 0;
  private time = 0;
  private scanAge = Infinity;
  private nextLevels = 0;
  private shown = 0;
  private disposed = false;

  constructor(private readonly terrain: TerrainStreamer) {
    this.group.name = 'Cliffs';
    terrain.onSurfaceChanged((r) => this.markDirty(r));
  }

  apply(settings: CliffSettings): void {
    this.settings = { ...settings };
    this.group.visible = settings.enabled;
    this.far.value = CRAG_FAR_M * Math.max(settings.scale, 0.01);
    this.scanAge = Infinity;
    if (!settings.enabled) for (const [k, c] of this.cells) this.release(k, c);
  }

  getStats(): CliffStats {
    let pending = 0;
    for (const c of this.cells.values()) if (c.state !== 'ready') pending++;
    // 模型只在附近有岩石時才下載
    if (this.loadState === 'loading') pending++;
    return { ready: this.loadState === 'ready', cells: this.cells.size, pending, shown: this.shown };
  }

  update(cam: THREE.Vector3, dt: number): void {
    if (!this.settings.enabled || !isWorldDataLoaded()) return;
    this.time += dt;
    this.scanAge += dt;
    if (this.scanAge > 0.5 || Math.hypot(cam.x - this.lastScan.x, cam.z - this.lastScan.z) > 64) this.scan(cam);
    const t0 = performance.now();
    // 幀很慢時（軟體繪製）依幀時間放寬，否則每秒只有幾幀時要數分鐘才配置完
    const budget = Math.max(GEN_BUDGET_MS, dt * 1000 * 0.05);
    let wanted = false;
    const todo: Cell[] = [];
    for (const c of this.cells.values()) {
      if (c.items.length) wanted = true;
      if (c.state === 'new' && c.retryAt <= this.time) todo.push(c);
    }
    if (todo.length) {
      const d = (c: Cell) => Math.hypot((c.cx + 0.5) * CLIFF_CELL_M - cam.x, (c.cz + 0.5) * CLIFF_CELL_M - cam.z);
      todo.sort((a, b) => d(a) - d(b));
      for (const c of todo) {
        this.generate(c);
        if (performance.now() - t0 > budget) break;
      }
    }
    if (wanted && this.loadState === 'idle' && this.time >= this.retryAt) this.load();
    const mesh = this.mesh;
    // 圖磚尚未就緒時地形仍是衛星影像，先不顯示岩石
    if (!mesh || mountainUniforms.uMtnReady.value === 0) return;
    if (Math.hypot(cam.x - this.origin.x, cam.z - this.origin.z) > REBASE_M) {
      this.origin.set(Math.round(cam.x), 0, Math.round(cam.z));
      mesh.position.copy(this.origin);
      mesh.updateMatrixWorld(true);
      for (const c of this.cells.values()) c.dirty = true;
    }
    if (this.time < this.nextLevels) return;
    this.nextLevels = this.time + LEVEL_CHECK_S;
    this.updateLevels(mesh, cam);
  }

  dispose(): void {
    this.disposed = true;
    if (this.mesh) {
      (this.mesh.material as THREE.Material).dispose();
      this.mesh.dispose();
    }
    this.cells.clear();
  }

  private scan(cam: THREE.Vector3): void {
    this.scanAge = 0;
    this.lastScan.copy(cam);
    const reach = this.far.value;
    // 飛得比岩石的顯示距離還高時不需要產生
    const agl = Math.max(0, cam.y - (this.terrain.surfaceHeight(cam.x, cam.z) ?? 0) - 900);
    const r = agl < reach ? reach : 0;
    const x0 = Math.floor((cam.x - r) / CLIFF_CELL_M);
    const x1 = Math.floor((cam.x + r) / CLIFF_CELL_M);
    const z0 = Math.floor((cam.z - r) / CLIFF_CELL_M);
    const z1 = Math.floor((cam.z + r) / CLIFF_CELL_M);
    const dist = (cx: number, cz: number) => Math.hypot(Math.max(0, cx * CLIFF_CELL_M - cam.x, cam.x - (cx + 1) * CLIFF_CELL_M), Math.max(0, cz * CLIFF_CELL_M - cam.z, cam.z - (cz + 1) * CLIFF_CELL_M));
    if (r > 0) {
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          const key = `${cx}_${cz}`;
          if (this.cells.has(key) || dist(cx, cz) > reach) continue;
          this.cells.set(key, { cx, cz, state: 'new', retryAt: 0, items: [], ids: new Int32Array(0), levels: new Int8Array(0), dirty: false });
        }
      }
    }
    for (const [k, c] of this.cells) if (r === 0 || dist(c.cx, c.cz) > reach * 1.1 + 64) this.release(k, c);
  }

  private generate(c: Cell): void {
    const x = (c.cx + 0.5) * CLIFF_CELL_M;
    const z = (c.cz + 0.5) * CLIFF_CELL_M;
    // 只用在台灣本島；細部地形到齊後才配置，位置才不會隨載入順序改變
    if (regionIdAt(x, z) !== null) {
      c.state = 'ready';
      return;
    }
    if (!tilesReadyAround(x, z, CLIFF_CELL_M)) {
      c.retryAt = this.time + 0.6;
      return;
    }
    const items = planCliffCell(c.cx, c.cz, { height: sampleTerrainHeight, blocked: (px, pz, r) => isInLandmarkSite(px, pz, r) || isOnDam(px, pz) });
    if (!items.length) {
      c.state = 'ready';
      return;
    }
    c.state = 'roads';
    const done = (tiles: RoadTile[]) => {
      if (this.disposed || this.cells.get(`${c.cx}_${c.cz}`) !== c) return;
      c.items = clearOfRoads(items, tiles);
      c.ids = new Int32Array(c.items.length).fill(-1);
      c.levels = new Int8Array(c.items.length).fill(-1);
      c.dirty = true;
      c.state = 'ready';
      this.nextLevels = 0;
    };
    const p = 70;
    loadRoadsInRect(c.cx * CLIFF_CELL_M - p, c.cz * CLIFF_CELL_M - p, (c.cx + 1) * CLIFF_CELL_M + p, (c.cz + 1) * CLIFF_CELL_M + p).then(done, () => done([]));
  }

  private updateLevels(mesh: THREE.BatchedMesh, cam: THREE.Vector3): void {
    const k = this.settings.scale;
    let shown = 0;
    for (const c of this.cells.values()) {
      for (let i = 0; i < c.items.length; i++) {
        const it = c.items[i];
        const kind = CLIFF_MODELS[it.model].kind;
        const lods = kind === 'crag' ? CRAG_LODS : kind === 'talus' ? TALUS_LODS : [BOULDER_LODS[0] * it.sz + 20, BOULDER_LODS[1] * it.sz + 60];
        const d = Math.hypot(it.x - cam.x, it.y - cam.y, it.z - cam.z);
        // 突岩背面沒有面，且貼在相機看不到的那一側山坡上：不畫
        const level = kind === 'crag' && facesAway(it, cam, d) ? -1 : pickKitLevel(d, { lods, farM: it.farM }, k, k, c.levels[i]);
        if (level < 0) {
          if (c.ids[i] >= 0) this.drop(c, i);
          continue;
        }
        const fresh = c.ids[i] < 0;
        if (fresh) {
          const id = this.free.pop();
          if (id === undefined) continue;
          c.ids[i] = id;
          mesh.setVisibleAt(id, true);
        }
        if (fresh || level !== c.levels[i]) {
          c.levels[i] = level;
          mesh.setGeometryIdAt(c.ids[i], this.geometryIds.get(it.model)![level]);
        }
        if (fresh || c.dirty) {
          const y = this.terrain.surfaceHeight(it.x, it.z);
          if (y !== null) it.y = y;
          cliffMatrix(it, it.y, _m);
          _m.elements[12] -= this.origin.x;
          _m.elements[14] -= this.origin.z;
          mesh.setMatrixAt(c.ids[i], _m);
        }
        shown++;
      }
      c.dirty = false;
    }
    this.shown = shown;
  }

  private drop(c: Cell, i: number): void {
    this.mesh!.setVisibleAt(c.ids[i], false);
    this.free.push(c.ids[i]);
    c.ids[i] = c.levels[i] = -1;
  }

  private release(key: string, c: Cell): void {
    for (let i = 0; i < c.ids.length; i++) if (c.ids[i] >= 0) this.drop(c, i);
    this.cells.delete(key);
  }

  private markDirty(r: WorldRect): void {
    for (const c of this.cells.values()) {
      const x = c.cx * CLIFF_CELL_M;
      const z = c.cz * CLIFF_CELL_M;
      if (x <= r.maxX && x + CLIFF_CELL_M >= r.minX && z <= r.maxZ && z + CLIFF_CELL_M >= r.minZ) c.dirty = true;
    }
  }

  private load(): void {
    this.loadState = 'loading';
    this.tries++;
    createGltfLoader()
      .loadAsync(MODEL_URL)
      .then((gltf) => {
        if (this.disposed) return;
        this.mount(gltf.scene);
        this.loadState = 'ready';
      })
      .catch((err) => {
        if (this.disposed) return;
        console.warn('[cliffs] 岩石模型載入失敗：', err);
        this.loadState = this.tries < MAX_TRIES ? 'idle' : 'failed';
        this.retryAt = this.time + RETRY_S;
      });
  }

  private mount(scene: THREE.Object3D): void {
    const nodes = new Map<string, THREE.BufferGeometry[]>();
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const m = /^(NAT_\w+)_LOD(\d)$/.exec(mesh.name);
      if (!mesh.isMesh || !m) return;
      const list = nodes.get(m[1]) ?? [];
      nodes.set(m[1], list);
      const g = toUniform(mesh.geometry);
      g.deleteAttribute('uv');
      list[Number(m[2])] = g;
      mesh.geometry.dispose();
    });
    const names = Object.keys(CLIFF_MODELS) as CliffModel[];
    for (const n of names) if (nodes.get(n)?.filter(Boolean).length !== 3) throw new Error(`cliff_kit.glb 缺少 ${n} 的層級`);
    const all = names.flatMap((n) => nodes.get(n)!);
    const sum = (f: (g: THREE.BufferGeometry) => number) => all.reduce((s, g) => s + f(g), 0);
    const mesh = new THREE.BatchedMesh(MAX_INSTANCES, sum((g) => g.getAttribute('position').count), sum((g) => g.getIndex()!.count), createCliffMaterial(this.far));
    mesh.name = 'Cliffs_Batch';
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 遠距陰影圖一個像素約 3 m，突岩與崖面的交界會出現雜點
    mesh.userData.noFarShadow = true;
    for (const n of names) this.geometryIds.set(n, nodes.get(n)!.map((g) => mesh.addGeometry(g)));
    all.forEach((g) => g.dispose());
    const first = this.geometryIds.get(names[0])![0];
    for (let i = 0; i < MAX_INSTANCES; i++) {
      const id = mesh.addInstance(first);
      mesh.setVisibleAt(id, false);
      this.free.push(id);
    }
    this.free.reverse();
    this.origin.set(0, 0, 0);
    this.mesh = mesh;
    this.group.add(mesh);
    this.nextLevels = 0;
  }
}
