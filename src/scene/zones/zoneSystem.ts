import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import type { Bay } from '../street/parkingLots';
import type { Rect } from '../suburb/rectPlacer';
import { TileFeed } from '../tiles/tileFeed';
import { loadZoneManifest, loadZoneTile, type Zone } from './zoneData';
import { createFlatMesh, emitApron, emitZone, toFlatGeometry } from './zoneGeometry';
import { ZoneIndex } from './zoneIndex';
import { ZoneMap, type ZoneMapSettings } from './zoneMap';
import { besideField, zoneBays } from './zoneYards';

/**
 * 用地範圍（第六輪補修二十四）：校園、公園、墓園、球場與跑道等的地面，畫成地面圖由地形著色器取用；
 * 房屋與樹木依用地種類讓出空間。資料與大型建物相同，每 20 km 一塊，靠近才下載。
 */
export type ZoneSettings = ZoneMapSettings;

export interface ZoneStats {
  tiles: number;
  loading: number;
  zones: number;
  /** 已建立三角網的分格與等待建立的分格 */
  chunks: number;
  waiting: number;
  layers: number;
  draws: number;
}

export const ZONES_OFF: Readonly<ZoneSettings> = { sizePx: 0, texelM: 0.4 };

/** 三角網的分格（m） */
const CHUNK_M = 2500;
/** 每影格建立三角網的時間上限（ms） */
const BUILD_MS = 2;
/** 相機移動超過此距離才重排建立次序、釋放遠處的分格（m） */
const SORT_M = 2000;
/** 超過地面圖範圍的這個倍數才釋放 */
const RELEASE = 1.35;

/** 一個分格：來源資料與三角網；stale＝資料有增加或已釋放，需要（重新）建立 */
interface Cell {
  x: number;
  z: number;
  zones: Zone[];
  aprons: YardItem[];
  stale: boolean;
  mesh: THREE.Mesh | null;
  box: THREE.Box2;
}

export class ZoneSystem {
  private readonly index = new ZoneIndex();
  private readonly map = new ZoneMap();
  private readonly feed = new TileFeed<Zone[]>({
    label: '用地範圍',
    manifest: loadZoneManifest,
    tile: loadZoneTile,
    onTile: (zones) => {
      this.index.add(zones);
      this.zones += zones.length;
      for (const z of zones) this.cellAt(z.x, z.z).zones.push(z);
    },
  });
  private readonly cells = new Map<string, Cell>();
  /** 等待建立的分格，近的在後面 */
  private queue: Cell[] = [];
  private unsorted = false;
  private readonly sortAt = new THREE.Vector3(Infinity, 0, 0);
  private zones = 0;

  /** 位置所在的分格，並標記為需要建立 */
  private cellAt(x: number, z: number): Cell {
    const [ix, iz] = [Math.floor(x / CHUNK_M), Math.floor(z / CHUNK_M)];
    const key = `${ix}_${iz}`;
    let c = this.cells.get(key);
    if (!c) this.cells.set(key, (c = { x: (ix + 0.5) * CHUNK_M, z: (iz + 0.5) * CHUNK_M, zones: [], aprons: [], stale: true, mesh: null, box: new THREE.Box2() }));
    c.stale = this.unsorted = true;
    return c;
  }

  /** 由程式配置的用地（主題島的街道、廣場與庭園） */
  addLocal(zones: readonly Zone[]): void {
    this.index.add(zones);
    this.zones += zones.length;
    for (const z of zones) this.cellAt(z.x, z.z).zones.push(z);
  }

  /** 大型建物下載後，在周圍加上鋪面 */
  addBuildings(items: readonly YardItem[]): void {
    for (const it of items) this.cellAt(it.x, it.z).aprons.push(it);
  }

  apply(s: ZoneSettings): void {
    this.map.apply(s);
    this.feed.active = s.sizePx > 0;
    this.feed.rescan();
    this.unsorted = true;
  }

  get enabled(): boolean {
    return this.feed.enabled;
  }

  ensure(x0: number, z0: number, x1: number, z1: number): Promise<void> {
    return this.feed.ensure(x0, z0, x1, z1);
  }

  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    return this.feed.ready(x0, z0, x1, z1);
  }

  /** 房屋與街廓配置前詢問；null＝資料尚未載入 */
  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    if (!this.enabled) return [];
    return this.ready(minX, minZ, maxX, maxZ) ? this.index.rects(minX, minZ, maxX, maxZ) : null;
  }

  /** 範圍內校園、醫院與廠區停車場的車格 */
  bays(r: { minX: number; minZ: number; maxX: number; maxZ: number }): Bay[] {
    if (!this.enabled) return [];
    const at = (x: number, z: number) => this.index.at(x, z);
    return [...this.index.within(r.minX, r.minZ, r.maxX, r.maxZ)].flatMap((zone) => zoneBays(zone, r, at));
  }

  /** 是否在用地內，或在田徑場、棒球場與看台之間：市中心的停車場不延伸到這裡 */
  contains(x: number, z: number): boolean {
    return this.enabled && (this.index.at(x, z) !== null || besideField(x, z, (px, pz) => this.index.at(px, pz)));
  }

  /** 樹木密度；null＝不在用地內 */
  trees(x: number, z: number): number | null {
    return this.enabled ? this.index.trees(x, z) : null;
  }

  update(cam: THREE.Vector3): void {
    if (!this.enabled) return;
    this.feed.follow(cam, this.map.reachM);
    if (this.unsorted || cam.distanceToSquared(this.sortAt) > SORT_M * SORT_M) this.sort(cam);
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < BUILD_MS) this.build(this.queue.pop()!);
  }

  /** 重排等待建立的分格，並釋放離開範圍的三角網 */
  private sort(cam: THREE.Vector3): void {
    this.sortAt.copy(cam);
    this.unsorted = false;
    const reach = this.map.reachM + CHUNK_M;
    const far = (c: Cell) => Math.max(Math.abs(c.x - cam.x), Math.abs(c.z - cam.z));
    this.queue = [];
    for (const c of this.cells.values()) {
      const d = far(c);
      if (c.stale && d < reach) this.queue.push(c);
      else if (c.mesh && d > reach * RELEASE) {
        c.mesh.geometry.dispose();
        c.mesh = null;
        c.stale = true;
      }
    }
    this.queue.sort((a, b) => far(b) - far(a));
  }

  private build(c: Cell): void {
    c.stale = false;
    const m = createFlatMesh();
    for (const zone of c.zones) emitZone(m, zone, c.x, c.z);
    for (const it of c.aprons) emitApron(m, it, c.x, c.z);
    c.mesh?.geometry.dispose();
    c.mesh = null;
    if (!m.index.length) return;
    c.box.makeEmpty();
    const v = new THREE.Vector2();
    for (let i = 0; i < m.pos.length; i += 2) c.box.expandByPoint(v.set(m.pos[i] + c.x, m.pos[i + 1] + c.z));
    c.mesh = new THREE.Mesh(toFlatGeometry(m), this.map.material);
    c.mesh.frustumCulled = false;
    c.mesh.matrixWorldAutoUpdate = false;
    this.map.touch(c.box);
  }

  /** 主畫面繪製之前呼叫；heightM 為相機離地高度 */
  render(renderer: THREE.WebGLRenderer, cam: THREE.Vector3, heightM: number, dt: number): void {
    if (this.enabled && this.cells.size) this.map.update(renderer, cam, heightM, dt, this.cells);
  }

  invalidate(): void {
    this.map.invalidate();
  }

  getStats(): ZoneStats {
    let chunks = 0;
    for (const c of this.cells.values()) if (c.mesh) chunks++;
    return { ...this.feed.stats, ...this.map.stats, zones: this.zones, chunks, waiting: this.queue.length + (this.unsorted ? 1 : 0) };
  }

  dispose(): void {
    this.feed.dispose();
    for (const c of this.cells.values()) c.mesh?.geometry.dispose();
    this.cells.clear();
    this.queue = [];
    this.map.dispose();
  }
}
