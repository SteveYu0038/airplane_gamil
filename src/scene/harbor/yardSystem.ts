import * as THREE from 'three';
import { getWorldBaseUrl } from '../../sim/terrainData';
import { createGlowPoints, type GlowPoint, type GlowPoints } from '../port/glowPoints';
import { createLampPool } from './harborMaterial';
import { createHarborSink, Part, type HarborSink } from './harborMesh';
import { YARD_FILE, YardKind, parseYard, type YardItem } from './yardData';
import { createYardMaterial } from './yardMaterial';
import { createYardSink, emitYard, floodLight, FLOOD_R_M, MAST_H_M, WARM_MAST, type YardSink } from './yardMesh';

/**
 * 港區設施（第六輪補修九）：倉庫、樓房、油槽、筒倉、貨櫃堆、散裝貨堆與高桿燈。
 * - 資料在進入世界後才下載；以 2 km 分格合併成單一網格，靠近才建置，分散在多個影格完成。
 * - 高桿燈的光點與地面光斑只在夜間顯示。
 */

const CELL_M = 2000;
/** 每影格用於建置網格的時間上限（ms；所有分格合計） */
const BUILD_MS = 2.5;
/** 開始建置的距離為顯示距離的倍數；建到一半離開這個範圍就放棄 */
const BUILD_REACH = 1.1;
/** 離開顯示距離的這個倍數後釋放網格，長途飛行才不會一直累積顯示記憶體 */
const RELEASE_REACH = 1.6;
/** 顯示距離上限（m）；另依畫質的顯示距離縮短 */
const FAR_M = 9000;
/** 這個距離內才畫旋梯、欄杆、通風器等細件（m）；更遠時寬度不到一個像素 */
const FINE_M = 2500;
const POOL_R_M = 44;

/** 資料來源與造型：港區設施以外，變電所等固定設施也用同一套分格與夜間照明 */
export interface YardSource {
  /** 群組名稱 */
  name: string;
  /** 讀不到時擲出例外；未提供時由外部以 append 分批加入 */
  load?: (base: string) => Promise<YardItem[]>;
  emit: (sink: YardSink, item: YardItem, ox: number, oz: number) => void;
  /** 高桿燈地面光斑的半徑（m） */
  poolM: number;
  /** 顯示距離上限（m）；未提供時為 FAR_M */
  maxM?: number;
  /** 照亮這些設施、但由其他系統繪製的高桿燈 */
  masts?: () => readonly YardItem[];
  /** 網格的材質；未提供時為港區設施的材質 */
  material?: () => THREE.Material;
  /** 投影用的材質：有鏤空部位時提供 */
  depthMaterial?: () => THREE.Material;
  /** 光斑的地面；未提供時為燈下的一片平面 */
  emitPool?: (sink: HarborSink, mast: YardItem, ox: number, oz: number, poolM: number) => void;
  /** 自備的夜間燈光：光點與地面光斑；未提供時依高桿燈產生 */
  night?: YardNight;
}

export interface YardNight {
  /** 光點（世界座標） */
  lamps: (it: YardItem) => readonly GlowPoint[];
  /** 照亮的地面（相對於 ox、oz）；沒有時回傳 null */
  pools: (items: readonly YardItem[], ox: number, oz: number) => THREE.BufferGeometry | null;
  poolMaterial: () => THREE.Material;
}

const PORT_YARD: YardSource = {
  name: 'PortYards',
  load: (base) => fetchBytes(`${base}${YARD_FILE}`).then(parseYard),
  emit: emitYard,
  poolM: POOL_R_M,
};

export function fetchBytes(url: string): Promise<ArrayBuffer> {
  return fetch(url).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.arrayBuffer();
  });
}
/** 地面緩升，光斑平面抬高一點才不會被地面蓋住 */
const POOL_LIFT_M = 0.35;

interface Cell {
  x: number;
  z: number;
  items: YardItem[];
  mesh: THREE.Mesh | null;
  /** 索引中主要量體的數量，其後為近看才畫的細件 */
  coarse: number;
  lamps: GlowPoints | null;
  pools: THREE.Mesh | null;
}

export function emitPool(sink: HarborSink, it: YardItem, ox: number, oz: number, poolM: number): void {
  const base = sink.pos.length / 3;
  for (const [a, b] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
    sink.pos.push(it.x - ox + a * poolM, it.y + POOL_LIFT_M, it.z - oz + b * poolM);
    sink.normal.push(0, 1, 0);
    sink.info.push(it.seed < WARM_MAST ? Part.poolWarm : Part.poolWhite, a * poolM, b * poolM);
  }
  sink.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function place(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, c: Cell): THREE.Mesh {
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(c.x, 0, c.z);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

export class PortYardSystem {
  readonly group = new THREE.Group();
  private readonly mat: THREE.Material;
  private readonly depthMat: THREE.Material | undefined;
  private readonly poolMat: THREE.Material;
  private cells: Cell[] = [];
  private masts: readonly YardItem[] = [];
  private job: { cell: Cell; next: number; sink: YardSink; flood: number[] } | null = null;
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private farM = 0;
  private night = 0;
  private disposed = false;

  constructor(private readonly source: YardSource = PORT_YARD) {
    this.group.name = source.name;
    this.mat = source.material?.() ?? createYardMaterial();
    this.depthMat = source.depthMaterial?.();
    this.poolMat = source.night?.poolMaterial() ?? createLampPool(source.poolM, MAST_H_M, 0.85);
  }

  apply(farM: number): void {
    this.farM = Math.min(farM, this.source.maxM ?? FAR_M);
    this.group.visible = farM > 0;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  getStats(): { ready: boolean; items: number; cells: number } {
    return { ready: this.state === 'ready', items: this.cells.reduce((n, c) => n + c.items.length, 0), cells: this.cells.filter((c) => c.mesh?.visible).length };
  }

  private load(): void {
    const base = getWorldBaseUrl();
    if (base === null || !this.source.load) return;
    this.state = 'loading';
    this.source
      .load(base)
      .then((items) => {
        if (!this.disposed) this.append(items);
      })
      .catch((e) => {
        this.state = 'error';
        console.warn(`設施資料下載失敗（${this.source.name}），該類設施不顯示`, e);
      });
  }

  /** 加入設施；分批加入時，同一分格的設施要在同一批 */
  append(items: readonly YardItem[]): void {
    const byKey = new Map<string, Cell>();
    for (const it of items) {
      const [ix, iz] = [Math.floor(it.x / CELL_M), Math.floor(it.z / CELL_M)];
      const key = `${ix}_${iz}`;
      let c = byKey.get(key);
      if (!c) byKey.set(key, (c = { x: (ix + 0.5) * CELL_M, z: (iz + 0.5) * CELL_M, items: [], mesh: null, coarse: 0, lamps: null, pools: null }));
      c.items.push(it);
    }
    this.cells.push(...byKey.values());
    this.masts = this.source.masts?.() ?? [...this.masts, ...items.filter((it) => it.kind === YardKind.mast)];
    this.state = 'ready';
  }

  /** 產生一格的網格；到 end（ms）為止，未完成則下一影格接續 */
  private build(c: Cell, end: number): void {
    if (this.job?.cell !== c) this.job = { cell: c, next: 0, sink: createYardSink(), flood: [] };
    const { sink, flood } = this.job;
    while (this.job.next < c.items.length) {
      if (performance.now() > end) return;
      const it = c.items[this.job.next++];
      const from = sink.pos.length / 3;
      this.source.emit(sink, it, c.x, c.z);
      const reach = FLOOD_R_M + Math.max(it.w, it.d);
      floodLight(flood, sink, from, this.masts.filter((m) => Math.abs(m.x - it.x) < reach && Math.abs(m.z - it.z) < reach), c.x, c.z);
    }
    this.job = null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(sink.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(sink.normal, 3));
    geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(sink.info, 4));
    geo.setAttribute('aDim', new THREE.Float32BufferAttribute(sink.dim, 2));
    geo.setAttribute('aFlood', new THREE.Float32BufferAttribute(flood, 2));
    geo.setIndex([...sink.index, ...sink.fine]);
    c.coarse = sink.index.length;
    c.mesh = place(geo, this.mat, 'HBR_Yard', c);
    c.mesh.castShadow = true;
    c.mesh.receiveShadow = true;
    if (this.depthMat) c.mesh.customDepthMaterial = this.depthMat;
    this.group.add(c.mesh);
    if (this.source.night) this.addNight(c, this.source.night);
    else this.addMasts(c);
  }

  /** 設施自備的光點與照亮的地面 */
  private addNight(c: Cell, night: YardNight): void {
    const pools = night.pools(c.items, c.x, c.z);
    const lamps = c.items.flatMap((it) => night.lamps(it));
    if (pools) {
      c.pools = place(pools, this.poolMat, 'HBR_YardPools', c);
      c.pools.renderOrder = 1;
      this.group.add(c.pools);
    }
    if (lamps.length) {
      c.lamps = createGlowPoints('HBR_YardLamps', lamps, new THREE.Vector3(c.x, 0, c.z));
      this.group.add(c.lamps.points);
    }
  }

  private addMasts(c: Cell): void {
    const masts = c.items.filter((it) => it.kind === YardKind.mast);
    if (!masts.length) return;
    const pools = createHarborSink();
    for (const it of masts) (this.source.emitPool ?? emitPool)(pools, it, c.x, c.z, this.source.poolM);
    if (!pools.index.length) return;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pools.pos, 3));
    pg.setAttribute('normal', new THREE.Float32BufferAttribute(pools.normal, 3));
    pg.setAttribute('aInfo', new THREE.Float32BufferAttribute(pools.info, 3));
    pg.setIndex(pools.index);
    c.pools = place(pg, this.poolMat, 'HBR_YardPools', c);
    c.pools.renderOrder = 1;
    c.lamps = createGlowPoints(
      'HBR_YardLamps',
      masts.map((it) => ({ x: it.x, y: it.y + MAST_H_M, z: it.z, color: it.seed < WARM_MAST ? 0xffb066 : 0xf2efe2, size: 5, mode: 0, phase: 0, nightOnly: 1 })),
      new THREE.Vector3(c.x, 0, c.z)
    );
    this.group.add(c.pools, c.lamps.points);
  }

  update(cam: THREE.Vector3): void {
    if (this.farM <= 0) return;
    if (this.state === 'idle') this.load();
    if (this.state !== 'ready') return;
    const end = performance.now() + BUILD_MS;
    const reach = this.farM * BUILD_REACH;
    const distance = (c: Cell) => Math.max(Math.abs(c.x - cam.x), Math.abs(c.z - cam.z)) - CELL_M / 2;
    // 建到一半就離開（例如切換機場）：放棄，才不會擋住其他格
    if (this.job && distance(this.job.cell) >= reach) this.job = null;
    for (const c of this.cells) {
      const d = distance(c);
      // 先完成進行中的一格，再開始下一格
      if (!c.mesh && d < reach && (!this.job || this.job.cell === c) && performance.now() < end) this.build(c, end);
      if (c.mesh && d > this.farM * RELEASE_REACH) this.release(c);
      if (c.mesh) {
        // 只有細件的分格（球場器材等）在遠處不必繪製
        c.mesh.visible = d < this.farM && (d < FINE_M || c.coarse > 0);
        c.mesh.geometry.setDrawRange(0, d < FINE_M ? Infinity : c.coarse);
      }
      const lit = this.night > 0 && d < this.farM;
      if (c.pools) c.pools.visible = lit;
      if (c.lamps) {
        c.lamps.uniforms.uNight.value = this.night;
        c.lamps.points.visible = lit;
      }
    }
  }

  private release(c: Cell): void {
    for (const o of [c.mesh, c.pools, c.lamps?.points]) if (o) this.group.remove(o);
    c.mesh?.geometry.dispose();
    c.pools?.geometry.dispose();
    c.lamps?.dispose();
    c.mesh = c.pools = c.lamps = null;
  }

  dispose(): void {
    this.disposed = true;
    for (const c of this.cells) this.release(c);
    this.cells = [];
    this.job = null;
    this.group.clear();
    this.mat.dispose();
    this.depthMat?.dispose();
    this.poolMat.dispose();
  }
}
