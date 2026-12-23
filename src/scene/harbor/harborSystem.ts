import * as THREE from 'three';
import { getWorldBaseUrl } from '../../sim/terrainData';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import { HARBOR_FILE, nearSolid, parseHarbors, setHarborData, type HarborData, type HarborSolid } from './harborData';
import { createHarborMaterials } from './harborMaterial';
import { armorGeometry, createHarborSink, emitHead, emitLamp, emitPool, emitSolid, headLight, LAMP_H_M, placeArmor, quayLamps, type ArmorChunk, type HarborSink } from './harborMesh';
import { PortYardSystem } from './yardSystem';

/**
 * 人工岸線（第六輪補修七、八）：全台防波堤、突堤與碼頭面。
 *
 * - 資料在進入遊戲後才下載（約 0.23 MiB），不佔首次載入。
 * - 結構依 4 km 格合併成網格，每幀最多建一格；依畫質決定顯示距離。
 * - 碼頭路燈的光點與地面光斑隨所在的格建立，只在夜間、LAMP_FAR_M 以內顯示。
 * - 消波塊只在相機附近繪製：三級精細度的 InstancedMesh，隨相機移動重新分配。
 */

export interface HarborSettings {
  /** 結構的顯示距離（m） */
  farM: number;
  /** 消波塊實體的顯示距離（m）；0 = 只畫護坡 */
  armorM: number;
}

export const HARBORS_SOFTWARE_GL: Readonly<HarborSettings> = { farM: 4000, armorM: 250 };

export interface HarborStats {
  ready: boolean;
  cells: number;
  armor: number;
}

const CELL_M = 4000;
/** 消波塊三級精細度的切換距離（m）；最後一級到 armorM 為止 */
const LOD_M = [80, 260];
/** 各級同時繪製的上限 */
const LOD_CAPACITY = [700, 3500, 14000];
/** 消波塊重新分配：相機移動超過這個距離，或經過這段時間 */
const REFRESH_MOVE_M = 12;
const REFRESH_S = 0.5;
/** 碼頭路燈光點的顯示距離（m） */
const LAMP_FAR_M = 9000;
/** 消波塊的原點隨相機移動，矩陣才保有足夠精度 */
const ORIGIN_SNAP_M = 1000;

interface Cell {
  x: number;
  z: number;
  solids: HarborSolid[];
  heads: { x: number; z: number; color: number; crown: number; big: boolean }[];
  meshes: THREE.Mesh[] | null;
  /** 碼頭路燈的光點 */
  lamps: GlowPoints | null;
  /** 碼頭路燈照在鋪面上的光斑 */
  pools: THREE.Mesh | null;
}

function toMesh(sink: HarborSink, mat: THREE.Material, x: number, z: number): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(sink.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(sink.normal, 3));
  geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(sink.info, 3));
  geo.setIndex(sink.index);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, 0, z);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

export class HarborSystem {
  readonly group = new THREE.Group();
  /** 碼頭後方的倉庫、油槽與堆場 */
  private readonly yard = new PortYardSystem();
  private readonly mats = createHarborMaterials();
  private settings: HarborSettings = { farM: 0, armorM: 0 };
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private data: HarborData | null = null;
  private readonly cells: Cell[] = [];
  private readonly armorCache = new Map<HarborSolid, ArmorChunk[]>();
  private readonly armor: THREE.InstancedMesh[];
  private glow: GlowPoints | null = null;
  private night = 0;
  private readonly lastCam = new THREE.Vector3(Infinity, 0, 0);
  private sinceRefresh = Infinity;
  private armorCount = 0;
  private disposed = false;

  constructor() {
    this.group.name = 'Harbors';
    this.group.add(this.yard.group);
    this.armor = [armorGeometry(8, true), armorGeometry(5, true), armorGeometry(3, false)].map((g, i) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
      geo.setAttribute('aShade', new THREE.BufferAttribute(g.shade, 1));
      geo.setIndex(new THREE.BufferAttribute(g.index, 1));
      const mesh = new THREE.InstancedMesh(geo, this.mats.armor, LOD_CAPACITY[i]);
      mesh.name = `HBR_Tetrapod_LOD${i}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = i === 0;
      mesh.receiveShadow = true;
      mesh.count = 0;
      mesh.visible = false;
      this.group.add(mesh);
      return mesh;
    });
  }

  apply(settings: HarborSettings): void {
    this.settings = { ...settings };
    this.mats.uArmor.value = settings.armorM;
    this.group.visible = settings.farM > 0;
    this.yard.apply(settings.farM);
    this.sinceRefresh = Infinity;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
    this.yard.setTimeOfDay(mode);
  }

  getStats(): HarborStats {
    return { ready: this.state === 'ready', cells: this.cells.filter((c) => c.meshes?.[0].visible).length, armor: this.armorCount };
  }

  private load(): void {
    const base = getWorldBaseUrl();
    if (base === null) return;
    this.state = 'loading';
    fetch(`${base}${HARBOR_FILE}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => {
        if (!this.disposed) this.setData(parseHarbors(buf));
      })
      .catch((e) => {
        this.state = 'error';
        console.warn('人工岸線資料下載失敗，港口不顯示防波堤', e);
      });
  }

  private setData(data: HarborData): void {
    this.data = data;
    setHarborData(data);
    const byKey = new Map<string, Cell>();
    const cellAt = (x: number, z: number): Cell => {
      const [ix, iz] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
      const key = `${ix}_${iz}`;
      let c = byKey.get(key);
      if (!c) {
        c = { x: (ix + 0.5) * CELL_M, z: (iz + 0.5) * CELL_M, solids: [], heads: [], meshes: null, lamps: null, pools: null };
        byKey.set(key, c);
        this.cells.push(c);
      }
      return c;
    };
    for (const s of data.solids) cellAt((s.minX + s.maxX) / 2, (s.minZ + s.maxZ) / 2).solids.push(s);
    const lights = data.heads.map((h) => {
      const { crown, big } = data.solids.find((s) => nearSolid(s, h.x, h.z, 2)) ?? { crown: 3, big: false };
      cellAt(h.x, h.z).heads.push({ ...h, crown, big });
      // 堤頭燈：亮度與週期為遊戲設定值
      return { x: h.x, y: crown + headLight(big), z: h.z, color: h.color === 1 ? 0x36ff7a : 0xff3a24, size: 26, mode: 2, phase: (h.x * 0.013 + h.z * 0.029) % 6.28, nightOnly: 1 };
    });
    if (lights.length) {
      this.glow = createGlowPoints('Harbor_Lights', lights);
      this.group.add(this.glow.points);
    }
    this.state = 'ready';
  }

  private build(c: Cell): THREE.Mesh[] {
    const [body, foam] = [createHarborSink(), createHarborSink()];
    for (const s of c.solids) emitSolid(body, foam, s, c.x, c.z);
    for (const h of c.heads) emitHead(body, h, h.crown, h.big, c.x, c.z);
    const pools = createHarborSink();
    const glows = c.solids.flatMap((s) =>
      quayLamps(s).map((l) => {
        emitLamp(body, l, s.crown, c.x, c.z);
        emitPool(pools, l, s, c.x, c.z);
        return { x: l.x, y: s.crown + LAMP_H_M - 0.3, z: l.z, color: l.warm ? 0xffb066 : 0xf2efe2, size: 2.6, mode: 0, phase: 0, nightOnly: 1 };
      })
    );
    if (glows.length) {
      c.lamps = createGlowPoints('HBR_QuayLamps', glows, new THREE.Vector3(c.x, 0, c.z));
      c.pools = toMesh(pools, this.mats.pool, c.x, c.z);
      c.pools.name = 'HBR_LampPools';
      c.pools.renderOrder = 1;
      c.pools.visible = false;
      this.group.add(c.lamps.points, c.pools);
    }
    const mesh = toMesh(body, this.mats.body, c.x, c.z);
    mesh.name = 'HBR_Works';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const meshes = [mesh];
    if (foam.index.length) {
      const f = toMesh(foam, this.mats.foam, c.x, c.z);
      f.name = 'HBR_Foam';
      f.renderOrder = 1;
      meshes.push(f);
    }
    this.group.add(...meshes);
    return meshes;
  }

  update(cam: THREE.Vector3, elapsed: number, dt: number): void {
    if (this.settings.farM <= 0) return;
    this.yard.update(cam);
    if (this.state === 'idle') this.load();
    if (this.state !== 'ready') return;
    this.mats.uTime.value = elapsed % 3600;
    if (this.glow) {
      this.glow.uniforms.uTime.value = elapsed;
      this.glow.uniforms.uNight.value = this.night;
      this.glow.points.visible = this.night > 0;
    }
    let built = false;
    for (const c of this.cells) {
      const d = Math.max(Math.abs(c.x - cam.x), Math.abs(c.z - cam.z)) - CELL_M / 2;
      if (!c.meshes && !built && d < this.settings.farM * 1.15) {
        c.meshes = this.build(c);
        built = true;
      }
      c.meshes?.forEach((m) => (m.visible = d < this.settings.farM));
      if (c.lamps) {
        c.lamps.uniforms.uNight.value = this.night;
        c.lamps.points.visible = this.night > 0 && d < Math.min(LAMP_FAR_M, this.settings.farM);
        if (c.pools) c.pools.visible = c.lamps.points.visible;
      }
    }
    this.sinceRefresh += dt;
    if (this.sinceRefresh < REFRESH_S && this.lastCam.distanceToSquared(cam) < REFRESH_MOVE_M ** 2) return;
    this.sinceRefresh = 0;
    this.lastCam.copy(cam);
    this.refreshArmor(cam);
  }

  /** 依距離把相機附近的消波塊分到三級精細度 */
  private refreshArmor(cam: THREE.Vector3): void {
    const range = cam.y < this.settings.armorM ? this.settings.armorM : 0;
    const count = [0, 0, 0];
    const ox = Math.round(cam.x / ORIGIN_SNAP_M) * ORIGIN_SNAP_M;
    const oz = Math.round(cam.z / ORIGIN_SNAP_M) * ORIGIN_SNAP_M;
    const near: { chunk: ArmorChunk; d: number }[] = [];
    for (const s of this.data?.solids ?? []) {
      const d = Math.hypot(Math.max(s.minX - cam.x, cam.x - s.maxX, 0), Math.max(s.minZ - cam.z, cam.z - s.maxZ, 0));
      if (d >= range) {
        // 飛遠後釋放，回來時結果相同（亂數由位置決定）
        if (d > range + 3000) this.armorCache.delete(s);
        continue;
      }
      let chunks = this.armorCache.get(s);
      if (!chunks) this.armorCache.set(s, (chunks = placeArmor(s)));
      for (const chunk of chunks) {
        const dc = Math.hypot(chunk.cx - cam.x, cam.y, chunk.cz - cam.z);
        if (dc < range) near.push({ chunk, d: dc });
      }
    }
    // 由近到遠放入；某一級額滿時往下一級放
    near.sort((a, b) => a.d - b.d);
    for (const { chunk, d } of near) {
      const n = chunk.matrices.length / 16;
      let lod = d < LOD_M[0] ? 0 : d < LOD_M[1] ? 1 : 2;
      while (lod < 3 && count[lod] + n > LOD_CAPACITY[lod]) lod++;
      if (lod === 3) break;
      const out = this.armor[lod].instanceMatrix.array as Float32Array;
      const at = count[lod] * 16;
      out.set(chunk.matrices, at);
      const [dx, dz] = [chunk.cx - ox, chunk.cz - oz];
      for (let i = at + 12, e = at + n * 16; i < e; i += 16) {
        out[i] += dx;
        out[i + 2] += dz;
      }
      count[lod] += n;
    }
    this.armor.forEach((m, i) => {
      m.count = count[i];
      m.visible = count[i] > 0;
      if (!m.visible) return;
      m.position.set(ox, 0, oz);
      m.updateMatrixWorld();
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, count[i] * 16);
      m.instanceMatrix.needsUpdate = true;
    });
    this.armorCount = count[0] + count[1] + count[2];
  }

  dispose(): void {
    this.disposed = true;
    setHarborData(null);
    for (const c of this.cells) {
      c.meshes?.forEach((m) => m.geometry.dispose());
      c.lamps?.dispose();
      c.pools?.geometry.dispose();
    }
    this.armor.forEach((m) => {
      m.geometry.dispose();
      m.dispose();
    });
    this.glow?.dispose();
    this.yard.dispose();
    this.mats.dispose();
  }
}
