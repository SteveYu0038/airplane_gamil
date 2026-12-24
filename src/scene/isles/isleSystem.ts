import * as THREE from 'three';
import { getIslands } from '../../sim/terrainData';
import type { IsleSink, IsleStats, IsleWorld } from './isleWorld';

/**
 * 主題島的入口：啟動時只有這個薄層；相機進入任一座島的範圍才下載聚落程式（isleWorld.ts 與零件、配置）。
 */
export interface IsleSettings {
  /** 層級切換距離與最遠顯示距離的倍率 */
  lod: number;
  far: number;
}

const LOAD_M = 40000;
const NO_STATS: Readonly<IsleStats> = { planned: 0, built: 0, pending: 0, items: 0, shown: 0 };

export class IsleSystem {
  readonly group = new THREE.Group();
  private world: IsleWorld | null = null;
  private loading = false;
  private retryAt = 0;
  private settings: IsleSettings = { lod: 1, far: 1 };

  constructor(private readonly sink: IsleSink) {
    this.group.name = 'ThemeIsles';
  }

  apply(s: IsleSettings): void {
    this.settings = s;
    this.world?.apply(s.lod, s.far);
  }

  update(cam: THREE.Vector3, t: number): void {
    if (this.world) {
      this.world.update(cam, t);
      return;
    }
    if (this.loading || performance.now() < this.retryAt || !this.near(cam.x, cam.z, LOAD_M)) return;
    this.loading = true;
    import('./isleWorld')
      .then((m) => {
        this.world = new m.IsleWorld(this.group, this.sink);
        this.world.apply(this.settings.lod, this.settings.far);
      })
      .catch((e: unknown) => {
        console.warn('[主題島] 聚落程式載入失敗，稍後重試', e);
        this.retryAt = performance.now() + 15000;
      })
      .finally(() => {
        this.loading = false;
      });
  }

  private near(x: number, z: number, m: number): boolean {
    return getIslands().some((i) => Math.hypot(x - i.x, z - i.z) < m);
  }

  /** 植被等候：範圍內的島已完成配置（不在島上時恆為 true） */
  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    if (this.world) return this.world.ready(x0, z0, x1, z1);
    return !getIslands().some((i) => i.x + i.radius_m > x0 && i.x - i.radius_m < x1 && i.z + i.radius_m > z0 && i.z - i.radius_m < z1);
  }

  covers(x: number, z: number): boolean {
    return this.world?.covers(x, z) ?? false;
  }

  getStats(): IsleStats & { loading: boolean } {
    return { ...(this.world?.getStats() ?? NO_STATS), loading: this.loading };
  }

  dispose(): void {
    this.world?.dispose();
  }
}
