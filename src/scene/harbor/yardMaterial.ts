import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { CONTAINER, YardPart } from './yardMesh';

/**
 * 港區設施的材質：浪板、捲門、窗、油槽焊道與貨櫃瓦楞都由著色器依沿牆距離與高度計算，不使用貼圖。
 * 看不清楚的距離收斂到平均色。顏色、門窗間距與夜間燈光為遊戲設定。
 */

const is = (n: number) => `(yPart > ${(n - 0.5).toFixed(1)} && yPart < ${(n + 0.5).toFixed(1)})`;
const P = YardPart;

const YARD_PARS = /* glsl */ `
varying vec4 vYd;
varying vec2 vYdDim;
varying vec3 vYdWorld;
varying vec3 vYdFlood;
uniform float uYdNight;
${DETAIL_NOISE_GLSL}
float ydHash(float a, float b) { return fract(sin(a * 91.73 + b * 47.31 + 0.7) * 43758.5453); }
// 週期 p、線寬 w 的細線；細到看不清楚時改為平均濃度
float ydLine(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return (1.0 - smoothstep(w * 0.5, w * 0.5 + fw, d)) * min(1.0, w / fw) * tdLod(p, fw) + (1.0 - tdLod(p, fw)) * w / p;
}
// 0～1 之間的矩形遮罩，邊緣依像素寬度柔化
float ydBox(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
// 彩色鋼板：褪色的藍、綠、鍍鋅灰、米白、紅褐
vec3 ydMetal(float s) {
  return s < 0.27 ? vec3(0.085, 0.165, 0.285) : s < 0.48 ? vec3(0.090, 0.195, 0.150) : s < 0.72 ? vec3(0.330, 0.340, 0.345) : s < 0.88 ? vec3(0.430, 0.405, 0.345) : vec3(0.250, 0.095, 0.060);
}
// 校舍的底色與色帶
vec3 ydSchool(float s) {
  return s < 0.38 ? vec3(0.520, 0.470, 0.380) : s < 0.58 ? vec3(0.500, 0.500, 0.470) : s < 0.76 ? vec3(0.455, 0.330, 0.235) : s < 0.90 ? vec3(0.400, 0.440, 0.420) : vec3(0.330, 0.170, 0.115);
}
vec3 ydAccent(float s) {
  return s < 0.30 ? vec3(0.310, 0.120, 0.070) : s < 0.50 ? vec3(0.420, 0.220, 0.080) : s < 0.68 ? vec3(0.090, 0.210, 0.170) : s < 0.84 ? vec3(0.090, 0.170, 0.310) : vec3(0.460, 0.330, 0.110);
}
vec3 ydBoxColor(float s) {
  return s < 0.20 ? vec3(0.190, 0.040, 0.032) : s < 0.38 ? vec3(0.030, 0.080, 0.190) : s < 0.52 ? vec3(0.030, 0.140, 0.095) : s < 0.66 ? vec3(0.330, 0.115, 0.025) : s < 0.80 ? vec3(0.250, 0.255, 0.260) : s < 0.92 ? vec3(0.440, 0.435, 0.410) : vec3(0.040, 0.190, 0.220);
}
`;

const YARD_ALBEDO = /* glsl */ `
float yRough = 0.9;
vec3 yGlow = vec3(0.0);
{
  // 亂數與尺寸內插後有極小誤差，先取整再算雜湊，否則同一面牆會逐點變色
  float yPart = vYd.x, u = vYd.y, v = vYd.z, seed = floor(vYd.w * 4096.0 + 0.5) / 4096.0;
  float L = floor(vYdDim.x * 64.0 + 0.5) / 64.0, H = floor(vYdDim.y * 64.0 + 0.5) / 64.0;
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 p = vYdWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float nA = tdNoise(vec2(p.x + p.z, p.y * 1.4) / 5.3 + seed * 31.0), nB = tdNoise(vec2(p.x - p.z, p.y) / 0.8 + seed * 17.0);
  float grime = (nA - 0.5) * 0.22 * tdLod(5.3, fw) + (nB - 0.5) * 0.10 * tdLod(0.8, fw);
  // 牆面由上往下的雨痕
  float streak = tdNoise(vec2(u / 0.7 + seed * 53.0, v / 7.0)) * 0.6 + tdNoise(vec2(u / 2.3, v / 11.0 + seed * 9.0)) * 0.4;
  streak = smoothstep(0.48, 0.85, streak) * tdLod(0.7, fu);
  float foot = 0.74 + 0.26 * smoothstep(0.0, 2.6, v);
  vec3 c = vec3(0.3);
  if (${is(P.shedWall)}) {
    float ws = ydHash(seed, 1.0);
    vec3 body = ws < 0.45 ? vec3(0.420, 0.415, 0.390) : ws < 0.72 ? vec3(0.330, 0.345, 0.350) : mix(ydMetal(ydHash(seed, 2.0)), vec3(0.34), 0.35);
    c = body * (1.0 - 0.16 * ydLine(u, 0.33, 0.09, fu));
    c = mix(c, vec3(0.265, 0.255, 0.235), ydBox(v, -9.0, 1.05, fv));
    c *= 1.0 - 0.30 * streak;
    c = mix(c, vec3(0.180, 0.085, 0.045), smoothstep(0.62, 0.9, nA * 0.7 + nB * 0.3) * 0.45 * tdLod(5.3, fw));
    // 捲門：每 8 m 一格，約六成有門
    float cellW = L / max(1.0, floor(L / 8.0));
    float id = floor(u / cellW), x = (fract(u / cellW) - 0.5) * cellW;
    float doorH = min(4.6, H * 0.72), has = step(6.0, L) * step(0.4, ydHash(seed + id * 0.137, 3.0));
    float door = has * ydBox(x, -2.1, 2.1, fu) * ydBox(v, -9.0, doorH, fv);
    float ds = ydHash(seed + id * 0.31, 4.0);
    vec3 dc = ds < 0.5 ? vec3(0.360, 0.365, 0.360) : ds < 0.75 ? vec3(0.110, 0.180, 0.270) : vec3(0.105, 0.190, 0.140);
    dc *= 1.0 - 0.28 * ydLine(v, 0.3, 0.06, fv);
    // 部分捲門開著，露出室內
    float open = step(0.82, ydHash(seed + id * 0.77, 5.0)) * ydBox(v, -9.0, doorH * 0.72, fv);
    dc = mix(dc, vec3(0.020), open);
    c = mix(c, vec3(0.13), has * ydBox(x, -2.35, 2.35, fu) * ydBox(v, -9.0, doorH + 0.28, fv));
    c = mix(c, dc, door);
    // 高窗
    float win = step(5.2, H) * step(0.45, ydHash(seed, 6.0)) * ydBox(v, H - 1.75, H - 0.85, fv) * ydBox(fract(u / 2.4) * 2.4, 0.25, 2.15, fu);
    float winA = mix(0.79 * step(5.2, H) * step(0.45, ydHash(seed, 6.0)) * ydBox(v, H - 1.75, H - 0.85, fv), win, tdLod(2.4, fu));
    c = mix(c, vec3(0.045, 0.055, 0.062), winA);
    yRough = mix(0.78, 0.25, winA);
    // 夜間：門上壁燈與燈下的牆面、開著的門、部分高窗
    float lamp = has * step(0.35, ydHash(seed + id * 0.53, 7.0));
    vec2 q = vec2(x, v - doorH - 0.7);
    vec3 lc = ydHash(seed + id, 8.0) < 0.5 ? vec3(1.0, 0.68, 0.38) : vec3(0.95, 0.93, 0.82);
    yGlow = lc * lamp * (c * 1.9 * exp(-(q.x * q.x * 0.16 + q.y * q.y * (q.y > 0.0 ? 1.6 : 0.10))) + 2.2 * (1.0 - smoothstep(0.10, 0.10 + max(0.12, fv), length(q))));
    yGlow += vec3(1.0, 0.86, 0.62) * (open * door * 0.42 + winA * step(0.55, ydHash(seed + floor(u / 9.6) * 0.19, 9.0)) * 0.35);
    c *= foot;
  } else if (${is(P.metalRoof)}) {
    c = ydMetal(ydHash(seed, 10.0));
    c *= 1.0 - 0.22 * ydLine(u, 0.42, 0.10, fu);
    // 採光板：大型廠房每 9 m 一條
    float sky = step(18.0, L) * step(0.35, ydHash(seed, 11.0)) * ydBox(abs(fract(u / 9.0) - 0.5) * 9.0, -1.0, 0.45, fu) * ydBox(v, H * 0.12, H * 0.88, fv);
    c = mix(c, vec3(0.42, 0.44, 0.42), sky * 0.8);
    float dirt = tdNoise(vec2(u / 1.1 + seed * 71.0, v / 8.0));
    c *= 1.0 - 0.26 * smoothstep(0.45, 0.85, dirt) * tdLod(1.1, fu);
    c = mix(c, vec3(0.175, 0.080, 0.042), smoothstep(0.60, 0.92, nA * 0.6 + dirt * 0.4) * 0.55 * tdLod(5.3, fw));
    yRough = 0.62;
  } else if (${is(P.blockWall)}) {
    float ws = ydHash(seed, 1.0);
    c = ws < 0.35 ? vec3(0.430, 0.420, 0.395) : ws < 0.6 ? vec3(0.360, 0.345, 0.310) : ws < 0.8 ? vec3(0.310, 0.310, 0.305) : vec3(0.340, 0.255, 0.215);
    c *= 1.0 - 0.34 * streak;
    float floors = max(1.0, floor((H - 0.8) / 3.0 + 0.2)), fh = (H - 0.8) / floors;
    float fl = floor(v / fh), y = fract(v / fh) * fh;
    float cw = L / max(1.0, floor(L / 2.7 + 0.3)), col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw;
    float inWall = step(0.0, v) * step(fl + 0.5, floors);
    float lod = tdLod(cw, fu) * tdLod(fh, fv);
    float shop = step(fl, 0.5) * step(3.2, L);
    float win = inWall * (1.0 - shop) * ydBox(x, -0.72, 0.72, fu) * ydBox(y, 0.95, 2.35, fv) * step(0.12, ydHash(seed + col * 0.17 + fl * 0.071, 3.0));
    float gate = inWall * shop * ydBox(x, -cw * 0.42, cw * 0.42, fu) * ydBox(y, -1.0, 2.6, fv);
    win = mix(inWall * (1.0 - shop) * 0.24, win, lod);
    c = mix(c, vec3(0.20), inWall * lod * ydBox(y, 0.0, 0.12, fv) * step(0.5, fl) * 0.5);
    vec3 gc = ydHash(seed + col * 0.21, 4.0) < 0.6 ? vec3(0.300, 0.305, 0.300) * (1.0 - 0.25 * ydLine(v, 0.28, 0.05, fv)) : vec3(0.035, 0.042, 0.048);
    c = mix(c, gc, gate);
    c = mix(c, vec3(0.040, 0.050, 0.058), win);
    // 窗框
    c = mix(c, vec3(0.33), win * lod * ydBox(abs(x), -0.05, 0.03, fu));
    yRough = mix(0.88, 0.22, win);
    float lit = step(0.62, ydHash(seed + col * 0.37 + fl * 0.113, 5.0));
    yGlow = (ydHash(seed + col, 6.0) < 0.6 ? vec3(1.0, 0.74, 0.44) : vec3(0.85, 0.92, 1.0)) * mix(win * 0.38, win * lit, lod) * 0.75;
    c *= foot;
  } else if (${is(P.flatRoof)}) {
    // 屋頂防水：約三分之一為綠色塗膜，其餘為水泥
    c = ydHash(seed, 12.0) < 0.35 ? vec3(0.085, 0.175, 0.115) : vec3(0.265, 0.258, 0.240);
    c *= 0.86 + 0.28 * mix(0.5, tdNoise(p.xz / 1.9 + seed * 11.0), tdLod(1.9, fw));
  } else if (${is(P.tankWall)}) {
    float ts = ydHash(seed, 1.0);
    c = ts < 0.62 ? vec3(0.520, 0.515, 0.490) : ts < 0.85 ? vec3(0.410, 0.415, 0.410) : vec3(0.330, 0.375, 0.350);
    // 鋼板焊道：水平每 2.4 m，垂直每 9 m 逐圈錯開
    float ring = floor(v / 2.4);
    c *= 1.0 - 0.22 * ydLine(v, 2.4, 0.06, fv) - 0.16 * ydLine(u + ring * 4.1, 9.0, 0.06, fu);
    c *= 1.0 - 0.30 * streak;
    c = mix(c, vec3(0.20, 0.10, 0.055), smoothstep(0.55, 0.9, streak * 0.5 + nA * 0.6) * 0.35 * tdLod(5.3, fw));
    c = mix(c, vec3(0.215), ydBox(v, H - 0.22, H + 1.0, fv) * 0.7);
    c *= foot;
    yRough = 0.6;
  } else if (${is(P.tankRoof)}) {
    float ts = ydHash(seed, 1.0);
    c = ts < 0.62 ? vec3(0.470, 0.465, 0.440) : ts < 0.85 ? vec3(0.370, 0.375, 0.370) : vec3(0.300, 0.340, 0.320);
    c *= 0.80 + 0.36 * mix(0.5, tdNoise(p.xz / 2.6 + seed * 21.0), tdLod(2.6, fw));
    c *= 1.0 - 0.25 * ydLine(v, 2.6, 0.06, fv);
    yRough = 0.66;
  } else if (${is(P.boxSide)} || ${is(P.boxEnd)}) {
    float tier = floor(v / ${CONTAINER.h.toFixed(2)}), y = fract(v / ${CONTAINER.h.toFixed(2)}) * ${CONTAINER.h.toFixed(2)};
    float cs = ydHash(seed, tier + 20.0);
    c = ydBoxColor(cs) * (0.82 + 0.36 * ydHash(seed, tier + 40.0));
    float end = ${is(P.boxEnd)} ? 1.0 : 0.0;
    float rib = mix(ydLine(u, 0.28, 0.12, fu), ydLine(u - L * 0.5, 0.52, 0.05, fu), end);
    c *= 1.0 - 0.34 * rib;
    // 櫃門中縫、上下梁與角柱
    c *= 1.0 - 0.6 * end * ydBox(abs(u - L * 0.5), -0.1, 0.03, fu);
    float frame = 1.0 - ydBox(y, 0.14, 2.45, fv) * ydBox(u, 0.12, L - 0.12, fu);
    c = mix(c, c * 0.62, frame);
    c = mix(c, vec3(0.012), 1.0 - ydBox(y, 0.035, 2.56, fv));
    c = mix(c, vec3(0.16, 0.075, 0.045), smoothstep(0.6, 0.92, nB * 0.6 + nA * 0.4) * 0.35 * tdLod(0.8, fw));
    yRough = 0.7;
    c *= 0.80 + 0.20 * smoothstep(0.0, 2.6, v);
  } else if (${is(P.boxTop)}) {
    float tier = floor(H / ${CONTAINER.h.toFixed(2)} + 0.5) - 1.0;
    c = ydBoxColor(ydHash(seed, tier + 20.0)) * (0.82 + 0.36 * ydHash(seed, tier + 40.0));
    c = mix(c, vec3(0.22, 0.21, 0.20), 0.16) * (1.0 - 0.22 * ydLine(u, 0.42, 0.14, fu));
    c = mix(c, vec3(0.15, 0.075, 0.045), smoothstep(0.55, 0.9, tdNoise(p.xz / 1.7 + seed * 9.0)) * 0.45 * tdLod(1.7, fw));
    yRough = 0.75;
  } else if (${is(P.pile)}) {
    c = seed < 0.42 ? vec3(0.034, 0.034, 0.036) : seed < 0.80 ? vec3(0.360, 0.300, 0.205) : vec3(0.235, 0.120, 0.075);
    c *= 0.74 + 0.30 * mix(0.5, tdNoise(p.xz / 0.6 + p.y), tdLod(0.6, fw)) + 0.26 * mix(0.5, tdNoise(p.xz / 4.4 + seed * 7.0), tdLod(4.4, fw));
    yRough = 1.0;
  } else if (${is(P.concrete)}) {
    c = vec3(0.290, 0.280, 0.255) * (1.0 + grime * 1.6) * foot;
  } else if (${is(P.steel)}) {
    c = vec3(0.290, 0.300, 0.305);
    yRough = 0.6;
  } else if (${is(P.gravel)}) {
    // 碎石鋪面：u、v 為沿場地長邊與短邊的距離；每 13 m 一條混凝土電纜溝蓋板，閒置處長草
    float g1 = mix(0.5, tdNoise(p.xz / 3.7), tdLod(3.7, fw)), g2 = tdNoise(p.xz / 21.0 + seed * 17.0);
    c = vec3(0.168, 0.162, 0.150) * (0.72 + 0.34 * mix(0.5, tdNoise(p.xz / 0.35), tdLod(0.35, fw)) + 0.30 * g1 + 0.24 * g2);
    float weed = smoothstep(0.60, 0.86, g2 * 0.62 + g1 * 0.38);
    c = mix(c, mix(vec3(0.105, 0.128, 0.050), vec3(0.165, 0.152, 0.078), g1), weed * 0.75);
    float trench = ydLine(v, 13.0, 0.75, fv);
    vec3 slab = vec3(0.205, 0.199, 0.184) * (1.0 - 0.35 * ydLine(u, 0.5, 0.05, fu));
    c = mix(c, slab, trench);
  } else if (${is(P.siteRoad)}) {
    // 場內道路：瀝青，每 6 m 一道接縫
    c = vec3(0.062, 0.062, 0.064) * (0.80 + 0.30 * mix(0.5, tdNoise(p.xz / 0.5), tdLod(0.5, fw)) + 0.30 * tdNoise(p.xz / 9.0));
    yRough = 0.9;
  } else if (${is(P.siteWall)}) {
    // 平台外緣：v < 0 為擋土牆，v > 0 為圍牆（每 3 m 一根壁柱、頂部壓條）
    float up = smoothstep(-0.05 - fv, 0.05 + fv, v);
    float bay = ydLine(u + 0.2, 3.0, 0.40, fu), cap = up * ydBox(v, H - 0.18, H + 0.2, fv);
    vec3 fence = (seed < 0.5 ? vec3(0.420, 0.410, 0.375) : vec3(0.350, 0.352, 0.340)) * (1.0 - 0.34 * streak) * (1.0 - 0.10 * bay);
    vec3 keep = vec3(0.235, 0.230, 0.212) * (1.0 + grime * 1.6) * (1.0 - 0.32 * ydLine(u, 9.0, 0.10, fu)) * (1.0 - 0.18 * ydLine(v, 1.8, 0.06, fv));
    // 洩水孔與下方水痕：每 3 m 一孔
    float hole = abs(fract(u / 3.0) - 0.5) * 3.0, below = fract(-v / 1.8);
    keep *= 1.0 - tdLod(3.0, fu) * tdLod(1.8, fv) * (0.75 * (1.0 - smoothstep(0.05, 0.05 + max(0.05, fu), length(vec2(hole, (below - 0.45) * 1.8)))) + 0.22 * step(0.45, below) * (1.0 - smoothstep(0.05, 0.22, hole)) * (1.0 - below));
    c = mix(keep, mix(fence, vec3(0.300, 0.295, 0.275), cap), up);
  } else if (${is(P.hallWall)}) {
    // 設備大樓：分層分間，樓上為百葉通風口與少量窗，一樓有大型捲門
    float ws = ydHash(seed, 1.0);
    vec3 body = ws < 0.4 ? vec3(0.445, 0.425, 0.375) : ws < 0.7 ? vec3(0.400, 0.405, 0.400) : ws < 0.88 ? vec3(0.330, 0.300, 0.255) : vec3(0.470, 0.470, 0.455);
    c = body * (1.0 - 0.10 * ydLine(u, 0.6, 0.03, fu) - 0.10 * ydLine(v, 0.3, 0.02, fv));
    float floors = max(1.0, floor(H / 4.6 + 0.3)), fh = H / floors, fl = floor(v / fh), y = fract(v / fh) * fh;
    float cw = L / max(1.0, floor(L / 5.2 + 0.4)), col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw;
    float lod = tdLod(cw, fu) * tdLod(fh, fv), up = step(0.5, fl) * step(fl + 0.5, floors);
    float kind = ydHash(seed + col * 0.23 + fl * 0.091, 2.0);
    float vent = up * step(kind, 0.72) * ydBox(x, -cw * 0.34, cw * 0.34, fu) * ydBox(y, fh * 0.30, fh * 0.78, fv);
    float win = up * step(0.80, kind) * ydBox(x, -cw * 0.24, cw * 0.24, fu) * ydBox(y, fh * 0.34, fh * 0.70, fv);
    float gate = step(fl, 0.5) * step(6.0, L) * step(0.62, ydHash(seed + col * 0.41, 3.0)) * ydBox(x, -1.9, 1.9, fu) * ydBox(v, -9.0, min(3.9, H * 0.6), fv);
    // 看不清分間時改為平均濃度
    vent = mix(up * 0.72 * 0.33, vent, lod);
    win = mix(up * 0.2 * 0.17, win, lod);
    c *= 1.0 - 0.16 * ydLine(u + cw * 0.5, cw, 0.35, fu) * lod - 0.12 * ydBox(y, -0.1, 0.22, fv) * step(0.5, fl) * lod;
    c = mix(c, vec3(0.170, 0.175, 0.170) * (1.0 - 0.45 * ydLine(v, 0.16, 0.06, fv)), vent);
    c = mix(c, vec3(0.040, 0.050, 0.058), win);
    c = mix(c, vec3(0.260, 0.275, 0.285) * (1.0 - 0.28 * ydLine(v, 0.3, 0.06, fv)), gate);
    c *= (1.0 - 0.30 * streak) * foot;
    yRough = mix(0.88, 0.25, win);
    vec2 q = vec2(x, v - min(3.9, H * 0.6) - 0.6);
    float lamp = step(fl, 1.5) * step(6.0, L) * step(0.62, ydHash(seed + col * 0.41, 3.0));
    yGlow = vec3(0.95, 0.93, 0.82) * lamp * (c * 1.7 * exp(-(q.x * q.x * 0.16 + q.y * q.y * (q.y > 0.0 ? 1.6 : 0.10))) + 1.8 * (1.0 - smoothstep(0.10, 0.10 + max(0.12, fv), length(q))));
    yGlow += vec3(0.85, 0.92, 1.0) * win * step(0.6, ydHash(seed + col * 0.37 + fl * 0.113, 5.0)) * 0.5;
  } else if (${is(P.insulator)}) {
    // 礙子：褐色釉瓷或灰色複合材質，沿長度有一圈圈傘裙
    c = mix(vec3(0.108, 0.060, 0.044), vec3(0.300, 0.310, 0.318), step(0.5, seed)) * (1.0 - 0.45 * ydLine(v, 0.22, 0.09, fv));
    yRough = 0.32;
  } else if (${is(P.oilTank)}) {
    c = mix(vec3(0.235, 0.265, 0.250), vec3(0.330, 0.335, 0.325), step(0.5, seed)) * (1.0 - 0.18 * ydLine(u, 0.95, 0.08, fu)) * (1.0 - 0.22 * streak) * foot;
    yRough = 0.55;
  } else if (${is(P.radiator)}) {
    c = mix(vec3(0.205, 0.232, 0.220), vec3(0.290, 0.296, 0.288), step(0.5, seed)) * (1.0 - 0.62 * ydLine(u, 0.16, 0.07, fu));
    yRough = 0.6;
  } else if (${is(P.cladding)}) {
    // 發電廠的浪板外牆：底部混凝土踢腳、上方色帶、一道百葉或採光帶；立柱每 7 m、橫樑每 6.4 m 隱約可見
    float ws = ydHash(seed, 1.0), as = ydHash(seed, 2.0);
    vec3 body = ws < 0.35 ? vec3(0.470, 0.475, 0.465) : ws < 0.62 ? vec3(0.500, 0.475, 0.410) : ws < 0.84 ? vec3(0.370, 0.420, 0.445) : vec3(0.400, 0.445, 0.400);
    vec3 accent = as < 0.45 ? vec3(0.060, 0.155, 0.300) : as < 0.75 ? vec3(0.070, 0.220, 0.180) : vec3(0.330, 0.150, 0.065);
    c = body * (0.94 + 0.10 * ydHash(seed + floor(u / 7.0) * 0.13, floor(v / 6.4) + 3.0) * tdLod(7.0, fu) * tdLod(6.4, fv));
    c = mix(c, accent, ydBox(v, H * 0.86, H * 0.93, fv) + ydBox(v, H * 0.80, H * 0.815, fv));
    c *= 1.0 - 0.13 * ydLine(u, 0.45, 0.13, fu) - 0.10 * ydLine(u, 7.0, 0.16, fu) - 0.16 * ydLine(v, 6.4, 0.10, fv);
    float low = step(0.0, ydHash(seed, 3.0) - 0.35), bandA = H * mix(0.52, 0.30, low), bandB = bandA + min(3.2, H * 0.10);
    float strip = step(11.0, H) * ydBox(v, bandA, bandB, fv);
    float cell = floor(u / 3.5), slats = strip * mix(0.92, ydBox(fract(u / 3.5) * 3.5, 0.14, 3.36, fu), tdLod(3.5, fu));
    float glass = step(0.55, ydHash(seed, 4.0));
    c = mix(c, mix(vec3(0.150, 0.155, 0.150) * (1.0 - 0.4 * ydLine(v, 0.3, 0.1, fv)), vec3(0.060, 0.072, 0.078), glass), slats);
    yRough = mix(0.62, 0.28, slats * glass);
    c = mix(c, vec3(0.255, 0.248, 0.228) * (1.0 + grime), ydBox(v, -9.0, 1.4, fv));
    // 大型捲門與門上壁燈
    float bay = floor(u / 14.0), x = (fract(u / 14.0) - 0.5) * 14.0, has = step(0.52, ydHash(seed + bay * 0.29, 5.0)) * step(14.0, L);
    float gate = has * ydBox(x, -2.6, 2.6, fu) * ydBox(v, -9.0, 5.4, fv);
    c = mix(c, vec3(0.225, 0.245, 0.260) * (1.0 - 0.28 * ydLine(v, 0.35, 0.07, fv)), gate);
    c *= (1.0 - 0.26 * streak) * mix(0.80, 1.0, smoothstep(0.0, 4.0, v));
    c = mix(c, vec3(0.190, 0.100, 0.060), smoothstep(0.66, 0.92, streak * 0.45 + nA * 0.6) * 0.32 * tdLod(5.3, fw));
    vec2 q = vec2(x, v - 6.3);
    yGlow = vec3(1.0, 0.84, 0.58) * has * (c * 1.8 * exp(-(q.x * q.x * 0.05 + q.y * q.y * (q.y > 0.0 ? 0.9 : 0.05))) + 2.0 * (1.0 - smoothstep(0.16, 0.16 + max(0.12, fv), length(q))));
    yGlow += vec3(0.95, 0.95, 0.85) * slats * mix(0.16, 0.55, glass) * mix(0.55, step(0.40, ydHash(seed + cell * 0.17, 6.0)), tdLod(3.5, fu)) * 0.55;
  } else if (${is(P.frame)}) {
    // 露天鋼構：深色內部、立柱、樓板、斜撐與管線；夜間每格有照明
    float cw = L / max(1.0, floor(L / 5.5 + 0.4)), fh = 3.4, col = floor(u / cw), fl = floor(v / fh);
    float x = fract(u / cw) * cw, y = fract(v / fh) * fh, lod = tdLod(cw, fu) * tdLod(fh, fv);
    float hk = ydHash(seed + col * 0.31, fl + 7.0);
    vec3 deep = vec3(0.050, 0.052, 0.054) * (0.7 + 0.8 * hk);
    vec3 plate = hk > 0.72 ? vec3(0.300, 0.305, 0.300) : hk > 0.60 ? vec3(0.210, 0.150, 0.105) : deep;
    c = mix(vec3(0.115), plate, lod);
    // 管線與爐體：不同直徑的橫管
    float pipe = lod * step(hk, 0.45) * ydBox(y, 1.1 + hk, 1.55 + hk * 1.8, fv);
    c = mix(c, hk < 0.22 ? vec3(0.330, 0.335, 0.340) : vec3(0.255, 0.235, 0.205), pipe);
    float brace = lod * step(0.45, hk) * step(hk, 0.72) * (1.0 - smoothstep(0.10, 0.10 + max(fu, fv), abs(y / fh * cw - x) * fh / length(vec2(cw, fh))));
    float steel = max(max(ydLine(u, cw, 0.42, fu), ydLine(v, fh, 0.34, fv)), brace);
    c = mix(c, vec3(0.235, 0.262, 0.270) * (1.0 - 0.2 * streak), steel);
    yRough = 0.75;
    vec2 q = vec2(x - cw * 0.5, y - fh + 0.75);
    float on = step(0.34, ydHash(seed + col * 0.47, fl + 11.0));
    vec3 lc = ydHash(seed + col, fl) < 0.55 ? vec3(1.0, 0.74, 0.42) : vec3(0.96, 0.95, 0.86);
    yGlow = lc * on * mix(vec3(0.07), vec3(2.7 * (1.0 - smoothstep(0.12, 0.12 + max(0.10, fv), length(q)))) + c * 1.6 * exp(-dot(q, q) * 0.45), lod);
  } else if (${is(P.stack)} || ${is(P.stackBand)} || ${is(P.stackColor)} || ${is(P.stackGiraffe)}) {
    // 混凝土煙囪：滑模施工的水平接縫、垂直雨痕、頂端煙垢；彩繪沿高度變化
    float t = clamp(v / H, 0.0, 1.0);
    c = vec3(0.390, 0.380, 0.355);
    if (${is(P.stackBand)}) {
      // 上半部紅白相間（航空障礙物標誌的常見畫法）
      float k = floor((t - 0.52) / 0.0686);
      vec3 paint = mod(k, 2.0) < 0.5 ? vec3(0.420, 0.060, 0.042) : vec3(0.600, 0.590, 0.565);
      c = mix(c, paint, smoothstep(0.52 - fv / H, 0.52 + fv / H, t));
    } else if (${is(P.stackColor)}) {
      // 每支底色不同，由下而上三段漸層色帶
      float pick = ydHash(seed, 1.0);
      vec3 tone = pick < 0.25 ? vec3(0.080, 0.230, 0.420) : pick < 0.5 ? vec3(0.090, 0.330, 0.240) : pick < 0.75 ? vec3(0.520, 0.270, 0.060) : vec3(0.420, 0.110, 0.150);
      vec3 white = vec3(0.600, 0.595, 0.570);
      float wave = t + 0.012 * sin(u / L * 6.2832 * 2.0 + pick * 6.0);
      c = mix(white, tone, smoothstep(0.30, 0.302, wave) * (1.0 - smoothstep(0.52, 0.522, wave)));
      c = mix(c, mix(tone, white, 0.45), smoothstep(0.545, 0.547, wave) * (1.0 - smoothstep(0.66, 0.662, wave)));
      c = mix(c, mix(tone, white, 0.72), smoothstep(0.685, 0.687, wave) * (1.0 - smoothstep(0.76, 0.762, wave)));
      c = mix(c, tone, step(0.90, wave));
    } else if (${is(P.stackGiraffe)}) {
      // 長頸鹿斑紋：黃底、褐色多邊形斑塊
      vec2 g = vec2(u / L * 7.0, v / 5.2), gi = floor(g), gf = fract(g);
      float d1 = 9.0, d2 = 9.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 o = vec2(float(i), float(j)), id = vec2(mod(gi.x + o.x + 7.0, 7.0), gi.y + o.y);
        vec2 q = o + 0.5 + 0.34 * vec2(ydHash(id.x * 0.17, id.y) * 2.0 - 1.0, ydHash(id.y * 0.23, id.x + 5.0) * 2.0 - 1.0) - gf;
        float d = dot(q, q);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      float patchA = smoothstep(0.10, 0.10 + max(0.02, fv / 5.2), sqrt(d2) - sqrt(d1));
      c = mix(vec3(0.560, 0.390, 0.130), vec3(0.235, 0.105, 0.035), mix(0.62, patchA, tdLod(5.2, fv)));
    }
    c *= 1.0 - 0.10 * ydLine(v, 2.5, 0.06, fv) - 0.05 * ydLine(v, 12.5, 0.20, fv);
    float wash = tdNoise(vec2(u / 1.4 + seed * 53.0, v / 34.0));
    c *= 1.0 - 0.20 * smoothstep(0.45, 0.85, wash) * tdLod(1.4, fu);
    c *= 1.0 - 0.62 * smoothstep(0.955, 1.0, t) - 0.22 * smoothstep(0.86, 1.0, t) * mix(0.5, wash, tdLod(1.4, fu));
    c *= 0.86 + 0.14 * smoothstep(0.0, 8.0, v);
  } else if (${is(P.steelStack)}) {
    // 鋼煙囪與內筒：鍍鋅或塗灰，每 6 m 一圈法蘭，頂端燻黑
    float t = clamp(v / H, 0.0, 1.0);
    c = (ydHash(seed, 1.0) < 0.6 ? vec3(0.420, 0.428, 0.432) : vec3(0.500, 0.490, 0.455)) * (1.0 - 0.22 * ydLine(v, 6.0, 0.16, fv) - 0.18 * streak);
    c *= 1.0 - 0.60 * smoothstep(0.94, 0.985, t);
    yRough = 0.5;
  } else if (${is(P.domeShell)}) {
    // 圓頂煤倉：經緯向板縫、每格略有色差、下緣積塵
    float n = 48.0, a = u / L * n, ring = v / 2.6;
    c = vec3(0.440, 0.455, 0.450) * (0.92 + 0.14 * ydHash(seed + floor(a) * 0.071, floor(ring)) * tdLod(L / n, fu) * tdLod(2.6, fv));
    c *= 1.0 - 0.20 * ydLine(a, 1.0, 0.07, fwidth(a)) - 0.20 * ydLine(v, 2.6, 0.10, fv) - 0.14 * ydLine(a, 4.0, 0.16, fwidth(a));
    float dust = tdNoise(vec2(u / 3.0, v / 9.0) + seed * 7.0);
    c *= 1.0 - 0.34 * smoothstep(0.40, 0.90, dust * 0.7 + (1.0 - v / H) * 0.35) * tdLod(3.0, fu);
    yRough = 0.55;
  } else if (${is(P.containment)}) {
    c = vec3(0.500, 0.490, 0.455) * (1.0 - 0.09 * ydLine(v, 3.0, 0.07, fv) - 0.06 * ydLine(u, 6.0, 0.07, fu));
    c *= 1.0 - 0.22 * streak;
    c *= 0.88 + 0.12 * smoothstep(0.0, 8.0, v);
  } else if (${is(P.reactorWall)}) {
    // 反應器廠房：淺色混凝土分塊，近頂一道藍色帶，少量百葉
    c = vec3(0.485, 0.475, 0.440) * (1.0 - 0.12 * ydLine(u, 6.0, 0.10, fu) - 0.12 * ydLine(v, 4.5, 0.10, fv)) * (1.0 - 0.24 * streak) * foot;
    c = mix(c, vec3(0.100, 0.210, 0.330), ydBox(v, H * 0.90, H * 0.945, fv));
    float cell = ydHash(seed + floor(u / 6.0) * 0.19, floor(v / 4.5) + 2.0);
    float vent = step(0.90, cell) * step(2.0, v) * ydBox(fract(u / 6.0) * 6.0, 1.6, 4.4, fu) * ydBox(fract(v / 4.5) * 4.5, 1.4, 3.2, fv) * tdLod(4.5, fv);
    c = mix(c, vec3(0.120, 0.125, 0.125), vent);
    yGlow = vec3(1.0, 0.88, 0.66) * c * 0.9 * exp(-v * 0.16) * ydBox(fract(u / 18.0) * 18.0, 4.0, 14.0, 6.0);
  } else if (${is(P.gallery)}) {
    // 輸煤廊道：浪板與一排小窗
    c = (ydHash(seed, 1.0) < 0.5 ? vec3(0.330, 0.360, 0.365) : vec3(0.395, 0.385, 0.345)) * (1.0 - 0.14 * ydLine(u, 0.4, 0.12, fu)) * (1.0 - 0.26 * streak);
    float win = ydBox(v, H * 0.48, H * 0.74, fv) * mix(0.42, ydBox(fract(u / 4.0) * 4.0, 1.1, 2.8, fu), tdLod(4.0, fu));
    c = mix(c, vec3(0.050, 0.058, 0.062), win);
    c *= 1.0 - 0.12 * ydLine(u, 8.0, 0.22, fu);
    yGlow = vec3(1.0, 0.86, 0.60) * win * 0.8;
  } else if (${is(P.duct)}) {
    // 煙道與集灰斗：鋼板加勁肋、局部鏽蝕
    c = vec3(0.265, 0.272, 0.268) * (1.0 - 0.34 * ydLine(u, 1.6, 0.16, fu) - 0.22 * ydLine(v, 1.6, 0.14, fv));
    c = mix(c, vec3(0.190, 0.100, 0.058), smoothstep(0.55, 0.88, nA * 0.65 + streak * 0.35) * 0.55 * tdLod(5.3, fw));
    yRough = 0.7;
  } else if (${is(P.paving)}) {
    // 廠區地面：混凝土鋪面與瀝青補丁，靠邊與閒置處為草地
    float g1 = tdNoise(p.xz / 27.0 + seed * 13.0), g2 = mix(0.5, tdNoise(p.xz / 5.5 + seed * 3.0), tdLod(5.5, fw)), g3 = mix(0.5, tdNoise(p.xz / 0.7), tdLod(0.7, fw));
    vec3 slab = vec3(0.215, 0.208, 0.190) * (0.80 + 0.20 * g3 + 0.24 * g2) * (1.0 - 0.22 * ydLine(u, 6.0, 0.07, fu) - 0.22 * ydLine(v, 6.0, 0.07, fv));
    slab *= 1.0 - 0.30 * smoothstep(0.62, 0.90, g2 * 0.7 + g3 * 0.3);
    vec3 grass = mix(vec3(0.062, 0.092, 0.034), vec3(0.120, 0.122, 0.056), g2) * (0.80 + 0.40 * g3);
    c = mix(slab, grass, smoothstep(0.50, 0.56, g1 * 0.82 + g2 * 0.18));
  } else if (${is(P.schoolFront)} || ${is(P.schoolWall)} || ${is(P.schoolEnd)}) {
    // 校舍：走廊側有欄杆牆與開口，教室側為成排鋁窗，山牆只有少量開窗；每層樓板一道線腳，外牆有色帶
    vec3 body = ydSchool(ydHash(seed, 1.0)), accent = ydAccent(ydHash(seed, 2.0));
    float floors = max(1.0, floor((H - 0.9) / 3.0 + 0.25)), fh = (H - 0.9) / floors, fl = floor(v / fh), y = fract(v / fh) * fh;
    float cw = L / max(1.0, floor(L / 4.2 + 0.3)), col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw;
    // 樓層與開間各自淡出：開間看不清時仍看得到一層一層的橫帶
    float inWall = step(0.0, v) * step(fl + 0.5, floors), lh = tdLod(cw, fu), lv = tdLod(fh, fv), lod = lh * lv;
    c = body * (1.0 - 0.30 * streak);
    float band = inWall * ydBox(y, 0.12, 0.92, fv);
    float glass = 0.0, lit = step(0.72, ydHash(seed + col * 0.37 + fl * 0.113, 5.0));
    if (${is(P.schoolFront)}) {
      // 開放走廊：後方教室的門窗在陰影裡
      float gap = inWall * mix(0.50, ydBox(y, 1.02, fh - 0.42, fv), lv) * mix(0.90, ydBox(abs(x), -1.0, cw * 0.5 - 0.20, fu), lh);
      float back = ydBox(fract(u / 1.4) * 1.4, 0.12, 1.28, fu);
      vec3 deep = mix(body * 0.20, vec3(0.040, 0.048, 0.052), mix(0.7, back, tdLod(1.4, fu)));
      c = mix(c, accent * 0.92, band * step(0.25, ydHash(seed, 4.0)) * 0.85);
      c = mix(c, deep, gap);
      yGlow = vec3(0.95, 0.97, 0.90) * gap * mix(0.10, lit * 0.34, lod) * step(0.4, ydHash(seed, 6.0));
    } else if (${is(P.schoolWall)}) {
      glass = inWall * mix(0.46, ydBox(y, 0.98, fh - 0.62, fv), lv) * mix(0.88, ydBox(abs(x), -1.0, cw * 0.5 - 0.26, fu), lh);
      c = mix(c, accent, band * step(0.55, ydHash(seed, 4.0)) * 0.7);
      vec3 pane = mix(vec3(0.050, 0.062, 0.068), vec3(0.230, 0.235, 0.220), step(0.74, ydHash(seed + col * 0.23 + fl * 0.071, 7.0)) * lod);
      c = mix(c, pane, glass);
      c = mix(c, vec3(0.340, 0.345, 0.340), glass * ydLine(u, cw / 4.0, 0.07, fu) * lod);
      // 窗上遮陽板的陰影
      c *= 1.0 - 0.45 * inWall * lod * ydBox(y, fh - 0.80, fh - 0.58, fv);
      yGlow = vec3(0.95, 0.97, 0.90) * mix(glass * 0.10, glass * lit * 0.42, lod) * step(0.5, ydHash(seed, 6.0));
    } else {
      glass = inWall * step(0.5, ydHash(seed, 8.0)) * ydBox(abs(u - L * 0.5), -1.0, 0.55, fu) * ydBox(y, 1.0, fh - 0.8, fv);
      c = mix(c, accent, step(ydHash(seed, 9.0), 0.55) * ydBox(abs(u - L * 0.5), -1.0, min(1.1, L * 0.18), fu) * 0.85);
      c = mix(c, vec3(0.050, 0.062, 0.068), glass);
    }
    c *= 1.0 - 0.22 * inWall * step(0.5, fl) * ydBox(y, -0.1, 0.14, fv) * lod;
    yRough = mix(0.88, 0.22, glass);
    c *= foot;
  } else if (${is(P.officeWall)}) {
    // 醫院、辦公樓：帶狀窗、方窗或玻璃帷幕三種；一樓為大面玻璃與石材
    float style = ydHash(seed, 1.0), ts = ydHash(seed, 2.0);
    vec3 tile = ts < 0.32 ? vec3(0.500, 0.490, 0.460) : ts < 0.54 ? vec3(0.430, 0.390, 0.330) : ts < 0.74 ? vec3(0.350, 0.355, 0.355) : ts < 0.90 ? vec3(0.330, 0.235, 0.185) : vec3(0.265, 0.280, 0.300);
    float floors = max(1.0, floor((H - 0.9) / 3.3 + 0.25)), fh = (H - 0.9) / floors, fl = floor(v / fh), y = fract(v / fh) * fh;
    float bay = style < 0.62 ? 3.6 : 1.5, cw = L / max(1.0, floor(L / bay + 0.3)), col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw;
    float inWall = step(0.0, v) * step(fl + 0.5, floors), lh = tdLod(cw, fu), lv = tdLod(fh, fv), lod = lh * lv, low = step(fl, 0.5);
    c = tile * (style < 0.62 ? 1.0 : 0.72) * (1.0 - 0.26 * streak) * (1.0 - 0.08 * ydLine(v, 0.6, 0.04, fv));
    // 帶狀窗與帷幕牆的橫向樓層線較粗，開間看不清時仍保留
    vec2 row = style < 0.36 ? vec2(0.95, fh - 0.75) : style < 0.62 ? vec2(0.90, fh - 0.80) : vec2(0.85, fh - 0.08);
    float hx = style < 0.36 ? cw * 0.5 - 0.10 : style < 0.62 ? min(1.05, cw * 0.4) : cw * 0.5 - 0.05;
    float win = inWall * mix((row.y - row.x) / fh, ydBox(y, row.x, row.y, fv), lv) * mix(hx * 2.0 / cw, ydBox(abs(x), -1.0, hx, fu), lh);
    // 帷幕牆：樓板處為不透明玻璃，每四片一道較粗的直櫺
    float pier = ydLine(u, cw * 4.0, 0.42, fu);
    win *= 1.0 - step(0.62, style) * pier * 0.85;
    float shop = inWall * low * mix(0.62, ydBox(y, 0.35, fh - 0.70, fv) * ydBox(abs(x), -1.0, cw * 0.5 - 0.16, fu), lod);
    win = mix(win, shop, low * step(8.0, L));
    float r = ydHash(seed + col * 0.23 + fl * 0.071, 7.0);
    vec3 pane = style < 0.62 ? vec3(0.045, 0.056, 0.064) : mix(vec3(0.050, 0.082, 0.098), vec3(0.075, 0.108, 0.118), ts);
    pane = mix(pane, vec3(0.240, 0.240, 0.225), step(0.80, r) * step(style, 0.62) * lod * 0.8);
    c = mix(c, pane, win);
    c = mix(c, tile * 1.12, inWall * step(0.5, fl) * step(style, 0.62) * ydBox(y, 0.0, 0.18, fv) * lod * 0.7);
    yRough = mix(0.80, 0.14, win);
    // 開燈以房間為單位（帷幕牆約三片玻璃一間），每間亮度與色溫不同
    float room = style < 0.62 ? col : floor(col / 3.0), rr = ydHash(seed + room * 0.37 + fl * 0.113, 5.0), lit = step(0.64, rr) * (0.35 + 1.6 * (rr - 0.64));
    yGlow = (ydHash(seed + room * 0.19 + fl * 0.07, 6.0) < 0.5 ? vec3(1.0, 0.80, 0.52) : vec3(0.95, 0.96, 0.92)) * mix(win * 0.16, win * lit * 0.62, lod);
    c *= mix(foot, 1.0, 0.4);
  } else if (${is(P.fabWall)}) {
    // 科技廠：金屬包板，每 3 m 一道橫縫；頂部色帶、局部百葉與低樓層帶狀窗
    float ws = ydHash(seed, 1.0);
    vec3 body = ws < 0.45 ? vec3(0.560, 0.565, 0.560) : ws < 0.72 ? vec3(0.440, 0.455, 0.465) : ws < 0.88 ? vec3(0.530, 0.505, 0.450) : vec3(0.330, 0.350, 0.370);
    float cell = ydHash(seed + floor(u / 6.0) * 0.13, floor(v / 3.0) + 3.0);
    c = body * (0.95 + 0.07 * cell * tdLod(3.0, fv) * tdLod(6.0, fu)) * (1.0 - 0.30 * ydLine(v, 3.0, 0.09, fv) - 0.24 * ydLine(u, 6.0, 0.08, fu));
    c = mix(c, ydAccent(ydHash(seed, 2.0)) * 1.1, step(0.35, ydHash(seed, 3.0)) * ydBox(v, H - 3.0, H - 1.7, fv));
    float part = ydHash(seed + floor(u / 18.0) * 0.17, 4.0);
    float slats = step(0.62, part) * ydBox(v, H * 0.52, H * 0.78, fv) * ydBox(fract(u / 18.0) * 18.0, 1.5, 16.5, fu);
    slats = mix(0.09 * step(0.0, v), slats, tdLod(18.0, fu));
    c = mix(c, vec3(0.190, 0.200, 0.205) * (1.0 - 0.4 * ydLine(v, 0.35, 0.12, fv)), slats);
    float rows = step(part, 0.40) * step(v, H * 0.50) * step(3.0, v) * ydBox(fract(v / 4.4) * 4.4, 1.5, 3.1, fv);
    float win = mix(0.12 * step(v, H * 0.5), rows * mix(0.9, ydBox(fract(u / 1.8) * 1.8, 0.05, 1.75, fu), tdLod(1.8, fu)), tdLod(4.4, fv));
    c = mix(c, vec3(0.042, 0.054, 0.062), win);
    float x = (fract(u / 9.0) - 0.5) * 9.0, dock = step(0.60, ydHash(seed + floor(u / 9.0) * 0.29, 5.0)) * step(20.0, L);
    c = mix(c, vec3(0.300, 0.310, 0.315) * (1.0 - 0.28 * ydLine(v, 0.35, 0.07, fv)), dock * ydBox(abs(x), -1.0, 2.0, fu) * ydBox(v, -9.0, 4.0, fv));
    c *= (1.0 - 0.05 * streak) * mix(0.86, 1.0, smoothstep(0.0, 3.0, v));
    yRough = mix(0.48, 0.16, win);
    yGlow = vec3(0.90, 0.95, 1.0) * win * mix(0.4, step(0.30, ydHash(seed + floor(u / 5.4) * 0.19, floor(v / 4.4))), tdLod(5.4, fu)) * 0.6;
    yGlow += vec3(0.95, 0.93, 0.82) * dock * c * 1.6 * exp(-(x * x * 0.10 + (v - 4.6) * (v - 4.6) * (v > 4.6 ? 1.2 : 0.10)));
  } else if (${is(P.retailWall)}) {
    // 賣場：少窗的包板外牆、頂部招牌色帶、一樓玻璃入口與騎樓
    float ws = ydHash(seed, 1.0);
    vec3 body = ws < 0.40 ? vec3(0.540, 0.530, 0.500) : ws < 0.65 ? vec3(0.420, 0.425, 0.425) : ws < 0.85 ? vec3(0.500, 0.440, 0.340) : vec3(0.360, 0.185, 0.130);
    c = body * (1.0 - 0.12 * ydLine(u, 4.0, 0.06, fu) - 0.12 * ydLine(v, 2.4, 0.06, fv)) * (1.0 - 0.24 * streak);
    vec3 sign = ydAccent(ydHash(seed, 2.0)) * 1.35;
    float span = floor(u / 16.0), sx = (fract(u / 16.0) - 0.5) * 16.0;
    float board = step(0.35, ydHash(seed + span * 0.31, 3.0)) * step(12.0, L) * ydBox(abs(sx), -1.0, 5.6, fu) * ydBox(v, H * 0.62, H * 0.62 + min(3.2, H * 0.22), fv);
    board = mix(0.10 * step(H * 0.5, v), board, tdLod(16.0, fu));
    c = mix(c, sign, board);
    float text = board * tdLod(1.6, fu) * step(0.45, tdNoise(vec2(u / 0.55 + seed * 90.0, v / 0.9))) * ydBox(abs(sx), -1.0, 4.4, fu) * ydBox(v, H * 0.62 + 0.7, H * 0.62 + min(3.2, H * 0.22) - 0.6, fv);
    c = mix(c, vec3(0.620, 0.600, 0.550), text * 0.8);
    float door = ydBox(v, -9.0, min(3.6, H * 0.4), fv) * step(0.30, ydHash(seed + floor(u / 8.0) * 0.23, 4.0)) * mix(0.85, ydBox(fract(u / 2.0) * 2.0, 0.06, 1.94, fu), tdLod(2.0, fu));
    c = mix(c, vec3(0.052, 0.062, 0.068), door);
    yRough = mix(0.72, 0.18, door);
    yGlow = sign * board * 1.4 + vec3(0.9) * text * 0.7 + vec3(1.0, 0.92, 0.76) * door * 0.55;
    c *= mix(foot, 1.0, 0.5);
  } else if (${is(P.hallPanel)}) {
    // 體育館、禮堂：壁柱分格、上方一排高窗、下方色帶
    float ws = ydHash(seed, 1.0);
    vec3 body = ws < 0.45 ? vec3(0.500, 0.480, 0.430) : ws < 0.75 ? vec3(0.420, 0.425, 0.420) : vec3(0.400, 0.280, 0.210);
    float cw = L / max(1.0, floor(L / 5.0 + 0.3)), x = (fract(u / cw) - 0.5) * cw;
    c = body * (1.0 - 0.28 * streak);
    c = mix(c, body * 1.14, mix(0.14, ydBox(abs(x), cw * 0.5 - 0.36, cw, fu), tdLod(cw, fu)));
    float win = ydBox(v, H * 0.62, H * 0.86, fv) * mix(0.72, ydBox(abs(x), -1.0, cw * 0.5 - 0.62, fu), tdLod(cw, fu));
    c = mix(c, vec3(0.050, 0.062, 0.068), win);
    c = mix(c, ydAccent(ydHash(seed, 2.0)), step(0.4, ydHash(seed, 3.0)) * ydBox(v, H * 0.50, H * 0.56, fv));
    float door = step(0.55, ydHash(seed + floor(u / cw) * 0.31, 4.0)) * ydBox(abs(x), -1.0, 1.4, fu) * ydBox(v, -9.0, 2.8, fv);
    c = mix(c, vec3(0.120, 0.135, 0.140), door);
    yRough = mix(0.85, 0.20, win);
    yGlow = vec3(1.0, 0.95, 0.80) * win * step(0.45, ydHash(seed, 5.0)) * 0.5;
    c *= foot;
  } else if (${is(P.greenhouse)}) {
    // 溫室：半透明塑膠膜、鋼管骨架，下方透出作物的綠色
    float g = mix(0.5, tdNoise(vec2(u / 2.4 + seed * 31.0, v / 1.6)), tdLod(2.4, fu));
    c = mix(vec3(0.440, 0.465, 0.450), vec3(0.330, 0.375, 0.330), g * 0.7) * (0.90 + 0.12 * ydHash(seed, 1.0));
    c *= 1.0 - 0.24 * ydLine(u, 2.5, 0.09, fu);
    c = mix(c, vec3(0.150, 0.185, 0.120), 0.22 * smoothstep(0.35, 0.8, nA) * tdLod(5.3, fw));
    yRough = 0.32;
    yGlow = vec3(0.95, 0.80, 0.55) * step(0.90, ydHash(seed, 2.0)) * 0.10;
  } else if (${is(P.deckRoof)}) {
    // 大型屋面：淺色防水層、排水分區與檢修走道
    c = mix(vec3(0.330, 0.330, 0.320), vec3(0.250, 0.255, 0.255), ydHash(seed, 12.0));
    c *= 0.86 + 0.24 * mix(0.5, tdNoise(p.xz / 3.4 + seed * 11.0), tdLod(3.4, fw)) + 0.10 * mix(0.5, tdNoise(p.xz / 17.0), tdLod(17.0, fw));
    c *= 1.0 - 0.10 * ydLine(u, 12.0, 0.25, fu) - 0.10 * ydLine(v, 12.0, 0.25, fv);
    c = mix(c, vec3(0.400, 0.395, 0.370), ydLine(u, 36.0, 1.3, fu) * 0.6);
  } else if (${is(P.helipad)}) {
    vec2 q = vec2(u - L * 0.5, v - H * 0.5);
    float r = length(q), ring = ydBox(r, 5.0, 5.5, fw), h1 = ydBox(abs(q.x), 1.1, 1.7, fw) * ydBox(abs(q.y), -1.0, 2.2, fw), h2 = ydBox(abs(q.y), -1.0, 0.3, fw) * ydBox(abs(q.x), -1.0, 1.7, fw);
    c = mix(vec3(0.090, 0.160, 0.115), vec3(0.560, 0.555, 0.520), clamp(ring + h1 + h2, 0.0, 1.0));
  } else if (${is(P.soot)}) {
    c = vec3(0.022);
    yRough = 1.0;
  } else if (${is(P.busbar)}) {
    c = vec3(0.420, 0.425, 0.430);
    yRough = 0.45;
  } else {
    c = vec3(0.5);
    yGlow = vec3(1.6, 1.5, 1.2);
  }
  if (v < -0.3 && (${[P.shedWall, P.schoolFront, P.schoolWall, P.schoolEnd, P.officeWall, P.fabWall, P.retailWall, P.hallPanel, P.greenhouse].map(is).join(' || ')})) {
    // 坡地上露出的基座：混凝土，每 6 m 一道伸縮縫
    c = vec3(0.250, 0.243, 0.224) * (1.0 - 0.30 * ydLine(u, 6.0, 0.10, fu)) * (1.0 - 0.25 * streak);
    yRough = 0.9;
    yGlow = vec3(0.0);
  }
  diffuseColor.rgb = c * (1.0 + grime);
  // 高桿燈照在設施表面的光（逐頂點預先計算）
  yGlow += diffuseColor.rgb * vYdFlood;
}
`;

export function createYardMaterial(): THREE.MeshStandardMaterial {
  // 影子只取背光面，與其他單面建物相同，避免受光牆面自己遮住自己
  const mat = new THREE.MeshStandardMaterial({ metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
  mat.name = 'HBR_Yard';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uYdNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nattribute vec2 aDim;\nattribute vec2 aFlood;\nvarying vec4 vYd;\nvarying vec3 vYdFlood;\nvarying vec2 vYdDim;\nvarying vec3 vYdWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvYd = aInfo;\nvYdDim = aDim;\nvYdFlood = vec3(1.0, 0.66, 0.36) * aFlood.x + vec3(0.95, 0.93, 0.82) * aFlood.y;\nvec4 ydAt = vec4(position, 1.0);\n#ifdef USE_INSTANCING\nydAt = instanceMatrix * ydAt;\n#endif\nvYdWorld = (modelMatrix * ydAt).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${YARD_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${YARD_ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = yRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += yGlow * uYdNight;');
  };
  return mat;
}
