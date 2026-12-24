import { DETAIL_NOISE_GLSL } from '../detailNoise';
import { ISLE_PAINT_GLSL } from './islePaint';
import { ZoneKind } from './zoneData';
import { BAY, yardOf } from './zoneYards';

/**
 * 用地的地面圖樣（第六輪補修二十四）：由上往下把各種用地畫進地面圖（zoneMap.ts），再由地形著色器取用。
 * 圖樣依局部座標即時計算，沒有貼圖；小於約兩個像素的特徵收斂到平均色（tdLod、zpBand），各層解析度的顏色一致。
 * 球場與跑道的線條、配色與校園的鋪面配置為示意，不代表實際場地。
 */

/** 輸出為「開根號的反照率 × 覆蓋率、覆蓋率」（預乘） */
export const ZONE_VERTEX = /* glsl */ `
attribute vec4 aFrame; // 局部座標 u、v 與長寬
attribute vec4 aZone;  // 種類、參數、亂數、上下次序
uniform vec2 uCenter;  // 畫面中心的世界座標
uniform float uHalf;   // 畫面範圍的一半（m）
varying vec2 vP;
varying vec4 vFrame;
varying vec3 vZone;
void main() {
  // 頂點相對於分格原點，模型矩陣為分格原點相對於畫面中心的位移
  vec2 r = position.xy + modelMatrix[3].xz;
  vP = r + uCenter;
  vFrame = aFrame;
  vZone = aZone.xyz;
#ifdef USE_REVERSED_DEPTH_BUFFER
  float z = aZone.w;
#else
  float z = 1.0 - 2.0 * aZone.w;
#endif
  gl_Position = vec4(r / uHalf, z, 1.0);
}
`;

const is = (k: number) => `(kind > ${(k - 0.5).toFixed(1)} && kind < ${(k + 0.5).toFixed(1)})`;
const K = ZoneKind;
const vec = (...v: number[]) => `vec${v.length}(${v.map((n) => n.toFixed(3)).join(', ')})`;
/** 院落的小區長寬、通道半寬與固定的比例，取自 zoneYards.ts */
const yard = (k: number) => vec(...yardOf(k, 0)!.cell);
const way = (k: number) => yardOf(k, 0)!.way.toFixed(2);
const share = (k: number) => vec(...yardOf(k, 0)!.share);

export const ZONE_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uTexel;
varying vec2 vP;
varying vec4 vFrame;
varying vec3 vZone;
${DETAIL_NOISE_GLSL}
// 帶狀線條（中心距 d、半寬 w）在一個像素內所占比例
float zpBand(float d, float w) {
  float f = max(uTexel, 0.02);
  return clamp((min(d + 0.5 * f, w) - max(d - 0.5 * f, -w)) / f, 0.0, 1.0);
}
// 邊緣柔化的階梯：d 為負時在內側
float zpIn(float d) { return clamp(0.5 - d / max(uTexel, 0.05), 0.0, 1.0); }
float zpN(vec2 p, float s) { return mix(0.5, tdNoise(p / s), tdLod(s, uTexel)); }

vec3 zpLawn(vec2 p, float dryness) {
  vec2 g = mat2(0.829, 0.559, -0.559, 0.829) * p;
  float n = zpN(g + 7.0, 41.0) * 0.5 + zpN(g + 91.0, 11.0) * 0.3 + zpN(g + 33.0, 3.1) * 0.2;
  vec3 c = mix(vec3(0.062, 0.112, 0.028), vec3(0.108, 0.150, 0.044), smoothstep(0.2, 0.8, n));
  c = mix(c, vec3(0.176, 0.160, 0.076), dryness * smoothstep(0.42, 0.78, zpN(g + 55.0, 19.0) * 0.6 + zpN(g + 12.0, 5.3) * 0.4));
  return c * (0.90 + 0.20 * zpN(g + 3.0, 1.3));
}
vec3 zpConcrete(vec2 p, float r) {
  return mix(vec3(0.196, 0.189, 0.172), vec3(0.150, 0.146, 0.136), r) * (0.88 + 0.24 * zpN(p + 17.0, 6.3)) * (0.94 + 0.12 * zpN(p + 40.0, 1.1));
}
// 停車場：柏油、兩排相對的車格與中間車道；尺寸與 zoneYards.ts 的 BAY 相同，f 為扣除通道後的小區座標、size 為可用長寬
vec3 zpParking(vec2 f, vec2 size, vec2 p, float r) {
  vec3 c = mix(vec3(0.078, 0.079, 0.080), vec3(0.112, 0.111, 0.108), r) * (0.88 + 0.24 * zpN(p, 5.0));
  float m = floor(f.y / ${BAY.module.toFixed(1)}), y = f.y - m * ${BAY.module.toFixed(1)};
  // 兩排車格的中心；放不下的一排不畫
  float ra = ${(BAY.d / 2).toFixed(2)}, rb = ${BAY.module.toFixed(1)} - ${(BAY.d / 2).toFixed(2)} - 0.4;
  float a = step(abs(y - ra), ${(BAY.d / 2).toFixed(2)}) * step(m * ${BAY.module.toFixed(1)} + ra + ${(BAY.d / 2).toFixed(2)}, size.y), b = step(abs(y - rb), ${(BAY.d / 2).toFixed(2)}) * step(m * ${BAY.module.toFixed(1)} + rb + ${(BAY.d / 2).toFixed(2)}, size.y);
  float n = floor(size.x / ${BAY.w.toFixed(2)}), stall = abs(fract(f.x / ${BAY.w.toFixed(2)} + 0.5) - 0.5) * ${BAY.w.toFixed(2)};
  float line = zpBand(stall, 0.07) * max(a, b) * step(-0.1, f.x) * step(f.x, n * ${BAY.w.toFixed(2)} + 0.1);
  return mix(c, vec3(0.42, 0.41, 0.38), line * 0.8);
}
// 分成許多小區的院落：草坪、水泥地、停車場、樹蔭，小區之間為步道或車道
vec3 zpYard(vec2 q, vec2 p, vec2 cell, float seed, vec3 share, float way) {
  vec2 k = floor(q / cell);
  float id = floor(seed * 256.0 + 0.002), shift = tdHash(vec2(k.y, id)) * cell.x; // 整數才能與 zoneYards.ts 得到相同的亂數
  k.x = floor((q.x + shift) / cell.x);
  vec2 f = vec2(q.x + shift - k.x * cell.x, q.y - k.y * cell.y);
  float r = tdHash(k + id * 3.0), r2 = tdHash(k + id * 5.0 + 9.0);
  vec3 lawn = zpLawn(p, 0.35 + 0.4 * r2), c;
  if (r < share.x) c = lawn;
  else if (r < share.y) c = zpConcrete(p, r2);
  else if (r < share.z) c = zpParking(f - way - ${BAY.gap.toFixed(2)}, cell - 2.0 * (way + ${BAY.gap.toFixed(2)}), p, r2);
  else c = lawn * mix(vec3(0.62, 0.68, 0.60), vec3(1.0), smoothstep(0.35, 0.6, zpN(p, 7.0)));
  vec3 mean = zpLawn(p, 0.5) * share.x + vec3(0.172, 0.167, 0.154) * (share.y - share.x) + vec3(0.110, 0.110, 0.108) * (share.z - share.y) + vec3(0.070, 0.104, 0.034) * (1.0 - share.z);
  c = mix(mean, c, tdLod(min(cell.x, cell.y) * 0.8, uTexel));
  vec2 e = min(f, cell - f);
  float path = max(zpBand(e.x, way), zpBand(e.y, way));
  return mix(c, zpConcrete(p, 0.35), path * 0.9);
}
// 白線：矩形（中心 c、半長寬 h、半線寬 w）
float zpBox(vec2 q, vec2 c, vec2 h, float w) {
  vec2 a = abs(q - c) - h;
  return max(zpBand(a.x, w) * step(a.y, w), zpBand(a.y, w) * step(a.x, w));
}
float zpRing(vec2 q, vec2 c, float r, float w) { return zpBand(abs(length(q - c) - r), w); }
// 足球場：割草條紋、邊線、中圈、罰球區與磨損的球門區；h 為半長寬
vec3 zpSoccer(vec2 q, vec2 p, vec2 h, float seed, float lines) {
  float s = h.x / 52.0;
  float stripe = sin(q.x / (h.x / 9.0) * 3.14159265);
  vec3 c = zpLawn(p, 0.25) * (1.0 + 0.14 * clamp(stripe * 4.0, -1.0, 1.0) * tdLod(h.x / 9.0, uTexel) * step(0.3, seed));
  vec2 g = vec2(abs(q.x) - h.x * 0.94, q.y);
  c = mix(c, vec3(0.150, 0.118, 0.074), 0.7 * smoothstep(6.0 * s, 1.5 * s, length(g * vec2(1.0, 0.7))) * smoothstep(0.25, 0.6, zpN(p, 2.1)));
  vec2 b = h * vec2(0.96, 0.94);
  float w = max(0.10 * s, 0.05), l = zpBox(q, vec2(0.0), b, w);
  l = max(l, zpBand(abs(q.x), w) * step(abs(q.y), b.y));
  l = max(l, zpRing(q, vec2(0.0), 9.15 * s, w));
  vec2 m = vec2(abs(q.x), q.y);
  l = max(l, zpBox(m, vec2(b.x - 8.25 * s, 0.0), vec2(8.25, 20.15) * s, w) * step(m.x, b.x));
  l = max(l, zpBox(m, vec2(b.x - 2.75 * s, 0.0), vec2(2.75, 9.15) * s, w) * step(m.x, b.x));
  return mix(c, vec3(0.42, 0.44, 0.38), l * lines);
}

${ISLE_PAINT_GLSL}
vec4 zpPaint(float kind, float param, float seed, vec2 q, vec2 dim, vec2 p) {
  float a = 1.0;
  vec3 c = vec3(0.1);
  if ${is(K.campus)} {
    float green = clamp(0.60 - param * 0.7, 0.22, 0.60);
    c = zpYard(q, p, ${yard(K.campus)}, seed, vec3(green, green + 0.26, green + 0.36), ${way(K.campus)});
  } else if ${is(K.hospital)} {
    c = zpYard(q, p, ${yard(K.hospital)}, seed, ${share(K.hospital)}, ${way(K.hospital)});
  } else if ${is(K.industrial)} {
    // 建物少的多為空地與雜草，密集的為水泥與柏油廠區
    float built = smoothstep(0.02, 0.22, param), green = mix(0.72, 0.24, built);
    c = zpYard(q, p, ${yard(K.industrial)}, seed, vec3(green, green + (1.0 - green) * 0.62, green + (1.0 - green) * 0.92), ${way(K.industrial)});
    c = mix(c, vec3(0.156, 0.136, 0.098), 0.55 * (1.0 - built) * smoothstep(0.5, 0.75, zpN(p + 9.0, 67.0)));
    a = mix(0.72, 0.94, built);
  } else if ${is(K.park)} {
    c = zpLawn(p, 0.30) * mix(vec3(1.0), vec3(0.60, 0.68, 0.58), smoothstep(0.50, 0.66, zpN(p + 21.0, 29.0)));
    // 蜿蜒的步道：取雜訊的等值線
    vec2 w = p / 46.0 + seed * 40.0;
    float n = tdNoise(w), gx = tdNoise(w + vec2(0.02, 0.0)) - n, gy = tdNoise(w + vec2(0.0, 0.02)) - n;
    float d = abs(n - 0.5) / max(length(vec2(gx, gy)) / 0.02 / 46.0, 0.004);
    c = mix(c, vec3(0.210, 0.190, 0.160), zpBand(d, 0.85) * 0.9);
    c = mix(c, zpConcrete(p, 0.2), step(0.90, tdHash(floor(p / 23.0) + 3.0)) * tdLod(23.0, uTexel) * step(700.0, dim.x * dim.y));
  } else if ${is(K.grass)} {
    c = zpLawn(p, 0.55);
    a = 0.9;
  } else if ${is(K.cemetery)} {
    // 墓園：分成朝向略有不同的小區，每區數排墓座（水泥、磁磚與供桌），夾雜雜草；小區之間為步道
    vec2 plot = vec2(47.0, 37.0), g = (q + (vec2(tdNoise(p / 83.0 + 5.0), tdNoise(p / 83.0 + 31.0)) - 0.5) * 44.0) / plot, j = floor(g);
    vec2 o = (fract(g) - 0.5) * plot;
    float turn = (tdHash(j + seed * 43.0) - 0.5) * 0.9, lush = tdHash(j + 29.0);
    vec2 e = plot * 0.5 - abs(o);
    o = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * o;
    float big = step(0.72, tdHash(j + 63.0));
    vec2 cell = mix(vec2(4.1, 5.2), vec2(6.6, 8.2), big), k = floor(o / cell) + j * 17.0;
    vec2 f = (fract(o / cell) - 0.5) * cell + (vec2(tdHash(k + 11.0), tdHash(k + 12.0)) - 0.5) * cell * 0.22;
    float r = tdHash(k + seed * 57.0), r2 = tdHash(k + 81.0), used = step(r, 0.42 + 0.36 * lush) * step(2.4, min(e.x, e.y));
    vec3 weeds = mix(vec3(0.058, 0.092, 0.028), vec3(0.142, 0.138, 0.066), smoothstep(0.25, 0.75, zpN(p, 13.0) * 0.55 + zpN(p, 3.1) * 0.45));
    vec2 hs = cell * vec2(0.27 + 0.10 * r2, 0.29 + 0.09 * tdHash(k + 17.0));
    float body = zpIn(max(abs(f.x) - hs.x, abs(f.y) - hs.y)) * used;
    vec3 stone = r2 < 0.62 ? vec3(0.225, 0.216, 0.194) : r2 < 0.74 ? vec3(0.168, 0.112, 0.086) : r2 < 0.86 ? vec3(0.140, 0.158, 0.146) : vec3(0.262, 0.244, 0.190);
    stone *= 0.72 + 0.45 * tdHash(k + 5.0);
    c = mix(weeds, stone * (0.85 + 0.3 * zpN(p, 0.9)), body);
    // 墓碑與墓龜後緣的陰影
    c = mix(c, vec3(0.056, 0.054, 0.050), zpIn(max(abs(f.x) - hs.x * 0.62, abs(f.y + hs.y * 0.72) - 0.28)) * used);
    vec3 mean = mix(weeds, vec3(0.190, 0.178, 0.156), 0.10 + 0.14 * lush);
    c = mix(mean, c, tdLod(cell.x, uTexel));
    c = mix(c, zpConcrete(p, 0.6), zpBand(min(e.x, e.y), 0.8) * 0.7);
  } else if ${is(K.golf)} {
    c = mix(zpLawn(p, 0.20) * vec3(0.72, 0.80, 0.72), zpLawn(p, 0.6), 0.3);
    if (param > 0.5) {
      // 沒有球道圖資：沿長邊排列示意的球洞，各有發球台、球道、果嶺與沙坑；位置與 zoneIndex.ts 的 golfHole 相同
      float id = floor(seed * 256.0 + 0.002);
      vec2 w = q + (vec2(tdNoise(p / 120.0 + 5.0), tdNoise(p / 120.0 + 47.0)) - 0.5) * 70.0;
      float j = floor(w.y / 46.0), u = w.x + tdHash(vec2(j, id)) * 180.0, i = floor(u / 180.0);
      vec2 f = vec2(u - (i + 0.5) * 180.0, w.y - (j + 0.5) * 46.0);
      f.x *= tdHash(vec2(i + 7.0, j + id)) < 0.5 ? -1.0 : 1.0;
      float rag = (zpN(p + 3.0, 14.0) - 0.5) * 7.0;
      float fair = length(max(abs(f) - vec2(56.0, 1.5), 0.0)) - 10.0 + rag;
      vec3 rough = mix(c, zpLawn(p, 0.35), 0.5);
      c = mix(c, rough, zpIn(fair - 7.0));
      float mow = clamp(sin(f.x / 4.6 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(4.6, uTexel);
      c = mix(c, vec3(0.092, 0.160, 0.040) * (1.0 + 0.09 * mow) * (0.88 + 0.24 * zpN(p, 13.0)), zpIn(fair));
      c = mix(c, vec3(0.076, 0.172, 0.050), zpIn(length((f - vec2(78.0, 0.0)) * vec2(1.0, 1.15)) - 7.5 + rag * 0.2));
      c = mix(c, vec3(0.082, 0.160, 0.044), zpIn(max(abs(f.x + 80.0) - 4.5, abs(f.y) - 2.6)));
      for (int b = 0; b < 3; b++) {
        float r = tdHash(vec2(i * 5.0 + float(b), j * 3.0 + id)), t = 1.1 + float(b) * 2.05 + r;
        vec2 h = f - vec2(78.0, 0.0) - vec2(cos(t), sin(t)) * 13.0;
        c = mix(c, vec3(0.420, 0.370, 0.260), zpIn(length(h * vec2(1.0, 1.0 + r)) - 2.6 - r * 1.4 + rag * 0.25) * step(0.25, r));
      }
    }
  } else if ${is(K.theme)} {
    c = zpYard(q, p, ${yard(K.theme)}, seed, ${share(K.theme)}, ${way(K.theme)});
    c = mix(c, mix(vec3(0.260, 0.150, 0.100), vec3(0.120, 0.200, 0.230), tdHash(floor(p / 15.0))), 0.55 * step(0.80, tdHash(floor(p / 15.0) + 8.0)) * tdLod(15.0, uTexel));
  } else if ${is(K.bare)} {
    float n = zpN(p, 37.0) * 0.5 + zpN(p + 60.0, 8.0) * 0.3 + zpN(p + 13.0, 1.7) * 0.2;
    c = mix(vec3(0.190, 0.158, 0.112), vec3(0.262, 0.240, 0.200), n);
    c = mix(c, vec3(0.088, 0.104, 0.044), smoothstep(0.58, 0.76, zpN(p + 31.0, 24.0) * 0.7 + zpN(p, 4.0) * 0.3) * 0.75);
    // 車輛壓出的淡淡輪痕
    float rut = q.y + (tdNoise(p / 58.0 + 3.0) - 0.5) * 60.0;
    c *= 1.0 - 0.10 * smoothstep(0.56, 0.78, tdNoise(vec2(q.x / 45.0, rut / 3.1) + seed * 50.0)) * tdLod(3.1, uTexel);
    a = 0.92;
  } else if ${is(K.driving)} {
    // 駕訓場：外圈道路、格狀練習道與草皮分隔島
    c = vec3(0.100, 0.100, 0.098) * (0.88 + 0.24 * zpN(p, 5.0));
    vec2 cell = vec2(17.0, 12.0), f = (fract((q + dim * 0.5) / cell) - 0.5) * cell;
    vec2 e = abs(q) - dim * 0.5;
    float isle = zpIn(max(abs(f.x) - 5.2, abs(f.y) - 3.0)) * step(max(e.x, e.y), -5.0);
    c = mix(c, zpLawn(p, 0.4), isle * 0.95);
    c = mix(c, vec3(0.46, 0.44, 0.36), zpBox(f, vec2(0.0), vec2(5.4, 3.2), 0.09) * step(max(e.x, e.y), -5.0));
    c = mix(c, vec3(0.46, 0.45, 0.40), zpBand(max(e.x, e.y) + 3.4, 0.08) * step(0.5, fract((q.x + q.y) / 4.0)));
  } else if ${is(K.stadium)} {
    c = zpConcrete(p, 0.3);
  } else if ${is(K.plaza)} {
    vec2 k = floor(q / 3.0);
    c = mix(vec3(0.216, 0.200, 0.176), vec3(0.176, 0.140, 0.112), 0.35 * mix(0.5, mod(k.x + k.y, 2.0), tdLod(3.0, uTexel))) * (0.9 + 0.2 * zpN(p, 4.0));
  } else if (${is(K.fairway)} || ${is(K.tee)}) {
    float mow = clamp(sin(q.y / 4.2 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(4.2, uTexel);
    c = vec3(0.092, 0.160, 0.040) * (1.0 + 0.10 * mow) * (0.88 + 0.24 * zpN(p, 13.0));
  } else if ${is(K.green)} {
    c = vec3(0.076, 0.172, 0.050) * (0.94 + 0.12 * zpN(p, 5.0));
  } else if ${is(K.bunker)} {
    c = vec3(0.430, 0.380, 0.270) * (0.90 + 0.20 * zpN(p, 2.0));
  } else if ${is(K.water)} {
    c = vec3(0.030, 0.052, 0.046) * (0.9 + 0.2 * zpN(p, 12.0));
  } else if ${is(K.range)} {
    c = zpLawn(p, 0.3) * (1.0 + 0.10 * clamp(sin(q.x / 11.0 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(11.0, uTexel));
  } else if ${is(K.field)} {
    float ratio = dim.x / max(dim.y, 1.0);
    c = zpSoccer(q, p, dim * 0.5, seed, step(ratio, 2.1) * step(24.0, dim.x) * 0.85);
  } else if ${is(K.baseball)} {
    // 棒壘球場：原點為本壘、q.x 指向中外野；內野紅土、草皮、投手丘、界外線與外野警戒區
    float R = dim.x, b = clamp(R * 0.24, 7.0, 28.0), e = b / 27.4;
    c = zpLawn(p, 0.35) * (1.0 + 0.10 * clamp(sin(q.y / 5.5 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(5.5, uTexel));
    vec3 dirt = mix(vec3(0.225, 0.135, 0.080), vec3(0.262, 0.178, 0.112), zpN(p, 3.0));
    // 壘包方向轉 45 度：兩軸即為一、三壘線
    vec2 l = vec2(q.x + q.y, q.x - q.y) * 0.70710678;
    float fair = step(-1.2 * e, min(l.x, l.y));
    float skin = zpIn(length(q - vec2(18.4 * e, 0.0)) - 29.0 * e) * zpIn(max(-l.x, -l.y) - 3.0 * e);
    float inner = zpIn(max(abs(l.x - b * 0.5), abs(l.y - b * 0.5)) - b * 0.5 + 1.6 * e) * step(0.45, seed + step(40.0, R));
    c = mix(c, dirt, skin);
    c = mix(c, zpLawn(p, 0.2), inner * 0.95);
    c = mix(c, dirt, max(zpIn(length(q - vec2(18.4 * e, 0.0)) - 2.8 * e), zpIn(length(q) - 4.2 * e)));
    c = mix(c, dirt, smoothstep(R * 0.90, R * 0.92, length(q)) * fair);
    c = mix(c, vec3(0.44, 0.43, 0.38), max(zpBand(l.x, 0.07) * step(0.0, l.y), zpBand(l.y, 0.07) * step(0.0, l.x)));
  } else if ${is(K.track)} {
    // 田徑場：兩端半圓的跑道、分道線，中間為草皮球場
    float R = dim.y * 0.5, hs = max(dim.x * 0.5 - R, 0.0), ring = clamp(dim.y * 0.17, 2.4, 9.8);
    vec2 v = vec2(max(abs(q.x) - hs, 0.0), q.y);
    float r = length(v), lane = ring / max(floor(ring / 0.62 + 0.5), 4.0);
    vec3 run = seed < 0.66 ? vec3(0.215, 0.066, 0.040) : seed < 0.76 ? vec3(0.050, 0.110, 0.190) : seed < 0.86 ? vec3(0.070, 0.140, 0.080) : vec3(0.200, 0.150, 0.096);
    run *= 0.88 + 0.24 * zpN(p, 6.0);
    float line = zpBand(abs(fract((r - R) / lane + 0.5) - 0.5) * lane, 0.035);
    run = mix(run, vec3(0.44, 0.42, 0.38), line * 0.7);
    vec3 mid = zpSoccer(q, p, vec2(hs + (R - ring) * 0.52, (R - ring) * 0.86), seed, step(26.0, dim.y) * 0.75);
    c = mix(mid, run, zpIn(R - ring - r));
    c = mix(c, zpLawn(p, 0.4), zpIn(R - r));
  } else if (${is(K.court)} || ${is(K.tennis)}) {
    // 硬地球場與網球場：依範圍大小排成一格一格，每格一面球場
    float tennis = ${is(K.tennis)} ? 1.0 : 0.0;
    vec2 one = tennis > 0.5 ? vec2(9.0, 18.0) : vec2(9.4, 16.0);
    float turn = step(dim.y, one.y * 0.72);
    vec2 g = turn > 0.5 ? q.yx : q, s = turn > 0.5 ? dim.yx : dim;
    vec2 n = max(floor(s / one + 0.45), 1.0), cell = s / n, k = floor((g + s * 0.5) / cell), f = g + s * 0.5 - (k + 0.5) * cell;
    vec3 outer = seed < 0.45 ? vec3(0.055, 0.130, 0.080) : seed < 0.70 ? vec3(0.200, 0.080, 0.055) : seed < 0.88 ? vec3(0.052, 0.098, 0.180) : vec3(0.178, 0.172, 0.160);
    vec3 inner = seed < 0.28 ? vec3(0.205, 0.078, 0.052) : seed < 0.70 ? vec3(0.060, 0.140, 0.086) : seed < 0.88 ? vec3(0.060, 0.120, 0.215) : vec3(0.150, 0.146, 0.138);
    vec2 h = tennis > 0.5 ? cell * vec2(0.5, 0.5) * vec2(0.62, 0.68) : cell * 0.5 * vec2(0.82, 0.88);
    c = mix(outer, inner, zpIn(max(abs(f.x) - h.x, abs(f.y) - h.y))) * (0.88 + 0.24 * zpN(p, 3.0));
    float l = zpBox(f, vec2(0.0), h, 0.06);
    l = max(l, zpBand(abs(f.y), 0.06) * step(abs(f.x), h.x));
    if (tennis > 0.5) {
      l = max(l, zpBand(abs(abs(f.x) - h.x * 0.75), 0.05) * step(abs(f.y), h.y));
      l = max(l, zpBand(abs(abs(f.y) - h.y * 0.54), 0.05) * step(abs(f.x), h.x * 0.75));
    } else {
      l = max(l, zpRing(f, vec2(0.0), h.x * 0.24, 0.05));
      vec2 m = vec2(f.x, h.y - abs(f.y));
      l = max(l, zpRing(m, vec2(0.0, h.y * 0.11), h.x * 0.90, 0.05) * step(0.0, m.y));
      c = mix(c, outer, zpIn(max(abs(m.x) - h.x * 0.33, abs(m.y - h.y * 0.2) - h.y * 0.2)));
    }
    c = mix(c, vec3(0.46, 0.45, 0.42), l * 0.85);
  } else if ${is(K.sand)} {
    c = vec3(0.400, 0.345, 0.240) * (0.88 + 0.24 * zpN(p, 2.0));
  } else if ${is(K.play)} {
    c = mix(vec3(0.210, 0.090, 0.060), vec3(0.060, 0.130, 0.190), step(0.5, tdHash(floor(p / 5.0) + seed * 9.0)));
    c = mix(vec3(0.150, 0.130, 0.120), mix(c, vec3(0.330, 0.290, 0.200), step(0.62, seed)), tdLod(5.0, uTexel)) * (0.9 + 0.2 * zpN(p, 1.5));
  } else if (kind > ${(K.isleEdge - 0.5).toFixed(1)}) {
    vec4 isle = zpIsle(kind, floor(param + 0.05), floor(fract(param + 0.05) * 10.0), seed, q, dim, p);
    c = isle.rgb;
    a = isle.a;
  } else {
    // 建物周圍的鋪面
    c = zpConcrete(p, seed);
  }
  return vec4(sqrt(max(c, 0.0)) * a, a);
}
void main() {
  gl_FragColor = zpPaint(vZone.x, vZone.y, vZone.z, vFrame.xy, vFrame.zw, vP);
}
`;
