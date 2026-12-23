// V4 全島植被：依相機位置散布樹木的串流系統（取代原本只在主機場周邊兩區的圓錐樹）。
//
// 運作方式（細節見 docs/vegetation-v4.md）：
// 1. 地面切成 192 m 的格子；相機周圍「遠景距離」內的格子才產生樹木，離開後釋放。
//    每格先以 24 m 取樣地表分類、衛星植被度、坡度算密度，再以 8 m 間距（加抖動）的候選點
//    依雜湊值決定是否長樹，同一位置每次結果相同。
// 2. 樹根高度取自畫面上實際的地形網格（TerrainStreamer.surfaceHeight），地形換細節層級時重算。
// 3. 近景：每個樹種一個實例化網格（3D 模型）；遠景：一個實例化面片網格，取樣烘焙好的圖集。
//    近遠景之間、遠景外緣都以螢幕抖動淡入淡出；遠景依距離逐步疏化並放大樹冠，維持覆蓋感。
// 4. 每幀只花固定時間（約 2.5 ms）產生新格子，避免卡頓。

import * as THREE from 'three';
import {
  LANDCOVER,
  getAirportBlendFactor,
  getTerrainTilesInfo,
  isInAirportSite,
  isInLandmarkSite,
  isInAnyRunwayCorridor,
  sampleLandcover,
} from '../../sim/terrainData';
import { applyFarShadow } from '../engine/farShadow';
import type { TerrainStreamer } from '../terrainStreamer';
import { SatelliteVegMask } from './satelliteVegMask';
import { bakeImpostorAtlas, buildTreeModels, type TreeModel } from './treeModels';
import { SPECIES_COUNT, hash2, heightFactor, packRgb, pickSpecies, treeDensity, type SiteSample } from './vegetationRules';

export interface VegetationSettings {
  enabled: boolean;
  /** 3D 近景樹的距離（公尺）；0 = 只用遠景面片 */
  nearM: number;
  /** 遠景面片的最遠距離（公尺） */
  farM: number;
  /** 密度倍率 0～1 */
  density: number;
}

export const VEGETATION_OFF: Readonly<VegetationSettings> = { enabled: false, nearM: 0, farM: 0, density: 0 };
/** 軟體繪製（CI 煙霧測試）：保留功能但縮小範圍，避免拖慢 */
export const VEGETATION_SOFTWARE_GL: Readonly<VegetationSettings> = { enabled: true, nearM: 200, farM: 1200, density: 0.5 };

export const CELL_M = 192;
const CAND_M = 8;
const CAND_PER_SIDE = CELL_M / CAND_M; // 24
const SUB_M = 24;
const SUB_N = CELL_M / SUB_M + 1; // 9×9 取樣
const BLOCK = 64;
const GEN_BUDGET_MS = 2.5;
/** 植被在不透明物件之後繪製（透明物件 renderOrder 另行排序，不受影響） */
export const VEGETATION_RENDER_ORDER = 1;
const REBASE_M = 12000;
/** 遠景疏化：保留比例 = clamp((參考距離 / 距離)^指數, 下限, 1)；參考距離 = max(nearM, 250) × 1.6 */
const KEEP_EXP = 1.45;
const KEEP_MIN = 0.1;
/** 遠景格子依「格子最近距離的保留比例」分級；超過該級才重寫內容 */
const KEEP_LEVELS = [1, 0.7, 0.5, 0.35, 0.25, 0.18, 0.13, 0.1];

interface Cell {
  cx: number;
  cz: number;
  dist: number;
  state: 'new' | 'ready' | 'empty';
  retryAt: number;
  n: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  aux: Float32Array; // 每棵 4 個：rot、hue、bright、species + rank×0.99
  scale: Float32Array;
  species: Uint8Array;
  rank: Float32Array;
  maskLevel: number;
  near: number[][] | null;
  mid: number[] | null;
  midLevel: number;
  heightDirty: boolean;
  regen: boolean;
}

/** 固定容量的實例緩衝；以 64 個為一塊配置給格子，用不到的位置縮放為 0 */
class InstancePool {
  readonly geo: THREE.InstancedBufferGeometry;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aAux: THREE.InstancedBufferAttribute;
  private readonly free: number[] = [];
  private readonly used: Uint8Array;
  private high = 0;
  private dirty = false;

  constructor(base: THREE.BufferGeometry, readonly capacity: number) {
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    for (const [name, attr] of Object.entries(base.attributes)) this.geo.setAttribute(name, attr);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aAux = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aAux.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iAux', this.aAux);
    this.geo.instanceCount = 0;
    const blocks = capacity / BLOCK;
    this.used = new Uint8Array(blocks);
    for (let b = blocks - 1; b >= 0; b--) this.free.push(b);
  }

  get count(): number {
    return this.high * BLOCK;
  }

  alloc(n: number): number[] | null {
    const need = Math.ceil(n / BLOCK);
    if (need === 0) return [];
    if (need > this.free.length) return null;
    const out: number[] = [];
    // free 維持由大到小排序，pop() 取到編號最小的區塊，讓 instanceCount 盡量小
    for (let i = 0; i < need; i++) {
      const b = this.free.pop()!;
      this.used[b] = 1;
      out.push(b);
      if (b + 1 > this.high) this.high = b + 1;
    }
    return out;
  }

  release(blocks: number[]): void {
    for (const b of blocks) {
      this.used[b] = 0;
      this.insertFree(b);
      const off = b * BLOCK * 4;
      this.aPos.array.fill(0, off, off + BLOCK * 4);
      this.mark(b);
    }
    while (this.high > 0 && !this.used[this.high - 1]) this.high--;
  }

  /** 以二分搜尋插入 free（由大到小），不必每次配置都排序整個串列 */
  private insertFree(b: number): void {
    const f = this.free;
    let lo = 0;
    let hi = f.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (f[mid] > b) lo = mid + 1;
      else hi = mid;
    }
    f.splice(lo, 0, b);
  }

  /** 寫入第 i 個實例（i 為該格子區塊串列中的序號） */
  write(blocks: number[], i: number, x: number, y: number, z: number, s: number, a0: number, a1: number, a2: number, a3: number): void {
    const slot = blocks[(i / BLOCK) | 0] * BLOCK + (i % BLOCK);
    const p = this.aPos.array as Float32Array;
    const a = this.aAux.array as Float32Array;
    const k = slot * 4;
    p[k] = x;
    p[k + 1] = y;
    p[k + 2] = z;
    p[k + 3] = s;
    a[k] = a0;
    a[k + 1] = a1;
    a[k + 2] = a2;
    a[k + 3] = a3;
  }

  /** 把格子區塊中第 n 個之後的位置清空（縮放 0） */
  clearTail(blocks: number[], n: number): void {
    const p = this.aPos.array as Float32Array;
    for (let i = n; i < blocks.length * BLOCK; i++) {
      const slot = blocks[(i / BLOCK) | 0] * BLOCK + (i % BLOCK);
      p[slot * 4 + 3] = 0;
    }
    for (const b of blocks) this.mark(b);
  }

  mark(block: number): void {
    this.aPos.addUpdateRange(block * BLOCK * 4, BLOCK * 4);
    this.aAux.addUpdateRange(block * BLOCK * 4, BLOCK * 4);
    this.dirty = true;
  }

  flush(): void {
    this.geo.instanceCount = this.count;
    if (!this.dirty) return;
    this.aPos.needsUpdate = true;
    this.aAux.needsUpdate = true;
    this.dirty = false;
  }

  clearAll(): void {
    this.free.length = 0;
    for (let b = this.used.length - 1; b >= 0; b--) {
      this.used[b] = 0;
      this.free.push(b);
    }
    this.high = 0;
    (this.aPos.array as Float32Array).fill(0);
    this.aPos.clearUpdateRanges();
    this.aAux.clearUpdateRanges();
    this.aPos.needsUpdate = true;
    this.geo.instanceCount = 0;
  }

  dispose(): void {
    this.geo.dispose();
  }
}

/** 共用的實例 GLSL：位置、旋轉、色調、淡入淡出與遠距陰影所需的變數 */
const COMMON_VERTEX_PARS = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iAux;
uniform vec3 uVegCam;
uniform float uVegTime;
uniform vec4 uVegFade;
varying float vVegFade;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
`;
const COMMON_FRAGMENT_PARS = /* glsl */ `
varying float vVegFade;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
`;
/** 交錯梯度雜訊（Jimenez 2014）：螢幕抖動淡出，不需排序透明 */
const DITHER = /* glsl */ `
  float vegDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (vegDither > vVegFade) discard;
`;
/** 衛星色調：iAux.y 為壓縮的 sRGB（−1 = 沒有影像），樹冠顏色往影像顏色靠攏 */
const UNPACK = /* glsl */ `
uniform float uVegSatGain;
vec3 vegUnpack(float p) {
  float r = floor(p / 65536.0);
  float g = floor((p - r * 65536.0) / 256.0);
  float b = p - r * 65536.0 - g * 256.0;
  return pow(vec3(r, g, b) / 255.0, vec3(2.2));
}
`;
/** 樹冠向影像顏色靠攏的比例 */
const SAT_MIX = 0.8;
/** 色調倍率上限：影像偏白（薄霧、農地）時樹冠不至於發白 */
const SAT_RATIO_MAX = 1.35;

/** 影像顏色是含陰影的樹冠平均（比受光的樹冠暗），乘上增益後再混合 */
const SAT_GAIN = 1.9;

function vegUniforms() {
  return {
    uVegCam: { value: new THREE.Vector3() },
    uVegTime: { value: 0 },
    uVegFade: { value: new THREE.Vector4() },
    uVegSatGain: { value: SAT_GAIN },
  };
}

function nearMaterial(model: TreeModel, shared: ReturnType<typeof vegUniforms>, leaf: THREE.IUniform): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    side: model.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uVegLeaf: leaf });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON_VERTEX_PARS}\n${UNPACK}\nattribute float vegLeaf;\nuniform vec3 uVegLeaf[${SPECIES_COUNT}];`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float vegC = cos(iAux.x);
        float vegS = sin(iAux.x);
        mat3 vegRot = mat3(vegC, 0.0, -vegS, 0.0, 1.0, 0.0, vegS, 0.0, vegC);
        objectNormal = vegRot * objectNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vegRot * (position * iPos.w);
        // 微風：越高擺動越大（樹根不動）
        float vegHgt = position.y * iPos.w;
        float vegPh = uVegTime * 1.1 + iPos.x * 0.031 + iPos.z * 0.027;
        transformed.xz += vec2(sin(vegPh), cos(vegPh * 0.83)) * 0.0008 * vegHgt * vegHgt;
        transformed += iPos.xyz;
        float vegD = distance(iPos.xyz, uVegCam);
        vVegFade = (1.0 - smoothstep(uVegFade.x, uVegFade.y, vegD)) * step(0.001, iPos.w);`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vColor.rgb *= iAux.z;
        if (iAux.y >= 0.0 && vegLeaf > 0.0) {
          vec3 vegRatio = clamp(vegUnpack(iAux.y) * uVegSatGain / uVegLeaf[int(floor(iAux.w))], vec3(0.45), vec3(${SAT_RATIO_MAX.toFixed(2)}));
          vColor.rgb *= mix(vec3(1.0), vegRatio, ${SAT_MIX.toFixed(2)});
        }`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON_FRAGMENT_PARS}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${DITHER}`);
    applyFarShadow(shader);
  };
  mat.customProgramCacheKey = () => `veg-near-v3-${model.doubleSided ? 2 : 1}`;
  return mat;
}

function midMaterial(shared: ReturnType<typeof vegUniforms>, extra: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, extra);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${COMMON_VERTEX_PARS}
        ${UNPACK}
        attribute vec2 vegCorner;
        uniform vec4 uVegDims[${SPECIES_COUNT}];
        uniform vec3 uVegLeaf[${SPECIES_COUNT}];
        uniform vec3 uVegKeep;
        varying vec2 vVegUv;
        varying float vVegSp;
        varying float vVegTop;
        varying vec3 vVegTint;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `int vegSp = int(floor(iAux.w));
        float vegRank = fract(iAux.w);
        vec4 vegDim = uVegDims[vegSp];
        float vegD = distance(iPos.xyz, uVegCam);
        float vegKeep = clamp(pow(uVegKeep.x / max(vegD, 1.0), uVegKeep.y), uVegKeep.z, 1.0);
        float vegScale = iPos.w * pow(vegKeep, -0.3);
        vec3 vegMid = iPos.xyz + vec3(0.0, vegDim.x * 0.5 * vegScale, 0.0);
        vec3 vegToCam = normalize(uVegCam - vegMid);
        float vegTop = smoothstep(0.5, 0.82, vegToCam.y);
        vec3 vegRight = normalize(cross(vec3(0.0, 1.0, 0.0), vegToCam) + vec3(1e-4, 0.0, 0.0));
        vec3 vegUp = cross(vegToCam, vegRight);
        // 假球面法線：面片中央朝向相機、邊緣朝外，受光近似樹冠體積
        vec3 objectNormal = normalize(vegRight * (vegCorner.x - 0.5) * 1.4 + vegUp * (vegCorner.y - 0.5) * 1.1 + vegToCam * 0.75 + vec3(0.0, 0.25, 0.0));`
      )
      .replace(
        '#include <begin_vertex>',
        `float vegHalfW = vegDim.y * 0.5 * vegScale;
        float vegH = mix(vegDim.x, vegDim.y, vegTop) * vegScale;
        vec3 vegCenter = iPos.xyz + vec3(0.0, mix(vegDim.x * 0.5, vegDim.z, vegTop) * vegScale, 0.0);
        vec3 transformed = vegCenter + vegRight * (vegCorner.x - 0.5) * 2.0 * vegHalfW + vegUp * (vegCorner.y - 0.5) * vegH;
        float vegIn = smoothstep(uVegFade.x, uVegFade.y, vegD);
        float vegOut = 1.0 - smoothstep(uVegFade.z, uVegFade.w, vegD);
        float vegThin = 1.0 - smoothstep(vegKeep * 0.8, vegKeep, vegRank);
        vVegFade = vegIn * vegOut * vegThin * step(0.001, iPos.w);
        if (vVegFade < 0.002) transformed = iPos.xyz;
        vVegUv = vegCorner;
        vVegSp = float(vegSp);
        vVegTop = vegTop;
        vVegTint = vec3(iAux.z);
        if (iAux.y >= 0.0) {
          vec3 vegRatio = clamp(vegUnpack(iAux.y) * uVegSatGain / uVegLeaf[vegSp], vec3(0.45), vec3(${SAT_RATIO_MAX.toFixed(2)}));
          vVegTint *= mix(vec3(1.0), vegRatio, ${SAT_MIX.toFixed(2)});
        }`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${COMMON_FRAGMENT_PARS}
        uniform sampler2D uVegAtlas;
        varying vec2 vVegUv;
        varying float vVegSp;
        varying float vVegTop;
        varying vec3 vVegTint;`
      )
      .replace(
        '#include <map_fragment>',
        `{
          // 欄內縮半個像素以上，避免取樣到相鄰樹種或另一列
          vec2 vegIn = clamp(vVegUv, vec2(0.006), vec2(0.994));
          vec2 vegA = vec2((vVegSp + vegIn.x) * ${(1 / SPECIES_COUNT).toFixed(6)}, vegIn.y * 0.5);
          vec4 vegSide = texture2D(uVegAtlas, vegA);
          vec4 vegTopC = texture2D(uVegAtlas, vegA + vec2(0.0, 0.5));
          vec4 vegCol = mix(vegSide, vegTopC, vVegTop);
          diffuseColor.rgb *= vegCol.rgb * vVegTint;
          diffuseColor.a = vegCol.a;
        }`
      )
      .replace(
        '#include <alphatest_fragment>',
        `if (diffuseColor.a < 0.42) discard;
        ${DITHER}
        diffuseColor.a = 1.0;`
      );
    applyFarShadow(shader);
  };
  mat.customProgramCacheKey = () => 'veg-mid-v2';
  return mat;
}

function quadGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // 位置只用於邊界計算（實際頂點由著色器依 vegCorner 展開）
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('vegCorner', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export interface VegetationStats {
  cells: number;
  pending: number;
  nearInstances: number;
  midInstances: number;
  /** 最近產生格子的平均耗時（毫秒／格，指數移動平均） */
  genMsPerCell: number;
}

export class VegetationSystem {
  readonly group = new THREE.Group();
  private readonly models: TreeModel[];
  private readonly mask = new SatelliteVegMask();
  private readonly shared = vegUniforms();
  private readonly midShared = vegUniforms();
  private readonly midExtra: Record<string, THREE.IUniform>;
  private readonly nearPools: InstancePool[];
  private readonly midPool: InstancePool;
  private readonly nearMeshes: THREE.Mesh[] = [];
  private readonly midMesh: THREE.Mesh;
  private readonly cells = new Map<string, Cell>();
  private settings: VegetationSettings = { ...VEGETATION_OFF };
  private atlas: THREE.WebGLRenderTarget | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly anchor = new THREE.Vector3(Infinity, 0, Infinity);
  private readonly lastScan = new THREE.Vector3(Infinity, 0, Infinity);
  private scanAge = Infinity;
  private readonly heightQueue = new Set<Cell>();
  private readonly materials: THREE.Material[] = [];
  private time = 0;
  private genMs = 0;
  private readonly sub = {
    h: new Float32Array(SUB_N * SUB_N),
    d: new Float32Array(SUB_N * SUB_N),
    cover: new Uint8Array(SUB_N * SUB_N),
    veg: new Float32Array(SUB_N * SUB_N),
    canopy: new Float32Array(SUB_N * SUB_N),
    r: new Float32Array(SUB_N * SUB_N),
    g: new Float32Array(SUB_N * SUB_N),
    b: new Float32Array(SUB_N * SUB_N),
  };

  constructor(private readonly terrain: TerrainStreamer, nearCapacity = 49152, midCapacity = 327680) {
    this.group.name = 'Vegetation';
    this.group.userData.noFarShadow = true;
    this.models = buildTreeModels();
    this.nearPools = this.models.map((m) => new InstancePool(m.geometry, nearCapacity));
    const leafUniform = { value: this.models.map((m) => new THREE.Vector3(m.foliage.r, m.foliage.g, m.foliage.b)) };
    this.models.forEach((m, s) => {
      const mat = nearMaterial(m, this.shared, leafUniform);
      this.materials.push(mat);
      const mesh = new THREE.Mesh(this.nearPools[s].geo, mat);
      mesh.name = `Vegetation_Near_${s}`;
      mesh.frustumCulled = false;
      // S5：樹葉片段著色器有 discard，Apple 等分塊式 GPU 無法提前剔除；排在地形與建築之後畫，
      // 被遮住的像素先由深度測試擋掉（實測台北進場關植被 P95 65→44 ms）
      mesh.renderOrder = VEGETATION_RENDER_ORDER;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.userData.noFarShadow = true;
      this.nearMeshes.push(mesh);
      this.group.add(mesh);
    });
    const dims = this.models.map((m) => new THREE.Vector4(m.height, m.width, m.crownY, 0));
    this.midExtra = {
      uVegAtlas: { value: null },
      uVegDims: { value: dims },
      uVegLeaf: leafUniform,
      uVegKeep: { value: new THREE.Vector3(400, KEEP_EXP, KEEP_MIN) },
    };
    this.midPool = new InstancePool(quadGeometry(), midCapacity);
    const midMat = midMaterial(this.midShared, this.midExtra);
    this.materials.push(midMat);
    this.midMesh = new THREE.Mesh(this.midPool.geo, midMat);
    this.midMesh.name = 'Vegetation_Far';
    this.midMesh.frustumCulled = false;
    this.midMesh.renderOrder = VEGETATION_RENDER_ORDER;
    this.midMesh.userData.noFarShadow = true;
    this.midMesh.visible = false;
    this.group.add(this.midMesh);
    this.group.visible = false;

    terrain.onSatelliteImage((id, image, frame) => this.mask.ingest(id, image, frame));
    this.mask.onUpdate((id, frame) => {
      const level = id === 'overview' ? 0 : id.startsWith('region:') ? 1 : 2;
      this.forCellsIn(frame.min_x, frame.min_z, frame.max_x, frame.max_z, (c) => {
        if (c.state !== 'new' && c.maskLevel < level) c.regen = true;
      });
    });
    terrain.onSurfaceChanged((r) => {
      this.forCellsIn(r.minX, r.minZ, r.maxX, r.maxZ, (c) => {
        if (c.state === 'ready') {
          c.heightDirty = true;
          this.heightQueue.add(c);
        }
      });
    });
  }

  /** 烘焙遠景圖集（需要繪製器；WebGL 環境遺失恢復後再呼叫一次） */
  prepare(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
    if (!this.settings.enabled) return;
    this.atlas = bakeImpostorAtlas(renderer, this.models, this.atlas ?? undefined);
    this.midExtra.uVegAtlas.value = this.atlas.texture;
  }

  apply(settings: VegetationSettings): void {
    const prev = this.settings;
    this.settings = { ...settings };
    const changed =
      prev.enabled !== settings.enabled ||
      prev.nearM !== settings.nearM ||
      prev.farM !== settings.farM ||
      prev.density !== settings.density;
    if (!changed) return;
    this.clearAll();
    this.group.visible = settings.enabled;
    if (settings.enabled && !this.atlas && this.renderer) this.prepare(this.renderer);
    const near = Math.max(0, settings.nearM);
    // 近景在 [0.85, 1] × nearM 淡出，遠景同一區間淡入；遠景在 [0.85, 1] × farM 淡出
    this.shared.uVegFade.value.set(near * 0.85, Math.max(near, 1), 0, 0);
    if (near > 0) this.midShared.uVegFade.value.set(near * 0.85, near, settings.farM * 0.85, settings.farM);
    else this.midShared.uVegFade.value.set(-2, -1, settings.farM * 0.85, settings.farM);
    (this.midExtra.uVegKeep.value as THREE.Vector3).set(Math.max(near, 250) * 1.6, KEEP_EXP, KEEP_MIN);
    for (const m of this.nearMeshes) m.visible = near > 0;
    this.midMesh.visible = settings.enabled;
  }

  private clearAll(): void {
    this.cells.clear();
    this.heightQueue.clear();
    for (const p of this.nearPools) p.clearAll();
    this.midPool.clearAll();
    this.anchor.set(Infinity, 0, Infinity);
    this.lastScan.set(Infinity, 0, Infinity);
  }

  private forCellsIn(minX: number, minZ: number, maxX: number, maxZ: number, fn: (c: Cell) => void): void {
    const x0 = Math.floor(minX / CELL_M);
    const x1 = Math.floor(maxX / CELL_M);
    const z0 = Math.floor(minZ / CELL_M);
    const z1 = Math.floor(maxZ / CELL_M);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > this.cells.size * 2) {
      for (const c of this.cells.values()) if (c.cx >= x0 && c.cx <= x1 && c.cz >= z0 && c.cz <= z1) fn(c);
      return;
    }
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = this.cells.get(`${cx}_${cz}`);
        if (c) fn(c);
      }
    }
  }

  getStats(): VegetationStats {
    let pending = 0;
    for (const c of this.cells.values()) if (c.state === 'new' || c.regen) pending++;
    return {
      cells: this.cells.size,
      pending,
      nearInstances: this.nearPools.reduce((s, p) => s + p.count, 0),
      midInstances: this.midPool.count,
      genMsPerCell: Math.round(this.genMs * 100) / 100,
    };
  }

  update(cam: THREE.Vector3, dt: number): void {
    if (!this.settings.enabled) return;
    this.time += dt;
    const { farM, nearM } = this.settings;
    // 原點：每 12 km 重設一次，讓實例座標保持小數值（浮點精度）
    if (!Number.isFinite(this.anchor.x) || Math.hypot(cam.x - this.anchor.x, cam.z - this.anchor.z) > REBASE_M) {
      this.clearAll();
      this.anchor.set(Math.round(cam.x / CELL_M) * CELL_M, 0, Math.round(cam.z / CELL_M) * CELL_M);
      this.group.position.copy(this.anchor);
      this.group.updateMatrixWorld(true);
    }
    const rel = this.shared.uVegCam.value.set(cam.x - this.anchor.x, cam.y, cam.z - this.anchor.z);
    this.midShared.uVegCam.value.copy(rel);
    this.shared.uVegTime.value = this.time;
    this.midShared.uVegTime.value = this.time;

    const groundY = this.terrain.surfaceHeight(cam.x, cam.z) ?? 0;
    const agl = Math.max(0, cam.y - groundY);
    const reach = farM + CELL_M;

    // 1. 每移動 48 m 或 0.5 秒掃描一次：加入範圍內的新格子、移除過遠的格子、更新距離
    this.scanAge += dt;
    if (this.scanAge > 0.5 || Math.hypot(cam.x - this.lastScan.x, cam.z - this.lastScan.z) > 48) {
      this.scanAge = 0;
      this.lastScan.copy(cam);
      if (agl < reach) {
        const hr = Math.sqrt(Math.max(0, reach * reach - agl * agl));
        const x0 = Math.floor((cam.x - hr) / CELL_M);
        const x1 = Math.floor((cam.x + hr) / CELL_M);
        const z0 = Math.floor((cam.z - hr) / CELL_M);
        const z1 = Math.floor((cam.z + hr) / CELL_M);
        for (let cz = z0; cz <= z1; cz++) {
          for (let cx = x0; cx <= x1; cx++) {
            const key = `${cx}_${cz}`;
            if (this.cells.has(key)) continue;
            const d = this.cellDistance(cx, cz, cam, groundY);
            if (d - CELL_M * 0.71 > farM) continue;
            this.cells.set(key, this.newCell(cx, cz));
          }
        }
      }
      for (const [key, c] of this.cells) {
        c.dist = this.cellDistance(c.cx, c.cz, cam, groundY);
        if (c.dist - CELL_M * 0.71 > farM * 1.08) {
          this.releaseCell(c);
          this.cells.delete(key);
          this.heightQueue.delete(c);
        }
      }
    }

    // 2. 產生新格子（近的優先），每幀限時
    const t0 = performance.now();
    const now = this.time;
    const todo: Cell[] = [];
    for (const c of this.cells.values()) if ((c.state === 'new' && c.retryAt <= now) || c.regen) todo.push(c);
    if (todo.length) {
      todo.sort((a, b) => a.dist - b.dist);
      for (const c of todo) {
        if (performance.now() - t0 > GEN_BUDGET_MS) break;
        if (c.regen) {
          this.releaseCell(c);
          c.regen = false;
        }
        const g0 = performance.now();
        this.generate(c);
        const ms = performance.now() - g0;
        if (c.state !== 'new') this.genMs = this.genMs ? this.genMs * 0.95 + ms * 0.05 : ms;
      }
    }

    // 3. 地形換細節層級後重算樹根高度
    for (const c of this.heightQueue) {
      if (performance.now() - t0 > GEN_BUDGET_MS * 1.6) break;
      this.heightQueue.delete(c);
      if (c.state === 'ready' && c.heightDirty) this.refreshHeights(c);
    }

    // 4. 依距離把格子放進近景／遠景緩衝
    const keepRef = Math.max(nearM, 250) * 1.6;
    for (const c of this.cells.values()) {
      if (c.state !== 'ready') continue;
      const dMin = Math.max(0, c.dist - CELL_M * 0.71);
      const dMax = c.dist + CELL_M * 0.71;
      const wantNear = nearM > 0 && dMin < nearM;
      if (wantNear && !c.near) this.fillNear(c);
      else if (!wantNear && c.near) this.releaseNear(c);
      const wantMid = dMax > nearM * 0.85 && dMin < farM;
      if (wantMid) {
        const keep = Math.min(1, Math.max(KEEP_MIN, Math.pow(keepRef / Math.max(dMin, 1), KEEP_EXP)));
        let level = 0;
        while (level < KEEP_LEVELS.length - 1 && KEEP_LEVELS[level + 1] >= keep) level++;
        if (!c.mid || c.midLevel !== level) this.fillMid(c, level);
      } else if (c.mid) this.releaseMid(c);
    }

    for (const p of this.nearPools) p.flush();
    this.midPool.flush();
  }

  private cellDistance(cx: number, cz: number, cam: THREE.Vector3, groundY: number): number {
    const x = (cx + 0.5) * CELL_M;
    const z = (cz + 0.5) * CELL_M;
    return Math.hypot(x - cam.x, z - cam.z, cam.y - groundY);
  }

  private newCell(cx: number, cz: number): Cell {
    return {
      cx,
      cz,
      dist: Infinity,
      state: 'new',
      retryAt: 0,
      n: 0,
      px: new Float32Array(0),
      py: new Float32Array(0),
      pz: new Float32Array(0),
      aux: new Float32Array(0),
      scale: new Float32Array(0),
      species: new Uint8Array(0),
      rank: new Float32Array(0),
      maskLevel: -1,
      near: null,
      mid: null,
      midLevel: -1,
      heightDirty: false,
      regen: false,
    };
  }

  private tileKey(x: number, z: number): string | null {
    const t = getTerrainTilesInfo();
    if (!t) return null;
    return `${Math.floor((x - t.origin_x) / t.tile_size_m)}_${Math.floor((z - t.origin_z) / t.tile_size_m)}`;
  }

  /** 產生一格的樹木；地形網格尚未建好時稍後重試 */
  private generate(c: Cell): void {
    const x0 = c.cx * CELL_M;
    const z0 = c.cz * CELL_M;
    const { h, d, cover, veg, canopy, r: sr, g: sg, b: sb } = this.sub;
    const tkey = this.tileKey(x0 + CELL_M / 2, z0 + CELL_M / 2);
    let maskLevel = 3;
    let any = false;
    let excludedSome = false;
    for (let j = 0; j < SUB_N; j++) {
      for (let i = 0; i < SUB_N; i++) {
        const x = x0 + i * SUB_M;
        const z = z0 + j * SUB_M;
        const y = this.terrain.surfaceHeight(x, z);
        if (y === null) {
          c.retryAt = this.time + 0.5;
          return;
        }
        const k = j * SUB_N + i;
        h[k] = y;
        cover[k] = sampleLandcover(x, z);
        const m = this.mask.sample(x, z, tkey);
        veg[k] = m ? m.veg : -1;
        canopy[k] = m ? m.canopy : -1;
        sr[k] = m ? m.r : -1;
        sg[k] = m ? m.g : 0;
        sb[k] = m ? m.b : 0;
        maskLevel = Math.min(maskLevel, m ? m.level : -1);
      }
    }
    const site: SiteSample = { cover: 0, veg: 0, canopy: 0, elevation: 0, slope: 0, z: 0 };
    for (let j = 0; j < SUB_N; j++) {
      for (let i = 0; i < SUB_N; i++) {
        const k = j * SUB_N + i;
        const x = x0 + i * SUB_M;
        const z = z0 + j * SUB_M;
        const hl = h[j * SUB_N + Math.max(0, i - 1)];
        const hr = h[j * SUB_N + Math.min(SUB_N - 1, i + 1)];
        const hu = h[Math.max(0, j - 1) * SUB_N + i];
        const hd = h[Math.min(SUB_N - 1, j + 1) * SUB_N + i];
        const wx = (i > 0 && i < SUB_N - 1 ? 2 : 1) * SUB_M;
        const wz = (j > 0 && j < SUB_N - 1 ? 2 : 1) * SUB_M;
        site.cover = cover[k];
        site.veg = veg[k];
        site.canopy = canopy[k];
        site.elevation = h[k];
        site.slope = Math.hypot((hr - hl) / wx, (hd - hu) / wz);
        site.z = z;
        let dens = treeDensity(site) * this.settings.density;
        if (dens > 0 && (getAirportBlendFactor(x, z) < 0.98 || isInAirportSite(x, z, 80) || isInAnyRunwayCorridor(x, z) || isInLandmarkSite(x, z, 5))) {
          dens = 0;
          excludedSome = true;
        }
        d[k] = dens;
        if (dens > 0) any = true;
      }
    }
    c.maskLevel = maskLevel === 3 ? -1 : maskLevel;
    if (!any) {
      c.state = 'empty';
      c.n = 0;
      return;
    }

    const max = CAND_PER_SIDE * CAND_PER_SIDE;
    const px = new Float32Array(max);
    const py = new Float32Array(max);
    const pz = new Float32Array(max);
    const scale = new Float32Array(max);
    const aux = new Float32Array(max * 4);
    const species = new Uint8Array(max);
    const rank = new Float32Array(max);
    let n = 0;
    const gx0 = c.cx * CAND_PER_SIDE;
    const gz0 = c.cz * CAND_PER_SIDE;
    for (let b = 0; b < CAND_PER_SIDE; b++) {
      for (let a = 0; a < CAND_PER_SIDE; a++) {
        const gx = gx0 + a;
        const gz = gz0 + b;
        const x = (gx + 0.1 + hash2(gx, gz, 11) * 0.8) * CAND_M;
        const z = (gz + 0.1 + hash2(gx, gz, 12) * 0.8) * CAND_M;
        const fi = (x - x0) / SUB_M;
        const fj = (z - z0) / SUB_M;
        const i0 = Math.min(SUB_N - 2, Math.floor(fi));
        const j0 = Math.min(SUB_N - 2, Math.floor(fj));
        const ti = fi - i0;
        const tj = fj - j0;
        const k = j0 * SUB_N + i0;
        const p = (d[k] * (1 - ti) + d[k + 1] * ti) * (1 - tj) + (d[k + SUB_N] * (1 - ti) + d[k + SUB_N + 1] * ti) * tj;
        if (hash2(gx, gz, 1) >= p) continue;
        if (excludedSome && (getAirportBlendFactor(x, z) < 0.98 || isInAirportSite(x, z, 80) || isInAnyRunwayCorridor(x, z) || isInLandmarkSite(x, z, 5))) continue;
        const y = this.terrain.surfaceHeight(x, z);
        if (y === null || y < 1.5) continue;
        // 樹種依最近的取樣點（地表分類不內插），高度用實際樹根高度
        const kn = Math.round(fj) * SUB_N + Math.round(fi);
        if (cover[kn] !== LANDCOVER.forest && cover[kn] !== LANDCOVER.alpine && cover[kn] !== LANDCOVER.farmland) continue;
        site.cover = cover[kn];
        site.veg = veg[kn];
        site.canopy = canopy[kn];
        site.elevation = y;
        site.z = z;
        const sp = pickSpecies(site, hash2(gx, gz, 2));
        px[n] = x - this.anchor.x;
        py[n] = y - 0.25;
        pz[n] = z - this.anchor.z;
        scale[n] = heightFactor(site, hash2(gx, gz, 3));
        species[n] = sp;
        rank[n] = hash2(gx, gz, 7);
        aux[n * 4] = hash2(gx, gz, 4) * Math.PI * 2;
        // 只有影像本身是植被時才取它的顏色（灰白的路面、屋頂、裸地不拿來染樹冠）
        const vegHere = (veg[k] * (1 - ti) + veg[k + 1] * ti) * (1 - tj) + (veg[k + SUB_N] * (1 - ti) + veg[k + SUB_N + 1] * ti) * tj;
        if (vegHere > 0.35 && sr[k] >= 0 && sr[k + 1] >= 0 && sr[k + SUB_N] >= 0 && sr[k + SUB_N + 1] >= 0) {
          const bil = (a: Float32Array) => (a[k] * (1 - ti) + a[k + 1] * ti) * (1 - tj) + (a[k + SUB_N] * (1 - ti) + a[k + SUB_N + 1] * ti) * tj;
          // 每棵樹的色調略有不同（約 ±8%），避免整片同色
          const hj = hash2(gx, gz, 5) * 2 - 1;
          aux[n * 4 + 1] = packRgb(bil(sr) * (1 + hj * 0.05), bil(sg) * (1 + hj * 0.02), bil(sb) * (1 - hj * 0.08));
        } else aux[n * 4 + 1] = -1;
        aux[n * 4 + 2] = 0.8 + hash2(gx, gz, 6) * 0.35;
        aux[n * 4 + 3] = sp + rank[n] * 0.99;
        n++;
      }
    }
    c.n = n;
    c.px = px.slice(0, n);
    c.py = py.slice(0, n);
    c.pz = pz.slice(0, n);
    c.scale = scale.slice(0, n);
    c.aux = aux.slice(0, n * 4);
    c.species = species.slice(0, n);
    c.rank = rank.slice(0, n);
    c.state = n > 0 ? 'ready' : 'empty';
    c.heightDirty = false;
  }

  private refreshHeights(c: Cell): void {
    c.heightDirty = false;
    for (let i = 0; i < c.n; i++) {
      const y = this.terrain.surfaceHeight(c.px[i] + this.anchor.x, c.pz[i] + this.anchor.z);
      if (y !== null) c.py[i] = y - 0.25;
    }
    if (c.near) {
      this.releaseNear(c);
      this.fillNear(c);
    }
    if (c.mid) this.fillMid(c, c.midLevel);
  }

  private fillNear(c: Cell): void {
    const counts = new Array(SPECIES_COUNT).fill(0);
    for (let i = 0; i < c.n; i++) counts[c.species[i]]++;
    const blocks: number[][] = [];
    for (let s = 0; s < SPECIES_COUNT; s++) {
      const b = this.nearPools[s].alloc(counts[s]);
      if (!b) {
        // 緩衝已滿：放棄這格的近景（遠景仍顯示）
        blocks.forEach((bb, ss) => this.nearPools[ss].release(bb));
        return;
      }
      blocks.push(b);
    }
    const idx = new Array(SPECIES_COUNT).fill(0);
    for (let i = 0; i < c.n; i++) {
      const s = c.species[i];
      const a = i * 4;
      this.nearPools[s].write(blocks[s], idx[s]++, c.px[i], c.py[i], c.pz[i], c.scale[i], c.aux[a], c.aux[a + 1], c.aux[a + 2], c.aux[a + 3]);
    }
    for (let s = 0; s < SPECIES_COUNT; s++) this.nearPools[s].clearTail(blocks[s], idx[s]);
    c.near = blocks;
  }

  private releaseNear(c: Cell): void {
    if (!c.near) return;
    c.near.forEach((b, s) => this.nearPools[s].release(b));
    c.near = null;
  }

  private fillMid(c: Cell, level: number): void {
    const keep = KEEP_LEVELS[level];
    let count = 0;
    for (let i = 0; i < c.n; i++) if (c.rank[i] < keep) count++;
    if (c.mid && Math.ceil(count / BLOCK) !== c.mid.length) this.releaseMid(c);
    if (!c.mid) {
      const b = this.midPool.alloc(count);
      if (!b) return;
      c.mid = b;
    }
    let j = 0;
    for (let i = 0; i < c.n; i++) {
      if (c.rank[i] >= keep) continue;
      const a = i * 4;
      this.midPool.write(c.mid, j++, c.px[i], c.py[i], c.pz[i], c.scale[i], c.aux[a], c.aux[a + 1], c.aux[a + 2], c.aux[a + 3]);
    }
    this.midPool.clearTail(c.mid, j);
    c.midLevel = level;
  }

  private releaseMid(c: Cell): void {
    if (!c.mid) return;
    this.midPool.release(c.mid);
    c.mid = null;
    c.midLevel = -1;
  }

  private releaseCell(c: Cell): void {
    this.releaseNear(c);
    this.releaseMid(c);
    c.state = 'new';
    c.retryAt = 0;
  }

  dispose(): void {
    for (const p of this.nearPools) p.dispose();
    this.midPool.dispose();
    for (const m of this.materials) m.dispose();
    for (const m of this.models) m.geometry.dispose();
    this.atlas?.dispose();
  }
}

