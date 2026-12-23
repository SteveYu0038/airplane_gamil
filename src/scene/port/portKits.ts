import * as THREE from 'three';
import { toUniform, type LandmarkRange } from '../landmarks/landmarkSystem';
import { createGltfLoader } from '../loaders/gltf';
import { readContainerFaces, type ContainerFaces } from './containerStacks';
import { applyKitSurface, KitBatch, type KitPart, type KitSurface } from './kitBatch';

/**
 * 港口與海上模型套件（第七輪第一批）：四個 GLB 靠近才下載，下載失敗會重試。
 *
 * | 檔案 | 內容 |
 * | --- | --- |
 * | port_crane.glb | 岸肩起重機、小車、吊具 |
 * | port_props.glb | 門式起重機、4 款貨櫃、拖車、高桿燈、繫船柱、防舷材、消波塊；貨櫃堆由程式依貨櫃 UV 產生 |
 * | container_ship.glb | 貨櫃輪 |
 * | sea_props.glb | 渡輪、漁船、離岸風機（塔架、兩種基座、轉子）、燈塔 |
 *
 * 每檔一張圖集、一個 BatchedMesh，合計最多 4 次繪製（不含陰影），不隨物件數量增加。
 */

const part = (lods: number[], farM: number, model?: string): KitPart => ({ lods, farM, model });

/** 切換距離以 high 畫質（1080p、垂直視角約 50°）下，換級時零件的面約小於 2 像素為準 */
const CRANE_PARTS = {
  PORT_Crane: part([650, 2200], 26000),
  PORT_CraneTrolley: part([400, 1200], 6000),
  PORT_CraneSpreader: part([400, 1200], 6000),
};
const PROP_PARTS = {
  PORT_Rtg: part([320, 1100], 9000),
  PORT_Tractor: part([220, 700], 2600),
  PORT_LightMast: part([500], 7000),
  PORT_Bollard: part([], 700),
  PORT_Fender: part([], 1800),
  PORT_Container0: part([], 4000),
  PORT_Container1: part([], 4000),
  PORT_Container2: part([], 4000),
  PORT_Container3: part([], 4000),
};
/** 停靠與航行中的貨櫃輪共用模型；航行中的船在較近距離就換回簡化模型 */
const SHIP_PARTS = {
  SEA_ContainerShip: part([800, 2600], 26000),
  SEA_ContainerShip_AtSea: part([800, 2600], 9000, 'SEA_ContainerShip'),
};
const SEA_PARTS = {
  SEA_Ferry: part([500, 1700], 8000),
  SEA_FishingBoat: part([200, 700], 3500),
  SEA_Lighthouse: part([380, 1200], 12000),
  SEA_TurbineTower: part([700, 2400], 14000),
  SEA_TurbineRotor: part([700, 2400], 14000),
  SEA_Jacket: part([500, 1600], 14000),
  SEA_Monopile: part([500, 1600], 14000),
};

interface KitFile {
  url: string;
  batch: KitBatch;
  surface: KitSurface;
  /** 幾何含頂點色（貨櫃堆的顏色變化與遮蔽） */
  color: boolean;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  tries: number;
  retryAt: number;
}

const RETRY_S = 20;
const MAX_TRIES = 3;
/** 進入世界後先讓出頻寬給地形與機場，再下載海上套件（秒） */
const START_DELAY_S = 6;

export interface PortKitStats {
  ready: number;
  failed: number;
  cranes: number;
  props: number;
  ships: number;
  sea: number;
}

type StackBuild = (faces: readonly ContainerFaces[]) => THREE.BufferGeometry[];

export class PortKits {
  readonly group = new THREE.Group();
  readonly crane = new KitBatch('PortCrane', CRANE_PARTS);
  readonly props = new KitBatch('PortProps', PROP_PARTS);
  readonly ship = new KitBatch('SeaContainerShip', SHIP_PARTS);
  readonly sea = new KitBatch('SeaProps', SEA_PARTS);
  private readonly files: KitFile[];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly pendingStacks = new Map<string, StackBuild>();
  private faces: ContainerFaces[] | null = null;
  private startAt = -1;
  private nextCheck = 0;
  private disposed = false;

  constructor() {
    this.group.name = 'PortKits';
    const file = (name: string, batch: KitBatch, surface: KitSurface, color = false): KitFile => ({ url: `/models/${name}.glb`, batch, surface, color, state: 'idle', tries: 0, retryAt: 0 });
    this.files = [
      file('port_crane', this.crane, { paint: 'red', flood: 0.07 }),
      file('port_props', this.props, { flood: 0.13 }, true),
      file('container_ship', this.ship, { paint: 'blue', flood: 0.05 }),
      file('sea_props', this.sea, { paint: 'blue', flood: 0.05 }),
    ];
    for (const f of this.files) this.group.add(f.batch.group);
  }

  /** 登記一組貨櫃堆幾何；貨櫃模型就緒後才實際產生 */
  defineStacks(key: string, part: KitPart, build: StackBuild): void {
    this.props.define(key, part);
    this.pendingStacks.set(key, build);
    this.nextCheck = 0;
  }

  setRange(r: LandmarkRange): void {
    // 以地標的畫質設定換算倍率（high＝1）
    for (const f of this.files) f.batch.setScale(r.lod0M / 3600, r.farM / 26000);
    this.nextCheck = 0;
  }

  update(cam: THREE.Vector3, t: number): void {
    if (this.startAt < 0 || t < this.startAt - START_DELAY_S) this.startAt = t + START_DELAY_S;
    if (t >= this.nextCheck || t < this.nextCheck - 1) {
      this.nextCheck = t + 0.5;
      if (this.faces && this.pendingStacks.size) this.props.addGeometry(this.takeStacks());
      if (t >= this.startAt) for (const f of this.files) if (f.state === 'idle' && t >= f.retryAt && f.batch.wanted(cam)) this.load(f, t);
    }
    for (const f of this.files) f.batch.update(cam, t);
  }

  getStats(): PortKitStats {
    return {
      ready: this.files.filter((f) => f.state === 'ready').length,
      failed: this.files.filter((f) => f.state === 'failed').length,
      cranes: this.crane.stats().shown,
      props: this.props.stats().shown,
      ships: this.ship.stats().shown,
      sea: this.sea.stats().shown,
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const f of this.files) f.batch.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  private load(file: KitFile, now: number): void {
    file.state = 'loading';
    file.tries++;
    createGltfLoader()
      .loadAsync(file.url)
      .then((gltf) => {
        if (this.disposed) return;
        this.mount(file, gltf.scene);
        file.state = 'ready';
      })
      .catch((err) => {
        if (this.disposed) return;
        console.warn(`[port] ${file.url} 載入失敗：`, err);
        file.state = file.tries < MAX_TRIES ? 'idle' : 'failed';
        file.retryAt = now + RETRY_S;
      });
  }

  private mount(file: KitFile, scene: THREE.Object3D): void {
    const nodes = new Map<string, THREE.BufferGeometry[]>();
    let material: THREE.MeshStandardMaterial | null = null;
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      material = mesh.material as THREE.MeshStandardMaterial;
      const m = /^(.*?)(?:_LOD(\d))?$/.exec(mesh.name)!;
      const list = nodes.get(m[1]) ?? [];
      nodes.set(m[1], list);
      list[Number(m[2] ?? 0)] = toUniform(mesh.geometry, file.color);
      mesh.geometry.dispose();
    });
    if (!material) throw new Error(`${file.url} 沒有網格`);
    const mat = material as THREE.MeshStandardMaterial;
    applyKitSurface(mat, file.surface);
    mat.vertexColors = file.color;
    this.disposables.push(mat);
    for (const t of new Set([mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap])) if (t) this.disposables.push(t);
    if (file.batch === this.props) {
      this.faces = [0, 1, 2, 3].map((i) => readContainerFaces(nodes.get(`PORT_Container${i}`)![0]));
      for (const [k, v] of this.takeStacks()) nodes.set(k, v);
    }
    file.batch.mount(nodes, mat);
  }

  private takeStacks(): Map<string, THREE.BufferGeometry[]> {
    const out = new Map<string, THREE.BufferGeometry[]>();
    for (const [key, build] of this.pendingStacks) out.set(key, build(this.faces!));
    this.pendingStacks.clear();
    return out;
  }
}
