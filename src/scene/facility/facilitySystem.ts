import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { PortYardSystem, type YardSource } from '../harbor/yardSystem';
import type { Rect } from '../suburb/rectPlacer';
import { TileFeed, type TileManifest } from '../tiles/tileFeed';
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

export interface FacilityTile {
  pads: YardItem[];
  items: YardItem[];
  /** 不佔地的設施（圍牆、球場器材）：房屋與樹木不避讓 */
  loose?: YardItem[];
  /** 不繪製、但房屋與樹木要避讓的範圍（纜車下方） */
  clear?: YardItem[];
}

/** 分塊下載的建物：大型建物與廟宇（scene/temple/）共用下載、避讓與顯示距離的處理 */
export interface FacilitySource {
  /** 主控台訊息用的名稱 */
  label: string;
  /** 群組名稱 */
  name: string;
  manifest: () => Promise<TileManifest>;
  tile: (ix: number, iz: number) => Promise<FacilityTile>;
  emit: YardSource['emit'];
  /** 顯示得較遠的大型量體 */
  isBig: (it: YardItem) => boolean;
  material?: YardSource['material'];
  depthMaterial?: YardSource['depthMaterial'];
  night?: YardSource['night'];
}

const FACILITIES: FacilitySource = { label: '大型建物', name: 'Facilities', manifest: loadFacilityManifest, tile: loadFacilityTile, emit: emitFacility, isBig };

export class FacilitySystem {
  readonly group = new THREE.Group();
  private readonly big: PortYardSystem;
  private readonly small: PortYardSystem;
  private readonly index = new FacilityIndex();
  private readonly feed: TileFeed<FacilityTile>;
  private settings: FacilitySettings = { farM: 0, smallM: 0 };
  private items = 0;

  /** @param onItems 每下載一塊資料時通知（建物周圍的鋪面用） */
  constructor(onItems?: (items: readonly YardItem[]) => void, source: FacilitySource = FACILITIES) {
    const { emit, material, depthMaterial, night } = source;
    this.big = new PortYardSystem({ name: `${source.name}Big`, emit, material, depthMaterial, night, poolM: 1, maxM: 14000 });
    this.small = new PortYardSystem({ name: `${source.name}Small`, emit, material, depthMaterial, night, poolM: 1 });
    this.feed = new TileFeed({
      label: source.label,
      manifest: source.manifest,
      tile: source.tile,
      onTile: ({ pads, items, loose = [], clear = [] }) => {
        this.index.add(clear);
        this.index.add(pads);
        this.index.add(items);
        this.items += items.length + loose.length;
        const all = [...items, ...loose];
        this.big.append(all.filter(source.isBig));
        this.small.append([...pads, ...all.filter((it) => !source.isBig(it))]);
        onItems?.(items);
      },
    });
    this.group.name = source.name;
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
