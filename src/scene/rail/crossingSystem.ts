import * as THREE from 'three';
import type { WorldRect } from '../../sim/terrainData';
import { pixelAngle } from '../engine/pixelAngle';
import { nightUniforms } from '../night/nightLights';
import { lineSurface } from '../roads/lineSurface';
import type { BenchPlanner } from '../roads/roadBench';
import { RoadKind, type RoadLine } from '../roads/roadTiles';
import type { LineSurface } from '../roads/trafficPlan';
import { createAlarmMaterial, createDeckMaterial, createGearMaterial } from './crossingMaterial';
import { LAMP_X, LAMP_Y, buildDeck, createBarGeometry, createDeckGeometry, createMachineGeometry, createPostGeometry, type DeckSink } from './crossingMesh';
import { GATE_M, PORTAL_M, POST_M, spotAt, type Crossing, type Spot } from './crossingPlan';
import { FLASH_S, WARN_LIGHT_S, WARN_S, crossingState, type CrossingState, type PassWindow } from './crossingTiming';

/**
 * 平交道（第六輪補修二十七）：鋪面與停止線、警報機、遮斷機與限高門。
 * 警報與遮斷由列車時刻推得，車流（crossingFlow.ts）依同一狀態停等。鋪面逐分塊合併，設備只在近處以實例顯示，更遠處只有警報燈的光點。
 */

/** 設備的顯示距離與實例上限 */
const GEAR_M = 900;
const CAPACITY = 256;
const RELEASE_M = 700;
const SCAN_S = 0.5;
const REBUILD_S = 4;
/** 軌面與路面的高差超過此值就不是平交（坡地上資料切割的誤差，m） */
const STEP_MAX_M = 0.9;
/** 橫桿：轉軸高度、升起的角度、粗細（m） */
const PIVOT_M = 1.02;
const OPEN_RAD = 1.45;
const BAR_M = 0.09;
/** 遮斷機、警報機離路緣的距離（m）：在路肩上 */
const GATE_OUT_M = 0.65;
const POST_OUT_M = 0.72;
/** 器材箱每處一座，設在路邊的平地；地面與路面的高差超過此值時不設（m） */
const CABINET_STEP_M = 0.5;
/** 限高門：淨高低於接觸線、高於大型車（m） */
const PORTAL_H = 4.6;

/** 列車時刻的來源（TrainSystem） */
export interface TrainClock {
  readonly settled: boolean;
  readonly clock: number;
  passes(key: string, line: number, s: number, lineM: number, warn: number): PassWindow[];
}

interface Portal {
  /** 沿路的位置（Crossing 的 u） */
  u: number;
  x: number;
  y: number;
  z: number;
  /** 橫梁方向與長度 */
  ax: number;
  az: number;
  length: number;
}
interface Site {
  c: Crossing;
  /** null＝尚未取得列車時刻 */
  windows: PassWindow[] | null;
  /** 畫面上不是平交、在月台上或不顯示的範圍 */
  hidden: boolean;
  /** 各進入方向的設備高度 */
  y: Array<{ gate: [number, number]; post: number; cabinet: number | null }>;
  portals: Portal[];
  state: CrossingState;
}
interface Tile {
  key: string;
  rect: WorldRect;
  lines: readonly RoadLine[];
  skip?: (x: number, z: number) => boolean;
  bench?: BenchPlanner;
  sites: Site[];
  deck: THREE.Mesh | null;
  built: boolean;
  dirty: boolean;
  builtAt: number;
}

const rectDistance = (r: WorldRect, x: number, z: number): number => Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** 大路與電氣化鐵路相交：兩側各設一座限高門，離路口太近時不設。回傳位置與橫梁方向 */
export function portalSpots(c: Crossing, lines: readonly RoadLine[]): Array<Omit<Portal, 'y'>> {
  if (!c.wired || c.kind > RoadKind.tertiary || c.half < 2.6) return [];
  const out: Array<Omit<Portal, 'y'>> = [];
  const w = c.half + 0.55;
  for (const { dir } of c.approaches) {
    const u = dir > 0 ? c.from - PORTAL_M : c.to + PORTAL_M;
    // 前後 5 m 都要在同一段路上
    if (!spotAt(c, lines, u - dir * 5).inside || !spotAt(c, lines, u).inside) continue;
    const { x, z, dx, dz } = spotAt(c, lines, u);
    out.push({ u, x: x + dz * w, z: z - dx * w, ax: -dz, az: dx, length: w * 2 });
  }
  return out;
}

/** 路面中心右側 v 處 */
const beside = (p: Spot, v: number): [number, number] => [p.x - p.dz * v, p.z + p.dx * v];

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

export class CrossingSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly deckMat = createDeckMaterial();
  private readonly gearMat = createGearMaterial();
  private readonly uniforms = { uPx: { value: 0.001 }, uReach: { value: 0 } };
  private readonly alarmMat = createAlarmMaterial(this.uniforms);
  private readonly posts: THREE.InstancedMesh;
  private readonly machines: THREE.InstancedMesh;
  private readonly bars: THREE.InstancedMesh;
  private readonly alarms: THREE.Points;
  private reach = 0;
  private lightM = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: Tile[] = [];
  /** 設備或光點看得到的平交道 */
  private near: Site[] = [];

  constructor(
    private readonly surface: (x: number, z: number) => number,
    private readonly trains: TrainClock,
    private readonly avoid?: (x: number, z: number) => boolean
  ) {
    this.group.name = 'Crossings';
    const make = (g: THREE.BufferGeometry, name: string): THREE.InstancedMesh => {
      g.setAttribute('aOn', new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1).setUsage(THREE.DynamicDrawUsage));
      const mesh = new THREE.InstancedMesh(g, this.gearMat, CAPACITY);
      mesh.name = name;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.noFarShadow = true;
      mesh.count = 0;
      mesh.visible = false;
      this.group.add(mesh);
      return mesh;
    };
    this.posts = make(createPostGeometry(), 'CrossingPosts');
    this.machines = make(createMachineGeometry(), 'CrossingMachines');
    this.bars = make(createBarGeometry(), 'CrossingBars');
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aFace', new THREE.BufferAttribute(new Float32Array(CAPACITY * 2), 2).setUsage(THREE.DynamicDrawUsage));
    this.alarms = new THREE.Points(g, this.alarmMat);
    this.alarms.name = 'CrossingAlarms';
    this.alarms.frustumCulled = false;
    this.alarms.visible = false;
    this.alarms.renderOrder = 2.11;
    this.alarms.onBeforeRender = (renderer, _s, camera) => {
      this.uniforms.uPx.value = pixelAngle(renderer, camera);
    };
    this.group.add(this.alarms);
  }

  /** deckM：鋪面的顯示距離；lightM：夜間警報燈的顯示距離 */
  setDistance(deckM: number, lightM: number): void {
    this.reach = deckM;
    this.lightM = Math.min(3000, Math.max(GEAR_M, lightM));
    this.uniforms.uReach.value = this.lightM;
    this.group.visible = deckM > 0;
    this.scanTimer = 0;
    if (deckM <= 0) for (const t of this.tiles.values()) this.release(t);
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], crossings: readonly Crossing[], skip?: (x: number, z: number) => boolean, bench?: BenchPlanner): void {
    const sites = crossings.map((c): Site => ({ c, windows: null, hidden: true, y: [], portals: [], state: { closed: false, gate: 0 } }));
    this.tiles.set(key, { key, rect, lines, skip, bench, sites, deck: null, built: false, dirty: false, builtAt: 0 });
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    this.release(t);
    this.queue = this.queue.filter((q) => q !== t);
    this.near = this.near.filter((s) => !t.sites.includes(s));
    this.tiles.delete(key);
  }

  /** 地形換細節層級：重算高度 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) if (t.built && r.maxX >= t.rect.minX && r.minX <= t.rect.maxX && r.maxZ >= t.rect.minZ && r.minZ <= t.rect.maxZ) t.dirty = true;
  }

  getStats(): { crossings: number; closed: number; pending: number } {
    let [crossings, closed] = [0, 0];
    for (const t of this.tiles.values()) {
      for (const s of t.sites) {
        if (!t.built || s.hidden) continue;
        crossings++;
        if (s.state.closed) closed++;
      }
    }
    return { crossings, closed, pending: this.queue.length };
  }

  /** 車流查詢：分塊內第 i 處平交道是否要停車 */
  closed(key: string, i: number): boolean {
    return this.tiles.get(key)?.sites[i]?.state.closed ?? false;
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.reach <= 0) return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = SCAN_S;
      this.scan(cam);
    }
    if (budgetMs > 0 && this.queue.length) this.build(this.queue.shift()!);
    this.place(cam);
  }

  private scan(cam: THREE.Vector3): void {
    const want: Array<{ t: Tile; d: number }> = [];
    const range = Math.max(GEAR_M, nightUniforms.uNight.value > 0.001 ? this.lightM : 1000);
    this.near = [];
    for (const t of this.tiles.values()) {
      if (!t.sites.length) continue;
      const d = rectDistance(t.rect, cam.x, cam.z);
      if (d > this.reach + RELEASE_M) {
        this.release(t);
        continue;
      }
      if (d < this.reach && (!t.built || (t.dirty && this.time - t.builtAt > REBUILD_S))) want.push({ t, d });
      if (!t.built) continue;
      if (t.deck) t.deck.visible = d < this.reach;
      if (this.trains.settled) {
        for (const s of t.sites) {
          s.windows ??= s.c.tracks
            .filter((k, i) => i === 0 || k.line !== s.c.tracks[i - 1].line)
            .flatMap((k) => this.trains.passes(t.key, k.line, k.s, lengthOf(t.lines[k.line].pts), s.c.guarded ? WARN_S : WARN_LIGHT_S));
        }
      }
      for (const s of t.sites) if (!s.hidden && Math.hypot(s.c.x - cam.x, s.c.z - cam.z) < Math.max(range, this.reach)) this.near.push(s);
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want.map((w) => w.t);
  }

  /** 一個分塊的鋪面，以及設備的高度 */
  private build(t: Tile): void {
    this.release(t);
    t.built = true;
    t.dirty = false;
    t.builtAt = this.time;
    const ox = (t.rect.minX + t.rect.maxX) / 2;
    const oz = (t.rect.minZ + t.rect.maxZ) / 2;
    const sink: DeckSink = { pos: [], deck: [], index: [] };
    const surfaces = new Map<number, LineSurface>();
    const of = (id: number): LineSurface => {
      let s = surfaces.get(id);
      if (!s) surfaces.set(id, (s = lineSurface(t.lines[id], this.surface, t.bench, t.skip)));
      return s;
    };
    for (const site of t.sites) {
      const { c } = site;
      const road = (u: number, x: number, z: number): number => {
        // 路線在此處斷開時，取較接近的一條
        const r = c.roads.reduce((a, b) => (Math.abs(b.u - u) < Math.abs(a.u - u) ? b : a));
        return of(r.line).height(r.s + (u - r.u) * (r.ahead ? 1 : -1), x, z);
      };
      const rail = (i: number, along: number, x: number, z: number): number => of(c.tracks[i].line).height(c.tracks[i].s + along, x, z);
      const main = c.roads[0];
      site.hidden =
        of(main.line).hidden(main.s, c.x, c.z) ||
        (this.avoid?.(c.x, c.z) ?? false) ||
        c.tracks.some((k, i) => {
          const [x, z] = [c.x + c.dx * k.u, c.z + c.dz * k.u];
          return of(k.line).hidden(k.s, x, z) || Math.abs(rail(i, 0, x, z) - road(k.u, x, z)) > STEP_MAX_M;
        });
      if (site.hidden) continue;
      buildDeck(c, { rail, road }, ox, oz, sink);
      const ground = (p: Spot, v: number): number => this.surface(...beside(p, v));
      // 遮斷機與警報機立在路肩上：引道架高時跟著升高
      const shoulder = (p: Spot, v: number, u: number): number => road(u, ...beside(p, v));
      site.y = c.approaches.map(({ dir, gate, post }) => {
        const v = c.half * dir;
        const at = (m: number): number => (dir > 0 ? c.from : c.to) - dir * m * c.slant;
        const [foot, floor] = [shoulder(post, -v, at(POST_M)), ground(post, -v - 2.2 * dir)];
        return { gate: [shoulder(gate, v + GATE_OUT_M * dir, at(GATE_M)), shoulder(gate, -v - GATE_OUT_M * dir, at(GATE_M))], post: shoulder(post, v + POST_OUT_M * dir, at(POST_M)), cabinet: spotAt(c, t.lines, at(POST_M)).inside && Math.abs(foot - floor) < CABINET_STEP_M ? floor : null };
      });
      site.portals = portalSpots(c, t.lines).map((p) => ({ ...p, y: Math.min(road(p.u, p.x, p.z), road(p.u, p.x + p.ax * p.length, p.z + p.az * p.length)) }));
    }
    if (!sink.index.length) return;
    const mesh = new THREE.Mesh(createDeckGeometry(sink), this.deckMat);
    mesh.name = 'CrossingDeck';
    mesh.position.set(ox, 0, oz);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.userData.noFarShadow = true;
    // 疊在軌道（2）之上、車底陰影（2.05）之下
    mesh.renderOrder = 2.02;
    t.deck = mesh;
    this.group.add(mesh);
  }

  /** 每影格：警報狀態與近處的設備 */
  private place(cam: THREE.Vector3): void {
    const now = this.trains.clock;
    const [ox, oy, oz] = [Math.round(cam.x), Math.round(cam.y), Math.round(cam.z)];
    let [posts, machines, bars, alarms] = [0, 0, 0, 0];
    const phase = (now / FLASH_S) % 1 < 0.5 ? 1 : 2;
    const spot = this.alarms.geometry.getAttribute('position') as THREE.BufferAttribute;
    const face = this.alarms.geometry.getAttribute('aFace') as THREE.BufferAttribute;
    const bar = (x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, thick: number) => {
      if (bars >= CAPACITY) return;
      _x.set(dx, dy, dz);
      // 橫桿的寬面朝向道路
      _z.set(-dz, 0, dx);
      if (_z.lengthSq() < 1e-4) _z.set(1, 0, 0);
      _z.normalize();
      _y.crossVectors(_z, _x).normalize();
      _m.makeBasis(_x.multiplyScalar(length), _y.multiplyScalar(thick), _z.multiplyScalar(thick)).setPosition(x - ox, y - oy, z - oz);
      this.bars.setMatrixAt(bars++, _m);
    };
    for (const s of this.near) {
      const { c } = s;
      if (s.windows?.length) s.state = crossingState(s.windows, now);
      if (!c.guarded) continue;
      const d = Math.hypot(c.x - cam.x, (s.y[0]?.post ?? 0) - cam.y, c.z - cam.z);
      if (d > this.lightM) continue;
      const detail = d < GEAR_M;
      // 沒有列車行駛的支線只設警報機與標誌
      const gated = !!s.windows?.length;
      const angle = (1 - s.state.gate) * OPEN_RAD;
      const [ca, sa] = [Math.cos(angle), Math.sin(angle)];
      c.approaches.forEach(({ dir, gate, post }, i) => {
        const y = s.y[i];
        const [px, pz] = beside(post, (c.half + POST_OUT_M) * dir);
        const [fx, fz] = [-post.dx * dir, -post.dz * dir];
        if (s.state.closed && alarms < CAPACITY) {
          // 正面（+Z）朝來車，+X 為 Y × Z
          const side = phase === 1 ? -LAMP_X : LAMP_X;
          spot.setXYZ(alarms, px + fz * side + fx * 0.2 - ox, y.post + LAMP_Y - oy, pz - fx * side + fz * 0.2 - oz);
          face.setXY(alarms++, fx, fz);
        }
        if (!detail) return;
        if (posts < CAPACITY) {
          _m.set(fz, 0, fx, px - ox, 0, 1, 0, y.post - oy, -fx, 0, fz, pz - oz, 0, 0, 0, 1);
          this.posts.setMatrixAt(posts, _m);
          (this.posts.geometry.getAttribute('aOn').array as Float32Array)[posts++] = s.state.closed ? phase : 0;
        }
        if (!gated) return;
        // 窄路由右側一支橫跨；較寬的路兩側各一支
        const narrow = c.half < 2.6;
        const [nx, nz] = [-gate.dz, gate.dx];
        for (const side of narrow ? [1] : [1, -1]) {
          const v = (c.half + GATE_OUT_M) * dir * side;
          const [x, z] = beside(gate, v);
          const h = y.gate[side > 0 ? 0 : 1];
          if (machines < CAPACITY) {
            _m.set(nx, 0, -gate.dx, x - ox, 0, 1, 0, h - oy, nz, 0, -gate.dz, z - oz, 0, 0, 0, 1);
            this.machines.setMatrixAt(machines++, _m);
          }
          const f = -dir * side;
          const length = narrow ? c.half * 2 + 0.5 : c.half + 0.45;
          // 配重端伸出 0.6 m；橫桿在機箱外側（來車方向）
          const [bx, bz] = [x - gate.dx * dir * 0.3, z - gate.dz * dir * 0.3];
          bar(bx - nx * f * ca * 0.6, h + PIVOT_M - sa * 0.6, bz - nz * f * ca * 0.6, nx * f * ca, sa, nz * f * ca, length + 0.6, BAR_M);
        }
        if (y.cabinet !== null && s.y.findIndex((q) => q.cabinet !== null) === i && machines < CAPACITY) {
          const [x, z] = beside(post, -(c.half + 2.2) * dir);
          _m.set(nx * 2.4, 0, -gate.dx * 1.7, x - ox, 0, 1.35, 0, y.cabinet - oy, nz * 2.4, 0, -gate.dz * 1.7, z - oz, 0, 0, 0, 1);
          this.machines.setMatrixAt(machines++, _m);
        }
      });
      if (!detail) continue;
      for (const p of s.portals) {
        const [ex, ez] = [p.x + p.ax * p.length, p.z + p.az * p.length];
        bar(p.x, p.y - 0.2, p.z, 0, 1, 0, PORTAL_H + 0.45, 0.18);
        bar(ex, p.y - 0.2, ez, 0, 1, 0, PORTAL_H + 0.45, 0.18);
        bar(p.x, p.y + PORTAL_H + 0.12, p.z, p.ax, 0, p.az, p.length, 0.2);
      }
    }
    for (const [mesh, n] of [[this.posts, posts], [this.machines, machines], [this.bars, bars]] as const) {
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) continue;
      mesh.position.set(ox, oy, oz);
      mesh.updateMatrixWorld();
      for (const a of [mesh.instanceMatrix, mesh.geometry.getAttribute('aOn') as THREE.InstancedBufferAttribute]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.alarms.visible = alarms > 0;
    if (alarms) {
      this.alarms.position.set(ox, oy, oz);
      this.alarms.updateMatrixWorld();
      this.alarms.geometry.setDrawRange(0, alarms);
      for (const a of [spot, face]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, alarms * a.itemSize);
        a.needsUpdate = true;
      }
    }
  }

  private release(t: Tile): void {
    t.built = false;
    for (const s of t.sites) {
      s.hidden = true;
      s.state = { closed: false, gate: 0 };
    }
    if (!t.deck) return;
    this.group.remove(t.deck);
    t.deck.geometry.dispose();
    t.deck = null;
  }

  dispose(): void {
    for (const k of [...this.tiles.keys()]) this.removeTile(k);
    for (const m of [this.posts, this.machines, this.bars]) {
      m.geometry.dispose();
      m.dispose();
    }
    this.alarms.geometry.dispose();
    this.deckMat.dispose();
    this.gearMat.dispose();
    this.alarmMat.dispose();
  }
}
