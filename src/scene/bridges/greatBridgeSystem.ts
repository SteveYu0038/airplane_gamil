import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { cloudShadowB } from '../clouds/cloudShadow';
import { NO_FAR_SHADOW } from '../engine/farShadow';
import { pixelAngle } from '../engine/pixelAngle';
import { nightUniforms } from '../night/nightLights';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import { bridgeEnds } from '../roads/greatBridgeRoads';
import { nodeLevel } from '../roads/roadBench';
import { createBridgeMaterial, createCableMaterial, type BridgeUniforms } from './bridgeMaterial';
import type { BridgeModel, Lod, Strand } from './bridgeParts';
import { kaopingModel } from './kaopingBridge';
import { kinmenModel } from './kinmenBridge';
import { penghuModel } from './penghuBridge';
import { Solid } from './solid';

/**
 * 三座大型橋梁（第七輪第五批）：金門大橋、澎湖跨海大橋與高屏溪斜張橋。
 * 橋體依橋軸在執行期產生，每座橋分成數段，每段依距離有三級細節，靠近時才建立並分幀執行；
 * 鋼索為獨立的透明色帶。車道標線、車流與路燈由道路系統負責（roads/greatBridgeRoads.ts）。
 */
export interface GreatBridgeSettings {
  enabled: boolean;
  /** 各級細節距離的倍率 */
  scale: number;
}
export const GREAT_BRIDGES_SOFTWARE_GL: Readonly<GreatBridgeSettings> = { enabled: true, scale: 0.4 };

export interface GreatBridgeStats {
  /** 顯示中的分段數 */
  shown: number;
  pending: number;
  triangles: number;
}

/** 細節層級的距離上限（m）；超過最後一級不顯示 */
const LOD_M = [2200, 7500, 45000];
/** 換級的遲滯比例 */
const HYSTERESIS = 1.12;
const CABLE_REACH_M = 16000;
const BUDGET_MS = 1.5;
/** 橋端高度檢查的間隔（秒）與容許差（m） */
const END_CHECK_S = 1;
const END_TOLERANCE_M = 0.04;
/** 橋端高度修正的影響長度與上限（m），與 bridgeMesh.ts 的 deckProfile 相同 */
const END_BLEND_M = 60;
const MAX_FIX_M = 12;
/** 夜間投光換色：每色停留與過渡的秒數 */
const HOLD_S = 24;
const FADE_S = 5;

/** 鋼索與雲的繪製順序（同電力線） */
const ORDER_BEFORE_CLOUDS = 2.2;
const ORDER_AFTER_CLOUDS = 3.1;

interface Segment {
  s0: number;
  s1: number;
  /** 沿線取樣點（x, y, z…），用來量距離 */
  probe: Float32Array;
  meshes: [THREE.Mesh | null, THREE.Mesh | null, THREE.Mesh | null];
  /** 建好時的橋端修正版本 */
  built: [number, number, number];
  /** 需要的層級；−1＝不顯示 */
  want: number;
  dist: number;
}

/** 橋端修正，依序為起點左、起點右、終點左、終點右：道路節點的里程與高度差 */
type EndFix = Array<{ s: number; dh: number }>;

interface Bridge {
  model: BridgeModel;
  segments: Segment[];
  material: THREE.MeshStandardMaterial;
  uniforms: BridgeUniforms;
  cables: THREE.Mesh | null;
  lights: GlowPoints | null;
  extras: boolean;
  fix: EndFix;
  version: number;
  dist: number;
}

interface Job {
  bridge: Bridge;
  seg: Segment;
  lod: Lod;
  solid: Solid;
  tasks: Array<() => void>;
  next: number;
  version: number;
}

const _c = new THREE.Color();

export class GreatBridgeSystem {
  readonly group = new THREE.Group();
  private readonly bridges: Bridge[];
  private settings: GreatBridgeSettings = { enabled: false, scale: 1 };
  private job: Job | null = null;
  private night = 0;
  private endTimer = 0;
  private readonly cableMaterials: THREE.Material[] = [];

  /** surface：畫面上的地面高度；sample：地形資料的高度 */
  constructor(
    private readonly surface: (x: number, z: number) => number,
    private readonly sample: (x: number, z: number) => number
  ) {
    this.group.name = 'GreatBridges';
    this.bridges = [kinmenModel(), penghuModel(), kaopingModel()].map((model) => {
      const uniforms: BridgeUniforms = { uLamp: { value: new THREE.Color(...model.lamps[0]) }, uPx: { value: 0.001 } };
      const { bridge, cuts } = model;
      const segments = cuts.slice(1).map((s1, i): Segment => {
        const s0 = cuts[i];
        const n = Math.max(2, Math.round((s1 - s0) / 120));
        const probe = new Float32Array((n + 1) * 3);
        for (let k = 0; k <= n; k++) {
          const s = s0 + ((s1 - s0) * k) / n;
          const p = bridge.at(s);
          probe.set([p.x, bridge.level(s), p.z], k * 3);
        }
        return { s0, s1, probe, meshes: [null, null, null], built: [-1, -1, -1], want: -1, dist: Infinity };
      });
      return { model, segments, material: createBridgeMaterial(uniforms), uniforms, cables: null, lights: null, extras: false, fix: [0, 0, bridge.length, bridge.length].map((s) => ({ s, dh: 0 })), version: 0, dist: Infinity };
    });
  }

  apply(s: GreatBridgeSettings): void {
    this.settings = { ...s };
    this.group.visible = s.enabled;
    if (!s.enabled) {
      this.job = null;
      for (const b of this.bridges) for (const g of b.segments) for (const l of [0, 1, 2] as const) this.release(g, l);
    }
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  getStats(): GreatBridgeStats {
    let [shown, pending, triangles] = [0, this.job ? 1 : 0, 0];
    for (const b of this.bridges) {
      for (const g of b.segments) {
        if (g.want >= 0 && g.built[g.want] !== b.version) pending++;
        for (const m of g.meshes) {
          if (!m?.visible) continue;
          shown++;
          triangles += m.geometry.index!.count / 3;
        }
      }
    }
    return { shown, pending, triangles };
  }

  update(cam: THREE.Vector3, time: number, dt: number): void {
    if (!this.settings.enabled) return;
    this.endTimer -= dt;
    const check = this.endTimer <= 0;
    if (check) this.endTimer = END_CHECK_S;
    const order = cam.y < cloudShadowB[0] ? ORDER_AFTER_CLOUDS : ORDER_BEFORE_CLOUDS;
    for (const b of this.bridges) {
      this.measure(b, cam);
      if (b.dist > LOD_M[2] * HYSTERESIS) continue;
      if (check && b.dist < 6000) this.fixEnds(b);
      this.light(b, time);
      if (!b.extras) this.addExtras(b);
      if (b.cables) {
        b.cables.visible = b.dist < CABLE_REACH_M;
        b.cables.renderOrder = order;
      }
      if (b.lights) {
        b.lights.points.visible = this.night > 0 && b.dist < CABLE_REACH_M;
        b.lights.uniforms.uTime.value = time;
        b.lights.uniforms.uNight.value = this.night;
      }
    }
    this.work(dt);
  }

  /** 各段的距離與需要的層級；換級時舊的一級留到新的建好為止 */
  private measure(b: Bridge, cam: THREE.Vector3): void {
    b.dist = Infinity;
    const k = this.settings.scale;
    for (const g of b.segments) {
      let d2 = Infinity;
      for (let i = 0; i < g.probe.length; i += 3) d2 = Math.min(d2, (g.probe[i] - cam.x) ** 2 + (g.probe[i + 1] - cam.y) ** 2 + (g.probe[i + 2] - cam.z) ** 2);
      g.dist = Math.max(0, Math.sqrt(d2) - 60);
      b.dist = Math.min(b.dist, g.dist);
      const at = (l: number) => LOD_M[l] * (l < 2 ? k : 1) * (g.want >= 0 && g.want <= l ? HYSTERESIS : 1);
      g.want = g.dist < at(0) ? 0 : g.dist < at(1) ? 1 : g.dist < at(2) ? 2 : -1;
      const ready = g.want >= 0 && g.meshes[g.want] !== null;
      for (const l of [0, 1, 2] as const) {
        const m = g.meshes[l];
        if (!m) continue;
        if (g.want < 0) m.visible = false;
        else if (ready) m.visible = l === g.want;
        // 離開很遠後釋放近距離的細節
        if (l < 2 && g.want !== l && ready && g.dist > LOD_M[l] * k * 1.8) this.release(g, l);
      }
    }
  }

  /** 建立需要的分段：近的先做，每影格只用固定的時間 */
  private work(dt: number): void {
    const t0 = performance.now();
    const budget = Math.max(BUDGET_MS, dt * 1000 * 0.04);
    do {
      if (this.job && (this.job.seg.want !== this.job.lod || this.job.version !== this.job.bridge.version)) this.job = null;
      if (!this.job) {
        let best: { b: Bridge; g: Segment } | null = null;
        for (const b of this.bridges) for (const g of b.segments) if (g.want >= 0 && g.built[g.want] !== b.version && (!best || g.dist < best.g.dist)) best = { b, g };
        if (!best) return;
        this.job = this.start(best.b, best.g, best.g.want as Lod);
      }
      const { job } = this;
      if (job.next < job.tasks.length) job.tasks[job.next++]();
      else {
        this.finish(job);
        this.job = null;
      }
    } while (performance.now() - t0 < budget);
  }

  /** 兩端的修正量：左、右兩側各自由節點往橋內漸減，與車道線的高度一致 */
  private static fixAt(fix: EndFix, right: 0 | 1, s: number): number {
    const [a, e] = [fix[right], fix[2 + right]];
    return a.dh * Math.max(0, 1 - Math.max(0, s - a.s) / END_BLEND_M) + e.dh * Math.max(0, 1 - Math.max(0, e.s - s) / END_BLEND_M);
  }

  private start(b: Bridge, seg: Segment, lod: Lod): Job {
    const { bridge } = b.model;
    const mid = bridge.at((seg.s0 + seg.s1) / 2);
    const solid = new Solid([Math.round(mid.x), 0, Math.round(mid.z)]);
    const { fix } = b;
    const [left, right] = ([0, 1] as const).map((k) => (s: number) => GreatBridgeSystem.fixAt(fix, k, s));
    if (fix[0].dh !== fix[1].dh || fix[2].dh !== fix[3].dh || fix[0].s !== fix[1].s || fix[2].s !== fix[3].s) solid.split = (s) => (right(s) - left(s)) / 2;
    const level = (s: number) => bridge.level(s) + (left(s) + right(s)) / 2;
    return { bridge: b, seg, lod, solid, tasks: b.model.build({ bridge, lod, solid, level, ground: this.sample }, seg.s0, seg.s1), next: 0, version: b.version };
  }

  private finish({ bridge, seg, lod, solid, version }: Job): void {
    this.release(seg, lod);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(solid.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(solid.nor, (v) => Math.round(v * 127)), 3, true));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(solid.uv, 2));
    g.setAttribute('aSurf', new THREE.BufferAttribute(Uint8Array.from(solid.mat), 4));
    g.setIndex(solid.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(solid.index, 1) : new THREE.Uint16BufferAttribute(solid.index, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, bridge.material);
    mesh.name = `GreatBridge_${bridge.model.bridge.id}_${bridge.segments.indexOf(seg)}_L${lod}`;
    mesh.position.set(...solid.origin);
    mesh.castShadow = lod < 2;
    mesh.receiveShadow = true;
    mesh.userData[NO_FAR_SHADOW] = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    seg.meshes[lod] = mesh;
    seg.built[lod] = version;
    this.group.add(mesh);
  }

  private release(g: Segment, lod: Lod): void {
    const m = g.meshes[lod];
    g.built[lod] = -1;
    if (!m) return;
    this.group.remove(m);
    m.geometry.dispose();
    g.meshes[lod] = null;
  }

  /** 橋端高度跟著畫面上的地面；改變時重建 */
  private fixEnds(b: Bridge): void {
    const { bridge } = b.model;
    const list = bridgeEnds(bridge.id);
    const next: EndFix = [];
    for (const atEnd of [false, true]) {
      const own = list.filter((e) => e.atEnd === atEnd);
      const end = atEnd ? bridge.length : 0;
      for (const side of [-1, 1]) {
        const e = own.find((q) => q.side === side) ?? own[0];
        const p = e ?? { ...bridge.at(end), s: end, level: bridge.level(end) };
        // 車道線的起點或終點接在這個節點上
        const half = e?.line.nodeHalf?.[Math.hypot(e.line.pts[0] - e.x, e.line.pts[1] - e.z) > 1 ? 1 : 0] ?? 0;
        next.push({ s: p.s, dh: Math.max(-MAX_FIX_M, Math.min(MAX_FIX_M, nodeLevel(this.surface, p.x, p.z, half, true).y - p.level)) });
      }
    }
    if (next.every((v, i) => Math.abs(v.dh - b.fix[i].dh) < END_TOLERANCE_M && v.s === b.fix[i].s)) return;
    b.fix = next;
    b.version++;
    // 只影響兩端的分段
    const L = bridge.length;
    for (const g of b.segments) if (g.s0 > END_BLEND_M && g.s1 < L - END_BLEND_M) g.built = g.built.map((v) => (v === b.version - 1 ? b.version : v)) as Segment['built'];
  }

  private light(b: Bridge, time: number): void {
    // 黃昏先開暖色燈（前兩色），全暗後才輪替各色
    const lamps = nightUniforms.uNight.value < 0.9 ? b.model.lamps.slice(0, 2) : b.model.lamps;
    if (lamps.length < 2) return;
    const t = (time / HOLD_S) % lamps.length;
    const i = Math.floor(t);
    const f = Math.max(0, (t - i - 1) * (HOLD_S / FADE_S) + 1);
    b.uniforms.uLamp.value.setRGB(...lamps[i]).lerp(_c.setRGB(...lamps[(i + 1) % lamps.length]), f * f * (3 - 2 * f));
  }

  /** 鋼索與燈點：第一次靠近時建立 */
  private addExtras(b: Bridge): void {
    b.extras = true;
    const { model, uniforms } = b;
    const strands = model.strands(model.bridge.level);
    if (strands.length) {
      const mat = createCableMaterial(uniforms);
      this.cableMaterials.push(mat);
      const mesh = new THREE.Mesh(cableGeometry(strands), mat);
      mesh.name = `GreatBridgeCables_${model.bridge.id}`;
      const p = strands[0].foot;
      mesh.position.set(Math.round(p[0]), 0, Math.round(p[2]));
      mesh.userData[NO_FAR_SHADOW] = true;
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        uniforms.uPx.value = pixelAngle(renderer, camera);
      };
      b.cables = mesh;
      this.group.add(mesh);
    }
    const lights = model.lights(model.bridge.level);
    if (lights.length) {
      const origin = new THREE.Vector3(lights[0].x, 0, lights[0].z);
      b.lights = createGlowPoints(`GreatBridgeLights_${model.bridge.id}`, lights, origin);
      b.lights.points.visible = false;
      this.group.add(b.lights.points);
    }
  }

  /** 地形換細節層級：下一影格重新檢查橋端高度 */
  markDirty(r: WorldRect): void {
    for (const { model } of this.bridges) {
      for (const s of [0, model.bridge.length]) {
        const p = model.bridge.at(s);
        if (p.x > r.minX - 50 && p.x < r.maxX + 50 && p.z > r.minZ - 50 && p.z < r.maxZ + 50) this.endTimer = 0;
      }
    }
  }

  dispose(): void {
    this.job = null;
    for (const b of this.bridges) {
      for (const g of b.segments) for (const l of [0, 1, 2] as const) this.release(g, l);
      b.material.dispose();
      b.cables?.geometry.dispose();
      b.lights?.dispose();
    }
    this.cableMaterials.forEach((m) => m.dispose());
    this.group.clear();
  }
}

/** 每條鋼索一片面向相機的色帶；座標相對於第一條鋼索的下端 */
function cableGeometry(strands: readonly Strand[]): THREE.BufferGeometry {
  const [ox, oz] = [Math.round(strands[0].foot[0]), Math.round(strands[0].foot[2])];
  const pos: number[] = [];
  const dir: number[] = [];
  const cable: number[] = [];
  const index: number[] = [];
  for (const { top, foot, r, glow, tone } of strands) {
    const d = [top[0] - foot[0], top[1] - foot[1], top[2] - foot[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    const i = pos.length / 3;
    // 分段：近距離時兩端的視線方向差很多，色帶才不會扭轉
    const n = 4;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      for (const sg of [1, -1]) {
        pos.push(foot[0] + d[0] * t - ox, foot[1] + d[1] * t, foot[2] + d[2] * t - oz);
        dir.push(d[0] / l, d[1] / l, d[2] / l);
        cable.push(r * sg, glow[1] + (glow[0] - glow[1]) * t, tone);
      }
      if (k) index.push(i + k * 2 - 2, i + k * 2 - 1, i + k * 2, i + k * 2, i + k * 2 - 1, i + k * 2 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(dir, 3));
  g.setAttribute('aCable', new THREE.Float32BufferAttribute(cable, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}
