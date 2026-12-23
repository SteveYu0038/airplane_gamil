import * as THREE from 'three';
import { skyUniforms } from './skyIslesMaterials';

/**
 * 浮光群島特效：湖面、瀑布、水霧與雲海、光點、極光、星環光幕、祭壇光柱、光羽群。
 * 全部以內建材質改寫片段，沿用場景的燈光、霧與對數深度；動畫由共用時間 uniform 驅動，不需逐幀更新頂點。
 */
export interface SkyFall {
  /** 出水口（島嶼座標）、水平外流方向、寬度、從湖心起算的距離 */
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  width: number;
  run: number;
}

export interface SkyLake {
  x: number;
  y: number;
  z: number;
  r: number;
}

type Uniforms = Record<string, THREE.IUniform>;

const PARS = /* glsl */ `#include <common>
uniform float uSkyTime;
uniform float uNight;
uniform float uSkyFade;
uniform sampler2D uSkyDetail;
`;

function rand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 未使用後處理時（低畫質）直接輸出 sRGB，相加混合會比線性空間亮得多；此時降低不透明度，使兩種路徑的觀感接近。
 * TONE_MAPPING 只在直接畫到畫布時定義。
 */
const ADDITIVE_OUT = /* glsl */ `#include <opaque_fragment>
#ifdef TONE_MAPPING
gl_FragColor.a *= 0.38;
#endif`;

function edit<M extends THREE.Material>(mat: M, key: string, uniforms: Uniforms, vs: (s: string) => string, fs: (s: string) => string): M {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, skyUniforms, uniforms);
    shader.vertexShader = vs(shader.vertexShader.replace('#include <common>', PARS));
    shader.fragmentShader = fs(shader.fragmentShader.replace('#include <common>', PARS));
    if (mat.blending === THREE.AdditiveBlending) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', ADDITIVE_OUT);
  };
  mat.customProgramCacheKey = () => `sky-fx-${key}`;
  return mat;
}

// ── 湖面 ─────────────────────────────────────────────────────────────────────

/** 圓形湖面加上通往出水口的水道；岸線由島面地形自然遮出 */
export function lakeGeometry(lake: SkyLake, falls: readonly SkyFall[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const RINGS = 5;
  const SEG = 40;
  const R = lake.r * 1.32;
  pos.push(lake.x, lake.y, lake.z);
  uv.push(0, 0);
  for (let i = 1; i <= RINGS; i++) {
    for (let j = 0; j < SEG; j++) {
      const a = (j / SEG) * Math.PI * 2;
      const r = (R * i) / RINGS;
      pos.push(lake.x + Math.cos(a) * r, lake.y, lake.z + Math.sin(a) * r);
      uv.push((r / lake.r) * 1, 0);
    }
  }
  for (let j = 0; j < SEG; j++) idx.push(0, 1 + ((j + 1) % SEG), 1 + j);
  for (let i = 1; i < RINGS; i++) {
    for (let j = 0; j < SEG; j++) {
      const a = 1 + (i - 1) * SEG + j;
      const b = 1 + (i - 1) * SEG + ((j + 1) % SEG);
      idx.push(a, b, b + SEG, a, b + SEG, a + SEG);
    }
  }
  for (const f of falls) {
    // 水道：從湖緣到出水口；uv.y 表示往出水口的流動程度
    const base = pos.length / 3;
    const N = 8;
    const s0 = lake.r * 0.75;
    for (let i = 0; i <= N; i++) {
      const s = s0 + ((f.run - 3 - s0) * i) / N;
      for (const w of [-1, 1]) {
        pos.push(lake.x + f.dx * s - f.dz * w * f.width * 0.58, lake.y + 0.06, lake.z + f.dz * s + f.dx * w * f.width * 0.58);
        uv.push(0.85, i / N);
      }
    }
    for (let i = 0; i < N; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export function lakeMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.06, metalness: 0, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  return edit(
    mat,
    'lake',
    {},
    (s) =>
      s
        .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nvarying vec2 vSkUv;\nvarying vec3 vSkPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkUv = uv;\nvSkPos = position;'),
    (s) =>
      s
        .replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\nvarying vec2 vSkUv;\nvarying vec3 vSkPos;')
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
float skSun = 1.0;
vec2 skP = vSkPos.xz;
vec4 skA = texture2D(uSkyDetail, skP / 46.0 + vec2(uSkyTime * 0.010, uSkyTime * 0.006));
vec4 skB = texture2D(uSkyDetail, skP / 27.0 - vec2(uSkyTime * 0.012, -uSkyTime * 0.009));
vec2 skW = (skA.rg + skB.rg - 1.0);
float skDeep = smoothstep(1.02, 0.25, vSkUv.x + (skA.a - 0.5) * 0.12);
float skFlow = vSkUv.y;
diffuseColor.rgb = mix(vec3(0.055, 0.34, 0.33), vec3(0.008, 0.085, 0.125), skDeep);
float skFoam = smoothstep(0.62, 0.80, skB.a + skFlow * skFlow * 0.32) * (0.25 + skFlow);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.88, 0.90), clamp(skFoam, 0.0, 1.0));
diffuseColor.a = mix(0.80, 0.95, skDeep);
// 夜間水中的發光漩渦
float skSwirl = smoothstep(0.07, 0.0, abs(texture2D(uSkyDetail, skP / 95.0 + skW * 0.03 + uSkyTime * 0.002).b - 0.52));
vec3 skLake = vec3(0.10, 0.85, 0.80) * skSwirl * mix(0.03, 1.1, uNight);`
        )
        .replace('#include <normal_fragment_maps>', 'normal = normalize(mat3(viewMatrix) * normalize(vec3(skW.x * 0.10, 1.0, skW.y * 0.10)));')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += skLake;')
  );
}

// ── 瀑布 ─────────────────────────────────────────────────────────────────────

/** 三層水幕：沿拋物線下墜，外層較寬、較稀疏 */
export function fallGeometry(f: SkyFall, drop: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const layer: number[] = [];
  const idx: number[] = [];
  const NU = 8;
  const NV = 34;
  const sx = -f.dz;
  const sz = f.dx;
  for (let l = 0; l < 3; l++) {
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      const t = j / NV;
      // 前段貼著水道，越過島緣後落下
      const s = Math.max(0, (t - 0.05) / 0.95);
      const y = -drop * Math.pow(s, 1.55);
      const out = t < 0.05 ? -f.width * 0.5 * (1 - t / 0.05) : f.width * (0.10 + 0.55 * Math.sqrt(s)) * (1 + 0.16 * l);
      const w = f.width * (0.92 + 0.30 * s + 0.16 * l);
      for (let i = 0; i <= NU; i++) {
        const u = i / NU - 0.5;
        const bulge = (0.25 - u * u) * f.width * 0.55 * Math.min(1, s * 5);
        const o = out + bulge;
        pos.push(f.x + f.dx * o + sx * u * w, f.y + 0.35 + y, f.z + f.dz * o + sz * u * w);
        nor.push(f.dx * 0.75 + sx * u * 1.1, 0.42, f.dz * 0.75 + sz * u * 1.1);
        uv.push(i / NU, t);
        layer.push(l, drop / f.width);
      }
    }
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const a = base + j * (NU + 1) + i;
        const b = a + NU + 1;
        idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skLayer', new THREE.Float32BufferAttribute(layer, 2));
  g.setIndex(idx);
  return g;
}

export function fallMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
  return edit(
    mat,
    'fall',
    {},
    (s) =>
      s
        .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nattribute vec2 skLayer;\nvarying vec2 vSkUv;\nvarying vec2 vSkLayer;\nvarying vec3 vSkNor;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkUv = uv;\nvSkLayer = skLayer;\nvSkNor = normal;'),
    (s) =>
      s
        .replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\nvarying vec2 vSkUv;\nvarying vec2 vSkLayer;\nvarying vec3 vSkNor;')
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
float skL = vSkLayer.x;
float skT = vSkUv.y;
// 落下越久速度越快：沿程座標取平方根，水紋隨之拉長
float skV = sqrt(skT + 0.02) * vSkLayer.y * 0.52;
float skSpeed = uSkyTime * (0.30 + 0.05 * skL);
float skN1 = texture2D(uSkyDetail, vec2(vSkUv.x * 1.15 + skL * 0.31, skV * 0.30 - skSpeed * 0.55)).a;
float skN2 = texture2D(uSkyDetail, vec2(vSkUv.x * 3.7 + skL * 0.17, skV * 0.42 - skSpeed)).a;
float skN3 = texture2D(uSkyDetail, vec2(vSkUv.x * 9.0, skV * 1.10 - skSpeed * 1.9)).a;
float skStreak = skN1 * 0.42 + skN2 * 0.36 + skN3 * 0.22;
float skEdge = smoothstep(0.0, 0.16, vSkUv.x + (skN2 - 0.5) * 0.12) * smoothstep(1.0, 0.84, vSkUv.x + (skN2 - 0.5) * 0.12);
// 中段後逐漸散成水霧
float skCut = mix(0.22 + 0.10 * skL, 0.66, smoothstep(0.30, 1.0, skT));
float skAlpha = smoothstep(skCut, skCut + 0.26, skStreak) * skEdge * smoothstep(1.0, 0.72, skT) * smoothstep(0.0, 0.03, skT);
diffuseColor.rgb = mix(vec3(0.46, 0.70, 0.78), vec3(0.95, 0.98, 1.0), smoothstep(0.40, 0.68, skStreak));
diffuseColor.a = skAlpha * (0.92 - 0.22 * skL);
if (diffuseColor.a < 0.004) discard;`
        )
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(mat3(viewMatrix) * normalize(vSkNor));')
        .replace('#include <normal_fragment_maps>', '')
        // 水幕半透光：背光面也有亮度；夜間微微發光
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.16, 0.19, 0.22), vec3(0.05, 0.22, 0.27), smoothstep(0.3, 0.9, uNight));')
  );
}

// ── 雲霧公告板（瀑布水霧、島底雲氣、雲海） ─────────────────────────────────────

export interface Puff {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
  /** 上下起伏與漂移幅度（公尺） */
  drift: number;
}

export function puffMesh(puffs: readonly Puff[], seed: number): THREE.InstancedMesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const r = rand(seed);
  const a = new Float32Array(puffs.length * 4);
  const mat = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false });
  const mesh = new THREE.InstancedMesh(g, mat, puffs.length);
  const m = new THREE.Matrix4();
  puffs.forEach((p, i) => {
    m.makeTranslation(p.x, p.y, p.z);
    mesh.setMatrixAt(i, m);
    a.set([p.size, p.alpha, r(), p.drift], i * 4);
  });
  g.setAttribute('skPuff', new THREE.InstancedBufferAttribute(a, 4));
  edit(
    mat,
    'puff',
    {},
    (s) =>
      s
        .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nattribute vec4 skPuff;\nvarying vec3 vSkUv;\nvarying float vSkA;\nvarying float vSkY;\nvarying float vSkS;')
        .replace('#include <begin_vertex>', 'vec3 transformed = vec3(0.0);')
        .replace(
          '#include <project_vertex>',
          /* glsl */ `
float skPh = uSkyTime * 0.05 + skPuff.z * 40.0;
vec4 mvPosition = modelViewMatrix * (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0) + vec4(cos(skPh) * skPuff.w, sin(skPh * 1.7) * skPuff.w * 0.25, sin(skPh) * skPuff.w, 0.0));
float skDist = -mvPosition.z;
vec2 skC = position.xy;
// 大團低雲較扁，瀑布水霧接近圓形
vSkS = smoothstep(180.0, 420.0, skPuff.x);
mvPosition.xy += skC * skPuff.x * vec2(1.0, mix(1.15, 0.62, vSkS));
gl_Position = projectionMatrix * mvPosition;
vSkUv = vec3(skC, skPuff.z);
// 貼近相機時淡出，避免穿過公告板的切面
vSkA = skPuff.y * smoothstep(skPuff.x * 0.25, skPuff.x * 1.1, skDist) * uSkyFade;
// 低雲的下緣接近海面時淡出，不與水面切出直線
vSkY = (transpose(mat3(viewMatrix)) * mvPosition.xyz).y + cameraPosition.y;
vNormal = normalize(mat3(viewMatrix) * vec3(0.0, 0.75, 0.0) + vec3(skC.x * 1.1, skC.y * 0.9, 0.35));`
        ),
    (s) =>
      s
        .replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\nvarying vec3 vSkUv;\nvarying float vSkA;\nvarying float vSkY;\nvarying float vSkS;')
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
float skR = length(vSkUv.xy * 2.0);
vec2 skQ = vSkUv.xy * 0.42 + vSkUv.z * vec2(7.3, 3.1);
float skN = texture2D(uSkyDetail, skQ + uSkyTime * 0.0012, 2.5).a * 0.6 + texture2D(uSkyDetail, skQ * 2.3 - uSkyTime * 0.002, 1.5).a * 0.4;
float skCloud = smoothstep(1.0, 0.10, skR + (0.5 - skN) * 0.8) * smoothstep(1.0, 0.55, skR);
float skQ1 = clamp(1.0 - skR * skR, 0.0, 1.0);
float skMist = skQ1 * skQ1 * skQ1 * (0.4 + 0.9 * skN);
float skAlpha = mix(skMist, skCloud, vSkS) * smoothstep(15.0, 230.0, vSkY) * vSkA;
if (skAlpha < 0.004) discard;
diffuseColor = vec4(vec3(0.90, 0.93, 0.98), skAlpha);`
        )
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(0.02, 0.06, 0.09) * uNight;')
  );
  mesh.frustumCulled = false;
  return mesh;
}

// ── 光點 ─────────────────────────────────────────────────────────────────────

/** 相機周圍的漂浮光點：在固定邊長的方框內循環，數量固定、不需更新頂點 */
export function moteMesh(count: number, boxM: number): { mesh: THREE.Points; setCamera: (local: THREE.Vector3, strength: number) => void } {
  const r = rand(4021);
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    pos.set([r() * boxM, r() * boxM, r() * boxM], i * 3);
    seed.set([r(), r()], i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('skSeed', new THREE.BufferAttribute(seed, 2));
  const uCam = { value: new THREE.Vector3() };
  const uStrength = { value: 0 };
  const mat = new THREE.PointsMaterial({ size: 3.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false });
  edit(
    mat,
    'mote',
    { uSkyCam: uCam, uSkyBox: { value: boxM }, uSkyStrength: uStrength },
    (s) =>
      s
        .replace('void main() {', 'attribute vec2 skSeed;\nuniform vec3 uSkyCam;\nuniform float uSkyBox;\nvarying vec3 vSkGlow;\nvoid main() {')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
vec3 skD = position + vec3(sin(uSkyTime * 0.21 + skSeed.x * 40.0), 0.0, cos(uSkyTime * 0.17 + skSeed.y * 40.0)) * 14.0 + vec3(3.0, 4.5, -2.0) * uSkyTime * (0.5 + skSeed.x);
vec3 transformed = uSkyCam + mod(skD - uSkyCam, uSkyBox) - uSkyBox * 0.5;
float skDist = distance(transformed, uSkyCam);
float skTw = 0.55 + 0.45 * sin(uSkyTime * (0.8 + skSeed.y * 2.2) + skSeed.x * 50.0);
vSkGlow = mix(vec3(0.35, 1.3, 1.25), vec3(1.6, 1.1, 0.45), step(0.62, skSeed.y)) * skTw * smoothstep(uSkyBox * 0.5, uSkyBox * 0.22, skDist) * smoothstep(12.0, 45.0, skDist);`
        )
        .replace('gl_PointSize = size;', 'gl_PointSize = size * (0.5 + skSeed.x);'),
    (s) =>
      s
        .replace('void main() {', 'varying vec3 vSkGlow;\nuniform float uSkyStrength;\nvoid main() {')
        .replace('#include <color_fragment>', 'float skR = length(gl_PointCoord - 0.5) * 2.0;\ndiffuseColor = vec4(vSkGlow * mix(0.55, 1.5, uNight), pow(max(0.0, 1.0 - skR), 2.2) * uSkyStrength * uSkyFade);')
  );
  const mesh = new THREE.Points(g, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    setCamera: (local, strength) => {
      uCam.value.copy(local);
      uStrength.value = strength;
    },
  };
}

// ── 極光 ─────────────────────────────────────────────────────────────────────

/** 三道極光簾幕，黃昏起漸現、夜間最亮 */
export function auroraMesh(): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const N = 90;
  const H = 5;
  for (let b = 0; b < 3; b++) {
    const base = pos.length / 3;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const a = -2.5 + u * 3.0 + b * 0.35;
      const R = 9000 + b * 2600 + Math.sin(u * 9 + b * 2) * 900 + Math.sin(u * 23 + b) * 260;
      const x = Math.cos(a) * R;
      const z = Math.sin(a) * R;
      for (let j = 0; j <= H; j++) {
        const v = j / H;
        pos.push(x * (1 + v * 0.10), 3300 + b * 500 + v * 4200, z * (1 + v * 0.10));
        uv.push(u * 6 + b * 3.7, v);
      }
    }
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < H; j++) {
        const p = base + i * (H + 1) + j;
        idx.push(p, p + H + 1, p + H + 2, p, p + H + 2, p + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  edit(
    mat,
    'aurora',
    {},
    (s) => s.replace('void main() {', 'varying vec2 vSkUv;\nvoid main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkUv = uv;'),
    (s) =>
      s.replace('void main() {', 'varying vec2 vSkUv;\nvoid main() {').replace(
        '#include <color_fragment>',
        /* glsl */ `
float skU = vSkUv.x, skV = vSkUv.y;
float skWarp = texture2D(uSkyDetail, vec2(skU * 0.10 + uSkyTime * 0.0016, 0.21), 5.0).a;
float skRay = texture2D(uSkyDetail, vec2(skU * 0.62 + skWarp * 0.5 - uSkyTime * 0.004, 0.43 + uSkyTime * 0.0011)).a;
float skFine = texture2D(uSkyDetail, vec2(skU * 2.6 + skWarp * 1.2, 0.77 + uSkyTime * 0.003)).a;
float skFold = smoothstep(0.38, 0.60, texture2D(uSkyDetail, vec2(skU * 0.055 - uSkyTime * 0.0009, 0.09), 5.0).a);
float skTop = 0.35 + 0.65 * skRay;
skV = max(0.0, skV - 0.16 * skWarp);
float skBody = smoothstep(0.0, 0.07 + 0.08 * skFine, skV) * pow(max(0.0, 1.0 - skV / skTop), 1.6);
vec3 skCol = mix(vec3(0.10, 0.95, 0.55), vec3(0.10, 0.55, 0.95), smoothstep(0.08, 0.40, skV));
skCol = mix(skCol, vec3(0.75, 0.20, 0.85), smoothstep(0.35, 0.80, skV));
float skI = skBody * (0.35 + 0.65 * skRay) * (0.55 + 0.75 * skFine) * skFold;
diffuseColor = vec4(skCol * skI * 1.15, uSkyFade * mix(0.0, 1.0, pow(smoothstep(0.30, 1.0, uNight), 1.7)));`
      )
  );
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}

// ── 光環薄幕與祭壇光柱 ─────────────────────────────────────────────────────────

/** 光環中央的薄幕；pulse 為通過時的閃光（1 → 0） */
export function membraneMaterial(pulse: { value: number }, strength: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  return edit(
    mat,
    'membrane',
    { uPulse: pulse, uStrength: { value: strength } },
    (s) => s.replace('void main() {', 'varying vec2 vSkUv;\nvoid main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkUv = uv * 2.0 - 1.0;'),
    (s) =>
      s.replace('void main() {', 'varying vec2 vSkUv;\nuniform float uPulse;\nuniform float uStrength;\nvoid main() {').replace(
        '#include <color_fragment>',
        /* glsl */ `
float skR = length(vSkUv);
float skAng = atan(vSkUv.y, vSkUv.x);
// 螺旋擾動的水面感：兩層反向旋轉
vec2 skP = mat2(cos(uSkyTime * 0.05), sin(uSkyTime * 0.05), -sin(uSkyTime * 0.05), cos(uSkyTime * 0.05)) * vSkUv;
float skN1 = texture2D(uSkyDetail, skP * 0.22 + vec2(skR * 0.3, 0.0), 3.0).b;
float skN2 = texture2D(uSkyDetail, vSkUv * 0.62 - skP * 0.2 + uSkyTime * 0.006, 3.0).a;
float skWave = smoothstep(0.10, 0.0, abs(skN1 - 0.52 + (skN2 - 0.5) * 0.35));
float skRim = pow(skR, 7.0);
float skRing = smoothstep(0.09, 0.0, abs(skR - (1.0 - uPulse) * 1.05)) * uPulse;
vec3 skCol = mix(vec3(0.12, 0.75, 1.0), vec3(0.62, 0.42, 1.1), smoothstep(0.2, 0.9, skN2 + 0.25 * sin(skAng * 3.0 + uSkyTime * 0.4)));
float skI = (skWave * 0.20 + 0.05 + skRim * 0.75) * mix(0.55, 0.95, uNight) * uStrength + skRing * 2.6 + uPulse * uPulse * 0.8;
diffuseColor = vec4(skCol * skI, step(skR, 1.0) * uSkyFade);`
      )
  );
}

/** 祭壇光柱：以圓柱側面視角衰減模擬體積光 */
export function beamMesh(radius: number, height: number): THREE.Mesh {
  const g = new THREE.CylinderGeometry(radius * 1.5, radius, height, 24, 1, true);
  g.translate(0, height / 2, 0);
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  edit(
    mat,
    'beam',
    {},
    (s) =>
      s
        .replace('void main() {', 'varying vec2 vSkUv;\nvarying float vSkFace;\nvoid main() {')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSkUv = uv;\nvSkFace = abs(dot(normalize(normalMatrix * normal), normalize(mvPosition.xyz)));'),
    (s) =>
      s.replace('void main() {', 'varying vec2 vSkUv;\nvarying float vSkFace;\nvoid main() {').replace(
        '#include <color_fragment>',
        /* glsl */ `
float skN = texture2D(uSkyDetail, vec2(vSkUv.x * 2.0, vSkUv.y * 0.6 - uSkyTime * 0.012)).a;
float skI = pow(clamp(vSkFace, 0.0, 1.0), 2.5) * pow(1.0 - vSkUv.y, 1.5) * (0.55 + 0.8 * skN) * smoothstep(0.0, 0.01, vSkUv.y);
diffuseColor = vec4(mix(vec3(0.35, 0.95, 1.0), vec3(1.0, 0.85, 0.5), 0.35) * skI * mix(0.16, 0.42, uNight), uSkyFade);`
      )
  );
  return new THREE.Mesh(g, mat);
}

// ── 光羽群 ───────────────────────────────────────────────────────────────────

/** 成群盤旋的光羽：軌道與拍翅都在頂點著色器計算 */
export function wingMesh(source: THREE.BufferGeometry, count: number, flocks: ReadonlyArray<{ x: number; y: number; z: number; r: number }>): THREE.InstancedMesh {
  const r = rand(911);
  const g = source.clone();
  const a = new Float32Array(count * 4);
  const c = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const f = flocks[i % flocks.length];
    a.set([r(), r(), r(), 3.2 + r() * 3.4], i * 4);
    c.set([f.x, f.y, f.z, f.r * (0.65 + 0.6 * r())], i * 4);
  }
  g.setAttribute('skWa', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('skWc', new THREE.InstancedBufferAttribute(c, 4));
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  edit(
    mat,
    'wing',
    {},
    (s) =>
      s
        .replace('void main() {', 'attribute vec4 skWa;\nattribute vec4 skWc;\nvarying float vSkTip;\nvoid main() {')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
float skTh = uSkyTime * (0.050 + 0.018 * skWa.x) + skWa.x * 1.9 + floor(skWa.y * 3.0) * 2.094;
float skRad = skWc.w * (1.0 + 0.10 * sin(skTh * 3.0 + skWa.z * 6.283));
vec3 skAt = skWc.xyz + vec3(cos(skTh) * skRad, (skWa.z - 0.5) * 90.0 + sin(skTh * 2.0 + skWa.y * 9.0) * 26.0, sin(skTh) * skRad);
vec3 skFwd = normalize(vec3(-sin(skTh), 0.12 * cos(skTh * 2.0), cos(skTh)));
vec3 skSide = normalize(cross(skFwd, vec3(0.0, 1.0, 0.0)));
vec3 skUp = cross(skSide, skFwd);
float skFlap = sin(uSkyTime * (5.0 + 2.0 * skWa.y) + skWa.z * 30.0);
vec3 skP = position * skWa.w * 2.0;
skP.y += abs(skP.x) * skFlap * 0.75;
vec3 transformed = skAt + skSide * skP.x + skUp * skP.y - skFwd * skP.z;
vSkTip = abs(position.x) * 2.0;`
        ),
    (s) =>
      s
        .replace('void main() {', 'varying float vSkTip;\nvoid main() {')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(vec3(1.0, 0.95, 0.80), vec3(0.30, 1.0, 1.15), vSkTip) * mix(1.05, 2.4, uNight) * uSkyFade;')
  );
  const mesh = new THREE.InstancedMesh(g, mat, count);
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, m);
  mesh.frustumCulled = false;
  return mesh;
}

