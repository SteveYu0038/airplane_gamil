import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { createYardMaterial } from '../harbor/yardMaterial';
import { FLOOD_R_M, createYardSink, floodLight } from '../harbor/yardMesh';
import { PortYardSystem, fetchBytes } from '../harbor/yardSystem';
import { EnergySites } from '../energy/energySite';
import type { Rect } from '../suburb/rectPlacer';
import { SITE_FILE, SiteKind, isEquipment, parseSites } from './siteData';
import { emitEquipment, emitSite, emitSitePool, equipmentSize } from './siteMesh';

/**
 * 變電所（第六輪補修十八）。
 * - 整地平台、圍牆、建物與高桿燈：與港區設施共用分格建置與夜間照明（harbor/yardSystem.ts）。
 * - 開關場間隔與變壓器：同款設備重複數百次，以實例繪製，依距離分兩級。
 */

export interface SiteSettings {
  /** 平台與建物的顯示距離（m）；設備為其四成。0＝不顯示 */
  farM: number;
}

export interface SiteStats {
  ready: boolean;
  /** 目前顯示的 2 km 分格數 */
  cells: number;
  equipment: number;
  triangles: number;
}

export const SITE_SOFTWARE_GL: Readonly<SiteSettings> = { farM: 2500 };

const EQUIPMENT_REACH = 0.4;
/** 這個距離內畫完整設備（m） */
const FINE_M = 320;
const REFILL_M = 40;
const KINDS = [SiteKind.bay345, SiteKind.bay161, SiteKind.transformer] as const;
/** [細部, 簡化] 的數量上限 */
const CAPACITY = [160, 640];
/** 高桿燈地面光斑的半徑（m） */
const POOL_M = 30;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class PowerSiteSystem {
  readonly group = new THREE.Group();
  private readonly yard: PortYardSystem;
  private readonly mat = createYardMaterial();
  private equipment: YardItem[] = [];
  private flood = new Float32Array(0);
  private sites: EnergySites | null = null;
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private farM = 0;
  private disposed = false;
  /** [種類][細部、簡化] */
  private readonly meshes: THREE.InstancedMesh[][] = [];
  private readonly filledAt = new THREE.Vector3(Infinity, 0, 0);

  constructor() {
    let pads: YardItem[] = [];
    this.group.name = 'PowerSites';
    this.mat.name = 'PowerEquipment';
    this.yard = new PortYardSystem({
      name: 'PowerSiteYards',
      load: async (base) => {
        this.state = 'loading';
        try {
          const set = parseSites(await fetchBytes(`${base}${SITE_FILE}`));
          pads = set.pads;
          this.setData(set.pads, set.items);
          return [...set.pads, ...set.roads, ...set.items.filter((i) => !isEquipment(i.kind))];
        } catch (e) {
          this.state = 'error';
          throw e;
        }
      },
      emit: emitSite,
      poolM: POOL_M,
      emitPool: (sink, mast, ox, oz, poolM) => emitSitePool(sink, mast, pads, ox, oz, poolM),
    });
    this.group.add(this.yard.group);
  }

  apply(s: SiteSettings): void {
    this.farM = s.farM;
    this.yard.apply(s.farM);
    this.group.visible = s.farM > 0;
    this.filledAt.x = Infinity;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.yard.setTimeOfDay(mode);
  }

  private setData(pads: YardItem[], items: YardItem[]): void {
    if (this.disposed) return;
    this.sites = new EnergySites({ fields: pads.map((p) => ({ x: p.x, z: p.z, level: NaN, bearing: 0, floating: false, rings: [p.ring!] })), turbines: [] });
    this.equipment = items.filter((i) => isEquipment(i.kind));
    // 每台設備一個照度：取設備中心、朝上的面
    const masts = items.filter((i) => i.kind === SiteKind.mast);
    const probe = createYardSink();
    const flood: number[] = [];
    this.equipment.forEach((it, i) => {
      probe.pos.push(it.x, it.y + it.h * 0.4, it.z);
      probe.normal.push(0, 1, 0);
      const near = masts.filter((m) => Math.abs(m.x - it.x) < FLOOD_R_M && Math.abs(m.z - it.z) < FLOOD_R_M);
      floodLight(flood, probe, i, near, 0, 0);
    });
    this.flood = Float32Array.from(flood);
    for (const kind of KINDS) {
      this.meshes.push(
        [true, false].map((fine, lod) => {
          const s = createYardSink();
          emitEquipment(s, kind, fine);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
          geo.setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3));
          geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(s.info, 4));
          geo.setAttribute('aDim', new THREE.Float32BufferAttribute(s.dim, 2));
          geo.setIndex([...s.index, ...s.fine]);
          const cap = CAPACITY[lod];
          geo.setAttribute('aFlood', new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage));
          const mesh = new THREE.InstancedMesh(geo, this.mat, cap);
          mesh.name = `PowerEquipment_${kind}_${lod}`;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.frustumCulled = false;
          mesh.count = 0;
          mesh.visible = false;
          mesh.castShadow = fine;
          mesh.receiveShadow = true;
          mesh.userData.noFarShadow = true;
          this.group.add(mesh);
          return mesh;
        })
      );
    }
    this.state = 'ready';
    this.filledAt.x = Infinity;
  }

  getStats(): SiteStats {
    const tris = this.meshes.reduce((n, l) => n + l.reduce((k, m) => k + (m.count * m.geometry.index!.count) / 3, 0), 0);
    return { ready: this.state === 'ready', cells: this.yard.getStats().cells, equipment: this.meshes.reduce((n, l) => n + l[0].count + l[1].count, 0), triangles: tris };
  }

  get waiting(): boolean {
    return this.state === 'loading';
  }

  get enabled(): boolean {
    return this.state === 'ready' && this.farM > 0;
  }

  /** 房屋配置前詢問；null＝資料尚未載入 */
  occupancy(minX: number, minZ: number, maxX: number, maxZ: number): Rect[] | null {
    if (this.state === 'loading') return null;
    return this.enabled ? this.sites!.rects(minX, minZ, maxX, maxZ) : [];
  }

  covers(x: number, z: number): boolean {
    return this.enabled && this.sites!.covers(x, z);
  }

  update(cam: THREE.Vector3): void {
    if (this.farM <= 0) return;
    this.yard.update(cam);
    if (this.state === 'ready' && cam.distanceTo(this.filledAt) > REFILL_M) this.fill(cam);
  }

  private fill(cam: THREE.Vector3): void {
    this.filledAt.copy(cam);
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    const far = this.farM * EQUIPMENT_REACH;
    const count = this.meshes.map(() => [0, 0]);
    this.equipment.forEach((it, i) => {
      const d = Math.hypot(cam.x - it.x, cam.z - it.z, Math.max(0, cam.y - it.y - it.h));
      if (d > far) return;
      const k = KINDS.indexOf(it.kind as (typeof KINDS)[number]);
      const lod = d < FINE_M && count[k][0] < CAPACITY[0] ? 0 : 1;
      if (count[k][lod] >= CAPACITY[lod]) return;
      const n = count[k][lod]++;
      const [w, dd, h] = equipmentSize(it.kind);
      _m.compose(_p.set(it.x - ox, it.y - oy, it.z - oz), _q.setFromAxisAngle(UP, -it.angle), _s.set(it.w / w, it.h / h, it.d / dd));
      const mesh = this.meshes[k][lod];
      mesh.setMatrixAt(n, _m);
      (mesh.geometry.getAttribute('aFlood') as THREE.InstancedBufferAttribute).setXY(n, this.flood[i * 2], this.flood[i * 2 + 1]);
    });
    this.meshes.forEach((l, k) =>
      l.forEach((mesh, lod) => {
        // 附近沒有變電所時不必上傳
        if (!mesh.count && !count[k][lod]) return;
        mesh.count = count[k][lod];
        mesh.visible = mesh.count > 0;
        mesh.position.set(ox, oy, oz);
        mesh.instanceMatrix.needsUpdate = true;
        (mesh.geometry.getAttribute('aFlood') as THREE.InstancedBufferAttribute).needsUpdate = true;
      })
    );
  }

  dispose(): void {
    this.disposed = true;
    this.yard.dispose();
    for (const l of this.meshes) {
      for (const m of l) {
        m.geometry.dispose();
        m.dispose();
      }
    }
    this.mat.dispose();
    this.group.clear();
  }
}
