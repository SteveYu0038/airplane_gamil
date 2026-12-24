// V4 全島植被：依相機位置散布樹木的串流系統（取代原本只在主機場周邊兩區的圓錐樹）。
//
// 運作方式（細節見 docs/vegetation-v4.md）：
// 1. 地面切成 192 m 的格子；相機周圍「遠景距離」內的格子才產生樹木，離開後釋放。
//    每格先以 24 m 取樣地表分類、衛星植被度、坡度算密度，再以 8 m 間距（加抖動）的候選點
//    依雜湊值決定是否長樹，同一位置每次結果相同。
// 2. 樹根高度取自畫面上實際的地形網格（TerrainStreamer.surfaceHeight），地形換細節層級時重算。
// 3. 近景：每個樹種一個實例化網格（3D 模型）；遠景：一個實例化面片網格，取樣烘焙好的圖集。
//    近遠景之間、遠景外緣都以螢幕抖動淡入淡出；遠景依距離逐步疏化並放大樹冠，維持覆蓋感。
//    遠景的實例依位置分塊存放（farChunks.ts），鏡頭外的分塊整塊略過，內容分幀重寫。
// 4. 每幀只花固定時間（約 2.5 ms）產生新格子，避免卡頓。

import * as THREE from 'three';
import {
  LANDCOVER,
  getAirportBlendFactor,
  getTerrainTilesInfo,
  isleThemeAt,
  isInAirfield,
  isInLandmarkSite,
  isAtLakeLevel,
  isInAnyRunwayCorridor,
  regionIdAt,
  sampleDryland,
  sampleGroundCover,
  sampleTerrainHeight,
} from '../../sim/terrainData';
import { applyFarShadow } from '../engine/farShadow';
import type { TerrainStreamer } from '../terrainStreamer';
import { isNearLighthouse } from '../lighthouseSites';
import { isInPortYard } from '../portLayout';
import { cliffFoot, grassCover, marbleWeight, mountainCover, tdNoise } from '../mountainRules';
import { fieldTrees } from '../fieldGrid';
import { FarTreeChunks } from './farChunks';
import { NEAR_STEP_M, nearTileHeights, nearTileMask, nearTileOf } from './nearTiles';
import { SatelliteVegMask } from './satelliteVegMask';
import { keepShadeAlpha, registerShade, SHADE_ORDER, SHADE_OUTPUT } from '../atmosphere/shadeUnion';
import { sunState } from '../atmosphere/sunState';
import {
  FOLIAGE_COLS,
  FOLIAGE_MEAN,
  FOLIAGE_ROWS,
  FOLIAGE_TILE_PX,
  IMPOSTOR_AZIMUTHS,
  IMPOSTOR_CELL_PX,
  IMPOSTOR_ELEVATIONS,
  MODEL_COUNT,
  SPECIES_MODELS,
  bakeImpostorAtlas,
  buildTreeModels,
  type ImpostorAtlas,
  type TreeModel,
} from './treeModels';
import { isleDensity, islePick, isleScrub } from '../isles/isleFlora';
import { hash2, heightFactor, packRgb, pickScrub, pickSpecies, scrubDensity, townTreeDensity, treeDensity, treeFloor, Species, TREE_FLOOR_M, WIND_LEAN_ROT, type SiteSample } from './vegetationRules';

export interface VegetationSettings {
  enabled: boolean;
  /** 3D 近景樹的距離（公尺）；0 = 只用遠景面片 */
  nearM: number;
  /** 遠景面片的最遠距離（公尺） */
  farM: number;
  /** 密度倍率 0～1 */
  density: number;
}

/** 指定位置的樹（地標庭園、農田林帶等人工栽植）：世界座標與樹根高度由呼叫端決定，不隨地形重算 */
export interface PlantedTree {
  x: number;
  y: number;
  z: number;
  /** 樹高（公尺） */
  h: number;
  species: Species;
  /** 樹根改為隨地形（忽略 y），並避開房屋、道路與水面 */
  onGround?: boolean;
  /** 行道樹：呼叫端已避開房屋與道路，只檢查地面與水面（配合 onGround） */
  street?: boolean;
  /** 最低地面（公尺，配合 onGround）；未提供時行道樹 0.8、其他 TREE_FLOOR_M */
  floor?: number;
  /** 指定樹冠顏色（isleFlora.ts 的 vivid） */
  tint?: number;
}

export const VEGETATION_OFF: Readonly<VegetationSettings> = { enabled: false, nearM: 0, farM: 0, density: 0 };
/** 軟體繪製（CI 煙霧測試）：保留功能但縮小範圍，避免拖慢 */
export const VEGETATION_SOFTWARE_GL: Readonly<VegetationSettings> = { enabled: true, nearM: 90, farM: 1200, density: 0.5 };

/** 機場、進場走廊、地標、港區與燈塔周圍不長樹 */
function keepClear(x: number, z: number): boolean {
  return getAirportBlendFactor(x, z) < 0.98 || isInAirfield(x, z, AIRFIELD_GAP_M) || isInAnyRunwayCorridor(x, z) || isInLandmarkSite(x, z, 5) || isInPortYard(x, z, 5) || isNearLighthouse(x, z, 5);
}

export const CELL_M = 192;
const CAND_M = 8;
const CAND_PER_SIDE = CELL_M / CAND_M; // 24
const SUB_M = 24;
const SUB_N = CELL_M / SUB_M + 1; // 9×9 取樣
const BLOCK = 64;
/** 近景每棵樹數百個三角面，區塊尾端的空位也要算頂點；草地與停車場的樹稀疏，每格每種只有幾棵，用最小的區塊 */
const NEAR_BLOCK = 4;
const GEN_BUDGET_MS = 2.5;
/** 植被在不透明物件之後繪製（透明物件 renderOrder 另行排序，不受影響） */
export const VEGETATION_RENDER_ORDER = 1;
const REBASE_M = 12000;
/** 樹影的最遠距離（公尺）；密林的地面幾乎看不到，局部密度高於此值的樹不畫樹影 */
const SHADE_FAR_M = 900;
const SHADE_MAX_DENSITY = 0.8;
/** 枝葉貼圖（進入遊戲後背景下載；載入前不顯示樹木） */
const FOLIAGE_URL = '/textures/foliage_v02.webp';
const FOLIAGE_N_URL = '/textures/foliage_n_v02.webp';
const FOLIAGE_RETRY_S = 5;
const FOLIAGE_MAX_TRIES = 4;
/** 遠景疏化：保留比例 = clamp((參考距離 / 距離)^指數, 下限, 1)；參考距離＝遠景距離的 KEEP_REF 倍 */
const KEEP_REF = 0.225;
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
  /** 等待房屋配置的期限（遊戲時間，秒） */
  waitUntil?: number;
  /** 產生時是否已有房屋與道路、水面的資料；沒有的話，資料到了要重新產生 */
  hadTown: boolean;
  hadWater: boolean;
  n: number;
  /** 前 wild 棵為依規則散布的樹（樹根隨地形重算），其餘為指定位置的樹 */
  wild: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  aux: Float32Array; // 每棵 4 個：rot、hue、bright、模型索引 + rank×0.99
  /** 樹影：每棵 2 個坡度（x、z 方向），以及是否需要樹影（周圍不是密林） */
  slope: Float32Array;
  open: Uint8Array;
  scale: Float32Array;
  model: Uint8Array;
  rank: Float32Array;
  maskLevel: number;
  near: number[][] | null;
  /** 已放進近景緩衝的小塊（nearTiles.ts）；−1＝尚未判斷 */
  nearMask: number;
  /** 選到的小塊是否整塊都在近景範圍內（是的話，相機移動時不必重新挑選） */
  nearWhole: boolean;
  /** 各小塊樹根的高度範圍 */
  tileY: Float32Array;
  /** 已放進遠景分塊 */
  mid: boolean;
  shade: number[] | null;
  midLevel: number;
  heightDirty: boolean;
  regen: boolean;
}

/** 固定容量的實例緩衝；以固定數量（block）為一塊配置給格子，用不到的位置縮放為 0 */
class InstancePool {
  readonly geo: THREE.InstancedBufferGeometry;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aAux: THREE.InstancedBufferAttribute;
  private readonly free: number[] = [];
  private readonly used: Uint8Array;
  private high = 0;
  private dirty = false;

  constructor(base: THREE.BufferGeometry, readonly capacity: number, private readonly block = BLOCK) {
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
    const blocks = Math.floor(capacity / this.block);
    this.used = new Uint8Array(blocks);
    for (let b = blocks - 1; b >= 0; b--) this.free.push(b);
  }

  get count(): number {
    return this.high * this.block;
  }

  alloc(n: number): number[] | null {
    const need = Math.ceil(n / this.block);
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
      const off = b * this.block * 4;
      this.aPos.array.fill(0, off, off + this.block * 4);
    }
    while (this.high > 0 && !this.used[this.high - 1]) this.high--;
    this.dirty = true;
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
    const slot = blocks[(i / this.block) | 0] * this.block + (i % this.block);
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
    for (let i = n; i < blocks.length * this.block; i++) {
      const slot = blocks[(i / this.block) | 0] * this.block + (i % this.block);
      p[slot * 4 + 3] = 0;
    }
    this.dirty = true;
  }


  flush(): void {
    this.geo.instanceCount = this.count;
    if (!this.dirty) return;
    this.dirty = false;
    if (!this.high) return;
    // 使用中的整段一次上傳：逐塊改寫會讓驅動程式對同一個使用中的緩衝同步數十次
    for (const a of [this.aPos, this.aAux]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
      a.needsUpdate = true;
    }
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
varying vec3 vVegTint;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
`;
const COMMON_FRAGMENT_PARS = /* glsl */ `
varying float vVegFade;
varying vec3 vVegTint;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
// 葉片透光：背光面與逆光時，日光穿過葉片而偏黃亮；ao 為樹冠內部的遮蔽
vec3 vegSoft(vec3 c) { return mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 0.74) * vec3(1.13, 1.0, 0.80); }
vec3 vegTransmit(vec3 albedo, vec3 n, vec3 toCam, vec3 sun, vec3 sunColor, float ao) {
  float wrap = clamp(0.35 - dot(n, sun) * 0.65, 0.0, 1.0);
  float through = pow(max(dot(-toCam, sun), 0.0), 4.0);
  return sunColor * albedo * (vVegTint.x < 0.0 ? vec3(1.0) : vec3(1.15, 1.08, 0.55)) * wrap * (0.10 + 0.20 * through) * ao * ao;
}
`;
/** 交錯梯度雜訊（Jimenez 2014）：螢幕抖動淡出，不需排序透明 */
const DITHER_PARS = /* glsl */ `
float vegIgn(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;
/** 衛星色調：iAux.y 為壓縮的 sRGB（−1 = 沒有影像），樹冠顏色往影像顏色靠攏 */
const UNPACK = /* glsl */ `
uniform float uVegSatGain;
uniform vec3 uVegLeaf[${MODEL_COUNT}];
vec3 vegUnpack(float p) {
  float r = floor(p / 65536.0);
  float g = floor((p - r * 65536.0) / 256.0);
  float b = p - r * 65536.0 - g * 256.0;
  return pow(vec3(r, g, b) / 255.0, vec3(2.2));
}
vec3 vegTint(vec4 aux) {
  if (aux.y < -1.5) return -vegUnpack(-aux.y - 2.0) / uVegLeaf[int(floor(aux.w))]; // 指定的樹冠顏色（主題島的花樹、橄欖等）；負值讓片段著色器略過偏暖處理
  if (aux.y < 0.0) return vec3(1.0);
  return mix(vec3(1.0), clamp(vegUnpack(aux.y) * uVegSatGain / uVegLeaf[int(floor(aux.w))], vec3(0.45), vec3(SAT_RATIO_MAX)), SAT_MIX);
}
`;
/** 樹冠向影像顏色靠攏的比例 */
const SAT_MIX = 0.8;
/** 色調倍率上限：影像偏白（薄霧、農地）時樹冠不至於發白 */
const SAT_RATIO_MAX = 1.35;
const UNPACK_GLSL = UNPACK.replace('SAT_RATIO_MAX', SAT_RATIO_MAX.toFixed(2)).replace('SAT_MIX', SAT_MIX.toFixed(2));

/** 影像顏色是含陰影的樹冠平均（比受光的樹冠暗），乘上增益後再混合 */
const SAT_GAIN = 1.9;

/** 林色（線性）→ iAux.y 的位元組：著色器會再乘 SAT_GAIN，這裡先除掉並補償受光差異 */
const LEAF_TO_TREE = 1.36 / SAT_GAIN;
/** 陡坡的密林：樹根往下移，樹冠才會貼著坡面連成一片，不會從側面看到整排裸露的樹幹（公尺） */
const rootDrop = (sx: number, sz: number, treeM: number) => Math.min(0.24 * treeM, 2.6 * Math.max(0, Math.hypot(sx, sz) - 0.25));
const leafByte = (v: number) => 255 * Math.pow(Math.max(0, v * LEAF_TO_TREE), 1 / 2.2);

function vegUniforms() {
  return {
    uVegCam: { value: new THREE.Vector3() },
    uVegTime: { value: 0 },
    uVegFade: { value: new THREE.Vector4() },
    uVegSatGain: { value: SAT_GAIN },
  };
}

/** 葉叢整體接近粗糙散射面：降低反射與掠射反光，否則朝太陽方向的樹冠會泛白 */
const MATTE = /* glsl */ `#include <lights_physical_fragment>
  material.specularColor *= 0.45;
  material.specularF90 = 0.12;`;

/** 透光：放在燈光計算之後（tdFarShadow 由遠距陰影片段宣告） */
const transmit = (n: string, ao: string) => /* glsl */ `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
  reflectedLight.directDiffuse += vegTransmit(diffuseColor.rgb, ${n}, geometryViewDir, directionalLights[0].direction, directionalLights[0].color, ${ao}) * tdFarShadow;
#endif`;

/** 近景：樹幹＋枝葉卡片。以 alpha-to-coverage 讓葉緣在多重取樣時平滑 */
function nearMaterial(shared: ReturnType<typeof vegUniforms>, extra: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
  keepShadeAlpha(mat);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, extra);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON_VERTEX_PARS}\n${UNPACK_GLSL}\nattribute float vegLeaf;\nvarying vec2 vVegUv;\nvarying float vVegAo;`)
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
        // 微風：越高擺動越大（樹根不動），枝葉另有較快的小幅抖動
        float vegHgt = max(position.y, 0.0) * iPos.w;
        float vegPh = uVegTime * 1.1 + iPos.x * 0.031 + iPos.z * 0.027;
        transformed.xz += vec2(sin(vegPh), cos(vegPh * 0.83)) * 0.0008 * vegHgt * vegHgt;
        if (vegLeaf > 0.0) transformed += vec3(sin(uVegTime * 2.7 + position.x * 1.9 + iPos.x), 0.6 * sin(uVegTime * 3.3 + position.z * 2.3 + iPos.z), cos(uVegTime * 2.9 + position.y * 1.7)) * 0.035;
        transformed += iPos.xyz;
        float vegD = distance(iPos.xyz, uVegCam);
        vVegFade = (1.0 - smoothstep(uVegFade.x, uVegFade.y, vegD)) * step(0.001, iPos.w);
        if (vVegFade < 0.002) transformed = iPos.xyz;
        vVegUv = uv;
        vVegAo = vegLeaf;
        vVegTint = vec3(iAux.z) * (vegLeaf > 0.0 ? vegTint(iAux) : vec3(1.0));`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON_FRAGMENT_PARS}\n${DITHER_PARS}\nuniform sampler2D uFoliage;\nuniform sampler2D uFoliageN;\nvarying vec2 vVegUv;\nvarying float vVegAo;`)
      .replace(
        '#include <map_fragment>',
        `vec4 vegTex = texture2D(uFoliage, vVegUv);
        // mipmap 會讓葉緣的不透明度變低：依 mip 層級補回，遠處的樹才不會變稀疏
        vec2 vegTexel = fwidth(vVegUv) * vec2(${(FOLIAGE_COLS * FOLIAGE_TILE_PX).toFixed(1)}, ${(FOLIAGE_ROWS * FOLIAGE_TILE_PX).toFixed(1)});
        float vegMip = max(0.0, log2(max(vegTexel.x, vegTexel.y)));
        float vegAlpha = vegTex.a * (1.0 + vegMip * 0.2);
        diffuseColor.rgb *= (vVegTint.x < 0.0 ? vec3(dot(vegTex.rgb, vec3(0.2126, 0.7152, 0.0722))) : vegTex.rgb) * abs(vVegTint) / ${FOLIAGE_MEAN.toFixed(2)};`
      )
      // 樹種基色在 color_fragment 乘入，之後才降飽和：與遠景的計算順序一致
      .replace('#include <color_fragment>', '#include <color_fragment>\n        if (vVegAo > 0.0 && vVegTint.x > 0.0) diffuseColor.rgb = vegSoft(diffuseColor.rgb);')
      .replace(
        '#include <alphatest_fragment>',
        `vegAlpha = clamp((vegAlpha - 0.45) / max(fwidth(vegAlpha), 1e-3) + 0.5, 0.0, 1.0);
        if (vegAlpha < 0.03 || vegIgn(gl_FragCoord.xy) > vVegFade) discard;
        diffuseColor.a = vegAlpha;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `// 樹冠法線不隨正反面翻轉；葉片本身的傾斜以貼圖補上
        normal = normalize(vNormal);
        {
          vec2 vegN = texture2D(uFoliageN, vVegUv).xy * 2.0 - 1.0;
          vec3 vegQ0 = dFdx(-vViewPosition), vegQ1 = dFdy(-vViewPosition);
          vec2 vegS0 = dFdx(vVegUv), vegS1 = dFdy(vVegUv);
          vec3 vegT = vegQ0 * vegS1.y - vegQ1 * vegS0.y, vegB = vegQ1 * vegS0.x - vegQ0 * vegS1.x;
          float vegLen = max(dot(vegT, vegT), dot(vegB, vegB));
          if (vegLen > 0.0) normal = normalize(normal + (vegT * vegN.x + vegB * vegN.y) * inversesqrt(vegLen) * sign(vegS0.x * vegS1.y - vegS1.x * vegS0.y) * 0.75);
        }`
      )
      .replace('#include <lights_physical_fragment>', MATTE)
      .replace('#include <lights_fragment_end>', transmit('normal', 'vVegAo'));
    applyFarShadow(shader);
  };
  mat.customProgramCacheKey = () => 'veg-near-r7h';
  return mat;
}

/** 遠景：依視角（4 方位 × 3 仰角）取用烘焙好的顏色與法線；相鄰視角以螢幕抖動交接 */
function midMaterial(shared: ReturnType<typeof vegUniforms>, extra: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const E = IMPOSTOR_ELEVATIONS;
  const cols = IMPOSTOR_AZIMUTHS * E.length;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, extra);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${COMMON_VERTEX_PARS}
        ${UNPACK_GLSL}
        attribute vec2 vegCorner;
        uniform vec2 uVegHalf[${MODEL_COUNT * E.length}];
        uniform float uVegCenter[${MODEL_COUNT}];
        uniform vec3 uVegKeep;
        varying vec2 vVegLocal;
        varying vec4 vVegHalf;
        varying vec3 vVegView; // 方位（0～${IMPOSTOR_AZIMUTHS}）、仰角（0～${E.length - 1}）、模型列
        varying vec2 vVegRot;
        varying float vVegIn;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `int vegM = int(floor(iAux.w));
        float vegRank = fract(iAux.w);
        float vegD = distance(iPos.xyz, uVegCam);
        float vegKeep = clamp(pow(uVegKeep.x / max(vegD, 1.0), uVegKeep.y), uVegKeep.z, 1.0);
        // 疏化與最遠端以縮小退場，不用抖動（稀疏的點狀殘影很明顯）
        float vegThin = 1.0 - smoothstep(vegKeep * 0.86, vegKeep, vegRank);
        float vegOut = 1.0 - smoothstep(uVegFade.z, uVegFade.w, vegD + vegRank * (uVegFade.w - uVegFade.z) * 0.4);
        float vegScale = iPos.w * pow(vegKeep, -0.3) * vegThin * vegOut;
        vec3 vegMid = iPos.xyz + vec3(0.0, uVegCenter[vegM] * vegScale, 0.0);
        vec3 vegDir = normalize(uVegCam - vegMid);
        vec3 vegRight = normalize(cross(vec3(0.0, 1.0, 0.0), vegDir) + vec3(1e-5, 0.0, 0.0));
        vec3 vegUp = cross(vegDir, vegRight);
        vec3 objectNormal = vegDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `float vegC = cos(iAux.x);
        float vegS = sin(iAux.x);
        float vegAz = atan(vegC * vegDir.x - vegS * vegDir.z, vegS * vegDir.x + vegC * vegDir.z) / 6.2831853;
        float vegEl = degrees(asin(clamp(vegDir.y, -1.0, 1.0)));
        vegEl = vegEl < ${E[1].toFixed(1)} ? clamp((vegEl - ${E[0].toFixed(1)}) / ${(E[1] - E[0]).toFixed(1)}, 0.0, 1.0) : 1.0 + clamp((vegEl - ${E[1].toFixed(1)}) / ${(E[2] - E[1]).toFixed(1)}, 0.0, 0.999);
        int vegE = int(floor(vegEl));
        vVegHalf = vec4(uVegHalf[vegM * ${E.length} + vegE], uVegHalf[vegM * ${E.length} + min(vegE + 1, ${E.length - 1})]);
        vVegLocal = (vegCorner * 2.0 - 1.0) * max(vVegHalf.xy, vVegHalf.zw);
        vec3 transformed = vegMid + (vegRight * vVegLocal.x + vegUp * vVegLocal.y) * vegScale;
        vVegView = vec3(fract(vegAz + 1.0) * ${IMPOSTOR_AZIMUTHS.toFixed(1)}, vegEl, float(vegM));
        vVegRot = vec2(vegC, vegS);
        vVegIn = smoothstep(uVegFade.x, uVegFade.y, vegD);
        vVegFade = step(0.02, vegScale);
        if (vVegFade < 0.5 || vVegIn < 0.002) transformed = iPos.xyz;
        vVegTint = vegTint(iAux);
        // 指定樹冠色：片段著色器只取圖集的明暗，不帶葉片貼圖的黃綠色
        if (vVegTint.x < 0.0) vVegTint *= uVegLeaf[vegM] / dot(uVegLeaf[vegM], vec3(0.2126, 0.7152, 0.0722));
        vVegBright = iAux.z;`
      )
      .replace('varying float vVegIn;', 'varying float vVegIn;\nvarying float vVegBright;')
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
        ${DITHER_PARS}
        uniform sampler2D uVegAtlas;
        uniform sampler2D uVegAtlasN;
        varying vec2 vVegLocal;
        varying vec4 vVegHalf;
        varying vec3 vVegView;
        varying vec2 vVegRot;
        varying float vVegIn;
        varying float vVegBright;`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 vegPx = dFdx(vVegLocal), vegPy = dFdy(vVegLocal);
        float vegDi = vegIgn(gl_FragCoord.xy);
        // 近、遠景互補：近景保留抖動值較小的像素，遠景保留其餘
        if (vegDi > vVegFade || vegDi < 1.0 - vVegIn) discard;
        float vegE = floor(vVegView.y), vegEf = smoothstep(0.3, 0.7, vVegView.y - vegE);
        float vegHi = step(vegIgn(gl_FragCoord.yx + 17.0), vegEf);
        float vegA = floor(vVegView.x), vegAf = smoothstep(0.3, 0.7, vVegView.x - vegA);
        vegA = mod(vegA + step(vegIgn(gl_FragCoord.xy + 41.0), vegAf), ${IMPOSTOR_AZIMUTHS.toFixed(1)});
        vec2 vegH = mix(vVegHalf.xy, vVegHalf.zw, vegHi);
        vec2 vegUv = vVegLocal / vegH * 0.5 + 0.5;
        // 視角逐像素切換，不能用貼圖座標的自動微分：由連續的面片座標算
        vec2 vegK = vec2(${(0.5 / cols).toFixed(8)}, ${(0.5 / MODEL_COUNT).toFixed(8)}) / vegH;
        vec2 vegDx = vegPx * vegK, vegDy = vegPy * vegK;
        if (vegUv.x < 0.0 || vegUv.y < 0.0 || vegUv.x > 1.0 || vegUv.y > 1.0) discard;
        vec2 vegCell = vec2((vegE + vegHi) * ${IMPOSTOR_AZIMUTHS.toFixed(1)} + vegA + clamp(vegUv.x, 0.01, 0.99), vVegView.z + clamp(vegUv.y, 0.01, 0.99)) / vec2(${cols.toFixed(1)}, ${MODEL_COUNT.toFixed(1)});
        vec4 vegCol = textureGrad(uVegAtlas, vegCell, vegDx, vegDy);
        vec4 vegNor = textureGrad(uVegAtlasN, vegCell, vegDx, vegDy);
        float vegMip = max(0.0, log2(max(length(vegDx * vec2(${(cols * IMPOSTOR_CELL_PX).toFixed(1)}, ${(MODEL_COUNT * IMPOSTOR_CELL_PX).toFixed(1)})), 1e-3)));
        if (vegCol.a < mix(0.45, 0.22, min(vegMip / 3.0, 1.0))) discard;
        vegCol.rgb /= max(vegCol.a, 0.1); // 圖集背景為 0：還原葉緣顏色
        // 遠景的樹成林，樹幹多在樹蔭裡
        vegCol.rgb *= vegCol.rgb;
        if (vVegTint.x < 0.0) vegCol.rgb = mix(vegCol.rgb, vec3(dot(vegCol.rgb, vec3(0.2126, 0.7152, 0.0722))), vegNor.a);
        diffuseColor.rgb *= vegCol.rgb * vVegBright * mix(vec3(0.50, 0.53, 0.56), abs(vVegTint), vegNor.a);
        if (vVegTint.x > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vegSoft(diffuseColor.rgb), vegNor.a);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 vegN = vegNor.xyz * 2.0 - 1.0;
        normal = normalize(mat3(viewMatrix) * vec3(vVegRot.x * vegN.x + vVegRot.y * vegN.z, vegN.y, vVegRot.x * vegN.z - vVegRot.y * vegN.x));`
      )
      .replace('#include <lights_physical_fragment>', MATTE)
      .replace('#include <lights_fragment_end>', transmit('normal', '0.8'));
    applyFarShadow(shader);
  };
  mat.customProgramCacheKey = () => 'veg-mid-r7h';
  return mat;
}

/** 樹影：貼著坡面、沿太陽方向拉長的柔邊暗影（近距陰影圖只涵蓋飛機周圍，樹木不畫進去） */
function shadeMaterial(shared: { uVegCam: THREE.IUniform; uShadeFar: THREE.IUniform }): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    name: 'VegetationShade',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: /* glsl */ `
      attribute vec4 iPos;   // 樹根位置、縮放
      attribute vec4 iAux;   // 坡度 x、坡度 z、樹冠半寬、樹冠中心高度
      attribute vec2 vegCorner;
      uniform vec3 uVegCam;
      uniform vec4 uSunState;
      uniform float uShadeFar;
      varying vec2 vP;
      varying vec4 vE;       // 影子中心距離、半長、半寬、直射強度
      varying float vFar;
      varying float vSeed;
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main() {
        float w = iAux.z * iPos.w, h = iAux.w * iPos.w;
        float lh = length(uSunState.xz);
        vec2 s = lh > 1e-3 ? -uSunState.xz / lh : vec2(1.0, 0.0);
        float cot = min(lh / max(uSunState.y, 0.05), 3.0);
        vE = vec4(h * cot, w + 0.4 * h * cot, w, uSunState.w * smoothstep(0.03, 0.12, uSunState.y));
        float a0 = -w, a1 = vE.x + vE.y;
        vP = vec2(mix(a0, a1, vegCorner.x), (vegCorner.y * 2.0 - 1.0) * w);
        vec2 q = s * vP.x + vec2(-s.y, s.x) * vP.y;
        vec3 p = iPos.xyz + vec3(q.x, 0.25 + dot(iAux.xy, q), q.y);
        float d = distance(iPos.xyz, uVegCam);
        vFar = (1.0 - smoothstep(uShadeFar * 0.7, uShadeFar, d)) * step(0.001, iPos.w);
        if (vFar < 0.002) p = iPos.xyz;
        vSeed = iPos.x * 0.37 + iPos.z * 0.23;
        vec4 mvPosition = viewMatrix * modelMatrix * vec4(p, 1.0);
        // 沿視線往相機移近一點：螢幕位置不變，只避開與地形三角面的交錯
        mvPosition.xyz *= 1.0 - min(0.2, 1.5 / max(length(mvPosition.xyz), 1.0) + 0.004);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      varying vec4 vE;
      varying float vFar;
      varying float vSeed;
      uniform float uShadeUnion;
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 e = vec2((vP.x - vE.x) / vE.y, vP.y / vE.z);
        // 樹冠輪廓的不規則邊緣與葉隙光斑
        float ang = atan(e.y, e.x);
        float rim = 0.09 * sin(ang * 5.0 + vSeed) + 0.06 * sin(ang * 11.0 + vSeed * 2.3);
        float gap = sin(vP.x * 2.3 + vSeed) * sin(vP.y * 2.7 - vSeed) * 0.5 + sin(vP.x * 5.1) * sin(vP.y * 4.3 + vSeed) * 0.5;
        float blob = 1.0 - smoothstep(0.62, 0.98, length(e) + rim);
        blob *= 0.86 + 0.14 * gap;
        // 樹幹的影子
        blob = max(blob, (1.0 - smoothstep(0.2, 0.55, abs(vP.y))) * step(0.0, vP.x) * step(vP.x, vE.x) * 0.8);
        float ao = 0.34 * (1.0 - smoothstep(0.0, 0.95, length(vP) / vE.z));
        float a = (1.0 - (1.0 - 0.62 * vE.w * blob) * (1.0 - ao)) * vFar;
        ${SHADE_OUTPUT}
      }`,
  });
  Object.assign(mat.uniforms, shared, { uSunState: sunState });
  registerShade(mat);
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

/** 樹木要避開的範圍：房屋與道路（市郊房屋系統提供，市街空地才能種樹）、湖泊與寬河道（道路河川系統提供） */
export interface TreeObstacles {
  /** none＝沒有資料；wait＝正在配置，稍後再問；ok＝可以查詢 */
  state: (x0: number, z0: number, x1: number, z1: number) => 'none' | 'wait' | 'ok';
  covers: (x: number, z: number) => boolean;
  /** 只查水面與橋面（行道樹緊鄰路緣，不套用道路的避讓距離） */
  coversWater?: (x: number, z: number) => boolean;
  /** 校園、公園、墓園等用地的樹木密度；null＝不在用地內，依地表分類 */
  density?: (x: number, z: number) => number | null;
}
/** 等待房屋配置與水面資料的上限（秒），逾時先照常種樹，資料到了再重新產生 */
const OBSTACLE_WAIT_S = 12;
/** 樹木離機場圍界的最小距離（m）：讓出外環道路 */
const AIRFIELD_GAP_M = 26;
/** 市街樹木比野外矮（行道樹會修剪） */
const TOWN_TREE_SCALE = 0.62;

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
  private readonly far: FarTreeChunks;
  private readonly nearMeshes: THREE.Mesh[] = [];
  /** 上次判斷近景範圍時的相機位置 */
  private readonly nearAt = new THREE.Vector3(Infinity, 0, 0);
  private readonly shadePool: InstancePool;
  private readonly shadeFar = { value: SHADE_FAR_M };
  /** 指定位置的樹，以格子編號分組 */
  private readonly planted = new Map<string, PlantedTree[]>();
  private readonly foliageUniforms: Record<string, THREE.IUniform>;
  private foliage: THREE.Texture | null = null;
  private foliageN: THREE.Texture | null = null;
  private loading = false;
  private tries = 0;
  private retryIn = 0;
  private disposed = false;
  private readonly cells = new Map<string, Cell>();
  private settings: VegetationSettings = { ...VEGETATION_OFF };
  private atlas: ImpostorAtlas | null = null;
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
    rock: new Float32Array(SUB_N * SUB_N),
    scrub: new Float32Array(SUB_N * SUB_N),
  };

  constructor(private readonly terrain: TerrainStreamer, private readonly obstacles?: TreeObstacles, private readonly water?: TreeObstacles, nearCapacity = 16384) {
    this.group.name = 'Vegetation';
    this.group.userData.noFarShadow = true;
    this.models = buildTreeModels();
    this.nearPools = this.models.map((m) => new InstancePool(m.geometry, nearCapacity, NEAR_BLOCK));
    const leafUniform = { value: this.models.map((m) => new THREE.Vector3(m.foliage.r, m.foliage.g, m.foliage.b)) };
    this.foliageUniforms = { uFoliage: { value: null }, uFoliageN: { value: null }, uVegLeaf: leafUniform };
    const nearMat = nearMaterial(this.shared, this.foliageUniforms);
    this.materials.push(nearMat);
    this.models.forEach((_, s) => {
      const mesh = new THREE.Mesh(this.nearPools[s].geo, nearMat);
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
    this.midExtra = {
      uVegAtlas: { value: null },
      uVegAtlasN: { value: null },
      uVegHalf: { value: Array.from({ length: MODEL_COUNT * IMPOSTOR_ELEVATIONS.length }, () => new THREE.Vector2(1, 1)) },
      uVegCenter: { value: new Array(MODEL_COUNT).fill(1) },
      uVegLeaf: leafUniform,
      uVegKeep: { value: new THREE.Vector3(400, KEEP_EXP, KEEP_MIN) },
    };
    const midMat = midMaterial(this.midShared, this.midExtra);
    this.materials.push(midMat);
    this.far = new FarTreeChunks(quadGeometry(), midMat, VEGETATION_RENDER_ORDER);
    this.far.group.visible = false;
    this.group.add(this.far.group);
    this.shadePool = new InstancePool(quadGeometry(), 32768);
    const shadeMat = shadeMaterial({ uVegCam: this.shared.uVegCam, uShadeFar: this.shadeFar });
    this.materials.push(shadeMat);
    const shade = new THREE.Mesh(this.shadePool.geo, shadeMat);
    shade.name = 'Vegetation_Shade';
    shade.frustumCulled = false;
    shade.userData.noFarShadow = true;
    // 透明物件最先畫：疊在地面上，之後的水花、雲與特效才不會被它影響
    shade.renderOrder = SHADE_ORDER;
    this.group.add(shade);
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
    if (!this.settings.enabled || !this.foliage) return;
    const a = (this.atlas = bakeImpostorAtlas(renderer, this.models, this.foliage, this.atlas ?? undefined));
    this.midExtra.uVegAtlas.value = a.color.texture;
    this.midExtra.uVegAtlasN.value = a.normal.texture;
    this.midExtra.uVegHalf.value = a.half;
    this.midExtra.uVegCenter.value = a.centerY;
  }

  /** 背景下載枝葉貼圖，完成後烘焙遠景圖集；失敗時隔幾秒重試 */
  private ensureFoliage(dt: number): boolean {
    if (this.atlas) return true;
    this.retryIn -= dt;
    if (this.loading || this.retryIn > 0 || this.tries >= FOLIAGE_MAX_TRIES || !this.renderer) return false;
    this.loading = true;
    this.tries++;
    const loader = new THREE.TextureLoader();
    Promise.all([loader.loadAsync(FOLIAGE_URL), loader.loadAsync(FOLIAGE_N_URL)])
      .then(([c, n]) => {
        this.loading = false;
        if (this.disposed) {
          c.dispose();
          n.dispose();
          return;
        }
        c.colorSpace = THREE.SRGBColorSpace;
        c.anisotropy = 4;
        this.foliage = c;
        this.foliageN = n;
        this.foliageUniforms.uFoliage.value = c;
        this.foliageUniforms.uFoliageN.value = n;
        if (this.renderer) this.prepare(this.renderer);
        this.group.visible = this.settings.enabled;
      })
      .catch((err) => {
        this.loading = false;
        this.retryIn = FOLIAGE_RETRY_S;
        console.warn('[vegetation] 枝葉貼圖載入失敗：', err);
      });
    return false;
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
    if (settings.enabled && !this.atlas && this.renderer) this.prepare(this.renderer);
    this.group.visible = settings.enabled && this.atlas !== null;
    const near = Math.max(0, settings.nearM);
    // 近景在 [0.85, 1] × nearM 淡出，遠景同一區間淡入；遠景在 [0.85, 1] × farM 淡出
    this.shared.uVegFade.value.set(near * 0.85, Math.max(near, 1), 0, 0);
    if (near > 0) this.midShared.uVegFade.value.set(near * 0.85, near, settings.farM * 0.85, settings.farM);
    else this.midShared.uVegFade.value.set(-2, -1, settings.farM * 0.85, settings.farM);
    (this.midExtra.uVegKeep.value as THREE.Vector3).set(this.keepRef(), KEEP_EXP, KEEP_MIN);
    this.shadeFar.value = Math.min(SHADE_FAR_M, settings.farM * 0.3);
    for (const m of this.nearMeshes) m.visible = near > 0;
    this.far.group.visible = settings.enabled;
  }

  /** 加入指定位置的樹；所在格子若已產生會重新產生 */
  plant(trees: readonly PlantedTree[]): void {
    for (const t of trees) {
      const key = `${Math.floor(t.x / CELL_M)}_${Math.floor(t.z / CELL_M)}`;
      const list = this.planted.get(key);
      if (list) list.push(t);
      else this.planted.set(key, [t]);
      const c = this.cells.get(key);
      if (c && c.state !== 'new') c.regen = true;
    }
  }

  private keepRef(): number {
    return Math.max(300, this.settings.farM * KEEP_REF);
  }

  private clearAll(): void {
    this.cells.clear();
    this.heightQueue.clear();
    for (const p of this.nearPools) p.clearAll();
    this.far.clear();
    this.shadePool.clearAll();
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
    pending += this.far.pending;
    return {
      cells: this.cells.size,
      pending,
      nearInstances: this.nearPools.reduce((s, p) => s + p.count, 0),
      midInstances: this.far.count,
      genMsPerCell: Math.round(this.genMs * 100) / 100,
    };
  }

  update(cam: THREE.Vector3, dt: number): void {
    if (!this.settings.enabled) return;
    if (!this.ensureFoliage(dt)) return;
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
        } else this.recheckObstacles(c);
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
    const keepRef = this.keepRef();
    const nearMoved = !(cam.distanceTo(this.nearAt) <= NEAR_STEP_M);
    if (nearMoved) this.nearAt.copy(cam);
    for (const c of this.cells.values()) {
      if (c.state !== 'ready') continue;
      const dMin = Math.max(0, c.dist - CELL_M * 0.71);
      const dMax = c.dist + CELL_M * 0.71;
      if (nearMoved || c.nearMask < 0) this.updateNear(c, nearM);
      const wantMid = dMax > nearM * 0.85 && dMin < farM;
      if (wantMid) {
        const keep = Math.min(1, Math.max(KEEP_MIN, Math.pow(keepRef / Math.max(dMin, 1), KEEP_EXP)));
        let level = 0;
        while (level < KEEP_LEVELS.length - 1 && KEEP_LEVELS[level + 1] >= keep) level++;
        if (!c.mid || c.midLevel !== level) this.fillMid(c, level);
      } else if (c.mid) this.releaseMid(c);
      const wantShade = dMin < this.shadeFar.value;
      if (wantShade && !c.shade) this.fillShade(c);
      else if (!wantShade && c.shade) this.releaseShade(c);
    }

    for (const p of this.nearPools) p.flush();
    this.far.flush();
    this.shadePool.flush();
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
      wild: 0,
      px: new Float32Array(0),
      py: new Float32Array(0),
      pz: new Float32Array(0),
      aux: new Float32Array(0),
      scale: new Float32Array(0),
      model: new Uint8Array(0),
      slope: new Float32Array(0),
      open: new Uint8Array(0),
      rank: new Float32Array(0),
      maskLevel: -1,
      near: null,
      nearMask: -1,
      nearWhole: false,
      tileY: new Float32Array(0),
      mid: false,
      shade: null,
      midLevel: -1,
      heightDirty: false,
      regen: false,
      hadTown: false,
      hadWater: false,
    };
  }

  private obstacleStates(c: Cell): ['none' | 'wait' | 'ok', 'none' | 'wait' | 'ok'] {
    const x0 = c.cx * CELL_M;
    const z0 = c.cz * CELL_M;
    const x1 = x0 + CELL_M;
    const z1 = z0 + CELL_M;
    return [this.obstacles?.state(x0, z0, x1, z1) ?? 'none', this.water?.state(x0, z0, x1, z1) ?? 'none'];
  }

  /**
   * 等待逾時（或房屋系統還沒掃描到該處）而先產生的格子，資料到齊後重新產生。
   * 少了這一步，載入較慢時市街空地會一直沒有樹，樹也可能長在房屋或河道裡。
   */
  private recheckObstacles(c: Cell): void {
    if (c.state === 'new' || c.regen || (c.hadTown && c.hadWater)) return;
    const [town, water] = this.obstacleStates(c);
    if (town === 'wait' || water === 'wait') return;
    if ((town === 'ok' && !c.hadTown) || (water === 'ok' && !c.hadWater)) c.regen = true;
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
    let [blocked, wet] = this.obstacleStates(c);
    if (blocked === 'wait' || wet === 'wait') {
      c.waitUntil ??= this.time + OBSTACLE_WAIT_S;
      if (this.time < c.waitUntil) {
        c.retryAt = this.time + 0.4;
        return;
      }
      if (blocked === 'wait') blocked = 'none';
      if (wet === 'wait') wet = 'none';
    }
    const town = blocked === 'ok';
    const { h, d, cover, veg, canopy, r: sr, g: sg, b: sb, rock, scrub } = this.sub;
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
        cover[k] = sampleGroundCover(x, z);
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
    const dryland = sampleDryland(x0 + CELL_M / 2, z0 + CELL_M / 2);
    // 台灣本島的森林與高山：岩壁分布與林色和地面著色一致（mountainRules.ts）
    const mainland = regionIdAt(x0 + CELL_M / 2, z0 + CELL_M / 2) === null;
    // 虛構主題島另有樹種與疏密（isleFlora.ts）
    const isle = isleThemeAt(x0 + CELL_M / 2, z0 + CELL_M / 2);
    const clump = (x: number, z: number): number => tdNoise(x / 92 + 13, z / 92 + 57);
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
        site.floor = treeFloor(cover[k], mainland);
        const gx = (hr - hl) / wx;
        const gz = (hd - hu) / wz;
        site.slope = Math.hypot(gx, gz);
        site.rock = site.bare = undefined;
        if (mainland && (cover[k] === LANDCOVER.forest || cover[k] === LANDCOVER.alpine)) {
          const m = mountainCover(x, h[k], z, gx, gz, sr[k] >= 0 ? { r: sr[k], g: sg[k], b: sb[k] } : null);
          site.rock = m.rock;
          site.bare = sr[k] >= 0 ? m.bare : undefined;
          // 之後的樹色改用林色；影像殘留的雲與過飽和的綠不染到樹上
          // 相近的樹種成叢：約 80 m 尺度的色相差異
          const hue = tdNoise(x / 83 + 51, z / 83 + 29) - 0.5;
          sr[k] = leafByte(m.leaf[0] * (1.02 + hue * 0.45));
          sg[k] = leafByte(m.leaf[1] * (1 + hue * 0.14));
          sb[k] = leafByte(m.leaf[2] * (1.25 - hue * 0.3));
          if (cover[k] === LANDCOVER.forest) veg[k] = Math.max(veg[k], 1 - m.bare);
        }
        rock[k] = site.rock ?? 0;
        site.z = z;
        site.dryland = dryland;
        let dens = (town && site.cover === LANDCOVER.urban ? townTreeDensity(x, z, site.veg) : treeDensity(site)) * this.settings.density;
        // 低地荒地與海岸草地的灌草叢（花蓮礫灘除外）
        let low = mainland && (cover[k] === LANDCOVER.forest || cover[k] === LANDCOVER.coastal) ? scrubDensity(site, grassCover(x, z, cover[k] === LANDCOVER.coastal ? null : (site.bare ?? 0))) * (1 - marbleWeight(x, z)) * this.settings.density : 0;
        if (isle >= 0) {
          // 粗略層級的地形會把窄灣補成陸地：以細部高度判斷是否臨水
          site.elevation = Math.min(site.elevation, sampleTerrainHeight(x, z));
          dens = isleDensity(isle, site, clump(x, z)) * this.settings.density;
          low = isleScrub(isle, site, clump(x, z)) * this.settings.density;
        }
        const lot = wet === 'ok' ? this.water!.density?.(x, z) ?? null : null;
        if (lot !== null) {
          dens = lot * this.settings.density;
          low = 0;
        }
        if (dens + low > 0 && keepClear(x, z)) {
          dens = low = 0;
          excludedSome = true;
        }
        // 臨海崖腳是礫灘與落石，只零星長樹
        if (dens > 0 && mainland) dens *= 1 - 0.94 * cliffFoot(x, z, h[k], sampleTerrainHeight);
        d[k] = dens;
        scrub[k] = low;
        if (dens + low > 0) any = true;
      }
    }
    c.maskLevel = maskLevel === 3 ? -1 : maskLevel;
    c.hadTown = town;
    c.hadWater = wet === 'ok';
    const planted: PlantedTree[] = [...(this.planted.get(`${c.cx}_${c.cz}`) ?? [])];
    // 田區交界沿農路的樹列；位置與地面著色器畫的農路、渠道相同（fieldGrid.ts）
    if (mainland && cover.includes(LANDCOVER.farmland)) {
      for (const t of fieldTrees(x0, z0, CELL_M, (x, z) => sampleGroundCover(x, z) === LANDCOVER.farmland && !keepClear(x, z) && (wet !== 'ok' || (this.water!.density?.(x, z) ?? null) === null))) {
        planted.push({ ...t, y: 0, onGround: true, floor: treeFloor(LANDCOVER.farmland, true) });
      }
    }
    if (!any && !planted.length) {
      c.state = 'empty';
      c.n = 0;
      return;
    }

    const max = (any ? CAND_PER_SIDE * CAND_PER_SIDE : 0) + planted.length;
    const px = new Float32Array(max);
    const py = new Float32Array(max);
    const pz = new Float32Array(max);
    const scale = new Float32Array(max);
    const aux = new Float32Array(max * 4);
    const model = new Uint8Array(max);
    const slope = new Float32Array(max * 2);
    const open = new Uint8Array(max);
    const rank = new Float32Array(max);
    let n = 0;
    const gx0 = c.cx * CAND_PER_SIDE;
    const gz0 = c.cz * CAND_PER_SIDE;
    for (let b = 0; any && b < CAND_PER_SIDE; b++) {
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
        // 樹種依最近的取樣點（地表分類不內插），高度用實際樹根高度
        const kn = Math.round(fj) * SUB_N + Math.round(fi);
        const herb = hash2(gx, gz, 1) >= p;
        if (herb && hash2(gx, gz, 13) >= scrub[kn]) continue;
        if (excludedSome && keepClear(x, z)) continue;
        const y = this.terrain.surfaceHeight(x, z);
        if (y === null || y < Math.min(town ? 0.8 : TREE_FLOOR_M, treeFloor(cover[kn], mainland))) continue;
        if (town && this.obstacles!.covers(x, z)) continue;
        if (wet === 'ok' && this.water!.covers(x, z)) continue;
        if (isAtLakeLevel(x, z, y)) continue;
        const inTown = town && cover[kn] === LANDCOVER.urban;
        if (isle < 0 && !inTown && cover[kn] !== LANDCOVER.forest && cover[kn] !== LANDCOVER.alpine && cover[kn] !== LANDCOVER.farmland && cover[kn] !== LANDCOVER.coastal) continue;
        site.cover = cover[kn];
        site.veg = veg[kn];
        site.canopy = canopy[kn];
        site.elevation = y;
        site.z = z;
        const own = isle >= 0 && !herb ? islePick(isle, site, hash2(gx, gz, 2), hash2(gx, gz, 14), clump(x, z)) : null;
        const sp = own ? own.species : herb ? pickScrub(site, hash2(gx, gz, 2)) : pickSpecies(site, hash2(gx, gz, 2));
        px[n] = x - this.anchor.x;
        py[n] = y - 0.25;
        pz[n] = z - this.anchor.z;
        scale[n] = own ? own.scale : heightFactor(site, hash2(gx, gz, 3), sp) * (inTown ? TOWN_TREE_SCALE : 1) * (1 - 0.55 * rock[kn]);
        const variants = SPECIES_MODELS[sp];
        const mi = variants[Math.min(variants.length - 1, Math.floor(hash2(gx, gz, 8) * variants.length))];
        model[n] = mi;
        slope[n * 2] = ((h[k + 1] - h[k]) * (1 - tj) + (h[k + SUB_N + 1] - h[k + SUB_N]) * tj) / SUB_M;
        slope[n * 2 + 1] = ((h[k + SUB_N] - h[k]) * (1 - ti) + (h[k + SUB_N + 1] - h[k + 1]) * ti) / SUB_M;
        open[n] = !herb && p < SHADE_MAX_DENSITY ? 1 : 0;
        if (!open[n]) py[n] -= rootDrop(slope[n * 2], slope[n * 2 + 1], this.models[mi].height * scale[n]);
        // 灌草叢低矮，遠處先疏化
        rank[n] = herb ? 0.45 + 0.55 * hash2(gx, gz, 7) : hash2(gx, gz, 7);
        // 風剪樹朝同一個下風側傾斜（±20°），其餘隨機旋轉
        aux[n * 4] = sp === Species.CasuarinaWind ? WIND_LEAN_ROT + (hash2(gx, gz, 4) - 0.5) * 0.7 : hash2(gx, gz, 4) * Math.PI * 2;
        // 只有影像本身是植被時才取它的顏色（灰白的路面、屋頂、裸地不拿來染樹冠）
        const vegHere = (veg[k] * (1 - ti) + veg[k + 1] * ti) * (1 - tj) + (veg[k + SUB_N] * (1 - ti) + veg[k + SUB_N + 1] * ti) * tj;
        if (!herb && vegHere > 0.35 && sr[k] >= 0 && sr[k + 1] >= 0 && sr[k + SUB_N] >= 0 && sr[k + SUB_N + 1] >= 0) {
          const bil = (a: Float32Array) => (a[k] * (1 - ti) + a[k + 1] * ti) * (1 - tj) + (a[k + SUB_N] * (1 - ti) + a[k + SUB_N + 1] * ti) * tj;
          // 每棵樹的色調略有不同（紅、藍約 ±8%），避免整片同色
          const hj = hash2(gx, gz, 5) * 2 - 1;
          aux[n * 4 + 1] = packRgb(bil(sr) * (1 + hj * 0.07), bil(sg) * (1 + hj * 0.025), bil(sb) * (1 - hj * 0.08));
        } else aux[n * 4 + 1] = own?.tint ?? -1;
        aux[n * 4 + 2] = 0.8 + hash2(gx, gz, 6) * 0.35;
        aux[n * 4 + 3] = mi + rank[n] * 0.99;
        n++;
      }
    }
    const plant = (t: PlantedTree, y: number) => {
      const gx = Math.round(t.x * 4);
      const gz = Math.round(t.z * 4);
      const variants = SPECIES_MODELS[t.species];
      const mi = variants[Math.min(variants.length - 1, Math.floor(hash2(gx, gz, 8) * variants.length))];
      px[n] = t.x - this.anchor.x;
      py[n] = y;
      pz[n] = t.z - this.anchor.z;
      scale[n] = t.h / this.models[mi].height;
      model[n] = mi;
      open[n] = 1;
      rank[n] = hash2(gx, gz, 7);
      aux[n * 4] = hash2(gx, gz, 4) * Math.PI * 2;
      aux[n * 4 + 1] = t.tint ?? -1;
      aux[n * 4 + 2] = 0.85 + hash2(gx, gz, 6) * 0.3;
      aux[n * 4 + 3] = mi + rank[n] * 0.99;
      n++;
    };
    // 隨地形的栽植樹排在前段，地形細節更新時與野生的樹一起重算樹根
    for (const t of planted) {
      if (!t.onGround || hash2(Math.round(t.x * 4), Math.round(t.z * 4), 9) > this.settings.density) continue;
      const y = this.terrain.surfaceHeight(t.x, t.z);
      if (y === null || y < (t.floor ?? (t.street ? 0.8 : TREE_FLOOR_M)) || (town && !t.street && this.obstacles!.covers(t.x, t.z)) || (wet === 'ok' && (t.street ? this.water!.coversWater?.(t.x, t.z) : this.water!.covers(t.x, t.z))) || isAtLakeLevel(t.x, t.z, y)) continue;
      plant(t, y - 0.25);
    }
    c.wild = n;
    for (const t of planted) if (!t.onGround) plant(t, t.y);
    c.n = n;
    c.px = px.slice(0, n);
    c.py = py.slice(0, n);
    c.pz = pz.slice(0, n);
    c.scale = scale.slice(0, n);
    c.aux = aux.slice(0, n * 4);
    c.model = model.slice(0, n);
    c.slope = slope.slice(0, n * 2);
    c.open = open.slice(0, n);
    c.rank = rank.slice(0, n);
    c.state = n > 0 ? 'ready' : 'empty';
    c.heightDirty = false;
    this.measureTiles(c);
  }

  private tileOf(c: Cell, i: number): number {
    return nearTileOf(c.px[i] + this.anchor.x - c.cx * CELL_M, c.pz[i] + this.anchor.z - c.cz * CELL_M, CELL_M);
  }

  private measureTiles(c: Cell): void {
    c.tileY = nearTileHeights(c.n, (i) => this.tileOf(c, i), c.py);
  }

  private refreshHeights(c: Cell): void {
    c.heightDirty = false;
    for (let i = 0; i < c.wild; i++) {
      const y = this.terrain.surfaceHeight(c.px[i] + this.anchor.x, c.pz[i] + this.anchor.z);
      if (y !== null) c.py[i] = y - 0.25 - (c.open[i] ? 0 : rootDrop(c.slope[i * 2], c.slope[i * 2 + 1], this.models[c.model[i]].height * c.scale[i]));
    }
    this.measureTiles(c);
    this.releaseNear(c); // 同一次 update 稍後依新高度重新放入
    if (c.mid) this.fillMid(c, c.midLevel);
    this.releaseShade(c);
  }

  /** 相機附近的小塊放進近景緩衝；範圍沒變就不動 */
  private updateNear(c: Cell, nearM: number): void {
    const at = this.nearAt;
    const mask = nearM > 0 ? nearTileMask(at.x, at.y, at.z, c.cx * CELL_M, c.cz * CELL_M, CELL_M, c.tileY, nearM + NEAR_STEP_M) : 0;
    const reach = nearM + NEAR_STEP_M;
    const inTile = (i: number): boolean => ((mask >> this.tileOf(c, i)) & 1) === 1;
    const inReach = (i: number): boolean => (c.px[i] + this.anchor.x - at.x) ** 2 + (c.py[i] - at.y) ** 2 + (c.pz[i] + this.anchor.z - at.z) ** 2 < reach * reach;
    let whole = true;
    if (mask) for (let i = 0; i < c.n && whole; i++) whole = !inTile(i) || inReach(i);
    if (mask === c.nearMask && (mask === 0 || (whole && c.nearWhole))) return;
    this.releaseNear(c);
    // 範圍邊緣的小塊逐棵挑選：近景模型每棵數百個三角面，範圍外的樹在著色器裡縮成一點，放進來只是白算
    if (mask === 0 || this.fillNear(c, (i) => inTile(i) && inReach(i))) {
      c.nearMask = mask;
      c.nearWhole = whole;
    }
  }

  private fillNear(c: Cell, inside: (i: number) => boolean): boolean {
    const counts = new Array(MODEL_COUNT).fill(0);
    for (let i = 0; i < c.n; i++) if (inside(i)) counts[c.model[i]]++;
    const blocks: number[][] = [];
    for (let s = 0; s < MODEL_COUNT; s++) {
      const b = this.nearPools[s].alloc(counts[s]);
      if (!b) {
        // 緩衝已滿：放棄這格的近景（遠景仍顯示），下一幀再試
        blocks.forEach((bb, ss) => this.nearPools[ss].release(bb));
        return false;
      }
      blocks.push(b);
    }
    const idx = new Array(MODEL_COUNT).fill(0);
    for (let i = 0; i < c.n; i++) {
      if (!inside(i)) continue;
      const s = c.model[i];
      const a = i * 4;
      this.nearPools[s].write(blocks[s], idx[s]++, c.px[i], c.py[i], c.pz[i], c.scale[i], c.aux[a], c.aux[a + 1], c.aux[a + 2], c.aux[a + 3]);
    }
    for (let s = 0; s < MODEL_COUNT; s++) this.nearPools[s].clearTail(blocks[s], idx[s]);
    c.near = blocks;
    return true;
  }

  private releaseNear(c: Cell): void {
    c.nearMask = -1;
    if (!c.near) return;
    c.near.forEach((b, s) => this.nearPools[s].release(b));
    c.near = null;
  }

  private fillMid(c: Cell, level: number): void {
    this.far.set(c, KEEP_LEVELS[level]);
    c.mid = true;
    c.midLevel = level;
  }

  private releaseMid(c: Cell): void {
    if (!c.mid) return;
    this.far.remove(c);
    c.mid = false;
    c.midLevel = -1;
  }

  private fillShade(c: Cell): void {
    let count = 0;
    for (let i = 0; i < c.n; i++) count += c.open[i];
    const b = this.shadePool.alloc(count);
    if (!b) return;
    let j = 0;
    for (let i = 0; i < c.n; i++) {
      if (!c.open[i]) continue;
      const m = this.models[c.model[i]];
      this.shadePool.write(b, j++, c.px[i], c.py[i], c.pz[i], c.scale[i], c.slope[i * 2], c.slope[i * 2 + 1], m.width * 0.46, m.crownY);
    }
    this.shadePool.clearTail(b, j);
    c.shade = b;
  }

  private releaseShade(c: Cell): void {
    if (!c.shade) return;
    this.shadePool.release(c.shade);
    c.shade = null;
  }

  private releaseCell(c: Cell): void {
    this.releaseShade(c);
    this.releaseNear(c);
    this.releaseMid(c);
    c.state = 'new';
    c.retryAt = 0;
  }

  dispose(): void {
    for (const p of this.nearPools) p.dispose();
    this.far.clear();
    this.shadePool.dispose();
    for (const m of this.materials) m.dispose();
    for (const m of this.models) m.geometry.dispose();
    this.atlas?.color.dispose();
    this.atlas?.normal.dispose();
    this.foliage?.dispose();
    this.foliageN?.dispose();
    this.disposed = true;
  }
}

