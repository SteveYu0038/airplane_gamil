import * as THREE from 'three';
import { loadKtx2Texture, trackTexture } from './loaders/gltf';
import { LEAF, MARBLE_ZONE, ROCK, SCRUB } from './mountainRules';

/**
 * 第七輪第二批：山區與海崖的地面（地形片段著色器的一部分，由 terrainDetail.ts 併入）。
 *
 * 衛星影像是由正上方往下投影：遊戲的山坡比實際陡 1.6 倍（水平 0.5、垂直 0.8），影像沿坡面拉成長條，
 * 而且約 9.8 m 一個像素看不出樹冠，影像中殘留的雲也變成白斑。山區因此不直接使用影像的細節，
 * 改用兩張可重複的圖磚（tools/terrain/bake_mountain_tiles.py），影像只保留大範圍的色調：
 * - 林冠：俯視投影（樹是直立的，沿坡拉長正好是樹冠的側面），兩種比例交錯避免重複感，再疊上大尺度的起伏，
 *   十幾公里外仍看得出林相
 * - 岩壁：由正面投影（不拉伸），坡度、雜訊、影像的裸露程度共同決定範圍；岩階上長草木
 * - 崩塌地與高山裸地：影像偏暖的亮處；偏藍的白斑是雲，改畫林冠
 * - 陡坡不可能是農地或市街：地表分類的權重依坡度取消，崖面才不會出現鋪面格紋
 *
 * 只用在有衛星影像的地形（台灣本島）；虛構主題島與離島旱地維持原本的配色。
 * 顏色、坡度門檻為視覺調校值，需驗證；岩類分布依一般地質圖的概略範圍（docs/mountain-r7.md）。
 */

/** 圖磚涵蓋的公尺數，須與 tools/terrain/bake_mountain_tiles.py 一致 */
export const CANOPY_TILE_M = 128;
export const ROCK_TILE_M = 48;
export const MOUNTAIN_TEXTURE_URLS = ['/textures/mtn_canopy_v01.ktx2', '/textures/mtn_rock_v01.ktx2'] as const;

const f = (v: number) => v.toFixed(3);
const rgb = (c: readonly number[]) => `vec3(${c.map(f).join(', ')})`;

const blank = (): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** 所有地形與岩石材質共用的 uniform */
export const mountainUniforms = {
  uMtnCanopy: { value: blank() as THREE.Texture },
  uMtnRock: { value: blank() as THREE.Texture },
  /** 圖磚是否可用（0：維持原本的影像） */
  uMtnReady: { value: 0 },
  /** 樹木的繪製距離（公尺）：此距離內地面是林下，之外畫林冠 */
  uMtnTree: { value: 0 },
};

export function setMountainTreeDistance(m: number): void {
  mountainUniforms.uMtnTree.value = Math.max(0, m);
}

/** 岩壁共用：岩石底色與三面投影取樣（地形與岩塊模型使用同一段，兩者才會接得起來） */
export const ROCK_PARS_GLSL = /* glsl */ `
uniform sampler2D uMtnRock;
// 岩石底色：花蓮的大理岩、片麻岩偏灰白，其餘以板岩、砂岩的灰褐色代表
float mtnMarble(vec2 xz) {
  return 1.0 - smoothstep(0.70, 1.0, length(xz - vec2(${MARBLE_ZONE.x.toFixed(1)}, ${MARBLE_ZONE.z.toFixed(1)})) / ${MARBLE_ZONE.radiusM.toFixed(1)});
}
// 岩壁的大尺度起伏（公尺，向外為正）：縱向的溝槽與岩脊（約 64、21 m 寬），加上近水平的岩階。q＝（沿崖面的水平座標、高度）
float mtnButtress(vec2 q) {
  float a = tdNoise(vec2(q.x / 64.0, q.y / 330.0) + 5.0), b = tdNoise(vec2(q.x / 21.0, q.y / 125.0) + 17.0);
  return abs(a * 2.0 - 1.0) * 22.0 + abs(b * 2.0 - 1.0) * 6.0 + tdNoise(vec2(q.x / 150.0, q.y / 24.0) + 31.0) * 7.0;
}
// 起伏與兩方向的斜率（x 沿水平、y 沿高度、z 高低 0～1）
vec3 mtnRelief(vec2 q) {
  float h = mtnButtress(q);
  return vec3(vec2(mtnButtress(q + vec2(2.5, 0.0)), mtnButtress(q + vec2(0.0, 2.5))) - h, h / 24.0) * vec3(0.4, 0.4, 1.0);
}
// 岩面：回傳顏色；n 傳入幾何法線、傳回加上岩理的世界法線；cav 為表面高低（0～1）
vec3 mtnRock(vec3 p, inout vec3 n, vec3 dpx, vec3 dpy, float marble, out float cav) {
  vec2 w = pow(abs(n.xz) + 1e-3, vec2(3.0));
  w /= w.x + w.y;
  const float K = 1.0 / ${ROCK_TILE_M.toFixed(1)};
  // 面向 x 的崖面用 zy 平面、面向 z 的用 xy 平面；高處對應貼圖上緣
  vec2 ux = vec2(p.z, -p.y) * K, uz = vec2(p.x, -p.y) * K;
  vec2 xdx = vec2(dpx.z, -dpx.y) * K, xdy = vec2(dpy.z, -dpy.y) * K, zdx = vec2(dpx.x, -dpx.y) * K, zdy = vec2(dpy.x, -dpy.y) * K;
  vec4 s = textureGrad(uMtnRock, ux, xdx, xdy) * w.x + textureGrad(uMtnRock, uz + 0.41, zdx, zdy) * w.y;
  // 大尺度：同一張圖放大 5.3 倍，遠看仍有岩塊與溝槽
  const float M = 0.1887;
  vec4 m = textureGrad(uMtnRock, ux * M + 0.23, xdx * M, xdy * M) * w.x + textureGrad(uMtnRock, uz * M + 0.67, zdx * M, zdy * M) * w.y;
  vec3 b = vec3(0.0);
  if (w.x > 0.03) b += mtnRelief(p.zy) * w.x;
  if (w.y > 0.03) b += mtnRelief(p.xy + vec2(977.0, 0.0)) * w.y;
  vec2 t = (s.xy - 0.5) * 1.7 + (m.xy - 0.5) * 1.7 - b.xy * vec2(1.15, 0.8);
  vec3 g = n;
  // 各投影面的切線：貼圖 x 為水平、貼圖 y 為高度方向
  n = normalize(vec3(g.x + t.x * w.y, g.y + t.y * 0.9, g.z + t.x * w.x));
  cav = s.a * 0.40 + m.a * 0.32 + clamp(b.z, 0.0, 1.0) * 0.38 - 0.04;
  float luma = pow(max(s.b * 2.0, 0.02), 0.95) * pow(max(m.b * 2.0, 0.02), 0.32) * mix(0.70, 1.16, smoothstep(0.0, 0.75, b.z));
  // 大理岩區夾有深灰綠色的片岩、片麻岩帶，層面傾斜
  float band = smoothstep(0.42, 0.66, tdNoise(vec2((p.y + p.x * 0.35 - p.z * 0.22) / 46.0, (p.x + p.z) / 420.0) + 3.0) * 0.7 + m.a * 0.3);
  vec3 c = mix(vec3(0.120, 0.112, 0.097), mix(vec3(0.233, 0.222, 0.187), vec3(0.127, 0.126, 0.106), band * 0.75), marble);
  // 風化：凹處帶鏽褐，表面帶青灰
  c *= mix(vec3(1.07, 1.0, 0.88), vec3(0.97, 1.0, 1.00), smoothstep(0.35, 0.70, m.a));
  return c * clamp(luma, 0.32, 1.6);
}
`;

export const MOUNTAIN_PARS_GLSL = /* glsl */ `
uniform sampler2D uMtnCanopy;
uniform float uMtnReady;
uniform float uMtnTree;
${ROCK_PARS_GLSL}
// 林冠：回傳相對明暗與色相（x 明暗、y 色相 −0.5～0.5），t 為切線空間法線（貼圖 x、y）
vec2 mtnCanopy(vec2 p, vec2 dx, vec2 dy, out vec2 t) {
  const float K = 1.0 / ${CANOPY_TILE_M.toFixed(1)};
  const mat2 R1 = mat2(0.5446, 0.8387, -0.8387, 0.5446) * 0.73;
  const mat2 R2 = mat2(0.9397, -0.3420, 0.3420, 0.9397) * 0.113;
  // 一塊貼圖 128 m，整片山坡直接重複會看出固定間距：依大尺度雜訊分成 8 種位移，單數的一份再旋轉，
  // 相鄰兩種混合。取樣次數不變，固定間距的自相關由 0.43 降到 0.13（模擬值，docs/finishing-r7.md）
  float lv = tdNoise(p / 97.0 + 3.0) * 8.0, li = floor(lv), lo = mod(li, 2.0);
  float k = smoothstep(0.30, 0.70, lv - li);
  k = lo > 0.5 ? 1.0 - k : k;
  vec2 oa = 0.5 + 0.5 * sin(vec2(3.0, 7.0) * (li + lo)), ob = 0.5 + 0.5 * sin(vec2(3.0, 7.0) * (li + 1.0 - lo));
  vec2 u = p * K, ux = dx * K, uy = dy * K;
  vec4 a = textureGrad(uMtnCanopy, u + oa, ux, uy);
  vec4 b = textureGrad(uMtnCanopy, R1 * u + ob, R1 * ux, R1 * uy);
  // 大尺度（一格約 1.1 km）：樹叢與小稜線的起伏
  vec4 m = textureGrad(uMtnCanopy, R2 * u + 0.71, R2 * ux, R2 * uy);
  // 第二份取樣旋轉過，法線轉回世界方向（貼圖 y 朝上，與 v 相反）
  vec2 tb = b.xy - 0.5, tm = m.xy - 0.5;
  tb = vec2(0.5446 * tb.x - 0.8387 * tb.y, 0.8387 * tb.x + 0.5446 * tb.y);
  tm = vec2(0.9397 * tm.x + 0.3420 * tm.y, -0.3420 * tm.x + 0.9397 * tm.y);
  t = mix(a.xy - 0.5, tb, k) * 1.9 + tm * 1.45;
  float luma = mix(a.b, b.b, k) * 2.0 * mix(1.0, m.b * 2.0, 0.85);
  return vec2(luma, mix(a.a, b.a, k) - 0.5 + (m.a - 0.5) * 0.6);
}
`;

/**
 * 低地荒地（第六輪補修二十）：海岸平原、河口、廠區外圍等平緩低處的裸露地是裸土與雜草，不是巨礫坡。
 * 裸土取影像的色調；草被依影像的裸露程度成片分布，邊緣以小尺度雜訊打散。
 * 立體的灌叢與草叢由植被系統種植（vegetationRules.ts 的 scrubDensity 使用同一組草被公式）。
 * h 為草叢的高低（公尺），供法線擾動。
 */
export const WASTELAND_GLSL = /* glsl */ `
vec3 mtnWaste(vec2 pos, vec3 tint, float bare, float n1, float n2, float fw, out float h) {
  vec2 xz = mat2(0.829, 0.559, -0.559, 0.829) * pos;
  float a = mix(0.5, tdNoise(xz / 11.0 + 17.0), tdLod(11.0, fw));
  float b = mix(0.5, tdNoise(xz / 3.7 + 5.0), tdLod(3.7, fw));
  float c = mix(0.5, tdNoise(xz / 1.1 + 29.0), tdLod(1.1, fw));
  float d = mix(0.5, tdNoise(xz / 0.33 + 43.0), tdLod(0.33, fw));
  vec3 soil = mix(vec3(0.172, 0.142, 0.098), vec3(0.226, 0.200, 0.156), n1) * mix(vec3(1.0), tint, 0.6);
  soil *= 1.0 + (a - 0.5) * 0.16 + (b - 0.5) * 0.20 + (c - 0.5) * 0.20 + (d - 0.5) * 0.24;
  float cover = smoothstep(0.36, 0.64, ${f(SCRUB.cover)} - bare * ${f(SCRUB.bare)} + (n2 - 0.5) * ${f(SCRUB.patch)} + (a - 0.5) * 0.60 + (b - 0.5) * 0.34 + (c - 0.5) * 0.16);
  float dry = smoothstep(0.30, 0.74, n1 * 0.45 + a * 0.55);
  vec3 grass = mix(vec3(0.074, 0.108, 0.034), vec3(0.160, 0.152, 0.068), dry);
  // 較高的草叢與低矮雜木：顏色較深，邊緣不規則
  float tall = smoothstep(0.50, 0.80, b * 0.52 + n2 * 0.28 + c * 0.20);
  grass = mix(grass, vec3(0.052, 0.080, 0.027), tall * 0.55);
  grass *= 1.0 + (b - 0.5) * 0.20 + (c - 0.5) * 0.42 + (d - 0.5) * 0.36;
  h = (tall * 0.55 + (c - 0.5) * 0.20 + (d - 0.5) * 0.05) * cover;
  return mix(soil, grass, cover);
}
`;

/**
 * 坡度與權重：接在 tdSat0、tdAir 之後。產生
 * tdLand（依坡度修正後的地表分類權重）、tdMtn（山區地面的權重）、mtnG（坡度）。
 */
export const MOUNTAIN_WEIGHT_GLSL = /* glsl */ `
float mtnNy = clamp(vTDNormal.y, 0.05, 1.0);
float mtnG = sqrt(1.0 - mtnNy * mtnNy) / mtnNy;
vec4 tdLand = vTDLand;
float tdMtn = 0.0;
#if defined( USE_MAP ) && defined( USE_COLOR_ALPHA )
{
  // 陡坡不是農地、市街、沙灘
  // （花蓮崖腳的礫灘坡度較大，不在此限）
  float flatW = 1.0 - smoothstep(0.42, 0.72, mtnG - 0.55 * tdLand.z * mtnMarble(vTDWorld.xz)) * uMtnReady;
  tdLand.xyz *= flatW;
  float proc = clamp(vColor.a, 0.0, 1.0) * flatW;
  tdMtn = uMtnReady * (1.0 - clamp(max(max(tdLand.x, tdLand.y), max(tdLand.z, proc)), 0.0, 1.0)) * (1.0 - tdAir)
    * (1.0 - step(0.2, vTDLand.w)) * smoothstep(0.1, 0.5, vTDWorld.y);
  tdMtn = smoothstep(0.30, 0.70, tdMtn);
}
#endif
`;

/** 山區地面本體：接在農地、市街、沙灘之後，覆寫 diffuseColor、tdH、tdRough，並輸出世界法線 mtnN */
export const MOUNTAIN_ALBEDO_GLSL = /* glsl */ `
vec3 mtnN = vTDNormal;
float tdWaste = 0.0; // 低地荒地的權重：法線用一般的細節凹凸
vec3 mtnDx = dFdx(vTDWorld), mtnDy = dFdy(vTDWorld);
#if defined( USE_MAP )
vec2 mtnUx = dFdx(vMapUv), mtnUy = dFdy(vMapUv);
if (tdMtn > 0.003) {
  vec3 p = vTDWorld;
  vec3 ng = normalize(vTDNormal);
  // 影像只取大範圍色調：固定平均約 25～60 m 的範圍（越陡越大），不留拉長的條紋
  float blur = max(1.0, (22.0 + 16.0 * min(mtnG, 2.2)) / max(max(length(mtnDx.xz), length(mtnDy.xz)), 1e-3));
  vec3 s = textureGrad(map, vMapUv, mtnUx * blur, mtnUy * blur).rgb;
  float sl = max(dot(s, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  // 低處山谷平緩而明亮的地方是河床，影像中礫石偏灰綠，放寬綠色與色溫條件
  float bed = (1.0 - smoothstep(0.22, 0.5, mtnG)) * (1.0 - smoothstep(900.0, 1300.0, p.y));
  float green = smoothstep(0.02 + 0.17 * bed, 0.22 + 0.15 * bed, (s.g - max(s.r, s.b)) / max(s.g, 1e-3));
  // 裸露地偏暖；偏藍的亮斑是影像殘留的雲，海水色是投影錯位，兩者都當作林地
  float bare = (1.0 - green) * smoothstep(0.075, 0.16, sl) * smoothstep(0.02 - 0.27 * bed, 0.16 - 0.21 * bed, (s.r - s.b) / sl);
  float marble = mtnMarble(p.xz);
  float n1 = tdNoise(p.xz / 131.0 + 7.0), n2 = tdNoise(p.xz / 37.0 + 19.0);
  float alp = smoothstep(2350.0, 2850.0, p.y + (n1 - 0.5) * 500.0);

  // 林冠（公式與 mountainRules.ts 相同，樹木用同一個林色）
  vec2 t;
  vec2 cn = mtnCanopy(p.xz, mtnDx.xz, mtnDy.xz, t);
  float high = smoothstep(1300.0, 2100.0, p.y + (n1 - 0.5) * 500.0); // 針葉林帶：較深、偏藍
  vec3 leaf = mix(${rgb(LEAF.low)}, ${rgb(LEAF.high)}, high);
  leaf *= mix(1.0, clamp(sl / 0.068, 0.62, 1.55), 0.55 * green);
  leaf = mix(leaf, ${rgb(LEAF.alpine)}, alp * 0.8);
  leaf = mix(leaf, s * vec3(1.15, 0.72, 0.62), 0.25 * green);
  // 高山草坡與裸岩：影像的色調較可靠（少雲、無海水錯位），多保留一些
  leaf = mix(leaf, clamp(s, vec3(0.0), vec3(0.26)) * vec3(1.06, 1.0, 0.86), alp * 0.55);
  float cl = mix(cn.x, 1.25 + (cn.x - 1.0) * 0.40, alp);
  vec3 canopy = leaf * vec3(1.0 + cn.y * 0.55, 1.0 + cn.y * 0.16, 1.0 - cn.y * 0.25) * cl * 0.745;
  // 樹木繪製範圍內是林下：較暗的灌叢與落葉
  float under = uMtnTree > 0.0 ? 1.0 - smoothstep(uMtnTree * 0.45, uMtnTree * 0.95, tdDist) : 0.0;
  canopy *= mix(1.0, 0.62, under * (1.0 - alp));
  // 樹是直立的：林冠的平均法線比坡面更朝上
  vec3 nc = normalize(vec3(ng.x * 0.72, ng.y, ng.z * 0.72));
  nc = normalize(vec3(nc.x + t.x, nc.y, nc.z - t.y));
  vec3 col = canopy;
  vec3 nrm = nc;
  float wasteH = 0.0;

  // 岩壁：越陡越多；沿坡向下的條狀雜訊讓交界像溝槽與崩塌痕，不是圓斑
  vec2 pw = pow(abs(ng.xz) / mtnNy + 1e-3, vec2(3.0));
  float st = (tdNoise(vec2(p.z / 38.0, p.y / 210.0) + 11.0) * pw.x + tdNoise(vec2(p.x / 38.0, p.y / 210.0) + 23.0) * pw.y) / (pw.x + pw.y);
  float thr = ${f(ROCK.slope)} - ${f(ROCK.marble)} * marble - ${f(ROCK.low)} * (1.0 - smoothstep(60.0, 320.0, p.y)) - ${f(ROCK.bare)} * bare
    - ${f(ROCK.alpine)} * alp + (n1 - 0.5) * ${f(ROCK.patchNoise)} + (st - 0.5) * ${f(ROCK.streakNoise)};
  float rk = smoothstep(${f(ROCK.fade0)}, ${f(ROCK.fade1)}, mtnG - thr);
  // 林冠的高低讓交界不規則：樹叢蓋住岩腳、碎石填在樹縫
  float scree = smoothstep(0.30, 0.62, bare + (n2 - 0.5) * 0.45 + (st - 0.5) * 0.40 - (cn.x - 1.0) * 0.22) * (1.0 - rk);
  if (rk + scree > 0.004) {
    vec3 nr = ng;
    float cav;
    vec3 rock = mtnRock(p, nr, mtnDx, mtnDy, marble, cav);
    // 岩階：朝上的面與凹處積土長草木；裸露程度越高越少
    float ledge = smoothstep(0.30, 0.62, nr.y + (n2 - 0.5) * 0.35 + (1.0 - rk) * 0.55 - 0.10);
    float w = rk * 1.35 - ledge * 0.85 * (1.0 - bare * 0.7) + (cav - 0.5) * 2.8 * rk * (1.0 - rk) - (cn.x - 1.0) * 0.30 * (1.0 - rk);
    w = smoothstep(0.22, 0.62, w);
    col = mix(col, rock, w);
    nrm = normalize(mix(nrm, nr, w));
    // 崩塌地、河床、高山碎石坡：同一張岩石圖磚由上往下投影，兩種比例
    float sw = scree * (1.0 - w);
    // 平緩低地的裸露地是荒地；大理岩區的河床與海岸維持礫石
    float waste = (1.0 - marble) * (1.0 - smoothstep(0.20, 0.48, mtnG)) * (1.0 - smoothstep(110.0, 260.0, p.y + (n1 - 0.5) * 80.0));
    if (sw * (1.0 - waste) > 0.004) {
      vec4 g1 = textureGrad(uMtnRock, p.xz / 31.0, mtnDx.xz / 31.0, mtnDy.xz / 31.0);
      vec4 g2 = textureGrad(uMtnRock, p.zx / 190.0 + 0.31, mtnDx.zx / 190.0, mtnDy.zx / 190.0);
      vec3 sc = mix(vec3(0.158, 0.150, 0.132), vec3(0.205, 0.201, 0.186), marble) * mix(vec3(1.0), clamp(s / sl, vec3(0.75), vec3(1.30)), 0.55);
      sc *= clamp(sl / 0.20, 0.75, 1.20) * mix(1.0, g1.b * 2.0, 0.8) * mix(1.0, g2.b * 2.0, 0.7);
      // 零星草叢
      float tuft = smoothstep(0.50, 0.72, n2 * 0.45 + (1.0 - g2.a) * 0.55) * (1.0 - smoothstep(0.80, 1.0, bare));
      sc = mix(sc, leaf * 1.1, tuft * 0.75);
      col = mix(col, sc, sw * (1.0 - waste));
      nrm = normalize(mix(nrm, normalize(ng + vec3(g1.x - 0.5 + (g2.y - 0.5) * 0.8, 0.0, 0.5 - g1.y + (g2.x - 0.5) * 0.8) * 1.3), sw * (1.0 - waste)));
    }
    if (sw * waste > 0.004) {
      vec3 wc = mtnWaste(p.xz, clamp(s / sl, vec3(0.80), vec3(1.22)), bare, n1, n2, tdFwGrass, wasteH);
      col = mix(col, wc, sw * waste);
      tdWaste = sw * waste;
    }
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, col, tdMtn);
  mtnN = nrm;
  tdH = mix(tdH, wasteH * tdWaste * uTDStrength, tdMtn);
  tdRough = mix(tdRough, 0.05, tdMtn);
}
#if defined( USE_COLOR_ALPHA )
// 海岸草地（頂點 alpha 0.7、沙灘權重 0）：原本是一片均勻的綠色，近看沒有草叢與裸土
float tdMeadow = uMtnReady * clamp((vColor.a - tdLand.z) / 0.7, 0.0, 1.0) * (1.0 - clamp(max(tdLand.x, tdLand.y), 0.0, 1.0)) * (1.0 - tdAir)
  * (1.0 - step(0.2, vTDLand.w)) * (1.0 - tdMtn) * smoothstep(0.9, 1.8, vTDWorld.y);
if (tdMeadow > 0.004) {
  float n1 = tdNoise(vTDWorld.xz / 131.0 + 7.0), n2 = tdNoise(vTDWorld.xz / 37.0 + 19.0);
  float h;
  // 此處影像多為潮間帶與魚塭，色調不可靠：裸露程度改由雜訊決定
  vec3 wc = mtnWaste(vTDWorld.xz, vec3(1.0), ${f(SCRUB.coast0)} + ${f(SCRUB.coast1)} * n1, n1, n2, tdFwGrass, h);
  diffuseColor.rgb = mix(diffuseColor.rgb, wc, tdMeadow * 0.85);
  tdH = mix(tdH, h * uTDStrength, tdMeadow);
}
#endif
#endif
`;

/** 接在 TERRAIN_DETAIL_NORMAL 之後 */
export const MOUNTAIN_NORMAL_GLSL = /* glsl */ `
if (tdMtn > 0.003) {
  normal = normalize(mix(normal, normalize((viewMatrix * vec4(mtnN, 0.0)).xyz), tdMtn * (1.0 - tdWaste) * (1.0 - tdZone)));
}
`;

let loading: Promise<void> | null = null;
let generation = 0;

/** 進入遊戲後背景下載兩張圖磚（不計入首次載入）；失敗時維持原本的衛星影像，30 秒後再試 */
export function loadMountainTextures(): Promise<void> {
  if (loading) return loading;
  const gen = generation;
  loading = Promise.all(MOUNTAIN_TEXTURE_URLS.map((u) => loadKtx2Texture(u)))
    .then((tex) => {
      if (gen !== generation) return tex.forEach((t) => t.dispose());
      for (const t of tex) {
        t.colorSpace = THREE.NoColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.magFilter = THREE.LinearFilter;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.needsUpdate = true;
        trackTexture(t);
      }
      [mountainUniforms.uMtnCanopy.value, mountainUniforms.uMtnRock.value] = tex;
      mountainUniforms.uMtnReady.value = 1;
    })
    .catch((err) => {
      console.warn('[terrainMountain] 山區圖磚載入失敗，稍後重試', err);
      setTimeout(() => {
        if (gen === generation) loading = null;
      }, 30000);
    });
  return loading;
}

/** 引擎銷毀時釋放；下次建立場景會重新下載 */
export function disposeMountainTextures(): void {
  generation++;
  loading = null;
  mountainUniforms.uMtnReady.value = 0;
  for (const u of [mountainUniforms.uMtnCanopy, mountainUniforms.uMtnRock]) {
    u.value.dispose();
    u.value = blank();
  }
}
