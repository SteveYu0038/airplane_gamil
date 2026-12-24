/**
 * 第七輪第六批：虛構主題島的地面（地形片段著色器的一部分，由 terrainDetail.ts 併入）。
 *
 * 主題島沒有衛星影像，原本沿用台灣的稻田與程序化綠地，八座島看起來都一樣。這裡依主題各自畫出，不新增貼圖：
 * - 荷蘭：圩田長條地塊、水溝、鬱金香色帶與牧草地；- 希臘：石砌梯田、橄欖與葡萄、乾草坡、火山灰岩層崖面
 * - 歐洲：樹籬圍成的麥田、油菜花與牧草地；- 日本：沿等高線的水梯田與茶園、火山灰山頂
 * - 北歐：石楠荒原、牧草地、花崗岩壁與殘雪；- 南太平洋：珊瑚沙與灌叢
 * - 東南亞：沿等高線的水梯田、石灰岩壁；- 中東：沙丘風紋、礫漠、綠洲菜圃
 *
 * 只編譯在沒有衛星影像的地形材質（#ifndef USE_MAP），台灣本島、金門與澎湖沒有額外負擔。
 * 頂點資料（terrainStreamer.ts）：aLand.x 農園、y 聚落、z 沙灘與海床、w 主題代號；頂點顏色的紅色為樹林比例。
 * 顏色、尺寸與坡度門檻為視覺調校值；虛構地形，沒有對應的真實地點。
 */

/** 主題代號（ISLE_THEMES 的順序） */
export const ISLE_PARS_GLSL = /* glsl */ `
#ifndef USE_MAP
// 切地塊：回傳地塊編號；loc 為地塊內的位置、size 為地塊大小（公尺）、fq 為像素在兩軸涵蓋的寬度
vec2 isleLot(vec2 p, float zone, vec2 wl, float vary, vec4 grad, out vec2 loc, out vec2 size, out vec2 fq) {
  vec2 id, dir;
  vec2 q = tdZone(p, zone, id, dir);
  fq = tdAxisFw(dir, grad);
  float row = floor(q.y / wl.y);
  float w = wl.x * (1.0 - vary + 2.0 * vary * tdHash(vec2(row, id.x * 7.0 + id.y)));
  float x = q.x + tdHash(vec2(row + 3.0, id.y)) * wl.x * 3.0;
  float col = floor(x / w);
  loc = vec2(x - col * w, q.y - row * wl.y);
  size = vec2(w, wl.y);
  return vec2(col, row) + id * 31.0;
}
float isleEdge(vec2 loc, vec2 size, vec2 half2, vec2 fq) {
  return max(tdBand(min(loc.x, size.x - loc.x), half2.x, fq.x), tdBand(min(loc.y, size.y - loc.y), half2.y, fq.y));
}
// 鬱金香的花色
vec3 isleTulip(float r) {
  if (r < 0.20) return vec3(0.420, 0.030, 0.028);
  if (r < 0.38) return vec3(0.560, 0.390, 0.030);
  if (r < 0.54) return vec3(0.520, 0.150, 0.230);
  if (r < 0.68) return vec3(0.560, 0.180, 0.030);
  if (r < 0.82) return vec3(0.230, 0.055, 0.240);
  return vec3(0.560, 0.540, 0.470);
}
// 圩田：120 × 330 m 的長條地塊，四周是水溝；花田、牧草地、割草地與翻土
vec3 isleFarmNL(vec2 p, float fw, vec4 grad, float n1, float n2, float n3, out float h, out float wet) {
  vec2 loc, size, fq;
  vec2 cell = isleLot(p, 1500.0, vec2(118.0, 330.0), 0.18, grad, loc, size, fq);
  float r = tdHash(cell + 0.5), r2 = tdHash(cell + 61.0);
  float bulbs = step(r, 0.06 + 0.60 * smoothstep(0.46, 0.64, tdNoise(p / 780.0 + 3.0)));
  vec3 c = mix(vec3(0.068, 0.138, 0.028), vec3(0.108, 0.176, 0.040), r2);
  h = 0.0;
  if (bulbs > 0.5) {
    // 每 13 m 一條色帶，帶內為 1.6 m 的花畦
    float bw = size.x / floor(size.x / 13.0), b = floor(loc.x / bw), row;
    float gap = tdRows(loc.x, 1.6, fq.x, row);
    vec3 bloom = isleTulip(tdHash(vec2(b, cell.x + cell.y * 3.0)));
    float leafy = 0.30 + 0.25 * tdHash(vec2(b, cell.y) + 7.0);
    c = mix(bloom, vec3(0.074, 0.130, 0.040), leafy);
    c = mix(c, vec3(0.110, 0.092, 0.062), gap * 0.42);
    c *= 1.0 + (n3 - 0.5) * 0.35 * tdLod(0.35, fw);
    c = mix(c, vec3(0.090, 0.130, 0.044), tdBand(abs(loc.y - size.y * 0.5), 2.2, fq.y));
    h = row * 0.10;
  } else if (r2 < 0.34) {
    // 割草條紋
    c *= 1.0 + 0.16 * clamp(sin(loc.x / 7.0 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(11.0, fq.x);
  } else if (r2 > 0.86) {
    float row;
    float gap = tdRows(loc.x, 1.5, fq.x, row);
    c = mix(vec3(0.120, 0.092, 0.060), vec3(0.070, 0.120, 0.034), 0.35 + 0.35 * r) * (1.0 - 0.35 * gap);
    h = row * 0.12;
  }
  c *= 0.90 + 0.20 * n1 + (n2 - 0.5) * 0.16 * tdLod(2.3, fw);
  // 岸草、水溝；每隔一列為農路
  float bank = isleEdge(loc, size, vec2(4.2), fq), ditch = isleEdge(loc, size, vec2(1.9, 0.0), fq);
  c = mix(c, vec3(0.066, 0.118, 0.028) * (0.85 + 0.3 * n2), bank);
  float lane = tdBand(min(loc.y, size.y - loc.y), 1.8, fq.y);
  c = mix(c, vec3(0.170, 0.140, 0.115), lane);
  ditch *= 1.0 - lane;
  c = mix(c, vec3(0.022, 0.034, 0.030), ditch);
  wet = ditch * tdLod(6.0, fq.x);
  h -= ditch * 0.5 * tdLod(4.0, fq.x);
  return c;
}
// 石砌梯田：沿等高線每 3.4 m 一階；橄欖樹影、葡萄與乾土
vec3 isleFarmGR(vec2 p, float y, float g, float fw, float n1, float n2, float n3, out float h) {
  float lv = (y + (tdNoise(p / 46.0 + 8.0) - 0.5) * 2.2) / 3.4, b = floor(lv), t = fract(lv);
  float r = tdHash(vec2(b, floor(tdNoise(p / 240.0) * 5.0)));
  vec3 soil = mix(vec3(0.232, 0.176, 0.112), vec3(0.186, 0.152, 0.092), n1);
  vec3 c = mix(soil, vec3(0.128, 0.126, 0.058), 0.35 + 0.35 * step(0.55, r));
  // 作物：每 6.5 m 一叢，錯位排列
  vec2 q = mat2(0.829, 0.559, -0.559, 0.829) * p / 6.5;
  q.x += 0.5 * mod(floor(q.y), 2.0);
  vec2 k = floor(q);
  float d = length(fract(q) - 0.5 - (vec2(tdHash(k), tdHash(k + 9.0)) - 0.5) * 0.3) * 6.5;
  float bush = 1.0 - smoothstep(0.9, 2.1, d + (n3 - 0.5) * 0.8);
  float avg = 0.13;
  bush = mix(avg, bush, tdLod(6.5, fw)) * step(0.25, r);
  c = mix(c, vec3(0.060, 0.078, 0.040), bush * 0.9);
  c *= 0.88 + 0.24 * n2;
  // 石牆：只在有坡度處
  float wallM = t * 3.4 / max(g, 0.05);
  float wall = tdBand(wallM - 0.6, 0.55, fw) * smoothstep(0.035, 0.09, g);
  c = mix(c, vec3(0.262, 0.236, 0.196) * (0.75 + 0.5 * n3), wall * 0.85);
  h = bush * 0.8 * tdLod(3.0, fw) + wall * 0.7;
  return c;
}
// 樹籬圍成的田塊：小麥、油菜花、牧草、大麥、翻土
vec3 isleFarmEU(vec2 p, float fw, vec4 grad, float n1, float n2, float n3, out float h) {
  vec2 loc, size, fq;
  vec2 w = p + (vec2(tdNoise(p / 170.0 + 2.0), tdNoise(p / 170.0 + 41.0)) - 0.5) * 60.0;
  vec2 cell = isleLot(w, 820.0, vec2(135.0, 165.0), 0.32, grad, loc, size, fq);
  float r = tdHash(cell + 0.5), r2 = tdHash(cell + 61.0), lines = 0.0;
  vec3 c;
  if (r < 0.26) { c = mix(vec3(0.330, 0.245, 0.092), vec3(0.260, 0.215, 0.078), r2); lines = 1.0; }
  else if (r < 0.40) { c = mix(vec3(0.470, 0.390, 0.036), vec3(0.380, 0.340, 0.040), r2); lines = 1.0; }
  else if (r < 0.72) c = mix(vec3(0.066, 0.122, 0.028), vec3(0.118, 0.158, 0.044), r2);
  else if (r < 0.88) { c = mix(vec3(0.112, 0.178, 0.050), vec3(0.150, 0.190, 0.066), r2); lines = 1.0; }
  else { c = mix(vec3(0.150, 0.102, 0.066), vec3(0.118, 0.084, 0.058), r2); lines = 2.0; }
  h = 0.0;
  float row = 0.0;
  // 農機的輪跡：每 18 m 一對
  if (lines == 1.0) c *= 1.0 - 0.32 * tdBand(abs(abs(fract(loc.x / 18.0) - 0.5) * 18.0 - 0.9), 0.28, fq.x);
  if (lines == 2.0) { c *= 1.0 - 0.35 * tdRows(loc.x, 1.4, fq.x, row); h = row * 0.14; }
  c *= 0.90 + 0.20 * n1 + (n2 - 0.5) * 0.18 * tdLod(2.3, fw) + (n3 - 0.5) * 0.30 * tdLod(0.35, fw);
  // 樹籬：寬窄不一，偶有缺口；旁邊是草邊
  float gate = smoothstep(0.24, 0.34, tdNoise(p / 26.0 + 77.0));
  float hw = 1.5 + 1.5 * n1;
  float verge = isleEdge(loc, size, vec2(4.6), fq), hedge = isleEdge(loc, size, vec2(hw), fq) * gate;
  c = mix(c, vec3(0.092, 0.136, 0.040), verge * 0.8);
  c = mix(c, vec3(0.032, 0.060, 0.018) * (0.7 + 0.7 * n3), hedge);
  h += hedge * (1.4 + n2) * tdLod(3.0, fw);
  return c;
}
// 水梯田與茶園：田階沿等高線，近乎平坦處改為小田塊
vec3 isleFarmJP(vec2 p, float y, float g, float fw, vec4 grad, float n1, float n2, float n3, out float h, out float wet) {
  vec2 loc, size, fq;
  float tea = smoothstep(0.52, 0.56, tdNoise(p / 420.0 + 61.0));
  vec2 cell = isleLot(p, 520.0, vec2(34.0, 24.0), 0.25, grad, loc, size, fq);
  float steep = smoothstep(0.035, 0.07, g);
  float lv = (y + (tdNoise(p / 38.0 + 8.0) - 0.5) * 1.1) / 2.1;
  float b = floor(lv), dm = fract(lv) * 2.1 / max(g, 0.03);
  vec2 id = mix(cell, vec2(b, floor((p.x * 0.7 + p.y * 0.7) / 47.0 + tdHash(vec2(b, 3.0)))), step(0.5, steep));
  float r = tdHash(id + 0.5), r2 = tdHash(id + 61.0), row = 0.0;
  h = 0.0;
  wet = 0.0;
  vec3 c;
  if (tea > 0.5) {
    // 茶畦：1.8 m 一行、修成弧頂
    float gap = tdRows(steep > 0.5 ? dm : loc.y, 1.8, max(fw * 0.7, fq.y), row);
    c = mix(vec3(0.052, 0.112, 0.026), vec3(0.082, 0.148, 0.034), n1) * (0.9 + 0.2 * n3);
    c = mix(c, vec3(0.040, 0.050, 0.024), gap * 0.75);
    h = row * 0.40;
  } else {
    if (r < 0.42) { c = mix(vec3(0.040, 0.052, 0.042), vec3(0.056, 0.080, 0.036), r2); wet = 1.0; }
    else if (r < 0.80) c = mix(vec3(0.094, 0.178, 0.036), vec3(0.128, 0.206, 0.050), r2);
    else c = mix(vec3(0.220, 0.196, 0.072), vec3(0.150, 0.180, 0.056), r2);
    c *= 0.88 + 0.24 * n2;
  }
  float levee = mix(isleEdge(loc, size, vec2(0.55), fq), tdBand(dm - 0.9, 0.9, fw), steep) * (1.0 - tea);
  c = mix(c, vec3(0.076, 0.112, 0.034) * (0.75 + 0.5 * n3), levee);
  wet *= (1.0 - levee) * tdLod(9.0, fw);
  h += levee * 0.4 * tdLod(2.0, fw);
  return c;
}
// 熱帶水梯田：田埂沿等高線彎曲，每 1.7 m 一階；水田、嫩綠秧田與黃熟的田交錯
vec3 isleFarmSEA(vec2 p, float y, float g, float fw, float n1, float n2, float n3, out float h, out float wet) {
  float lv = (y + (tdNoise(p / 54.0 + 8.0) - 0.5) * 3.4 + (tdNoise(p / 19.0 + 3.0) - 0.5) * 0.6) / 1.7;
  float b = floor(lv), t = fract(lv), run = 1.7 / max(g, 0.045);
  // 同一階再以田埂隔成數塊
  float u = (p.x * 0.6 + p.y * 0.8 + (tdNoise(p / 33.0 + 71.0) - 0.5) * 26.0) / 58.0 + tdHash(vec2(b, 3.0)), k = floor(u);
  float r = tdHash(vec2(b, k) + 0.5), r2 = tdHash(vec2(b, k) + 61.0);
  vec3 c;
  wet = 0.0;
  if (r < 0.34) { c = mix(vec3(0.058, 0.080, 0.074), vec3(0.070, 0.112, 0.052), r2); wet = 1.0; }
  else if (r < 0.80) c = mix(vec3(0.076, 0.182, 0.030), vec3(0.146, 0.236, 0.042), r2);
  else c = mix(vec3(0.270, 0.226, 0.070), vec3(0.186, 0.216, 0.058), r2);
  c *= 0.88 + 0.24 * n2;
  float levee = max(tdBand(t * run - 0.7, 0.8, fw), tdBand(abs(fract(u) - 0.5) * 58.0 - 28.6, 0.5, fw) * smoothstep(0.02, 0.05, g));
  // 田坎的陡面：雜草與露出的紅土
  float riser = tdBand((1.0 - t) * run, min(1.4, run * 0.22), fw);
  c = mix(c, mix(vec3(0.060, 0.092, 0.026), vec3(0.150, 0.094, 0.054), smoothstep(0.55, 0.75, n1)), riser * 0.9);
  c = mix(c, vec3(0.082, 0.122, 0.036) * (0.75 + 0.5 * n3), levee);
  wet *= (1.0 - max(levee, riser)) * tdLod(11.0, fw);
  h = (levee * 0.45 - riser * 0.3) * tdLod(2.2, fw);
  return c;
}
// 菜畦與果園、綠洲菜圃（中東）、牧草地（北歐）
vec3 isleFarmBeds(vec2 p, float kind, float fw, vec4 grad, float n1, float n2, float n3, out float h, out float wet) {
  vec2 loc, size, fq;
  vec2 cell = isleLot(p, 480.0, kind < 0.5 ? vec2(46.0, 72.0) : kind < 1.5 ? vec2(17.0, 22.0) : vec2(120.0, 90.0), 0.28, grad, loc, size, fq);
  float r = tdHash(cell + 0.5), r2 = tdHash(cell + 61.0), row = 0.0;
  h = 0.0;
  wet = 0.0;
  vec3 c;
  if (kind < 0.5) {
    c = mix(vec3(0.060, 0.128, 0.028), vec3(0.104, 0.160, 0.038), r2);
    float trench = tdBand(abs(fract(loc.x / 7.6) - 0.5) * 7.6 - 0.0, 0.9, fq.x);
    if (r < 0.62) { c = mix(c, vec3(0.034, 0.044, 0.030), trench); wet = trench * tdLod(4.0, fq.x); }
    c = mix(c, vec3(0.140, 0.100, 0.064), (1.0 - tdBand(abs(fract(loc.x / 1.9) - 0.5) * 1.9, 0.6, fq.x)) * 0.35 * tdLod(1.6, fq.x));
    c = mix(c, vec3(0.150, 0.112, 0.074), isleEdge(loc, size, vec2(1.1), fq));
  } else if (kind < 1.5) {
    c = r < 0.62 ? mix(vec3(0.058, 0.126, 0.026), vec3(0.098, 0.166, 0.040), r2) : vec3(0.240, 0.172, 0.104);
    c *= 1.0 - 0.30 * tdRows(loc.x, 1.1, fq.x, row);
    h = row * 0.06;
    c = mix(c, vec3(0.310, 0.226, 0.140) * (0.8 + 0.4 * n3), isleEdge(loc, size, vec2(0.45), fq));
  } else {
    c = mix(vec3(0.076, 0.138, 0.032), vec3(0.130, 0.168, 0.048), r2);
    if (r < 0.6) c *= 1.0 + 0.15 * clamp(sin(loc.x / 5.0 * 3.14159265) * 4.0, -1.0, 1.0) * tdLod(8.0, fq.x);
    c = mix(c, vec3(0.150, 0.146, 0.136) * (0.65 + 0.7 * n3), isleEdge(loc, size, vec2(0.6), fq) * 0.85);
  }
  c *= 0.88 + 0.24 * n1 + (n2 - 0.5) * 0.22 * tdLod(2.3, fw) + (n3 - 0.5) * 0.30 * tdLod(0.35, fw);
  return c;
}
#endif
`;

/** 接在一般地表細節之後、農地與市街之前：覆寫底色並把 tdLand 的農地、市街歸零，沙灘權重改成逐像素 */
export const ISLE_ALBEDO_GLSL = /* glsl */ `
float isleW = 0.0;
vec3 isleN = vTDNormal;
#ifndef USE_MAP
vec3 isleDx = dFdx(vTDWorld), isleDy = dFdy(vTDWorld);
if (vTDLand.w > 0.015 && vTDLand.w < 0.21) {
  int T = int(vTDLand.w * 42.5 + 0.5) - 1;
  vec3 p = vTDWorld;
  vec3 ng = normalize(vTDNormal);
  vec4 grad = vec4(tdDx, tdDy);
  float fw = tdFw, y = p.y, g = mtnG;
  vec2 q = mat2(0.829, 0.559, -0.559, 0.829) * p.xz;
  float n0 = tdNoise(q / 310.0 + 9.0), nm = tdNoise(q / 64.0 + 21.0);
  // 各尺度取不同方位並以兩層相疊：格點方向一致時，近看會露出方格
  vec2 q2 = mat2(0.545, 0.839, -0.839, 0.545) * q;
  float n1 = mix(0.5, tdNoise(q2 / 13.0 + 4.0), tdLod(13.0, fw)), n2 = mix(0.5, clamp(0.5 + (tdNoise(q / 2.3 + 31.0) + tdNoise(q2 / 1.6 + 63.0) - 1.0) * 0.74, 0.0, 1.0), tdLod(2.3, fw)), n3 = mix(0.5, tdNoise(q / 0.35 + 7.0), tdLod(0.35, fw));
  float patchy = n0 * 0.45 + nm * 0.35 + n1 * 0.20;
  float h = 0.0, rough = 0.02, wet = 0.0;

  // 草地：濕綠到乾黃，加上灌叢
  vec3 lush = vec3(0.066, 0.126, 0.028), dryC = vec3(0.150, 0.150, 0.062), bushC = vec3(0.034, 0.062, 0.018), sand = vec3(0.330, 0.284, 0.205), rockT = vec3(1.0), pave = vec3(0.150, 0.138, 0.112);
  float dry = 0.35, bushy = 0.25, rockAt = 0.80, marble = 0.35;
  if (T == 0) { dry = 0.16; bushy = 0.10; rockAt = 9.0; pave = vec3(0.150, 0.122, 0.098); }
  else if (T == 1) { lush = vec3(0.104, 0.118, 0.046); dryC = vec3(0.262, 0.214, 0.122); bushC = vec3(0.046, 0.058, 0.026); sand = vec3(0.300, 0.266, 0.222); dry = 0.80; bushy = 0.52; rockAt = 0.60; marble = 0.6; pave = vec3(0.330, 0.302, 0.256); }
  else if (T == 2) { dry = 0.30; bushy = 0.22; rockAt = 0.70; marble = 0.75; rockT = vec3(1.08, 1.0, 0.86); }
  else if (T == 3) { lush = vec3(0.050, 0.104, 0.026); dry = 0.18; bushy = 0.42; rockAt = 0.98; sand = vec3(0.262, 0.240, 0.200); pave = vec3(0.176, 0.150, 0.118); }
  else if (T == 4) { lush = vec3(0.064, 0.106, 0.030); dryC = vec3(0.134, 0.106, 0.058); bushC = vec3(0.076, 0.044, 0.046); dry = 0.52; bushy = 0.40; rockAt = 0.78; marble = 0.8; sand = vec3(0.236, 0.226, 0.204); pave = vec3(0.140, 0.136, 0.126); }
  else if (T == 5) { lush = vec3(0.070, 0.124, 0.030); dryC = vec3(0.330, 0.290, 0.200); dry = 0.24; bushy = 0.55; rockAt = 9.0; sand = vec3(0.640, 0.566, 0.436); pave = vec3(0.420, 0.372, 0.290); }
  else if (T == 6) { lush = vec3(0.050, 0.112, 0.024); dry = 0.20; bushy = 0.40; rockAt = 0.80; marble = 1.0; rockT = vec3(1.06, 1.02, 0.92); sand = vec3(0.420, 0.366, 0.270); pave = vec3(0.196, 0.142, 0.096); }
  else if (T == 7) { lush = vec3(0.110, 0.116, 0.052); sand = vec3(0.420, 0.286, 0.160); rockAt = 0.72; marble = 0.4; rockT = vec3(1.60, 1.12, 0.74); pave = vec3(0.330, 0.246, 0.158); }

  float dk = smoothstep(0.30, 0.75, patchy + (dry - 0.5) * 0.9);
  vec3 c = mix(lush, dryC, dk);
  // 灌叢由三種尺度疊成，邊緣破碎；大尺度只決定疏密，避免出現迷彩般的圓斑
  float na = mix(0.5, tdNoise(vec2(q2.y, -q2.x) / 27.0 + 15.0), tdLod(27.0, fw));
  float bush = smoothstep(0.47, 0.66, nm * 0.16 + na * 0.26 + n1 * 0.34 + n2 * 0.24 + (n0 - 0.5) * 0.22 + (bushy - 0.35) * 0.45);
  c = mix(c, bushC, bush * 0.72);
  c *= 0.92 + 0.16 * n1 + (n2 - 0.5) * 0.34 + (n3 - 0.5) * 0.46;
  h = (n2 - 0.5) * 0.12 + (n3 - 0.5) * 0.05 + bush * 0.7 * tdLod(4.0, fw);
  if (T == 1) {
    // 乾草坡上一叢叢的矮灌木：每 3.1 m 一格、位置與大小不一，疏密隨大尺度變化
    vec2 sq = q2 / 3.1, sk = floor(sq);
    float sr = tdHash(sk + 17.0), on = step(sr, 0.20 + 0.55 * smoothstep(0.35, 0.68, na * 0.6 + n1 * 0.4));
    float sd = length(fract(sq) - 0.5 - (vec2(tdHash(sk + 3.0), tdHash(sk + 11.0)) - 0.5) * 0.44) * 3.1;
    float shrub = (1.0 - smoothstep(0.35 + 0.65 * sr, 0.75 + 0.95 * sr, sd + (n3 - 0.5) * 0.5)) * on * tdLod(3.1, fw);
    c = mix(c, mix(vec3(0.058, 0.070, 0.034), vec3(0.112, 0.112, 0.062), tdHash(sk + 29.0)), shrub * 0.85);
    h += shrub * 0.45;
  }

  float seed = clamp(vColor.r, 0.0, 1.0);
  float forest = smoothstep(0.35, 0.65, seed + (nm - 0.5) * 0.7 + (n1 - 0.5) * 0.35);
  if (T == 7) {
    // 沙漠：沙丘的風紋、背風坡較亮；平坦低處露出礫石與零星灌叢
    float crest = clamp((ng.x * 0.55 + ng.z * 0.35) * 2.4 + 0.5, 0.0, 1.0);
    vec3 d = sand * mix(vec3(0.90, 0.86, 0.80), vec3(1.10, 1.06, 1.00), crest) * (0.94 + 0.12 * n0);
    float w1 = q.x + (nm - 0.5) * 34.0 + (n1 - 0.5) * 5.0;
    float rip = sin(w1 / 7.5 * 6.2831853) * tdLod(9.0, fw) * 0.6 + sin((w1 + (n2 - 0.5) * 0.8) / 0.55 * 6.2831853) * tdLod(0.9, fw) * 0.4;
    d *= 1.0 + rip * 0.07 + (n3 - 0.5) * 0.16;
    float gravel = smoothstep(0.52, 0.70, patchy + 0.10 - g * 1.2) * smoothstep(3.0, 6.0, y);
    vec3 gr = vec3(0.236, 0.178, 0.122) * (0.80 + 0.35 * n2 + 0.5 * (n3 - 0.5));
    d = mix(d, gr, gravel * 0.75);
    float scrub = smoothstep(0.72, 0.80, n1 * 0.55 + n2 * 0.45) * smoothstep(0.40, 0.60, n0) * (1.0 - smoothstep(0.10, 0.25, g));
    c = mix(d, vec3(0.110, 0.104, 0.056), scrub * 0.8);
    h = rip * 0.10 + (n3 - 0.5) * 0.04 + scrub * 0.4;
    rough = 0.03;
  }

  // 樹林：樹木繪製範圍外畫林冠，範圍內是林下
  vec3 nrm = ng;
  if (forest > 0.004) {
    vec2 t;
    vec2 cn = uMtnReady > 0.5 ? mtnCanopy(p.xz, isleDx.xz, isleDy.xz, t) : vec2(0.9 + 0.3 * n1, 0.0);
    if (uMtnReady < 0.5) t = vec2(0.0);
    vec3 leaf = T == 1 ? vec3(0.056, 0.072, 0.032) : T == 4 ? vec3(0.030, 0.056, 0.026) : T == 6 ? vec3(0.040, 0.092, 0.022) : T == 5 ? vec3(0.062, 0.112, 0.028) : vec3(0.040, 0.078, 0.022);
    vec3 canopy = leaf * vec3(1.0 + cn.y * 0.55, 1.0 + cn.y * 0.16, 1.0 - cn.y * 0.25) * cn.x * (0.88 + 0.24 * n0);
    // 櫻嶼的林冠夾雜成片的山櫻
    if (T == 3) canopy = mix(canopy, vec3(0.440, 0.262, 0.290) * (0.55 + 0.45 * cn.x), smoothstep(0.60, 0.74, nm * 0.55 + n1 * 0.45) * smoothstep(0.40, 0.62, n0) * 0.75);
    float under = uMtnTree > 0.0 ? 1.0 - smoothstep(uMtnTree * 0.45, uMtnTree * 0.95, tdDist) : 0.0;
    canopy *= mix(1.0, 0.72, under);
    c = mix(c, canopy, forest);
    h *= 1.0 - forest * 0.6;
    nrm = normalize(mix(ng, normalize(vec3(ng.x * 0.72 + t.x, ng.y, ng.z * 0.72 - t.y)), forest));
    isleW = forest;
  }

  // 農園
  float farm = smoothstep(0.42, 0.58, vTDLand.x + (nm - 0.5) * 0.30) * (1.0 - smoothstep(0.42, 0.62, g)) * smoothstep(1.2, 2.0, y);
  if (farm > 0.004) {
    float fh = 0.0, fwet = 0.0;
    vec3 fc = T == 0 ? isleFarmNL(p.xz, fw, grad, n1, n2, n3, fh, fwet)
      : T == 1 ? isleFarmGR(p.xz, y, g, fw, n1, n2, n3, fh)
      : T == 2 ? isleFarmEU(p.xz, fw, grad, n1, n2, n3, fh)
      : T == 3 ? isleFarmJP(p.xz, y, g, fw, grad, n1, n2, n3, fh, fwet)
      : T == 6 ? isleFarmSEA(p.xz, y, g, fw, n1, n2, n3, fh, fwet)
      : isleFarmBeds(p.xz, T == 7 ? 1.0 : T == 4 ? 2.0 : 0.0, fw, grad, n1, n2, n3, fh, fwet);
    c = mix(c, fc, farm);
    h = mix(h, fh, farm);
    wet = max(wet, fwet * farm);
    isleW *= 1.0 - farm;
  }

  // 聚落的空地：壓實的土、碎石與雜草；街道與廣場另由用地地面圖畫出
  float town = smoothstep(0.30, 0.70, vTDLand.y + (nm - 0.5) * 0.35);
  if (town > 0.004) {
    float bare = smoothstep(0.34, 0.66, n1 * 0.55 + n2 * 0.25 + nm * 0.20 + (T == 7 || T == 5 ? 0.35 : T == 1 ? 0.02 : T == 0 || T == 2 ? -0.10 : 0.04));
    vec3 tc = mix(c, pave * (0.84 + 0.20 * n2 + 0.24 * (n3 - 0.5)), bare);
    c = mix(c, tc, town);
    h = mix(h, (n3 - 0.5) * 0.03 + (n2 - 0.5) * 0.06, town * bare);
    isleW *= 1.0 - town;
  }

  // 高處：北歐殘雪與碎石、火山灰山頂
  if (T == 4) {
    float high = smoothstep(210.0, 330.0, y + (nm - 0.5) * 90.0);
    c = mix(c, vec3(0.158, 0.152, 0.142) * (0.75 + 0.5 * n2), high * smoothstep(0.35, 0.60, n1 * 0.6 + nm * 0.4 + 0.12));
    float snow = smoothstep(0.55, 0.66, nm * 0.5 + n0 * 0.3 + n1 * 0.2 + (y - 330.0) / 420.0 - g * 0.10) * smoothstep(250.0, 330.0, y);
    c = mix(c, vec3(0.700, 0.730, 0.770), snow);
    isleW *= 1.0 - max(high, snow);
  }
  if (T == 3) {
    float ash = smoothstep(190.0, 265.0, y + (nm - 0.5) * 80.0 + (n1 - 0.5) * 30.0);
    c = mix(c, mix(vec3(0.128, 0.100, 0.082), vec3(0.168, 0.120, 0.092), nm) * (0.76 + 0.48 * n2), ash);
    isleW *= 1.0 - ash;
  }

  // 沙灘：以高度與岸型逐像素決定；沙的細節由 terrainCoast.ts 疊上
  float shore = y + (nm - 0.5) * 1.1 + (n1 - 0.5) * 0.7;
  float sandy = smoothstep(0.34, 0.60, vTDLand.z + (nm - 0.5) * 0.25);
  float beach = sandy * (1.0 - smoothstep(1.55, 2.45, shore)) * (1.0 - smoothstep(0.16, 0.34, g));
  if (y < 0.0) beach = 1.0;
  // 岩岸與堤岸：水線附近的濕岩、藻帶與漂石；低平的圩田與河口只到水線邊緣
  float reefTop = mix(0.55, 2.6, smoothstep(0.06, 0.26, g)), flatW = 1.0 - smoothstep(0.035, 0.085, g);
  float reefW = (1.0 - beach) * (1.0 - smoothstep(reefTop, reefTop + 0.8, shore)) * (T == 7 ? 0.0 : 1.0) * (1.0 - vTDLand.y) * (1.0 - flatW);
  // 平緩的泥灘：濕泥、積水與草澤
  float mud = (1.0 - beach) * flatW * (1.0 - smoothstep(0.55, 1.25, shore)) * (1.0 - vTDLand.y);
  c = mix(c, mix(vec3(0.098, 0.082, 0.060), vec3(0.074, 0.098, 0.040), smoothstep(0.42, 0.58, n1 * 0.6 + n2 * 0.4 + shore * 0.12)), mud);
  wet = max(wet, mud * (1.0 - smoothstep(0.35, 0.60, n1)) * 0.6);
  isleW *= 1.0 - mud;

  // 岩壁
  float st = (tdNoise(vec2(p.z / 38.0, y / 210.0) + 11.0) + tdNoise(vec2(p.x / 38.0, y / 210.0) + 23.0)) * 0.5;
  float rk = smoothstep(0.0, 0.30, g - rockAt + (nm - 0.5) * 0.35 + (st - 0.5) * 0.40);
  rk = max(rk, smoothstep(0.25, 0.75, reefW + (n1 - 0.5) * 0.5));
  if (rk > 0.004) {
    vec3 nr = ng;
    float cav = 0.5;
    vec3 rc = uMtnReady > 0.5 ? mtnRock(p, nr, isleDx, isleDy, marble, cav) : vec3(0.170, 0.160, 0.142) * (0.7 + 0.6 * n2);
    rc *= rockT;
    if (T == 5) {
      // 珊瑚礫石堤：灰白的碎塊，縫隙較深
      rc = mix(vec3(0.240, 0.218, 0.182), vec3(0.500, 0.456, 0.380), n2) * (0.66 + 0.68 * n3);
    } else if (T == 1) {
      // 火山口崖面：灰、赭紅、米白的堆積層，層面略有起伏
      float s = y + (tdNoise(p.xz / 130.0 + 5.0) - 0.5) * 16.0 + (n1 - 0.5) * 2.0;
      float a = tdNoise(vec2(s / 9.0, 3.0)), b = tdNoise(vec2(s / 3.1, 9.0));
      vec3 layer = mix(vec3(0.62, 0.56, 0.52), vec3(1.30, 0.72, 0.50), smoothstep(0.45, 0.70, a));
      layer = mix(layer, vec3(1.95, 1.78, 1.48), smoothstep(0.58, 0.78, b) * smoothstep(40.0, 85.0, s));
      rc *= layer;
    } else if (T == 7) {
      rc *= mix(vec3(0.82), vec3(1.18, 1.10, 1.02), smoothstep(0.35, 0.65, tdNoise(vec2((y + nm * 5.0) / 3.4, 3.0))));
    } else if (T == 6) {
      // 石灰岩：垂直的水痕
      float streak = tdNoise(vec2((p.x + p.z) / 5.0, y / 60.0) + 3.0) * 0.6 + tdNoise(vec2((p.x - p.z) / 2.1, y / 30.0)) * 0.4;
      rc *= mix(vec3(0.50, 0.50, 0.48), vec3(1.22, 1.16, 1.04), smoothstep(0.30, 0.66, streak));
    }
    // 岩階長草；沙漠除外
    float ledge = T == 7 ? 0.0 : smoothstep(0.34, 0.62, nr.y + (n2 - 0.5) * 0.3 - 0.05) * (1.0 - smoothstep(0.0, 0.8, reefW));
    float w = smoothstep(0.25, 0.60, rk * 1.3 - ledge * 0.55 + (cav - 0.5) * 1.6 * rk * (1.0 - rk));
    // 水線的藻帶與浪濕的深色岩面
    float tide = 1.0 - smoothstep(0.5, 1.9, y + (n1 - 0.5) * 0.9);
    rc *= mix(vec3(1.0), vec3(0.40, 0.42, 0.36), tide);
    c = mix(c, rc, w);
    rough = mix(rough, -0.18 * tide, w);
    h *= 1.0 - w;
    nrm = normalize(mix(nrm, nr, w));
    isleW = max(isleW * (1.0 - w), w);
  }
  if (T == 7) sand *= 1.06;
  c = mix(c, sand, beach);
  isleW *= 1.0 - beach;

  diffuseColor.rgb = c;
  tdSat0 = vec3(0.030, 0.080, 0.020); // 夜間城市燈光由聚落的路燈負責，不由顏色猜測
  tdLand = vec4(0.0, 0.0, beach, 0.0);
  tdH = h * uTDStrength;
  tdRough = mix(rough, -0.80, clamp(wet, 0.0, 1.0));
  isleN = nrm;
}
#endif
`;

/** 接在山區地面之後：岩壁與林冠的法線交給共用的法線段處理 */
export const ISLE_NORMAL_GLSL = /* glsl */ `
#ifndef USE_MAP
if (isleW > 0.003) {
  tdMtn = isleW * (1.0 - tdAir);
  mtnN = isleN;
}
#endif
`;
