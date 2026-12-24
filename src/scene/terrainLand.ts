/**
 * 第五輪：農地與市街的地面（地形片段著色器的一部分，由 terrainDetail.ts 併入）。
 *
 * 衛星影像約 9.8 m／像素，平原在低空看起來是一片偏白的模糊色塊。這裡依地表分類（頂點屬性 aLand：
 * x＝農地、y＝市街）即時畫出地面，不新增貼圖：
 * - 農地：約 600 m 的田區各有方向，切成長約 58 m、寬 15～29 m 的田塊；作物分為稻田（青綠、嫩綠、金黃）、
 *   灌水田（低粗糙度，會反射天空）、收割後、菜畦、休耕、翻土；田埂與每隔一列的農路。
 * - 離島旱地（第六輪；aLand.w）：澎湖多為休耕的乾草地、灌叢與石牆圍起的小塊旱作，金門為高粱與小麥；沒有灌水田。
 * - 港區（第六輪補修八；x、y 皆為 1）：分塊澆置的混凝土與柏油堆場，有伸縮縫、油漬、輪胎痕與褪色標線。
 * - 市街：近處為混凝土、柏油、雜草、泥土拼成的地坪；市中心（第七輪，uTDCore）以停車場、水泥地與連鎖磚為主，大樓商業區為石板鋪面；超過市郊房屋繪製距離（uTDTown）後改畫屋頂。
 * - 衛星影像的大範圍明暗保留；偏白的色調在所有距離都往作物與鋪面的平均色收斂，遠近才不會有色環。
 *
 * 田塊尺寸、作物比例與顏色為一般理解與視覺調校值，需驗證；遊戲世界水平比例為 0.5，田塊尺寸已相應縮小。
 */

import { FIELD, FIELD_EDGE } from './fieldGrid';

const f = (v: number) => v.toFixed(3);

export const LAND_PARS_GLSL = /* glsl */ `
// 區塊方向：把平面切成邊界彎曲的大區，回傳旋轉後的區內座標，id 為區塊編號、dir 為區內 x 軸的方向
vec2 tdZone(vec2 p, float size, out vec2 id, out vec2 dir) {
  vec2 w = p + (vec2(tdNoise(p / 260.0 + 2.7), tdNoise(p / 260.0 + 88.1)) - 0.5) * size * 0.45;
  id = floor(w / size);
  float a = (tdHash(id + 5.0) - 0.5) * 1.9;
  float c = cos(a), s = sin(a);
  dir = vec2(c, s);
  return vec2(c * p.x + s * p.y, c * p.y - s * p.x) + tdHash(id + 9.0) * 700.0;
}

// 每個像素沿區內 x、y 軸各涵蓋幾公尺。低角度斜看時兩軸可相差十倍，行距與田埂要用垂直於線條的那一軸判斷
vec2 tdAxisFw(vec2 dir, vec4 grad) {
  vec2 perp = vec2(-dir.y, dir.x);
  return max(vec2(length(vec2(dot(dir, grad.xy), dot(dir, grad.zw))), length(vec2(dot(perp, grad.xy), dot(perp, grad.zw)))), 1e-3);
}

// 帶狀線條（中心距 d、半寬 w）在寬 fw 的像素內所占比例；比像素細時自然變淡，不會斷成虛線
float tdBand(float d, float w, float fw) {
  float f = max(fw * 1.25, 0.08);
  return clamp((min(d + 0.5 * f, w) - max(d - 0.5 * f, -w)) / f, 0.0, 1.0);
}

// 行距（週期 period 公尺）的溝：每行不到約 2.5 個像素就收斂到平均值（半波整流正弦的平均 1/π），不產生摩爾紋。
// h 回傳高度（−1～1）；法線由高度的螢幕導數算出，需要更多像素才畫
float tdRows(float x, float period, float fw, out float h) {
  float s = sin(x / period * 6.2831853), f = fw / period;
  h = s * (1.0 - smoothstep(0.08, 0.24, f));
  return mix(0.3183, max(-s, 0.0), 1.0 - smoothstep(0.16, 0.40, f));
}

// 雜訊值與其對 p 的偏導數
vec3 tdNoiseD(vec2 p) {
  vec2 i = floor(p), t = fract(p);
  vec2 u = t * t * (3.0 - 2.0 * t), du = 6.0 * t * (1.0 - t);
  float a = tdHash(i), b = tdHash(i + vec2(1.0, 0.0)), c = tdHash(i + vec2(0.0, 1.0)), d = tdHash(i + vec2(1.0, 1.0));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}

// 田區：同 tdZone，另外算出到兩組交界線的距離（s，公尺，正值在座標較大的一側）與像素沿法線涵蓋的寬度（sw）。
// 交界的位置與 fieldGrid.ts 的 fieldCoord 相同（樹列依此種植）
vec2 tdFieldZone(vec2 p, vec4 grad, out vec2 id, out vec2 dir, out vec2 s, out vec2 sw) {
  vec3 nx = tdNoiseD(p / ${f(FIELD.wave)} + ${f(FIELD.seedX)}), ny = tdNoiseD(p / ${f(FIELD.wave)} + ${f(FIELD.seedY)});
  vec2 w = p + (vec2(nx.x, ny.x) - 0.5) * ${f(FIELD.warp)};
  id = floor(w / ${f(FIELD.size)});
  vec2 t = w / ${f(FIELD.size)} - id;
  vec2 gx = vec2(1.0, 0.0) + nx.yz * ${f(FIELD.warp / FIELD.wave)}, gy = vec2(0.0, 1.0) + ny.yz * ${f(FIELD.warp / FIELD.wave)};
  float lx = max(length(gx), 0.3), ly = max(length(gy), 0.3);
  s = (t - step(0.5, t)) * ${f(FIELD.size)} / vec2(lx, ly);
  gx /= lx;
  gy /= ly;
  sw = max(vec2(length(vec2(dot(gx, grad.xy), dot(gx, grad.zw))), length(vec2(dot(gy, grad.xy), dot(gy, grad.zw)))), 1e-3);
  float a = (tdHash(id + 5.0) - 0.5) * 1.9;
  float c = cos(a), n = sin(a);
  dir = vec2(c, n);
  return vec2(c * p.x + n * p.y, c * p.y - n * p.x) + tdHash(id + 9.0) * 700.0;
}

// 農地：回傳顏色；vis 可見程度（遠處淡出）、h 高度（公尺）、wet 水面程度（1＝平靜水面）
vec3 tdFarmland(vec2 pos, float fw, vec4 grad, float vis, out float h, out float wet) {
  vec2 id, dir, es, ew;
  vec2 q = tdFieldZone(pos, grad, id, dir, es, ew);
  vec2 fq = tdAxisFw(dir, grad);
  float zone = tdHash(id + 21.0);
  // 田塊：列高 58 m，每列內切成條；相鄰兩條常種同一種作物
  float row = floor(q.y / 58.0);
  float fy = q.y - row * 58.0;
  float wid = 15.0 + 14.0 * tdHash(vec2(row, id.x * 7.0 + id.y));
  float qx = q.x + tdHash(vec2(row + 3.0, id.y)) * 60.0;
  float col = floor(qx / wid);
  float fx = qx - col * wid;
  vec2 cell = vec2(col, row) + id * 31.0;
  float r1 = tdHash(vec2(floor(col * 0.5), row) + id * 31.0 + 0.5);
  float r2 = tdHash(cell + 61.0);
  float r3 = tdHash(cell + 17.0);
  // 作物：各田區的主要作物略有不同
  float k = fract(r1 * 0.8 + zone * 0.35);
  vec3 c = vec3(0.066, 0.140, 0.026);
  float lines = 0.0; // 行距（公尺）；0 = 沒有明顯的行
  wet = 0.0;
  if (k < 0.34) { c = mix(c, vec3(0.090, 0.165, 0.034), r2); lines = 0.6; }
  else if (k < 0.52) { c = mix(vec3(0.118, 0.200, 0.046), vec3(0.150, 0.215, 0.055), r2); lines = 0.6; }
  else if (k < 0.62) { c = mix(vec3(0.235, 0.215, 0.066), vec3(0.185, 0.200, 0.058), r2); }
  else if (k < 0.71) { c = mix(vec3(0.046, 0.052, 0.036), vec3(0.060, 0.092, 0.036), r2); wet = 1.0; lines = 0.9; }
  else if (k < 0.80) { c = mix(vec3(0.215, 0.178, 0.105), vec3(0.165, 0.150, 0.078), r2); lines = 0.6; }
  else if (k < 0.90) { c = mix(vec3(0.080, 0.150, 0.036), vec3(0.055, 0.110, 0.050), r2); lines = 1.6; }
  else if (k < 0.96) { c = mix(vec3(0.098, 0.130, 0.046), vec3(0.140, 0.142, 0.066), r2); }
  else { c = vec3(0.128, 0.092, 0.058); lines = 1.6; }
  // 田內生長不均與細部顆粒
  float n1 = tdNoise(q / 9.0 + 4.0), n2 = tdNoise(q / 1.7 + 31.0), n3 = tdNoise(q / 0.35 + 7.0);
  float l2 = tdLod(1.7, fw), l3 = tdLod(0.35, fw);
  c *= 0.86 + 0.28 * mix(0.5, n1, tdLod(9.0, fw)) + (n2 - 0.5) * 0.26 * l2 + (n3 - 0.5) * 0.45 * l3;
  // 行距：菜畦與插秧行
  float ln = 0.0;
  if (lines > 0.0) {
    float furrow = tdRows(fx + (n1 - 0.5) * 0.25, lines, fq.x, ln);
    vec3 gap = wet > 0.0 ? vec3(0.048, 0.052, 0.040) : vec3(0.105, 0.080, 0.050);
    c = mix(c, gap, furrow * (lines > 1.0 ? 0.65 : 0.28));
  }
  h = ln * (lines > 1.0 ? 0.10 : 0.03) + (n3 - 0.5) * 0.05 * l3 * (1.0 - wet);
  // 田埂（0.45 m 半寬）與每隔一列的農路（1.5 m 半寬，水泥）
  float dx = min(fx, wid - fx), dy = min(fy, 58.0 - fy);
  float lane = mod(fy < 29.0 ? row : row + 1.0, 2.0) < 0.5 ? 1.0 : 0.0;
  float ridge = max(tdBand(dx, 0.45, fq.x), tdBand(dy, 0.45, fq.y));
  float road = lane * tdBand(dy, 1.5, fq.y);
  vec3 ridgeC = mix(vec3(0.082, 0.118, 0.036), vec3(0.150, 0.128, 0.078), n1 * 0.7 + (n2 - 0.5) * 0.4 * l2);
  c = mix(c, ridgeC, ridge * 0.9);
  c = mix(c, vec3(0.215, 0.208, 0.190) * (0.85 + 0.3 * n2), road);
  float edge = max(ridge, road);
  // 田埂比像素細時不再墊高：斜面只落在零星像素上，會變成一串亮點
  h = mix(h, 0.22 * max(ridge * tdLod(1.6, max(fq.x, fq.y)), road * tdLod(4.0, fq.y)), edge);
  // 田區交界：農路、內面工渠道與路肩草地，田塊在此收邊
  vec2 bank = vec2(tdBand(es.x - ${f((FIELD_EDGE.canal + FIELD_EDGE.trees) / 2)}, ${f((FIELD_EDGE.canal - FIELD_EDGE.trees) / 2 + 1.9)}, ew.x), tdBand(es.y - ${f((FIELD_EDGE.canal + FIELD_EDGE.trees) / 2)}, ${f((FIELD_EDGE.canal - FIELD_EDGE.trees) / 2 + 1.9)}, ew.y));
  float verge = max(bank.x, bank.y);
  if (verge > 0.001) {
    vec2 dc = es - ${f(FIELD_EDGE.canal)};
    vec2 lined = vec2(tdBand(dc.x, ${f(FIELD_EDGE.water + FIELD_EDGE.wall)}, ew.x), tdBand(dc.y, ${f(FIELD_EDGE.water + FIELD_EDGE.wall)}, ew.y));
    vec2 water = vec2(tdBand(dc.x, ${f(FIELD_EDGE.water)}, ew.x), tdBand(dc.y, ${f(FIELD_EDGE.water)}, ew.y));
    vec2 way = vec2(tdBand(es.x, ${f(FIELD_EDGE.road)}, ew.x), tdBand(es.y, ${f(FIELD_EDGE.road)}, ew.y));
    float rd = max(way.x, way.y), wl = max(lined.x, lined.y) * (1.0 - rd), wt = max(water.x, water.y) * (1.0 - rd);
    vec3 e = mix(vec3(0.078, 0.120, 0.036), vec3(0.140, 0.132, 0.068), n1 * 0.6 + (n2 - 0.5) * 0.7 * l2) * (1.0 + (n3 - 0.5) * 0.5 * l3);
    e = mix(e, vec3(0.200, 0.194, 0.178) * (0.85 + 0.3 * n2), wl);
    e = mix(e, vec3(0.030, 0.042, 0.034), wt);
    // 農路多為水泥路面，部分為柏油；輪跡之間較暗
    vec3 pave = mix(vec3(0.205, 0.198, 0.180), vec3(0.098, 0.098, 0.096), step(0.62, tdNoise(pos / 900.0 + 5.0))) * (0.86 + 0.26 * n2);
    e = mix(e, pave, rd);
    c = mix(c, e, verge);
    h = mix(h, (n3 - 0.5) * 0.10 * l3 * (1.0 - rd) * (1.0 - wl) - 0.35 * wt * tdLod(3.0, max(ew.x, ew.y)), verge);
    edge = max(edge * (1.0 - verge), verge * (1.0 - wt));
    if (wt > 0.5) wet = 1.0;
  }
  // 水面不是全有就是全無，遠處逐塊失去水光（各田塊的距離不同）：粗糙度停在中間值時，逆光會整片泛白。
  // 風吹皺的地方反射略散（0.93），平靜處接近鏡面（1）；再粗糙的話，離太陽倒影 15 度外仍會泛白
  if (wet > 0.0) wet = step(edge, 0.5) * smoothstep(0.0, 0.12, tdLod(26.0, fw) * vis * 1.12 - r2) * mix(1.0, 0.93, smoothstep(0.35, 0.75, tdNoise(pos / 46.0 + r3 * 9.0)));
  // 看不清單一田塊時回到田區的平均色：各區的作物與成熟程度不同，遠看仍有深淺
  vec3 mean = mix(vec3(0.096, 0.146, 0.044), vec3(0.134, 0.146, 0.058), zone) * (0.88 + 0.24 * tdHash(id + 77.0));
  return mix(mix(vec3(0.112, 0.146, 0.050), mean, tdLod(300.0, fw)), c, tdLod(26.0, fw));
}

// 離島旱地：dry 1＝澎湖（九成休耕）、0.5＝金門（高粱、小麥、花生輪作）。回傳顏色；h 高度（公尺）
vec3 tdDryland(vec2 pos, float fw, vec4 grad, float dry, out float h) {
  vec2 id, dir;
  vec2 q = tdZone(pos, 420.0, id, dir);
  vec2 fq = tdAxisFw(dir, grad);
  float isle = step(0.75, dry); // 1＝澎湖
  // 地塊：澎湖小（約 12～20 × 26 m），金門較大（約 20～34 × 46 m）
  float len = mix(46.0, 26.0, isle);
  float row = floor(q.y / len);
  float fy = q.y - row * len;
  float wid = mix(20.0, 12.0, isle) + mix(14.0, 8.0, isle) * tdHash(vec2(row, id.x * 7.0 + id.y));
  float qx = q.x + tdHash(vec2(row + 3.0, id.y)) * 60.0;
  float col = floor(qx / wid);
  float fx = qx - col * wid;
  vec2 cell = vec2(col, row) + id * 31.0;
  float r1 = tdHash(cell + 0.5), r2 = tdHash(cell + 61.0), r3 = tdHash(cell + 17.0);
  // 雜訊座標轉向，避免與地塊平行
  vec2 g = mat2(0.829, 0.559, -0.559, 0.829) * pos;
  float n0 = tdNoise(g / 64.0 + 9.0), n1 = tdNoise(g / 13.0 + 4.0), n2 = tdNoise(g / 2.3 + 31.0), n3 = tdNoise(g / 0.35 + 7.0);
  float l1 = tdLod(13.0, fw), l2 = tdLod(2.3, fw), l3 = tdLod(0.35, fw);
  // 休耕地：枯黃與青綠交雜的草地，夾雜深綠灌叢
  float hay = smoothstep(0.30, 0.85, n0 * 0.5 + mix(0.5, n1, l1) * 0.3 + r3 * 0.2);
  vec3 grass = mix(vec3(0.072, 0.100, 0.034), vec3(0.164, 0.142, 0.072), hay);
  float bush = smoothstep(0.50, 0.66, n0 * 0.45 + n1 * 0.35 + mix(0.5, n2, l2) * 0.20) * l1;
  vec3 c = mix(grass, vec3(0.040, 0.066, 0.022), bush * 0.8);
  c *= 1.0 + (n2 - 0.5) * 0.30 * l2 + (n3 - 0.5) * 0.45 * l3;
  h = ((n2 - 0.5) * 0.12 * l2 + (n3 - 0.5) * 0.05 * l3) + bush * 0.7;
  // 耕作中的地塊
  float crop = step(mix(0.30, 0.88, isle), r1);
  if (crop > 0.5) {
    vec3 k;
    float lines = 0.6;
    if (isle > 0.5) {
      k = r2 < 0.45 ? vec3(0.076, 0.136, 0.034) : r2 < 0.75 ? vec3(0.056, 0.104, 0.030) : vec3(0.150, 0.098, 0.062); // 花生、甘藷、翻土
    } else {
      k = r2 < 0.42 ? mix(vec3(0.205, 0.128, 0.052), vec3(0.150, 0.090, 0.044), r3) // 結穗的高粱
        : r2 < 0.66 ? mix(vec3(0.255, 0.205, 0.082), vec3(0.215, 0.190, 0.070), r3) // 熟黃的小麥
        : r2 < 0.84 ? vec3(0.082, 0.146, 0.036) : vec3(0.170, 0.094, 0.056); // 幼苗、紅土
    }
    float ln;
    k = mix(k, vec3(0.135, 0.088, 0.054), tdRows(fx + (n1 - 0.5) * 0.25, lines, fq.x, ln) * 0.45);
    k *= 0.88 + 0.24 * mix(0.5, n1, l1) + (n2 - 0.5) * 0.24 * l2 + (n3 - 0.5) * 0.40 * l3;
    c = k;
    h = ln * 0.06 + (n3 - 0.5) * 0.05 * l3;
  }
  // 地界：澎湖為擋風的石牆（部分倒塌），金門為草埂
  float keep = mix(1.0, smoothstep(0.35, 0.55, n1 * 0.5 + r3 * 0.5), isle);
  float wall = max(tdBand(min(fx, wid - fx), 0.40, fq.x), tdBand(min(fy, len - fy), 0.40, fq.y)) * keep;
  vec3 wallC = mix(vec3(0.092, 0.110, 0.042), vec3(0.150, 0.142, 0.124) * (0.7 + 0.6 * n3), isle);
  c = mix(c, wallC, wall * 0.85);
  h = mix(h, mix(0.15, 0.32, isle) * tdLod(1.6, max(fq.x, fq.y)), wall);
  return mix(mix(vec3(0.150, 0.132, 0.062), vec3(0.100, 0.108, 0.046), isle), c, tdLod(19.0, fw));
}

// 市中心的程度：最近幾座城市中心附近為 1，往外圍降到 0
float tdTownCore(vec2 pos) {
  float k = 0.0;
  for (int i = 0; i < 3; i++) {
    vec3 c = uTDCore[i];
    if (c.z > 0.0) k = max(k, 1.0 - smoothstep(c.z * 0.60, c.z, distance(pos, c.xy)));
  }
  return k;
}

// 石板鋪面（大樓商業區）：0.9 m 方板，每 9 m 一條深色帶，板塊深淺不一
vec3 tdPlazaStone(vec2 q, float n1, float n2, float fw, vec2 fq, out float h) {
  vec2 slab = floor(q / 0.9);
  float tone = tdHash(slab + 7.0), big = tdHash(floor(q / 9.0) + 31.0);
  vec3 c = mix(vec3(0.205, 0.198, 0.184), vec3(0.262, 0.252, 0.232), big);
  c *= 1.0 + (tone - 0.5) * 0.20 * tdLod(0.9, fw);
  vec2 b = abs(fract(q / 9.0 + 0.5) - 0.5) * 9.0;
  float band = max(tdBand(b.x, 0.45, fq.x), tdBand(b.y, 0.45, fq.y));
  c = mix(c, vec3(0.098, 0.096, 0.094), band * 0.72);
  vec2 e = abs(fract(q / 0.9 + 0.5) - 0.5) * 0.9;
  float joint = max(tdBand(e.x, 0.012, fq.x), tdBand(e.y, 0.012, fq.y));
  c *= 1.0 - 0.45 * joint;
  c *= 1.0 - 0.16 * smoothstep(0.55, 0.9, n1 * 0.6 + n2 * 0.4);
  h = -0.006 * joint;
  return c;
}

// 市中心的鋪面：停車場（柏油與白色車格）、水泥地坪（3 m 分割縫）、連鎖磚；r 決定種類
vec3 tdCityPaving(vec2 q, vec2 g, float r, float r2, float n1, float n2, float fw, vec2 fq, out float h) {
  h = 0.0;
  if (r < 0.42) {
    vec3 c = mix(vec3(0.080, 0.081, 0.082), vec3(0.118, 0.117, 0.114), r2);
    // 車格：兩排相對、每格 2.5 × 5 m，中間為車道；格線磨損
    vec2 f = q / vec2(17.0, 23.0) - g;
    float y = f.y * 23.0, row = min(abs(y - 4.0), abs(y - 17.0));
    float line = tdBand(abs(fract(q.x / 2.5 + 0.5) - 0.5) * 2.5, 0.055, fq.x) * step(row, 2.5);
    line = max(line, max(tdBand(row - 2.5, 0.055, fq.y), 0.0) * 0.8);
    c = mix(c, vec3(0.46, 0.45, 0.41), line * smoothstep(0.22, 0.55, n2) * 0.75 * step(0.10, r));
    c *= 1.0 - 0.26 * smoothstep(0.58, 0.9, n1);
    return c;
  }
  if (r < 0.76) {
    vec3 c = mix(vec3(0.185, 0.178, 0.163), vec3(0.138, 0.134, 0.125), r2);
    vec2 e = abs(fract(q / 3.0 + 0.5) - 0.5) * 3.0;
    float joint = max(tdBand(e.x, 0.02, fq.x), tdBand(e.y, 0.02, fq.y));
    h = -0.008 * joint;
    return c * (1.0 - 0.5 * joint) * (1.0 - 0.22 * smoothstep(0.55, 0.88, n1 * 0.5 + n2 * 0.5));
  }
  // 連鎖磚：灰與磚紅交錯的格子
  vec2 k = floor(q / vec2(0.2, 0.1));
  float chk = mod(floor(q.x / 1.2) + floor(q.y / 1.2), 2.0);
  vec3 c = mix(vec3(0.158, 0.150, 0.138), r2 < 0.5 ? vec3(0.165, 0.092, 0.066) : vec3(0.112, 0.110, 0.106), mix(0.5, chk, tdLod(1.2, fw)));
  return c * (1.0 + (tdHash(k) - 0.5) * 0.24 * tdLod(0.2, fw));
}

// 市街地坪：混凝土、柏油、雜草、泥土拼貼；市中心以鋪面為主，只留少數綠地
vec3 tdTownGround(vec2 pos, float fw, vec4 grad, float green, out float h) {
  vec2 id, dir;
  vec2 q = tdZone(pos, 420.0, id, dir);
  float n1 = tdNoise(q / 7.0 + 12.0), n2 = tdNoise(q / 1.1 + 5.0), n3 = tdNoise(q / 0.22 + 3.0);
  float l2 = tdLod(1.1, fw), l3 = tdLod(0.22, fw);
  // 地坪以兩種尺寸的錯位格子切分，邊緣加雜訊
  vec2 g1 = floor(q / vec2(17.0, 23.0) + (n1 - 0.5) * 0.16);
  float r = tdHash(g1 + id * 13.0), r2 = tdHash(g1 + id * 13.0 + 40.0), r3 = tdHash(g1 + id * 13.0 + 90.0);
  vec3 concrete = mix(vec3(0.172, 0.166, 0.152), vec3(0.128, 0.125, 0.117), r2);
  vec3 asphalt = mix(vec3(0.086, 0.087, 0.088), vec3(0.112, 0.111, 0.108), r2);
  vec3 weeds = mix(vec3(0.062, 0.098, 0.032), vec3(0.106, 0.124, 0.052), n1 * 0.6 + r2 * 0.4);
  vec3 soil = mix(vec3(0.142, 0.118, 0.084), vec3(0.112, 0.094, 0.068), r2);
  // 空地成片出現：大尺度雜訊與影像偏綠處多為草地，其餘多為鋪面
  float patchN = tdNoise(q / 120.0 + 50.0);
  float core = tdTownCore(pos);
  float wild = clamp(0.10 + 0.95 * smoothstep(0.45, 0.80, patchN) + green, 0.0, 0.94);
  wild = mix(wild, clamp(0.02 + 0.16 * smoothstep(0.62, 0.86, patchN) + 0.22 * green, 0.0, 0.32), core);
  vec3 far = mix(vec3(0.132, 0.129, 0.120), vec3(0.092, 0.110, 0.050), wild);
  float hp = 0.0;
  vec3 pave = r < 0.62 ? concrete : asphalt;
  if (core > 0.02) {
    vec2 fq = tdAxisFw(dir, grad);
    vec3 city = tdCityPaving(q, floor(q / vec2(17.0, 23.0)), r, r2, n1, n2, fw, fq, hp);
    float plaza = uTDPlaza.z > 0.0 ? 1.0 - smoothstep(uTDPlaza.z * 0.94, uTDPlaza.z, distance(pos, uTDPlaza.xy)) : 0.0;
    if (plaza > 0.01) {
      float h0;
      city = mix(city, tdPlazaStone(q, n1, n2, fw, fq, h0), plaza);
      hp = mix(hp, h0, plaza);
      far = mix(far, vec3(0.205, 0.198, 0.184), plaza * (1.0 - wild));
    }
    pave = mix(pave, city, core);
  }
  vec3 c = r3 < wild ? (r < mix(0.82, 1.0, core) ? weeds : soil) : pave;
  // 牆邊與裂縫的雜草、油漬
  float stain = smoothstep(0.62, 0.95, n1 * 0.6 + n2 * 0.4 * l2 + 0.2 * (1.0 - l2));
  c = mix(c, weeds * 0.9, stain * mix(0.55, 0.10, core));
  c *= 1.0 + (n2 - 0.5) * mix(0.30, 0.16, core) * l2 + (n3 - 0.5) * mix(0.30, 0.20, core) * l3;
  h = (n3 - 0.5) * 0.02 * l3 + (r3 < wild ? (n2 - 0.5) * 0.18 * l2 : hp);
  return mix(far, c, tdLod(15.0, fw));
}

// 港區鋪面：混凝土板（6 m 一塊）與柏油堆場相間，油漬、輪胎痕與褪色標線；沒有貨物的空場
vec3 tdPortGround(vec2 pos, float fw, vec4 grad, out float h) {
  vec2 id, dir;
  vec2 q = tdZone(pos, 520.0, id, dir);
  vec2 fq = tdAxisFw(dir, grad);
  float n1 = tdNoise(q / 13.0 + 6.0), n2 = tdNoise(q / 1.7 + 15.0), n3 = tdNoise(q / 0.24 + 3.0);
  float l1 = tdLod(13.0, fw), l2 = tdLod(1.7, fw), l3 = tdLod(0.24, fw);
  // 堆場分區：列高 64 m，每列寬度不同（44～104 m）並錯開；各區的鋪面與新舊不同
  float row = floor(q.y / 64.0);
  float wid = 44.0 + 60.0 * tdHash(vec2(row, id.x * 7.0 + id.y));
  float qx = q.x + tdHash(vec2(row + 3.0, id.y)) * 90.0;
  vec2 lot = vec2(floor(qx / wid), row);
  vec2 fl = vec2(qx - lot.x * wid, q.y - row * 64.0);
  vec2 el = vec2(min(fl.x, wid - fl.x), min(fl.y, 64.0 - fl.y));
  float r = tdHash(lot + id * 17.0), r2 = tdHash(lot + id * 17.0 + 33.0);
  float asph = step(r, 0.36);
  vec2 slab = floor(q / 6.0);
  float tone = tdHash(slab + id * 5.0);
  vec3 conc = mix(vec3(0.205, 0.197, 0.178), vec3(0.268, 0.258, 0.236), r2) * (1.0 + (tone - 0.5) * 0.16 * tdLod(6.0, fw));
  vec3 tar = mix(vec3(0.112, 0.111, 0.108), vec3(0.160, 0.156, 0.146), r2);
  vec3 c = mix(conc, tar, asph);
  // 伸縮縫與填縫膠
  vec2 e = abs(fract(q / 6.0 + 0.5) - 0.5) * 6.0;
  float joint = max(tdBand(e.x, 0.035, fq.x), tdBand(e.y, 0.035, fq.y)) * (1.0 - asph);
  c = mix(c, vec3(0.060, 0.056, 0.050), joint * 0.8);
  // 車道的輪胎痕：沿區內 x 軸
  float lane = smoothstep(0.52, 0.80, tdNoise(vec2(q.x / 90.0, q.y / 5.5) + 40.0)) * tdLod(5.5, fq.y);
  c *= 1.0 - 0.13 * lane;
  // 油漬與積水痕
  float stain = smoothstep(0.55, 0.85, mix(0.5, n1, l1) * 0.65 + mix(0.5, n2, l2) * 0.35);
  c *= 1.0 - 0.30 * stain;
  // 分區邊的白線與格位線
  float line = max(tdBand(el.x - 1.2, 0.09, fq.x), tdBand(el.y - 1.2, 0.09, fq.y));
  float bay = tdBand(abs(fract(fl.x / 4.0 + 0.5) - 0.5) * 4.0, 0.06, fq.x) * step(abs(fl.y - 32.0), 9.0) * step(0.55, r2);
  c = mix(c, vec3(0.42, 0.40, 0.34), max(line, bay) * smoothstep(0.25, 0.65, n2 * l2 + 0.5 * (1.0 - l2)) * 0.55);
  // 分區交界的雜草與積塵
  float weed = (1.0 - smoothstep(0.4, 3.2, min(el.x, el.y) + (n1 - 0.5) * 3.0)) * smoothstep(0.35, 0.65, n1 * 0.6 + n2 * 0.4) * tdLod(5.0, fw);
  c = mix(c, vec3(0.098, 0.112, 0.052), weed * 0.7);
  // 大尺度的深淺：遠看才不會是一整片同色
  c *= 0.90 + 0.20 * tdNoise(q / 160.0 + 23.0);
  c *= 1.0 + (n2 - 0.5) * 0.14 * l2 + (n3 - 0.5) * 0.22 * l3;
  h = (n3 - 0.5) * 0.012 * l3 - joint * 0.01;
  return mix(vec3(0.178, 0.172, 0.158), c, tdLod(40.0, fw));
}

// 遠處斜看市街時，屋頂與街道大半被外牆擋住：回傳外牆相對於水平面的平均明暗（順光較亮、逆光較暗）。
// 迎風面積比 0.30、天空光 0.25、街道反射光 0.24（相對於日光）為遊戲設定（需驗證）；實際畫出的建築已佔去一部分，故只取七成
float tdWallTone(vec3 v) {
  float h = length(v.xz);
  float k = 0.30 * h / max(v.y, 0.05 * h);
  float sun = uSunState.w, toward = dot(v.xz, uSunState.xz) / max(h, 1.0);
  float wall = sun * (0.64 * max(toward, 0.0) + 0.24 * uSunState.y) + 0.125;
  float ground = sun * uSunState.y + 0.25;
  return mix(1.0, clamp(wall / ground, 0.3, 1.2), 0.7 * k / (1.0 + k));
}

// 遠處的市街屋頂：巷道圍成約 64 × 46 m 的街廓，每個街廓兩排連棟房屋，中間是防火巷。
// 屋頂為混凝土頂、鐵皮加蓋（藍、綠、鏽紅）與紅瓦，夾雜小公園；比像素小的特徵依 tdLod、tdBand 收斂到平均色，不會閃爍
vec3 tdRoofs(vec2 pos, float fw, vec4 grad, out float h) {
  vec2 id, dir;
  vec2 q = tdZone(pos, 420.0, id, dir);
  vec2 fq = tdAxisFw(dir, grad);
  float by = floor(q.y / 46.0);
  float len = 52.0 + 26.0 * tdHash(vec2(by, id.x + 3.0));
  float bx = floor((q.x + tdHash(vec2(by + 7.0, id.y)) * 40.0) / len);
  vec2 f = vec2(q.x + tdHash(vec2(by + 7.0, id.y)) * 40.0 - bx * len, q.y - by * 46.0);
  vec2 block = vec2(bx, by) + id * 23.0;
  float br = tdHash(block + 0.5), side = step(23.0, f.y);
  float wid = 6.5 + 6.0 * tdHash(block + vec2(side * 7.0, 31.0));
  float unit = floor(f.x / wid), fx = f.x - unit * wid;
  vec2 g = vec2(unit + side * 40.0, 0.0) + block * 3.0;
  float r = tdHash(g + 0.5), r2 = tdHash(g + 71.0);
  vec3 c = mix(vec3(0.150, 0.147, 0.138), vec3(0.262, 0.256, 0.240), r2);
  if (r < 0.09) c = mix(vec3(0.070, 0.130, 0.215), vec3(0.100, 0.170, 0.250), r2);
  else if (r < 0.15) c = mix(vec3(0.070, 0.150, 0.110), vec3(0.095, 0.180, 0.125), r2);
  else if (r < 0.27) c = mix(vec3(0.185, 0.082, 0.054), vec3(0.235, 0.112, 0.076), r2);
  // 看不清單棟時，保留各街廓的明暗與紅瓦比例的差異
  vec3 mean = vec3(0.186, 0.177, 0.162) * mix(vec3(1.0), mix(vec3(1.10, 0.95, 0.86), vec3(1.02, 1.03, 1.02), br), tdLod(46.0, fw)) * (1.0 + (br - 0.5) * 0.26 * tdLod(46.0, fw));
  float one = tdLod(wid, max(fq.x, fw * 0.5));
  c = mix(mean, c, one * 0.85);
  float park = step(0.93, br);
  c = mix(c, vec3(0.076, 0.108, 0.042), park * tdLod(46.0, fw));
  // 隔戶牆與防火巷的陰影
  float gap = max(tdBand(min(fx, wid - fx), 0.35, fq.x) * 0.6, tdBand(abs(f.y - 23.0), 0.9, fq.y)) * (1.0 - park);
  c = mix(c, vec3(0.062, 0.062, 0.060), gap * 0.8);
  float avenue = max(tdBand(min(f.x, len - f.x), 2.2, fq.x), tdBand(min(f.y, 46.0 - f.y), 2.8, fq.y));
  c = mix(c, vec3(0.094, 0.094, 0.092), avenue * 0.9);
  // 高低差的明暗由相鄰像素的高度差算出：一棟要涵蓋十個以上的像素才畫，否則整片市街會變成黑白方格
  h = (1.0 - max(gap, avenue)) * (1.0 - park) * (1.0 + 2.0 * r2) * tdLod(wid * 0.30, max(fq.x, fq.y));
  return mix(vec3(0.150, 0.147, 0.136), c, tdLod(30.0, fw));
}
`;

/** 接在一般地表細節之後、機場草皮之前；使用 terrainDetail.ts 已算好的 tdSat0、tdFw、tdDist、tdH、tdRough */
export const LAND_ALBEDO_GLSL = /* glsl */ `
{
  float tdLandN = tdNoise(vTDWorld.xz / 21.0 + 77.0) - 0.5;
  // 分類格為 50 m：以雜訊擾動門檻，邊界才不會是直線與階梯
  // 港區的農地與市街權重皆為 1；其他分類相鄰時兩者之和不超過 1
  float tdYard = clamp(tdLand.x + tdLand.y - 1.0, 0.0, 1.0);
  float tdPortW = smoothstep(0.30, 0.55, tdYard + tdLandN * 0.25);
  float tdFarmW = smoothstep(0.35, 0.65, tdLand.x - tdYard + tdLandN * 0.45) * (1.0 - tdPortW);
  float tdTownW = smoothstep(0.35, 0.65, tdLand.y - tdYard + tdLandN * 0.45) * (1.0 - tdFarmW) * (1.0 - tdPortW);
  float tdFlat = smoothstep(0.90, 0.985, vTDNormal.y);
  float tdLum0 = dot(tdSat0, vec3(0.2126, 0.7152, 0.0722));
  if (tdFarmW * (1.0 - tdAir) > 0.003) {
    // 影像偏暗處為樹叢、竹圍：保留原本的植被細節
    float w = tdFarmW * mix(0.35, 1.0, smoothstep(0.022, 0.055, tdLum0)) * (1.0 - tdAir);
    float dry = vTDLand.w;
    vec3 avg = mix(vec3(0.112, 0.146, 0.050), mix(vec3(0.150, 0.132, 0.062), vec3(0.100, 0.108, 0.046), step(0.75, dry)), step(0.25, dry));
    float tone = clamp(tdLum0 / 0.135, 0.55, 1.75);
    vec3 far = mix(tdSat0, avg * tone, 0.45) * mix(1.0, 0.80, smoothstep(0.16, 0.45, tdLum0));
    vec3 c = far;
    float lh = 0.0, wet = 0.0;
    float f = tdFadeMid * tdFlat;
    if (f > 0.002) {
      vec3 crop = dry > 0.25 ? tdDryland(vTDWorld.xz, tdFwGrass, vec4(tdDx, tdDy), dry, lh) : tdFarmland(vTDWorld.xz, tdFwGrass, vec4(tdDx, tdDy), f, lh, wet);
      c = mix(far, crop * pow(tone, 0.55), 0.82 * f);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, c, w);
    float wn = w * f;
    tdH = mix(tdH, lh * tdFade, wn);
    tdRough = mix(mix(tdRough, 0.02, wn), -0.80, wet * smoothstep(0.42, 0.55, w));
  }
  if (tdPortW * (1.0 - tdAir) > 0.003) {
    float w = tdPortW * (1.0 - tdAir);
    float lh = 0.0;
    // 影像只留明暗：港區影像多為貨櫃與船影，直接鋪在地上像塗鴉
    float tone = clamp(tdLum0 / 0.16, 0.80, 1.20);
    vec3 c = mix(vec3(0.178, 0.172, 0.158), tdPortGround(vTDWorld.xz, tdFwGrass, vec4(tdDx, tdDy), lh), tdFadeMid) * tone;
    diffuseColor.rgb = mix(diffuseColor.rgb, c, w);
    tdH = mix(tdH, lh * tdFade, w);
    tdRough = mix(tdRough, -0.05, w);
  }
  if (tdTownW * (1.0 - tdAir) > 0.003) {
    float w = tdTownW * (1.0 - tdAir);
    float tone = clamp(tdLum0 / 0.24, 0.55, 1.35);
    // 水泥屋頂在影像中偏白：亮處壓暗並略為去飽和
    vec3 far = mix(tdSat0, vec3(0.150, 0.150, 0.138) * tone, 0.40) * mix(1.0, 0.66, smoothstep(0.14, 0.45, tdLum0));
    vec3 c = far;
    float lh = 0.0;
    if (tdFadeMid > 0.002) {
      // 有房屋的範圍內畫地坪，之外畫屋頂
      float roof = smoothstep(uTDTown * 0.80, uTDTown + 1.0, tdDist);
      vec3 g = vec3(0.0);
      float h1 = 0.0, h2 = 0.0;
      float green = 2.2 * clamp((tdSat0.g - max(tdSat0.r, tdSat0.b)) / max(tdLum0, 0.02), 0.0, 0.5);
      if (roof < 0.999) g += tdTownGround(vTDWorld.xz, tdFwGrass, vec4(tdDx, tdDy), green, h1) * (1.0 - roof);
      if (roof > 0.001) g += tdRoofs(vTDWorld.xz, tdFwGrass, vec4(tdDx, tdDy), h2) * roof;
      lh = mix(h1, h2, roof);
      c = mix(far, g * pow(tone, 0.5), 0.80 * tdFadeMid * tdFlat);
    }
    c *= mix(1.0, tdWallTone(cameraPosition - vTDWorld), smoothstep(1500.0, 4000.0, tdDist));
    diffuseColor.rgb = mix(diffuseColor.rgb, c, w);
    tdH = mix(tdH, lh * tdFadeMid, w);
    tdRough = mix(tdRough, -0.04, w);
  }
}
`;
