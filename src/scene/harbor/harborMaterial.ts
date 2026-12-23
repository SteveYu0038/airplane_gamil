import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { LAMP_H_M, Part, POOL_R_M } from './harborMesh';

/**
 * 人工岸線的材質：混凝土依世界座標在著色器內計算，不使用貼圖。
 * 潮間帶（海面上約 1 m 以下）附著藻類而呈深色，往上為長年日曬的灰白色；向海側有伸縮縫與直向流痕。
 * 碼頭面有伸縮縫與油漬，靠船側有橡膠護舷與黃黑相間的車擋；看不清楚的距離都收斂到平均色。
 */

const part = (n: number) => (n + 0.5).toFixed(1);
const f1 = (n: number) => n.toFixed(1);
/** 部位判斷：aInfo.x 為整數代碼 */
const is = (n: number) => `(vHb.x > ${(n - 0.5).toFixed(1)} && vHb.x < ${part(n)})`;

/** 碼頭面：5 m 一格的場鑄混凝土，油漬與修補（鋪面與夜間的路燈光斑共用） */
const QUAY_DECK = /* glsl */ `
vec3 hbQuayDeck(vec3 p, float fw) {
  float n2 = tdNoise(p.xz / 6.3 + 11.0), n3 = tdNoise(p.xz / 0.9 + 3.0);
  vec2 q = mat2(0.829, 0.559, -0.559, 0.829) * p.xz;
  vec3 c = mix(vec3(0.222, 0.213, 0.192), vec3(0.282, 0.271, 0.246), tdNoise(q / 37.0 + 5.0));
  c *= 1.0 + (n2 - 0.5) * 0.18 * tdLod(6.3, fw) + (n3 - 0.5) * 0.16 * tdLod(0.9, fw);
  c *= 1.0 - 0.34 * smoothstep(0.56, 0.84, tdNoise(q / 7.7 + 21.0) * 0.65 + n3 * 0.35 * tdLod(0.9, fw) + 0.175 * (1.0 - tdLod(0.9, fw)));
  vec2 e = abs(fract(q / 5.0) - 0.5) * 5.0;
  return c * (1.0 - 0.45 * tdLod(0.6, fw) * (1.0 - smoothstep(0.02, 0.05 + fw, 2.5 - max(e.x, e.y))));
}
`;

const HARBOR_PARS = /* glsl */ `
varying vec3 vHb;
varying vec3 vHbWorld;
uniform float uHbArmor;
${DETAIL_NOISE_GLSL}
${QUAY_DECK}
// 潮間帶：y 為海拔；水線附近最深，往上約 1.3 m 漸淡，邊界隨雜訊起伏
vec3 hbTide(vec3 c, vec3 p, float fw) {
  float n = tdNoise(p.xz / 3.7 + p.y) * 0.6 + tdNoise(vec2(p.x + p.z, p.y * 2.0) / 0.45) * 0.4 * tdLod(0.45, fw) + 0.2 * (1.0 - tdLod(0.45, fw));
  float wet = 1.0 - smoothstep(0.35, 1.35, p.y + (n - 0.5) * 0.9);
  float algae = wet * smoothstep(0.35, 0.65, tdNoise(p.xz / 9.0 + 31.0) * 0.5 + n * 0.5);
  c = mix(c, vec3(0.074, 0.070, 0.058), wet * 0.86);
  return mix(c, vec3(0.052, 0.070, 0.030), algae * 0.7);
}
`;

const HARBOR_ALBEDO = /* glsl */ `
{
  vec3 p = vHbWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float n1 = tdNoise(p.xz / 31.0), n2 = tdNoise(p.xz / 6.3 + 11.0), n3 = tdNoise(p.xz / 0.9 + 3.0);
  float m = (n1 - 0.5) * 0.22 + (n2 - 0.5) * 0.16 * tdLod(6.3, fw) + (n3 - 0.5) * 0.12 * tdLod(0.9, fw);
  vec3 c = vec3(0.300, 0.290, 0.265) * (1.0 + m);
  if (${is(Part.deck)}) {
    // 堤頂：積水與青苔的深色斑
    c *= 1.0 - 0.30 * smoothstep(0.55, 0.8, tdNoise(p.xz / 11.0 + 7.0) * 0.6 + n2 * 0.4);
  } else if (${is(Part.quay)}) {
    c = hbQuayDeck(p, fw);
  } else if (${is(Part.berth)}) {
    float fa = max(fwidth(vHb.y), 1e-4);
    float streak = tdNoise(vec2(vHb.y / 0.8, vHb.z / 5.0)) * 0.6 + tdNoise(vec2(vHb.y / 2.9 + 9.0, vHb.z / 9.0)) * 0.4;
    c *= 1.0 - 0.34 * smoothstep(0.45, 0.8, streak) * tdLod(0.8, fa);
    // 橡膠護舷：每 6 m 一座，寬 0.7 m，由頂面下 0.25 m 垂到水面附近
    float d = abs(fract(vHb.y / 6.0) - 0.5) * 6.0;
    float fender = clamp((0.35 - d) / max(fa, 0.02) + 0.5, 0.0, 1.0) * step(0.25, vHb.z) * step(0.0, 2.3 - vHb.z);
    c = mix(c, vec3(0.022), mix(0.115, fender, tdLod(2.4, fa)) * 0.92);
  } else if (${is(Part.curb)}) {
    // 車擋：黃黑各 1 m
    float fa = max(fwidth(vHb.y), 1e-4);
    float s = clamp((abs(fract(vHb.y / 2.0) - 0.5) - 0.25) * 2.0 / fa + 0.5, 0.0, 1.0);
    c = mix(vec3(0.42, 0.28, 0.030), vec3(0.045, 0.044, 0.042), mix(0.5, s, tdLod(3.0, fa))) * (0.80 + 0.40 * n3);
  } else if (${is(Part.steel)}) {
    c = vec3(0.30, 0.31, 0.32);
  } else if (${is(Part.pier)}) {
    c = vec3(0.285, 0.272, 0.244) * (1.0 + m * 1.3);
    c *= 1.0 - 0.35 * smoothstep(0.58, 0.82, tdNoise(p.xz / 4.6 + 21.0) * 0.6 + n3 * 0.4 * tdLod(0.9, fw) + 0.2 * (1.0 - tdLod(0.9, fw)));
  } else if (${is(Part.wall)} || ${is(Part.parapet)}) {
    float fa = max(fwidth(vHb.y), 1e-4);
    // 沉箱接縫約 12 m 一道；直向流痕
    float q = abs(fract(vHb.y / 12.0 + 0.5) - 0.5) * 12.0;
    c *= 1.0 - 0.55 * (1.0 - smoothstep(0.03, 0.05 + fa, q)) * min(1.0, 0.09 / fa);
    float streak = tdNoise(vec2(vHb.y / 0.7, vHb.z / 5.0)) * 0.6 + tdNoise(vec2(vHb.y / 2.6 + 9.0, vHb.z / 9.0)) * 0.4;
    c *= 1.0 - 0.34 * smoothstep(0.45, 0.8, streak) * tdLod(0.7, fa);
  } else if (${is(Part.rubble)}) {
    // 消波塊下方的底：近處很暗（塊體間的縫隙）；實體不再繪製的距離改畫出塊體的明暗
    vec2 g = vHb.yz / vec2(1.9, 1.7);
    float blocks = tdNoise(g * 1.6) * 0.65 + tdNoise(g * 3.3 + 17.0) * 0.35;
    float far = smoothstep(uHbArmor * 0.8, uHbArmor, length(cameraPosition - p));
    c *= mix(0.30, mix(0.60, 0.30 + 0.75 * smoothstep(0.32, 0.62, blocks), tdLod(1.9, max(fw, fwidth(vHb.y)))), far);
  } else if (${is(Part.red)}) {
    c = vec3(0.46, 0.035, 0.022) * (1.0 + m);
  } else if (${is(Part.green)}) {
    c = vec3(0.018, 0.20, 0.075) * (1.0 + m);
  } else if (${is(Part.lantern)}) {
    c = vec3(0.55, 0.56, 0.55);
  }
  diffuseColor.rgb = hbTide(c, p, fw);
}
`;

/**
 * 燈具照在鋪面上的光斑（加法混合）：aInfo.yz 為離燈的水平距離，aInfo.x 為 poolWhite／poolWarm。
 */
export function createLampPool(radiusM: number, lampH: number, strength: number): THREE.MeshBasicMaterial {
  // 光斑不受霧影響：加法混合若再混入霧色，遠處會變成發亮的方塊
  const pool = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  pool.name = 'HBR_LampPool';
  pool.onBeforeCompile = (shader) => {
    shader.uniforms.uHbNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aInfo;\nvarying vec3 vHb;\nvarying vec3 vHbWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHb = aInfo;\nvHbWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vHb;\nvarying vec3 vHbWorld;\nuniform float uHbNight;\n${DETAIL_NOISE_GLSL}\n${QUAY_DECK}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float fw = max(max(fwidth(vHbWorld.x), fwidth(vHbWorld.z)), 1e-4);
  // 點光源照在水平面上的照度：依燈高隨距離平方與入射角遞減，邊緣收到 0（亮度為遊戲設定值）
  float r2 = dot(vHb.yz, vHb.yz);
  float k = 1.0 + r2 / ${f1(lampH * lampH * 1.3)};
  float lit = max(0.0, 1.0 - r2 / ${f1(radiusM * radiusM)}) / (k * sqrt(k));
  vec3 lamp = ${is(Part.poolWarm)} ? vec3(1.0, 0.66, 0.36) : vec3(0.95, 0.93, 0.82);
  diffuseColor = vec4(hbQuayDeck(vHbWorld, fw) * lamp * lit * uHbNight * ${strength.toFixed(2)}, 1.0);
}`
      );
  };
  pool.customProgramCacheKey = () => `hbr-pool-${radiusM}-${lampH}-${strength}`;
  return pool;
}

export interface HarborMaterials {
  body: THREE.MeshStandardMaterial;
  armor: THREE.MeshStandardMaterial;
  foam: THREE.MeshStandardMaterial;
  /** 碼頭路燈的地面光斑（夜間加法混合） */
  pool: THREE.MeshBasicMaterial;
  /** 消波塊實體的顯示距離（m） */
  uArmor: { value: number };
  uTime: { value: number };
  dispose: () => void;
}

export function createHarborMaterials(): HarborMaterials {
  const uArmor = { value: 0 };
  const uTime = { value: 0 };

  const body = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 });
  body.name = 'HBR_Concrete';
  body.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uHbArmor: uArmor, uHbNight: nightUniforms.uNight });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aInfo;\nvarying vec3 vHb;\nvarying vec3 vHbWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHb = aInfo;\nvHbWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uHbNight;\n${HARBOR_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${HARBOR_ALBEDO}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif (${is(Part.lantern)}) totalEmissiveRadiance += vec3(0.8, 0.75, 0.6) * uHbNight;`);
  };

  const armor = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  armor.name = 'HBR_Tetrapod';
  armor.onBeforeCompile = (shader) => {
    shader.uniforms.uHbArmor = uArmor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShade;\nvarying vec3 vHb;\nvarying vec3 vHbWorld;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vHbWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
vec3 hbC = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
// x：凹處明暗；y：逐塊色差
vHb = vec3(aShade, fract(sin(dot(floor(hbC.xz * 4.0), vec2(12.9898, 78.233))) * 43758.5453), 0.0);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HARBOR_PARS}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float fw = max(max(fwidth(vHbWorld.x), fwidth(vHbWorld.z)), 1e-4);
  float g = tdNoise((vHbWorld.xz + vHbWorld.y) / 0.33) * tdLod(0.33, fw) + 0.5 * (1.0 - tdLod(0.33, fw));
  vec3 c = vec3(0.300, 0.290, 0.265) * (0.80 + 0.34 * vHb.y) * (0.88 + 0.24 * g);
  diffuseColor.rgb = hbTide(c, vHbWorld, fw) * mix(0.42, 1.08, smoothstep(0.0, 0.85, vHb.x));
}`
      );
  };

  const foam = new THREE.MeshStandardMaterial({ color: 0xe9eff0, roughness: 0.9, metalness: 0, transparent: true, depthWrite: false });
  foam.name = 'HBR_Foam';
  foam.onBeforeCompile = (shader) => {
    shader.uniforms.uHbTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aInfo;\nvarying vec3 vHb;\nvarying vec3 vHbWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHb = aInfo;\nvHbWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vHb;\nvarying vec3 vHbWorld;\nuniform float uHbTime;\n${DETAIL_NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec2 p = vHbWorld.xz;
  float fw = max(max(fwidth(p.x), fwidth(p.y)), 1e-4);
  // 湧浪沿堤緩慢推進：各段先後拍岸，碎浪往外擴散後變稀
  float swell = 0.5 + 0.5 * sin(vHb.y / 17.0 + tdNoise(p / 23.0) * 5.0 - uHbTime * 0.9);
  float reach = 0.30 + 0.55 * swell;
  float a = 1.0 - smoothstep(reach * 0.35, reach, vHb.z);
  a *= smoothstep(0.0, 0.10, vHb.z);
  float n = tdNoise(p / 1.7 + uHbTime * 0.11) * 0.6 + mix(0.5, tdNoise(p / 0.5 - uHbTime * 0.17), tdLod(0.5, fw)) * 0.4;
  a *= mix(0.62, smoothstep(0.30, 0.66, n + 0.18 * swell), tdLod(1.7, fw));
  diffuseColor.a = a * 0.85;
}`
      );
  };

  const pool = createLampPool(POOL_R_M, LAMP_H_M, 0.95);

  return {
    body,
    armor,
    foam,
    pool,
    uArmor,
    uTime,
    dispose: () => [body, armor, foam, pool].forEach((m) => m.dispose()),
  };
}
