import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { PortYardSystem } from '../harbor/yardSystem';
import type { Rect } from '../suburb/rectPlacer';
import { TileFeed } from '../tiles/tileFeed';
import { FacilityKind, loadFacilityManifest, loadFacilityTile } from './facilityData';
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

export const isBig = (it: YardItem): boolean =>
  it.kind === FacilityKind.fab || it.h > BIG_HEIGHT_M || it.w * it.d * (it.ring ? 0.6 : 1) > BIG_AREA_M2;

export class FacilitySystem {
  readonly group = new THREE.Group();
  private readonly big = new PortYardSystem({ name: 'FacilitiesBig', emit: emitFacility, poolM: 1, maxM: 14000 });
  private readonly small = new PortYardSystem({ name: 'FacilitiesSmall', emit: emitFacility, poolM: 1 });
  private readonly index = new FacilityIndex();
  private readonly feed = new TileFeed({
    label: '大型建物',
    manifest: loadFacilityManifest,
    tile: loadFacilityTile,
    onTile: ({ pads, items }) => {
      this.index.add(pads);
      this.index.add(items);
      this.items += items.length;
      this.big.append(items.filter(isBig));
      this.small.append([...pads, ...items.filter((it) => !isBig(it))]);
      this.onItems?.(items);
    },
  });
  private settings: FacilitySettings = { farM: 0, smallM: 0 };
  private items = 0;

  /** @param onItems 每下載一塊資料時通知（建物周圍的鋪面用） */
  constructor(private readonly onItems?: (items: readonly YardItem[]) => void) {
    this.group.name = 'Facilities';
    this.group.add(this.big.group, this.small.group);
  }

  apply(s: FacilitySettings): void {
    this.settings = { ...s };
    this.big.apply(s.farM);
    this.small.apply(s.smallM);
    this.feed.active = s.farM > 0;
    this.group.visible = this.feed.active;
    this.feed.rescan();
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.big.setTimeOfDay(mode);
    this.small.setTimeOfDay(mode);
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

  /** 是否在建物或廠區平台內 */
  covers(x: number, z: number): boolean {
    return this.enabled && this.index.covers(x, z, 2.6);
  }

  getStats(): FacilityStats {
    return { ...this.feed.stats, items: this.items, cells: this.big.getStats().cells + this.small.getStats().cells };
  }

  update(cam: THREE.Vector3): void {
    if (!this.enabled) return;
    this.feed.follow(cam, this.settings.farM + PRELOAD_M);
    this.big.update(cam);
    this.small.update(cam);
  }

  dispose(): void {
    this.feed.dispose();
    this.big.dispose();
    this.small.dispose();
    this.group.clear();
  }
}
