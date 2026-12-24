import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { createYardMaterial } from '../harbor/yardMaterial';
import { FLOOD_R_M, createYardSink, floodLight } from '../harbor/yardMesh';
import { PortYardSystem, emitPool, fetchBytes } from '../harbor/yardSystem';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import { EnergySites } from '../energy/energySite';
import type { Rect } from '../suburb/rectPlacer';
import { PLANT_FILE, PlantKind, isSkyline, isStack } from './plantData';
import { emitPlant, stackLights, stackRadius } from './plantMesh';
import { SITE_FILE, SiteKind, isEquipment, parseSites, type SiteSet } from './siteData';
import { emitEquipment, emitSitePool, equipmentSize } from './siteMesh';

/**
 * 變電所（第六輪補修十八）與發電廠（補修十九）。
 * - 整地平台、圍牆、建物與高桿燈：與港區設施共用分格建置與夜間照明（harbor/yardSystem.ts）。
 * - 開關場間隔與變壓器：同款設備重複數百次，以實例繪製，依距離分兩級。
 * - 煙囪、鍋爐房、汽機房、圓頂煤倉與圍阻體：另成一組網格，以較遠的距離顯示。
 */

export interface SiteSettings {
  /** 平台與建物的顯示距離（m）；設備為其四成。0＝不顯示 */
  farM: number;
  /** 發電廠的煙囪與大型廠房的顯示距離（m） */
  skylineM: number;
}

export interface SiteStats {
  ready: boolean;
  /** 目前顯示的 2 km 分格數 */
  cells: number;
  /** 目前顯示的發電廠大型構造分格數 */
  skyline: number;
  equipment: number;
  triangles: number;
}

export const SITE_SOFTWARE_GL: Readonly<SiteSettings> = { farM: 2500, skylineM: 6000 };

const EQUIPMENT_REACH = 0.4;
/** 這個距離內畫完整設備（m） */
const FINE_M = 320;
const REFILL_M = 40;
const KINDS = [SiteKind.bay345, SiteKind.bay161, SiteKind.transformer] as const;
/** [細部, 簡化] 的數量上限 */
const CAPACITY = [160, 640];
/** 高桿燈地面光斑的半徑（m） */
const POOL_M = 30;
/** 發電廠大型構造的顯示距離上限（m） */
const SKYLINE_MAX_M = 30000;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class PowerSiteSystem {
  readonly group = new THREE.Group();
  private readonly yard: PortYardSystem;
  private readonly skyline: PortYardSystem;
  private data: Promise<SiteSet> | null = null;
  private lights: GlowPoints | null = null;
  private night = 0;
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
    let masts: YardItem[] = [];
    this.group.name = 'PowerSites';
    this.mat.name = 'PowerEquipment';
    this.yard = new PortYardSystem({
      name: 'PowerSiteYards',
      load: async (base) => {
        this.state = 'loading';
        try {
          const set = await this.load(base);
          // 深度為 0 的平台只記錄範圍（港區內的廠區），供房屋與樹木避讓
          pads = set.pads.filter((p) => p.h > 0);
          this.setData(set.pads, set.items);
          return [...pads, ...set.roads, ...set.items.filter((i) => !isEquipment(i.kind) && !isSkyline(i.kind))];
        } catch (e) {
          this.state = 'error';
          throw e;
        }
      },
      emit: emitPlant,
      poolM: POOL_M,
      emitPool: (sink, mast, ox, oz, poolM) => {
        const from = sink.index.length;
        emitSitePool(sink, mast, pads, ox, oz, poolM);
        if (sink.index.length === from) emitPool(sink, mast, ox, oz, poolM);
      },
    });
    this.skyline = new PortYardSystem({
      name: 'PowerSkyline',
      load: async (base) => {
        const { items } = await this.load(base);
        masts = items.filter((i) => i.kind === SiteKind.mast);
        return items.filter((i) => isSkyline(i.kind));
      },
      masts: () => masts,
      emit: emitPlant,
      poolM: POOL_M,
      maxM: SKYLINE_MAX_M,
    });
    this.group.add(this.yard.group, this.skyline.group);
  }

  /** 變電所與發電廠合併為一份；發電廠讀不到時仍顯示變電所 */
  private load(base: string): Promise<SiteSet> {
    return (this.data ??= Promise.all([
      fetchBytes(`${base}${SITE_FILE}`).then(parseSites),
      fetchBytes(`${base}${PLANT_FILE}`)
        .then(parseSites)
        .catch((e): SiteSet => {
          console.warn('發電廠資料下載失敗，發電廠不顯示', e);
          return { pads: [], roads: [], items: [] };
        }),
    ]).then(([a, b]) => ({
      pads: [...a.pads, ...b.pads.map((p) => ({ ...p, kind: PlantKind.pad }))],
      roads: [...a.roads, ...b.roads],
      items: [...a.items, ...b.items],
    })));
  }

  apply(s: SiteSettings): void {
    this.farM = s.farM;
    this.yard.apply(s.farM);
    this.skyline.apply(s.farM > 0 ? s.skylineM : 0);
    this.group.visible = s.farM > 0;
    this.filledAt.x = Infinity;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.yard.setTimeOfDay(mode);
    this.skyline.setTimeOfDay(mode);
    this.night = mode === 'day' ? 0 : 1;
  }

  private setData(pads: YardItem[], items: YardItem[]): void {
    if (this.disposed) return;
    this.sites = new EnergySites({ fields: pads.map((p) => ({ x: p.x, z: p.z, level: NaN, bearing: 0, floating: false, rings: [p.ring!] })), turbines: [] });
    this.equipment = items.filter((i) => isEquipment(i.kind));
    this.addLights(items.filter((i) => isStack(i.kind)));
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

  /** 煙囪障礙燈：每層三盞，頂層閃光、其餘恆亮 */
  private addLights(stacks: YardItem[]): void {
    if (!stacks.length) return;
    this.lights = createGlowPoints(
      'StackLights',
      stacks.flatMap((it) =>
        stackLights(it.h).flatMap((t) =>
          [0, 1, 2].map((k) => {
            const a = it.seed * 6 + (k / 3) * Math.PI * 2;
            const r = stackRadius(it, t) + 1.4;
            return { x: it.x + Math.cos(a) * r, y: it.y + it.h * Math.min(t, 0.99) + 1.2, z: it.z + Math.sin(a) * r, color: 0xff2a1a, size: 7, mode: t === 1 ? 1 : 0, phase: 0, nightOnly: 1 };
          })
        )
      )
    );
    this.lights.points.visible = false;
    this.group.add(this.lights.points);
  }

  getStats(): SiteStats {
    const tris = this.meshes.reduce((n, l) => n + l.reduce((k, m) => k + (m.count * m.geometry.index!.count) / 3, 0), 0);
    return { ready: this.state === 'ready', cells: this.yard.getStats().cells, skyline: this.skyline.getStats().cells, equipment: this.meshes.reduce((n, l) => n + l[0].count + l[1].count, 0), triangles: tris };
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

  update(cam: THREE.Vector3, time: number): void {
    if (this.farM <= 0) return;
    this.yard.update(cam);
    this.skyline.update(cam);
    if (this.lights) {
      this.lights.points.visible = this.night > 0;
      this.lights.uniforms.uNight.value = this.night;
      this.lights.uniforms.uTime.value = time;
    }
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
    this.skyline.dispose();
    this.lights?.dispose();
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
