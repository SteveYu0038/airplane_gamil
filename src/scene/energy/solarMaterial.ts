import * as THREE from 'three';
import { sunState } from '../atmosphere/sunState';
import { BLOCK_M, FLOATING_LAYOUT, GROUND_LAYOUT, LANE_M, TABLE_M, type SolarLayout } from './solarMesh';

/**
 * 光電場材質：視線進入薄層空間後，逐列與傾斜的板面求交，前後遮擋、板背、支柱與地面陰影都由計算得到。
 * 每像素沿列距方向取四個樣本；像素跨度超過一個列距時改為平均取樣，遠看是穩定的平均色，不會出現疊紋。
 */

const vec = (l: SolarLayout): string => `vec4(${l.pitch.toFixed(3)}, ${l.depth.toFixed(3)}, ${l.low.toFixed(3)}, ${l.high.toFixed(3)})`;

const TRACE_GLSL = /* glsl */ `
/** 沿列方向：支架之間的空隙與維修通道 */
bool slTable(float t) {
  float a = mod(t, ${BLOCK_M.toFixed(1)});
  return a < ${(BLOCK_M - LANE_M).toFixed(1)} && mod(a, ${TABLE_M.toFixed(1)}) > 0.35;
}
/** o、d：列座標（向前、沿列、離地高）的起點與方向。回傳 0 地面、1 板面、2 板背；hit 為沿板深的位置、沿列位置、列編號、距離 */
float slTrace(vec3 o, vec3 d, vec4 L, bool gaps, out vec4 hit) {
  float slope = (L.w - L.z) / L.y;
  float end = d.z < -1e-4 ? -o.z / d.z : 400.0;
  float k = floor(o.x / L.x);
  float dir = d.x >= 0.0 ? 1.0 : -1.0;
  float denom = d.z + d.x * slope;
  hit = vec4(0.0, o.y + d.y * end, 0.0, end);
  if (abs(denom) < 1e-5) return 0.0;
  for (int i = 0; i < 6; i++) {
    float u = (L.w - o.z - (o.x - k * L.x) * slope) / denom;
    float s = o.x + d.x * u - k * L.x;
    if (u >= 0.0 && u < end && s >= 0.0 && s <= L.y) {
      float t = o.y + d.y * u;
      if (!gaps || slTable(t)) {
        hit = vec4(s / L.y, t, k, u);
        return denom < 0.0 ? 1.0 : 2.0;
      }
    }
    k += dir;
  }
  return 0.0;
}`;

export function createSolarMaterial(farM: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.17, metalness: 0, transparent: true, depthWrite: false });
  mat.name = 'SolarField';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uSunState: sunState, uFarM: farM });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aField;\nattribute vec3 aRow;\nvarying vec3 vField;\nvarying vec3 vRow;\nvarying vec3 vSolarWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvField = aField;\nvRow = aRow;\nvSolarWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uSunState;\nuniform float uFarM;\nvarying vec3 vField;\nvarying vec3 vRow;\nvarying vec3 vSolarWorld;\nfloat slPanel;\nfloat slAlpha;\nfloat slBack;\n${TRACE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec4 L = vRow.z > 0.5 ? ${vec(FLOATING_LAYOUT)} : ${vec(GROUND_LAYOUT)};
          vec2 S = normalize(vRow.xy), T = vec2(S.y, -S.x);
          vec3 ray = vSolarWorld - cameraPosition;
          float dist = length(ray);
          ray /= dist;
          vec3 d = vec3(dot(ray.xz, S), dot(ray.xz, T), ray.y);
          vec3 sun = vec3(dot(uSunState.xz, S), dot(uSunState.xz, T), uSunState.y);
          vec2 foot = max(vec2(length(vec2(dFdx(vField.x), dFdy(vField.x))), length(vec2(dFdx(vField.y), dFdy(vField.y)))), 1e-4);
          bool gaps = foot.y < 6.0;
          float front = 0.0, back = 0.0, shade = 0.0, frame = 0.0, tone = 0.0;
          for (int i = 0; i < 4; i++) {
            float f = (float(i) + 0.5) * 0.25 - 0.5;
            float g = (mod(float(i) * 2.0, 4.0) + (i > 1 ? 1.0 : 0.0) + 0.5) * 0.25 - 0.5;
            vec3 o = vec3(vField.x + f * min(foot.x, L.x), vField.y + g * min(foot.y, 6.0), max(vField.z, 0.0));
            vec4 hit;
            float kind = slTrace(o, d, L, gaps, hit);
            if (kind > 0.5 && kind < 1.5) {
              front += 1.0;
              // 模組鋁框：每片約 0.85 m 寬
              vec2 cell = vec2(hit.x * (vRow.z > 0.5 ? 1.0 : 2.0), hit.y / 0.85);
              vec2 w = foot / vec2(L.y * (vRow.z > 0.5 ? 1.0 : 0.5), 0.85);
              vec2 e = abs(fract(cell) - 0.5), line = vec2(0.02, 0.03);
              vec2 cover = smoothstep(0.5 - line - w, 0.5 - line + w * 0.5, e) * min(vec2(1.0), line * 2.0 / max(w, line * 2.0));
              frame += max(cover.x, cover.y);
              tone += fract(sin(dot(vec2(hit.z, floor(hit.y / ${TABLE_M.toFixed(1)})), vec2(12.9898, 78.233))) * 43758.5453);
            } else if (kind > 1.5) {
              back += 1.0;
            } else {
              vec4 dark;
              if (uSunState.y > 0.02 && slTrace(vec3(o.x + d.x * hit.w, hit.y, 0.0), sun, L, gaps, dark) > 0.5) shade += 1.0;
            }
          }
          front *= 0.25; back *= 0.25; shade *= 0.25; frame *= 0.25; tone *= 0.25;
          // 看不清支架時，空隙與通道改以平均覆蓋率表示
          float full = gaps ? 1.0 : 0.91;
          front *= full; back *= full;
          slPanel = front + back;
          slBack = back / max(slPanel, 1e-3);
          float edge = 1.0 - smoothstep(uFarM * 0.85, uFarM, dist);
          slAlpha = (slPanel + shade * full * 0.5) * edge;
          if (slAlpha < 0.01) discard;
          vec3 glass = mix(vec3(0.008, 0.012, 0.026), vec3(0.013, 0.019, 0.038), tone / max(front, 0.01));
          diffuseColor.rgb = (glass * front + vec3(0.20) * frame + vec3(0.13, 0.135, 0.14) * back) / max(slPanel, 1e-3);
          diffuseColor.a = slAlpha;
        }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.8, slBack);')
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        {
          float slope = vRow.z > 0.5 ? ${((FLOATING_LAYOUT.high - FLOATING_LAYOUT.low) / FLOATING_LAYOUT.depth).toFixed(3)} : ${((GROUND_LAYOUT.high - GROUND_LAYOUT.low) / GROUND_LAYOUT.depth).toFixed(3)};
          vec3 up = normalize(vec3(vRow.x * slope, 1.0, vRow.y * slope));
          // 板背在陰影中，靠地面與天空的散射光照亮：法線取水平方向
          normal = normalize((viewMatrix * vec4(slBack > 0.5 ? vec3(-vRow.x, -0.1, -vRow.y) : up, 0.0)).xyz);
          nonPerturbedNormal = normal;
        }`
      )
      // 板面以外只有地面陰影（黑色），顏色依板面所占比例混合
      .replace('#include <opaque_fragment>', 'outgoingLight *= min(1.0, slPanel / max(slAlpha, 1e-3));\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'solar-field-r6r';
  return mat;
}
