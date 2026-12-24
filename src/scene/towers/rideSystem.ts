import * as THREE from 'three';
import type { YardSink } from '../harbor/yardMesh';
import { createGlowPoints, type GlowPoint, type GlowPoints } from '../port/glowPoints';
import { createWireMaterial, type PowerUniforms } from '../power/powerMaterials';
import { WIRE_STRIDE } from '../power/powerLines';
import { createWireStrip } from '../power/towerMesh';
import { pixelAngle } from '../engine/pixelAngle';
import { TRAIN, coasterCar, gondolaCabin, jigCabin, wheelCabin, wheelRotor, wheelSpokes } from './rideMesh';
import { CoasterLine, CRUISE_MPS, RopeLine, Timetable, cabinSpeed, sagOf, type PathPoint } from './ropeway';
import { TowerKind, guyAnchors, type TowerItem, type TowerSet, type Wheel } from './towerData';
import { createTowerDepthMaterial, createTowerMaterial, rideTime } from './towerMaterial';
import { GUY_LEVELS } from './towerMesh';

/**
 * 會動的遊樂設施與鋼索（第六輪補修三十一）：纜車車廂、雲霄飛車列車、摩天輪轉盤，以及拉索塔與纜車的鋼索。
 * 車廂與列車為實例化網格，靠近時才更新位置；速度、班距與停留時間為遊戲設定。
 */

/** 車廂與列車的顯示距離、鋼索的顯示距離（m） */
const CABIN_M = 3200;
const TRAIN_M = 2400;
const WIRE_M = 2600;
/** 相機移動超過此距離才重新整理鋼索（m） */
const REFILL_M = 200;
/** 循環式纜車的車廂間距（s） */
const HEADWAY_S = 10;
const JIG_DWELL_S = 35;
/** 摩天輪輪緣的線速度（m/s） */
const WHEEL_MPS = 0.28;
const ROPE_D = 0.055;
const GUY_D = 0.035;

/** 車廂的塗裝：鮮明的單色，輪流使用 */
const CABIN_COLORS = [0xc0281e, 0xe09a1a, 0x1f5fa8, 0x2f8a4a, 0xd9d9d2, 0x7a3a94, 0xd8602a, 0x2a9aa6].map((c) => new THREE.Color(c));

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _p: PathPoint = { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0 };

export function sinkGeometry(s: YardSink): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(s.info, 4));
  g.setAttribute('aDim', new THREE.Float32BufferAttribute(s.dim, 2));
  g.setIndex([...s.index, ...s.fine]);
  return g;
}

interface WireSet {
  x: number;
  z: number;
  /** 範圍半徑（m） */
  r: number;
  /** 每條 WIRE_STRIDE 個數，世界座標 */
  data: number[];
}

/** 纜車與拉索塔的鋼索；每條路線、每座塔各一組 */
export function wireSets(set: TowerSet): WireSet[] {
  const out: WireSet[] = [];
  const close = (data: number[]): void => {
    const xs = data.filter((_, i) => i % WIRE_STRIDE === 0 || i % WIRE_STRIDE === 3);
    const zs = data.filter((_, i) => i % WIRE_STRIDE === 2 || i % WIRE_STRIDE === 5);
    const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
    const [x, z] = [mid(xs), mid(zs)];
    out.push({ x, z, r: Math.hypot(Math.max(...xs) - x, Math.max(...zs) - z), data });
  };
  for (const rope of set.ropes) {
    const line = new RopeLine(rope);
    // 每四個跨距一組，長路線才不會整條一起畫
    for (let i0 = 0; i0 < rope.nodes.length - 1; i0 += 4) {
      const data: number[] = [];
      for (let i = i0; i < Math.min(i0 + 4, rope.nodes.length - 1); i++) for (const e of [-1, 1]) data.push(...line.hang(i, e), ...line.hang(i + 1, e), sagOf(rope.nodes[i], rope.nodes[i + 1]), rope.jig ? ROPE_D * 1.4 : ROPE_D);
      close(data);
    }
  }
  for (const it of set.items) {
    if (it.kind !== TowerKind.guyed) continue;
    close(guyAnchors(it).flatMap(([x, y, z]) => GUY_LEVELS.flatMap((t) => [it.x, it.y + it.h * t, it.z, x, y + 0.6, z, it.h * 0.004, GUY_D])));
  }
  return out;
}

/** 一組會移動的實例；離開顯示距離時不更新 */
interface Mover {
  x: number;
  z: number;
  r: number;
  reach: number;
  mesh: THREE.InstancedMesh;
  move: (t: number, mesh: THREE.InstancedMesh) => void;
}

interface Turning {
  wheel: Wheel;
  group: THREE.Group;
  rotor: THREE.Group;
  cabins: THREE.InstancedMesh;
  lights: GlowPoints;
}

export class RideSystem {
  readonly group = new THREE.Group();
  private readonly mat = createTowerMaterial();
  private readonly depthMat = createTowerDepthMaterial();
  private readonly uniforms: PowerUniforms = { uPx: { value: 0.001 }, uReach: { value: new THREE.Vector2(WIRE_M, WIRE_M) } };
  private readonly wireMat = createWireMaterial(this.uniforms);
  private readonly geometries: THREE.BufferGeometry[] = [];
  private set: TowerSet | null = null;
  private wires: { sets: WireSet[]; mesh: THREE.Mesh; at: THREE.Vector3 } | null = null;
  private movers: Mover[] = [];
  private wheels: Turning[] = [];
  private farM = 0;
  private night = 0;

  constructor() {
    this.group.name = 'Rides';
  }

  apply(farM: number): void {
    this.farM = farM;
    this.group.visible = farM > 0;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.night = mode === 'day' ? 0 : 1;
  }

  setRoutes(set: TowerSet): void {
    this.set = set;
  }

  getStats(): { cabins: number; moving: number; wires: number } {
    return {
      cabins: this.movers.reduce((n, m) => n + m.mesh.count, 0) + this.wheels.reduce((n, w) => n + w.cabins.count, 0),
      moving: this.movers.filter((m) => m.mesh.visible).length + this.wheels.filter((w) => w.group.visible).length,
      wires: this.wires ? (this.wires.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount : 0,
    };
  }

  private instanced(sink: YardSink, count: number, name: string, color: (i: number) => THREE.Color): THREE.InstancedMesh {
    const geo = sinkGeometry(sink);
    this.geometries.push(geo);
    const mesh = new THREE.InstancedMesh(geo, this.mat, count);
    mesh.name = name;
    mesh.customDepthMaterial = this.depthMat;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 位置每影格更新，由距離決定是否顯示
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) mesh.setColorAt(i, color(i));
    return mesh;
  }

  private build(set: TowerSet): void {
    for (const [n, rope] of set.ropes.entries()) this.movers.push(rope.jig ? this.jig(new RopeLine(rope), n) : this.gondola(new RopeLine(rope), n));
    for (const it of set.items) if (it.coaster) this.movers.push(this.train(it));
    for (const m of this.movers) {
      m.mesh.position.set(m.x, 0, m.z);
      this.group.add(m.mesh);
    }
    for (const w of set.wheels) this.wheels.push(this.wheel(w));
    const sets = wireSets(set);
    const count = sets.reduce((n, s) => n + s.data.length / WIRE_STRIDE, 0);
    if (!count) return;
    const geo = createWireStrip(12);
    this.geometries.push(geo);
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(count * WIRE_STRIDE), WIRE_STRIDE).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
    geo.setAttribute('aTo', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
    geo.setAttribute('aWire', new THREE.InterleavedBufferAttribute(buffer, 2, 6));
    const mesh = this.wireMesh(geo, 'RideWires');
    this.group.add(mesh);
    this.wires = { sets, mesh, at: new THREE.Vector3(Infinity, 0, 0) };
  }

  private wireMesh(geo: THREE.BufferGeometry, name: string): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, this.wireMat);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.onBeforeRender = (renderer, _s, camera) => {
      this.uniforms.uPx.value = pixelAngle(renderer, camera);
    };
    return mesh;
  }

  /** 循環式：車廂以固定的時間間隔繞行，站內放慢 */
  private gondola(line: RopeLine, seed: number): Mover {
    const { nodes } = line.rope;
    const time = new Timetable(line.loop, cabinSpeed(line));
    const n = Math.max(2, Math.round(time.duration / HEADWAY_S));
    const [x, z] = [(nodes[0].x + nodes[nodes.length - 1].x) / 2, (nodes[0].z + nodes[nodes.length - 1].z) / 2];
    const r = Math.max(...nodes.map((p) => Math.hypot(p.x - x, p.z - z)));
    const mesh = this.instanced(gondolaCabin(), n, 'RideGondolas', (i) => CABIN_COLORS[(i * 3 + seed) % 4]);
    return { x, z, r, reach: CABIN_M, mesh, move: (t, m) => {
      for (let i = 0; i < n; i++) m.setMatrixAt(i, this.hang(line.point(time.where(t + (i * time.duration) / n), _p), x, z));
    } };
  }

  /** 兩車連動：一輛上行時另一輛下行，兩端停留 */
  private jig(line: RopeLine, seed: number): Mover {
    const { nodes } = line.rope;
    const L = line.length;
    const time = new Timetable(L, (s) => 0.4 + (CRUISE_MPS - 0.4) * Math.min(1, Math.min(s, L - s) / 14));
    const half = time.duration + JIG_DWELL_S;
    const [x, z] = [(nodes[0].x + nodes[nodes.length - 1].x) / 2, (nodes[0].z + nodes[nodes.length - 1].z) / 2];
    const mesh = this.instanced(jigCabin(), 2, 'RideCableCars', (i) => CABIN_COLORS[(i * 2 + seed) % CABIN_COLORS.length]);
    const TURN = line.loop / 2 - L;
    return { x, z, r: L / 2, reach: CABIN_M, mesh, move: (t, m) => {
      const u = t % (half * 2);
      const run = (v: number) => time.where(Math.min(time.duration * 0.99999, v));
      const s = u < half ? run(u) : L - run(u - half);
      // 兩輛各佔一側：右側位置為 s、左側為 L−s
      m.setMatrixAt(0, this.hang(line.point(Math.min(L - 0.01, s), _p), x, z));
      m.setMatrixAt(1, this.hang(line.point(L + TURN + Math.min(L - 0.01, s), _p), x, z));
    } };
  }

  /** 吊掛的車廂：只隨方向轉動，保持直立 */
  private hang(p: PathPoint, ox: number, oz: number): THREE.Matrix4 {
    const l = Math.hypot(p.dx, p.dz) || 1;
    _x.set(p.dx / l, 0, p.dz / l);
    _y.set(0, 1, 0);
    _z.set(-p.dz / l, 0, p.dx / l);
    return _m.makeBasis(_x, _y, _z).setPosition(p.x - ox, p.y, p.z - oz);
  }

  private train(it: TowerItem): Mover {
    const line = new CoasterLine(it.coaster!);
    const time = line.timetable();
    const mesh = this.instanced(coasterCar(), TRAIN.cars, 'RideCoaster', () => CABIN_COLORS[Math.floor(it.seed * 97) % CABIN_COLORS.length]);
    return { x: it.x, z: it.z, r: Math.hypot(it.w, it.d) / 2, reach: TRAIN_M, mesh, move: (t, m) => {
      const s = time.where(t + it.seed * 90);
      for (let i = 0; i < TRAIN.cars; i++) {
        const q = line.frame(s - (i + 0.5) * TRAIN.pitch);
        _x.set(...q.t).normalize();
        _y.set(...q.up);
        _z.crossVectors(_x, _y).normalize();
        _y.crossVectors(_z, _x);
        m.setMatrixAt(i, _m.makeBasis(_x, _y, _z).setPosition(q.x - it.x, q.y, q.z - it.z));
      }
    } };
  }

  private wheel(w: Wheel): Turning {
    const group = new THREE.Group();
    group.name = 'RideWheel';
    group.position.set(w.x, w.hub, w.z);
    group.rotation.y = -w.a;
    const rotor = new THREE.Group();
    const geo = sinkGeometry(wheelRotor(w));
    this.geometries.push(geo);
    const rim = new THREE.Mesh(geo, this.mat);
    rim.customDepthMaterial = this.depthMat;
    rim.castShadow = true;
    rim.receiveShadow = true;
    const spokes = wheelSpokes(w);
    const strip = createWireStrip(1);
    this.geometries.push(strip);
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(spokes.flatMap(([a, b]) => [...a, ...b, 0, 0.09])), WIRE_STRIDE);
    strip.setAttribute('aFrom', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
    strip.setAttribute('aTo', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
    strip.setAttribute('aWire', new THREE.InterleavedBufferAttribute(buffer, 2, 6));
    strip.instanceCount = spokes.length;
    // 夜間的燈點：沿輪緣與輻條
    const pts: GlowPoint[] = [];
    const n = w.n * 2;
    for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2;
      const color = new THREE.Color().setHSL(k / n, 0.75, 0.6).getHex();
      for (const u of k % 4 ? [1] : [1, 0.72, 0.46]) pts.push({ x: Math.cos(t) * w.r * u, y: Math.sin(t) * w.r * u, z: 0, color, size: 2.6 * u, mode: 0, phase: 0, nightOnly: 1 });
    }
    const lights = createGlowPoints('RideWheelLights', pts);
    rotor.add(rim, this.wireMesh(strip, 'RideSpokes'), lights.points);
    const cabins = this.instanced(wheelCabin(), w.n, 'RideWheelCabins', (i) => CABIN_COLORS[(i * 5 + w.style) % CABIN_COLORS.length]);
    group.add(rotor, cabins);
    this.group.add(group);
    return { wheel: w, group, rotor, cabins, lights };
  }

  private turn(w: Turning, t: number): void {
    const a = (t * WHEEL_MPS) / w.wheel.r;
    w.rotor.rotation.z = a;
    for (let k = 0; k < w.wheel.n; k++) {
      const u = a + (k / w.wheel.n) * Math.PI * 2;
      w.cabins.setMatrixAt(k, _m.makeTranslation(Math.cos(u) * w.wheel.r, Math.sin(u) * w.wheel.r, 0));
    }
    w.cabins.instanceMatrix.needsUpdate = true;
    w.lights.uniforms.uNight.value = this.night;
    w.lights.points.visible = this.night > 0;
  }

  /** 只放入附近的鋼索；座標相對於相機附近的原點，單精度才足夠 */
  private refill(cam: THREE.Vector3): void {
    const w = this.wires!;
    if (Math.abs(cam.x - w.at.x) < REFILL_M && Math.abs(cam.z - w.at.z) < REFILL_M) return;
    const [ox, oz] = [Math.round(cam.x), Math.round(cam.z)];
    w.at.set(cam.x, 0, cam.z);
    const geo = w.mesh.geometry as THREE.InstancedBufferGeometry;
    const { data } = geo.getAttribute('aFrom') as THREE.InterleavedBufferAttribute;
    let n = 0;
    for (const s of w.sets) {
      if (Math.hypot(s.x - cam.x, s.z - cam.z) - s.r > WIRE_M + REFILL_M) continue;
      for (let k = 0; k < s.data.length; k += WIRE_STRIDE, n++) for (let j = 0; j < WIRE_STRIDE; j++) data.array[n * WIRE_STRIDE + j] = s.data[k + j] - (j === 0 || j === 3 ? ox : j === 2 || j === 5 ? oz : 0);
    }
    geo.instanceCount = n;
    w.mesh.position.set(ox, 0, oz);
    w.mesh.visible = n > 0;
    data.clearUpdateRanges();
    data.addUpdateRange(0, n * WIRE_STRIDE);
    data.needsUpdate = true;
  }

  update(cam: THREE.Vector3, t: number): void {
    if (this.farM <= 0 || !this.set) return;
    if (!this.movers.length && !this.wheels.length) this.build(this.set);
    rideTime.value = t % 3600;
    if (this.wires) this.refill(cam);
    for (const m of this.movers) {
      m.mesh.visible = Math.hypot(m.x - cam.x, m.z - cam.z) - m.r < Math.min(m.reach, this.farM);
      if (!m.mesh.visible) continue;
      m.move(t, m.mesh);
      m.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const w of this.wheels) {
      w.group.visible = Math.hypot(w.wheel.x - cam.x, w.wheel.z - cam.z) < this.farM;
      if (w.group.visible) this.turn(w, t);
    }
  }

  dispose(): void {
    for (const m of this.movers) m.mesh.dispose();
    for (const w of this.wheels) {
      w.cabins.dispose();
      w.lights.dispose();
    }
    for (const g of this.geometries) g.dispose();
    this.movers = [];
    this.wheels = [];
    this.wires = null;
    this.group.clear();
    this.mat.dispose();
    this.depthMat.dispose();
    this.wireMat.dispose();
  }
}
