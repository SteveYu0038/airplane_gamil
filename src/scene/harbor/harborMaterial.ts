import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { Part } from './harborMesh';

/**
 * 人工岸線的材質：混凝土依世界座標在著色器內計算，不使用貼圖。
 * 潮間帶（海面上約 1 m 以下）附著藻類而呈深色，往上為長年日曬的灰白色；向海側有伸縮縫與直向流痕。
 */

const part = (n: number) => (n + 0.5).toFixed(1);
/** 部位判斷：aInfo.x 為整數代碼 */
const is = (n: number) => `(vHb.x > ${(n - 0.5).toFixed(1)} && vHb.x < ${part(n)})`;

const HARBOR_PARS = /* glsl */ `
varying vec3 vHb;
varying vec3 vHbWorld;
uniform float uHbArmor;
${DETAIL_NOISE_GLSL}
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
  } else if (${is(Part.pier)} || ${is(Part.quay)}) {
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

export interface HarborMaterials {
  body: THREE.MeshStandardMaterial;
  armor: THREE.MeshStandardMaterial;
  foam: THREE.MeshStandardMaterial;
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

  return {
    body,
    armor,
    foam,
    uArmor,
    uTime,
    dispose: () => [body, armor, foam].forEach((m) => m.dispose()),
  };
}
