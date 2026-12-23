import * as THREE from 'three';
import type { BuildingChunk, BuildingField, BuildingFieldRange } from '../buildings/buildingField';
import { loadRoadsInRect, waterMaskOf } from '../roads/roadData';
import type { RoadLine, RoadTile } from '../roads/roadTiles';
import {
  LANDCOVER,
  getAirportBlendFactor,
  isInAirfield,
  isInAnyRunwayCorridor,
  isInLandmarkSite,
  regionIdAt,
  sampleGroundCover,
  sampleLandcover,
  sampleTerrainHeight,
  tilesReadyAround,
} from '../../sim/terrainData';
import { isNearLighthouse } from '../lighthouseSites';
import { isInPortYard, portReadyFor } from '../portLayout';
import { setTownDistance } from '../terrainDetail';
import type { TreeObstacles } from '../vegetation/vegetationSystem';
import type { Rect, RectPlacer } from './rectPlacer';
import { layoutSuburb, type HouseStyle, type SiteKind, type SuburbSite } from './suburbLayout';

/**
 * 市郊房屋串流：以 960 m 分塊跟隨相機，每幀只花約 2 ms 產生配置，離開範圍即釋放。
 * 主要城市範圍內先等城市街廓建好，再把空地補滿。
 */

export interface SuburbSettings extends BuildingFieldRange {
  enabled: boolean;
}

export const SUBURBS_SOFTWARE_GL: Readonly<SuburbSettings> = { enabled: true, nearM: 0, farM: 1000, shadowM: 400 };

/** 主要城市已佔用的範圍；null＝城市還沒建好，稍後再問 */
export type OccupancyQuery = (minX: number, minZ: number, maxX: number, maxZ: number) => Rect[] | null;

export interface SuburbStats {
  chunks: number;
  pending: number;
  buildings: number;
  /** 最近產生分塊的平均耗時（毫秒／分塊） */
  genMsPerChunk: number;
}

const CHUNK_M = 960;
const RELEASE_M = 900;
const SCAN_M = 120;
const BUDGET_MS = 2;
/** 建築最低地面高度（海面為 0 m） */
const MIN_LAND_M = 0.8;
/** 同時下載道路分塊的分塊數上限 */
const MAX_LOADING = 3;
const GRID_M = 20;
/** 房屋離機場圍界的最小距離：讓出外環道路（圍界外 14 m，寬 10 m）與退縮 */
const KEEP_OUT_M = 24;
/** 嘉義以南（遊戲 z > 80 km），與城市近景樣式的分界一致 */
const SOUTH_Z = 80000;

interface Cell {
  key: string;
  x: number;
  z: number;
  state: 'wait' | 'loading' | 'loaded' | 'ready';
  lines: RoadLine[];
  /** 是否在水面多邊形內（湖泊、寬河道不蓋房屋） */
  onWater: (x: number, z: number) => boolean;
  chunk: BuildingChunk | null;
  placer: RectPlacer | null;
  dist: number;
}

const lineBoxes = new WeakMap<RoadTile, Float32Array>();
/** 取出與矩形相交的道路；每個道路分塊只計算一次各線的外框 */
function linesIn(tile: RoadTile, x0: number, z0: number, x1: number, z1: number): RoadLine[] {
  let box = lineBoxes.get(tile);
  if (!box) {
    box = new Float32Array(tile.lines.length * 4);
    tile.lines.forEach((ln, i) => {
      let a = Infinity;
      let b = Infinity;
      let c = -Infinity;
      let d = -Infinity;
      for (let k = 0; k < ln.pts.length; k += 2) {
        a = Math.min(a, ln.pts[k]);
        c = Math.max(c, ln.pts[k]);
        b = Math.min(b, ln.pts[k + 1]);
        d = Math.max(d, ln.pts[k + 1]);
      }
      box!.set([a, b, c, d], i * 4);
    });
    lineBoxes.set(tile, box);
  }
  const b = box;
  return tile.lines.filter((_, i) => b[i * 4] <= x1 && b[i * 4 + 2] >= x0 && b[i * 4 + 1] <= z1 && b[i * 4 + 3] >= z0);
}

/** 房屋樣式：離島依所在區域，本島以嘉義為界 */
function houseStyleAt(x: number, z: number): HouseStyle {
  const id = regionIdAt(x, z);
  return id === 'kinmen' || id === 'penghu' ? id : z > SOUTH_Z ? 'south' : 'north';
}

/** 世界資料取樣，以 20 m 格快取：配置時同一處會問很多次 */
function siteFor(cell: Pick<Cell, 'x' | 'z' | 'onWater'>): SuburbSite {
  const n = CHUNK_M / GRID_M + 3;
  const kinds = new Int8Array(n * n).fill(-1);
  const heights = new Float32Array(n * n).fill(NaN);
  const ox = cell.x - GRID_M;
  const oz = cell.z - GRID_M;
  const kindOf = (x: number, z: number): number => {
    const c = sampleGroundCover(x, z);
    if (c !== LANDCOVER.urban && c !== LANDCOVER.farmland) return 0;
    if (sampleTerrainHeight(x, z) < MIN_LAND_M || cell.onWater(x, z)) return 0;
    if (getAirportBlendFactor(x, z) < 0.95 || isInAnyRunwayCorridor(x, z, 14) || isInAirfield(x, z, KEEP_OUT_M) || isInLandmarkSite(x, z, 20) || isInPortYard(x, z, 20) || isNearLighthouse(x, z, 20)) return 0;
    if (c !== LANDCOVER.urban) return 2;
    return isInAnyRunwayCorridor(x, z, 24) ? 3 : 1;
  };
  const KINDS: SiteKind[] = [null, 'town', 'farm', 'low'];
  const hAt = (i: number, j: number): number => {
    const k = i * n + j;
    let h = heights[k];
    if (h !== h) h = heights[k] = sampleTerrainHeight(ox + j * GRID_M, oz + i * GRID_M);
    return h;
  };
  let town = 0;
  let land = 0;
  for (let a = -4; a <= 4; a++) {
    for (let b = -4; b <= 4; b++) {
      const c = sampleLandcover(cell.x + CHUNK_M / 2 + a * 180, cell.z + CHUNK_M / 2 + b * 180);
      if (c === LANDCOVER.sea) continue;
      land++;
      if (c === LANDCOVER.urban) town++;
    }
  }
  return {
    style: houseStyleAt(cell.x + CHUNK_M / 2, cell.z + CHUNK_M / 2),
    urbanity: land ? town / land : 0,
    kindAt: (x, z) => {
      const j = Math.round((x - ox) / GRID_M);
      const i = Math.round((z - oz) / GRID_M);
      if (i < 0 || j < 0 || i >= n || j >= n) return null;
      const k = i * n + j;
      if (kinds[k] < 0) kinds[k] = kindOf(ox + j * GRID_M, oz + i * GRID_M);
      return KINDS[kinds[k]];
    },
    heightAt: (x, z) => {
      const u = Math.min(n - 1.001, Math.max(0, (x - ox) / GRID_M));
      const v = Math.min(n - 1.001, Math.max(0, (z - oz) / GRID_M));
      const j = Math.floor(u);
      const i = Math.floor(v);
      const a = hAt(i, j) + (hAt(i, j + 1) - hAt(i, j)) * (u - j);
      const b = hAt(i + 1, j) + (hAt(i + 1, j + 1) - hAt(i + 1, j)) * (u - j);
      return a + (b - a) * (v - i);
    },
  };
}

export class SuburbSystem implements TreeObstacles {
  private settings: SuburbSettings = { enabled: false, nearM: 0, farM: 0, shadowM: 0 };
  private readonly cells = new Map<string, Cell>();
  private readonly scanAt = new THREE.Vector3(Infinity, 0, 0);
  /** 上次同步地坪時房屋是否可以繪製 */
  private drawable = false;
  private queue: Cell[] = [];
  private active: { cell: Cell; job: ReturnType<typeof layoutSuburb>; ms: number } | null = null;
  private genMs = 0;
  private disposed = false;

  /** field 由主要城市與市郊共用（同一組近景實例與立面圖集） */
  constructor(
    private readonly field: BuildingField,
    private readonly occupancy: OccupancyQuery
  ) {}

  apply(s: SuburbSettings): void {
    this.settings = { ...s };
    this.field.setRange(s);
    this.scanAt.set(Infinity, 0, 0);
    if (!s.enabled) this.clear();
    this.syncGround();
  }

  /** 地面在房屋範圍內畫地坪，範圍外畫屋頂 */
  private syncGround(): void {
    this.drawable = this.field.ready;
    setTownDistance(this.settings.enabled && this.drawable ? this.settings.farM * 0.92 : 0);
  }

  private clear(): void {
    for (const c of this.cells.values()) this.release(c);
    this.cells.clear();
    this.queue = [];
    this.active = null;
  }

  private release(c: Cell): void {
    if (c.chunk) this.field.remove(c.chunk);
    c.chunk = null;
    if (this.active?.cell === c) this.active = null;
  }

  private scan(cam: THREE.Vector3): void {
    this.scanAt.copy(cam);
    const far = this.settings.farM;
    const distTo = (x: number, z: number) =>
      Math.hypot(Math.max(x - cam.x, 0, cam.x - x - CHUNK_M), Math.max(z - cam.z, 0, cam.z - z - CHUNK_M));
    // 高空：地面在範圍外時不再產生（已有的保留到離開水平範圍）
    if (cam.y - Math.max(0, sampleTerrainHeight(cam.x, cam.z)) < far) {
      for (let ix = Math.floor((cam.x - far) / CHUNK_M); ix <= Math.floor((cam.x + far) / CHUNK_M); ix++) {
        for (let iz = Math.floor((cam.z - far) / CHUNK_M); iz <= Math.floor((cam.z + far) / CHUNK_M); iz++) {
          const key = `${ix}_${iz}`;
          if (this.cells.has(key) || distTo(ix * CHUNK_M, iz * CHUNK_M) > far) continue;
          this.cells.set(key, { key, x: ix * CHUNK_M, z: iz * CHUNK_M, state: 'wait', lines: [], onWater: () => false, chunk: null, placer: null, dist: 0 });
        }
      }
    }
    for (const c of this.cells.values()) {
      c.dist = distTo(c.x, c.z);
      if (c.dist > far + RELEASE_M) {
        this.release(c);
        this.cells.delete(c.key);
      }
    }
    this.queue = [...this.cells.values()].filter((c) => c.state !== 'ready').sort((a, b) => a.dist - b.dist);
  }

  private load(c: Cell): void {
    c.state = 'loading';
    const pad = 40;
    const [x0, z0, x1, z1] = [c.x - pad, c.z - pad, c.x + CHUNK_M + pad, c.z + CHUNK_M + pad];
    loadRoadsInRect(x0, z0, x1, z1)
      .then((tiles) => {
        c.lines = tiles.flatMap((t) => linesIn(t, x0, z0, x1, z1));
        c.onWater = waterMaskOf(tiles);
      })
      .catch(() => {
        c.lines = [];
      })
      .finally(() => {
        c.state = 'loaded';
      });
  }

  update(cam: THREE.Vector3, dt: number): void {
    if (!this.settings.enabled || this.disposed || !this.field.loaded) return;
    if (this.drawable !== this.field.ready) this.syncGround();
    if (cam.distanceToSquared(this.scanAt) > SCAN_M * SCAN_M) {
      this.scan(cam);
      this.syncGround();
    }
    this.generate(Math.max(BUDGET_MS, dt * 1000 * 0.05));
  }

  private generate(budgetMs: number): void {
    const t0 = performance.now();
    let loading = 0;
    for (const c of this.queue) {
      if (c.state === 'loading') loading++;
      else if (c.state === 'wait' && loading < MAX_LOADING) {
        this.load(c);
        loading++;
      }
      if (loading >= MAX_LOADING) break;
    }
    while (performance.now() - t0 < budgetMs) {
      if (!this.active && !this.start()) return;
      const a = this.active!;
      const s = performance.now();
      const step = a.job.next();
      a.ms += performance.now() - s;
      if (!step.done) continue;
      this.active = null;
      a.cell.state = 'ready';
      a.cell.lines = [];
      this.queue = this.queue.filter((c) => c !== a.cell);
      this.genMs = this.genMs ? this.genMs * 0.8 + a.ms * 0.2 : a.ms;
      const { count, data, placer } = step.value;
      a.cell.placer = placer;
      if (count > 0) a.cell.chunk = this.field.add({ x: a.cell.x, z: a.cell.z, size: CHUNK_M, count, data });
    }
  }

  /** 由近到遠找下一個可以開始的分塊：道路已載入、地形分塊就緒、所在城市已建好 */
  private start(): boolean {
    for (const c of this.queue) {
      if (c.state !== 'loaded') continue;
      if (!c.lines.length) {
        c.state = 'ready';
        continue;
      }
      if (!tilesReadyAround(c.x + CHUNK_M / 2, c.z + CHUNK_M / 2, CHUNK_M * 0.75) || !portReadyFor(c.x, c.z)) continue;
      const occupied = this.occupancy(c.x, c.z, c.x + CHUNK_M, c.z + CHUNK_M);
      if (!occupied) continue;
      this.active = { cell: c, ms: 0, job: layoutSuburb({ x: c.x, z: c.z, size: CHUNK_M }, c.lines, siteFor(c), occupied) };
      return true;
    }
    return false;
  }

  /** 樹木產生前詢問：範圍內的房屋是否已配置完成 */
  state(x0: number, z0: number, x1: number, z1: number): 'none' | 'wait' | 'ok' {
    if (!this.settings.enabled || this.field.failed) return 'none';
    if (!this.field.loaded) return 'wait';
    for (let ix = Math.floor(x0 / CHUNK_M); ix * CHUNK_M < x1; ix++) {
      for (let iz = Math.floor(z0 / CHUNK_M); iz * CHUNK_M < z1; iz++) {
        const c = this.cells.get(`${ix}_${iz}`);
        if (!c) return 'none';
        if (c.state !== 'ready') return 'wait';
        if (!c.placer) return 'none';
      }
    }
    return 'ok';
  }

  /** 是否在房屋、道路或主要城市建築的範圍內（含樹冠的餘裕） */
  covers(x: number, z: number): boolean {
    const c = this.cells.get(`${Math.floor(x / CHUNK_M)}_${Math.floor(z / CHUNK_M)}`);
    return c?.placer?.covers(x, z, 2.2, 1.2) ?? false;
  }

  getStats(): SuburbStats {
    let buildings = 0;
    for (const c of this.cells.values()) buildings += c.chunk?.batch.count ?? 0;
    return { chunks: this.cells.size, buildings, pending: this.queue.filter((c) => c.state !== 'ready').length, genMsPerChunk: this.genMs };
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
    setTownDistance(0);
  }
}
