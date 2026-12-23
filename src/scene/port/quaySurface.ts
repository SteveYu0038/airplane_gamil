import * as THREE from 'three';
import { sunGlint } from '../atmosphere/sunState';
import { nightUniforms } from '../night/nightLights';
import { PAVEMENT_PARS, pavementWet, WET_GLSL } from '../pavementDetail';

/**
 * 貨櫃碼頭地面（第七輪第一批）：依本地座標（公尺）在著色器內計算，不使用貼圖。
 * 本地 x 沿碼頭線、z 由岸線（0）往陸側。分區由海往陸：
 * 岸緣與防護線 → 起重機軌道間車道 → 後伸臂作業區與聯外車道 → 堆場（瀝青，門式機行走帶為混凝土）。
 */
export const QUAY = {
  /** 岸肩起重機兩條軌道距岸線（軌距 30 m） */
  railSea: 5,
  railLand: 35,
  /** 堆場起點 */
  yardFrom: 60,
  /** 第一排門式機作業帶的中心與排距 */
  rowFirst: 77,
  rowPitch: 31,
  /** 門式機輪距中心（跨距 23.47 m 的一半） */
  rtgHalfSpan: 11.73,
  /** 一帶 6 列貨櫃：第一列中心相對於作業帶中心，與列距 */
  slotFirst: -8.98,
  slotPitch: 2.84,
  slots: 6,
  /** 作業帶內拖車道中心 */
  laneOffset: 8.9,
  /** 高桿燈所在的兩排：堆場前緣、後線內側（離後線距離） */
  mastFront: 61.6,
  mastBackInset: 2.6,
} as const;

const f = (n: number) => n.toFixed(3);

const QUAY_ALBEDO = /* glsl */ `
{
  vec2 f2 = max(fwidth(vPv), vec2(1e-4));
  float fw = max(f2.x, f2.y);
  float x = vPv.x, z = -vPv.y;
  float roughA = 0.9;
  vec3 conc = pvConcrete(vPv, f2, fw, pvRough);
  vec3 asph = pvAsphalt(vPv.yx, f2.yx, fw, vec3(0.150, 0.146, 0.136), roughA);
  float yard = clamp((z - ${f(QUAY.yardFrom)}) / f2.y + 0.5, 0.0, 1.0);
  // 門式機行走帶：混凝土地梁，輪跡較深
  float strip = max(pvRep(z - ${f(QUAY.rowFirst - QUAY.rtgHalfSpan - 0.95)}, ${f(QUAY.rowPitch)}, 1.9, f2.y), pvRep(z - ${f(QUAY.rowFirst + QUAY.rtgHalfSpan - 0.95)}, ${f(QUAY.rowPitch)}, 1.9, f2.y)) * yard;
  vec3 c = mix(conc, asph, yard);
  c = mix(c, conc * 0.86, strip);
  pvRough = mix(pvRough, roughA, yard * (1.0 - strip));
  // 拖車胎痕：沿 x 方向的深色條紋，集中在車道
  float lanes = max(smoothstep(8.0, 11.0, z) * (1.0 - smoothstep(29.0, 32.0, z)), smoothstep(43.0, 45.0, z) * (1.0 - smoothstep(57.0, 59.0, z)));
  float tyre = smoothstep(0.52, 0.86, tdNoise(vec2(z / 0.42, x / 41.0)) * 0.7 + tdNoise(vec2(z / 1.9 + 7.0, x / 90.0)) * 0.4);
  c *= 1.0 - 0.30 * tyre * max(lanes, strip) * tdLod(0.42, f2.y);
  // 標線：黃色安全線、白色車道線、堆場櫃位線
  float worn = 1.0 - 0.55 * smoothstep(0.45, 0.8, tdNoise(vPv / 1.4) * 0.6 + tdNoise(vPv / 0.13) * 0.4 * tdLod(0.13, fw));
  float yellow = pvBox(z, 2.2, 0.22, f2.y) + pvBox(z, 7.6, 0.18, f2.y) + pvBox(z, 32.4, 0.18, f2.y) + pvBox(z, 59.4, 0.22, f2.y);
  float dash = pvRep(x, 9.0, 3.6, f2.x);
  float white = (pvBox(z, 15.0, 0.16, f2.y) + pvBox(z, 20.0, 0.16, f2.y) + pvBox(z, 25.0, 0.16, f2.y) + pvBox(z, 51.0, 0.18, f2.y)) * dash + pvBox(z, 44.0, 0.16, f2.y);
  float q = mod(z - ${f(QUAY.rowFirst + QUAY.slotFirst - QUAY.slotPitch / 2 - 0.05)}, ${f(QUAY.rowPitch)});
  white += pvRep(q, ${f(QUAY.slotPitch)}, 0.1, f2.y) * step(q, ${f(QUAY.slotPitch * QUAY.slots + 0.3)}) * yard * 0.8;
  c = mix(c, vec3(0.62, 0.40, 0.05), min(yellow, 1.0) * worn * 0.9);
  c = mix(c, vec3(0.62, 0.61, 0.58), min(white, 1.0) * worn * 0.8);
  // 起重機軌道：槽溝與鋼軌
  float slot = pvBox(z, ${f(QUAY.railSea)}, 0.5, f2.y) + pvBox(z, ${f(QUAY.railLand)}, 0.5, f2.y);
  float rail = pvBox(z, ${f(QUAY.railSea)}, 0.12, f2.y) + pvBox(z, ${f(QUAY.railLand)}, 0.12, f2.y);
  c = mix(c, vec3(0.055, 0.048, 0.042), min(slot, 1.0));
  c = mix(c, vec3(0.30, 0.28, 0.26), min(rail, 1.0));
  // 岸緣：受碰撞與海水侵蝕，顏色較深
  c *= 1.0 - 0.28 * (1.0 - smoothstep(0.5, 1.6, z + (tdNoise(vPv / 0.7) - 0.5) * 0.9));
  diffuseColor.rgb = c;
}
`;

export interface QuayLighting {
  lengthM: number;
  depthM: number;
  /** 高桿燈間距與第一支的本地 x */
  mastPitchM: number;
  mastFirstX: number;
}

/** 碼頭地面材質；夜間依高桿燈位置計算地面光斑（照度為遊戲設定值） */
export function createQuayMaterial(l: QuayLighting): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0 });
  mat.name = 'PORT_Quay';
  const uniforms = {
    uQuay: { value: new THREE.Vector4(l.lengthM, l.depthM, l.mastPitchM, l.mastFirstX) },
    uQuayNight: nightUniforms.uNight,
    uPvWet: pavementWet,
    uPvGlint: sunGlint,
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPv = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float uPvWet;
uniform float uPvGlint;
uniform vec4 uQuay;
uniform float uQuayNight;
${PAVEMENT_PARS}
float quayPool(vec2 d) { float k = 1.0 + dot(d, d) / 676.0; return 1.0 / (k * k); }`
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat pvRough = 0.9;\n${QUAY_ALBEDO}${WET_GLSL}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = pvRough;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if (uQuayNight > 0.0) {
  float qx = vPv.x, qz = -vPv.y;
  float mx = mod(qx - uQuay.w + 0.5 * uQuay.z, uQuay.z) - 0.5 * uQuay.z;
  float pool = quayPool(vec2(mx, qz - ${f(QUAY.mastFront)})) + quayPool(vec2(mx, qz - uQuay.y + ${f(QUAY.mastBackInset)}));
  pool += 0.55 * smoothstep(48.0, 8.0, qz);   // 起重機大梁下緣的投光燈
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.87, 0.66) * (0.10 + pool) * uQuayNight * 0.85;
}`
      )
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= mix(1.0, uPvGlint, step(0.002, uPvWet));');
  };
  mat.customProgramCacheKey = () => 'port-quay-v1';
  return mat;
}
