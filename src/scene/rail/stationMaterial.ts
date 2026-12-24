import * as THREE from 'three';
import { applyFarShadow } from '../engine/farShadow';
import { nightUniforms } from '../night/nightLights';
import { StationPart } from './stationMesh';

/**
 * 車站的材質：地磚、警示帶、浪板、玻璃帷幕與磁磚牆依頂點帶的圖樣座標逐像素計算，不使用貼圖。
 * 細到看不清楚的圖樣收斂到平均色。夜間雨棚燈照亮月台與棚底，玻璃透出室內燈光。
 */

const is = (n: number): string => `(part > ${(n - 0.5).toFixed(1)} && part < ${(n + 0.5).toFixed(1)})`;
const P = StationPart;

const PARS = /* glsl */ `
varying vec4 vSt;
varying vec3 vStPos;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
uniform float uNight;
float stHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float stNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(stHash(i), stHash(i + vec2(1.0, 0.0)), f.x), mix(stHash(i + vec2(0.0, 1.0)), stHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// 週期 p 的細線在一個像素內的平均濃度
float stLine(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  float near = clamp((w * 0.5 - d) / fw + 0.5, 0.0, 1.0) * min(1.0, w / fw);
  return mix(near, w / p, smoothstep(0.25, 0.6, fw / p));
}
float stBand(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
`;

const ALBEDO = /* glsl */ `
float stRough = 0.88;
float stMetal = 0.0;
vec3 stGlow = vec3(0.0);
{
  // 內插有極小誤差，編號與尺寸取整後才能分類或當亂數種子
  float part = floor(vSt.w + 0.5), u = vSt.x, v = vSt.y, w = floor(vSt.z * 32.0 + 0.5) / 32.0;
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 c = diffuseColor.rgb;
  float grime = stNoise(vec2(vStPos.x + vStPos.z, vStPos.y * 1.3) * 0.31) * 0.6 + stNoise(vec2(vStPos.x - vStPos.z, vStPos.y) * 1.7) * 0.4;
  if (${is(P.paving)}) {
    float edge = min(u, vSt.z), fe = max(fwidth(edge), 1e-4);
    float joint = max(stLine(u, 0.6, 0.02, fu), stLine(v, 0.6, 0.02, fv));
    c *= (0.88 + 0.2 * stNoise(vec2(u, v) * 0.9)) * (1.0 - 0.3 * joint);
    // 邊緣白線與黃色警示帶（圓點細到看不清楚時只剩底色）
    c = mix(c, vec3(0.52), stBand(edge, 0.02, 0.14, fe));
    float strip = stBand(edge, 0.74, 1.08, fe);
    float dots = 1.0 - 0.22 * stLine(v, 0.1, 0.05, fv);
    c = mix(c, vec3(0.50, 0.33, 0.035) * dots, strip);
    stRough = 0.72;
    stGlow = c * vec3(1.0, 0.95, 0.86) * 0.32;
  } else if (${is(P.metal)}) {
    float rib = stLine(u, 0.3, 0.07, fu);
    c *= (0.84 + 0.26 * grime) * (1.0 - 0.32 * rib) * (1.0 - 0.18 * stLine(u, 6.0, 0.05, fu));
    stRough = 0.62;
    stMetal = 0.12;
  } else if (${is(P.glass)}) {
    float pane = max(stLine(u, 1.5, 0.07, fu), stLine(v, min(2.2, max(w * 0.5, 0.6)), 0.06, fv));
    pane = max(pane, 1.0 - stBand(v, 0.05, max(vSt.z - 0.05, 0.1), fv));
    float cell = stHash(floor(vec2(u / 1.5 + 0.5, v / 2.2 + 0.5)) + floor(w * 3.0));
    c = mix(c * (0.75 + 0.5 * cell), vec3(0.34, 0.35, 0.355), clamp(pane, 0.0, 1.0));
    stRough = mix(0.08, 0.5, clamp(pane, 0.0, 1.0));
    // 採光帶（高度標為 60）只透出微光；立面上亮下暗，每格亮度略有不同
    float shade = mix(cell, 0.5, smoothstep(0.3, 0.8, fu / 1.5));
    stGlow = vec3(1.0, 0.9, 0.74) * (1.0 - clamp(pane, 0.0, 1.0)) * (w > 50.0 ? 0.035 : mix(0.06, 0.26, shade) * (0.45 + 0.75 * clamp(v / max(w, 0.5), 0.0, 1.0)));
  } else if (${is(P.wall)}) {
    float joint = max(stLine(u, 0.45, 0.02, fu), stLine(v, 0.24, 0.018, fv));
    c *= (0.84 + 0.28 * grime) * (1.0 - 0.2 * joint) * (0.8 + 0.2 * smoothstep(0.0, 1.4, v));
    // 每層一排窗；一樓較大
    float level = floor(max(v, 0.0) / 3.6), y = v - level * 3.6;
    float open = step(level * 3.6 + 2.9, w) * step(0.0, v);
    float wide = level < 0.5 ? 2.5 : 1.8;
    float x = (fract(u / 3.4) - 0.5) * 3.4;
    float win = open * stBand(abs(x), -1.0, wide * 0.5, fu) * stBand(y, level < 0.5 ? 0.25 : 0.95, 2.6, fv);
    win = mix(win, open * wide / 3.4 * stBand(y, 0.6, 2.6, fv), smoothstep(0.35, 0.8, fu / 3.4));
    float bar = max(stBand(abs(x), -1.0, 0.03, fu), stBand(abs(y - 2.0), -1.0, 0.03, fv));
    c = mix(c, mix(vec3(0.035, 0.045, 0.05), vec3(0.3), bar * 0.8), win);
    stRough = mix(0.82, 0.12, win);
    float dice = stHash(vec2(floor(u / 3.4), level) + floor(w * 7.0));
    float lit = level < 0.5 ? 0.6 + 0.4 * dice : step(0.45, dice);
    // 室內上亮下暗；牆面底部受路燈與站前燈光照亮
    stGlow = mix(c * vec3(1.0, 0.84, 0.62) * 0.16 * exp(-max(v, 0.0) * 0.28), mix(vec3(1.0, 0.8, 0.5), vec3(0.95, 0.95, 0.9), step(0.6, fract(dice * 7.3))) * lit * (1.0 - bar * 0.7) * (0.2 + 0.09 * y), win);
  } else if (${is(P.lamp)}) {
    stGlow = vec3(1.0, 0.97, 0.9) * 1.9;
  } else if (${is(P.under)}) {
    c *= 1.0 - 0.18 * stLine(u, 0.9, 0.06, fu);
    stGlow = c * vec3(1.0, 0.95, 0.86) * 0.5;
  } else if (${is(P.sign)}) {
    // 白底、下緣深藍色帶與中央字塊
    float band = stBand(v, 0.0, 0.26, fv);
    float text = stBand(v, 0.42, 0.82, fv) * stBand(abs(u - 0.5), -1.0, 0.24, fu) * step(0.34, fract((u - 0.26) * 8.33));
    vec3 board = mix(vec3(0.55, 0.555, 0.55), vec3(0.02, 0.07, 0.2), max(band, text * 0.9));
    c = dot(c, vec3(1.0)) < 0.3 ? mix(vec3(0.015), vec3(0.5, 0.22, 0.02), text) : board;
    stGlow = c * 0.9;
    stRough = 0.4;
  } else {
    c *= 0.86 + 0.24 * grime;
    if (part > 7.5) stGlow = c * vec3(1.0, 0.95, 0.86) * 0.3;
  }
  diffuseColor.rgb = c;
}
`;

export function createStationMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  mat.name = 'Station';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSt;\nvarying vec4 vSt;\nvarying vec3 vStPos;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSt = aSt;\nvStPos = position;\nvTDWorld = (modelMatrix * vec4(position, 1.0)).xyz;\nvTDNormal = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = stRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = stMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += stGlow * uNight;');
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'station-r6z2';
  return mat;
}
