import * as THREE from 'three';
import { isInAnyRunwayCorridor, type WorldRect } from '../../sim/terrainData';
import { FOG_EXTINCTION_GLSL, fogAP } from '../atmosphere/aerialFog';
import { nightUniforms } from '../night/nightLights';
import { deckProfile, lineDistances } from './bridgeMesh';
import type { BenchPlanner } from './roadBench';
import type { RoadLine } from './roadTiles';
import { HEAD, SIGNAL_CYCLE_S, YELLOW_S, type SignalJunction, type SignalPost } from './signalPlan';

/**
 * 路口號誌（第六輪補修十五）：懸臂式號誌桿、三色燈面、行人號誌與燈光。
 * - 燈號只由號誌時鐘決定，與車流（signalFlow.ts）使用同一個時鐘與時相。
 * - 桿件靠近才顯示，分近景與中景兩個細節層級；更遠處只有燈光（夜間較遠、白天較近）。
 * - 號誌為雙面橫式三色燈，由駕駛人的方向看，左起為紅、黃、綠；桿高、燈面尺寸與顏色依據見 docs/traffic-signals-r6p.md。
 */

const CELLS = 4;
/** 近景與中景模型的顯示距離（m） */
const NEAR_M = 200;
export const POSTS_M = 900;
const CAPACITY = [500, 3000] as const;
const REFILL_M = 30;
/** 燈光的顯示距離（m）：白天、夜間上限 */
const GLOW_DAY_M = 1000;
const GLOW_NIGHT_M = 3600;
const RELEASE_MARGIN_M = 700;
const REBUILD_MIN_INTERVAL_S = 4;

const POLE_H = 6;
const HEAD_Y = 5.35;
/** 相鄰燈面的間距（m） */
const LENS_STEP = 0.4;

interface Cell {
  rect: WorldRect;
  posts: SignalPost[];
  /** 桿底高度；NaN＝不顯示。null＝尚未計算 */
  y: Float32Array | null;
  points: THREE.Points | null;
  dirty: boolean;
  builtAt: number;
}
interface Tile {
  rect: WorldRect;
  lines: readonly RoadLine[];
  skip?: (x: number, z: number) => boolean;
  bench?: BenchPlanner;
  cells: Cell[];
}

const rectDistance = (r: WorldRect, x: number, z: number): number =>
  Math.hypot(Math.max(0, r.minX - x, x - r.maxX), Math.max(0, r.minZ - z, z - r.maxZ));

/** 零件：金屬桿、燈箱、紅黃綠燈面、行人號誌的紅與綠、罩簷 */
const PART = { metal: 0, box: 1, red: 2, yellow: 3, green: 4, stopMan: 5, goMan: 6, hood: 7 } as const;
/** 背面的零件編號加上此數，沒有背面燈面的號誌不顯示 */
const BACK = 10;

/**
 * 號誌桿：原點在桿底，+X 為懸臂方向（車道上方），正面朝 −Z、背面朝 +Z。懸臂長度由實例決定：aSlide 為頂點隨懸臂端移動的比例。
 * aCore 為所屬桿件的中心線，著色器由此把遠處的桿件撐到最小可見寬度。
 */
export function createPostGeometry(fine: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const core: number[] = [];
  const slide: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const add = (p: readonly number[], c: readonly number[], sl: number, pt: number): number => {
    pos.push(p[0], p[1], p[2]);
    core.push(c[0], c[1], c[2]);
    slide.push(sl);
    part.push(pt);
    return pos.length / 3 - 1;
  };
  /** 沿 axis（x 或 y）的管：每個環為 [沿軸位置, 半徑, 其他軸的中心, slide] */
  const tube = (axis: 'x' | 'y', rings: ReadonlyArray<readonly [number, number, number, number]>, sides: number, pt: number) => {
    const base = pos.length / 3;
    for (const [at, r, c, sl] of rings) {
      for (let i = 0; i < sides; i++) {
        const t = ((i + 0.5) / sides) * Math.PI * 2;
        const [a, b] = [Math.cos(t) * r, Math.sin(t) * r];
        if (axis === 'y') add([a, at, b], [0, at, 0], sl, pt);
        else add([at, c + a, b], [at, c, 0], sl, pt);
      }
    }
    for (let q = 0; q + 1 < rings.length; q++) {
      for (let i = 0; i < sides; i++) {
        const [p0, p1] = [base + q * sides + i, base + q * sides + ((i + 1) % sides)];
        // 兩種軸向的環繞向相反
        if (axis === 'y') index.push(p0, p0 + sides, p1, p1, p0 + sides, p1 + sides);
        else index.push(p0, p1, p0 + sides, p1, p1 + sides, p0 + sides);
      }
    }
    // 末端封口
    const f = base + (rings.length - 1) * sides;
    for (let i = 1; i + 1 < sides; i++) index.push(...(axis === 'y' ? [f, f + i + 1, f + i] : [f, f + i, f + i + 1]));
  };
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, sl: number, pt: number) => {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const quad = (a: number[], b: number[], d: number[], e: number[]) => {
      const i = add(a, c, sl, pt);
      add(b, c, sl, pt);
      add(d, c, sl, pt);
      add(e, c, sl, pt);
      index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  };
  /** 圓形燈面（朝 −Z、+Z 或 +X）與遮光罩 */
  const lens = (x: number, y: number, z: number, r: number, sl: number, pt: number, face: 'front' | 'back' | 'side') => {
    const n = fine ? 12 : 6;
    const side = face === 'side';
    const f = face === 'back' ? -1 : 1;
    const at = (t: number, k: number, out: number): number[] => (side ? [x + out, y + Math.sin(t) * k, z + Math.cos(t) * k] : [x + Math.cos(t) * k * f, y + Math.sin(t) * k, z - out * f]);
    const hood = PART.hood + (f < 0 ? BACK : 0);
    const c = [x, y, z];
    const mid = add(at(0, 0, 0.005), c, sl, pt);
    for (let i = 0; i < n; i++) add(at((i / n) * Math.PI * 2, r, 0.005), c, sl, pt);
    for (let i = 0; i < n; i++) index.push(mid, mid + 1 + ((i + 1) % n), mid + 1 + i);
    if (!fine || side) return;
    // 遮光罩：上方四分之三圈，雙面
    const m = 10;
    const from = pos.length / 3;
    for (let i = 0; i <= m; i++) {
      const t = -0.25 * Math.PI + (i / m) * 1.5 * Math.PI;
      add(at(t, r * 1.12, 0), c, sl, hood);
      add(at(t, r * 1.12, 0.12 + 0.12 * Math.max(0, Math.sin(t))), c, sl, hood);
    }
    for (let i = 0; i < m; i++) {
      const q = from + i * 2;
      index.push(q, q + 1, q + 2, q + 2, q + 1, q + 3, q, q + 2, q + 1, q + 2, q + 3, q + 1);
    }
  };
  const sides = fine ? 8 : 4;
  // 桿身：底座、上細下粗；懸臂略微上揚
  tube('y', fine ? [[0, 0.2, 0, 0], [0.05, 0.2, 0, 0], [0.06, 0.105, 0, 0], [POLE_H, 0.07, 0, 0]] : [[0, 0.11, 0, 0], [POLE_H, 0.075, 0, 0]], sides, PART.metal);
  tube('x', [[0, 0.06, HEAD_Y + 0.28, 0], [0.35, 0.042, HEAD_Y + 0.34, 1]], fine ? 6 : 4, PART.metal);
  // 橫式三色燈箱，掛在懸臂端；由駕駛人方向看左起為紅、黃、綠（懸臂端在左）
  const w = LENS_STEP * 1.5 + 0.03;
  box(-w, w, HEAD_Y - 0.21, HEAD_Y + 0.21, -0.11, 0.11, 1, PART.box);
  if (fine) box(-0.05, 0.05, HEAD_Y + 0.2, HEAD_Y + 0.33, -0.05, 0.05, 1, PART.metal);
  for (const [i, pt] of [PART.red, PART.yellow, PART.green].entries()) {
    lens((1 - i) * LENS_STEP, HEAD_Y, -0.11, 0.15, 1, pt, 'front');
    lens((i - 1) * LENS_STEP, HEAD_Y, 0.11, 0.15, 1, pt + BACK, 'back');
  }
  // 行人號誌：桿身 2.5 m 高，面向道路對側
  box(0.08, 0.3, 2.25, 2.95, -0.17, 0.17, 0, PART.box);
  lens(0.3, 2.77, 0, 0.12, 0, PART.stopMan, 'side');
  lens(0.3, 2.43, 0, 0.12, 0, PART.goMan, 'side');
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCore', new THREE.Float32BufferAttribute(core, 3));
  g.setAttribute('aSlide', new THREE.Float32BufferAttribute(slide, 1));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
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

/** 燈號：0 綠、1 黃、2 紅；與 signalPlan.ts 的 signalState 相同。phase 為綠燈起點與長度 */
const STATE_GLSL = /* glsl */ `
float sgTime(vec2 phase, float clock) { return mod(clock - phase.x, ${SIGNAL_CYCLE_S.toFixed(1)}); }
float sgState(vec2 phase, float clock) {
  float t = sgTime(phase, clock);
  return t < phase.y ? 0.0 : t < phase.y + ${YELLOW_S.toFixed(1)} ? 1.0 : 2.0;
}`;

function createPostMaterial(uClock: { value: THREE.Vector2 }, uPx: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.6 });
  mat.name = 'SignalPost';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uClock, uPx, uNight: nightUniforms.uNight });
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aCore;
        attribute float aSlide;
        attribute float aPart;
        attribute vec4 aPost; // 懸臂長度、綠燈起點、綠燈長度、燈面（1 正面、2 背面、3 雙面）
        uniform vec2 uClock;
        uniform float uPx;
        varying vec3 vTone;
        varying vec3 vLight;
        ${STATE_GLSL}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float dist = length((modelMatrix * instanceMatrix * vec4(0.0, 3.0, 0.0, 1.0)).xyz - cameraPosition);
          // 遠處維持約 0.8 像素寬，不會忽隱忽現；接近顯示距離時收細到消失
          float k = aPart < 0.5 ? max(1.0, dist * uPx * 0.4 / 0.06) : 1.0;
          k *= 1.0 - smoothstep(${(POSTS_M * 0.75).toFixed(1)}, ${POSTS_M.toFixed(1)}, dist);
          // 沒有的燈面縮成一點
          float back = step(${(BACK - 0.5).toFixed(1)}, aPart);
          float part = floor(aPart - back * ${BACK.toFixed(1)} + 0.5);
          if (back > 0.5 ? aPost.w < 1.5 : (part > 6.5 || part > 1.5 && part < 4.5) && mod(aPost.w, 2.0) < 0.5) k = 0.0;
          transformed = aCore + (transformed - aCore) * k;
          transformed.x += aSlide * (aPost.x - 0.35 * step(aPart, 0.5));
          float state = sgState(aPost.yz, uClock.y);
          float t = sgTime(aPost.yz, uClock.y);
          // 行人綠燈在這一向轉為紅燈之後；結束前 8 秒閃爍
          float walkFrom = aPost.z + 5.0;
          float walk = step(walkFrom, t) * step(t, ${(SIGNAL_CYCLE_S - 5).toFixed(1)});
          float blink = t > ${(SIGNAL_CYCLE_S - 13).toFixed(1)} ? step(0.5, fract(uClock.y)) : 1.0;
          vec3 red = vec3(1.0, 0.035, 0.02), amber = vec3(1.0, 0.42, 0.02), green = vec3(0.03, 1.0, 0.42);
          float on = part < 1.5 || part > 6.5 ? 0.0 : part < 2.5 ? step(1.5, state) : part < 3.5 ? step(0.5, state) * step(state, 1.5) : part < 4.5 ? step(state, 0.5) : part < 5.5 ? 1.0 - walk : walk * blink;
          vec3 hue = part < 2.5 || (part > 4.5 && part < 5.5) ? red : part < 3.5 ? amber : green;
          vLight = hue * on;
          // 熱浸鍍鋅桿、深綠色燈箱與罩簷、熄滅的燈面
          vTone = part < 0.5 ? vec3(0.40, 0.42, 0.42) : part < 1.5 || part > 6.5 ? vec3(0.012, 0.036, 0.024) : hue * 0.05 + 0.01;
        }`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec3 vTone;\nvarying vec3 vLight;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vTone;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vLight * mix(1.8, 3.2, uNight);');
  };
  mat.customProgramCacheKey = () => 'signal-post-r6p';
  return mat;
}

/** 燈光：每個燈面一點，位置與顏色隨燈號改變；只有來車方向看得到，由上方被遮光罩擋住 */
function createGlowMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSignal; // 紅燈所在的一側（x、z），綠燈起點與長度
      attribute vec2 aFace;
      uniform vec2 uClock;
      uniform float uPx;
      uniform float uNight;
      uniform float uReach;
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      ${STATE_GLSL}
      void main() {
        float state = sgState(aSignal.zw, uClock.y);
        vec3 p = position;
        p.xz += aSignal.xy * (state - 1.0) * ${LENS_STEP.toFixed(2)} + aFace * 0.3;
        vec3 world = (modelMatrix * vec4(p, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 ray = world - cameraPosition;
        float dist = max(length(ray), 1.0);
        float reach = mix(${GLOW_DAY_M.toFixed(1)}, uReach, uNight);
        float front = dot(-ray.xz, aFace) / max(length(ray.xz), 0.1);
        float above = smoothstep(0.25, 0.75, -ray.y / dist);
        float seen = smoothstep(0.1, 0.6, front) * mix(1.0, 0.12, above);
        float ideal = mix(0.55, 1.15, uNight) / (dist * uPx);
        float px = clamp(ideal, 2.6, 34.0);
        // 近處由燈面本身發光，光暈只在夜間加強
        float power = pow(min(1.0, ideal / px), 0.8) * seen * mix(0.5 * smoothstep(120.0, 400.0, dist), 1.0, uNight) * (1.0 - smoothstep(reach * 0.7, reach, dist));
        vec3 hue = state < 0.5 ? vec3(0.03, 1.0, 0.45) : state < 1.5 ? vec3(1.0, 0.45, 0.03) : vec3(1.0, 0.04, 0.02);
        vGlow = hue * power * fogExtinction(world, -mvPosition.z);
        gl_PointSize = power > 0.002 ? px : 0.0;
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
        gl_FragColor = vec4(vGlow * (a * a * 0.5 + (1.0 - smoothstep(0.1, 0.5, r)) * 2.6), 1.0);
      }`,
  });
  mat.name = 'SignalGlow';
  return mat;
}

const _m = new THREE.Matrix4();

export class SignalSystem {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly uPx = { value: 0.001 };
  private readonly uReach = { value: 0 };
  private readonly postMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.ShaderMaterial;
  /** 近景、中景 */
  private readonly models: THREE.InstancedMesh[];
  private reach = 0;
  private time = 0;
  private scanTimer = 0;
  private queue: Array<{ tile: Tile; cell: Cell }> = [];
  private readonly filledAt = new THREE.Vector3(Infinity, 0, 0);
  private refill = true;

  constructor(
    private readonly surface: (x: number, z: number) => number,
    clock: { value: THREE.Vector2 }
  ) {
    this.group.name = 'Signals';
    this.postMat = createPostMaterial(clock, this.uPx);
    this.glowMat = createGlowMaterial({ ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, uPx: this.uPx, uReach: this.uReach, uClock: clock, uNight: nightUniforms.uNight });
    this.models = [true, false].map((fine, lod) => {
      const g = createPostGeometry(fine);
      g.setAttribute('aPost', new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY[lod] * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const mesh = new THREE.InstancedMesh(g, this.postMat, CAPACITY[lod]);
      mesh.name = `SignalPosts_${lod}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.userData.noFarShadow = true;
      mesh.count = 0;
      mesh.visible = false;
      mesh.onBeforeRender = (renderer, _s, camera) => {
        this.uPx.value = pixelAngle(renderer, camera);
      };
      this.group.add(mesh);
      return mesh;
    });
  }

  /** reachM：夜間燈光的顯示距離；0 = 不顯示 */
  setDistance(reachM: number): void {
    this.reach = Math.min(reachM, GLOW_NIGHT_M);
    this.uReach.value = this.reach;
    this.group.visible = this.reach > 0;
    this.scanTimer = 0;
  }

  addTile(key: string, rect: WorldRect, lines: readonly RoadLine[], junctions: readonly SignalJunction[], skip?: (x: number, z: number) => boolean, bench?: BenchPlanner): void {
    if (!junctions.length) return;
    const sx = (rect.maxX - rect.minX) / CELLS;
    const sz = (rect.maxZ - rect.minZ) / CELLS;
    const cells: Cell[] = Array.from({ length: CELLS * CELLS }, (_, n) => {
      const minX = rect.minX + (n % CELLS) * sx;
      const minZ = rect.minZ + Math.floor(n / CELLS) * sz;
      return { rect: { minX, maxX: minX + sx, minZ, maxZ: minZ + sz }, posts: [], y: null, points: null, dirty: false, builtAt: -1e9 };
    });
    const clampCell = (v: number) => Math.max(0, Math.min(CELLS - 1, Math.floor(v)));
    for (const j of junctions) for (const p of j.posts) cells[clampCell((p.z - rect.minZ) / sz) * CELLS + clampCell((p.x - rect.minX) / sx)].posts.push(p);
    this.tiles.set(key, { rect, lines, skip, bench, cells: cells.filter((c) => c.posts.length) });
    this.scanTimer = 0;
  }

  removeTile(key: string): void {
    const t = this.tiles.get(key);
    if (!t) return;
    for (const c of t.cells) this.release(c);
    this.queue = this.queue.filter((q) => q.tile !== t);
    this.tiles.delete(key);
  }

  /** 地形換細節層級：桿底高度要重算 */
  markDirty(r: WorldRect): void {
    for (const t of this.tiles.values()) {
      for (const c of t.cells) if (c.y && r.maxX >= c.rect.minX && r.minX <= c.rect.maxX && r.maxZ >= c.rect.minZ && r.minZ <= c.rect.maxZ) c.dirty = true;
    }
  }

  /** 已計算的號誌數、目前顯示的桿數、等待計算的格數 */
  getStats(): { signals: number; posts: number; pending: number } {
    let signals = 0;
    for (const t of this.tiles.values()) for (const c of t.cells) signals += c.y?.length ?? 0;
    return { signals, posts: this.models[0].count + this.models[1].count, pending: this.queue.length };
  }

  update(cam: THREE.Vector3, dt: number, budgetMs: number): void {
    this.time += dt;
    if (this.reach <= 0) return;
    this.scanTimer -= dt;
    if (this.scanTimer <= 0) {
      this.scanTimer = 0.5;
      this.scan(cam);
    }
    if (budgetMs > 0) {
      const t0 = performance.now();
      while (this.queue.length && performance.now() - t0 < budgetMs) this.build(this.queue.shift()!);
    }
    if (this.refill || Math.hypot(cam.x - this.filledAt.x, cam.z - this.filledAt.z) > REFILL_M || Math.abs(cam.y - this.filledAt.y) > REFILL_M) this.fill(cam);
  }

  private scan(cam: THREE.Vector3): void {
    const reach = nightUniforms.uNight.value > 0.001 ? this.reach : Math.min(this.reach, GLOW_DAY_M);
    const above = Math.max(0, cam.y - 1500);
    const want: Array<{ tile: Tile; cell: Cell; d: number }> = [];
    for (const tile of this.tiles.values()) {
      for (const cell of tile.cells) {
        const d = Math.hypot(rectDistance(cell.rect, cam.x, cam.z), above);
        if (d > reach + RELEASE_MARGIN_M) {
          this.release(cell);
          continue;
        }
        if (cell.points) cell.points.visible = d < reach;
        if (d < reach && (!cell.y || (cell.dirty && this.time - cell.builtAt > REBUILD_MIN_INTERVAL_S))) want.push({ tile, cell, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.queue = want;
  }

  /** 一格的桿底高度與燈光 */
  private build({ tile, cell }: { tile: Tile; cell: Cell }): void {
    this.release(cell);
    const { posts } = cell;
    const y = new Float32Array(posts.length);
    posts.forEach((p, i) => {
      if (tile.skip?.(p.x, p.z) || isInAnyRunwayCorridor(p.x, p.z, POLE_H)) {
        y[i] = NaN;
        return;
      }
      const ln = tile.lines[p.line];
      const bench = tile.bench?.of(ln);
      const road = ln.bridge ? deckProfile(ln, this.surface, lineDistances(ln.pts))(p.s) : bench ? (bench.inTunnel(p.s) ? NaN : bench.level(p.s)) : -Infinity;
      y[i] = Math.max(road, this.surface(p.x, p.z));
    });
    cell.y = y;
    cell.dirty = false;
    cell.builtAt = this.time;
    this.refill = true;
    // 每個燈面一點：正反面的左右相反
    const shown = posts.flatMap((p, i) => (Number.isNaN(y[i]) ? [] : [[i, 1], [i, -1]].filter(([, f]) => p.heads & (f > 0 ? HEAD.front : HEAD.back))));
    if (!shown.length) return;
    const ox = (cell.rect.minX + cell.rect.maxX) / 2;
    const oz = (cell.rect.minZ + cell.rect.maxZ) / 2;
    const pos = new Float32Array(shown.length * 3);
    const signal = new Float32Array(shown.length * 4);
    const face = new Float32Array(shown.length * 2);
    shown.forEach(([i, f], k) => {
      const p = posts[i];
      pos.set([p.x + p.armX * p.armM - ox, y[i] + HEAD_Y, p.z + p.armZ * p.armM - oz], k * 3);
      signal.set([p.armX * f, p.armZ * f, p.greenAt, p.greenS], k * 4);
      face.set([p.armZ * f, -p.armX * f], k * 2);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSignal', new THREE.BufferAttribute(signal, 4));
    g.setAttribute('aFace', new THREE.BufferAttribute(face, 2));
    g.computeBoundingSphere();
    const points = new THREE.Points(g, this.glowMat);
    points.name = 'SignalGlow';
    points.position.set(ox, 0, oz);
    points.updateMatrix();
    points.matrixAutoUpdate = false;
    points.renderOrder = 2.11;
    points.onBeforeRender = (renderer, _s, camera) => {
      this.uPx.value = pixelAngle(renderer, camera);
    };
    cell.points = points;
    this.group.add(points);
  }

  private fill(cam: THREE.Vector3): void {
    this.refill = false;
    this.filledAt.copy(cam);
    const counts = [0, 0];
    // 以相機附近為原點，實例矩陣的數值小，單精度下不會抖動
    const [ox, oz] = [Math.round(cam.x), Math.round(cam.z)];
    const reach = POSTS_M + REFILL_M;
    for (const t of this.tiles.values()) {
      if (rectDistance(t.rect, cam.x, cam.z) > reach) continue;
      for (const c of t.cells) {
        if (!c.y || rectDistance(c.rect, cam.x, cam.z) > reach) continue;
        c.posts.forEach((p, i) => {
          const y = c.y![i];
          const d = Math.hypot(p.x - cam.x, y - cam.y, p.z - cam.z);
          if (!(d < reach)) return;
          const lod = d < NEAR_M + REFILL_M && counts[0] < CAPACITY[0] ? 0 : 1;
          const n = counts[lod];
          if (n >= CAPACITY[lod]) return;
          counts[lod]++;
          // 欄向量：x 軸＝懸臂方向、y＝向上、z＝x × y（燈面朝 −z）
          _m.set(p.armX, 0, -p.armZ, p.x - ox, 0, 1, 0, y, p.armZ, 0, p.armX, p.z - oz, 0, 0, 0, 1);
          this.models[lod].setMatrixAt(n, _m);
          (this.models[lod].geometry.getAttribute('aPost').array as Float32Array).set([p.armM, p.greenAt, p.greenS, p.heads], n * 4);
        });
      }
    }
    this.models.forEach((mesh, lod) => {
      const n = counts[lod];
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) return;
      mesh.position.set(ox, 0, oz);
      mesh.updateMatrixWorld();
      const post = mesh.geometry.getAttribute('aPost') as THREE.InstancedBufferAttribute;
      for (const [a, size] of [[mesh.instanceMatrix, 16], [post, 4]] as const) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * size);
        a.needsUpdate = true;
      }
    });
  }

  private release(cell: Cell): void {
    if (cell.y) this.refill = true;
    cell.y = null;
    cell.dirty = false;
    if (!cell.points) return;
    this.group.remove(cell.points);
    cell.points.geometry.dispose();
    cell.points = null;
  }

  dispose(): void {
    for (const k of [...this.tiles.keys()]) this.removeTile(k);
    for (const m of this.models) {
      m.geometry.dispose();
      m.dispose();
    }
    this.postMat.dispose();
    this.glowMat.dispose();
  }
}
