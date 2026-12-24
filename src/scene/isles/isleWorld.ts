import * as THREE from 'three';
import { getIslands, type WorldIsland } from '../../sim/terrainData';
import type { IsleTheme } from '../../sim/isles/sites';
import { KitBatch, type KitItem, type KitPart } from '../port/kitBatch';
import { createGlowPoints, type GlowPoint, type GlowPoints } from '../port/glowPoints';
import { nightUniforms } from '../night/nightLights';
import type { PlantedTree } from '../vegetation/vegetationSystem';
import type { Zone } from '../zones/zoneData';
import { ZoneIndex } from '../zones/zoneIndex';
import { Build } from './kit/build';
import type { IslePart } from './kit/common';
import { ISLE_KITS } from './kit';
import { createIsleMaterial } from './kit/isleMaterial';
import { meshGround } from './plan/ground';
import { planSteps } from './plan';
import type { TownPlan, Work } from './plan/town';
import { drawWork, WORKS_CELL_M, workCell } from './works';

/**
 * 主題島聚落的執行期（第七輪第六批）：靠近才產生配置與模型，分散到多個影格；每座島的建築、
 * 圍牆、橋與碼頭共用一個批次（一次繪製），路燈與船燈為另一組光點。沒有模型檔與貼圖下載。
 */
export interface IsleSink {
  plant: (trees: readonly PlantedTree[]) => void;
  addZones: (zones: readonly Zone[]) => void;
}

/** 開始產生配置、開始建立模型的距離（離島中心，m） */
const PLAN_M = 34000;
const BUILD_M = 28000;
/** 距離超過後釋放模型 */
const DROP_M = 60000;
/** 每影格用於產生的時間：至少 3 ms；影格本來就慢時放寬到影格時間的 15%，總時間才不會拖太長 */
const BUDGET_MS = 3;
const BUDGET_SHARE = 0.15;
const BUDGET_MAX_MS = 120;
/** 風車葉片只在此距離內轉動 */
const SPIN_M = 4200;
const WORKS_PART: KitPart = { lods: [420, 1300], farM: 12000 };

type Lod = 0 | 1 | 2;

interface Spinner {
  item: KitItem;
  base: THREE.Matrix4;
  rps: number;
  phase: number;
}

function toGeometry(b: Build): THREE.BufferGeometry {
  const m = b.mesh;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.pos), 3));
  const n = new Int8Array((m.nor.length / 3) * 4);
  for (let i = 0; i < m.nor.length / 3; i++) for (let k = 0; k < 3; k++) n[i * 4 + k] = Math.round(m.nor[i * 3 + k] * 127);
  g.setAttribute('normal', new THREE.BufferAttribute(n, 4, true));
  g.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(m.uv), 2));
  g.setAttribute('aSurf', new THREE.BufferAttribute(new Uint8Array(m.surf), 4));
  g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(m.tint), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.index), 1));
  return g;
}

/** 一座島：配置 → 幾何 → 批次 */
class Isle {
  readonly theme: IsleTheme;
  plan: TownPlan | null = null;
  batch: KitBatch | null = null;
  private lights: GlowPoints | null = null;
  private spinners: Spinner[] = [];
  private job: Generator<void> | null = null;
  readonly index = new ZoneIndex();

  constructor(
    readonly info: WorldIsland,
    private readonly host: IsleWorld
  ) {
    this.theme = info.theme as IsleTheme;
  }

  get ready(): boolean {
    return this.plan !== null;
  }
  get built(): boolean {
    return this.batch?.mesh != null;
  }

  /** 執行一小段工作；回傳是否還有工作 */
  step(near: boolean): boolean {
    if (!this.job && !this.plan) this.job = this.makePlan();
    else if (!this.job && near && !this.batch) this.job = this.makeModels();
    if (!this.job) return false;
    if (this.job.next().done) this.job = null;
    return true;
  }

  private *makePlan(): Generator<void> {
    const { x, z } = this.info;
    const plan = yield* planSteps(this.theme, x, z);
    const zones: Zone[] = plan.zones.map((p) => ({ kind: p.kind, param: p.param, seed: p.seed, x: p.x + x, z: p.z + z, fx: p.x + x, fz: p.z + z, angle: p.angle, w: p.w, d: p.d, rings: [new Float32Array(p.ring)] }));
    yield;
    this.index.add(zones);
    yield;
    this.host.sink.addZones(zones);
    this.plan = plan;
    this.host.sink.plant(plan.trees.map((t): PlantedTree => ({ x: t.x + x, z: t.z + z, y: t.y ?? 0, h: t.h, species: t.species, tint: t.tint, onGround: t.y === undefined, street: true, floor: 0.8 })));
  }

  private *makeModels(): Generator<void> {
    const plan = this.plan!;
    const kit = ISLE_KITS[this.theme];
    const { x: cx, z: cz } = this.info;
    const parts: Record<string, KitPart> = {};
    const use = new Set(plan.items.map((i) => i.part));
    for (const k of [...use]) if (kit[k].spin) use.add(kit[k].spin!.part);
    for (const k of use) parts[k] = { lods: kit[k].lods, farM: kit[k].farM };
    const cells = new Map<string, Work[]>();
    for (const w of plan.works) {
      const k = workCell(w);
      const l = cells.get(k);
      if (l) l.push(w);
      else cells.set(k, [w]);
    }
    for (const k of cells.keys()) parts[`works_${k}`] = WORKS_PART;

    const geometries = new Map<string, THREE.BufferGeometry[]>();
    for (const k of use) {
      const list: THREE.BufferGeometry[] = [];
      for (const lod of [0, 1, 2] as Lod[]) {
        const b = new Build(lod);
        kit[k].draw(b);
        list.push(toGeometry(b));
        yield;
      }
      geometries.set(k, list);
    }
    const ground = meshGround();
    for (const [k, works] of cells) {
      const [ix, iz] = k.split('_').map(Number);
      const [ox, oz] = [(ix + 0.5) * WORKS_CELL_M, (iz + 0.5) * WORKS_CELL_M];
      const list: THREE.BufferGeometry[] = [];
      for (const lod of [0, 1, 2] as Lod[]) {
        const b = new Build(lod);
        let n = 0;
        for (const w of works) {
          b.at(-ox, 0, -oz, 0, () => drawWork(b, w, (x, z) => ground(cx + x, cz + z), this.theme));
          if (++n % 12 === 0) yield;
        }
        list.push(toGeometry(b));
        yield;
      }
      geometries.set(`works_${k}`, list);
    }

    const batch = new KitBatch(`Isle_${this.info.id}`, parts);
    this.host.scale(batch);
    const _m = new THREE.Matrix4();
    const _q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const glow: GlowPoint[] = [];
    const spinners: Spinner[] = [];
    for (const it of plan.items) {
      const part: IslePart = kit[it.part];
      _m.compose(p.set(cx + it.x, it.y, cz + it.z), _q.setFromAxisAngle(up, it.yaw), one);
      batch.add(it.part, _m, new THREE.Color(it.tint ?? 0xffffff));
      for (const l of part.lamps ?? []) {
        p.set(...l).applyMatrix4(_m);
        glow.push({ x: p.x, y: p.y, z: p.z, color: 0xffc27a, size: 2.1, mode: 0, phase: 0, nightOnly: 1 });
      }
      if (part.spin) {
        const base = _m.clone().multiply(new THREE.Matrix4().makeTranslation(...(part.spin.hub as [number, number, number])));
        if (part.spin.tilt) base.multiply(new THREE.Matrix4().makeRotationX(part.spin.tilt));
        spinners.push({ item: batch.add(part.spin.part, base, new THREE.Color(0xffffff)), base, rps: part.spin.rps, phase: (it.x * 0.37 + it.z * 0.11) % 1 });
      }
    }
    for (const k of cells.keys()) {
      const [ix, iz] = k.split('_').map(Number);
      batch.add(`works_${k}`, _m.makeTranslation(cx + (ix + 0.5) * WORKS_CELL_M, 0, cz + (iz + 0.5) * WORKS_CELL_M), new THREE.Color(0xffffff));
    }
    yield;
    batch.mount(geometries, this.host.material);
    this.batch = batch;
    this.spinners = spinners;
    this.host.group.add(batch.group);
    yield;
    const origin = new THREE.Vector3(cx, 0, cz);
    this.lights = createGlowPoints(`IsleLights_${this.info.id}`, glow, origin);
    this.host.group.add(this.lights.points);
    this.tick(this.host.cam, 0);
  }

  tick(cam: THREE.Vector3, t: number): void {
    this.batch?.update(cam, t);
    const l = this.lights;
    if (l) {
      const night = nightUniforms.uNight.value;
      const d = Math.hypot(cam.x - this.info.x, cam.z - this.info.z);
      l.points.visible = night > 0.01 && d < 26000;
      l.uniforms.uNight.value = Math.min(1, night * 1.2);
      l.uniforms.uTime.value = t;
    }
    for (const s of this.spinners) {
      if (!s.item.shown) continue;
      const e = s.base.elements;
      if (Math.hypot(cam.x - e[12], cam.z - e[14]) > SPIN_M) continue;
      _spin.makeRotationZ(-(t * s.rps + s.phase) * Math.PI * 2).premultiply(s.base);
      this.batch!.move(s.item, _spin);
    }
  }

  drop(): void {
    if (this.batch) {
      this.host.group.remove(this.batch.group);
      this.batch.dispose();
    }
    if (this.lights) {
      this.host.group.remove(this.lights.points);
      this.lights.dispose();
    }
    this.batch = null;
    this.lights = null;
    this.spinners = [];
    this.job = null;
  }
}

const _spin = new THREE.Matrix4();

export interface IsleStats {
  planned: number;
  built: number;
  pending: number;
  items: number;
  shown: number;
}

export class IsleWorld {
  readonly cam = new THREE.Vector3(Infinity, 0, Infinity);
  readonly material = createIsleMaterial();
  private readonly isles: Isle[];
  private lod = 1;
  private far = 1;
  private pending = 0;
  private last = Infinity;

  constructor(
    readonly group: THREE.Group,
    readonly sink: IsleSink
  ) {
    this.isles = getIslands().map((i) => new Isle(i, this));
  }

  scale(b: KitBatch): void {
    b.setScale(this.lod, this.far);
  }
  apply(lod: number, far: number): void {
    this.lod = lod;
    this.far = far;
    for (const i of this.isles) if (i.batch) this.scale(i.batch);
  }

  /** 矩形範圍碰到的島都已完成配置 */
  ready(x0: number, z0: number, x1: number, z1: number): boolean {
    return this.isles.every((i) => i.ready || i.info.x + i.info.radius_m < x0 || i.info.x - i.info.radius_m > x1 || i.info.z + i.info.radius_m < z0 || i.info.z - i.info.radius_m > z1);
  }

  /** 街道、院落與建物所在：不長野生樹木 */
  covers(x: number, z: number): boolean {
    return this.isles.some((i) => i.ready && Math.abs(x - i.info.x) < i.info.radius_m && Math.abs(z - i.info.z) < i.info.radius_m && i.index.trees(x, z) === 0);
  }

  update(cam: THREE.Vector3, t: number): void {
    this.cam.copy(cam);
    const t0 = performance.now();
    const budget = Math.min(BUDGET_MAX_MS, Math.max(BUDGET_MS, (t0 - this.last) * BUDGET_SHARE));
    this.last = t0;
    this.pending = 0;
    for (const i of this.isles) {
      const d = Math.hypot(cam.x - i.info.x, cam.z - i.info.z);
      if (d > DROP_M) {
        if (i.batch) i.drop();
        continue;
      }
      i.tick(cam, t);
      if (d > PLAN_M) continue;
      const near = d < BUILD_M;
      while (performance.now() - t0 < budget && i.step(near));
      if (!i.ready || (near && !i.built)) this.pending++;
    }
  }

  getStats(): IsleStats {
    const s: IsleStats = { planned: 0, built: 0, pending: this.pending, items: 0, shown: 0 };
    for (const i of this.isles) {
      if (i.ready) s.planned++;
      if (!i.built) continue;
      s.built++;
      s.items += i.batch!.items.length;
      s.shown += i.batch!.stats().shown;
    }
    return s;
  }

  dispose(): void {
    for (const i of this.isles) i.drop();
    this.material.dispose();
  }
}
