import * as THREE from 'three';
import { keepShadeAlpha } from '../atmosphere/shadeUnion';
import { BAND_GLSL } from '../harbor/bandGlsl';
import { nightUniforms } from '../night/nightLights';
import { OPEN_PART, SportPart as P } from './sportsParts';

/**
 * 運動場館與校園設施的材質：座椅、立面、屋面、圍網與欄杆都由著色器依部位計算，不使用貼圖；看不清楚的距離收斂到平均色。
 * 圍網與欄杆以覆蓋率（alphaToCoverage）呈現鏤空。配色與夜間燈光為常見形式的示意，不代表個別場館。
 */
const is = (...n: number[]) => n.map((k) => `(sPart > ${(k - 0.5).toFixed(1)} && sPart < ${(k + 0.5).toFixed(1)})`).join(' || ');

const SPORT_PARS = /* glsl */ `
varying vec4 vSp;
varying vec2 vSpDim;
varying vec3 vSpWorld;
uniform float uSpNight;
${BAND_GLSL}
// 鮮豔的塑膠件與看板用色
vec3 spPaint(float s) {
  return s < 0.20 ? vec3(0.420, 0.040, 0.030) : s < 0.40 ? vec3(0.030, 0.120, 0.360) : s < 0.58 ? vec3(0.520, 0.330, 0.030) : s < 0.76 ? vec3(0.040, 0.230, 0.110) : s < 0.88 ? vec3(0.480, 0.180, 0.030) : vec3(0.480, 0.480, 0.460);
}
// 屋面與金屬板的用色
vec3 spSheet(float s) {
  return s < 0.34 ? vec3(0.400, 0.410, 0.410) : s < 0.56 ? vec3(0.085, 0.165, 0.250) : s < 0.74 ? vec3(0.070, 0.190, 0.140) : s < 0.88 ? vec3(0.270, 0.075, 0.050) : vec3(0.440, 0.420, 0.370);
}
`;

const SPORT_ALBEDO = /* glsl */ `
float sRough = 0.88, sMetal = 0.0;
vec3 sGlow = vec3(0.0);
{
  // 亂數與尺寸內插後有極小誤差，先取整再算雜湊；亂數加 1 表示夜間點亮
  float sPart = floor(vSp.x + 0.5), u = vSp.y, v = vSp.z, seed = floor(vSp.w * 4096.0 + 0.5) / 4096.0;
  float lit = step(1.0, seed);
  seed -= lit;
  float L = max(0.05, floor(vSpDim.x * 64.0 + 0.5) / 64.0), H = max(0.05, floor(vSpDim.y * 64.0 + 0.5) / 64.0);
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 p = vSpWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float nA = tdNoise(vec2(p.x + p.z, p.y * 1.4) / 4.7 + seed * 31.0), nB = tdNoise(vec2(p.x - p.z, p.y) / 0.7 + seed * 17.0);
  float grime = (nA - 0.5) * 0.16 * tdLod(4.7, fw) + (nB - 0.5) * 0.08 * tdLod(0.7, fw);
  float foot = 0.80 + 0.20 * smoothstep(0.0, 1.6, v), a = 1.0;
  vec3 c = vec3(0.3);
  if (${is(P.seats)}) {
    // 每排 0.8 m；座椅分區換色，區與區之間為走道，走道上有踏階
    float block = 11.0 + 5.0 * tmHash(seed, 2.0), id = floor(u / block), x = (fract(u / block) - 0.5) * block, row = floor(v / 0.8), y = fract(v / 0.8) * 0.8, lod = tdLod(0.8, fv);
    float ss = tmHash(seed, 1.0), alt = step(0.62, tmHash(id * 0.37 + seed, 3.0));
    vec3 one = ss < 0.30 ? vec3(0.030, 0.095, 0.300) : ss < 0.52 ? vec3(0.330, 0.045, 0.035) : ss < 0.72 ? vec3(0.440, 0.225, 0.030) : ss < 0.86 ? vec3(0.050, 0.200, 0.110) : vec3(0.330, 0.330, 0.320);
    vec3 two = ss < 0.52 ? vec3(0.420, 0.420, 0.400) : vec3(0.060, 0.130, 0.320);
    vec3 chair = mix(one, two, alt * 0.6) * (0.80 + 0.35 * mix(0.5, tmHash(floor(u / 0.5) * 0.013 + seed, row), tdLod(0.5, fu) * lod));
    vec3 step0 = vec3(0.250, 0.245, 0.230);
    // 椅背、座位與踏面的陰影
    float seatRow = mix(0.62, tmBox(y, 0.26, 0.70, fv), lod) * mix(0.85, 1.0 - 0.6 * tmLine(u, 0.5, 0.10, fu), lod);
    c = mix(step0 * mix(0.85, 1.0 - 0.55 * tmBox(y, -0.02, 0.24, fv), lod), chair, seatRow);
    float aisle = 1.0 - tmBox(abs(x), -1.0, block * 0.5 - 0.6, fu);
    c = mix(c, vec3(0.300, 0.292, 0.270) * (1.0 - 0.35 * tmLine(v, 0.4, 0.09, fv)), aisle);
    sGlow = c * vec3(1.0, 0.96, 0.88) * lit * 1.5;
  } else if (${is(P.concrete)}) {
    c = vec3(0.285, 0.280, 0.262) * (0.84 + 0.30 * nB) * (1.0 - 0.10 * tmLine(u, 3.0, 0.04, fu));
    c *= 1.0 - 0.22 * smoothstep(0.5, 0.88, tdNoise(vec2(u / 0.7 + seed * 53.0, v / 4.0))) * tdLod(0.7, fu);
    sGlow = c * vec3(1.0, 0.95, 0.86) * lit * 0.8;
  } else if (${is(P.facade)}) {
    // 看台後方：柱列、樓板與陰暗的開放走道，底層為出入口
    float bay = 6.0, x = (fract(u / bay) - 0.5) * bay, fh = 3.9, fl = floor(v / fh), y = fract(v / fh) * fh, lh = tdLod(bay, fu), lv = tdLod(fh, fv), top = step(H - 1.6, v);
    float fs = tmHash(seed, 4.0);
    vec3 body = fs < 0.45 ? vec3(0.420, 0.410, 0.380) : fs < 0.75 ? vec3(0.330, 0.310, 0.275) : vec3(0.300, 0.150, 0.105);
    c = body * (1.0 - 0.24 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.8 + seed * 53.0, v / 6.0))) * tdLod(0.8, fu));
    float open = mix(0.78, tmBox(abs(x), -1.0, bay * 0.5 - 0.45, fu), lh) * mix(0.60, tmBox(y, step(0.5, fl) * 1.1, fh - 0.7, fv), lv) * (1.0 - top) * step(0.0, v);
    vec3 inside = vec3(0.040, 0.040, 0.042) + vec3(0.060, 0.055, 0.045) * smoothstep(0.0, 1.0, y / fh);
    c = mix(c, inside, open);
    c *= foot;
    sGlow = vec3(1.0, 0.86, 0.62) * open * (0.10 + 0.35 * lit);
  } else if (${is(P.parapet)}) {
    // 前緣矮牆：一塊塊的廣告看板，沒有可辨識的文字
    float w = 6.0, id = floor(u / w), x = fract(u / w) * w;
    vec3 board = spPaint(tmHash(id * 0.41 + seed, 6.0));
    float mark = step(0.55, tdNoise(vec2(x / 0.7 + id * 5.0, v / 0.45))) * tmBox(x, 0.8, w - 0.8, fu) * tmBox(v, 0.3, 0.85, fv) * tdLod(0.7, fu);
    c = mix(board, vec3(0.470, 0.465, 0.440), mark * 0.85) * (1.0 - 0.5 * tmLine(u, w, 0.08, fu));
    c = mix(c, vec3(0.330, 0.325, 0.310), tmBox(v, H - 0.12, 9.0, fv));
    sGlow = c * lit * 1.3;
  } else if (${is(P.canopy, P.vaultRoof, P.shellRoof)}) {
    float ss = tmHash(seed, 7.0);
    bool shell = ${is(P.shellRoof)};
    c = ${is(P.canopy)} ? mix(vec3(0.480, 0.480, 0.465), spSheet(ss), step(0.6, tmHash(seed, 8.0))) : shell ? (ss < 0.45 ? vec3(0.430, 0.440, 0.440) : ss < 0.70 ? vec3(0.480, 0.480, 0.465) : ss < 0.86 ? vec3(0.120, 0.220, 0.290) : vec3(0.330, 0.300, 0.250)) : spSheet(ss);
    // 浪板接縫與放射狀的屋脊線；曲面屋頂的中央為採光環
    c *= 1.0 - 0.16 * tmLine(u, shell ? 3.0 : 0.6, 0.10, fu) - 0.05 * tmLine(v, shell ? 7.0 : 6.0, 0.10, fv);
    if (shell) {
      float ring = tmBox(v, H * 0.66, H * 0.74, fv);
      c = mix(c, vec3(0.110, 0.130, 0.150), ring * step(0.35, tmHash(seed, 9.0)));
      sGlow = vec3(1.0, 0.90, 0.70) * ring * 0.25;
    }
    c *= 1.0 - 0.16 * smoothstep(0.45, 0.9, tdNoise(vec2(u / 1.3 + seed * 71.0, v / 9.0))) * tdLod(1.3, fu);
    sRough = 0.46;
    sMetal = 0.15;
  } else if (${is(P.canopyUnder, P.roofUnder)}) {
    c = vec3(0.360, 0.355, 0.335) * (1.0 - 0.30 * tmLine(u, 3.0, 0.18, fu) - 0.18 * tmLine(v, 1.5, 0.10, fv));
    // 屋頂下的投光燈
    float lamp = tmLine(u, 6.0, 0.8, fu) * tmLine(v, 5.0, 0.5, fv);
    sGlow = (c * 0.9 + vec3(1.0, 0.97, 0.90) * lamp * 5.0) * lit;
  } else if (${is(P.white)}) {
    c = vec3(0.500, 0.500, 0.480) * (0.90 + 0.14 * nB);
    sRough = 0.5;
    sGlow = c * lit * 0.7;
  } else if (${is(P.pole)}) {
    c = vec3(0.300, 0.310, 0.310) * (0.92 + 0.12 * nB);
    sRough = 0.45;
    sMetal = 0.4;
  } else if (${is(P.foulPole)}) {
    c = vec3(0.560, 0.400, 0.030);
    sRough = 0.5;
  } else if (${is(P.shellWall)}) {
    // 體育館立面：底層玻璃大廳、其上為直向金屬鰭片與水平帶窗
    float ws = tmHash(seed, 10.0), base = min(5.0, H * 0.42);
    vec3 body = ws < 0.40 ? vec3(0.420, 0.415, 0.395) : ws < 0.70 ? vec3(0.300, 0.310, 0.320) : vec3(0.360, 0.270, 0.200);
    float fin = tmLine(u, 1.2, 0.22, fu);
    c = body * (0.86 + 0.24 * fin);
    float glass = tmBox(v, 0.3, base - 0.5, fv) * (1.0 - 0.8 * tmLine(u, 3.0, 0.22, fu));
    float band = tmBox(v, H - 2.4, H - 1.3, fv) * step(6.0, H) * (1.0 - 0.7 * tmLine(u, 2.4, 0.2, fu));
    float win = max(glass, band);
    c = mix(c, vec3(0.045, 0.060, 0.070), win);
    c = mix(c, vec3(0.470, 0.465, 0.445), tmBox(v, base - 0.5, base, fv));
    c *= foot;
    sRough = mix(0.62, 0.18, win);
    sGlow = vec3(1.0, 0.84, 0.58) * (glass * 0.55 + band * 0.22) + body * vec3(0.7, 0.8, 1.0) * 0.10 * smoothstep(base, H, v);
  } else if (${is(P.vaultWall)}) {
    // 活動中心與體育館：磁磚或金屬板牆、高窗與通風百葉
    float ws = tmHash(seed, 11.0), bay = L / max(1.0, floor(L / 5.0 + 0.4)), x = (fract(u / bay) - 0.5) * bay, lod = tdLod(bay, fu);
    vec3 body = ws < 0.34 ? vec3(0.440, 0.400, 0.315) : ws < 0.60 ? vec3(0.470, 0.465, 0.440) : ws < 0.80 ? vec3(0.300, 0.140, 0.095) : vec3(0.300, 0.330, 0.340);
    c = body * (1.0 - 0.20 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.7 + seed * 53.0, v / 6.0))) * tdLod(0.7, fu)) * (1.0 - 0.10 * tmLine(v, 0.6, 0.04, fv));
    float hi = tmBox(v, H - 2.3, H - 0.7, fv) * mix(0.72, tmBox(abs(x), -1.0, bay * 0.5 - 0.5, fu), lod) * step(4.5, H);
    float lo = tmBox(v, 0.9, 2.3, fv) * mix(0.40, tmBox(abs(x), -1.0, bay * 0.22, fu), lod) * step(2.6, H);
    float win = max(hi, lo);
    c = mix(c, vec3(0.050, 0.062, 0.068) + 0.03 * tmLine(x, 0.8, 0.08, fu), win);
    c = mix(c, body * 0.72, tmLine(u, bay, 0.45, fu) * 0.6);
    c *= foot;
    sRough = mix(0.82, 0.24, win);
    sGlow = vec3(1.0, 0.90, 0.68) * (hi * 0.42 * step(0.4, tmHash(seed, 12.0)) + lo * 0.16);
  } else if (${is(P.solar)}) {
    // 光電板：1 × 1.7 m 的板片與鋁框
    float grid = max(tmLine(u, 1.05, 0.05, fu), tmLine(v, 1.75, 0.06, fv));
    c = vec3(0.022, 0.030, 0.052) * (0.85 + 0.3 * mix(0.5, tmHash(floor(u / 1.05) * 0.03 + seed, floor(v / 1.75)), tdLod(1.05, fu)));
    c = mix(c, vec3(0.260, 0.270, 0.280), grid * 0.7);
    c = mix(c, vec3(0.350, 0.355, 0.355), 1.0 - tmBox(u, 0.5, L - 0.5, fu) * tmBox(v, 0.3, H + 1.0, fv));
    sRough = 0.22;
    sMetal = 0.1;
  } else if (${is(P.lamp)}) {
    // 燈盤：一格一格的投光燈
    float cell = 0.55, d = length((fract(vec2(u, v) / cell) - 0.5) * cell);
    float bulb = mix(0.5, tmBox(d, -1.0, 0.20, max(fu, fv)), tdLod(cell, max(fu, fv)));
    c = mix(vec3(0.140), vec3(0.520, 0.530, 0.530), bulb);
    sRough = 0.35;
    sGlow = vec3(1.0, 0.98, 0.92) * lit * (0.6 + 14.0 * bulb);
  } else if (${is(P.padded)}) {
    // 防撞墊：深綠或深藍，上緣黃線
    float ss = tmHash(seed, 13.0);
    c = (ss < 0.62 ? vec3(0.020, 0.105, 0.052) : vec3(0.025, 0.065, 0.190)) * (0.88 + 0.20 * nB) * (1.0 - 0.30 * tmLine(u, 2.4, 0.05, fu));
    c = mix(c, vec3(0.520, 0.380, 0.030), tmBox(v, H - 0.16, H + 1.0, fv) * step(1.4, H));
    float id = floor(u / 9.0);
    float ad = step(0.45, tmHash(id * 0.3 + seed, 14.0)) * tmBox(fract(u / 9.0) * 9.0, 1.2, 7.8, fu) * tmBox(v, 0.45, H - 0.55, fv) * step(1.8, H);
    c = mix(c, mix(vec3(0.440, 0.435, 0.410), spPaint(tmHash(id, seed)), step(0.5, tdNoise(vec2(u / 0.8, v / 0.5)))), ad * 0.8);
    sRough = 0.6;
  } else if (${is(P.plastic)}) {
    c = spPaint(tmHash(seed, 15.0)) * (0.92 + 0.12 * nB);
    sRough = 0.42;
  } else if (${is(P.tileWall)}) {
    // 圍牆：洗石子、二丁掛、紅磚或彩繪
    float ws = tmHash(seed, 16.0);
    vec3 brick = vec3(0.262, 0.096, 0.060) * (0.86 + 0.26 * mix(0.5, tmHash(floor(u / 0.22) * 0.017 + seed, floor(v / 0.075)), tdLod(0.22, fu) * tdLod(0.075, fv)));
    c = ws < 0.34 ? vec3(0.310, 0.300, 0.275) * (0.88 + 0.24 * tdNoise(vec2(u, v) / 0.05) * tdLod(0.05, fu) + 0.12 * (1.0 - tdLod(0.05, fu))) : ws < 0.58 ? vec3(0.400, 0.340, 0.245) * (1.0 - 0.14 * tmLine(v, 0.10, 0.02, fv)) : ws < 0.80 ? brick : vec3(0.450, 0.440, 0.405);
    // 部分校園的圍牆有色彩鮮明的馬賽克
    float tile = step(0.80, ws) * tmBox(v, 0.45, H - 0.3, fv) * step(0.45, tdNoise(vec2(u / 1.9 + seed * 9.0, v / 0.8)));
    c = mix(c, spPaint(tmHash(seed + floor(tdNoise(vec2(u / 3.1, v / 1.1)) * 7.0) * 0.13, 17.0)) * 0.9 + 0.05, tile * 0.7);
    // 牆柱
    c *= 1.0 - 0.22 * tmLine(u, 3.6, 0.36, fu);
    c *= 1.0 - 0.28 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.5 + seed * 53.0, v / 2.6))) * tdLod(0.5, fu);
    c *= foot;
  } else if (${is(P.hedge)}) {
    float leaf = mix(0.5, tdNoise(vec2(u + p.y * 0.7, v * 1.3 + p.x * 0.4) / 0.16), tdLod(0.16, max(fu, fv))), clump = tdNoise(vec2(u, p.y) / 0.9 + seed * 13.0);
    c = mix(vec3(0.020, 0.044, 0.012), vec3(0.082, 0.138, 0.036), leaf * 0.7 + clump * 0.4) * (0.7 + 0.4 * smoothstep(0.0, 1.0, v));
    sRough = 0.95;
  } else if (${is(P.granite, P.sign)}) {
    float ws = tmHash(seed, 18.0);
    c = (ws < 0.5 ? vec3(0.290, 0.280, 0.262) : ws < 0.75 ? vec3(0.240, 0.110, 0.085) : vec3(0.110, 0.112, 0.118)) * (0.88 + 0.24 * mix(0.5, tdNoise(vec2(u, v) / 0.06), tdLod(0.06, fu))) * (1.0 - 0.2 * tmLine(v, 0.6, 0.02, fv));
    if (${is(P.sign)}) {
      // 校名：金色或白色的字塊，沒有可辨識的文字
      float n = 5.0 + floor(3.0 * tmHash(seed, 19.0)), cw = L * 0.84 / n, x = u - L * 0.08, k = floor(x / cw), y = v - H * 0.52, size = min(cw * 0.78, H * 0.52);
      float cell = tmBox(abs(fract(x / cw) - 0.5) * cw, -1.0, size * 0.5, fu) * tmBox(abs(y), -1.0, size * 0.5, fv) * step(0.0, k) * step(k, n - 1.0);
      float stroke = step(0.48, tdNoise(vec2(x, y) / (size * 0.16) + k * 7.0 + seed * 40.0));
      vec3 ink = ws < 0.5 ? vec3(0.060, 0.058, 0.055) : vec3(0.560, 0.400, 0.130);
      c = mix(c, ink, cell * mix(0.5, stroke, tdLod(size * 0.16, fu)));
      sGlow = c * vec3(1.0, 0.85, 0.6) * 0.35;
    }
    c *= foot;
    sRough = 0.55;
  } else if (${is(P.backboard)}) {
    float x = u - L * 0.5, box = tmBox(abs(x), -1.0, 0.29, fu) * tmBox(v, 0.17, 0.62, fv) - tmBox(abs(x), -1.0, 0.24, fu) * tmBox(v, 0.22, 0.57, fv);
    float edge = 1.0 - tmBox(abs(x), -1.0, L * 0.5 - 0.05, fu) * tmBox(v, 0.05, H - 0.05, fv);
    c = mix(vec3(0.520, 0.520, 0.500), vec3(0.420, 0.080, 0.040), clamp(box + edge, 0.0, 1.0));
    sRough = 0.35;
  } else if (${is(P.rim)}) {
    vec2 q = vec2(u, v) - 0.22;
    float ring = tmBox(length(q), 0.17, 0.215, max(fu, fv));
    c = vec3(0.500, 0.120, 0.030);
    a = ring;
  } else if (${is(P.cloth)}) {
    float ss = tmHash(seed, 20.0);
    c = mix(spPaint(ss), vec3(0.500, 0.500, 0.480), step(0.5, tmHash(seed, 21.0)) * step(H * 0.5, v)) * (0.86 + 0.22 * sin(u * 7.0 + seed * 30.0));
  } else if (${is(P.inner)}) {
    c = vec3(0.105, 0.102, 0.096) * (1.0 - 0.4 * tmLine(u, 4.0, 0.5, fu));
    sGlow = vec3(1.0, 0.88, 0.66) * (0.05 + 0.40 * lit) * (0.6 + 0.4 * tmLine(u, 3.0, 0.8, fu));
  } else if (${is(P.scoreFace)}) {
    // 計分板：黑底，局數格線與亮起的數字，左側為影像區
    float y = v, frame = 1.0 - tmBox(u, 0.25, L - 0.25, fu) * tmBox(y, 0.25, H - 0.25, fv);
    c = vec3(0.022, 0.026, 0.030);
    float cell = step(0.45, tmHash(floor(u / 0.55) * 0.13 + seed, floor(y / 0.8))) * tmBox(fract(u / 0.55) * 0.55, 0.12, 0.43, fu) * tmBox(fract(y / 0.8) * 0.8, 0.18, 0.62, fv) * step(L * 0.42, u) * tdLod(0.55, fu) + 0.18 * step(L * 0.42, u) * (1.0 - tdLod(0.55, fu));
    float screen = tmBox(u, 0.7, L * 0.38, fu) * tmBox(y, 0.8, H - 0.8, fv);
    vec3 image = mix(vec3(0.05, 0.16, 0.10), vec3(0.30, 0.32, 0.34), tdNoise(vec2(u / 1.3, y / 0.9) + seed * 9.0));
    c = mix(c, vec3(0.420, 0.300, 0.060), cell * 0.6);
    c = mix(c, image * 0.6, screen);
    c = mix(c, vec3(0.040, 0.120, 0.070), frame);
    sRough = 0.4;
    sGlow = (vec3(1.0, 0.62, 0.12) * cell * 2.0 + image * screen * 2.6) * lit;
  } else if (${is(P.turf)}) {
    c = mix(vec3(0.060, 0.150, 0.045), vec3(0.240, 0.235, 0.220), tmBox(fract(u / 2.5) * 2.5, 1.7, 2.3, fu) * 0.8);
    sGlow = c * lit * 1.4;
  } else if (${is(P.coping)}) {
    c = vec3(0.330, 0.325, 0.305) * (0.86 + 0.24 * nB);
  } else {
    // 鏤空的部位：a 為覆蓋率
    float d1 = (u + v) * 0.7071, d2 = (u - v) * 0.7071, fd = 0.7071 * (fu + fv);
    if (${is(P.net)}) {
      a = 1.0 - (1.0 - tmLine(u, 0.14, 0.018, fu)) * (1.0 - tmLine(v, 0.14, 0.018, fv));
      c = vec3(0.420, 0.420, 0.400);
    } else if (${is(P.highnet)}) {
      // 高網：細格網，加上水平鋼索
      a = 0.13 + 0.75 * tmLine(v, 6.0, 0.09, fv);
      c = vec3(0.060, 0.120, 0.080);
    } else if (${is(P.slideGate)}) {
      float bar = max(max(tmLine(u, 0.34, 0.05, fu), tmLine(d1, 0.48, 0.05, fd)), tmBox(abs(v - H * 0.5), H * 0.5 - 0.08, 9.0, fv));
      a = clamp(bar, 0.0, 1.0);
      c = vec3(0.440, 0.450, 0.450);
      sRough = 0.35;
      sMetal = 0.5;
    } else if (${is(P.bars)}) {
      float ss = tmHash(seed, 22.0);
      a = max(tmLine(u, 0.13, 0.024, fu), max(tmLine(u, 3.6, 0.09, fu), max(tmBox(v, H - 0.10, H - 0.05, fv), tmBox(v, 0.06, 0.11, fv))));
      c = ss < 0.35 ? vec3(0.070, 0.160, 0.110) : ss < 0.65 ? vec3(0.420, 0.420, 0.400) : ss < 0.85 ? vec3(0.090, 0.080, 0.075) : vec3(0.080, 0.150, 0.300);
      sRough = 0.5;
    } else {
      // 球場圍網：菱形網、立柱與橫桿；網球場下半部常掛擋風布
      a = 1.0 - (1.0 - tmLine(d1, 0.06, 0.006, fd)) * (1.0 - tmLine(d2, 0.06, 0.006, fd));
      a = max(a, max(tmLine(u, 3.0, 0.07, fu), max(tmBox(v, H - 0.06, H, fv), tmBox(v, H * 0.5 - 0.025, H * 0.5 + 0.025, fv))));
      c = vec3(0.110, 0.200, 0.150);
      if (${is(P.screen)}) {
        float cloth = tmBox(v, 0.15, H * 0.62, fv) * (0.90 + 0.08 * nB);
        c = mix(c, tmHash(seed, 23.0) < 0.6 ? vec3(0.022, 0.095, 0.052) : vec3(0.030, 0.070, 0.180), cloth);
        a = max(a, cloth);
      }
    }
    sGlow = c * lit * 0.5;
  }
  diffuseColor.rgb = c * (1.0 + grime);
  diffuseColor.a = a;
  // 沒有多重取樣時以棋盤狀亂數近似覆蓋率
  float ign = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  if (a < 0.98 && a < 0.04 + 0.22 * ign) discard;
}
`;

const VERTEX_PARS = '#include <common>\nattribute vec4 aInfo;\nattribute vec2 aDim;\nvarying vec4 vSp;\nvarying vec2 vSpDim;\nvarying vec3 vSpWorld;';

export function createSportsMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide, alphaToCoverage: true });
  keepShadeAlpha(mat);
  mat.name = 'SPT_Sports';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSpNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSp = aInfo;\nvSpDim = aDim;\nvSpWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SPORT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SPORT_ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = sMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sGlow * uSpNight;');
  };
  return mat;
}

/** 投影用：鏤空的部位不投影 */
export function createSportsDepthMaterial(): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.name = 'SPT_SportsDepth';
  mat.onBeforeCompile = (shader) => {
    // 把鏤空部位的頂點移到裁切範圍外
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aInfo;').replace('#include <project_vertex>', `#include <project_vertex>\nif (aInfo.x > ${(OPEN_PART - 0.5).toFixed(1)}) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
  };
  return mat;
}
