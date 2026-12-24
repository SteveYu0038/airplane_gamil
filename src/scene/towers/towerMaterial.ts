import type * as THREE from 'three';
import { createBandDepthMaterial, createBandMaterial, isPart as is } from '../harbor/bandMaterial';
import { OPEN_PART, TowerPart as P } from './towerParts';

/**
 * 高塔與遊樂設施的材質：桁架桿件、欄杆、浪板、窗與車廂玻璃都由著色器依部位計算，不使用貼圖。
 * 配色為常見形式的示意，不代表個別設施；摩天輪的夜間燈光為沿輪緣變化的彩色燈條。
 */

/** 摩天輪燈光的時間（秒），由 TowersSystem 更新 */
export const rideTime = { value: 0 };

const PARS = /* glsl */ `
uniform float uRideTime;
vec3 twHue(float h) { vec3 k = clamp(abs(fract(h + vec3(0.0, 0.6667, 0.3333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); return k * k; }
// 金屬浪板與鋼構的塗裝用色
vec3 twPaint(float s) {
  return s < 0.24 ? vec3(0.440, 0.445, 0.440) : s < 0.44 ? vec3(0.090, 0.180, 0.310) : s < 0.62 ? vec3(0.350, 0.060, 0.040) : s < 0.78 ? vec3(0.420, 0.250, 0.045) : s < 0.90 ? vec3(0.060, 0.200, 0.150) : vec3(0.240, 0.110, 0.260);
}
`;

const ALBEDO = /* glsl */ `
  float foot = 0.80 + 0.20 * smoothstep(0.0, 1.6, v);
  if (${is(P.steel, P.hub)}) {
    c = vec3(0.300, 0.310, 0.310) * (0.90 + 0.14 * nB);
    bRough = 0.48;
    bMetal = 0.35;
    bGlow = c * 0.05;
  } else if (${is(P.white, P.leg)}) {
    c = vec3(0.500, 0.500, 0.480) * (0.90 + 0.12 * nB);
    bRough = 0.5;
    bGlow = ${is(P.leg)} ? c * vec3(0.55, 0.62, 1.0) * 0.35 : c * 0.06;
  } else if (${is(P.red)}) {
    c = vec3(0.420, 0.045, 0.028) * (0.90 + 0.14 * nB);
    bRough = 0.55;
  } else if (${is(P.concrete)}) {
    c = vec3(0.285, 0.280, 0.262) * (0.84 + 0.30 * nB) * (1.0 - 0.20 * smoothstep(0.5, 0.88, tdNoise(vec2(u / 0.7 + seed * 53.0, v / 4.0))) * tdLod(0.7, fu));
  } else if (${is(P.pole)}) {
    // 單管塔：鍍鋅灰、淺綠或米白，數公尺一節的法蘭接頭
    float s = tmHash(seed, 1.0);
    c = (s < 0.55 ? vec3(0.330, 0.345, 0.345) : s < 0.8 ? vec3(0.200, 0.270, 0.215) : vec3(0.420, 0.415, 0.380)) * (1.0 - 0.35 * tmLine(v, 7.5, 0.12, fv));
    bRough = 0.45;
    bMetal = 0.3;
  } else if (${is(P.antenna)}) {
    c = vec3(0.480, 0.485, 0.480) * (0.94 + 0.08 * nB);
    bRough = 0.42;
  } else if (${is(P.hut)}) {
    float s = tmHash(seed, 2.0);
    float door = tmBox(u, L * 0.5 - 0.45, L * 0.5 + 0.45, fu) * tmBox(v, -1.0, 2.05, fv);
    c = (s < 0.5 ? vec3(0.400, 0.400, 0.375) : vec3(0.270, 0.300, 0.290)) * (1.0 - 0.14 * tmLine(u, 0.32, 0.06, fu));
    c = mix(c, vec3(0.200, 0.215, 0.215), door * 0.8) * foot;
    bRough = 0.6;
  } else if (${is(P.radome)}) {
    // 天線罩：不規則多邊形板片的接縫
    vec2 q = vec2(u, v) / 1.55;
    float seam = max(tmLine(q.x + q.y * 0.5, 1.0, 0.030, fu + fv), max(tmLine(q.y, 0.87, 0.026, fv), tmLine(q.x - q.y * 0.5, 1.0, 0.030, fu + fv)));
    c = vec3(0.520, 0.525, 0.520) * (1.0 - 0.30 * seam) * (0.96 + 0.06 * nA);
    bRough = 0.55;
  } else if (${is(P.block, P.haltWall)}) {
    // 塔樓、站房：二丁掛或塗裝牆面，每層一排窗，底層為出入口
    bool halt = ${is(P.haltWall)};
    float s = tmHash(seed, 3.0), fh = 3.4, bay = L / max(1.0, floor(L / 3.4 + 0.5)), fl = floor(v / fh), y = fract(v / fh) * fh, x = (fract(u / bay) - 0.5) * bay, lh = tdLod(bay, fu), lv = tdLod(fh, fv);
    vec3 body = s < 0.35 ? vec3(0.460, 0.455, 0.430) : s < 0.6 ? vec3(0.400, 0.330, 0.235) : s < 0.8 ? vec3(0.310, 0.320, 0.325) : vec3(0.360, 0.180, 0.120);
    c = body * (1.0 - 0.18 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.7 + seed * 53.0, v / 6.0))) * tdLod(0.7, fu)) * (1.0 - 0.08 * tmLine(v, 0.24, 0.02, fv));
    float win = mix(halt ? 0.72 : 0.42, tmBox(abs(x), -1.0, bay * (halt ? 0.42 : 0.28), fu), lh) * mix(0.45, tmBox(y, halt ? 0.5 : 1.0, 2.6, fv), lv) * step(0.0, v) * step(v, H - 0.8);
    float mull = tmLine(x, 1.1, 0.07, fu);
    c = mix(c, vec3(0.045, 0.058, 0.066) + 0.10 * mull, win);
    c = mix(c, body * 1.12, tmBox(v, H - 0.45, H + 1.0, fv)) * foot;
    bRough = mix(0.82, 0.20, win);
    float on = step(0.35, tmHash(seed + floor(u / bay) * 0.37 + fl * 0.113, 5.0));
    bGlow = vec3(1.0, 0.86, 0.62) * win * (1.0 - 0.7 * mull) * (halt ? 0.55 : mix(0.2, on * 0.32, lh));
  } else if (${is(P.tank)}) {
    // 水塔：混凝土或白色塗裝，水痕自上緣往下
    float s = tmHash(seed, 6.0);
    vec3 body = s < 0.45 ? vec3(0.330, 0.325, 0.300) : s < 0.72 ? vec3(0.480, 0.480, 0.460) : s < 0.88 ? vec3(0.300, 0.400, 0.440) : vec3(0.430, 0.380, 0.280);
    float streak = smoothstep(0.42, 0.88, tdNoise(vec2(u / 0.55 + seed * 53.0, v / 5.0))) * tdLod(0.55, fu);
    c = body * (0.88 + 0.18 * nB) * (1.0 - 0.32 * streak) * (1.0 - 0.10 * tmLine(v, 1.5, 0.04, fv)) * (0.86 + 0.14 * smoothstep(0.0, 3.0, v));
    bRough = 0.78;
  } else if (${is(P.siloSteel)}) {
    c = vec3(0.380, 0.390, 0.395) * (1.0 - 0.22 * tmLine(v, 0.32, 0.12, fv)) * (1.0 - 0.18 * tmLine(v, 1.2, 0.05, fv) - 0.14 * tmLine(u, 2.6, 0.06, fu)) * (0.90 + 0.18 * nA);
    c = mix(c, vec3(0.230, 0.130, 0.075), 0.35 * smoothstep(0.62, 0.9, tdNoise(vec2(u / 0.9 + seed * 31.0, v / 3.2))));
    bRough = 0.42;
    bMetal = 0.4;
  } else if (${is(P.siloConcrete)}) {
    c = vec3(0.350, 0.345, 0.325) * (0.88 + 0.20 * nB) * (1.0 - 0.10 * tmLine(v, 1.25, 0.04, fv)) * (1.0 - 0.30 * smoothstep(0.45, 0.88, tdNoise(vec2(u / 0.8 + seed * 53.0, v / 7.0))) * tdLod(0.8, fu));
    c = mix(c, twPaint(tmHash(seed, 7.0)), 0.7 * tmBox(v, H * 0.82, H * 0.90, fv) * step(0.5, tmHash(seed, 8.0)));
  } else if (${is(P.coneRoof, P.haltRoof)}) {
    float s = tmHash(seed, 9.0);
    c = (${is(P.haltRoof)} ? mix(twPaint(s * 0.88), vec3(0.440, 0.445, 0.440), 0.35) : s < 0.5 ? vec3(0.390, 0.400, 0.400) : twPaint(s * 0.88)) * (1.0 - 0.18 * tmLine(${is(P.haltRoof)} ? u : v, 0.45, 0.10, ${is(P.haltRoof)} ? fu : fv)) * (0.90 + 0.18 * nA);
    bRough = 0.48;
    bMetal = 0.15;
  } else if (${is(P.wood)}) {
    float grain = tdNoise(vec2(u / 0.05 + seed * 9.0, v / 1.4)) * tdLod(0.05, fu);
    c = mix(vec3(0.150, 0.088, 0.048), vec3(0.270, 0.180, 0.110), 0.35 + 0.4 * nA + 0.25 * grain) * (1.0 - 0.30 * tmLine(v, 0.145, 0.016, fv));
    bRough = 0.85;
  } else if (${is(P.woodRoof)}) {
    float s = tmHash(seed, 10.0);
    c = (s < 0.5 ? vec3(0.200, 0.075, 0.045) : s < 0.8 ? vec3(0.070, 0.130, 0.095) : vec3(0.170, 0.130, 0.090)) * (1.0 - 0.30 * tmLine(v, 0.32, 0.06, fv)) * (0.86 + 0.26 * nB);
    bRough = 0.8;
  } else if (${is(P.deck)}) {
    c = vec3(0.250, 0.250, 0.238) * (0.88 + 0.22 * nB) * (1.0 - 0.16 * tmLine(u, 1.2, 0.05, fu));
    bGlow = c * vec3(1.0, 0.88, 0.70) * 0.10;
  } else if (${is(P.cabin)}) {
    // 車廂：上下為塗裝，中間一圈深色玻璃；v 由底部起算
    float t = v / H, glass = tmBox(t, 0.40, 0.84, fv / H), post = tmLine(u, L / 6.0, 0.09, fu);
    float shine = smoothstep(0.35, 0.65, tdNoise(vec2(u / 0.9 + 3.0, v / 0.7)));
    c = mix(bTint, vec3(0.500, 0.500, 0.490), tmBox(t, 0.84, 1.2, fv / H) * 0.8);
    c = mix(c, vec3(0.500, 0.500, 0.490), tmBox(t, 0.31, 0.36, fv / H));
    c = mix(c, mix(vec3(0.030, 0.040, 0.046), vec3(0.090, 0.115, 0.125), shine), glass * (1.0 - post * 0.85));
    bRough = mix(0.32, 0.08, glass);
    bGlow = vec3(1.0, 0.90, 0.72) * glass * (1.0 - post) * 0.45 + bTint * 0.10;
  } else if (${is(P.car)}) {
    c = mix(bTint, vec3(0.500, 0.480, 0.430), tmBox(v, H * 0.55, H * 0.72, fv));
    bRough = 0.28;
    bMetal = 0.1;
    bGlow = c * 0.12;
  } else if (${is(P.seat, P.rubber)}) {
    c = vec3(0.045, 0.046, 0.050);
    bRough = 0.7;
  } else if (${is(P.rail, P.support)}) {
    // 遊樂設施的鋼構：軌道與支柱同一組配色
    float s = fract(seed * 3.7 + 0.13);
    vec3 track = twPaint(0.26 + 0.70 * s);
    c = (${is(P.rail)} ? track : mix(track, vec3(0.480, 0.480, 0.465), step(0.4, fract(s * 7.0)))) * (0.92 + 0.12 * nB);
    bRough = 0.42;
    bMetal = 0.1;
    bGlow = c * vec3(1.0, 0.92, 0.80) * 0.22;
  } else if (${is(P.rim)}) {
    // 輪圈：白天為白色鋼管，夜間為沿圓周變化的燈條
    c = vec3(0.500, 0.500, 0.485) * (0.92 + 0.10 * nB);
    bRough = 0.45;
    float k = fract(uRideTime * 0.045), mode = floor(mod(uRideTime / 14.0, 3.0));
    float wave = 0.55 + 0.45 * sin(6.2832 * (seed * 6.0 - uRideTime * 0.35));
    vec3 hue = mode < 0.5 ? twHue(seed - k) : mode < 1.5 ? mix(vec3(0.20, 0.45, 1.0), vec3(1.0, 0.95, 0.90), wave) : mix(twHue(k), vec3(1.0), 0.25) * (0.35 + 0.65 * wave);
    bGlow = mix(vec3(dot(hue, vec3(0.3, 0.6, 0.1))), hue, 1.15) * 0.95;
  } else if (${is(P.copper)}) {
    // 直向鋁管立面，深淺交錯
    float id = floor(u / 0.36), tone = mix(0.5, tmHash(id * 0.13 + seed, 11.0), tdLod(0.36, fu));
    c = mix(vec3(0.260, 0.090, 0.045), vec3(0.400, 0.170, 0.085), tone) * (1.0 - 0.35 * tmLine(u, 0.36, 0.08, fu)) * (1.0 - 0.12 * tmLine(v, 4.2, 0.10, fv));
    bRough = 0.45;
    bMetal = 0.25;
    bGlow = c * 0.35 * smoothstep(0.0, 8.0, v);
  } else if (${is(P.soot)}) {
    c = vec3(0.030);
  } else if (part < 39.5) {
    c = vec3(0.420, 0.060, 0.040);
    bGlow = vec3(1.0, 0.08, 0.04) * 3.0;
  } else {
    // 鏤空的部位：a 為覆蓋率
    if (${is(P.lattice, P.latticeRed, P.latticeWhite)}) {
      // 桁架面板：u 為 −1～1、v 為 0～1；兩支主材、上下橫材與交叉斜材，粗細依段寬換算
      float hx = L * 0.5, leg = clamp(L * 0.045, 0.10, 0.24), bar = leg * 0.55;
      float ax = fu * hx, ay = fv * H, x = u * hx, y = v * H, dl = length(vec2(L, H));
      float d1 = abs(x - (v * 2.0 - 1.0) * hx) * H / dl, d2 = abs(x + (v * 2.0 - 1.0) * hx) * H / dl, fd = (ax * H + ay * L) / dl;
      a = max(clamp((leg - (hx - abs(x))) / max(ax, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, leg / ax), clamp((bar - y) / ay + 0.5, 0.0, 1.0) * min(1.0, bar / ay));
      a = max(a, max(clamp((bar * 0.5 - d1) / fd + 0.5, 0.0, 1.0), clamp((bar * 0.5 - d2) / fd + 0.5, 0.0, 1.0)) * min(1.0, bar / fd));
      // 看不清楚桿件時改為平均覆蓋率，略為加深才不會消失
      float far = smoothstep(0.10, 0.34, max(ax, ay) / max(L, 0.4));
      a = mix(a, 0.40, far);
      c = ${is(P.latticeRed)} ? vec3(0.420, 0.040, 0.025) : ${is(P.latticeWhite)} ? vec3(0.500, 0.500, 0.480) : vec3(0.330, 0.340, 0.340);
      c *= 0.88 + 0.18 * nB;
      bRough = 0.55;
      bMetal = ${is(P.lattice)} ? 0.35 : 0.05;
    } else if (${is(P.truss)}) {
      // 摩天輪兩圈之間的斜桿
      float t = fract(u / L + 0.5) - 0.5, dl = length(vec2(L * 0.5, H)), d1 = abs(abs(t) * 2.0 * H - v) * L * 0.5 / dl, fd = (fu * H + fv * L * 0.5) / dl;
      a = clamp((0.075 - d1) / fd + 0.5, 0.0, 1.0) * min(1.0, 0.15 / fd);
      a = max(a, tmLine(u, L, 0.12, fu));
      a = mix(a, 0.13, smoothstep(0.25, 0.9, max(fu, fv)));
      c = vec3(0.500, 0.500, 0.485);
      bGlow = twHue(seed + p.y * 0.004 + uRideTime * 0.02) * 0.35;
    } else if (${is(P.handrail)}) {
      a = max(tmLine(u, 1.2, 0.05, fu), max(tmBox(v, H - 0.06, H, fv), max(tmBox(v, H * 0.5 - 0.02, H * 0.5 + 0.02, fv), tmBox(v, 0.0, 0.10, fv))));
      a = max(a, 0.6 * tmLine(u, 0.15, 0.015, fu));
      c = vec3(0.380, 0.385, 0.380);
      bGlow = c * 0.08;
    } else if (${is(P.ladder)}) {
      a = max(tmLine(v, 0.30, 0.035, fv), 1.0 - tmBox(u, 0.05, L - 0.05, fu));
      c = vec3(0.330, 0.340, 0.340);
    } else {
      // 鐵絲網圍籬
      float d1 = (u + v) * 0.7071, d2 = (u - v) * 0.7071, fd = 0.7071 * (fu + fv);
      a = 1.0 - (1.0 - tmLine(d1, 0.06, 0.006, fd)) * (1.0 - tmLine(d2, 0.06, 0.006, fd));
      a = max(a, max(tmLine(u, 2.4, 0.06, fu), tmBox(v, H - 0.05, H, fv)));
      c = vec3(0.330, 0.350, 0.340);
    }
  }
`;

export const createTowerMaterial = (): THREE.MeshStandardMaterial => createBandMaterial({ name: 'TWR_Towers', pars: PARS, albedo: ALBEDO, uniforms: { uRideTime: rideTime } });
export const createTowerDepthMaterial = (): THREE.MeshDepthMaterial => createBandDepthMaterial('TWR_TowersDepth', OPEN_PART);
