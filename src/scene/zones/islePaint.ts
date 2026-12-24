import { ZoneKind } from './zoneData';

/**
 * 主題島聚落的地面圖樣：街面、街緣、廣場、菜園、院落、草坪與農路，依主題配色。
 * 主題編號與 isles/plan/town.ts 的 THEME_ID 相同（0 風車、1 藍灣、2 古堡、3 櫻嶼、4 峽灣、5 環礁、6 金塔、7 沙丘）；
 * 顏色為線性反照率。街道由許多短段組成，沿街方向的變化要用世界座標 p，橫向才用局部座標 q。
 */
const K = ZoneKind;
const is = (k: number) => `(kind > ${(k - 0.5).toFixed(1)} && kind < ${(k + 0.5).toFixed(1)})`;
/** 八個主題各一色，依主題編號取用 */
const pick = (name: string, colors: readonly (readonly [number, number, number])[]) =>
  `vec3 ${name}(float t) {\n  ${colors.map(([r, g, b], i) => `${i < 7 ? `if (t < ${(i + 0.5).toFixed(1)}) ` : ''}return vec3(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)});`).join('\n  ')}\n}`;

export const ISLE_PAINT_GLSL = /* glsl */ `
${pick('zpStreet', [[0.142, 0.078, 0.054], [0.330, 0.300, 0.250], [0.142, 0.132, 0.118], [0.232, 0.214, 0.184], [0.104, 0.103, 0.100], [0.430, 0.365, 0.262], [0.250, 0.122, 0.068], [0.330, 0.252, 0.166]])}
${pick('zpKerb', [[0.210, 0.186, 0.150], [0.520, 0.505, 0.460], [0.226, 0.212, 0.188], [0.112, 0.110, 0.102], [0.176, 0.164, 0.144], [0.330, 0.290, 0.190], [0.196, 0.140, 0.086], [0.400, 0.318, 0.220]])}
${pick('zpCourt', [[0.150, 0.092, 0.066], [0.400, 0.372, 0.316], [0.190, 0.172, 0.142], [0.236, 0.222, 0.196], [0.150, 0.142, 0.126], [0.440, 0.380, 0.280], [0.236, 0.150, 0.094], [0.372, 0.292, 0.200]])}
vec3 zpSoil(float t) { return t < 5.5 && t > 4.5 ? vec3(0.300, 0.240, 0.160) : t > 6.5 ? vec3(0.240, 0.170, 0.106) : t > 5.5 ? vec3(0.170, 0.092, 0.054) : vec3(0.098, 0.074, 0.050); }
// 各主題的草色：地中海與沙漠偏乾黃，熱帶偏飽和
vec3 zpGreen(vec2 p, float t) {
  float dry = t < 0.5 ? 0.10 : t < 1.5 ? 0.95 : t < 3.5 ? 0.25 : t < 4.5 ? 0.35 : t < 6.5 ? 0.20 : 0.80;
  return zpLawn(p, dry) * (t > 4.5 && t < 6.5 ? vec3(0.95, 1.08, 0.80) : vec3(1.0));
}

vec4 zpIsle(float kind, float t, float style, float seed, vec2 q, vec2 dim, vec2 p) {
  float a = 1.0, grain = (0.86 + 0.28 * zpN(p + 5.0, 4.3)) * (0.93 + 0.14 * zpN(p + 71.0, 0.9));
  vec3 c = zpStreet(t);
  vec2 e = dim * 0.5 - abs(q);
  if ${is(K.isleEdge)} {
    // 街緣：鋪面收邊；土路聚落為踩禿的草邊
    c = zpKerb(t) * grain;
    if (t > 4.5 && t < 6.5) c = mix(c, zpGreen(p, t), 0.55 * smoothstep(0.40, 0.62, zpN(p, 2.7)));
  } else if ${is(K.isleStreet)} {
    c *= grain;
    // 中央磨得較亮、兩側排水溝較暗
    float half_ = dim.y * 0.5, v = abs(q.y);
    c *= 1.0 + 0.13 * smoothstep(half_ * 0.75, half_ * 0.2, v);
    c *= 1.0 - 0.34 * zpBand(v - half_ + 0.45, 0.16) * step(t, 4.5);
    if (t < 0.5 || (t > 1.5 && t < 2.5)) c *= 0.95 + 0.10 * step(0.5, fract(p.x * 0.31 + p.y * 0.19)) * tdLod(3.0, uTexel);
    if (t > 0.5 && t < 1.5) c = mix(c, vec3(0.540, 0.525, 0.480), 0.5 * tdLod(1.6, uTexel) * smoothstep(0.62, 0.70, tdNoise(p * 1.1)));
    if (t > 2.5 && t < 3.5) c = mix(c, vec3(0.300, 0.288, 0.262), zpBand(v, 0.75) * 0.75);
  } else if ${is(K.islePlaza)} {
    c = zpCourt(t) * grain;
    float m = min(e.x, e.y);
    if (t > 2.5 && t < 3.5) {
      // 參道石板與兩側白砂
      c = mix(vec3(0.340, 0.330, 0.300) * grain * (0.94 + 0.12 * step(0.5, fract(q.x / 1.2)) * tdLod(1.2, uTexel)), vec3(0.236, 0.226, 0.204) * grain, zpBand(q.x, 2.6));
    } else if (style > 0.5) {
      // 分格鋪面：每格明暗交錯，格線為淺色石條，外圍一圈收邊
      vec2 g = q / 6.0, k = floor(g), f = abs(fract(g) - 0.5) * 6.0;
      float alt = t > 5.5 ? 0.09 : 0.24;
      c *= mix(1.0, 1.0 - alt * 0.5 + alt * mod(k.x + k.y, 2.0), tdLod(6.0, uTexel));
      c = mix(c, zpKerb(t) * 1.12, max(zpBand(3.0 - f.x, 0.22), zpBand(3.0 - f.y, 0.22)) * 0.7);
      c = mix(c, zpKerb(t) * 0.92, zpBand(m - 1.1, 0.55));
      float r = length(q), R = min(dim.x, dim.y) * 0.24;
      c = mix(c, zpKerb(t), max(zpBand(r - R, 0.35), zpBand(r - R * 0.55, 0.25)) * 0.8);
    } else {
      c *= 0.94 + 0.12 * step(0.5, tdHash(floor(p / 1.7))) * tdLod(1.7, uTexel);
      c = mix(c, zpKerb(t), zpBand(m - 0.5, 0.4) * 0.8);
    }
  } else if ${is(K.isleGarden)} {
    // 菜園與花圃：長條畦，各畦作物不同，畦間露土
    float bed = floor((q.y + dim.y * 0.5) / 1.5), r = tdHash(vec2(bed, floor(seed * 91.0))), f = abs(fract((q.y + dim.y * 0.5) / 1.5) - 0.5) * 1.5;
    vec3 crop = r < 0.45 ? vec3(0.060, 0.128, 0.030) : r < 0.70 ? vec3(0.112, 0.170, 0.046) : r < 0.84 ? vec3(0.150, 0.156, 0.050) : t < 0.5 ? vec3(0.420, 0.070, 0.060) : t < 1.5 ? vec3(0.180, 0.130, 0.220) : t < 2.5 ? vec3(0.300, 0.110, 0.130) : vec3(0.210, 0.170, 0.050);
    crop *= 0.62 + 0.76 * tdNoise(p * 1.9);
    float grow = zpIn(f - 0.56) * step(0.7, min(e.x, e.y)) * step(0.10, tdHash(vec2(bed, floor(p.x / 3.0 + p.y / 5.0))));
    c = mix(zpSoil(t) * grain, crop, mix(0.66, grow, tdLod(1.5, uTexel)));
  } else if ${is(K.isleYard)} {
    // 房屋四周：鋪面與草地交雜，邊緣淡出
    float green = t < 0.5 ? 0.55 : t < 1.5 ? 0.06 : t < 2.5 ? 0.30 : t < 3.5 ? 0.15 : t < 4.5 ? 0.45 : t < 5.5 ? 0.12 : t < 6.5 ? 0.40 : 0.0;
    c = mix(zpCourt(t) * grain, zpGreen(p, t), green * smoothstep(0.35, 0.65, zpN(p + seed * 60.0, 3.3)) * 1.6);
    a = 0.92 * smoothstep(-0.2, 1.1, min(e.x, e.y) + (zpN(p, 1.7) - 0.5) * 0.8);
    // 大面積（山城街道之間）：石板、踏平的泥地與零星草叢
    if (dim.y > 60.0) {
      float n = zpN(p + 13.0, 9.0) * 0.6 + zpN(p + 57.0, 2.6) * 0.4;
      c = mix(vec3(0.440, 0.416, 0.360) * grain, zpKerb(t) * grain, smoothstep(0.36, 0.56, n));
      c = mix(c, zpGreen(p, t), 0.7 * smoothstep(0.60, 0.72, zpN(p + 101.0, 5.5) * 0.6 + zpN(p + 9.0, 1.7) * 0.4));
      a = 0.95;
    }
  } else if ${is(K.isleLawn)} {
    c = zpGreen(p, t) * (1.0 + 0.10 * clamp(sin(q.x / 1.4 * 3.14159265) * 3.0, -1.0, 1.0) * tdLod(1.4, uTexel) * step(t, 2.5));
    // 果樹或矮灌木
    vec2 g = (q + dim * 0.5) / 5.5, k = floor(g), f = (fract(g) - 0.5) * 5.5;
    float r = tdHash(k + floor(seed * 77.0));
    c = mix(c, vec3(0.040, 0.076, 0.022) * (0.7 + 0.6 * zpN(p, 0.8)), zpIn(length(f + (r - 0.5) * 2.0) - 0.7 - r * 0.6) * step(0.45, r) * 0.9);
  } else if ${is(K.isleTrack)} {
    // 農路：兩道輪跡，中間長草
    float v = abs(q.y), w = dim.y * 0.5, rag = (zpN(p, 2.1) - 0.5) * 0.7;
    c = zpSoil(t) * (t > 4.5 ? 1.0 : 1.55) * grain;
    c = mix(c, zpGreen(p, t), 0.75 * zpIn(v - w * 0.20 + rag * 0.4) * step(t, 6.5));
    a = 0.94 * zpIn(v - w * 0.86 + rag);
  }
  return vec4(c, a);
}
`;
