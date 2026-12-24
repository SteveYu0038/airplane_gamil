import * as THREE from 'three';
import { DETAIL_NOISE_GLSL } from '../../detailNoise';
import { nightUniforms } from '../../night/nightLights';
import { M } from './skins';

/**
 * 主題島建築的共用材質（第七輪第六批）：每座島的建築一次畫完，紋理依頂點的材質編號即時計算，不使用貼圖。
 * 紋理尺寸以公尺計，比像素小時收斂到平均色；立面靠近地面處較髒，屋面有青苔與褪色。
 */
const is = (id: number): string => `(isId > ${(id - 0.5).toFixed(1)} && isId < ${(id + 0.5).toFixed(1)})`;

const PARS = /* glsl */ `
varying vec2 vIsUv;
varying vec4 vIsSurf; // 材質、明暗、夜間發光、參數
varying vec3 vIsTint;
centroid varying vec3 vIsPos; // 世界座標
varying vec3 vIsNor;
varying vec4 vIsOwn; // 該棟自身座標（y 為離地高度）與每棟不同的亂數
#define vIsSeed vIsOwn.w
uniform float uNight;
${DETAIL_NOISE_GLSL}
// 每隔 period 一道、半寬 w 的線；解析不到時依覆蓋比例變淡
float isLine(float x, float period, float w, float fw) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float we = max(w, fw * 0.7);
  return (w / we) * (1.0 - smoothstep(we - fw * 0.5, we + fw * 0.5, d)) * (1.0 - smoothstep(0.35, 0.8, fw / period));
}
float isEdge(float d, float fw) { return clamp(0.5 - d / max(fw, 1e-4), 0.0, 1.0); }
vec3 isPhys; // 粗糙度、金屬度、自發光
vec2 isTilt; // 沿 uv 兩軸的法線傾斜
// 砌體：錯縫的磚或石塊，回傳灰縫程度；id 為每塊的編號
float isBond(vec2 uv, vec2 size, float joint, vec2 fw, out vec2 id) {
  float row = floor(uv.y / size.y);
  float x = uv.x + 0.5 * size.x * mod(row, 2.0);
  id = vec2(floor(x / size.x), row);
  return max(isLine(x, size.x, joint, fw.x), isLine(uv.y, size.y, joint, fw.y));
}
// 不規則石塊：最近兩個格點的距離差；回傳石縫（0＝縫、1＝石面）
float isStones(vec2 q, out vec2 id, out vec2 at) {
  vec2 i = floor(q);
  float a = 9.0, b = 9.0;
  id = vec2(0.0);
  at = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = i + vec2(float(x), float(y));
    vec2 o = g + 0.15 + 0.70 * vec2(tdHash(g), tdHash(g + 57.0)) - q;
    float d = dot(o, o);
    if (d < a) { b = a; a = d; id = g; at = o; } else if (d < b) b = d;
  }
  return smoothstep(0.03, 0.16, sqrt(b) - sqrt(a));
}
vec2 isPanes(float k) {
  if (k < 0.5) return vec2(1.0, 1.0);
  if (k < 1.5) return vec2(2.0, 1.0);
  if (k < 2.5) return vec2(2.0, 2.0);
  if (k < 3.5) return vec2(2.0, 3.0);
  if (k < 4.5) return vec2(2.0, 4.0);
  if (k < 5.5) return vec2(3.0, 4.0);
  if (k < 6.5) return vec2(1.0, 4.0);
  return vec2(5.0, 7.0);
}`;

const COLOR = /* glsl */ `#include <color_fragment>
{
  float isId = floor(vIsSurf.x + 0.5);
  float param = floor(vIsSurf.w + 0.5);
  bool painted = param > 127.5;
  if (painted) param -= 128.0;
  vec2 uv = vIsUv;
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  float f = max(fw.x, fw.y);
  vec3 base = vIsTint * vIsTint; // 近似 sRGB 轉線性
  #if defined( USE_BATCHING_COLOR ) || defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    if (painted) base *= vColor.rgb;
  #endif
  isPhys = vec3(0.92, 0.0, 0.0);
  isTilt = vec2(0.0);
  float glow = vIsSurf.z;
  // 大片的深淺與每棟的色差
  // 水平面直接用平面座標；沿用牆面的斜向座標會拉成一條條斜紋
  vec2 wp = abs(vIsNor.y) > 0.8 ? vIsPos.xz : vec2(vIsPos.x + vIsPos.z * 0.7, vIsPos.y + vIsPos.z * 0.3);
  float broad = tdNoise(wp / 3.7 + 9.0);
  float fine = mix(0.5, tdNoise(uv * 6.0 + 31.0), tdLod(0.17, f));
  float wallness = 1.0 - smoothstep(0.35, 0.8, abs(vIsNor.y));
  vec3 c = base;
  // 牆腳的泥水與簷下的水痕（uv.y 為離地高度）
  float foot = wallness * (1.0 - smoothstep(0.15, 1.5, uv.y + (tdNoise(vec2(uv.x * 0.9, 3.0)) - 0.5) * 1.0));
  float streak = wallness * smoothstep(0.55, 0.9, tdNoise(vec2(uv.x / 0.45, uv.y / 3.5) + vIsSeed * 40.0)) * tdLod(0.5, fw.x);
  if ${is(M.plaster)} {
    c *= (0.90 + 0.16 * broad) * (0.95 + 0.10 * fine);
    if (param > 0.5) {
      // 屋頂平台：每棟不同，刷白、水泥灰、陶磚紅、淡灰藍
      float pick = fract(vIsSeed * 37.0);
      c *= pick < 0.40 ? vec3(0.92) : pick < 0.66 ? vec3(0.54, 0.51, 0.46) : pick < 0.88 ? vec3(0.60, 0.33, 0.22) : vec3(0.50, 0.57, 0.63);
      c *= 0.86 + 0.28 * smoothstep(0.3, 0.7, tdNoise(vIsPos.xz / 1.4 + vIsSeed * 60.0));
    }
    // 補過的灰泥與剝落
    float patchy = smoothstep(0.62, 0.72, tdNoise(uv / vec2(1.7, 1.1) + vIsSeed * 70.0));
    c *= 1.0 - 0.07 * patchy * tdLod(1.4, f);
    c = mix(c, c * vec3(0.70, 0.64, 0.55), foot * 0.75);
    c *= 1.0 - 0.13 * streak;
    isPhys.x = 0.94;
  } else if ${is(M.brick)} {
    vec2 id;
    float joint = isBond(uv, vec2(0.23, 0.075), 0.006, fw, id);
    float seen = tdLod(0.11, f);
    c *= mix(1.0, 0.72 + 0.56 * tdHash(id + 3.0), seen) * (0.86 + 0.26 * broad);
    c = mix(c, vec3(0.30, 0.275, 0.235), joint * 0.8);
    c = mix(c, vec3(0.30, 0.275, 0.235), 0.10 * (1.0 - seen));
    c = mix(c, c * vec3(0.55, 0.58, 0.50), foot * 0.6);
    c *= 1.0 - 0.12 * streak;
    isPhys.x = 0.93;
  } else if ${is(M.ashlar)} {
    vec2 id;
    float joint = isBond(uv, vec2(0.95, 0.42), 0.012, fw, id);
    c *= mix(1.0, 0.82 + 0.36 * tdHash(id + 5.0), tdLod(0.5, f)) * (0.86 + 0.26 * broad) * (0.93 + 0.14 * fine);
    c *= 1.0 - 0.45 * joint;
    c = mix(c, c * vec3(0.62, 0.66, 0.54), foot * 0.8);
    c *= 1.0 - 0.20 * streak;
  } else if ${is(M.rubble)} {
    vec2 id, at;
    vec2 q = uv / vec2(0.52, 0.34);
    float seen = tdLod(0.42, f);
    float gap = isStones(q, id, at);
    c *= mix(1.0, (0.70 + 0.60 * tdHash(id + 31.0)) * mix(0.42, 1.06, gap), seen) * (0.86 + 0.26 * broad);
    isTilt = -at * vec2(0.8, 0.8) * gap * seen;
    c = mix(c, c * vec3(0.60, 0.70, 0.50), max(foot, smoothstep(0.6, 0.85, tdNoise(wp / 1.3))) * 0.45);
  } else if ${is(M.plank)} {
    // 直板；param 1＝橫向雨淋板
    bool lap = param > 0.5;
    float w = lap ? 0.19 : 0.17;
    float x = lap ? uv.y : uv.x, y = lap ? uv.x : uv.y;
    float fx = lap ? fw.y : fw.x, fy = lap ? fw.x : fw.y;
    float k = floor(x / w);
    float seen = tdLod(w, fx);
    c *= mix(1.0, 0.86 + 0.28 * tdHash(vec2(k, floor(vIsSeed * 90.0))), seen) * (0.90 + 0.18 * broad);
    c *= 1.0 - 0.10 * tdNoise(vec2(x / 0.018, y / 0.7)) * tdLod(0.03, fx);
    c *= 1.0 - (lap ? 0.55 : 0.42) * isLine(x, w, lap ? 0.014 : 0.009, fx);
    if (lap) isTilt.y = -0.16 * seen;
    // 迎風面與下緣褪成灰白
    c = mix(c, vec3(dot(c, vec3(0.33))) * 1.25, 0.28 * smoothstep(0.55, 0.85, tdNoise(vec2(uv.x / 0.8, uv.y / 2.6) + 5.0)));
    c = mix(c, c * vec3(0.62, 0.62, 0.56), foot * 0.7);
    isPhys.x = 0.88;
  } else if ${is(M.timber)} {
    c *= (0.86 + 0.24 * tdNoise(vec2(uv.x / 0.03, uv.y / 0.9)) * tdLod(0.05, fw.x) + 0.10 * broad);
    isPhys.x = 0.86;
  } else if ${is(M.pantile)} {
    float w = 0.24, l = 0.33;
    float row = floor(uv.y / l), col = floor(uv.x / w);
    float sx = tdLod(w * 0.8, fw.x), sy = tdLod(l * 0.8, fw.y);
    float wave = fract(uv.x / w);
    c *= mix(1.0, 0.70 + 0.60 * tdHash(vec2(col, row) + 11.0), sx * sy) * (0.82 + 0.34 * broad);
    c *= 1.0 - 0.34 * smoothstep(0.62, 1.0, wave) * sx;
    c *= 1.0 - 0.42 * smoothstep(0.80, 1.0, 1.0 - fract(uv.y / l)) * sy;
    if (param > 0.5) c *= mix(vec3(0.72, 0.70, 0.74), vec3(1.16, 1.10, 1.02), fract(vIsSeed * 37.0));
    isTilt = vec2(cos(wave * 6.2831853) * 0.55 * sx, 0.12 * sy);
    // 青苔、地衣：多在背陰的一側與屋簷
    float moss = smoothstep(0.52, 0.80, tdNoise(uv / vec2(0.5, 1.3) + vIsSeed * 50.0) * 0.5 + tdNoise(uv / 0.3) * 0.5) * tdLod(0.5, f);
    c = mix(c, vec3(0.115, 0.112, 0.070), moss * 0.30);
    // 陳年瓦面：降彩度，愈近屋脊愈淡
    c = mix(c, vec3(dot(c, vec3(0.30, 0.55, 0.15))) * vec3(1.18, 1.0, 0.84), 0.26);
    isPhys.x = 0.84;
  } else if ${is(M.slate)} {
    vec2 id;
    float joint = isBond(uv, vec2(0.30, 0.24), 0.010, fw, id);
    float seen = tdLod(0.24, f);
    c *= mix(1.0, 0.72 + 0.56 * tdHash(id + 19.0), seen) * (0.84 + 0.30 * broad);
    c *= 1.0 - 0.45 * joint;
    c = mix(c, vec3(0.105, 0.112, 0.064), 0.26 * smoothstep(0.55, 0.85, tdNoise(uv / vec2(0.6, 1.5) + vIsSeed * 50.0) * 0.6 + tdNoise(uv / 0.3) * 0.4) * tdLod(0.5, f));
    isTilt.y = 0.10 * seen;
    isPhys.x = 0.72;
  } else if ${is(M.thatch)} {
    float straw = tdNoise(vec2(uv.x / 0.035, uv.y / 0.45)) * tdLod(0.06, fw.x) + 0.5 * (1.0 - tdLod(0.06, fw.x));
    float lay = fract(uv.y / 0.75 + tdNoise(vec2(uv.x / 0.9, 2.0)) * 0.25);
    c *= (0.62 + 0.42 * straw) * (0.80 + 0.36 * broad);
    c *= 1.0 - 0.20 * smoothstep(0.75, 1.0, 1.0 - lay) * tdLod(0.7, fw.y);
    c = mix(c, vec3(0.090, 0.098, 0.050), 0.34 * smoothstep(0.52, 0.86, tdNoise(uv / vec2(0.7, 2.2) + vIsSeed * 50.0) * 0.6 + tdNoise(uv / 0.35) * 0.4));
    isTilt.x = (straw - 0.5) * 0.5 * tdLod(0.06, fw.x);
    isPhys.x = 0.97;
  } else if ${is(M.turf)} {
    float g1 = tdNoise(uv / 0.9 + vIsSeed * 30.0), g2 = tdNoise(uv / 0.11) * tdLod(0.12, f) + 0.5 * (1.0 - tdLod(0.12, f));
    c = mix(c, vec3(0.180, 0.170, 0.070), smoothstep(0.45, 0.8, g1) * 0.6) * (0.55 + 0.80 * g2);
    float bloom = step(0.93, tdHash(floor(uv / 0.16) + 7.0)) * step(0.62, tdNoise(uv / 1.7 + 80.0)) * tdLod(0.16, f);
    c = mix(c, vec3(0.62, 0.58, 0.44), bloom);
    isPhys.x = 0.98;
  } else if ${is(M.glass)} {
    // 窗框與分格，玻璃反映天空；夜間依窗與棟的亂數亮燈
    vec2 n = isPanes(param);
    vec2 e = min(uv, 1.0 - uv);
    float frame = max(isEdge(e.x - 0.07, fw.x), isEdge(e.y - 0.05, fw.y));
    vec2 g = abs(fract(uv * n + 0.5) - 0.5) / n;
    frame = max(frame, max(isEdge(g.x - 0.022, fw.x) * step(1.5, n.x), isEdge(g.y - 0.016, fw.y) * step(1.5, n.y)));
    float r = tdHash(floor(vIsPos.xy * 1.3 + vIsPos.z * 0.77) + floor(vIsSeed * 300.0));
    vec3 pane = mix(vec3(0.018, 0.024, 0.030), vec3(0.060, 0.070, 0.078), uv.y * 0.7 + 0.3 * r);
    // 部分窗戶有窗簾
    pane = mix(pane, vec3(0.30, 0.28, 0.24), step(0.72, r) * 0.5 * step(0.35, uv.y));
    c = mix(pane, base, frame);
    isPhys = vec3(mix(0.12, 0.8, frame), 0.0, (1.0 - frame) * glow * step(0.42, r) * (0.55 + 0.65 * r));
  } else if ${is(M.metal)} {
    c *= 0.86 + 0.22 * broad;
    c *= 1.0 - 0.25 * isLine(uv.y, 0.9, 0.012, fw.y);
    isPhys = vec3(0.34 + 0.16 * fine, 0.82, 0.0);
  } else if ${is(M.adobe)} {
    float lift = tdNoise(vec2(uv.x / 2.3, uv.y / 0.35) + vIsSeed * 30.0);
    c *= (0.86 + 0.20 * broad) * (0.90 + 0.16 * lift) * (0.92 + 0.16 * fine);
    if (param > 0.5) c *= mix(vec3(0.66, 0.64, 0.62), vec3(1.14, 1.12, 1.08), fract(vIsSeed * 37.0)) * (0.88 + 0.24 * tdNoise(vIsPos.xz / 1.7 + vIsSeed * 60.0));
    float straw = step(0.90, tdNoise(vec2(uv.x / 0.05, uv.y / 0.014))) * tdLod(0.05, f);
    c *= 1.0 + 0.14 * straw;
    c = mix(c, c * vec3(0.74, 0.68, 0.60), max(foot * 0.8, streak * 0.4));
    isTilt = (vec2(tdNoise(uv / 0.6 + 3.0), tdNoise(uv / 0.6 + 47.0)) - 0.5) * 0.35 * tdLod(0.6, f);
    isPhys.x = 0.97;
  } else if ${is(M.kawara)} {
    float w = 0.27, l = 0.24;
    float sx = tdLod(w * 0.8, fw.x), sy = tdLod(l * 0.8, fw.y);
    float x = fract(uv.x / w + 0.5) - 0.5;
    float ribbed = 1.0 - smoothstep(0.16, 0.25, abs(x));
    if (param > 0.5) {
      // 民家：燻銀、深灰、青灰、赤褐釉瓦
      float pick = fract(vIsSeed * 37.0);
      c *= pick < 0.34 ? vec3(1.0) : pick < 0.56 ? vec3(0.58, 0.57, 0.58) : pick < 0.78 ? vec3(1.12, 1.30, 1.42) : vec3(1.42, 0.62, 0.40);
    }
    c *= mix(1.0, mix(0.60, 1.22, ribbed), sx) * (0.82 + 0.34 * broad);
    c *= mix(1.0, 0.82 + 0.36 * tdHash(vec2(floor(uv.x / w), floor(uv.y / l)) + 11.0), sx * sy);
    c *= 1.0 - 0.36 * smoothstep(0.78, 1.0, 1.0 - fract(uv.y / l)) * sy;
    isTilt = vec2(clamp(-x * 5.5, -1.0, 1.0) * ribbed * 0.8 * sx, 0.08 * sy);
    isPhys.x = 0.55;
  } else if ${is(M.shoji)} {
    // 細格子：後方透光
    vec2 n = vec2(param < 0.5 ? 4.0 : param, 5.0);
    vec2 g = abs(fract(uv * n + 0.5) - 0.5) / n;
    float bar = max(isEdge(g.x - 0.020, fw.x), isEdge(g.y - 0.012, fw.y));
    vec2 e = min(uv, 1.0 - uv);
    bar = max(bar, max(isEdge(e.x - 0.05, fw.x), isEdge(e.y - 0.04, fw.y)));
    float seen = 1.0 - smoothstep(0.10, 0.30, max(fw.x * n.x, fw.y * n.y));
    bar = mix(0.32, bar, seen);
    // 夜間逐間亮燈：約 2.4 m 一間、每層分開，部分整棟熄燈
    vec2 room = floor(vec2((vIsOwn.x + vIsOwn.z) / 2.4, vIsOwn.y / 2.9)) + floor(vIsSeed * 300.0);
    float r = tdHash(room), lit = step(0.52, r) * step(0.18, tdHash(vec2(floor(vIsSeed * 300.0), 5.0)));
    c = mix(vec3(0.60, 0.56, 0.46), base, bar);
    isPhys = vec3(0.85, 0.0, (1.0 - bar) * glow * (0.03 + lit * (0.10 + 0.55 * r)));
  } else if ${is(M.cloth)} {
    if (param > 0.5) {
      float w = param * 0.1;
      float s = clamp((abs(fract(uv.x / (w * 2.0)) - 0.5) - 0.25) * w * 2.0 / max(fw.x, 1e-3) + 0.5, 0.0, 1.0);
      c = mix(c, vec3(0.60, 0.57, 0.50), mix(0.5, s, tdLod(w, fw.x)));
    }
    c *= 0.88 + 0.20 * broad;
    isTilt.x = (tdNoise(vec2(uv.x / 0.5, uv.y / 2.0)) - 0.5) * 0.4 * tdLod(0.5, f);
    isPhys.x = 0.95;
  } else if ${is(M.tile)} {
    // 八角星與十字相間的釉面磚
    vec2 q = uv / 0.42;
    vec2 g = fract(q) - 0.5;
    vec2 k = floor(q);
    float star = min(max(abs(g.x), abs(g.y)), (abs(g.x) + abs(g.y)) * 0.70710678);
    float seen = tdLod(0.42, f);
    float alt = mod(k.x + k.y, 2.0);
    vec3 other = mix(vec3(0.50, 0.46, 0.36), vec3(0.030, 0.110, 0.170), alt);
    float ink = 1.0 - smoothstep(0.24 - f, 0.24 + f, star);
    float ring = smoothstep(0.035, 0.0, abs(star - 0.33));
    c *= mix(1.0, 0.86 + 0.28 * tdHash(k + 5.0), seen) * (0.90 + 0.18 * broad);
    c = mix(c, other, (ink * 0.75 + ring * 0.55) * seen * step(0.5, param));
    c *= 1.0 - 0.30 * max(isLine(uv.x, 0.42, 0.008, fw.x), isLine(uv.y, 0.42, 0.008, fw.y));
    isPhys.x = 0.30;
  } else if ${is(M.cobble)} {
    vec2 id, at;
    float s = param < 0.5 ? 0.34 : param * 0.1;
    float gap = isStones(uv / s, id, at);
    float seen = tdLod(s, f);
    c *= mix(1.0, (0.74 + 0.52 * tdHash(id + 31.0)) * mix(0.50, 1.04, gap), seen) * (0.86 + 0.26 * broad);
    isTilt = -at * 0.5 * gap * seen;
  } else if ${is(M.leaf)} {
    float l1 = tdNoise(uv / 0.35 + vIsSeed * 9.0), l2 = tdNoise(uv / 0.08 + 5.0) * tdLod(0.09, f) + 0.5 * (1.0 - tdLod(0.09, f));
    c *= (0.45 + 0.60 * l1) * (0.55 + 0.80 * l2);
    if (param > 0.5) {
      float bloom = smoothstep(0.52, 0.66, tdNoise(uv / 0.22 + 60.0)) * tdLod(0.2, f) + 0.35 * (1.0 - tdLod(0.2, f));
      vec3 petal = param < 1.5 ? vec3(0.52, 0.04, 0.20) : param < 2.5 ? vec3(0.62, 0.36, 0.42) : vec3(0.50, 0.05, 0.03);
      c = mix(c, petal, bloom * 0.85);
    }
    isTilt = (vec2(l1, l2) - 0.5) * 0.9;
    isPhys.x = 0.95;
  } else if ${is(M.weave)} {
    vec2 k = floor(uv / 0.16);
    float over = mod(k.x + k.y, 2.0);
    float seen = tdLod(0.16, f);
    float strip = mix(isLine(uv.y, 0.04, 0.006, fw.y), isLine(uv.x, 0.04, 0.006, fw.x), over);
    c *= mix(1.0, mix(0.82, 1.14, over), seen) * (0.84 + 0.30 * broad) * (1.0 - 0.35 * strip);
    c = mix(c, c * vec3(0.66, 0.64, 0.58), foot * 0.6);
  } else if ${is(M.water)} {
    vec2 w = vIsPos.xz;
    c = base * (0.75 + 0.5 * tdNoise(w / 14.0));
    isTilt = (vec2(tdNoise(w / 1.7 + 3.0), tdNoise(w / 1.7 + 43.0)) - 0.5) * 0.10 * tdLod(1.7, f);
    isPhys.x = 0.07;
  } else {
    isPhys = vec3(0.5, 0.0, 1.6);
  }
  diffuseColor.rgb = c * vIsSurf.y;
}`;

export function createIsleMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.7 });
  mat.name = 'IsleKit';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aUv;
attribute vec4 aSurf;
attribute vec4 aTint;
varying vec2 vIsUv;
varying vec4 vIsSurf;
varying vec3 vIsTint;
centroid varying vec3 vIsPos;
varying vec3 vIsNor;
varying vec4 vIsOwn;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vIsUv = aUv;
vIsSurf = vec4(aSurf.x, aSurf.yz / 255.0, aSurf.w);
vIsTint = aTint.rgb;
vec4 isAt = vec4(position, 1.0);
vec3 isN = normal;
vec3 isO = vec3(0.0);
#ifdef USE_BATCHING
  isAt = batchingMatrix * isAt;
  isN = mat3(batchingMatrix) * isN;
  isO = batchingMatrix[3].xyz;
#endif
vIsPos = (modelMatrix * isAt).xyz;
vIsNor = isN;
vec3 isW = modelMatrix[3].xyz + isO;
vIsOwn = vec4(position, fract(sin(dot(floor(isW.xz * 2.0), vec2(12.9898, 78.233))) * 4375.85453));`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <color_fragment>', COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = isPhys.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = isPhys.y;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  // 依 uv 兩軸在世界空間的方向傾斜法線；導數在分支外計算
  vec3 px = dFdx(vIsPos), py = dFdy(vIsPos);
  vec2 tx = dFdx(vIsUv), ty = dFdy(vIsUv);
  float det = tx.x * ty.y - ty.x * tx.y;
  vec3 along = (px * ty.y - py * tx.y) * sign(det), up = (py * tx.x - px * ty.x) * sign(det);
  if (dot(isTilt, isTilt) > 0.0) {
    vec3 bend = normalize(along + 1e-6) * isTilt.x + normalize(up + 1e-6) * isTilt.y;
    normal = normalize(normal + (viewMatrix * vec4(bend, 0.0)).xyz);
  }
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uNight > 0.001) {
  totalEmissiveRadiance += vec3(1.0, 0.72, 0.42) * isPhys.z * 0.95 * uNight;
  // 街燈照到的牆面：越靠近地面越亮，沿街明暗交錯；屋頂只有微弱的反光（強度為遊戲設定）
  float isUp = 1.0 - smoothstep(0.25, 0.8, abs(vIsNor.y));
  float isPool = 0.45 + 0.55 * smoothstep(0.30, 0.70, tdNoise(vec2(vIsPos.x + vIsPos.z, vIsSeed * 90.0) / 7.0));
  float isPave = (1.0 - isUp) * (step(abs(vIsSurf.x - ${M.cobble.toFixed(1)}), 0.5) + 0.6 * step(abs(vIsSurf.x - ${M.ashlar.toFixed(1)}), 0.5));
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.70, 0.42) * (isUp * isPool * 0.20 * exp(-max(vIsOwn.y, 0.0) / 4.5) + isPave * isPool * 0.17 + 0.010) * uNight;
}`
      );
  };
  mat.customProgramCacheKey = () => 'isle-kit-r7';
  return mat;
}
