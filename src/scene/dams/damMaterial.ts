import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { DamPart, FlowPart } from './damMesh';

/**
 * 水壩的材質：混凝土升層線與水痕、草坡、拋石護坡、鋼閘門都由著色器計算，不使用貼圖。
 * 看不清楚的距離收斂到平均色。顏色與夜間燈光為遊戲設定。
 */

const is = (n: number) => `(dPart > ${(n - 0.5).toFixed(1)} && dPart < ${(n + 0.5).toFixed(1)})`;
const P = DamPart;

const DAM_ALBEDO = /* glsl */ `
float dRough = 0.92;
float dMetal = 0.0;
vec3 dGlow = vec3(0.0);
{
  float dPart = vDam.x, u = vDam.y, v = vDam.z, w = vDam.w;
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 p = vDamWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float f3 = max(fw, fwidth(p.y));
  float nA = tdNoise(vec2(p.x + p.z, p.y * 1.3) / 9.0), nB = tdNoise(vec2(p.x - p.z, p.y) / 1.3 + 7.0);
  nB = mix(0.5, nB, tdLod(1.3, f3));
  vec3 concrete = vec3(0.268, 0.258, 0.232) * (1.0 + (nA - 0.5) * 0.26 + (nB - 0.5) * 0.16);
  vec3 c = concrete;
  if (${is(P.face)}) {
    // 升層線（約 1.2 m 一層）、每 7.5 m 一道的橫縫與由上往下的水痕
    c *= 1.0 - 0.20 * dLine(v, 1.2, 0.07, fv) - 0.34 * dLine(u, 7.5, 0.09, fu);
    float block = tdHash(vec2(floor(u / 7.5), floor(v / 1.2)));
    c *= 1.0 + (block - 0.5) * 0.15 * tdLod(1.2, fv);
    float s1 = tdNoise(vec2(u / 0.8, v / 9.0)), s2 = tdNoise(vec2(u / 3.1 + 5.0, v / 21.0));
    float streak = smoothstep(0.42, 0.86, mix(0.5, s1, tdLod(0.8, fu)) * 0.5 + mix(0.5, s2, tdLod(3.1, fu)) * 0.5);
    c = mix(c, vec3(0.092, 0.090, 0.078), streak * 0.62);
    // 白華與接近壩底的潮濕深色
    c = mix(c, vec3(0.42, 0.41, 0.38), smoothstep(0.62, 0.9, tdNoise(vec2(u / 1.7 + 31.0, v / 6.0))) * 0.35 * tdLod(1.7, fu));
    c *= 0.70 + 0.30 * smoothstep(0.0, 7.0, w + (nA - 0.5) * 6.0);
  } else if (${is(P.deck)}) {
    c = vec3(0.215, 0.208, 0.190) * (1.0 + (nA - 0.5) * 0.2 + (nB - 0.5) * 0.2) * (1.0 - 0.3 * dLine(u, 6.0, 0.06, fu));
  } else if (${is(P.grass)}) {
    float n1 = tdNoise(p.xz / 31.0 + 3.0), n2 = tdNoise(p.xz / 7.3 + 11.0), n3 = tdNoise(p.xz / 1.1), n4 = tdNoise(p.xz / 0.32 + 5.0);
    n3 = mix(0.5, n3, tdLod(1.1, fw)); n4 = mix(0.5, n4, tdLod(0.32, fw));
    float dry = smoothstep(0.35, 0.80, n1 * 0.5 + n2 * 0.5);
    c = mix(vec3(0.082, 0.128, 0.034), vec3(0.186, 0.172, 0.078), dry * 0.55);
    c *= 0.74 + 0.32 * n3 + 0.22 * n4;
    c = mix(c, vec3(0.044, 0.074, 0.021), smoothstep(0.60, 0.86, tdNoise(p.xz / 3.4 + 41.0) * 0.7 + n3 * 0.3) * 0.5 * tdLod(3.4, fw));
    // 縱向排水溝每 30 m 一道
    c = mix(c, concrete * 0.80, dLine(u + 15.0, 30.0, 0.5, fu) * 0.85);
    // 壩趾：拋石
    float toe = 1.0 - smoothstep(4.2, 5.2, w + (n2 - 0.5) * 1.6);
    c = mix(c, dStone(vec2(u, w * 1.6), max(fu, fv)), toe);
  } else if (${is(P.berm)}) {
    c = mix(vec3(0.200, 0.186, 0.150), vec3(0.090, 0.110, 0.045), smoothstep(0.4, 0.7, tdNoise(p.xz / 2.3)) * 0.6) * (0.85 + 0.3 * nB);
    // 平台內側的排水溝
    c = mix(c, concrete, smoothstep(2.2, 2.2 + fv, v));
  } else if (${is(P.riprap)}) {
    c = dStone(vec2(u, v * 1.8), max(fu, fv));
    c *= 1.0 - 0.35 * smoothstep(3.2, 4.6, v);
  } else if (${is(P.road)}) {
    c = vec3(0.066, 0.066, 0.064) * (0.86 + 0.28 * nB + 0.2 * (nA - 0.5));
    float side = abs(v);
    c = mix(c, vec3(0.42), clamp((0.06 - abs(side - 3.0)) / max(fv, 0.02) + 0.5, 0.0, 1.0) * min(1.0, 0.12 / fv) * 0.8);
    c = mix(c, concrete, smoothstep(3.25, 3.25 + fv, side));
  } else if (${is(P.gate)}) {
    // 閘門面板：藍灰漆，橫梁與縱肋每 1.1、1.6 m 一道，下緣鏽痕
    c = vec3(0.100, 0.150, 0.185) * (1.0 + (nB - 0.5) * 0.2);
    c *= 1.0 - 0.42 * dLine(v, 1.1, 0.16, fv) - 0.30 * dLine(u, 1.6, 0.12, fu);
    c = mix(c, vec3(0.120, 0.055, 0.030), smoothstep(0.55, 0.9, tdNoise(vec2(u / 0.4, v / 2.5))) * 0.45 * tdLod(0.4, fu));
    c = mix(c, vec3(0.040, 0.044, 0.036), 1.0 - smoothstep(0.0, 0.7, v));
    dRough = 0.62;
  } else if (${is(P.steel)}) {
    c = vec3(0.330, 0.335, 0.325); dRough = 0.65;
  } else if (${is(P.rubber)}) {
    c = vec3(0.034, 0.035, 0.034) * (0.85 + 0.4 * nB); dRough = 0.78;
  } else if (${is(P.parapet)}) {
    c = concrete * 1.10 * (1.0 - 0.26 * dLine(u, 5.0, 0.05, fu));
    c *= 1.0 - 0.30 * smoothstep(0.5, 0.85, mix(0.5, tdNoise(vec2(u / 0.7, v / 3.0)), tdLod(0.7, fu)));
  } else if (${is(P.floor)}) {
    c = concrete * (1.0 - 0.28 * dLine(u, 6.0, 0.06, fu) - 0.20 * dLine(v, 6.0, 0.06, fv));
    float wet = tdNoise(vec2(v / 1.1, u / 14.0) + 3.0);
    c = mix(c, vec3(0.105, 0.105, 0.088), smoothstep(0.4, 0.8, mix(0.5, wet, tdLod(1.1, max(fu, fv)))) * 0.55);
  } else if (${is(P.house)}) {
    // 機房：淺色牆面與一排窗；w 為每座的亂數
    c = mix(vec3(0.46, 0.45, 0.41), vec3(0.36, 0.39, 0.40), step(0.5, w)) * (1.0 + (nB - 0.5) * 0.12);
    float win = dBox(v, 0.7, 1.5, fv) * dBox(abs(fract(u / 1.4) - 0.5) * 1.4, -0.1, 0.42, fu);
    c = mix(c, vec3(0.030, 0.038, 0.045), win * 0.9);
    dGlow = vec3(1.0, 0.72, 0.42) * win * 0.55 * uDamNight;
    dRough = mix(0.85, 0.25, win);
  } else if (${is(P.roof)}) {
    c = vec3(0.150, 0.205, 0.235) * (0.9 + 0.2 * nB);
  } else if (${is(P.lamp)}) {
    c = vec3(0.6); dGlow = vec3(1.0, 0.82, 0.55) * 2.2 * uDamNight;
  }
  diffuseColor.rgb = c;
}
`;

const DAM_PARS = /* glsl */ `
varying vec4 vDam;
varying vec3 vDamWorld;
uniform float uDamNight;
${DETAIL_NOISE_GLSL}
// 週期 p、線寬 w 的細線；細到看不清楚時改為平均濃度
float dLine(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return mix(w / p, (1.0 - smoothstep(w * 0.5, w * 0.5 + fw, d)) * min(1.0, w / fw), tdLod(p, fw));
}
float dBox(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
// 拋石：兩種尺寸的錯位石塊，縫隙較暗
vec3 dStone(vec2 q, float fw) {
  vec2 g = q / 1.1 + (vec2(tdNoise(q / 1.4), tdNoise(q / 1.4 + 23.0)) - 0.5) * 0.9;
  vec2 id = floor(g), f = fract(g) - 0.5;
  float r = tdHash(id);
  float d = length(f * vec2(0.95, 1.15) - (vec2(tdHash(id + 9.0), tdHash(id + 31.0)) - 0.5) * 0.25);
  float l = tdLod(1.1, fw);
  float body = mix(0.72, (0.66 + 0.62 * r) * (1.0 - 0.62 * smoothstep(0.30, 0.55, d)), l);
  return vec3(0.225, 0.215, 0.192) * body * (0.86 + 0.28 * tdNoise(q / 13.0));
}
`;

export interface DamMaterials {
  body: THREE.MeshStandardMaterial;
  flow: THREE.MeshStandardMaterial;
  uTime: { value: number };
  dispose: () => void;
}

export function createDamMaterials(): DamMaterials {
  const uTime = { value: 0 };
  const body = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  body.name = 'DAM_Body';
  body.onBeforeCompile = (shader) => {
    shader.uniforms.uDamNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nvarying vec4 vDam;\nvarying vec3 vDamWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDam = aInfo;\nvDamWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DAM_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${DAM_ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = dRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += dGlow;');
  };
  body.customProgramCacheKey = () => 'dam-body';

  const flow = new THREE.MeshStandardMaterial({ color: 0xe4ebec, roughness: 0.9, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  flow.name = 'DAM_Flow';
  flow.onBeforeCompile = (shader) => {
    shader.uniforms.uDamTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nvarying vec4 vDam;\nvarying vec3 vDamWorld;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vDam = aInfo;
vDamWorld = (modelMatrix * vec4(position, 1.0)).xyz;
// 水面著色器隨距離把河面抬高（roadSystem.ts createWaterMaterial），泡沫跟著抬高才不會沉到水面下
if (aInfo.x > 0.5) transformed.y += 0.30 + distance(vDamWorld, cameraPosition) * 0.0009;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vDam;\nvarying vec3 vDamWorld;\nuniform float uDamTime;\n${DETAIL_NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float kind = vDam.x, u = vDam.y, v = vDam.z, k = clamp(vDam.w, 0.0, 1.0);
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  float a;
  if (kind < 0.5 || kind > 1.5) {
    // 順流方向拉長的水舌，隨時間往下移動
    float s = mix(0.5, tdNoise(vec2(u / 0.35, v / 3.0 - uDamTime * 1.6)), tdLod(0.35, fu)) * 0.55
            + mix(0.5, tdNoise(vec2(u / 1.6 + 7.0, v / 5.0 - uDamTime * 1.1)), tdLod(1.6, fu)) * 0.45;
    a = kind < 0.5 ? mix(0.55, 0.98, smoothstep(0.30, 0.62, s)) * k : 0.10 + 0.34 * smoothstep(0.45, 0.75, s);
  } else {
    // 泡沫：三種尺寸，順流方向拉長；往下游（k 變小）只剩較濃的條紋
    float fw = max(fu, fv);
    float n = mix(0.5, tdNoise(vec2(u / 2.6, v / 6.0 - uDamTime * 0.22)), tdLod(2.6, fw)) * 0.40
            + mix(0.5, tdNoise(vec2(u / 0.8 + 9.0, v / 1.9 - uDamTime * 0.45)), tdLod(0.8, fw)) * 0.35
            + mix(0.5, tdNoise(vec2(u, v) / 0.27 + vec2(0.0, uDamTime * 0.5)), tdLod(0.27, fw)) * 0.25;
    a = smoothstep(0.92 - k * 0.78, 1.22 - k * 0.72, n + 0.12) * 0.94;
  }
  diffuseColor.a = a;
}`
      );
  };
  flow.customProgramCacheKey = () => `dam-flow-${FlowPart.film}`;
  return { body, flow, uTime, dispose: () => [body, flow].forEach((m) => m.dispose()) };
}
