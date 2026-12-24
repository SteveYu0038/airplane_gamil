import * as THREE from 'three';
import { GLASS_REFLECT, STREET_BOUNCE } from '../buildings/buildingField';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';

/**
 * 特色建築的近景材質細節（第五輪第五批之二）。
 *
 * 地標套件的 16 種材質共用小尺寸重複貼圖，近看牆面、鋪面與草皮都過於乾淨，重複圖樣明顯。
 * 這裡在片段著色器內依「地標本身的座標（公尺）」與貼圖座標即時計算，不增加貼圖：
 * - 牆面（石材、灰泥、開窗牆、紅磚）：雨痕、牆腳污漬、大小斑駁、水平面積塵；開窗牆的窗簾逐窗不同
 * - 玻璃帷幕：逐片深淺、窗簾、安裝角度差與反射
 * - 屋瓦、金屬板：逐片色差、順坡水痕；金屬板輕微不平整
 * - 鋪面：60 公分鋪石逐塊色差、接縫、水漬；草皮：草束、割草痕、枯黃斑；水面：波紋
 * - 非地面材質加上地面與對街反射的日光（同城市建築）
 *
 * 細節小於約一個像素時以平均值取代（tdLod），遠看不閃爍。色差與污漬程度為遊戲設定，非實測。
 */
export type LandmarkSurface = 'wall' | 'window' | 'glass' | 'tile' | 'panel' | 'paving' | 'grass' | 'water';

/** 材質名稱對應的細節種類；未列出的（燈、障礙燈、格扇、彩畫）維持原樣 */
export const LANDMARK_SURFACES: Readonly<Record<string, LandmarkSurface>> = {
  M_LMK_Plain: 'wall',
  M_LMK_Stone: 'wall',
  M_LMK_RedBrick: 'wall',
  M_LMK_Window: 'window',
  M_LMK_Glass: 'glass',
  M_LMK_Tile: 'tile',
  M_LMK_Panel: 'panel',
  M_LMK_Paving: 'paving',
  M_LMK_Grass: 'grass',
  M_LMK_Water: 'water',
};

/** 大片金屬屋面：套件原設定的高金屬度、低粗糙度在日光下整片過曝，改為烤漆鋼板的反射程度 */
export const LANDMARK_FINISH: Readonly<Record<string, { roughness: number; metalness: number }>> = {
  M_LMK_Metal: { roughness: 0.58, metalness: 0.4 },
  M_LMK_Panel: { roughness: 0.6, metalness: 0.4 },
};

/** 水面波紋用的時間（秒） */
export const landmarkTime = { value: 0 };

const PARS = /* glsl */ `
varying vec3 vLkP;
varying vec3 vLkN;
uniform float uLkTime;
${DETAIL_NOISE_GLSL}
float lkH = 0.0;      // 細節高度（公尺），供法線擾動
float lkLine(float x, float p, float w, float fw) {
  // 週期 p、寬 w 的線條在像素範圍內的涵蓋比例
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return clamp((0.5 * w + 0.5 * fw - d) / fw, 0.0, 1.0) * min(1.0, w / fw + step(fw, w));
}
vec3 lkBump(vec3 N, float h, float face) {
  vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
  vec3 r1 = cross(dy, N), r2 = cross(N, dx);
  float det = dot(dx, r1) * face;
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * N - g);
}
`;

/** 牆面：雨痕、斑駁、牆腳；水平面改為積塵與水漬。soil＝整體強度 */
const wall = (soil: number) => /* glsl */ `
  float side = 1.0 - smoothstep(0.35, 0.75, abs(n.y));
  vec2 wt = normalize(vec2(-n.z, n.x) + 1e-5);
  vec2 q = vec2(dot(vLkP.xz, wt), vLkP.y);
  float dirt = 0.0;
  if (side > 0.01) {
    // 同一面牆的水平座標另加牆面位置，相鄰牆面的紋理不連成一片
    q.x += floor(dot(vLkP.xz, vec2(wt.y, -wt.x)) / 3.0) * 17.0;
    float s1 = tdNoise(vec2(q.x / 0.42, q.y / 7.0)), s2 = tdNoise(vec2(q.x / 0.13 + 7.0, q.y / 2.6 + 3.0));
    float area = smoothstep(0.30, 0.75, tdNoise(q / vec2(5.5, 9.0) + 11.0));
    float streak = smoothstep(0.50, 0.88, mix(0.5, s1, tdLod(0.42, fw)) * 0.62 + mix(0.5, s2, tdLod(0.13, fw)) * 0.38) * area;
    float foot = exp(-max(vLkP.y - 0.3, 0.0) / 0.9) * (0.45 + 0.75 * tdNoise(vec2(q.x / 1.3, q.y / 0.6)));
    float blot = (tdNoise(q / 6.1) - 0.5) * 0.12 + (tdNoise(q / 1.7 + 5.0) - 0.5) * 0.10 * tdLod(1.7, fw) + (tdNoise(q / 0.31 + 9.0) - 0.5) * 0.07 * tdLod(0.31, fw);
    dirt = side * (streak * 0.34 + foot * 0.38 - blot * 0.8);
  }
  float top = smoothstep(0.75, 0.95, n.y);
  if (top > 0.01) {
    vec2 p = vLkP.xz;
    float w1 = tdNoise(p / 4.3) * 0.6 + tdNoise(p / 1.15 + 3.0) * 0.4;
    float pool = smoothstep(0.52, 0.72, w1), rim = smoothstep(0.44, 0.54, w1) - smoothstep(0.54, 0.66, w1);
    dirt = mix(dirt, 0.10 + pool * 0.20 + rim * 0.12 + (tdNoise(p / 0.4) - 0.5) * 0.10 * tdLod(0.4, fw), top);
  }
  dirt *= ${soil.toFixed(2)} * (1.0 - glassy);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.58, 0.50), clamp(dirt, -0.35, 0.9));
  roughnessFactor = clamp(roughnessFactor + dirt * 0.25, 0.04, 1.0);`;

/** 逐窗的窗簾與室內深淺。cells＝一張貼圖內的窗數；lo、hi＝窗洞在一格內的下緣與上緣 */
const blinds = (cells: [number, number], lo: number, hi: number, ratio: number) => /* glsl */ `
  {
    vec2 g = vMapUv * vec2(${cells[0].toFixed(1)}, ${cells[1].toFixed(1)});
    vec2 id = floor(g);
    float r1 = tdHash(id + 3.0), r2 = tdHash(id + 41.0), r3 = tdHash(id + 97.0);
    float lod = 1.0 - smoothstep(0.35, 1.1, max(fwidth(g).x, fwidth(g).y));
    float cut = mix(${hi.toFixed(2)}, ${lo.toFixed(2)}, r2 * r2 * 0.9 + 0.08);
    float drop = step(r1, ${ratio.toFixed(2)}) * smoothstep(cut - 0.012, cut + 0.012, fract(g.y));
    float k = mix(${(ratio * 0.36).toFixed(3)}, drop, lod) * glassy;
    vec3 cloth = r3 < 0.6 ? vec3(0.42, 0.40, 0.36) : r3 < 0.85 ? vec3(0.30, 0.32, 0.33) : vec3(0.36, 0.28, 0.20);
    diffuseColor.rgb *= 1.0 + glassy * (r3 - 0.5) * 0.55 * lod;
    // 窗簾在玻璃後方：底色變亮，玻璃的反射仍在
    diffuseColor.rgb = mix(diffuseColor.rgb, cloth * 0.62, k * 0.75);
    metalnessFactor *= 1.0 - 0.7 * k;
    lkTilt = (vec2(tdHash(id + 11.0), tdHash(id + 23.0)) - 0.5) * glassy * 0.06 * lod;
  }`;

const BODY: Record<LandmarkSurface, string> = {
  wall: wall(1),
  window: `${blinds([4, 2], 0.27, 0.8, 0.5)}\n${wall(1)}`,
  glass: `${blinds([8, 2], 0.22, 1.0, 0.34)}\n${wall(0.35)}`,
  tile: /* glsl */ `
  {
    vec2 g = vMapUv * 10.0;                       // 每格一片瓦（0.4 m）
    float lod = tdLod(0.4, fw);
    vec2 id = floor(g);
    float r = tdHash(id), r2 = tdHash(id + 31.0);
    vec2 p = vMapUv * 4.0;
    float moss = smoothstep(0.50, 0.85, tdNoise(p / vec2(1.6, 3.4) + 5.0) * 0.6 + tdNoise(p / vec2(0.45, 1.5)) * 0.4);
    float run = smoothstep(0.55, 0.9, tdNoise(vec2(p.x / 0.42, p.y / 6.0 + 9.0)));
    float k = 1.0 + ((r - 0.5) * 0.22 + step(0.97, r2) * 0.22 - step(r2, 0.04) * 0.20) * lod + (tdNoise(p / 5.3) - 0.5) * 0.16;
    // 黃、橘色琉璃瓦的釉色較亮；底圖偏灰，補回亮度
    k *= mix(1.05, 1.38, smoothstep(0.1, 0.5, diffuseColor.r - diffuseColor.b));
    diffuseColor.rgb *= k * (1.0 - 0.10 * run);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.66, 0.52), moss * 0.34);
    roughnessFactor = clamp(roughnessFactor + moss * 0.22 + (r - 0.5) * 0.10 * lod, 0.05, 1.0);
  }`,
  panel: /* glsl */ `
  {
    vec2 p = vMapUv * 4.0;
    vec2 id = floor(p / vec2(0.5, 2.0));
    float r = tdHash(id + 5.0);
    float run = smoothstep(0.50, 0.9, tdNoise(vec2(p.x / 0.35, p.y / 5.0)) * 0.6 + tdNoise(vec2(p.x / 1.4 + 3.0, p.y / 9.0)) * 0.4);
    float k = 1.0 + (r - 0.5) * 0.10 * tdLod(0.5, fw) + (tdNoise(p / 7.7) - 0.5) * 0.14;
    diffuseColor.rgb *= k * mix(vec3(1.0), vec3(0.70, 0.67, 0.61), run * 0.42);
    roughnessFactor = clamp(roughnessFactor + run * 0.18 + (r - 0.5) * 0.12, 0.08, 1.0);
    // 薄板輕微不平整：反射略為扭曲
    lkH = (tdNoise(p / vec2(0.5, 1.1) + r * 7.0) * 0.006 + tdNoise(p / 2.9) * 0.012) * tdLod(0.5, fw);
  }`,
  paving: /* glsl */ `
  {
    vec2 p = vMapUv * 12.0;
    // 60 公分鋪石，隔排錯縫
    float row = floor(p.y / 0.6);
    vec2 s = vec2(p.x + mod(row, 2.0) * 0.3, p.y);
    vec2 id = vec2(floor(s.x / 0.6), row);
    float l = tdLod(0.6, fw);
    float r = tdHash(id + 13.0), r2 = tdHash(id + 71.0);
    float tone = (r - 0.5) * 0.20 + step(0.94, r2) * 0.14 - step(r2, 0.07) * 0.18;
    float joint = max(lkLine(s.x, 0.6, 0.008, fwidth(s.x)), lkLine(p.y, 0.6, 0.008, fwidth(p.y)));
    float big = (tdNoise(p / 17.0) - 0.5) * 0.20 + (tdNoise(p / 5.1 + 7.0) - 0.5) * 0.14 * tdLod(5.1, fw);
    float w1 = tdNoise(p / 3.3 + 21.0) * 0.55 + tdNoise(p / 0.8 + 2.0) * 0.45;
    float stain = smoothstep(0.60, 0.82, w1);
    float grit = (tdNoise(p / 0.045) - 0.5) * 0.16 * tdLod(0.045, fw) + (tdNoise(p / 0.21) - 0.5) * 0.10 * tdLod(0.21, fw);
    // 口香糖與滴漬
    vec2 gc = floor(p / 0.9);
    float gum = step(0.72, tdHash(gc + 5.0)) * (1.0 - smoothstep(0.018, 0.035, length(p - (gc + 0.2 + 0.6 * vec2(tdHash(gc), tdHash(gc + 9.0))) * 0.9))) * tdLod(0.04, fw);
    diffuseColor.rgb *= (1.0 + tone * l + big + grit) * (1.0 - 0.40 * joint) * (1.0 - 0.35 * gum);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.64, 0.58), stain * 0.55);
    roughnessFactor = clamp(roughnessFactor - stain * 0.14 + (r - 0.5) * 0.12 * l, 0.2, 1.0);
    lkH = (-joint * 0.004 + (r - 0.5) * 0.0) * tdLod(0.02, fw);
  }`,
  grass: /* glsl */ `
  {
    // 綠籬、灌木的側面改用沿牆距離與高度，紋理才不會上下拉長
    vec3 an = abs(n);
    vec2 gp = an.y > 0.55 ? vLkP.xz : an.x > an.z ? vec2(vLkP.z, vLkP.y * 1.3) : vec2(vLkP.x, vLkP.y * 1.3);
    vec2 p = mat2(0.829, 0.559, -0.559, 0.829) * gp;
    float n1 = tdNoise(p / 21.0 + 3.0), n2 = tdNoise(p / 6.3 + 8.0), n3 = tdNoise(p / 1.9 + 1.0);
    float t1 = tdNoise(p / 0.42) - 0.5, t2 = tdNoise(p / 0.13 + 5.0) - 0.5, t3 = tdNoise(p / 0.04 + 9.0) - 0.5;
    float l1 = tdLod(0.42, fw), l2 = tdLod(0.13, fw), l3 = tdLod(0.04, fw);
    float tuft = t1 * 0.45 * l1 + t2 * 0.55 * l2 + t3 * 0.5 * l3;
    // 庭園草坪：比機場草皮翠綠，每 2.2 m 一道割草痕
    vec3 c = mix(vec3(0.050, 0.098, 0.022), vec3(0.098, 0.152, 0.038), n2 * 0.6 + n1 * 0.4);
    c = mix(c, vec3(0.185, 0.172, 0.070), smoothstep(0.58, 0.95, n1 * 0.5 + n2 * 0.25 + n3 * 0.25) * 0.55);
    float bare = smoothstep(0.80, 0.98, tdNoise(p / 3.1 + 71.0) * 0.6 + tdNoise(p / 0.9 + 33.0) * 0.4) * tdLod(3.1, fw);
    c = mix(c, vec3(0.170, 0.135, 0.085), bare * 0.6);
    c *= 1.0 + clamp(sin(vLkP.x / 2.2 * 3.14159) * 4.0, -1.0, 1.0) * 0.045 * tdLod(4.4, fw) + tuft * 0.85;
    // 頂點色：白＝草坪，偏綠＝綠籬與綠屋頂，偏紅黃＝花圃（花色與葉色交錯）
    #ifdef USE_COLOR
      float peak = max(vColor.r, max(vColor.g, vColor.b));
      vec3 hue = vColor.rgb / max(peak, 0.05);
      float flower = smoothstep(0.04, 0.22, hue.r - hue.g);
      float petal = mix(0.62, smoothstep(0.38, 0.58, tdNoise(p / 0.11 + 3.0) * 0.6 + tdNoise(p / 0.36 + 11.0) * 0.4), tdLod(0.11, fw));
      // 花叢成片疏密不一：遠看仍有深淺，不會是一塊純色
      petal = clamp(petal + (tdNoise(p / 0.85 + 17.0) - 0.5) * 0.7 * tdLod(0.85, fw) + (n3 - 0.5) * 0.4, 0.0, 1.0);
      vec3 bloom = mix(vColor.rgb, vec3(dot(vColor.rgb, vec3(0.33))), 0.18) * (0.50 + 0.35 * n3 + tuft * 0.3);
      c = mix(c * mix(vec3(1.0), hue, 0.75) * (0.75 + 0.25 * peak), mix(c * 0.8, bloom, petal * 0.85), flower);
    #endif
    diffuseColor.rgb = c;
    roughnessFactor = 0.98;
    lkH = (t1 * 0.05 * l1 + t2 * 0.030 * l2 + t3 * 0.010 * l3) * (1.0 - bare * 0.7);
  }`,
  water: /* glsl */ `
  {
    vec2 p = vLkP.xz;
    float a = tdNoise(p / 9.0 + uLkTime * 0.02), b = tdNoise(p / 2.6 + 7.0);
    // 水色深淺與水面漂浮的藻斑
    diffuseColor.rgb *= 0.62 + 0.55 * a + 0.12 * (b - 0.5);
    float alga = smoothstep(0.66, 0.86, tdNoise(p / 6.7 + 31.0) * 0.6 + tdNoise(p / 1.3 + 13.0) * 0.4) * tdLod(1.3, fw);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.085, 0.030), alga * 0.45);
    roughnessFactor = 0.05 + 0.10 * smoothstep(0.3, 0.8, a) + alga * 0.25;
    // 微風吹起的細波：三組不同方向與速度
    float g = 0.35 + 0.9 * smoothstep(0.35, 0.75, a);
    lkH = g * ((tdNoise(p / vec2(1.9, 1.1) + uLkTime * vec2(0.22, 0.13)) - 0.5) * 0.030 * tdLod(1.5, fw)
      + (tdNoise(mat2(0.8, 0.6, -0.6, 0.8) * p / vec2(0.62, 0.35) + uLkTime * vec2(-0.45, 0.38)) - 0.5) * 0.012 * tdLod(0.45, fw)
      + (tdNoise(p / 0.19 + uLkTime * vec2(0.9, -0.7)) - 0.5) * 0.0035 * tdLod(0.19, fw));
  }`,
};

const BUMPED: ReadonlySet<LandmarkSurface> = new Set<LandmarkSurface>(['panel', 'paving', 'grass', 'water']);
const GLAZED: ReadonlySet<LandmarkSurface> = new Set<LandmarkSurface>(['window', 'glass']);
const GROUND: ReadonlySet<LandmarkSurface> = new Set<LandmarkSurface>(['paving', 'grass', 'water']);

/** 把近景細節接到地標共用材質（BatchedMesh 使用；頂點座標即地標本身的座標） */
export function applyLandmarkDetail(mat: THREE.MeshStandardMaterial, kind: LandmarkSurface): void {
  const prev = mat.onBeforeCompile;
  // 沒有貼圖（共用材質檔下載失敗）時沒有貼圖座標，只保留不需要它的種類
  if (!mat.map && kind !== 'wall' && kind !== 'water' && kind !== 'grass') return;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uLkTime = landmarkTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLkP;\nvarying vec3 vLkN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLkP = position;\nvLkN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
vec2 lkTilt = vec2(0.0);
{
  vec3 n = normalize(vLkN);
  float fw = max(length(fwidth(vLkP)) * 0.7, 1e-3);
  float glassy = ${GLAZED.has(kind) ? '1.0 - smoothstep(0.18, 0.32, roughnessFactor)' : '0.0'};
  ${BODY[kind]}
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
${BUMPED.has(kind) ? 'normal = lkBump(normal, lkH, faceDirection);' : ''}
${
  GLAZED.has(kind)
    ? `{
  vec3 lkUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  normal = normalize(normal + lkTilt.y * lkUp + lkTilt.x * cross(lkUp, normal));
}`
    : ''
}`
      );
    if (GLAZED.has(kind)) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLASS_REFLECT}`);
    // 筒瓦、仰瓦的弧面多半朝向觀看者，斜看屋頂時不會像平板一樣整片反射天空
    if (kind === 'tile') shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularF90 *= 0.25;');
    if (!GROUND.has(kind)) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${STREET_BOUNCE}`);
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|lmk-${kind}`;
  mat.needsUpdate = true;
}
