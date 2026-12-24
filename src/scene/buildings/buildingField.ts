import * as THREE from 'three';
import { registerShade, SHADE_ORDER, SHADE_OUTPUT } from '../atmosphere/shadeUnion';
import { sunState } from '../atmosphere/sunState';
import { applyFarShadow, NO_FAR_SHADOW } from '../engine/farShadow';
import { applyWindowLights } from '../night/windowLights';
import { CELL_H, CELL_W, FACADE_GRID, FACADE_TYPES, VIEWS, bakeFacadeAtlas, type FacadeAtlas, type FacadeType } from './facadeAtlas';
import { loadCityKit, type CityKit } from './kitStore';

/**
 * 大量建築的繪製：近景為城市套件細模（每種一個繪製呼叫），遠景為貼立面圖集的盒子（每分塊一個繪製呼叫），
 * 地面影子為沿太陽方向延伸的貼花。近景與遠景以同一個距離門檻互補，不會重疊也不會漏畫。
 * 配置由呼叫端以分塊（BuildingBatch）提供；座標相對分塊原點，避免遠離世界原點時的浮點誤差。
 */

/** 每棟的資料欄位數：x、y、z、旋轉｜縮放 x、y、z、類型｜底色 r、g、b、亂數（0–1） */
export const STRIDE = 12;
/** 建築立面在地形（0）之後、植被（1）之前繪製 */
export const BUILDING_RENDER_ORDER = 0.5;

export interface BuildingBatch {
  /** 分塊原點（世界座標） */
  x: number;
  z: number;
  /** 分塊邊長（公尺） */
  size: number;
  count: number;
  data: Float32Array;
  /** 這個分塊自己的最遠距離（主要城市的天際線看得比市郊遠）；未給時用 setRange 的 farM */
  farM?: number;
  /** 最高的建築高度（公尺），用於可見範圍判定；預設 110 */
  topM?: number;
}

export interface BuildingFieldRange {
  /** 換成細模的距離；0＝不使用細模 */
  nearM: number;
  /** 完全不畫的距離 */
  farM: number;
  /** 地面影子的距離 */
  shadowM: number;
}

export interface BuildingFieldStats {
  chunks: number;
  buildings: number;
  nearBuildings: number;
}

/** 超過此距離不畫屋頂加蓋（只剩主體 6 個三角面） */
const CAP_M = 1600;
/** 相機移動超過此距離才重排近景清單；清單多收這段距離內的建築 */
const NEAR_STEP_M = 30;
/** 個別建築的切換距離錯開 ±10%，避免整圈同時切換 */
const JITTER = 0.1;
/** 高樓的細模距離加長：以 24 m 為基準依高度放大，最多這個倍數 */
const TALL_NEAR = 2.2;
/** 牆腳往地下延伸的深度（公尺） */
const FOUNDATION_M = 3;
/** 屋頂有彩色鐵皮加蓋、可依亂數改色的種類（其餘的紅瓦、綠屋頂保持原色） */
const METAL_ROOF: ReadonlySet<FacadeType> = new Set<FacadeType>([
  'TW_Apartment_5F_A',
  'TW_Apartment_6F_B',
  'TW_Apartment_4F_C',
  'TW_Apartment_8F_D',
  'TW_Townhouse_Row',
  'TW_Arcade_Row',
  'TW_South_Townhouse_Row',
  'TW_South_Arcade_Row',
  'TW_Factory_Metal',
]);

interface Chunk {
  batch: BuildingBatch;
  far: THREE.Mesh;
  shade: THREE.Mesh;
  full: THREE.InstancedBufferGeometry;
  body: THREE.InstancedBufferGeometry;
  shadeGeo: THREE.InstancedBufferGeometry;
  maxY: number;
}

const PARS_VERTEX = /* glsl */ `
  attribute vec4 iPos;
  attribute vec4 iDim;
  attribute vec4 iTint;
  uniform vec3 uBldCam;
  uniform vec2 uBldRange;   // 近景距離、最遠距離
  uniform float uBldNearK[${FACADE_TYPES.length}];   // 各類建築的近景距離倍數
  varying vec4 vBldTint;
  varying float vBldY;
  float bldDist() { return distance((modelMatrix * vec4(iPos.xyz, 1.0)).xyz, uBldCam); }
  float bldNear() { return uBldRange.x * uBldNearK[int(iDim.w + 0.5)] * (${(1 - JITTER).toFixed(2)} + ${(JITTER * 2).toFixed(2)} * iTint.w); }
  vec3 bldTurn(vec3 v) { float c = cos(iPos.w), s = sin(iPos.w); return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x); }
`;
const PARS_FRAGMENT = /* glsl */ `
  varying vec4 vBldTint;
  varying float vBldY;
  // 鐵皮屋頂：套件只有鮮豔的藍、綠、紅褐；依亂數改成鍍鋅灰、米白或褪色，不會整片同色
  vec3 bldRoof(vec3 c, float r) {
    float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b));
    float w = smoothstep(0.62, 0.80, (hi - lo) / max(hi, 1e-3)) * smoothstep(0.015, 0.05, hi);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 grey = vec3(0.30, 0.31, 0.32) * (0.55 + 3.2 * l);
    vec3 cream = vec3(0.42, 0.39, 0.33) * (0.55 + 3.0 * l);
    vec3 faded = mix(c, vec3(l), 0.28) * 0.92 + 0.012;
    return mix(c, r < 0.30 ? grey : r < 0.44 ? cream : faded, w);
  }
`;
/** 屋頂褪色（bldMetal＝鐵皮的程度）、個別底色，以及牆腳的灰塵與環境遮蔽 */
const BUILDING_ALBEDO = `
  diffuseColor.rgb = mix(diffuseColor.rgb, bldRoof(diffuseColor.rgb, fract(vBldTint.w * 7.31)), bldMetal);
  diffuseColor.rgb *= vBldTint.rgb * (0.72 + 0.28 * smoothstep(0.0, 3.5, vBldY));`;
/** 玻璃每片安裝角度略有差異：反射的天空逐片深淺不同，不會整面同色 */
const GLASS_NORMAL = /* glsl */ `
  {
    float bldGl = 1.0 - smoothstep(0.25, 0.5, roughnessFactor);
    vec2 bldP2 = vec2(abs(vWinNormal.x) > abs(vWinNormal.z) ? vWinWorld.z : vWinWorld.x, vWinWorld.y) / vec2(1.9, 3.7);
    vec2 bldH2 = fract(sin(vec2(dot(floor(bldP2), vec2(127.1, 311.7)), dot(floor(bldP2), vec2(269.5, 183.3)))) * 43758.5453) - 0.5;
    vec2 bldF2 = fwidth(bldP2);
    bldH2 *= bldGl * 0.07 * (1.0 - smoothstep(0.3, 1.0, max(bldF2.x, bldF2.y)));
    vec3 bldUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    normal = normalize(normal + bldH2.y * bldUp + bldH2.x * cross(bldUp, normal));
  }`;
/** 玻璃正面反射率約 0.14（清玻璃雙面約 0.08，常見的鍍膜與隔熱紙較高；遊戲設定，需驗證）：窗戶映出天空，不會是黑洞 */
export const GLASS_REFLECT = 'material.specularColor += 0.10 * (1.0 - smoothstep(0.25, 0.5, roughnessFactor));\nmaterial.specularColorBlended += 0.10 * (1.0 - smoothstep(0.25, 0.5, roughnessFactor));';
/**
 * 路燈與招牌照到低樓層的光：離地越高越暗，每棟強弱不同；另加一層很弱的街區散射光，牆面才不會是純黑的剪影。
 * 強度為遊戲設定（需驗證）。放在窗光之後（窗光是整個自發光的倍率）。
 */
const NIGHT_STREET = /* glsl */ `
  if (uWinNight > 0.001) {
    // 燈具朝下、多半低於屋頂：屋面幾乎照不到
    float bldLow = exp(-max(vBldY, 0.0) / 5.0) * mix(0.35, 1.0, fract(vBldTint.w * 13.7)) * (1.0 - 0.85 * smoothstep(0.35, 0.75, abs(normalize(vWinNormal).y)));
    vec3 bldLamp = mix(vec3(1.0, 0.70, 0.42), vec3(1.0, 0.88, 0.72), step(0.5, fract(vBldTint.w * 5.3)));
    totalEmissiveRadiance += diffuseColor.rgb * bldLamp * (0.22 * bldLow + 0.010) * uWinNight;
  }`;
/** 街道與對面受光牆面反射的日光：背光牆面不會只剩天空的藍色。反射率約 0.32 為遊戲設定（需驗證） */
export const STREET_BOUNCE = /* glsl */ `
  #if NUM_DIR_LIGHTS > 0
  {
    vec3 bldUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    float bldK = 0.5 * (1.0 - dot(normal, bldUp)) * max(dot(directionalLights[0].direction, bldUp), 0.0);
    reflectedLight.indirectDiffuse += directionalLights[0].color * bldK * vec3(0.34, 0.32, 0.29) * BRDF_Lambert(material.diffuseColor);
  }
  #endif`;

function instanced(base: THREE.BufferGeometry, attrs: Record<string, THREE.InterleavedBufferAttribute>, count: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  if (base.index) g.setIndex(base.index);
  for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
  for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
  g.instanceCount = count;
  return g;
}

function instanceAttributes(data: Float32Array): Record<string, THREE.InterleavedBufferAttribute> {
  const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE);
  return {
    iPos: new THREE.InterleavedBufferAttribute(buf, 4, 0),
    iDim: new THREE.InterleavedBufferAttribute(buf, 4, 4),
    iTint: new THREE.InterleavedBufferAttribute(buf, 4, 8),
  };
}

/**
 * 遠景盒子：position＝單位盒座標（0–1），bldFace＝面編號（同圖集視角）與部位（0 主體、1 加蓋）。
 * 每個部位只有前、右、上三面：從任何位置最多只看得到一個盒子的三面，
 * 相機在背後或左側時由頂點著色器把前、右兩面轉 180° 成為後、左兩面，三角面比完整的五面少四成。
 */
export function boxGeometry(withCap: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  // 每面四角依「面向外看」逆時針：前、右、上
  const quads: Array<[number, number[][]]> = [
    [0, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]],
    [1, [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]],
    [4, [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]],
  ];
  for (let part = 0; part < (withCap ? 2 : 1); part++) {
    for (const [f, q] of quads) {
      const o = pos.length / 3;
      for (const c of q) {
        pos.push(...c);
        face.push(f, part);
      }
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('bldFace', new THREE.Float32BufferAttribute(face, 2));
  g.setIndex(index);
  return g;
}

type Uniforms = Record<string, THREE.IUniform>;

function nearMaterial(src: THREE.MeshStandardMaterial, shared: Uniforms): THREE.MeshStandardMaterial {
  const mat = src.clone();
  mat.name = 'Buildings_Near';
  mat.emissiveIntensity = 0;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS_VERTEX}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = bldTurn(normalize(normal / iDim.xyz));')
      .replace(
        '#include <begin_vertex>',
        `float bldShow = step(bldDist(), bldNear()) * step(0.001, iDim.y);
        vec3 bldP = position * iDim.xyz;
        // 牆腳往下延伸成基礎，坡地上不會懸空；水平面（前埕）不動
        if (position.y < 0.05 && normal.y < 0.5) bldP.y -= ${FOUNDATION_M.toFixed(1)};
        vec3 transformed = iPos.xyz + bldTurn(bldP) * bldShow;
        vBldTint = iTint;
        vBldY = bldP.y;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS_FRAGMENT}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float bldMetal = 0.0;
        #ifdef USE_METALNESSMAP
          vec4 bldOrm = texture2D(metalnessMap, vMetalnessMapUv);
          bldMetal = smoothstep(0.12, 0.2, bldOrm.b) * smoothstep(0.4, 0.55, bldOrm.g);
        #endif
        ${BUILDING_ALBEDO}`
      )
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${GLASS_NORMAL}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLASS_REFLECT}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${STREET_BOUNCE}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${NIGHT_STREET}`);
  };
  mat.customProgramCacheKey = () => 'bld-near-3';
  applyWindowLights(mat, { frame: false, litRatio: 0.45 });
  return mat;
}

function farMaterial(shared: Uniforms, extra: Uniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ name: 'Buildings_Far', roughness: 0.82, metalness: 0, emissive: 0xffffff, emissiveIntensity: 0 });
  const n = FACADE_TYPES.length;
  const { cols, rows } = FACADE_GRID;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, extra);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${PARS_VERTEX}
        attribute vec2 bldFace;
        uniform vec4 uBldBody[${n}];
        uniform vec4 uBldCap[${n}];
        uniform vec4 uBldFrame[${n}];
        uniform vec4 uBldTop[${n}];   // 主體頂、加蓋頂、總高、鐵皮屋頂
        varying vec2 vBldUv;
        varying vec2 vBldCell;
        varying vec3 vBldPart;
        varying vec3 vTDWorld;
        varying vec3 vTDNormal;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `int bldT = int(iDim.w + 0.5);
        vec4 bldR = bldFace.y < 0.5 ? uBldBody[bldT] : uBldCap[bldT];
        // 相機在這個盒子的背後或左側時，把前、右兩面轉到後、左
        vec3 bldQ = position;
        float bldA = bldFace.x;
        if (bldA < 1.5) {
          vec3 bldE = uBldCam - (modelMatrix * vec4(iPos.xyz, 1.0)).xyz;
          float bldCs = cos(iPos.w), bldSn = sin(iPos.w);
          vec2 bldL2 = vec2(bldCs * bldE.x - bldSn * bldE.z, bldSn * bldE.x + bldCs * bldE.z) / iDim.xz;
          bool bldFlip = bldA < 0.5 ? bldL2.y < 0.5 * (bldR.z + bldR.w) : bldL2.x < 0.5 * (bldR.x + bldR.y);
          if (bldFlip) { bldQ.xz = 1.0 - bldQ.xz; bldA += 2.0; }
        }
        vec3 bldN = bldA < 0.5 ? vec3(0.0, 0.0, 1.0) : bldA < 1.5 ? vec3(1.0, 0.0, 0.0) : bldA < 2.5 ? vec3(0.0, 0.0, -1.0) : bldA < 3.5 ? vec3(-1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 objectNormal = bldTurn(bldN);`
      )
      .replace(
        '#include <begin_vertex>',
        `vec4 bldF = uBldFrame[bldT];
        vec4 bldH = uBldTop[bldT];
        vec3 bldP = vec3(mix(bldR.x, bldR.y, bldQ.x), bldFace.y < 0.5 ? bldQ.y * bldH.x : mix(bldH.x, bldH.y, bldQ.y), mix(bldR.z, bldR.w, bldQ.z));
        vec2 bldS = vec2((bldP.x - bldF.x) / (bldF.y - bldF.x), (bldP.z - bldF.z) / (bldF.w - bldF.z));
        float bldV = bldP.y / bldH.z;
        vBldUv = bldA < 0.5 ? vec2(bldS.x, bldV) : bldA < 1.5 ? vec2(1.0 - bldS.y, bldV) : bldA < 2.5 ? vec2(1.0 - bldS.x, bldV) : bldA < 3.5 ? vec2(bldS.y, bldV) : vec2(bldS.x, 1.0 - bldS.y);
        vBldCell = vec2(mod(float(bldT), 2.0) * ${VIEWS.toFixed(1)} + bldA, floor(float(bldT) * 0.5));
        vBldPart = vec3(bldFace.y, step(3.5, bldA), bldH.w);
        float bldD = bldDist();
        float bldShow = step(bldNear(), bldD) * step(0.001, iDim.y);
        // 最遠一圈由地面升起，不會整棟突然出現
        vec3 bldK = iDim.xyz * vec3(1.0, 1.0 - smoothstep(uBldRange.y * 0.86, uBldRange.y * 0.98, bldD), 1.0);
        if (bldK.y < 0.01 * iDim.y) bldShow = 0.0;
        vec3 bldL = bldP * bldK;
        if (bldFace.y < 0.5 && bldQ.y < 0.5) bldL.y -= ${FOUNDATION_M.toFixed(1)};
        vec3 transformed = iPos.xyz + bldTurn(bldL) * bldShow;
        vBldTint = iTint;
        vBldY = bldL.y;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = objectNormal;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${PARS_FRAGMENT}
        varying vec2 vBldUv;
        varying vec2 vBldCell;
        varying vec3 vBldPart;   // 加蓋、頂面、鐵皮屋頂
        varying vec3 vTDWorld;
        varying vec3 vTDNormal;
        uniform sampler2D uBldAtlas;
        uniform sampler2D uBldGlow;
        vec4 bldTexel(sampler2D tex, vec2 px) {
          vec2 grid = vec2(${cols.toFixed(1)}, ${rows.toFixed(1)});
          vec2 dx = dFdx(vBldUv), dy = dFdy(vBldUv);
          float lod = max(0.0, 0.5 * log2(max(dot(dx * px, dx * px), dot(dy * px, dy * px)) + 1e-8));
          // 縮小層級越高，離格子邊界越遠，才不會取到隔壁視角
          vec2 pad = min(vec2(0.3), 0.5 * exp2(lod) / px);
          vec2 uv = clamp(vBldUv, pad, 1.0 - pad);
          return textureGrad(tex, (vBldCell + uv) / grid, dx / grid, dy / grid);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `vec4 bldC = bldTexel(uBldAtlas, vec2(${CELL_W.toFixed(1)}, ${CELL_H.toFixed(1)}));
        vec4 bldG = bldTexel(uBldGlow, vec2(${(CELL_W / 2).toFixed(1)}, ${(CELL_H / 2).toFixed(1)}));
        // 加蓋以圖集輪廓剪裁；主體只剪掉高低不一的屋脊外側
        if (bldC.a < (vBldPart.x > 0.5 ? (vBldPart.y > 0.5 ? 0.72 : 0.5) : 0.2)) discard;
        bldC.rgb /= vBldPart.y > 0.5 ? 1.0 : max(bldC.a, 0.2);
        diffuseColor.rgb *= bldC.rgb;
        float bldMetal = vBldPart.z * max(vBldPart.x, vBldPart.y);
        ${BUILDING_ALBEDO}`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.86, 0.15, bldG.a);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.45 * bldG.a;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${GLASS_NORMAL}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLASS_REFLECT}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${STREET_BOUNCE}`)
      .replace(
        '#include <emissivemap_fragment>',
        `totalEmissiveRadiance *= bldG.rgb;
        #include <emissivemap_fragment>
        ${NIGHT_STREET}`
      );
    applyFarShadow(shader);
  };
  mat.customProgramCacheKey = () => 'bld-far-4';
  applyWindowLights(mat, { frame: false, litRatio: 0.45 });
  return mat;
}

/** 地面影子：建築底面沿太陽方向掃過的區域，加上牆腳的環境遮蔽 */
function shadeMaterial(shared: Uniforms, extra: Uniforms): THREE.ShaderMaterial {
  const n = FACADE_TYPES.length;
  const mat = new THREE.ShaderMaterial({
    name: 'Buildings_Shade',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: /* glsl */ `
      ${PARS_VERTEX}
      uniform vec4 uSunState;
      uniform float uBldShade;
      uniform vec4 uBldBody[${n}];
      uniform vec4 uBldTop[${n}];
      varying vec2 vQ;      // 建築本地座標（公尺，原點在底面中心）
      varying vec2 vO;      // 影子位移
      varying vec2 vHalf;
      varying vec2 vFade;   // 距離淡出、直射強度
      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main() {
        int t = int(iDim.w + 0.5);
        vec4 b = uBldBody[t] * iDim.xxzz;
        vHalf = vec2(b.y - b.x, b.w - b.z) * 0.5;
        vec2 mid = vec2(b.x + b.y, b.z + b.w) * 0.5;
        float lh = length(uSunState.xz);
        vec2 s = lh > 1e-3 ? -uSunState.xz / lh : vec2(1.0, 0.0);
        float len = uBldTop[t].x * iDim.y * min(lh / max(uSunState.y, 0.05), 3.0);
        // 太陽方向轉到建築本地座標
        float c = cos(iPos.w), sn = sin(iPos.w);
        vec2 ls = vec2(c * s.x - sn * s.y, sn * s.x + c * s.y);
        vO = ls * len;
        vec2 lp = vec2(-ls.y, ls.x);
        float r = dot(abs(ls), vHalf) + 3.0, rp = dot(abs(lp), vHalf) + 3.0;
        vec2 q = ls * mix(-r, len + r, position.x) + lp * mix(-rp, rp, position.y);
        vQ = q;
        float d = bldDist();
        vFade = vec2((1.0 - smoothstep(uBldShade * 0.7, uBldShade, d)) * step(0.001, iDim.y), uSunState.w * smoothstep(0.03, 0.12, uSunState.y));
        vec3 p = iPos.xyz + bldTurn(vec3(q.x + mid.x, 0.0, q.y + mid.y)) + vec3(0.0, 0.3, 0.0);
        if (vFade.x < 0.002) p = iPos.xyz;
        vBldTint = vec4(0.0);
        vBldY = 0.0;
        vec4 mvPosition = viewMatrix * modelMatrix * vec4(p, 1.0);
        // 沿視線往相機移近一點，避開與地形三角面的交錯（螢幕位置不變）
        mvPosition.xyz *= 1.0 - min(0.2, 1.5 / max(length(mvPosition.xyz), 1.0) + 0.004);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ;
      varying vec2 vO;
      varying vec2 vHalf;
      varying vec2 vFade;
      uniform float uShadeUnion;
      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        // 掃掠區＝兩組軸向邊界與兩條平行太陽方向的邊界的交集
        vec2 lo = -vHalf + min(vec2(0.0), vO), hi = vHalf + max(vec2(0.0), vO);
        vec2 e = max(lo - vQ, vQ - hi);
        float len = length(vO);
        vec2 n = len > 0.01 ? vec2(-vO.y, vO.x) / len : vec2(1.0, 0.0);
        float side = len > 0.01 ? abs(dot(vQ, n)) - dot(abs(n), vHalf) : -1.0;
        float sd = max(max(e.x, e.y), side);
        vec2 b = abs(vQ) - vHalf;
        float wall = length(max(b, 0.0));
        float soft = 0.25 + 0.02 * wall + fwidth(sd);
        float shadow = 1.0 - smoothstep(-soft, soft, sd);
        float ao = 0.30 * exp(-wall / 1.3) * (1.0 - smoothstep(2.0, 3.0, wall));
        float a = (1.0 - (1.0 - 0.55 * vFade.y * shadow) * (1.0 - ao)) * vFade.x;
        ${SHADE_OUTPUT}
      }`,
  });
  Object.assign(mat.uniforms, shared, extra, { uSunState: sunState });
  registerShade(mat);
  return mat;
}

export class BuildingField {
  readonly group = new THREE.Group();
  private readonly shared: Uniforms = {
    uBldCam: { value: new THREE.Vector3() },
    uBldRange: { value: new THREE.Vector2(0, 1) },
    uBldNearK: { value: FACADE_TYPES.map(() => 1) },
  };
  private readonly extra: Uniforms;
  private readonly shadeFar = { value: 0 };
  private readonly boxFull = boxGeometry(true);
  private readonly boxBody = boxGeometry(false);
  private readonly quad: THREE.BufferGeometry;
  private readonly farMat: THREE.MeshStandardMaterial;
  /** 自訂最遠距離的分塊：以距離為鍵的材質（著色器相同，只有 uBldRange 不同） */
  private readonly farMats = new Map<number, { mat: THREE.MeshStandardMaterial; range: THREE.IUniform<THREE.Vector2> }>();
  private readonly shadeMat: THREE.ShaderMaterial;
  private nearMat: THREE.MeshStandardMaterial | null = null;
  private kit: CityKit | null = null;
  private atlas: FacadeAtlas | null = null;
  /** 進行中的圖集烘焙（每幀一種建築） */
  private baking: Generator<void, FacadeAtlas> | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private range: BuildingFieldRange = { nearM: 0, farM: 0, shadowM: 0 };
  private readonly chunks = new Set<Chunk>();
  private readonly nearGroup = new THREE.Group();
  private readonly near: Array<{ base: THREE.BufferGeometry; mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; data: Float32Array; buf: THREE.InstancedInterleavedBuffer; n: number }> = [];
  private nearDirty = true;
  private nearCount = 0;
  private readonly nearAt = new THREE.Vector3(Infinity, 0, 0);
  private timeOfDay: 'day' | 'dusk' = 'day';
  private disposed = false;

  constructor(name: string) {
    this.group.name = name;
    this.nearGroup.name = `${name}_Near`;
    this.group.add(this.nearGroup);
    const n = FACADE_TYPES.length;
    const vec = () => Array.from({ length: n }, () => new THREE.Vector4());
    this.extra = { uBldAtlas: { value: null }, uBldGlow: { value: null }, uBldBody: { value: vec() }, uBldCap: { value: vec() }, uBldFrame: { value: vec() }, uBldTop: { value: vec() } };
    this.farMat = farMaterial(this.shared, this.extra);
    this.shadeMat = shadeMaterial(this.shared, { uBldBody: this.extra.uBldBody, uBldTop: this.extra.uBldTop, uBldShade: this.shadeFar });
    this.quad = new THREE.BufferGeometry();
    this.quad.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
  }

  /** 套件載入失敗：之後都不會有房屋 */
  failed = false;

  /** 套件已載入：可以開始配置房屋與樹木，不必等圖集烘焙完 */
  get loaded(): boolean {
    return this.kit !== null;
  }

  /** 套件載入並烘焙完成、可以繪製 */
  get ready(): boolean {
    return this.atlas !== null && this.baking === null;
  }

  /** 載入套件並烘焙立面圖集；WebGL 環境遺失恢復後再呼叫一次 */
  prepare(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
    if (this.kit) {
      this.bake();
      return;
    }
    loadCityKit()
      .then((kit) => {
        if (this.disposed) return;
        const missing = FACADE_TYPES.filter((t) => !kit.geos[t]);
        if (missing.length) throw new Error(`城市套件缺少 ${missing.join('、')}`);
        this.kit = kit;
        this.buildNear(kit);
        this.bake();
      })
      .catch((err) => {
        this.failed = true;
        console.warn('[buildings] 城市套件載入失敗，不顯示房屋：', err);
      });
  }

  /** 開始（或重新開始）烘焙圖集；完成前不顯示建築 */
  private bake(): void {
    if (!this.renderer || !this.kit) return;
    this.baking?.return(null as never);
    this.baking = bakeFacadeAtlas(this.renderer, this.kit, this.atlas ?? undefined);
    this.group.visible = false;
  }

  /** 每幀烘焙一種建築，避免進入遊戲時整段停頓 */
  private stepBake(): void {
    const r = this.baking!.next();
    if (!r.done) return;
    this.baking = null;
    const a = (this.atlas = r.value);
    this.group.visible = true;
    this.nearDirty = true;
    this.extra.uBldAtlas.value = a.color.texture;
    this.extra.uBldGlow.value = a.emissive.texture;
    a.dims.forEach((d, i) => {
      (this.extra.uBldBody.value as THREE.Vector4[])[i].copy(d.body);
      (this.extra.uBldCap.value as THREE.Vector4[])[i].copy(d.cap);
      (this.extra.uBldFrame.value as THREE.Vector4[])[i].copy(d.frame);
      (this.extra.uBldTop.value as THREE.Vector4[])[i].set(d.top.x, d.top.y, d.height, METAL_ROOF.has(FACADE_TYPES[i]) ? 1 : 0);
      (this.shared.uBldNearK.value as number[])[i] = Math.min(TALL_NEAR, Math.max(1, d.height / 24));
    });
  }

  private buildNear(kit: CityKit): void {
    this.nearMat = nearMaterial(kit.material, this.shared);
    this.setTimeOfDay(this.timeOfDay);
    for (const name of FACADE_TYPES) {
      const k = kit.geos[name];
      const base = new THREE.BufferGeometry();
      base.setAttribute('position', new THREE.BufferAttribute(k.pos, 3));
      base.setAttribute('normal', new THREE.BufferAttribute(k.nor, 3));
      base.setAttribute('uv', new THREE.BufferAttribute(k.uv, 2));
      base.setIndex(new THREE.BufferAttribute(k.index, 1));
      const slot = this.nearSlot(base, 64);
      const mesh = new THREE.Mesh(slot.geo, this.nearMat);
      mesh.name = `${this.group.name}_${name}`;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.userData[NO_FAR_SHADOW] = true;
      this.nearGroup.add(mesh);
      this.near.push({ base, mesh, n: 0, ...slot });
    }
  }

  private nearSlot(base: THREE.BufferGeometry, capacity: number) {
    const data = new Float32Array(capacity * STRIDE);
    const attrs = instanceAttributes(data);
    const buf = attrs.iPos.data as THREE.InstancedInterleavedBuffer;
    buf.setUsage(THREE.DynamicDrawUsage);
    return { data, buf, geo: instanced(base, attrs, 0) };
  }

  setRange(range: BuildingFieldRange): void {
    this.range = { ...range };
    this.nearDirty = true;
  }

  setTimeOfDay(mode: 'day' | 'dusk'): void {
    this.timeOfDay = mode;
    const e = mode === 'day' ? 0 : 1;
    this.farMat.emissiveIntensity = e;
    for (const f of this.farMats.values()) f.mat.emissiveIntensity = e;
    if (this.nearMat) this.nearMat.emissiveIntensity = e;
  }

  private farMaterialFor(farM: number | undefined): THREE.MeshStandardMaterial {
    if (farM === undefined) return this.farMat;
    let f = this.farMats.get(farM);
    if (!f) {
      const range = { value: new THREE.Vector2(0, farM) };
      f = { mat: farMaterial({ ...this.shared, uBldRange: range }, this.extra), range };
      f.mat.emissiveIntensity = this.farMat.emissiveIntensity;
      this.farMats.set(farM, f);
    }
    return f.mat;
  }

  add(batch: BuildingBatch): Chunk {
    const attrs = instanceAttributes(batch.data);
    const full = instanced(this.boxFull, attrs, batch.count);
    const body = instanced(this.boxBody, attrs, batch.count);
    const shadeGeo = instanced(this.quad, attrs, batch.count);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < batch.count; i++) {
      lo = Math.min(lo, batch.data[i * STRIDE + 1]);
      hi = Math.max(hi, batch.data[i * STRIDE + 1]);
    }
    const half = batch.size / 2;
    const top = (batch.topM ?? 110) / 2;
    const sphere = new THREE.Sphere(new THREE.Vector3(half, (lo + hi) / 2 + top, half), Math.hypot(half * 1.45, (hi - lo) / 2 + top + 5));
    for (const g of [full, body, shadeGeo]) g.boundingSphere = sphere;
    const far = new THREE.Mesh(full, this.farMaterialFor(batch.farM));
    far.name = `${this.group.name}_Far`;
    far.receiveShadow = true;
    // 立面貼圖有鏤空（discard），排在地形之後畫，被山遮住的部分先由深度測試擋掉
    far.renderOrder = BUILDING_RENDER_ORDER;
    const shade = new THREE.Mesh(shadeGeo, this.shadeMat);
    shade.name = `${this.group.name}_Shade`;
    shade.renderOrder = SHADE_ORDER;
    for (const m of [far, shade]) {
      m.position.set(batch.x, 0, batch.z);
      m.updateMatrix();
      m.matrixAutoUpdate = false;
      m.visible = false;
      m.userData[NO_FAR_SHADOW] = true;
      this.group.add(m);
    }
    const chunk: Chunk = { batch, far, shade, full, body, shadeGeo, maxY: hi };
    this.chunks.add(chunk);
    this.nearDirty = true;
    return chunk;
  }

  /** 逐棟走訪位置在矩形內的建築；data 為 STRIDE 欄、座標相對 ox、oz */
  visit(x0: number, z0: number, x1: number, z1: number, each: (data: Float32Array, o: number, ox: number, oz: number) => void): void {
    for (const { batch: b } of this.chunks) {
      if (b.x > x1 || b.z > z1 || b.x + b.size < x0 || b.z + b.size < z0) continue;
      for (let o = 0; o < b.count * STRIDE; o += STRIDE) {
        const x = b.data[o] + b.x;
        const z = b.data[o + 2] + b.z;
        if (x >= x0 && x < x1 && z >= z0 && z < z1) each(b.data, o, b.x, b.z);
      }
    }
  }

  remove(chunk: Chunk): void {
    if (!this.chunks.delete(chunk)) return;
    this.group.remove(chunk.far, chunk.shade);
    // 共用的盒子頂點由 base 幾何持有：先移除參照再釋放，避免把共用緩衝一起刪掉
    for (const g of [chunk.full, chunk.body, chunk.shadeGeo]) {
      for (const k of ['position', 'bldFace']) g.deleteAttribute(k);
      g.setIndex(null);
      g.dispose();
    }
    this.nearDirty = true;
  }

  private rebuildNear(cam: THREE.Vector3): void {
    this.nearDirty = false;
    this.nearAt.copy(cam);
    const ax = Math.round(cam.x / 64) * 64;
    const az = Math.round(cam.z / 64) * 64;
    this.nearGroup.position.set(ax, 0, az);
    this.nearGroup.updateMatrixWorld(true);
    const nearK = this.shared.uBldNearK.value as number[];
    const reachOf = (k: number) => this.range.nearM * k * (1 + JITTER) + NEAR_STEP_M * 1.5;
    const reach = reachOf(TALL_NEAR);
    for (const s of this.near) s.n = 0;
    this.nearCount = 0;
    if (this.range.nearM > 0) {
      for (const { batch } of this.chunks) {
        const dx = Math.max(batch.x - cam.x, 0, cam.x - batch.x - batch.size);
        const dz = Math.max(batch.z - cam.z, 0, cam.z - batch.z - batch.size);
        if (dx * dx + dz * dz > reach * reach) continue;
        for (let i = 0; i < batch.count; i++) {
          const o = i * STRIDE;
          const x = batch.data[o] + batch.x;
          const z = batch.data[o + 2] + batch.z;
          const type = batch.data[o + 7];
          if (Math.hypot(x - cam.x, batch.data[o + 1] - cam.y, z - cam.z) > reachOf(nearK[type])) continue;
          const slot = this.near[type];
          if ((slot.n + 1) * STRIDE > slot.data.length) this.grow(slot);
          const w = slot.n * STRIDE;
          slot.data.set(batch.data.subarray(o, o + STRIDE), w);
          slot.data[w] = x - ax;
          slot.data[w + 2] = z - az;
          slot.n++;
          this.nearCount++;
        }
      }
    }
    for (const s of this.near) {
      s.geo.instanceCount = s.n;
      s.mesh.visible = s.n > 0;
      if (s.n > 0) {
        s.buf.clearUpdateRanges();
        s.buf.addUpdateRange(0, s.n * STRIDE);
        s.buf.needsUpdate = true;
      }
    }
  }

  private grow(slot: (typeof this.near)[number]): void {
    // 實例容量由幾何第一次繪製時固定，加大時換新幾何
    const next = this.nearSlot(slot.base, (slot.data.length / STRIDE) * 2);
    next.data.set(slot.data);
    this.detach(slot.geo);
    slot.mesh.geometry = next.geo;
    Object.assign(slot, next);
  }

  private detach(g: THREE.InstancedBufferGeometry): void {
    for (const k of ['position', 'normal', 'uv']) g.deleteAttribute(k);
    g.setIndex(null);
    g.dispose();
  }

  update(cam: THREE.Vector3): void {
    if (this.baking) this.stepBake();
    if (!this.ready) return;
    const { nearM, farM, shadowM } = this.range;
    (this.shared.uBldCam.value as THREE.Vector3).copy(cam);
    (this.shared.uBldRange.value as THREE.Vector2).set(nearM, farM);
    for (const f of this.farMats.values()) f.range.value.x = nearM;
    this.shadeFar.value = shadowM;
    for (const c of this.chunks) {
      const b = c.batch;
      const dx = Math.max(b.x - cam.x, 0, cam.x - b.x - b.size);
      const dz = Math.max(b.z - cam.z, 0, cam.z - b.z - b.size);
      const d = Math.hypot(dx, dz, Math.max(0, cam.y - c.maxY - (b.topM ?? 110) - 10));
      c.far.visible = d < (b.farM ?? farM);
      c.far.geometry = d < CAP_M ? c.full : c.body;
      c.shade.visible = d < shadowM;
    }
    if (this.nearDirty || cam.distanceToSquared(this.nearAt) > NEAR_STEP_M * NEAR_STEP_M) this.rebuildNear(cam);
  }

  getStats(): BuildingFieldStats {
    let buildings = 0;
    for (const c of this.chunks) buildings += c.batch.count;
    return { chunks: this.chunks.size, buildings, nearBuildings: this.nearCount };
  }

  dispose(): void {
    this.disposed = true;
    this.baking?.return(null as never);
    this.baking = null;
    for (const c of [...this.chunks]) this.remove(c);
    for (const s of this.near) {
      this.detach(s.geo);
      s.base.dispose();
    }
    this.boxFull.dispose();
    this.boxBody.dispose();
    this.quad.dispose();
    this.farMat.dispose();
    for (const f of this.farMats.values()) f.mat.dispose();
    this.shadeMat.dispose();
    this.nearMat?.dispose();
    this.atlas?.color.dispose();
    this.atlas?.emissive.dispose();
  }
}
export type BuildingChunk = Chunk;
