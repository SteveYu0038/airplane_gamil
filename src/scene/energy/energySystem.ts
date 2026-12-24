import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { pixelAngle } from '../engine/pixelAngle';
import { createGlowPoints, type GlowPoints } from '../port/glowPoints';
import type { Rect } from '../suburb/rectPlacer';
import { loadEnergy, type EnergySet, type SolarField, type Turbine } from './energyData';
import { EnergySites } from './energySite';
import { createSolarMaterial } from './solarMaterial';
import { buildFieldGeometry } from './solarMesh';
import { HUB_FORWARD_M, TURBINE_CLASSES, createNacelleGeometry, createRotorGeometry, createTowerGeometry, turbineScale } from './turbineMesh';

/**
 * 太陽光電場與陸上風機（第六輪補修十七）。
 * - 光電場：每 2 公里一格合併成一個網格，靠近才建置，由近而遠；地形換細節層級時重建。
 * - 風機：塔架、機艙、轉子各兩級細節的實例化網格；轉子在著色器內旋轉，機艙隨風向緩慢轉向。
 */

export interface EnergySettings {
  /** 風機的顯示距離（m）；光電場為其六成。0＝不顯示 */
  farM: number;
}

export interface EnergyStats {
  ready: boolean;
  fields: number;
  turbines: number;
  triangles: number;
  pending: number;
}

export const ENERGY_SOFTWARE_GL: Readonly<EnergySettings> = { farM: 6000 };

const SOLAR_REACH = 0.6;
const CELL_M = 2000;
const SCAN_S = 0.5;
const BUILD_MS = 1.2;
/** 地形換層級後至少隔多久才重建（s） */
const REBUILD_S = 2;
const FINE_M = 900;
const REFILL_M = 60;
/** 風速（節）低於切入或高於切出時停止 */
const CUT_IN_KT = 6;
const CUT_OUT_KT = 48;
const RATED_KT = 23;
/** 機艙轉向速度（弧度／秒） */
const YAW_RATE = 0.02;
const LIGHT_REACH = 1.3;

/** 一格內的光電場；x、z 為範圍中心，r 為涵蓋半徑 */
interface FieldItem {
  fields: SolarField[];
  x: number;
  z: number;
  r: number;
  mesh: THREE.Mesh | null;
  stations: THREE.Mesh | null;
  dirty: boolean;
  builtAt: number;
}

/** 依風速決定轉速比例 0～1 */
export const spinRatio = (kt: number): number => (kt < CUT_IN_KT || kt > CUT_OUT_KT ? 0 : 0.55 + 0.45 * Math.min(1, (kt - CUT_IN_KT) / (RATED_KT - CUT_IN_KT)));

const HEAD_GLSL = /* glsl */ `
attribute vec3 aCore;
attribute vec2 aHead; // 相位、轉速比例
uniform vec2 uWind;   // 機艙方位、轉子累計角度
uniform float uPx;
vec3 tbSpin(vec3 p) { float a = aHead.x + uWind.y * aHead.y; float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
vec3 tbYaw(vec3 p) { float a = uWind.x + aHead.x * 0.02 - 0.06; float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }`;

function bodyMaterial(name: string, uniforms: Record<string, THREE.IUniform>, kind: 'tower' | 'nacelle' | 'rotor'): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.45, metalness: 0, envMapIntensity: 0.8 });
  mat.name = name;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    patchBody(s, kind);
  };
  mat.customProgramCacheKey = () => `wind-${kind}-r6r`;
  return mat;
}

/** 轉子旋轉、機艙轉向；細長部分不足約 0.7 像素時加寬，遠處不會斷續閃爍 */
function patchBody(s: { vertexShader: string }, kind: 'tower' | 'nacelle' | 'rotor'): void {
  const turn = (v: string) => (kind === 'rotor' ? `tbSpin(${v})` : v);
  const forward = kind === 'rotor' ? ` + vec3(0.0, 0.0, ${(-HUB_FORWARD_M).toFixed(2)})` : '';
  const head = kind !== 'tower';
  s.vertexShader = s.vertexShader
    .replace('#include <common>', `#include <common>\n${HEAD_GLSL}`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${head ? `objectNormal = tbYaw(${turn('objectNormal')});` : ''}`)
    .replace(
      '#include <begin_vertex>',
      /* glsl */ `
      vec3 tbOff = position - aCore;
      float tbDist = length((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz - cameraPosition);
      float tbWide = max(1.0, tbDist * uPx * 0.35 / max(length(tbOff), 0.05));
      vec3 tbP = aCore + tbOff * min(tbWide, 6.0);
      vec3 transformed = ${head ? `tbYaw(${turn('tbP')}${forward})` : 'tbP'};`
    );
}

function depthMaterial(uniforms: Record<string, THREE.IUniform>, kind: 'tower' | 'nacelle' | 'rotor'): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    patchBody(s, kind);
  };
  mat.customProgramCacheKey = () => `wind-depth-${kind}-r6r`;
  return mat;
}

const _v = new THREE.Vector2();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const KINDS = ['tower', 'nacelle', 'rotor'] as const;

export class EnergySystem {
  readonly group = new THREE.Group();
  private set: EnergySet | null = null;
  private sites: EnergySites | null = null;
  private state: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private farM = 0;
  private night = 0;
  private time = 0;
  private disposed = false;
  private items: FieldItem[] = [];
  private queue: FieldItem[] = [];
  private scanTimer = 0;
  private readonly solarFar = { value: 1 };
  private readonly solarMat = createSolarMaterial(this.solarFar);
  private readonly stationMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  private readonly uWind = { value: new THREE.Vector2(0, 0) };
  private readonly uPx = { value: 0.001 };
  private yawGoal = 0;
  private spin = 1;
  private turbineY = new Float32Array(0);
  private turbineDirty = true;
  /** [塔架、機艙、轉子][近、遠] */
  private readonly bodies: THREE.InstancedMesh[][] = [];
  private lights: GlowPoints | null = null;
  private readonly materials: THREE.Material[] = [this.solarMat, this.stationMat];
  private readonly filledAt = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly surface: (x: number, z: number) => number) {
    this.group.name = 'Energy';
    this.stationMat.name = 'SolarStation';
    this.setWind(12, 25);
    this.uWind.value.x = this.yawGoal;
  }

  apply(s: EnergySettings): void {
    this.farM = s.farM;
    this.solarFar.value = Math.max(1, s.farM * SOLAR_REACH);
    this.group.visible = s.farM > 0;
    this.scanTimer = 0;
    this.filledAt.x = Infinity;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  /** 風速（節）與風的來向（度）：轉子朝向來風 */
  setWind(kt: number, fromDeg: number): void {
    this.spin = spinRatio(kt);
    // 轉子朝 −Z（北）；繞 Y 軸轉 −fromDeg 後朝向來風
    this.yawGoal = (-fromDeg * Math.PI) / 180;
  }

  load(): void {
    if (this.state !== 'idle' || this.farM <= 0) return;
    this.state = 'loading';
    void loadEnergy().then((set) => {
      if (this.disposed) return;
      if (set) this.setData(set);
      else this.state = 'error';
    });
  }

  private setData(set: EnergySet): void {
    this.set = set;
    this.sites = new EnergySites(set);
    const cells = new Map<string, SolarField[]>();
    for (const f of set.fields) {
      const k = `${Math.floor(f.x / CELL_M)}_${Math.floor(f.z / CELL_M)}`;
      const l = cells.get(k);
      if (l) l.push(f);
      else cells.set(k, [f]);
    }
    this.items = [...cells.values()].map((fields) => {
      const box = new THREE.Box2();
      for (const f of fields) for (let i = 0; i < f.rings[0].length; i += 2) box.expandByPoint(_v.set(f.x + f.rings[0][i], f.z + f.rings[0][i + 1]));
      box.getCenter(_v);
      return { fields, x: Math.round(_v.x), z: Math.round(_v.y), r: box.getSize(_v).length() / 2 + 1, mesh: null, stations: null, dirty: false, builtAt: -1e9 };
    });
    this.turbineY = new Float32Array(set.turbines.length);
    this.createTurbines(set.turbines);
    this.state = 'ready';
    this.scanTimer = 0;
  }

  private createTurbines(list: readonly Turbine[]): void {
    const uniforms = { uWind: this.uWind, uPx: this.uPx };
    const make = { tower: createTowerGeometry, nacelle: createNacelleGeometry, rotor: createRotorGeometry };
    for (const kind of KINDS) {
      const mat = bodyMaterial(`Wind_${kind}`, uniforms, kind);
      const depth = depthMaterial(uniforms, kind);
      this.materials.push(mat, depth);
      this.bodies.push(
        [true, false].map((fine) => {
          const geo = make[kind](fine);
          geo.setAttribute('aHead', new THREE.InstancedBufferAttribute(new Float32Array(list.length * 2), 2).setUsage(THREE.DynamicDrawUsage));
          const mesh = new THREE.InstancedMesh(geo, mat, list.length);
          mesh.name = `Wind_${kind}_${fine ? 'near' : 'far'}`;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.frustumCulled = false;
          mesh.count = 0;
          mesh.visible = false;
          mesh.castShadow = fine;
          mesh.receiveShadow = fine;
          mesh.customDepthMaterial = depth;
          mesh.userData.noFarShadow = true;
          mesh.onBeforeRender = (renderer, _s2, camera) => {
            this.uPx.value = pixelAngle(renderer, camera);
          };
          this.group.add(mesh);
          return mesh;
        })
      );
    }
  }

  /** 地形換細節層級：貼地的高度要重算 */
  markDirty(r: WorldRect): void {
    for (const it of this.items) if (it.mesh && r.maxX >= it.x - it.r && r.minX <= it.x + it.r && r.maxZ >= it.z - it.r && r.minZ <= it.z + it.r) it.dirty = true;
    this.turbineDirty = true;
  }

  getStats(): EnergyStats {
    const built = this.items.filter((i) => i.mesh?.visible);
    const tris = (m: THREE.Mesh) => m.geometry.index!.count / 3;
    return {
      ready: this.state === 'ready',
      fields: built.reduce((n, i) => n + i.fields.length, 0),
      turbines: this.bodies.length ? this.bodies[0][0].count + this.bodies[0][1].count : 0,
      triangles: built.reduce((n, i) => n + tris(i.mesh!) + (i.stations?.visible ? tris(i.stations) : 0), 0) + this.bodies.reduce((n, l) => n + l.reduce((k, m) => k + m.count * tris(m), 0), 0),
      pending: this.queue.length,
    };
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

  update(cam: THREE.Vector3, time: number, dt: number): void {
    if (!this.enabled) return;
    this.time += dt;
    const w = this.uWind.value;
    const turn = Math.atan2(Math.sin(this.yawGoal - w.x), Math.cos(this.yawGoal - w.x));
    w.x += Math.max(-YAW_RATE * dt, Math.min(YAW_RATE * dt, turn));
    w.y += this.spin * dt;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
      if (this.turbineDirty) this.groundTurbines(cam);
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < BUILD_MS) this.build(this.queue.shift()!);
    if (cam.distanceTo(this.filledAt) > REFILL_M) this.fill(cam);
    if (this.lights) {
      this.lights.uniforms.uTime.value = time;
      this.lights.uniforms.uNight.value = this.night;
      this.lights.points.visible = this.night > 0;
    }
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ it: FieldItem; d: number }> = [];
    const far = this.solarFar.value;
    for (const it of this.items) {
      const d = Math.max(0, Math.hypot(cam.x - it.x, cam.z - it.z) - it.r);
      if (it.mesh) {
        it.mesh.visible = d < far;
        if (it.stations) it.stations.visible = d < far * 0.5;
        if (d > far * 1.4) this.release(it);
      }
      if (d < far && (!it.mesh || (it.dirty && this.time - it.builtAt > REBUILD_S))) want.push({ it, d });
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want.map((v) => v.it);
  }

  private release(it: FieldItem): void {
    for (const m of [it.mesh, it.stations]) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
    }
    it.mesh = null;
    it.stations = null;
  }

  private build(it: FieldItem): void {
    const { panels, stations } = buildFieldGeometry(it.fields, it.x, it.z, this.surface);
    this.release(it);
    const place = (geo: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = name;
      mesh.position.set(it.x, 0, it.z);
      mesh.userData.noFarShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    it.mesh = place(panels, this.solarMat, 'SolarField');
    // 水面為 1、路面為 1.8 以上
    it.mesh.renderOrder = 1.5;
    if (stations) {
      it.stations = place(stations, this.stationMat, 'SolarStations');
      it.stations.castShadow = true;
    }
    it.dirty = false;
    it.builtAt = this.time;
  }

  /** 塔基高度與障礙燈 */
  private groundTurbines(cam: THREE.Vector3): void {
    this.turbineDirty = false;
    const list = this.set!.turbines;
    let moved = false;
    list.forEach((t, i) => {
      if (this.turbineY[i] !== 0 && Math.hypot(cam.x - t.x, cam.z - t.z) > this.farM * LIGHT_REACH) return;
      const y = this.surface(t.x, t.z);
      if (Math.abs(y - this.turbineY[i]) < 0.05) return;
      this.turbineY[i] = y;
      moved = true;
    });
    if (!moved) return;
    this.filledAt.x = Infinity;
    if (this.lights) {
      list.forEach((t, i) => this.lights!.position.setY(i, this.turbineY[i] + TURBINE_CLASSES[t.kind].hub + 2.4));
      this.lights.position.needsUpdate = true;
      return;
    }
    // 同一風場同步閃光（航空障礙物標誌與障礙燈設置標準第 17 條）
    this.lights = createGlowPoints(
      'TurbineLights',
      list.map((t, i) => ({ x: t.x, y: this.turbineY[i] + TURBINE_CLASSES[t.kind].hub + 2.4, z: t.z, color: 0xff2a1a, size: 7, mode: 1, phase: 0, nightOnly: 1 }))
    );
    this.lights.points.visible = false;
    this.group.add(this.lights.points);
  }

  private fill(cam: THREE.Vector3): void {
    this.filledAt.copy(cam);
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    const count = [0, 0];
    this.set!.turbines.forEach((t, i) => {
      const d = Math.hypot(cam.x - t.x, cam.z - t.z, Math.max(0, cam.y - this.turbineY[i] - 90));
      if (d > this.farM) return;
      const lod = d < FINE_M ? 0 : 1;
      const n = count[lod]++;
      const spec = TURBINE_CLASSES[t.kind];
      const k = turbineScale(t.kind);
      const phase = (i * 2.399963) % (Math.PI * 2);
      const speed = ((spec.rpm * Math.PI * 2) / 60) * (0.94 + 0.12 * ((i * 0.618) % 1));
      KINDS.forEach((kind, b) => {
        const mesh = this.bodies[b][lod];
        if (kind === 'tower') _s.set(k.head, k.tower, k.head);
        else _s.setScalar(k.head);
        _m.compose(_p.set(t.x - ox, this.turbineY[i] - oy + (kind === 'tower' ? 0 : spec.hub), t.z - oz), _q, _s);
        mesh.setMatrixAt(n, _m);
        (mesh.geometry.getAttribute('aHead') as THREE.InstancedBufferAttribute).setXY(n, phase, speed);
      });
    });
    for (const l of this.bodies) {
      l.forEach((mesh, lod) => {
        mesh.count = count[lod];
        mesh.visible = count[lod] > 0;
        mesh.position.set(ox, oy, oz);
        mesh.instanceMatrix.needsUpdate = true;
        (mesh.geometry.getAttribute('aHead') as THREE.InstancedBufferAttribute).needsUpdate = true;
      });
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const it of this.items) this.release(it);
    for (const l of this.bodies) {
      for (const m of l) {
        m.geometry.dispose();
        m.dispose();
      }
    }
    this.lights?.dispose();
    for (const m of this.materials) m.dispose();
    this.group.clear();
  }
}
