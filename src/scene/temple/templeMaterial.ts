import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { TemplePart as P } from './templeParts';

/**
 * 廟宇、佛寺、教堂的材質：琉璃瓦的瓦壟、剪黏、門神與彩繪、石雕、磚牆與窗都由著色器依部位計算，不使用貼圖。
 * 看不清楚的距離收斂到平均色。顏色、開間與夜間燈光依一般常見形式設定（需驗證），不代表個別建物。
 */

const is = (...n: number[]) => n.map((k) => `(tPart > ${(k - 0.5).toFixed(1)} && tPart < ${(k + 0.5).toFixed(1)})`).join(' || ');

const TEMPLE_PARS = /* glsl */ `
varying vec4 vTm;
varying vec2 vTmDim;
varying vec3 vTmWorld;
uniform float uTmNight;
${DETAIL_NOISE_GLSL}
float tmHash(float a, float b) { return fract(sin(a * 91.73 + b * 47.31 + 0.7) * 43758.5453); }
// 週期 p、線寬 w 的細線；細到看不清楚時改為平均濃度
float tmLine(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return (1.0 - smoothstep(w * 0.5, w * 0.5 + fw, d)) * min(1.0, w / fw) * tdLod(p, fw) + (1.0 - tdLod(p, fw)) * w / p;
}
float tmBox(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
// 彩繪與剪黏的用色：青、綠、朱、黃、白、粉
vec3 tmPaint(float s) {
  return s < 0.20 ? vec3(0.035, 0.115, 0.290) : s < 0.44 ? vec3(0.045, 0.210, 0.130) : s < 0.62 ? vec3(0.370, 0.050, 0.030) : s < 0.80 ? vec3(0.520, 0.310, 0.055) : s < 0.92 ? vec3(0.520, 0.500, 0.440) : vec3(0.420, 0.160, 0.150);
}
vec3 tmTile(float s) {
  return s < 0.50 ? vec3(0.440, 0.128, 0.034) : s < 0.68 ? vec3(0.360, 0.078, 0.034) : s < 0.80 ? vec3(0.480, 0.225, 0.048) : s < 0.92 ? vec3(0.052, 0.155, 0.082) : vec3(0.230, 0.085, 0.052);
}
vec3 tmZenTile(float s) {
  return s < 0.34 ? vec3(0.450, 0.235, 0.062) : s < 0.54 ? vec3(0.185, 0.090, 0.050) : s < 0.74 ? vec3(0.088, 0.092, 0.098) : s < 0.90 ? vec3(0.400, 0.120, 0.040) : vec3(0.060, 0.140, 0.095);
}
`;

const TEMPLE_ALBEDO = /* glsl */ `
float tRough = 0.9;
vec3 tGlow = vec3(0.0);
{
  // 亂數與尺寸內插後有極小誤差，先取整再算雜湊
  float tPart = vTm.x, u = vTm.y, v = vTm.z, seed = floor(vTm.w * 4096.0 + 0.5) / 4096.0;
  float L = max(0.1, floor(vTmDim.x * 64.0 + 0.5) / 64.0), H = max(0.1, floor(vTmDim.y * 64.0 + 0.5) / 64.0);
  float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
  vec3 p = vTmWorld;
  float fw = max(max(fwidth(p.x), fwidth(p.z)), 1e-4);
  float nA = tdNoise(vec2(p.x + p.z, p.y * 1.4) / 4.7 + seed * 31.0), nB = tdNoise(vec2(p.x - p.z, p.y) / 0.7 + seed * 17.0);
  float grime = (nA - 0.5) * 0.18 * tdLod(4.7, fw) + (nB - 0.5) * 0.10 * tdLod(0.7, fw);
  float foot = 0.78 + 0.22 * smoothstep(0.0, 1.8, v);
  vec3 c = vec3(0.3);
  if (${is(P.tile, P.zenTile, P.clayTile, P.greyTile, P.churchRoof)}) {
    float ts = tmHash(seed, 1.0);
    bool church = ${is(P.churchRoof)};
    c = ${is(P.tile)} ? tmTile(ts) : ${is(P.zenTile)} ? tmZenTile(ts) : ${is(P.clayTile)} ? vec3(0.300, 0.108, 0.062) : ${is(P.greyTile)} ? vec3(0.120, 0.124, 0.130)
      : ts < 0.34 ? vec3(0.235, 0.072, 0.048) : ts < 0.58 ? vec3(0.135, 0.110, 0.095) : ts < 0.80 ? vec3(0.150, 0.165, 0.180) : vec3(0.085, 0.150, 0.125);
    // 筒瓦：每 0.34 m 一道瓦壟，瓦片每 0.3 m 一節
    float rib = tmLine(u, 0.34, 0.15, fu);
    c *= 1.0 + (church ? 0.10 : 0.34) * (rib - 0.44) - 0.10 * tmLine(v, 0.30, 0.05, fv);
    // 個別屋瓦的色差與雨水沖刷的痕跡、青苔
    float wash = tdNoise(vec2(u / 0.55 + seed * 71.0, v / 3.6)), old = tmHash(seed, 2.0);
    c *= 0.90 + 0.20 * mix(0.5, tmHash(floor(u / 0.34) * 0.013 + seed, floor(v / 0.30)), tdLod(0.34, fu) * tdLod(0.30, fv));
    c *= 1.0 - (0.14 + 0.24 * old) * smoothstep(0.42, 0.85, wash) * tdLod(0.55, fu);
    c = mix(c, vec3(0.085, 0.092, 0.060), smoothstep(0.55, 0.92, nA * 0.6 + wash * 0.4) * 0.42 * old);
    // 簷口的勾頭滴水與兩端的垂脊；遠處也看得到屋面的邊線
    if (!church) {
      float edge = tmBox(v, H - 0.34, H + 1.0, fv);
      vec3 trim = ${is(P.tile)} ? (ts > 0.80 && ts < 0.92 ? vec3(0.420, 0.210, 0.050) : vec3(0.060, 0.175, 0.095)) : c * 0.62;
      c = mix(c, trim, edge * 0.8);
      float side = min(0.36, L * 0.07), hip = 1.0 - tmBox(u, side, L - side, fu);
      c = mix(c, ${is(P.clayTile)} ? vec3(0.420, 0.400, 0.360) : mix(vec3(0.360, 0.330, 0.260), c, 0.3), hip * 0.75);
    }
    tRough = church ? 0.62 : ${is(P.clayTile)} ? 0.88 : 0.40 + 0.28 * old;
    tGlow = c * 0.05 * smoothstep(0.55, 1.0, v / H) * vec3(1.0, 0.72, 0.42);
  } else if (${is(P.ridge)}) {
    // 剪黏：白色與彩色瓷片相間，上緣一道綠或黃釉瓦；遠處收斂到偏綠的米色
    float cell = floor(u / 0.42), row = floor(v / 0.24), lod = tdLod(0.42, fu) * tdLod(0.24, fv);
    vec3 chip = tmPaint(tmHash(seed + cell * 0.071, row + 3.0));
    float body = tmHash(seed, 4.0);
    vec3 plain = body < 0.6 ? vec3(0.400, 0.375, 0.310) : vec3(0.250, 0.300, 0.230);
    c = mix(plain * 0.86, mix(plain, chip, step(0.42, tmHash(seed + cell * 0.13, row + 9.0))), lod);
    c = mix(c, body < 0.5 ? vec3(0.060, 0.215, 0.120) : vec3(0.460, 0.250, 0.055), tmBox(v, H - 0.14, H + 1.0, fv));
    tRough = 0.5;
    // 部分廟宇夜間沿屋脊點亮燈條
    float led = step(0.52, tmHash(seed, 5.0)), hue = tmHash(seed, 6.0);
    tGlow = led * (hue < 0.5 ? vec3(1.0, 0.46, 0.10) : hue < 0.75 ? vec3(1.0, 0.10, 0.04) : vec3(0.12, 0.85, 0.30)) * (0.16 + 0.75 * tmBox(v, H - 0.16, H + 1.0, fv)) + c * 0.10;
  } else if (${is(P.front, P.brickFront, P.zenFront)}) {
    // 正面：石雕裙堵、中門與龍虎門、兩側石窗，上方為彩繪枋與匾額
    bool zen = ${is(P.zenFront)}, brick = ${is(P.brickFront)};
    float n = max(1.0, floor((L / 2.8 - 1.0) * 0.5 + 0.5) * 2.0 + 1.0), cw = L / n, col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw;
    float mid = abs(col - (n - 1.0) * 0.5), lod = tdLod(cw, fu) * tdLod(1.6, fv);
    float doorH = min(3.0, H * 0.72), k = tmHash(seed, 7.0);
    vec3 stone = vec3(0.265, 0.258, 0.240) * (0.80 + 0.36 * mix(0.5, tdNoise(vec2(u, v) / 0.16 + seed * 9.0), tdLod(0.16, fu)));
    vec3 body = zen ? vec3(0.480, 0.430, 0.330) : brick ? vec3(0.255, 0.088, 0.055) * (1.0 - 0.22 * tmLine(v, 0.09, 0.015, fv)) : k < 0.55 ? stone : vec3(0.290, 0.070, 0.040);
    c = body;
    float isDoor = step(mid, n > 3.5 ? 1.5 : 0.5);
    float door = isDoor * tmBox(abs(x), -1.0, cw * 0.36, fu) * tmBox(v, 0.05, doorH, fv);
    float window = (1.0 - isDoor) * tmBox(abs(x), -1.0, cw * 0.27, fu) * tmBox(v, doorH * 0.36, doorH * 0.86, fv);
    // 門扇：朱紅底、門神或金釘
    float god = tdNoise(vec2(x / 0.22 + col * 7.0, v / 0.28) + seed * 23.0), stud = tmLine(x, 0.30, 0.07, fu) * tmLine(v, 0.30, 0.07, fv);
    vec3 leaf = vec3(0.215, 0.024, 0.016);
    leaf = mix(leaf, tmPaint(tmHash(floor(god * 6.0) * 0.17 + seed, 11.0)) * 0.8, step(k, 0.6) * step(0.45, god) * tmBox(v, 0.5, doorH - 0.5, fv) * (1.0 - smoothstep(0.6, 0.9, abs(abs(x) / (cw * 0.18) - 1.0))) * tdLod(0.22, fu));
    leaf = mix(leaf, vec3(0.500, 0.300, 0.070), stud * step(0.6, k) * 0.9);
    leaf *= 1.0 - 0.7 * tmBox(abs(x), -1.0, 0.03, fu);
    // 白天中門敞開，露出暗的室內與神龕
    float open = step(mid, 0.5) * tmBox(abs(x), -1.0, cw * 0.30, fu);
    vec3 inside = mix(vec3(0.030, 0.014, 0.010), vec3(0.180, 0.060, 0.022), smoothstep(0.55, 0.9, god) * tmBox(v, 0.8, doorH - 0.7, fv));
    leaf = mix(leaf, inside, open);
    vec3 grille = zen ? vec3(0.120, 0.052, 0.028) : mix(vec3(0.050, 0.120, 0.085), vec3(0.020), 1.0 - tmLine(x, 0.16, 0.08, fu));
    // 裙堵與身堵的框線
    c = mix(c, stone, tmBox(v, -9.0, doorH * 0.30, fv) * (brick ? 0.7 : 1.0));
    c *= 1.0 - 0.30 * tmLine(v - doorH * 0.30, 9.0, 0.08, fv);
    c = mix(c, vec3(0.330, 0.300, 0.235), tmBox(abs(x), cw * 0.36, cw * 0.36 + 0.13, fu) * tmBox(v, 0.0, doorH + 0.15, fv) * 0.7);
    c = mix(c, grille, window);
    c = mix(c, leaf, door);
    // 門楣以上：彩繪枋，正中一塊匾額
    float up = tmBox(v, doorH + 0.15, H + 9.0, fv), cell = floor(u / 0.5);
    vec3 paint = mix(tmPaint(tmHash(seed + cell * 0.031, floor(v / 0.32))), vec3(0.150, 0.080, 0.050), 0.42);
    c = mix(c, zen ? vec3(0.235, 0.060, 0.036) : mix(vec3(0.165, 0.105, 0.070), paint, tdLod(0.5, fu) * tdLod(0.32, fv)), up * (brick ? 0.55 : 0.9));
    float board = step(mid, 0.5) * tmBox(abs(x), -1.0, min(1.15, cw * 0.4), fu) * tmBox(v, doorH + 0.22, min(doorH + 1.0, H - 0.05), fv);
    float text = step(0.52, tdNoise(vec2(x / 0.16, v / 0.17) + seed * 41.0)) * tmBox(abs(x), -1.0, min(0.95, cw * 0.34), fu) * tmBox(v, doorH + 0.36, doorH + 0.86, fv);
    c = mix(c, mix(vec3(0.018, 0.022, 0.050), vec3(0.560, 0.360, 0.090), mix(0.35, text, tdLod(0.16, fu))), board);
    vec3 avg = zen ? vec3(0.300, 0.205, 0.140) : brick ? vec3(0.225, 0.090, 0.060) : vec3(0.170, 0.088, 0.062);
    c = mix(avg, c, lod);
    tRough = 0.82;
    // 夜間：殿內燈火與簷下暖光
    tGlow = vec3(1.0, 0.58, 0.24) * mix(0.30, door * (0.35 + 0.75 * open) + 0.06, lod) + c * vec3(1.0, 0.66, 0.36) * (0.55 + 0.9 * smoothstep(0.2, 1.0, v / H));
  } else if (${is(P.side, P.brickWall)}) {
    // 側牆：紅磚、二丁掛或白灰牆，下為石砌裙牆，簷下一道彩繪水車堵
    float ws = ${is(P.brickWall)} ? 0.0 : tmHash(seed, 8.0);
    vec3 brickC = vec3(0.262, 0.090, 0.056) * (0.86 + 0.26 * mix(0.5, tmHash(floor(u / 0.22) * 0.017 + seed, floor(v / 0.075)), tdLod(0.22, fu) * tdLod(0.075, fv)));
    c = ws < 0.38 ? brickC : ws < 0.72 ? vec3(0.420, 0.365, 0.270) * (1.0 - 0.12 * tmLine(v, 0.12, 0.02, fv)) : vec3(0.480, 0.465, 0.425);
    float streak = smoothstep(0.50, 0.86, tdNoise(vec2(u / 0.6 + seed * 53.0, v / 5.0))) * tdLod(0.6, fu);
    c *= 1.0 - 0.26 * streak;
    c = mix(c, vec3(0.250, 0.244, 0.228) * (1.0 - 0.2 * tmLine(u, 0.9, 0.03, fu)), tmBox(v, -9.0, 0.95, fv));
    float cw = L / max(1.0, floor(L / 4.4 + 0.3)), x = (fract(u / cw) - 0.5) * cw, y = v - min(2.1, H * 0.55);
    // 八角或圓形石窗
    float r = max(max(abs(x), abs(y)), (abs(x) + abs(y)) * 0.74), on = step(3.4, L) * step(2.4, H) * tdLod(cw, fu);
    c = mix(c, vec3(0.330, 0.315, 0.280), on * tmBox(r, -1.0, 0.74, max(fu, fv)));
    float hole = on * tmBox(r, -1.0, 0.58, max(fu, fv));
    c = mix(c, mix(vec3(0.030), vec3(0.060, 0.160, 0.105), tmLine(x, 0.17, 0.08, fu)), hole);
    vec3 frieze = mix(vec3(0.200, 0.180, 0.145), tmPaint(tmHash(seed + floor(u / 0.6) * 0.021, 5.0)), tdLod(0.6, fu) * 0.75);
    c = mix(c, frieze, tmBox(v, H - 0.62, H - 0.06, fv) * step(2.6, H));
    c *= foot;
    tGlow = vec3(1.0, 0.62, 0.30) * hole * 0.45 + c * vec3(1.0, 0.70, 0.42) * 0.10 * smoothstep(0.4, 1.0, v / H);
  } else if (${is(P.stone)}) {
    // 花崗石臺基與欄杆：石條接縫、欄杆鏤空
    c = vec3(0.300, 0.292, 0.272) * (0.86 + 0.26 * nB) * (1.0 - 0.22 * tmLine(u, 1.2, 0.03, fu) - 0.16 * tmLine(v, 0.32, 0.02, fv));
    float rail = step(H, 1.2) * step(0.5, H);
    c = mix(c, c * 0.42, rail * tmBox(v, H * 0.24, H * 0.72, fv) * mix(0.55, tmBox(fract(u / 1.4) * 1.4, 0.18, 1.22, fu), tdLod(1.4, fu)));
    c *= 0.80 + 0.20 * smoothstep(-0.6, 0.6, v);
  } else if (${is(P.paving)}) {
    // 廟埕與臺基頂面：石板、紅方磚或水泥
    float ps = tmHash(seed, 12.0), g1 = mix(0.5, tdNoise(p.xz / 3.1 + seed * 5.0), tdLod(3.1, fw)), g2 = mix(0.5, tdNoise(p.xz / 0.5), tdLod(0.5, fw));
    float each = ps < 0.45 ? 0.6 : ps < 0.72 ? 0.33 : 2.4;
    vec3 base = ps < 0.45 ? vec3(0.255, 0.246, 0.225) : ps < 0.72 ? vec3(0.235, 0.108, 0.072) : vec3(0.215, 0.210, 0.196);
    float tone = mix(0.5, tmHash(floor(u / each) * 0.031 + seed, floor(v / each)), tdLod(each, max(fu, fv)));
    c = base * (0.78 + 0.18 * tone + 0.22 * g1 + 0.10 * g2) * (1.0 - 0.25 * max(tmLine(u, each, 0.02, fu), tmLine(v, each, 0.02, fv)));
    // 中央通往正門的石板道
    c = mix(c, vec3(0.300, 0.288, 0.262) * (0.82 + 0.3 * g1), step(9.0, L) * tmBox(abs(u - L * 0.5), -1.0, 1.3, fu) * 0.75);
    tGlow = c * vec3(1.0, 0.68, 0.38) * 0.30 * smoothstep(H, 0.0, v);
  } else if (${is(P.stairs)}) {
    c = vec3(0.300, 0.292, 0.272) * (1.0 - 0.45 * tmLine(v, 0.34, 0.10, fv)) * (0.86 + 0.24 * nB);
  } else if (${is(P.column)}) {
    // 龍柱或朱漆圓柱
    float cs = tmHash(seed, 13.0);
    float carve = mix(0.5, tdNoise(vec2(u * 3.0 + v * 1.6, v / 0.24) + seed * 7.0), tdLod(0.24, fv));
    c = cs < 0.55 ? vec3(0.250, 0.240, 0.215) * (0.55 + 0.90 * carve) : vec3(0.300, 0.036, 0.022);
    c = mix(c, vec3(0.250, 0.244, 0.228), tmBox(v, -1.0, 0.36, fv));
    tGlow = c * vec3(1.0, 0.62, 0.32) * (0.5 + 1.1 * smoothstep(0.3, 1.0, v / H));
  } else if (${is(P.beam)}) {
    // 簷下的枋、斗栱與山花：青綠朱金相間
    float cell = floor(u / 0.46), row = floor(v / 0.28), lod = tdLod(0.46, fu) * tdLod(0.28, fv);
    vec3 paint = tmPaint(tmHash(seed + cell * 0.037, row + 2.0));
    c = mix(vec3(0.185, 0.115, 0.075), mix(vec3(0.215, 0.040, 0.026), paint, 0.78), lod);
    c *= 1.0 - 0.45 * tmLine(u, 0.46, 0.06, fu) - 0.30 * tmLine(v, 0.28, 0.04, fv);
    c = mix(c, vec3(0.500, 0.300, 0.075), tmLine(v, 0.84, 0.05, fv) * 0.7);
    tGlow = c * vec3(1.0, 0.68, 0.38) * 1.5;
  } else if (${is(P.lantern)}) {
    c = mix(vec3(0.560, 0.045, 0.025), vec3(0.560, 0.340, 0.080), tmBox(abs(v - H * 0.5), H * 0.36, 9.0, fv));
    tGlow = vec3(1.0, 0.20, 0.07) * 2.4;
    tRough = 0.6;
  } else if (${is(P.storey)}) {
    // 樓閣的樓層：紅柱、格扇窗，下緣為欄杆
    float n = max(1.0, floor(L / 3.0 + 0.4)), cw = L / n, col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw, lod = tdLod(cw, fu), lv = tdLod(H, fv);
    float ws = tmHash(seed, 14.0);
    vec3 body = ws < 0.45 ? vec3(0.430, 0.395, 0.310) : ws < 0.75 ? vec3(0.300, 0.095, 0.058) : vec3(0.470, 0.455, 0.415);
    c = body * (1.0 - 0.20 * smoothstep(0.5, 0.85, tdNoise(vec2(u / 0.6 + seed * 53.0, v / 5.0))) * tdLod(0.6, fu));
    float win = mix(0.62, tmBox(abs(x), -1.0, cw * 0.33, fu), lod) * mix(0.5, tmBox(v, 0.95, H - 1.15, fv), lv);
    vec3 pane = mix(vec3(0.050, 0.030, 0.024), vec3(0.190, 0.034, 0.020), max(tmLine(x, 0.36, 0.08, fu), tmLine(v, 0.42, 0.07, fv)));
    c = mix(c, pane, win);
    c = mix(c, vec3(0.300, 0.040, 0.024), mix(0.14, tmBox(abs(x), cw * 0.5 - 0.20, 9.0, fu), lod));
    c = mix(c, tmPaint(tmHash(seed + col * 0.11 + floor(x / 0.5) * 0.03, 6.0)) * 0.8, tmBox(v, H - 1.05, H, fv) * 0.7);
    tRough = mix(0.85, 0.45, win);
    float lit = step(0.35, tmHash(seed + col * 0.21, floor(p.y / 3.0)));
    tGlow = vec3(1.0, 0.64, 0.30) * win * mix(0.45, lit * 0.75, lod) + c * vec3(1.0, 0.66, 0.36) * 0.8 * smoothstep(0.55, 1.0, v / H);
  } else if (${is(P.zenWall)}) {
    // 佛寺牆面：米黃或白牆、紅柱、直欞窗
    float n = max(1.0, floor(L / 3.4 + 0.4)), cw = L / n, x = (fract(u / cw) - 0.5) * cw, lod = tdLod(cw, fu);
    c = (tmHash(seed, 8.0) < 0.55 ? vec3(0.500, 0.440, 0.320) : vec3(0.520, 0.510, 0.475)) * (1.0 - 0.18 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.6 + seed * 53.0, v / 5.0))) * tdLod(0.6, fu));
    c = mix(c, vec3(0.260, 0.050, 0.030), mix(0.10, tmBox(abs(x), cw * 0.5 - 0.17, 9.0, fu), lod));
    float win = mix(0.30, tmBox(abs(x), -1.0, cw * 0.30, fu), lod) * tmBox(v, 1.1, max(1.6, min(H - 0.9, 3.1)), fv);
    c = mix(c, mix(vec3(0.045, 0.040, 0.036), vec3(0.150, 0.060, 0.034), tmLine(x, 0.20, 0.08, fu)), win);
    c = mix(c, vec3(0.280, 0.272, 0.255), tmBox(v, -9.0, 0.7, fv));
    c *= foot;
    tGlow = vec3(1.0, 0.72, 0.40) * win * 0.42 + c * vec3(1.0, 0.72, 0.42) * 0.16 * smoothstep(0.4, 1.0, v / H);
  } else if (${is(P.churchWall, P.churchFront)}) {
    // 教堂：粉刷、洗石子或紅磚牆，細長的尖拱窗
    float ws = tmHash(seed, 8.0);
    vec3 body = ws < 0.52 ? vec3(0.540, 0.530, 0.495) : ws < 0.70 ? vec3(0.430, 0.385, 0.300) : ws < 0.86 ? vec3(0.285, 0.112, 0.072) : vec3(0.330, 0.330, 0.320);
    c = body * (1.0 - 0.22 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.7 + seed * 53.0, v / 6.0))) * tdLod(0.7, fu)) * (1.0 - 0.06 * tmLine(v, 0.6, 0.03, fv));
    float n = max(1.0, floor(L / 3.0 + 0.4)), cw = L / n, x = (fract(u / cw) - 0.5) * cw, id = floor(u / cw), lod = tdLod(cw, fu);
    float top = min(H - 0.45, 4.6), sill = min(1.3, H * 0.30), w = 0.44 * min(1.0, cw / 2.4);
    // 尖拱：上段以圓弧收尖
    float arch = w * sqrt(clamp((top - v) / 0.75, 0.0, 1.0)), tallWin = tmBox(v, sill, top, fv);
    c *= 1.0 + 0.16 * lod * tmBox(abs(x), -1.0, arch + 0.14, fu) * tmBox(v, sill - 0.14, top + 0.16, fv);
    // 扶壁與簷線
    c *= 1.0 - 0.20 * lod * tmLine(u, cw, 0.42, fu) - 0.16 * tmBox(v, H - 0.24, H - 0.05, fv);
    float win = mix(0.24 * tallWin, tmBox(abs(x), -1.0, arch, fu) * tallWin, lod);
    // 山牆上的圓窗
    win = max(win * step(v, H), step(4.5, L) * tmBox(length(vec2(u - L * 0.5, v - H - min(1.1, L * 0.13))), -1.0, 0.55, max(fu, fv)));
    float door = 0.0, front = ${is(P.churchFront)} ? 1.0 : 0.0;
    if (front > 0.5) {
      float q = u - L * 0.5;
      door = tmBox(abs(q), -1.0, 1.15, fu) * tmBox(v, -9.0, 2.9 - 0.45 * q * q, fv);
      // 門框的線腳
      c *= 1.0 + 0.18 * tmBox(abs(q), -1.0, 1.45, fu) * tmBox(v, -9.0, 3.3 - 0.4 * q * q, fv);
      win *= 1.0 - tmBox(abs(q), -1.0, 1.9, fu);
      float rose = length(vec2(q, v - min(H - 1.0, 5.2)));
      win = max(win, step(8.0, H) * tmBox(rose, -1.0, 0.95, max(fu, fv)));
    }
    float glass = tmHash(seed + id * 0.13 + floor(v / 0.5) * 0.07, floor(x / 0.21));
    vec3 pane = mix(vec3(0.040, 0.052, 0.070), tmPaint(glass) * 0.55, step(0.4, tmHash(seed, 15.0)) * tdLod(0.21, fu) * 0.8);
    c = mix(c, pane, win);
    c = mix(c, vec3(0.110, 0.055, 0.032), door);
    c = mix(c, vec3(0.265, 0.258, 0.240), tmBox(v, -9.0, 0.5, fv));
    c *= foot;
    tRough = mix(0.86, 0.25, win);
    tGlow = vec3(1.0, 0.76, 0.46) * (win * 0.55 + door * 0.18) + c * vec3(1.0, 0.86, 0.66) * 0.16 * front;
  } else if (${is(P.cross)}) {
    float red = step(tmHash(seed, 16.0), 0.72);
    c = mix(vec3(0.560, 0.555, 0.530), vec3(0.420, 0.030, 0.024), red * 0.85);
    tGlow = mix(vec3(1.0, 0.95, 0.85), vec3(1.0, 0.06, 0.04), red) * 2.6;
    tRough = 0.5;
  } else if (${is(P.dome)}) {
    c = (tmHash(seed, 3.0) < 0.5 ? vec3(0.420, 0.270, 0.070) : vec3(0.070, 0.230, 0.150)) * (0.92 + 0.12 * nB) * (1.0 - 0.14 * tmLine(u, max(0.3, L / 16.0), 0.05, fu));
    tRough = 0.38;
    tGlow = c * 0.5;
  } else if (${is(P.flat)}) {
    c = (tmHash(seed, 12.0) < 0.35 ? vec3(0.085, 0.175, 0.115) : vec3(0.265, 0.258, 0.240)) * (0.84 + 0.32 * mix(0.5, tdNoise(p.xz / 1.9 + seed * 11.0), tdLod(1.9, fw)));
  } else if (${is(P.furnace)}) {
    // 金爐：紅磚或石砌爐身、拱形爐口與彩繪堵
    float x = u - L * 0.5, fs = tmHash(seed, 17.0);
    c = fs < 0.45 ? vec3(0.300, 0.105, 0.060) : fs < 0.75 ? vec3(0.400, 0.330, 0.215) : vec3(0.280, 0.270, 0.245);
    c = mix(c, tmPaint(tmHash(seed + floor(p.y / 1.5) * 0.3, floor(p.x + p.z))), tmBox(abs(x), -1.0, L * 0.30, fu) * tmBox(v, H * 0.30, H * 0.72, fv) * 0.55);
    float mouth = tmBox(abs(x), -1.0, L * 0.24, fu) * tmBox(v, 0.3, min(1.1, H * 0.8), fv) * step(1.2, H);
    c = mix(c, vec3(0.020), mouth * 0.8);
    c *= 1.0 - 0.35 * smoothstep(0.5, 0.9, nA);
    tGlow = vec3(1.0, 0.36, 0.10) * mouth * 0.5;
  } else if (${is(P.annexWall)}) {
    // 香客大樓、教室與教會大樓：磁磚外牆、成排鋁窗
    float ws = tmHash(seed, 8.0);
    vec3 body = ws < 0.35 ? vec3(0.480, 0.440, 0.350) : ws < 0.62 ? vec3(0.500, 0.495, 0.465) : ws < 0.82 ? vec3(0.385, 0.300, 0.225) : vec3(0.330, 0.150, 0.105);
    float floors = max(1.0, floor(H / 3.3 + 0.3)), fh = H / floors, fl = floor(v / fh), y = fract(v / fh) * fh;
    float n = max(1.0, floor(L / 3.2 + 0.4)), cw = L / n, col = floor(u / cw), x = (fract(u / cw) - 0.5) * cw, lh = tdLod(cw, fu), lv = tdLod(fh, fv);
    c = body * (1.0 - 0.24 * smoothstep(0.5, 0.86, tdNoise(vec2(u / 0.6 + seed * 53.0, v / 6.0))) * tdLod(0.6, fu));
    float on = step(0.0, v) * step(fl + 0.5, floors);
    float win = on * mix(0.62, tmBox(abs(x), -1.0, cw * 0.34, fu), lh) * mix(0.44, tmBox(y, 0.95, fh - 0.75, fv), lv);
    c = mix(c, vec3(0.045, 0.056, 0.062), win);
    c = mix(c, body * 1.14, on * tmBox(y, -0.05, 0.22, fv) * lv * 0.8);
    c *= foot;
    tRough = mix(0.85, 0.24, win);
    tGlow = vec3(1.0, 0.82, 0.56) * win * mix(0.16, step(0.62, tmHash(seed + col * 0.37 + fl * 0.113, 5.0)) * 0.42, lh * lv);
  } else {
    // 鐵皮雨棚
    float cs = tmHash(seed, 18.0);
    c = (cs < 0.4 ? vec3(0.300, 0.310, 0.310) : cs < 0.7 ? vec3(0.080, 0.180, 0.135) : vec3(0.300, 0.075, 0.045)) * (1.0 - 0.18 * tmLine(u, 0.42, 0.12, fu)) * (0.85 + 0.25 * nA);
    tRough = 0.6;
  }
  diffuseColor.rgb = c * (1.0 + grime);
}
`;

export function createTempleMaterial(): THREE.MeshStandardMaterial {
  // 影子只取背光面，與其他單面建物相同，避免受光牆面自己遮住自己
  const mat = new THREE.MeshStandardMaterial({ metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
  mat.name = 'TMP_Temple';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTmNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nattribute vec2 aDim;\nvarying vec4 vTm;\nvarying vec2 vTmDim;\nvarying vec3 vTmWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTm = aInfo;\nvTmDim = aDim;\nvTmWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TEMPLE_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${TEMPLE_ALBEDO}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = tRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += tGlow * uTmNight;');
  };
  return mat;
}
