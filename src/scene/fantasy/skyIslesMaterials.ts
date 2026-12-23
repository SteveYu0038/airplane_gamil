import * as THREE from 'three';
import { keepShadeAlpha } from '../atmosphere/shadeUnion';
import { nightUniforms } from '../night/nightLights';

/**
 * 浮光群島材質：以 MeshStandardMaterial 為底改寫片段，因此沿用場景的日光、環境光、霧、雲影與對數深度。
 *
 * 頂點資料（tools/blender/sky_isles 烘焙）：
 * - skBake：環境遮蔽、日間／黃昏／月光的日照可見度；三個時段的光源方向固定，因此影子可以預先算好；
 * - skMask：岩石＝草、濕潤、深度、色調；石造物＝青苔、鎏金、發光、色調；其餘見各材質。
 * 擺放多份的物件（樹、碎岩、水晶、尖塔）另有每份的受光 skIBake 與亂數 skIRand。
 */
export const skyUniforms = {
  uSkyTime: { value: 0 },
  uSkyDetail: { value: null as THREE.Texture | null },
  uSkyLeaves: { value: null as THREE.Texture | null },
  /** 接近區域邊緣時特效淡出 */
  uSkyFade: { value: 1 },
  uNight: nightUniforms.uNight,
};

const VERTEX_PARS = /* glsl */ `#include <common>
attribute vec4 skBake;
attribute vec4 skMask;
#ifdef USE_INSTANCING
attribute vec4 skIBake;
attribute float skIRand;
#endif
varying vec4 vSkBake;
varying vec4 vSkMask;
varying vec3 vSkPos;
varying vec3 vSkNor;
varying float vSkRand;
uniform float uSkyTime;
`;

const VERTEX_MAIN = /* glsl */ `
vSkBake = skBake;
vSkMask = skMask;
vSkRand = 0.0;
mat3 skRot = mat3(modelMatrix);
#ifdef USE_INSTANCING
skRot = skRot * mat3(instanceMatrix);
vSkBake *= skIBake;
vSkRand = skIRand;
#endif
vSkPos = skRot * transformed + vSkRand * 311.0;
vSkNor = normalize(skRot * objectNormal);
`;

const FRAGMENT_PARS = /* glsl */ `#include <common>
varying vec4 vSkBake;
varying vec4 vSkMask;
varying vec3 vSkPos;
varying vec3 vSkNor;
varying float vSkRand;
uniform float uSkyTime;
uniform float uNight;
uniform float uSkyFade;
uniform sampler2D uSkyDetail;
// 夜間極光與星光的漫射，讓輪廓與草木在月光之外仍可辨識
#define NIGHT_FILL(up) mix(vec3(0.020, 0.050, 0.085), vec3(0.060, 0.170, 0.150), clamp((up) * 0.5 + 0.5, 0.0, 1.0))
float skHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// 三向投影：回傳岩石明暗、草叢高度與世界座標的法線偏移
void skTri(vec3 p, vec3 w, float s, out vec2 tone, out vec3 bump) {
  vec4 a = texture2D(uSkyDetail, p.zy * s);
  vec4 b = texture2D(uSkyDetail, p.xy * s + 0.37);
  vec4 c = texture2D(uSkyDetail, p.xz * s + 0.71);
  tone = a.ba * w.x + b.ba * w.z + c.ba * w.y;
  vec2 da = a.rg * 2.0 - 1.0, db = b.rg * 2.0 - 1.0, dc = c.rg * 2.0 - 1.0;
  bump = vec3(0.0, -da.y, da.x) * w.x + vec3(db.x, -db.y, 0.0) * w.z + vec3(dc.x, 0.0, -dc.y) * w.y;
}
vec3 skWeights(vec3 n) { vec3 w = pow(abs(n), vec3(4.0)); return w / (w.x + w.y + w.z); }
`;

/** 三個時段的日照可見度依 uNight（0 日間、0.6 黃昏、1 夜間）內插 */
const SUN = /* glsl */ `
float skAo = vSkBake.x;
float skSun = mix(mix(vSkBake.y, vSkBake.z, clamp(uNight / 0.6, 0.0, 1.0)), vSkBake.w, clamp((uNight - 0.6) / 0.4, 0.0, 1.0));
`;

const SUN_CALL = 'directLight.color *= cloudSunK;';

/** 把烘焙的日照可見度乘到方向光；雲影片段已安裝時接在其後 */
export function skyLightsChunk(): string {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes(SUN_CALL)) return chunk.replace(SUN_CALL, 'directLight.color *= cloudSunK * skSun;');
  const start = chunk.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const call = 'RE_Direct( directLight, geometryPosition';
  const at = chunk.indexOf(call, start);
  if (start < 0 || at < 0) return chunk;
  return `${chunk.slice(0, at)}directLight.color *= skSun;\n\t\t${chunk.slice(at)}`;
}

interface Patch {
  key: string;
  /** 額外的頂點宣告與位移（可改寫 transformed） */
  vertexPars?: string;
  vertex?: string;
  fragmentPars?: string;
  /** 設定 diffuseColor；可用 skW（三向權重）、skN（世界法線） */
  albedo: string;
  normal?: string;
  roughness?: string;
  metalness?: string;
  emissive?: string;
  /** 燈光計算之後（例如透光） */
  light?: string;
  uniforms?: Record<string, THREE.IUniform>;
}

function patch(mat: THREE.MeshStandardMaterial, p: Patch): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, skyUniforms, p.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_PARS + (p.vertexPars ?? ''))
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.vertex ?? ''}\n${VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_PARS + (p.fragmentPars ?? ''))
      .replace('#include <color_fragment>', `${SUN}\nvec3 skN = normalize(vSkNor);\nvec3 skW = skWeights(skN);\nvec3 skBump = vec3(0.0);\nfloat skRough = 1.0;\nfloat skMetal = 0.0;\nvec3 skGlow = vec3(0.0);\n${p.albedo}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor *= skRough;\n${p.roughness ?? ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor = skMetal;\n${p.metalness ?? ''}`)
      .replace('#include <normal_fragment_maps>', p.normal ?? 'normal = normalize(mat3(viewMatrix) * normalize(skN + skBump));')
      .replace('#include <emissivemap_fragment>', `${p.emissive ?? ''}\ntotalEmissiveRadiance += skGlow + diffuseColor.rgb * skAo * NIGHT_FILL(skN.y) * smoothstep(0.55, 1.0, uNight);`)
      .replace('#include <lights_fragment_begin>', skyLightsChunk())
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= skAo;\nreflectedLight.indirectSpecular *= skAo * skAo;\n${p.light ?? ''}`);
  };
  mat.customProgramCacheKey = () => `sky-isles-${p.key}`;
  return mat;
}

/** 岩石與草：岩層色帶、青苔、草坡花叢、島底的發光礦脈 */
export function rockMaterial(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'rock',
    albedo: /* glsl */ `
vec2 skT1, skT2;
vec3 skB1, skB2;
skTri(vSkPos, skW, 1.0 / 92.0, skT1, skB1);
skTri(vSkPos, skW, 1.0 / 19.0, skT2, skB2);
float skTone = skT1.x * 0.6 + skT2.x * 0.4;
// 岩層：高度加上低頻起伏後取色帶
float skY = vSkPos.y + (vSkMask.w - 0.5) * 46.0 + skT1.x * 10.0;
float skBand = texture2D(uSkyDetail, vec2(0.13, skY / 210.0)).b * 0.65 + texture2D(uSkyDetail, vec2(0.61, skY / 57.0)).b * 0.35;
vec3 skRock = mix(vec3(0.235, 0.185, 0.155), vec3(0.60, 0.49, 0.37), smoothstep(0.32, 0.74, skBand));
skRock = mix(skRock, vec3(0.43, 0.36, 0.36), smoothstep(0.45, 0.8, vSkMask.w) * 0.45);
// 越深處偏藍紫，與上方暖色岩壁拉開層次
skRock = mix(skRock, vec3(0.20, 0.20, 0.31), smoothstep(0.25, 0.95, vSkMask.z) * 0.72);
skRock *= 0.42 + 1.15 * skTone;
float skG = clamp(vSkMask.x + (skT1.y - 0.5) * 0.7 * step(0.02, vSkMask.x), 0.0, 1.0);
skG = smoothstep(0.30, 0.62, skG + (skT2.y - 0.5) * 0.35);
float skPatch = texture2D(uSkyDetail, vSkPos.xz / 410.0).a;
vec3 skGrass = mix(vec3(0.085, 0.205, 0.060), vec3(0.265, 0.390, 0.085), smoothstep(0.25, 0.75, skT1.y * 0.55 + skPatch * 0.5));
skGrass = mix(skGrass, vec3(0.10, 0.30, 0.19), smoothstep(0.52, 0.75, skPatch) * 0.6);
skGrass *= 0.55 + 0.95 * skT2.y;
// 花叢：近看為小花點，遠看為淡色斑塊
float skFine = texture2D(uSkyDetail, vSkPos.xz / 6.3).a;
float skBloom = smoothstep(0.50, 0.70, texture2D(uSkyDetail, vSkPos.zx / 260.0 + 0.2).a) * smoothstep(0.52, 0.66, skFine);
vec3 skFlower = skPatch > 0.5 ? vec3(0.86, 0.52, 0.72) : vec3(0.90, 0.82, 0.55);
skGrass = mix(skGrass, skFlower, skBloom * 0.65);
diffuseColor.rgb = mix(skRock, skGrass, skG);
diffuseColor.rgb *= mix(1.0, 0.45, vSkMask.y);
skBump = (skB1 * 0.95 + skB2 * 0.60) * mix(1.0, 0.28, skG);
skRough = mix(mix(0.92, 0.98, skG), 0.30, vSkMask.y * 0.8);
// 礦脈：細線沿岩面蜿蜒，日間微亮、入夜後明顯
float skV = texture2D(uSkyDetail, (vSkPos.xy * skW.z + vSkPos.zy * skW.x + vSkPos.xz * skW.y) / 520.0, 3.5).b;
float skVw = max(0.010, fwidth(skV) * 1.2);
float skVein = (1.0 - smoothstep(0.0, skVw, abs(skV - 0.55))) * min(1.0, 0.016 / skVw) * smoothstep(0.12, 0.45, vSkMask.z) * smoothstep(0.42, 0.62, vSkMask.w) * (1.0 - skG);
float skPulse = 0.65 + 0.35 * sin(uSkyTime * 0.8 + vSkPos.y * 0.035);
skGlow = vec3(0.10, 0.75, 0.85) * skVein * skPulse * mix(0.35, 2.6, uNight);
// 入夜後島底有一層極淡的冷光，輪廓不致全黑
skGlow += vec3(0.010, 0.030, 0.045) * smoothstep(0.1, 0.8, vSkMask.z) * uNight * diffuseColor.rgb * 6.0;`,
  });
}

/** 樹皮：縱向紋理、樹基青苔、枝幹間的光脈 */
export function woodMaterial(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'wood',
    albedo: /* glsl */ `
vec2 skT1, skT2;
vec3 skB1, skB2;
skTri(vSkPos.yxz * vec3(0.30, 1.0, 1.0), skW.yxz, 1.0 / 34.0, skT1, skB1);
skTri(vSkPos, skW, 1.0 / 13.0, skT2, skB2);
vec3 skBark = mix(vec3(0.115, 0.080, 0.060), vec3(0.40, 0.31, 0.225), smoothstep(0.25, 0.8, skT1.x));
skBark *= 0.6 + 0.8 * skT2.x;
float skMoss = smoothstep(0.25, 0.6, vSkMask.x + (skT2.y - 0.5) * 0.7);
diffuseColor.rgb = mix(skBark, vec3(0.12, 0.24, 0.07) * (0.6 + skT2.y), skMoss * 0.85);
skBump = skB1.yxz * 0.7 + skB2 * 0.35;
skRough = 0.94;
float skV = texture2D(uSkyDetail, (vSkPos.xy * skW.z + vSkPos.zy * skW.x) / vec2(150.0, 520.0), 2.5).b;
float skVw = max(0.014, fwidth(skV) * 1.2);
float skVein = (1.0 - smoothstep(0.0, skVw, abs(skV - 0.54))) * min(1.0, 0.022 / skVw) * vSkMask.z;
skGlow = vec3(0.35, 1.0, 0.62) * skVein * (0.6 + 0.4 * sin(uSkyTime * 0.9 - vSkPos.y * 0.03)) * mix(0.25, 1.9, uNight);`,
  });
}

/** 石造物：象牙白石材、鎏金、符文與燈火 */
export function stoneMaterial(): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'stone',
    albedo: /* glsl */ `
vec2 skT1, skT2;
vec3 skB1, skB2;
skTri(vSkPos, skW, 1.0 / 41.0, skT1, skB1);
skTri(vSkPos, skW, 1.0 / 9.0, skT2, skB2);
skAo = 0.18 + 0.82 * skAo;
float skGold = smoothstep(0.4, 0.6, vSkMask.y);
float skLit = smoothstep(0.2, 0.5, vSkMask.z);
vec3 skStone = mix(vec3(0.40, 0.37, 0.35), vec3(0.74, 0.68, 0.58), vSkMask.w) * (0.55 + 0.75 * mix(skT1.x, skT2.x, 0.5));
float skMoss = smoothstep(0.55, 0.95, skN.y * 0.45 + skT1.y * 0.7 + (1.0 - skAo) * 0.45) * (1.0 - skGold);
skStone = mix(skStone, vec3(0.14, 0.24, 0.08), skMoss * 0.55);
vec3 skGilt = mix(vec3(0.95, 0.62, 0.24), vec3(0.62, 0.40, 0.18), smoothstep(0.55, 0.3, skT1.x));
diffuseColor.rgb = mix(skStone, skGilt, skGold);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.10, 0.12), skLit);
skBump = (skB1 * 0.22 + skB2 * 0.20) * (1.0 - skGold * 0.75) * (1.0 - skLit);
skRough = mix(0.82, 0.34 + 0.25 * (1.0 - skT1.x), skGold);
skMetal = skGold * 0.92;
float skPulse = 0.78 + 0.22 * sin(uSkyTime * 1.3 + vSkMask.w * 40.0 + vSkRand * 20.0);
// 色調低於 0.35 的發光面為暖色燈火（窗、祭壇），其餘為青色符文
vec3 skHue = vSkMask.w < 0.35 ? vec3(1.55, 0.95, 0.42) : vec3(0.28, 1.15, 1.45);
skGlow = skHue * skLit * skPulse * mix(vSkMask.w < 0.35 ? 0.35 : 1.15, 2.4, uNight);`,
  });
}

/** 水晶：內部折射感、稜邊亮度與自發光 */
export function crystalMaterial(colorA: THREE.Color, colorB: THREE.Color, key: string): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: `crystal-${key}`,
    uniforms: { uCryA: { value: colorA }, uCryB: { value: colorB } },
    fragmentPars: 'uniform vec3 uCryA;\nuniform vec3 uCryB;\n',
    albedo: /* glsl */ `
vec3 skV3 = normalize(transpose(mat3(viewMatrix)) * -vViewPosition);
float skFres = pow(1.0 - clamp(abs(dot(skN, skV3)), 0.0, 1.0), 2.5);
// 折射向量取樣內部裂紋：視角移動時花紋跟著錯動
vec3 skRef = refract(skV3, skN, 0.72);
vec3 skIn = vSkPos + skRef * 5.0;
float skCrack = texture2D(uSkyDetail, skIn.xy / 21.0).b * 0.5 + texture2D(uSkyDetail, skIn.zy / 13.0).b * 0.5;
diffuseColor.rgb = mix(uCryA, uCryB, skCrack) * 0.55;
skRough = 0.10 + 0.18 * skCrack;
float skPulse = 0.8 + 0.2 * sin(uSkyTime * 0.9 + vSkRand * 30.0);
skGlow = (uCryA * vSkMask.z * vSkMask.z * (0.4 + 1.3 * smoothstep(0.45, 0.75, skCrack)) + uCryB * skFres * 0.55) * skPulse * mix(0.75, 2.3, uNight);`,
    normal: 'normal = normalize(mat3(viewMatrix) * skN);',
  });
}

/** 枝葉卡片：柔和樹冠法線、透光、微風；mode＝world（古樹）或 small（小樹） */
export function leafMaterial(mode: 'world' | 'small'): THREE.MeshStandardMaterial {
  const world = mode === 'world';
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
  keepShadeAlpha(mat);
  return patch(mat, {
    key: `leaf-${mode}`,
    vertexPars: 'varying vec2 vSkUv;\n',
    vertex: world
      ? /* glsl */ `vSkUv = uv;
float skPh = uSkyTime * 0.9 + skMask.x * 31.0;
transformed += vec3(sin(skPh + position.y * 0.02), 0.5 * sin(skPh * 1.3 + position.x * 0.03), cos(skPh * 0.8 + position.z * 0.02)) * (0.9 + skMask.w * 9.0);`
      : /* glsl */ `vSkUv = uv;
#ifdef USE_INSTANCING
float skPh = uSkyTime * 1.4 + skIRand * 60.0;
transformed.xz += vec2(sin(skPh + position.y * 3.0), cos(skPh * 0.8 + position.x * 4.0)) * 0.012 * position.y;
#endif`,
    fragmentPars: 'varying vec2 vSkUv;\nuniform sampler2D uSkyLeaves;\n',
    albedo: /* glsl */ `
vec4 skTex = texture2D(uSkyLeaves, vSkUv);
vec2 skTexel = fwidth(vSkUv) * vec2(2048.0, 1024.0);
float skMip = max(0.0, log2(max(skTexel.x, skTexel.y)));
float skA = skTex.a * (1.0 + skMip * 0.22);
skA = clamp((skA - 0.42) / max(fwidth(skA), 1e-3) + 0.5, 0.0, 1.0);
if (skA < 0.03) discard;
diffuseColor.a = skA;
vec3 skLeaf = skTex.rgb;
${
  world
    ? `// 樹冠由內而外、由下而上從翠綠轉為金綠
skLeaf = mix(skLeaf, vec3(dot(skLeaf, vec3(0.35, 0.5, 0.15))) * vec3(1.75, 1.12, 0.22), smoothstep(0.30, 1.0, vSkMask.y + (vSkMask.x - 0.5) * 0.7) * 0.75);
skLeaf *= 1.20 + 0.45 * vSkMask.x;
skAo = 0.30 + 0.70 * skAo;`
    : `skLeaf *= mix(vec3(1.05, 1.15, 0.95), vec3(1.45, 1.35, 1.25), fract(vSkRand * 7.13));
skAo = 0.25 + 0.75 * skAo;
skLeaf *= 0.85 + 0.3 * vSkMask.x;`
}
diffuseColor.rgb = skLeaf;
skRough = 0.78;
float skPulse = 0.5 + 0.5 * sin(uSkyTime * 0.7 + vSkMask.x * 25.0 + vSkPos.x * 0.02 + vSkPos.z * 0.017);
skGlow = skLeaf * skTex.rgb * ${world ? 'mix(0.03, 0.85, uNight) * (0.35 + 0.95 * skPulse * skPulse) * (0.45 + 0.75 * vSkMask.z)' : 'mix(0.0, 0.22, uNight) * (0.5 + 0.5 * skPulse)'};`,
    normal: '// 樹冠法線不隨卡片正反面翻轉\nnormal = normalize(mat3(viewMatrix) * skN);',
    light: /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  // 逆光穿透葉片
  vec3 skL = directionalLights[0].direction;
  float skBack = clamp(dot(-normal, skL) * 0.6 + 0.4, 0.0, 1.0);
  float skFwd = pow(clamp(dot(-geometryViewDir, skL), 0.0, 1.0), 6.0);
  reflectedLight.directDiffuse += directionalLights[0].color * cloudSunK * skSun * diffuseColor.rgb * RECIPROCAL_PI * (0.55 * skBack + 0.9 * skFwd);
}
#endif`,
  });
}

/** 天鯨：深藍背、淺腹、星點斑紋與半透光鰭緣；身軀與胸鰭以頂點著色器擺動 */
export function whaleMaterial(phase: { value: number }): THREE.MeshStandardMaterial {
  return patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'whale',
    uniforms: { uPhase: phase },
    vertexPars: 'uniform float uPhase;\nvarying vec3 vSkObj;\n',
    // 模型頭朝 −z（glTF），體長約 180 m；尾部擺幅最大
    vertex: /* glsl */ `vSkObj = position;
{
  float skTail = clamp((position.z + 30.0) / 130.0, 0.0, 1.0);
  transformed.y += sin(uPhase - position.z * 0.024) * (1.2 + 15.0 * skTail * skTail);
  float skWing = max(abs(position.x) - 14.0, 0.0);
  float skFlap = sin(uPhase * 0.5 + 0.6 - skWing * 0.018);
  transformed.y += skFlap * skWing * 0.30 * (1.0 - skTail);
  transformed.x -= sign(position.x) * skFlap * skFlap * skWing * 0.05 * (1.0 - skTail);
}`,
    fragmentPars: 'varying vec3 vSkObj;\n',
    albedo: /* glsl */ `
vec2 skT1;
vec3 skB1;
skTri(vSkObj, skW, 1.0 / 26.0, skT1, skB1);
float skBelly = smoothstep(0.35, 0.72, vSkMask.x + (skT1.y - 0.5) * 0.25);
vec3 skSkin = mix(vec3(0.030, 0.070, 0.165), vec3(0.075, 0.170, 0.300), skT1.y);
diffuseColor.rgb = mix(skSkin, vec3(0.62, 0.70, 0.74) * (0.75 + 0.35 * skT1.y), skBelly);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), smoothstep(0.35, 0.7, vSkMask.y));
skBump = skB1 * 0.10;
skRough = 0.42 + 0.2 * skT1.y;
// 背部星點：以格點亂數決定位置、大小與閃爍
vec2 skC = vec2(abs(vSkObj.x), vSkObj.z) / 4.6;
vec2 skI = floor(skC), skF = fract(skC) - 0.5;
float skR = skHash(skI);
vec2 skO = vec2(skHash(skI + 3.1), skHash(skI + 7.7)) * 0.6 - 0.3;
float skStar = smoothstep(0.10 + 0.16 * skR, 0.0, length(skF - skO)) * step(0.42, skR);
skStar *= 0.6 + 0.4 * sin(uSkyTime * (0.8 + skR * 2.0) + skR * 40.0);
// 沿體側的光帶
float skLine = 1.0 - smoothstep(0.0, 0.05, abs(vSkMask.x - 0.30 - 0.03 * sin(vSkObj.z * 0.12)));
float skFres = pow(1.0 - clamp(abs(dot(skN, normalize(transpose(mat3(viewMatrix)) * -vViewPosition))), 0.0, 1.0), 3.0);
skGlow = vec3(0.20, 0.95, 1.25) * (skStar * (1.0 - skBelly) * 1.5 + skLine * 0.5 * (1.0 - vSkMask.w)) * mix(0.75, 2.2, uNight);
skGlow += mix(vec3(0.05, 0.20, 0.32), vec3(0.28, 0.16, 0.42), vSkMask.w) * (skFres * 0.55 + vSkMask.w * vSkMask.w * 0.30) * mix(0.6, 1.4, uNight);
skAo = mix(skAo, 1.0, 0.25);
skSun = 1.0;`,
  });
}
