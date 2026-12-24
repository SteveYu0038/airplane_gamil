import * as THREE from 'three';
import { isInAnyRunwayCorridor, type WorldRect } from '../../sim/terrainData';
import { FOG_EXTINCTION_GLSL, fogAP } from '../atmosphere/aerialFog';
import { nightUniforms } from '../night/nightLights';
import { deckProfile, lineDistances } from './bridgeMesh';
import type { BenchPlanner } from './roadBench';
import { TRIMS } from './roadJunctions';
import { hasLamps, isLaneKind, lampHeight, type DarkGrid } from './roadLight';
import { LAMP_STRIDE, RoadMask, createLampSink, lampArm, placeLamps, type LampSink } from './roadLamps';
import { RoadKind, type RoadLine } from './roadTiles';

/**
 * 路燈（第六輪補修十）：每個 10 km 道路分塊分成 4×4 格，靠近才計算各盞燈的位置。
 * - 白天只需要近處的燈桿（單一 InstancedMesh，相機移動一段距離後重填）。
 * - 夜間每格一組光點，隨霧與距離減弱；更遠處由路面著色器畫成連續的光帶（roadSystem.ts）。
 */

const CELLS = 4;
/** 燈桿顯示距離（m）；更遠時不到半個像素寬 */
export const POLES_M = 800;
const POLE_CAPACITY = 3000;
/** 相機移動超過這個距離才重填燈桿（m） */
const REFILL_M = 40;
/** 巷道路燈光點的顯示距離上限（m） */
export const LANE_LAMPS_M = 2500;
const RELEASE_MARGIN_M = 900;
const REBUILD_MIN_INTERVAL_S = 4;

/** 偏暖（高壓鈉燈）與偏白（LED）的光色，路面光斑與光點共用 */
export const LAMP_WARM_GLSL = 'vec3(1.0, 0.66, 0.36)';
export const LAMP_WHITE_GLSL = 'vec3(1.0, 0.87, 0.70)';

interface Cell {
  rect: WorldRect;
  /** LAMP_STRIDE 欄；前 main 盞為國道～鄉道，其後為巷道 */
  lamps: Float32Array | null;
  main: number;
  points: THREE.Points | null;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  key: string;
  rect: WorldRect;
  lines: readonly RoadLine[];
  trims: Uint8Array;
  dark: DarkGrid;
  skip?: (x: number, z: number) => boolean;
  bench?: BenchPlanner;
  cells: Cell[];
}
interface Job {
  tile: Tile;
  cell: Cell;
  /** 先把所有道路畫進遮罩，再放燈 */
  phase: 'mask' | 'place';
  next: number;
  /** 經過這一格的道路 */
  near: number[];
  sink: LampSink;
}

const rectDistance = (r: WorldRect, x: number, z: number): number =>
  Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

/**
 * 燈桿：高 1 m 的單位模型（實際高度由實例矩陣的 y 縮放決定），燈臂沿 +Z 伸出 1 m。
 * aCore 為該頂點所屬桿件的中心線位置，著色器由此把遠處的桿件撐到最小可見寬度。
 */
export function createPoleGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const core: number[] = [];
  const shade: number[] = [];
  const index: number[] = [];
  /** 沿中心線的多邊形管：每個環 [中心 x, y, z, 半徑 a, 半徑 b]，u、v 為環平面的兩個方向 */
  const tube = (rings: number[][], sides: number, u: number[], v: number[], tone: number, cap: boolean) => {
    const base = pos.length / 3;
    rings.forEach(([x, y, z, a, b]) => {
      for (let i = 0; i < sides; i++) {
        const t = ((i + 0.5) / sides) * Math.PI * 2;
        const [c, s] = [Math.cos(t) * a, Math.sin(t) * b];
        pos.push(x + u[0] * c + v[0] * s, y + u[1] * c + v[1] * s, z + u[2] * c + v[2] * s);
        core.push(x, y, z);
        shade.push(tone);
      }
    });
    for (let r = 0; r + 1 < rings.length; r++) {
      for (let i = 0; i < sides; i++) {
        const [p, q] = [base + r * sides + i, base + r * sides + ((i + 1) % sides)];
        index.push(p, p + sides, q, q, p + sides, q + sides);
      }
    }
    if (!cap) return;
    for (const [r, flip] of [[0, false], [rings.length - 1, true]] as const) {
      const f = base + r * sides;
      for (let i = 1; i + 1 < sides; i++) index.push(f, flip ? f + i + 1 : f + i, flip ? f + i : f + i + 1);
    }
  };
  // 基座與桿身（x–z 平面的環，由下往上）
  tube([[0, 0, 0, 0.17, 0.17], [0, 0.055, 0, 0.17, 0.17], [0, 0.06, 0, 0.1, 0.1], [0, 0.985, 0, 0.05, 0.05]], 6, [0, 0, 1], [1, 0, 0], 1, false);
  // 燈臂（x–y 平面的環，由桿頂往路面，略微上揚）；y 方向會隨燈高放大，因此半徑較小
  tube([[0, 0.965, 0, 0.035, 0.005], [0, 1, 0.78, 0.028, 0.004]], 4, [1, 0, 0], [0, 1, 0], 1, false);
  // 燈具：扁平的燈殼
  tube([[0, 0.999, 0.66, 0.12, 0.008], [0, 1.001, 1.12, 0.17, 0.007], [0, 1.002, 1.3, 0.08, 0.004]], 4, [1, 0, 0], [0, 1, 0], 0.8, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCore', new THREE.Float32BufferAttribute(core, 3));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const _size = new THREE.Vector2();
/** 一個像素對應的張角（弧度） */
function pixelAngle(renderer: THREE.WebGLRenderer, camera: THREE.Camera): number {
  const target = renderer.getRenderTarget();
  const h = target ? target.height : renderer.getDrawingBufferSize(_size).y;
  return 2 / ((camera as THREE.PerspectiveCamera).projectionMatrix.elements[5] * Math.max(1, h));
}

function createPoleMaterial(uPx: { value: number }): THREE.MeshStandardMaterial {
  // 熱浸鍍鋅鋼的灰色
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a9d9e, roughness: 0.62, metalness: 0.25, envMapIntensity: 0.6 });
  mat.name = 'RoadLampPole';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uPx = uPx;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCore;\nattribute float aShade;\nuniform float uPx;\nvarying float vShade;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShade = aShade;
        {
          float dist = length((modelMatrix * instanceMatrix * vec4(0.0, 0.5, 0.0, 1.0)).xyz - cameraPosition);
          // 遠處維持約 0.8 像素寬，不會忽隱忽現；接近顯示距離時收細到消失
          float k = max(1.0, dist * uPx * 0.4 / 0.06) * (1.0 - smoothstep(${(POLES_M * 0.75).toFixed(1)}, ${POLES_M.toFixed(1)}, dist));
          transformed = aCore + (transformed - aCore) * vec3(k, min(k, 2.5), k);
        }`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;');
  };
  mat.customProgramCacheKey = () => 'road-lamp-pole-r6k';
  return mat;
}

/** 夜間光點：加法混合，隨霧減弱（霧色不加在光點上，否則遠處會變成發亮的方塊） */
function createGlowMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      attribute vec2 aLamp; // 光色（0 暖、1 白）、是否為巷道
      uniform float uPx;
      uniform float uNight;
      uniform float uLampM;
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      void main() {
        vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 ray = world - cameraPosition;
        float dist = max(length(ray), 1.0);
        float reach = mix(uLampM, min(uLampM, ${LANE_LAMPS_M.toFixed(1)}), aLamp.y);
        // 光暈直徑約 1.5 m；遠處固定為數個像素，亮度隨距離遞減（比平方反比緩和，補償人眼對暗處的適應）
        float ideal = mix(1.5, 1.1, aLamp.y) / (dist * uPx);
        float px = clamp(ideal, 3.2, 40.0);
        // 燈具向下照，由上方看不到發光面，只看到燈罩邊緣的散射
        float above = smoothstep(0.15, 0.75, -ray.y / dist);
        float power = pow(min(1.0, ideal / px), 0.85) * mix(1.0, 0.45, above) * mix(1.0, 0.7, aLamp.y);
        power *= 1.0 - smoothstep(reach * 0.7, reach, dist);
        vGlow = mix(${LAMP_WARM_GLSL}, ${LAMP_WHITE_GLSL}, aLamp.x) * power * uNight * fogExtinction(world, -mvPosition.z);
        gl_PointSize = power > 0.0 ? px : 0.0;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = 1.0 - smoothstep(0.0, 1.0, r);
        // 亮核心與柔和光暈
        gl_FragColor = vec4(vGlow * (a * a * 0.8 + (1.0 - smoothstep(0.1, 0.5, r)) * 5.0), 1.0);
      }`,
  });
  mat.name = 'RoadLampGlow';
  return mat;
}

const _m = new THREE.Matrix4();

export class RoadLampSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly uPx = { value: 0.001 };
  private readonly uLampM = { value: 0 };
  private readonly poleMat = createPoleMaterial(this.uPx);
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly poles: THREE.InstancedMesh;
  private lampsM = 0;
  private job: Job | null = null;
  private readonly mask = new RoadMask();
  private queue: Array<{ tile: Tile; cell: Cell }> = [];
  private time = 0;
  private scanTimer = 0;
  private readonly filledAt = new THREE.Vector3(Infinity, 0, 0);
  private refill = true;

  constructor(private readonly surface: (x: number, z: number) => number) {
    this.group.name = 'RoadLamps';
    this.glowMat = createGlowMaterial({ ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, uPx: this.uPx, uLampM: this.uLampM, uNight: nightUniforms.uNight });
    this.poles = new THREE.InstancedMesh(createPoleGeometry(), this.poleMat, POLE_CAPACITY);
    this.poles.name = 'RoadLampPoles';
    this.poles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.poles.frustumCulled = false;
    this.poles.receiveShadow = false;
    this.poles.count = 0;
    this.poles.visible = false;
    this.poles.onBeforeRender = (renderer, _s, camera) => {
      this.uPx.value = pixelAngle(renderer, camera);
    };
    this.group.add(this.poles);
  }

  setDistance(m: number): void {
    this.lampsM = m;
    this.uLampM.value = m;
    this.group.visible = m > 0;
    this.scanTimer = 0;
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], trims: Uint8Array, dark: DarkGrid, skip?: (x: number, z: number) => boolean, bench?: BenchPlanner): void {
    const sx = (rect.maxX - rect.minX) / CELLS;
    const sz = (rect.maxZ - rect.minZ) / CELLS;
    const cells: Cell[] = Array.from({ length: CELLS * CELLS }, (_, n) => {
      const minX = rect.minX + (n % CELLS) * sx;
      const minZ = rect.minZ + Math.floor(n / CELLS) * sz;
      return { rect: { minX, maxX: minX + sx, minZ, maxZ: minZ + sz }, lamps: null, main: 0, points: null, dirty: false, builtAt: -1e9 };
    });
    this.tiles.set(key, { key, rect, lines, trims, dark, skip, bench, cells });
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    for (const c of t.cells) this.release(c);
    if (this.job?.tile === t) this.job = null;
    this.queue = this.queue.filter((q) => q.tile !== t);
    this.tiles.delete(key);
  }

  /** 地形換細節層級：燈桿底部的高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) {
      for (const c of t.cells) {
        if (r.maxX < c.rect.minX || r.minX > c.rect.maxX || r.maxZ < c.rect.minZ || r.minZ > c.rect.maxZ) continue;
        if (c.lamps) c.dirty = true;
      }
    }
  }

  getStats(): { lamps: number; poles: number; pending: number } {
    let lamps = 0;
    for (const t of this.tiles.values()) for (const c of t.cells) lamps += (c.lamps?.length ?? 0) / LAMP_STRIDE;
    return { lamps, poles: this.poles.count, pending: this.queue.length + (this.job ? 1 : 0) };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.lampsM <= 0) return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = 0.5;
      this.scan(cam);
    }
    if (budgetMs > 0) this.build(budgetMs);
    if (this.refill || Math.hypot(cam.x - this.filledAt.x, cam.z - this.filledAt.z) > REFILL_M) this.fillPoles(cam);
  }

  private scan(cam: THREE.Vector3): void {
    const night = nightUniforms.uNight.value > 0.001;
    const want: Array<{ tile: Tile; cell: Cell; d: number }> = [];
    // 白天只需要近處的燈桿；相機高於顯示距離時連燈桿都不必算
    const reach = night ? this.lampsM : Math.min(this.lampsM, POLES_M + REFILL_M);
    for (const tile of this.tiles.values()) {
      for (const cell of tile.cells) {
        const d = Math.hypot(rectDistance(cell.rect, cam.x, cam.z), Math.max(0, cam.y - 1500));
        if (d > Math.max(reach, cell.lamps ? POLES_M * 2 : 0) + (cell.lamps ? RELEASE_MARGIN_M : 0)) {
          this.release(cell);
          continue;
        }
        if (cell.lamps) this.showPoints(cell, night && d < this.lampsM);
        if (this.job?.cell === cell || d > reach) continue;
        if (!cell.lamps || (cell.dirty && this.time - cell.builtAt > REBUILD_MIN_INTERVAL_S)) want.push({ tile, cell, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  private build(budgetMs: number): void {
    const t0 = performance.now();
    while (performance.now() - t0 < budgetMs) {
      if (!this.job) {
        const q = this.queue.shift();
        if (!q) return;
        this.mask.reset(q.cell.rect);
        this.job = { ...q, phase: 'mask', next: 0, near: [], sink: createLampSink() };
      }
      if (this.step(this.job, t0, budgetMs)) {
        this.finish(this.job);
        this.job = null;
      }
    }
  }

  /** 處理一部分；全部完成回傳 true */
  private step(job: Job, t0: number, budgetMs: number): boolean {
    const { mask } = this;
    const { tile, near } = job;
    if (job.phase === 'mask') {
      while (job.next < tile.lines.length) {
        const id = job.next++;
        const ln = tile.lines[id];
        // 道路與鐵路；水面不擋（橋上的燈在水面上方）
        const hit = ln.kind <= RoadKind.lightRail && this.touches(ln, mask);
        if (hit) {
          mask.paint(ln, id);
          if (hasLamps(ln.kind)) near.push(id);
        }
        if ((hit || (job.next & 63) === 0) && performance.now() - t0 > budgetMs) return false;
      }
      job.phase = 'place';
      job.next = 0;
    }
    const ctx = {
      rect: job.cell.rect,
      dark: tile.dark,
      mask,
      surface: this.surface,
      skip: (x: number, z: number, h: number) => (tile.skip?.(x, z) ?? false) || isInAnyRunwayCorridor(x, z, h),
    };
    // 機場外環與聯外道路可以在場站範圍內，只檢查跑道淨空
    const onField = { ...ctx, skip: (x: number, z: number, h: number) => isInAnyRunwayCorridor(x, z, h) };
    while (job.next < near.length) {
      const id = near[job.next++];
      const ln = tile.lines[id];
      const o = id * TRIMS;
      const bench = tile.bench?.of(ln);
      const deck = ln.bridge ? deckProfile(ln, this.surface, lineDistances(ln.pts)) : bench ? (s: number) => (bench.inTunnel(s) ? null : bench.level(s)) : undefined;
      placeLamps(job.sink, ln, id, ln.airfield ? onField : ctx, tile.trims[o + 1], tile.trims[o + 4], deck);
      if (performance.now() - t0 > budgetMs) return false;
    }
    return true;
  }

  private touches(ln: RoadLine, mask: RoadMask): boolean {
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < ln.pts.length; i += 2) {
      x0 = Math.min(x0, ln.pts[i]);
      x1 = Math.max(x1, ln.pts[i]);
      z0 = Math.min(z0, ln.pts[i + 1]);
      z1 = Math.max(z1, ln.pts[i + 1]);
    }
    return !mask.outside(x0, z0, x1, z1);
  }

  private finish({ cell, sink }: Job): void {
    const shown = cell.points?.visible ?? false;
    this.release(cell);
    cell.dirty = false;
    cell.builtAt = this.time;
    cell.lamps = new Float32Array(sink.main.length + sink.lane.length);
    cell.lamps.set(sink.main);
    cell.lamps.set(sink.lane, sink.main.length);
    cell.main = sink.main.length / LAMP_STRIDE;
    this.refill = true;
    this.scanTimer = 0;
    // 地形換細節層級的重建：同一影格換上新的光點，不閃爍
    if (shown) this.showPoints(cell, true);
  }

  /** 夜間光點在需要時才建立；白天隱藏 */
  private showPoints(cell: Cell, show: boolean): void {
    if (cell.points) cell.points.visible = show;
    if (cell.points || !show || !cell.lamps!.length) return;
    const l = cell.lamps!;
    const n = l.length / LAMP_STRIDE;
    const ox = (cell.rect.minX + cell.rect.maxX) / 2;
    const oz = (cell.rect.minZ + cell.rect.maxZ) / 2;
    const pos = new Float32Array(n * 3);
    const lamp = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) {
      const o = i * LAMP_STRIDE;
      const kind = l[o + 5];
      const arm = lampArm(kind);
      pos[i * 3] = l[o] + l[o + 3] * arm - ox;
      pos[i * 3 + 1] = l[o + 1] + lampHeight(kind) - 0.12;
      pos[i * 3 + 2] = l[o + 2] + l[o + 4] * arm - oz;
      lamp[i * 2] = l[o + 6] * 255;
      lamp[i * 2 + 1] = isLaneKind(kind) ? 255 : 0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aLamp', new THREE.BufferAttribute(lamp, 2, true));
    g.computeBoundingSphere();
    const points = new THREE.Points(g, this.glowMat);
    points.name = 'RoadLampGlow';
    points.position.set(ox, 0, oz);
    points.updateMatrix();
    points.matrixAutoUpdate = false;
    points.renderOrder = 2.1;
    points.onBeforeRender = (renderer, _s, camera) => {
      this.uPx.value = pixelAngle(renderer, camera);
      // 整格都超出巷道路燈的顯示距離時，只送出國道～鄉道的燈
      const e = camera.matrixWorld.elements;
      const far = rectDistance(cell.rect, e[12], e[14]) > LANE_LAMPS_M;
      g.setDrawRange(0, far ? cell.main : n);
    };
    cell.points = points;
    this.group.add(points);
  }

  private fillPoles(cam: THREE.Vector3): void {
    this.refill = false;
    this.filledAt.copy(cam);
    const reach = POLES_M + REFILL_M;
    const ground = this.surface(cam.x, cam.z);
    let n = 0;
    if (cam.y - ground < reach) {
      // 以相機附近為原點，實例矩陣的數值小，單精度下不會抖動
      this.poles.position.set(Math.round(cam.x), 0, Math.round(cam.z));
      const { x: ox, z: oz } = this.poles.position;
      for (const t of this.tiles.values()) {
        if (rectDistance(t.rect, cam.x, cam.z) > reach) continue;
        for (const c of t.cells) {
          const l = c.lamps;
          if (!l || rectDistance(c.rect, cam.x, cam.z) > reach) continue;
          for (let o = 0; o < l.length && n < POLE_CAPACITY; o += LAMP_STRIDE) {
            const dx = l[o] - cam.x;
            const dz = l[o + 2] - cam.z;
            if (dx * dx + dz * dz > reach * reach) continue;
            const kind = l[o + 5];
            const h = lampHeight(kind);
            const arm = lampArm(kind);
            const w = isLaneKind(kind) ? 0.75 : 1;
            const [fx, fz] = [l[o + 3], l[o + 4]];
            // 欄向量：x 軸＝路的走向、y＝向上、z＝朝向路面
            _m.set(fz * w, 0, fx * arm, l[o] - ox, 0, h, 0, l[o + 1], -fx * w, 0, fz * arm, l[o + 2] - oz, 0, 0, 0, 1);
            this.poles.setMatrixAt(n++, _m);
          }
        }
      }
      this.poles.updateMatrixWorld();
    }
    this.poles.count = n;
    this.poles.visible = n > 0;
    this.poles.instanceMatrix.clearUpdateRanges();
    this.poles.instanceMatrix.addUpdateRange(0, n * 16);
    this.poles.instanceMatrix.needsUpdate = n > 0;
  }

  private release(cell: Cell): void {
    cell.builtAt = -1e9;
    if (cell.lamps) this.refill = true;
    cell.lamps = null;
    if (!cell.points) return;
    this.group.remove(cell.points);
    cell.points.geometry.dispose();
    cell.points = null;
  }

  dispose(): void {
    for (const k of [...this.tiles.keys()]) this.removeTile(k);
    this.poles.geometry.dispose();
    this.poles.dispose();
    this.poleMat.dispose();
    this.glowMat.dispose();
  }
}
