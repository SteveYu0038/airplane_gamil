import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { PortYardSystem } from '../harbor/yardSystem';
import type { Rect } from '../suburb/rectPlacer';
import { FacilityKind, loadFacilityManifest, loadFacilityTile, type FacilityManifest } from './facilityData';
import { FacilityIndex } from './facilityIndex';
import { emitFacility } from './facilityMesh';

/**
 * 各地大型建物（第六輪補修二十三）：工業區、科學園區、學校、醫院、賣場、體育館與溫室，位置與輪廓取自公開圖資。
 * - 每 20 km 一塊資料，相機或城市配置需要時才下載；網格沿用港區設施的 2 km 分格與材質。
 * - 量體大的建物顯示得較遠，其餘較近；房屋、樹木與城市街廓都避開這些建物與廠區平台。
 */
export interface FacilitySettings {
  /** 大型量體的顯示距離（m） */
  farM: number;
  /** 其餘建物與廠區平台的顯示距離（m） */
  smallM: number;
}

export interface FacilityStats {
  tiles: number;
  loading: number;
  items: number;
  cells: number;
}

/** 軟體繪製（自動測試）用 */
export const FACILITIES_SOFTWARE_GL: Readonly<FacilitySettings> = { farM: 2500, smallM: 1200 };

/** 占地或高度超過此值者視為大型量體 */
const BIG_AREA_M2 = 650;
const BIG_HEIGHT_M = 19;
/** 比顯示距離提早下載資料的距離（m） */
const PRELOAD_M = 3000;
/** 相機移動超過此距離才重新檢查要下載的資料 */
const SCAN_M = 400;

export const isBig = (it: YardItem): boolean =>
  it.kind === FacilityKind.fab || it.h > BIG_HEIGHT_M || it.w * it.d * (it.ring ? 0.6 : 1) > BIG_AREA_M2;

type TileState = 'loading' | 'ready';

export class FacilitySystem {
  readonly group = new THREE.Group();
  private readonly big = new PortYardSystem({ name: 'FacilitiesBig', emit: emitFacility, poolM: 1, maxM: 14000 });
  private readonly small = new PortYardSystem({ name: 'FacilitiesSmall', emit: emitFacility, poolM: 1 });
  private readonly index = new FacilityIndex();
  private readonly tiles = new Map<string, TileState>();
  private known: ReadonlySet<string> = new Set();
  private manifest: FacilityManifest | null = null;
  private start: Promise<void> | null = null;
  private failed = false;
  private settings: FacilitySettings = { farM: 0, smallM: 0 };
  /** 城市在套用畫質設定之前就開始配置，因此預設為使用 */
  private active = true;
  private readonly scanAt = new THREE.Vector3(Infinity, 0, 0);
  private items = 0;
  private disposed = false;

  constructor() {
    this.group.name = 'Facilities';
    this.group.add(this.big.group, this.small.group);
  }

  apply(s: FacilitySettings): void {
    this.settings = { ...s };
    this.big.apply(s.farM);
    this.small.apply(s.smallM);
    this.active = s.farM > 0;
    this.group.visible = this.active;
    this.scanAt.x = Infinity;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.big.setTimeOfDay(mode);
    this.small.setTimeOfDay(mode);
  }

  get enabled(): boolean {
    return this.active && !this.failed;
  }

  private open(): Promise<void> {
    return (this.start ??= loadFacilityManifest()
      .then((m) => {
        this.manifest = m;
        this.known = new Set(m.tiles.map(([x, z]) => `${x}_${z}`));
      })
      .catch((e) => {
        this.failed = true;
        console.warn('大型建物清單下載失敗，工業區與校園建物不顯示', e);
      }));
  }

  /** 與範圍相交、資料清單內的分塊 */
  private keys(x0: number, z0: number, x1: number, z1: number): Array<[string, number, number]> {
    const out: Array<[string, number, number]> = [];
    if (!this.manifest) return out;
    const t = this.manifest.tileM;
    for (let ix = Math.floor(x0 / t); ix * t < x1; ix++) for (let iz = Math.floor(z0 / t); iz * t < z1; iz++) if (this.known.has(`${ix}_${iz}`)) out.push([`${ix}_${iz}`, ix, iz]);
    return out;
  }

  private readonly pending = new Map<string, Promise<void>>();

  private fetchTile(key: string, ix: number, iz: number): Promise<void> {
    const known = this.pending.get(key);
    if (known) return known;
    this.tiles.set(key, 'loading');
    const p = loadFacilityTile(ix, iz)
      .then(({ pads, items }) => {
        if (this.disposed) return;
        this.index.add(pads);
        this.index.add(items);
        this.items += items.length;
        this.big.append(items.filter(isBig));
        this.small.append([...pads, ...items.filter((it) => !isBig(it))]);
      })
      .catch((e) => console.warn(`大型建物資料下載失敗（${key}），該區不顯示`, e))
      .finally(() => {
        this.tiles.set(key, 'ready');
      });
    this.pending.set(key, p);
    return p;
  }

  /** 下載範圍內的資料；下載失敗時照常完成（該區沒有大型建物） */
  async ensure(x0: number, z0: number, x1: number, z1: number): Promise<void> {
    if (!this.enabled) return;
    await this.open();
    await Promise.all(this.keys(x0, z0, x1, z1).map((k) => this.fetchTile(...k)));
  }

  /** 範圍內的資料是否已就緒；尚未就緒時順便開始下載 */
  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    if (!this.enabled) return true;
    if (!this.manifest) {
      void this.open();
      return false;
    }
    let ok = true;
    for (const k of this.keys(x0, z0, x1, z1)) {
      if (this.tiles.get(k[0]) === 'ready') continue;
      ok = false;
      void this.fetchTile(...k);
    }
    return ok;
  }

  /** 房屋與街廓配置前詢問；null＝資料尚未載入 */
  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    if (!this.enabled) return [];
    return this.ready(minX, minZ, maxX, maxZ) ? this.index.rects(minX, minZ, maxX, maxZ) : null;
  }

  /** 是否在建物或廠區平台內 */
  covers(x: number, z: number): boolean {
    return this.enabled && this.index.covers(x, z, 2.6);
  }

  getStats(): FacilityStats {
    return { tiles: this.tiles.size, loading: [...this.tiles.values()].filter((s) => s === 'loading').length, items: this.items, cells: this.big.getStats().cells + this.small.getStats().cells };
  }

  update(cam: THREE.Vector3): void {
    if (!this.enabled) return;
    if (cam.distanceToSquared(this.scanAt) > SCAN_M * SCAN_M) {
      const r = this.settings.farM + PRELOAD_M;
      // 清單還沒下載完時，下一個影格再查一次
      this.ready(cam.x - r, cam.z - r, cam.x + r, cam.z + r);
      if (this.manifest) this.scanAt.copy(cam);
    }
    this.big.update(cam);
    this.small.update(cam);
  }

  dispose(): void {
    this.disposed = true;
    this.big.dispose();
    this.small.dispose();
    this.group.clear();
  }
}
