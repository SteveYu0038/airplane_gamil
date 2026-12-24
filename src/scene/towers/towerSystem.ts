import * as THREE from 'three';
import { FacilitySystem, type FacilitySettings } from '../facility/facilitySystem';
import type { YardItem } from '../harbor/yardData';
import type { GlowPoint } from '../port/glowPoints';
import type { Rect } from '../suburb/rectPlacer';
import { RideSystem } from './rideSystem';
import { TowerFlag, TowerKind, loadTowers, type TowerItem, type TowerSet } from './towerData';
import { createTowerDepthMaterial, createTowerMaterial } from './towerMaterial';
import { MARKED_M, emitTower } from './towerMesh';

/**
 * 高塔、纜車、雲霄飛車與摩天輪（第六輪補修三十一）。
 * 固定的構造物沿用大型建物的分塊、避讓與顯示距離；車廂、列車與轉盤由 RideSystem 移動。
 */
const TILE_M = 20000;
const keyOf = (it: YardItem) => `${Math.floor(it.x / TILE_M)}_${Math.floor(it.z / TILE_M)}`;

/** 顯示得較遠的設施：遊樂設施、雷達與較高的塔 */
const RIDES = new Set<number>([TowerKind.pylon, TowerKind.halt, TowerKind.coaster, TowerKind.wheel, TowerKind.radar, TowerKind.stack]);
export const isFarTower = (it: YardItem): boolean => RIDES.has(it.kind) || it.h > 24;

const lamp = (it: YardItem, y: number, color: number, size: number, mode = 0, phase = 0): GlowPoint => ({ x: it.x, y, z: it.z, color, size, mode, phase, nightOnly: 1 });

/** 夜間燈光：障礙燈慢閃，車站與雲霄飛車為暖色燈 */
export function towerLamps(item: YardItem): GlowPoint[] {
  const it = item as TowerItem;
  const top = it.y + it.h;
  switch (it.kind) {
    case TowerKind.lattice:
    case TowerKind.guyed:
    case TowerKind.stack:
    case TowerKind.radar:
      if (it.flags & TowerFlag.roof) return [lamp(it, top + 1, 0xff2818, 1.6, 1, it.seed)];
      return it.h < MARKED_M && it.kind === TowerKind.lattice ? [lamp(it, top + 0.6, 0xff2818, 2, 1, it.seed)] : [lamp(it, top + 0.6, 0xff2818, 3, 1, it.seed), ...(it.h >= MARKED_M ? [lamp(it, it.y + it.h * 0.52, 0xff2818, 2.2, 0)] : [])];
    case TowerKind.halt:
      return [-0.36, 0, 0.36].map((k) => ({ ...lamp(it, it.y + 6.1, 0xffd9a0, 3.2), x: it.x + Math.cos(it.angle) * it.w * k, z: it.z + Math.sin(it.angle) * it.w * k }));
    case TowerKind.coaster:
      // 沿軌道的燈串
      return it.coaster!.filter((_, i) => i % 3 === 0).map(([x, y, z], i) => ({ x, y: y + 0.4, z, color: i % 2 ? 0xffc46a : 0xfff0d8, size: 1.3, mode: 0, phase: 0, nightOnly: 1 }));
    default:
      return [];
  }
}

export class TowersSystem {
  readonly group = new THREE.Group();
  private readonly fixed: FacilitySystem;
  private readonly rides = new RideSystem();
  private data: Promise<TowerSet> | null = null;

  constructor(load: () => Promise<TowerSet> = loadTowers) {
    const open = () =>
      (this.data ??= load().then((set) => {
        this.rides.setRoutes(set);
        return set;
      }));
    this.fixed = new FacilitySystem(undefined, {
      label: '高塔與遊樂設施',
      name: 'Towers',
      manifest: async () => {
        const { items, pads } = await open();
        return { tileM: TILE_M, tiles: [...new Set([...items, ...pads].map(keyOf))].map((k) => k.split('_').map(Number) as [number, number]) };
      },
      tile: async (ix, iz) => {
        const { items, pads } = await open();
        const here = (it: YardItem) => keyOf(it) === `${ix}_${iz}`;
        return { pads: [], items: items.filter(here), clear: pads.filter(here) };
      },
      emit: emitTower,
      isBig: isFarTower,
      material: createTowerMaterial,
      depthMaterial: createTowerDepthMaterial,
      night: { lamps: towerLamps, pools: () => null, poolMaterial: () => new THREE.MeshBasicMaterial() },
    });
    this.group.name = 'TowersAndRides';
    this.group.add(this.fixed.group, this.rides.group);
  }

  apply(s: FacilitySettings): void {
    this.fixed.apply(s);
    this.rides.apply(s.farM);
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.fixed.setTimeOfDay(mode);
    this.rides.setTimeOfDay(mode);
  }

  ensure(x0: number, z0: number, x1: number, z1: number): Promise<void> {
    return this.fixed.ensure(x0, z0, x1, z1);
  }

  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    return this.fixed.ready(x0, z0, x1, z1);
  }

  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    return this.fixed.occupancy(minX, minZ, maxX, maxZ);
  }

  covers(x: number, z: number): boolean {
    return this.fixed.covers(x, z);
  }

  getStats(): { items: number; cells: number; cabins: number; moving: number; wires: number } {
    const { items, cells } = this.fixed.getStats();
    return { items, cells, ...this.rides.getStats() };
  }

  update(cam: THREE.Vector3, t: number): void {
    this.fixed.update(cam);
    this.rides.update(cam, t);
  }

  dispose(): void {
    this.fixed.dispose();
    this.rides.dispose();
    this.group.clear();
  }
}
