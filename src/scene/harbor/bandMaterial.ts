import * as THREE from 'three';
import { keepShadeAlpha } from '../atmosphere/shadeUnion';
import { nightUniforms } from '../night/nightLights';
import { BAND_GLSL } from './bandGlsl';

/**
 * 依部位代碼計算外觀的共用材質（不使用貼圖）：部位、沿面座標與尺寸來自 YardSink 的 aInfo、aDim。
 * albedo 為片段著色器的一段程式，可讀寫下列變數：
 * - 讀：part 部位、u／v 沿面座標、seed 亂數、L／H 這一面的長與高、fu／fv 像素寬度、p 世界座標（會移動的物件為本身座標）、bTint 個別配色
 * - 寫：c 底色、a 覆蓋率、bRough 粗糙度、bMetal 金屬度、bGlow 夜間自發光
 */
export interface BandMaterialSpec {
  name: string;
  /** 另外的函式與 uniform 宣告 */
  pars?: string;
  albedo: string;
  uniforms?: Record<string, THREE.IUniform>;
}

const VERTEX_PARS = '#include <common>\nattribute vec4 aInfo;\nattribute vec2 aDim;\nvarying vec4 vBand;\nvarying vec2 vBandDim;\nvarying vec3 vBandWorld;';
// 移動中的物件（實例）用本身的座標，表面紋理才不會滑動
const VERTEX = `#include <begin_vertex>
vBand = aInfo;
vBandDim = aDim;
#ifdef USE_INSTANCING
vBandWorld = position;
#else
vBandWorld = (modelMatrix * vec4(position, 1.0)).xyz;
#endif`;

const HEAD = /* glsl */ `
float bRough = 0.88, bMetal = 0.0;
vec3 bGlow = vec3(0.0);
{
  // 亂數與尺寸內插後有極小誤差，先取整再算雜湊
  float part = floor(vBand.x + 0.5), u = vBand.y, v = vBand.z, seed = floor(vBand.w * 4096.0 + 0.5) / 4096.0;
  float L = max(0.05, floor(vBandDim.x * 64.0 + 0.5) / 64.0), H = max(0.05, floor(vBandDim.y * 64.0 + 0.5) / 64.0);
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 p = vBandWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float nA = tdNoise(vec2(p.x + p.z, p.y * 1.4) / 4.7 + seed * 31.0), nB = tdNoise(vec2(p.x - p.z, p.y) / 0.7 + seed * 17.0);
  float grime = (nA - 0.5) * 0.16 * tdLod(4.7, fw) + (nB - 0.5) * 0.08 * tdLod(0.7, fw), a = 1.0;
  vec3 c = vec3(0.3), bTint = vec3(1.0);
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA) || defined(USE_INSTANCING_COLOR)
  bTint = vColor.rgb;
#endif
`;

const TAIL = /* glsl */ `
  diffuseColor.rgb = c * (1.0 + grime);
  diffuseColor.a = a;
  // 沒有多重取樣時以棋盤狀亂數近似覆蓋率
  float ign = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  if (a < 0.98 && a < 0.04 + 0.22 * ign) discard;
}
`;

/** 部位判斷式 */
export const isPart = (...n: number[]): string => n.map((k) => `(part > ${(k - 0.5).toFixed(1)} && part < ${(k + 0.5).toFixed(1)})`).join(' || ');

export function createBandMaterial(spec: BandMaterialSpec): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide, alphaToCoverage: true });
  keepShadeAlpha(mat);
  mat.name = spec.name;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, spec.uniforms, { uBandNight: nightUniforms.uNight });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_PARS).replace('#include <begin_vertex>', VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vBand;\nvarying vec2 vBandDim;\nvarying vec3 vBandWorld;\nuniform float uBandNight;\n${BAND_GLSL}\n${spec.pars ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${HEAD}${spec.albedo}${TAIL}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = bRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = bMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bGlow * uBandNight;');
  };
  mat.customProgramCacheKey = () => `band-${spec.name}`;
  return mat;
}

/** 投影用：openPart 以後的鏤空部位不投影 */
export function createBandDepthMaterial(name: string, openPart: number): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.name = name;
  mat.onBeforeCompile = (shader) => {
    // 把鏤空部位的頂點移到裁切範圍外
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aInfo;').replace('#include <project_vertex>', `#include <project_vertex>\nif (aInfo.x > ${(openPart - 0.5).toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
  };
  mat.customProgramCacheKey = () => `band-depth-${openPart}`;
  return mat;
}
