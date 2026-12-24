import * as THREE from 'three';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import { loadDams, type DamSet, type DamSpec, type WeirSpec } from './damData';
import { createDamMaterials } from './damMaterial';
import { createDamSink, emitDam, emitWeir, type DamSink } from './damMesh';

/**
 * 水庫大壩、攔河堰與低堰（第六輪補修十四）。
 * - 每座水壩一個網格，低堰以 4 km 分格合併；靠近才建置，每影格最多一座，由近而遠。
 * - 欄杆、燈桿、消能墩等細件只在近處繪製；白水另為半透明網格。
 */

export interface DamSettings {
  /** 高壩與長壩的顯示距離（m）；較小的壩與低堰依比例縮短。0＝不顯示 */
  farM: number;
}

export interface DamStats {
  ready: boolean;
  dams: number;
  visible: number;
  triangles: number;
}

export const DAMS_SOFTWARE_GL: Readonly<DamSettings> = { farM: 5000 };

const WEIR_CELL_M = 4000;
/** 細件的顯示距離（m） */
const FINE_M = 1500;
/** 白水的顯示距離上限（m） */
const FLOW_M = 6000;
/** 開始建置的距離為顯示距離的倍數 */
const BUILD_REACH = 1.1;
/** 壩高或壩長達到這個尺寸時，用完整的顯示距離（m） */
const LARGE_H_M = 45;
const LARGE_L_M = 300;
const SMALL_REACH = 0.6;
const WEIR_REACH = 0.32;

interface Item {
  name: string;
  x: number;
  z: number;
  radius: number;
  /** 顯示距離相對於 farM 的倍數 */
  reach: number;
  emit: (sink: DamSink) => void;
  mesh: THREE.Mesh | null;
  coarse: number;
  flow: THREE.Mesh | null;
  lamps: GlowPoints | null;
}

function damItem(d: DamSpec): Item {
  const pts = d.axis ?? d.chute!.path;
  const box = new THREE.Box2().setFromPoints(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  const c = box.getCenter(new THREE.Vector2());
  const radius = box.getSize(new THREE.Vector2()).length() / 2 + 60;
  const height = d.foot ? d.crest! - Math.min(...d.foot) : 0;
  return { name: `DAM_${d.id}`, x: c.x, z: c.y, radius, reach: height >= LARGE_H_M || radius * 2 >= LARGE_L_M ? 1 : SMALL_REACH, emit: (s) => emitDam(s, d, c.x, c.y), mesh: null, coarse: 0, flow: null, lamps: null };
}

function weirItems(weirs: readonly WeirSpec[]): Item[] {
  const cells = new Map<string, WeirSpec[]>();
  for (const w of weirs) {
    const key = `${Math.floor(w[3] / WEIR_CELL_M)}_${Math.floor(w[4] / WEIR_CELL_M)}`;
    const list = cells.get(key);
    if (list) list.push(w);
    else cells.set(key, [w]);
  }
  return [...cells].map(([key, list]) => {
    const [x, z] = key.split('_').map((v) => (Number(v) + 0.5) * WEIR_CELL_M);
    return { name: `DAM_Weirs_${key}`, x, z, radius: WEIR_CELL_M / 2, reach: WEIR_REACH, emit: (s: DamSink) => list.forEach((w) => emitWeir(s, w, x, z)), mesh: null, coarse: 0, flow: null, lamps: null };
  });
}

function geometryOf(s: { pos: number[]; normal: number[]; info: number[] }, index: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3));
  geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(s.info, 4));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

export class DamSystem {
  readonly group = new THREE.Group();
  private readonly mats = createDamMaterials();
  private items: Item[] = [];
  private dams: DamSpec[] = [];
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private farM = 0;
  private night = 0;
  private disposed = false;

  /** onSites：壩址載入或顯示距離改變時通知（地形在這些地方要保持最細的格線） */
  constructor(private readonly onSites: (sites: ReadonlyArray<{ x: number; z: number; r: number }>, farM: number) => void = () => undefined) {
    this.group.name = 'Dams';
  }

  apply(settings: DamSettings): void {
    this.farM = settings.farM;
    this.group.visible = settings.farM > 0;
    this.notifySites();
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  getStats(): DamStats {
    const built = this.items.filter((i) => i.mesh?.visible);
    return { ready: this.state === 'ready', dams: this.dams.length, visible: built.length, triangles: built.reduce((n, i) => n + Math.min(i.mesh!.geometry.drawRange.count, i.mesh!.geometry.index!.count) / 3, 0) };
  }

  private notifySites(): void {
    if (this.state !== 'ready') return;
    const sites = this.items.filter((i) => i.reach > WEIR_REACH).map((i) => ({ x: i.x, z: i.z, r: i.radius }));
    this.onSites(sites, this.farM);
  }

  private setData(set: DamSet): void {
    this.dams = set.dams;
    this.items = [...set.dams.map(damItem), ...weirItems(set.weirs)];
    this.state = 'ready';
    this.notifySites();
  }

  private place(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, it: Item): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(it.x, 0, it.z);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.group.add(mesh);
    return mesh;
  }

  private build(it: Item): void {
    const s = createDamSink();
    it.emit(s);
    it.coarse = s.index.length;
    it.mesh = this.place(geometryOf(s, [...s.index, ...s.fine]), this.mats.body, it.name, it);
    it.mesh.castShadow = true;
    it.mesh.receiveShadow = true;
    if (s.flow.index.length) {
      it.flow = this.place(geometryOf(s.flow, s.flow.index), this.mats.flow, `${it.name}_Flow`, it);
      // 畫在河面（繪製順序 1）之後
      it.flow.renderOrder = 1.5;
      it.flow.receiveShadow = true;
    }
    if (s.lamps.length) {
      it.lamps = createGlowPoints(
        `${it.name}_Lamps`,
        s.lamps.map((l) => ({ x: l.x + it.x, y: l.y, z: l.z + it.z, color: 0xffcf90, size: 4, mode: 0, phase: 0, nightOnly: 1 })),
        new THREE.Vector3(it.x, 0, it.z)
      );
      this.group.add(it.lamps.points);
    }
  }

  update(cam: THREE.Vector3, time: number): void {
    if (this.farM <= 0) return;
    if (this.state === 'idle') {
      this.state = 'loading';
      void loadDams().then((set) => {
        if (this.disposed) return;
        if (set) this.setData(set);
        else this.state = 'error';
      });
    }
    if (this.state !== 'ready') return;
    this.mats.uTime.value = time;
    let next: Item | null = null;
    let best = Infinity;
    for (const it of this.items) {
      const d = Math.max(0, Math.hypot(it.x - cam.x, it.z - cam.z) - it.radius);
      const far = this.farM * it.reach;
      if (!it.mesh) {
        if (d < far * BUILD_REACH && d < best) [next, best] = [it, d];
        continue;
      }
      it.mesh.visible = d < far;
      it.mesh.geometry.setDrawRange(0, d < FINE_M ? Infinity : it.coarse);
      if (it.flow) it.flow.visible = d < Math.min(far, FLOW_M);
      if (it.lamps) {
        it.lamps.uniforms.uNight.value = this.night;
        it.lamps.points.visible = this.night > 0 && d < far;
      }
    }
    if (next) this.build(next);
  }

  dispose(): void {
    this.disposed = true;
    for (const it of this.items) {
      it.mesh?.geometry.dispose();
      it.flow?.geometry.dispose();
      it.lamps?.dispose();
    }
    this.items = [];
    this.group.clear();
    this.mats.dispose();
  }
}
