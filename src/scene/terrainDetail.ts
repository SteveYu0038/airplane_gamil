import { nightUniforms } from './night/nightLights';
import * as THREE from 'three';
import { COAST_ALBEDO_GLSL } from './terrainCoast';
import { ISLE_ALBEDO_GLSL, ISLE_NORMAL_GLSL, ISLE_PARS_GLSL } from './terrainIsle';
import { LAND_ALBEDO_GLSL, LAND_PARS_GLSL } from './terrainLand';
import { sunState } from './atmosphere/sunState';
import { DETAIL_NOISE_GLSL } from './detailNoise';
export { DETAIL_NOISE_GLSL } from './detailNoise';
import { MOUNTAIN_ALBEDO_GLSL, MOUNTAIN_NORMAL_GLSL, MOUNTAIN_PARS_GLSL, MOUNTAIN_WEIGHT_GLSL, WASTELAND_GLSL, mountainUniforms } from './terrainMountain';
import { zoneMapUniforms } from './zones/zoneMap';
import { ZONE_ALBEDO_GLSL, ZONE_PARS_GLSL } from './zones/zoneTerrain';

/**
 * V3 地表近景細節材質（第三輪世界寫實化）。
 *
 * 衛星影像約 9.8 m／像素，低空（500 m 以下）看起來是一片模糊色塊。這裡不新增任何貼圖檔，
 * 改在地形片段著色器中依「基底顏色」判斷地表類別，再疊上程序化的細節：
 * - 植被：樹冠團塊（約 2～8 m）與色相微變化，凹凸使樹冠有立體陰影
 * - 都市：以約 11～19 m 的格子模擬屋頂明暗與邊緣，並略壓暗，修正低空偏白
 * - 岩石：坡度大於約 47° 的地方依高度做層理條紋
 * - 裸土／沙灘：細顆粒（約 1～3 m）
 * - 機場草皮（第五輪）：不看顏色，由頂點 alpha 超過 1 的部分指定（terrainStreamer.ts）；草束、割草條紋、枯黃斑
 *
 * - 沙灘（第五輪）：由頂點屬性 aLand 指定，見 terrainCoast.ts；濕沙、漂流物、沙紋與濱海植物
 * - 農地與市街（第五輪）：由頂點屬性 aLand（地表分類）指定，見 terrainLand.ts；田塊、田埂、菜畦、市區地坪與遠處屋頂
 * - 虛構主題島（第七輪第六批）：沒有衛星影像的材質另外編譯，見 terrainIsle.ts
 * - 山區（第七輪）：森林、高山與陡坡改用林冠、岩壁圖磚，見 terrainMountain.ts
 * - 影像為海、地形為陸地處（第六輪）：機場墊高與海岸外移的地面，影像仍是海水色，改為草地或沙地（TERRAIN_SEA_FILL）
 *
 * 另有中尺度（26／47／60 m）變化，淡出距離為近景 3 倍，從進場高度就看得到。
 * 細節依像素涵蓋的地面大小（fwidth）逐層淡出，避免遠處閃爍，再以 uTDFar 做距離上限。
 * 雜湊函式採用不含 sin 的整數雜湊（Hoskins, "Hash without Sine", Shadertoy 4djSRW, MIT），
 * 並先把格子索引取 4096 的餘數，避免世界座標達數十公里時浮點精度不足。
 */

export interface TerrainDetailSettings {
  /** 細節強度 0（關閉）～1 */
  strength: number;
  /** 細節完全淡出的距離（公尺） */
  farM: number;
}

export const DEFAULT_TERRAIN_DETAIL: Readonly<TerrainDetailSettings> = { strength: 1, farM: 2500 };

/** 著色器同時考慮的市中心數 */
export const CORE_COUNT = 3;

/** 所有地形材質共用的 uniform（同一個物件，改一次全部生效） */
export const terrainDetailUniforms = {
  uTDStrength: { value: DEFAULT_TERRAIN_DETAIL.strength },
  uTDFar: { value: DEFAULT_TERRAIN_DETAIL.farM },
  /** 割草條紋的橫向單位向量（世界 xz）：取離相機最近機場的跑道右側方向 */
  uTDMow: { value: new THREE.Vector2(1, 0) },
  /** 市郊房屋（suburb/）的繪製距離：更遠處的市街改由地面畫出屋頂；0 = 沒有房屋 */
  uTDTown: { value: 0 },
  /** 離相機最近的幾座市中心（x、z、半徑）：空地多為鋪面與停車場，少有荒草 */
  uTDCore: { value: Array.from({ length: CORE_COUNT }, () => new THREE.Vector3(0, 0, 0)) },
  /** 大樓商業區（x、z、半徑）：石板鋪面的廣場與人行道；半徑 0＝沒有 */
  uTDPlaza: { value: new THREE.Vector3(0, 0, 0) },
};

/** 頂點 alpha 的機場草皮標記值：0～1 為程序化配色的權重，負的部分為草皮權重 */
export const AIRFIELD_GRASS = -1;

/** 依跑道航向設定割草條紋方向（條紋與跑道平行） */
export function setMowDirection(headingDeg: number): void {
  const t = (headingDeg * Math.PI) / 180;
  terrainDetailUniforms.uTDMow.value.set(Math.cos(t), Math.sin(t));
}

/** 更新離相機最近的市中心；centers 為全部城市的中心與半徑 */
export function setTownCores(centers: ReadonlyArray<{ x: number; z: number; r: number }>, camX: number, camZ: number): void {
  const d = (c: { x: number; z: number; r: number }) => Math.hypot(c.x - camX, c.z - camZ) - c.r;
  const near = [...centers].sort((a, b) => d(a) - d(b));
  terrainDetailUniforms.uTDCore.value.forEach((v, i) => (near[i] ? v.set(near[i].x, near[i].z, near[i].r) : v.set(0, 0, 0)));
}

/** 市中心的程度（與 terrainLand.ts 的 tdTownCore 相同）；只含離相機最近的幾座城市 */
export function townCoreAt(x: number, z: number): number {
  let k = 0;
  for (const c of terrainDetailUniforms.uTDCore.value) if (c.z > 0) k = Math.max(k, 1 - THREE.MathUtils.smoothstep(Math.hypot(x - c.x, z - c.y), c.z * 0.6, c.z));
  return k;
}

/** 大樓商業區的石板鋪面範圍 */
export function isPlazaStone(x: number, z: number): boolean {
  const p = terrainDetailUniforms.uTDPlaza.value;
  return p.z > 0 && Math.hypot(x - p.x, z - p.y) < p.z;
}

/** 市郊房屋的繪製距離（公尺）；沒有房屋時傳 0 */
export function setTownDistance(m: number): void {
  terrainDetailUniforms.uTDTown.value = Math.max(0, m);
}

export function setTerrainDetail(s: Partial<TerrainDetailSettings>): void {
  if (s.strength !== undefined) terrainDetailUniforms.uTDStrength.value = Math.max(0, Math.min(1, s.strength));
  if (s.farM !== undefined) terrainDetailUniforms.uTDFar.value = Math.max(100, s.farM);
}

export const TERRAIN_DETAIL_VERTEX_PARS = /* glsl */ `
attribute vec4 aLand; // x 農地、y 市街（兩者皆為 1 是港區）、z 沙灘與海床、w 離島旱地（1 澎湖、0.5 金門）或主題島代號（terrainIsle.ts）
varying vec4 vTDLand;
varying vec3 vTDWorld;
varying vec3 vTDNormal;
`;

/** 放在 #include <worldpos_vertex> 之後；transformed／objectNormal 為 three 內建變數 */
export const TERRAIN_DETAIL_VERTEX = /* glsl */ `
vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTDNormal = normalize(mat3(modelMatrix) * objectNormal);
vTDLand = aLand;
`;

/** 凹凸貼圖每 3.6 m 重複一次：這個距離以外一個像素已涵蓋兩次以上，擾動平均為 0，不再計算（公尺） */
const BUMP_FADE0_M = 6000;
const BUMP_FADE1_M = 9000;

/**
 * 以高度的螢幕空間導數擾動法線（公式同 three.js 的 perturbNormalArb），長度一律先確認大於 0 再相除。
 * 原版在數十公里外、幾乎與視線平行的地面會對接近零的向量做正規化；Apple 顯示晶片（Metal）上結果為 NaN，
 * 畫面出現海平面黑線（docs/check7-fixes.md 第 6 節）。
 */
export const TERRAIN_BUMP_GLSL = /* glsl */ `
vec3 tdBumpNormal(vec3 px, vec3 py, vec3 n, vec2 dh, float face) {
  vec3 sx = px / max(length(px), 1e-6), sy = py / max(length(py), 1e-6);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * face;
  vec3 v = abs(det) * n - sign(det) * (dh.x * r1 + dh.y * r2);
  float l2 = dot(v, v);
  return l2 > 1e-10 ? v * inversesqrt(l2) : n;
}
`;

export const TERRAIN_DETAIL_FRAGMENT_PARS = /* glsl */ `
uniform float uNight;
uniform float uTDStrength;
uniform float uTDFar;
uniform vec2 uTDMow;
uniform float uTDTown;
uniform vec3 uTDCore[${CORE_COUNT}];
uniform vec3 uTDPlaza;
uniform vec4 uSunState; // 指向太陽的方向、直射強度
varying vec4 vTDLand;
varying vec3 vTDWorld;
varying vec3 vTDNormal;

${DETAIL_NOISE_GLSL}
${TERRAIN_BUMP_GLSL}
${LAND_PARS_GLSL}
${MOUNTAIN_PARS_GLSL}
${ISLE_PARS_GLSL}
${WASTELAND_GLSL}
${ZONE_PARS_GLSL}
// 機場草皮：回傳底色，h 為草束高度（公尺，給法線擾動）
vec3 tdAirfieldGrass(vec2 pos, float fw, out float h) {
  // 雜訊座標轉 34°：避免斑塊沿格線（與多數跑道、割草方向平行）排成馬賽克
  vec2 xz = mat2(0.829, 0.559, -0.559, 0.829) * pos;
  float n1 = tdNoise(xz / 88.0 + 3.0), n2 = tdNoise(xz / 23.0 + 8.0) * 0.65 + tdNoise(pos / 11.0 + 41.0) * 0.35, n3 = tdNoise(xz / 4.7 + 1.0);
  float dry = smoothstep(0.40, 0.78, n1 * 0.45 + n2 * 0.35 + mix(0.5, n3, tdLod(4.7, fw)) * 0.20);
  // 割草條紋：5.5 m 寬，草葉倒向不同造成的明暗
  float s = dot(pos, uTDMow) / 5.5 + (n3 - 0.5) * 0.12;
  float mow = clamp(sin(s * 3.14159265) * 5.0, -1.0, 1.0) * (0.45 + 0.55 * n2) * tdLod(9.0, fw);
  float t1 = tdNoise(xz / 0.62) - 0.5, t2 = tdNoise(xz / 0.19 + 5.0) - 0.5, t3 = tdNoise(xz / 0.055 + 9.0) - 0.5;
  float l1 = tdLod(0.62, fw), l2 = tdLod(0.19, fw), l3 = tdLod(0.055, fw);
  float tuft = t1 * 0.55 * l1 + t2 * 0.50 * l2 + t3 * 0.45 * l3;
  vec3 green = mix(vec3(0.068, 0.112, 0.029), vec3(0.112, 0.158, 0.043), n2);
  vec3 c = mix(green, vec3(0.205, 0.192, 0.082), dry * 0.55);
  // 雜草叢（較深綠）與裸土斑
  float ragged = (t1 * l1 + t2 * l2) * 0.30;
  float weed = smoothstep(0.50, 0.92, tdNoise(xz / 2.9 + 27.0) * 0.6 + tdNoise(xz / 9.1 + 14.0) * 0.4 + ragged) * tdLod(2.9, fw);
  c = mix(c, vec3(0.048, 0.086, 0.022), weed * 0.55);
  float bare = smoothstep(0.76, 0.98, tdNoise(xz / 5.1 + 71.0) * 0.55 + tdNoise(xz / 17.0 + 33.0) * 0.45 + ragged * 0.8) * tdLod(5.1, fw);
  c = mix(c, vec3(0.195, 0.158, 0.100), bare * 0.7);
  c *= (1.0 + mow * 0.06) * (1.0 + tuft * 0.95) * (1.0 + (n3 - 0.5) * 0.16);
  h = (t1 * 0.10 * l1 + t2 * 0.05 * l2 + t3 * 0.016 * l3) * (1.0 - bare * 0.8);
  return c;
}
`;

/**
 * 衛星影像是海、遊戲地形卻是陸地的地方（機場墊高的外緣、海岸線外移處）：影像的海水色換成草地，沙灘範圍換成沙色。
 * 判斷：藍對紅的比值高、且藍不低於綠太多。以全台分塊的 50 m 取樣點統計（docs/world-fixes-r6.md），
 * 海拔 0.8～40 m 的農地與市街只有約 0.03% 會被判成海水，不會誤改一般地面。
 */
export const TERRAIN_SEA_FILL = /* glsl */ `
{
  vec3 a = diffuseColor.rgb;
  float sea = smoothstep(1.5, 2.2, a.b / (a.r + 1e-4)) * smoothstep(0.74, 0.92, a.b / (max(a.r, a.g) + 1e-4))
    * smoothstep(0.2, 0.55, vTDWorld.y) * (1.0 - smoothstep(30.0, 45.0, vTDWorld.y));
  if (sea > 0.003) {
    vec2 p = mat2(0.829, 0.559, -0.559, 0.829) * vTDWorld.xz;
    float n = tdNoise(p / 73.0 + 19.0) * 0.6 + tdNoise(p / 21.0 + 5.0) * 0.4;
    vec3 grass = mix(vec3(0.072, 0.104, 0.036), vec3(0.150, 0.146, 0.074), smoothstep(0.25, 0.75, n));
    diffuseColor.rgb = mix(a, mix(grass, vec3(0.300, 0.262, 0.196), vTDLand.z), sea);
  }
}
`;

/**
 * 放在顏色決定之後（diffuseColor 已含衛星色／程序化色）。
 * 產生：diffuseColor 乘上細節、tdH（細節高度，給法線擾動）、tdRough（粗糙度偏移）。
 */
export const TERRAIN_DETAIL_ALBEDO = /* glsl */ `
${TERRAIN_SEA_FILL}
vec3 tdSat0 = diffuseColor.rgb; // 細節調整前的衛星色（V9 夜間城市燈光判斷用）
float tdH = 0.0;
float tdRough = 0.0;
float tdDist = length(vTDWorld - cameraPosition);
float tdFade = uTDStrength * (1.0 - smoothstep(uTDFar * 0.35, uTDFar, tdDist));
// 中尺度（20～60 m：樹叢、田塊、街廓）可見距離較遠，淡出距離為近景的 3 倍
float tdFadeMid = uTDStrength * (1.0 - smoothstep(uTDFar, uTDFar * 3.0, tdDist));
#if defined( USE_COLOR_ALPHA )
float tdAir = clamp(-vColor.a, 0.0, 1.0);
#else
float tdAir = 0.0;
#endif
${MOUNTAIN_WEIGHT_GLSL}
// 影像中過曝的白色屋頂、溫室與碎石地：反照率收斂到淺色混凝土的範圍，陽光下才不會是一片純白（沙灘與機場另有配色）
{
  float l0 = dot(tdSat0, vec3(0.2126, 0.7152, 0.0722));
  float k = (0.22 + (l0 - 0.22) * 0.30) / max(l0, 0.22);
  diffuseColor.rgb *= mix(1.0, k, step(0.22, l0) * (1.0 - tdAir) * (1.0 - clamp(vTDLand.z, 0.0, 1.0)));
}
float tdFw = max(length(fwidth(vTDWorld.xz)), 1e-3); // 導數須在分支外計算
// 草皮多為低角度斜看：像素涵蓋範圍沿視線拉長、橫向仍細。取長短軸的加權幾何平均，近處才保有草紋
vec2 tdDx = dFdx(vTDWorld.xz), tdDy = dFdy(vTDWorld.xz);
float tdFwGrass = max(tdFw * pow(clamp(abs(tdDx.x * tdDy.y - tdDx.y * tdDy.x) / (tdFw * tdFw), 1e-4, 1.0), 0.30), 1e-3);
if (tdFadeMid > 0.001 && tdAir < 0.999 && tdMtn < 0.997) {
  vec2 xz = vTDWorld.xz;
  float fw = tdFw;
  vec3 a = diffuseColor.rgb;
  float lum = dot(a, vec3(0.2126, 0.7152, 0.0722));
  float mx = max(a.r, max(a.g, a.b));
  float sat = (mx - min(a.r, min(a.g, a.b))) / (mx + 1e-4);
  float slope = 1.0 - clamp(vTDNormal.y, 0.0, 1.0);

  // 地表類別權重（線性色彩空間）
  // 植被需同時偏綠且有一定飽和度；灰白偏綠的水泥屋頂不算
  float wVeg = smoothstep(0.004, 0.03, a.g - max(a.r, a.b * 1.05)) * smoothstep(0.26, 0.46, sat);
  float wUrban = (1.0 - wVeg) * (1.0 - smoothstep(0.22, 0.40, sat)) * smoothstep(0.06, 0.16, lum);
  // 程序化配色的範圍（沙灘、海岸草地、離島）不必由顏色猜測市街，直接依地表分類；灰褐色的灘地才不會長出屋頂格紋
#if defined( USE_COLOR_ALPHA )
  wUrban *= mix(1.0, clamp(tdLand.y, 0.0, 1.0), clamp(vColor.a, 0.0, 1.0));
#endif
  float wRock = smoothstep(0.32, 0.55, slope) * (1.0 - wUrban);
  wVeg *= 1.0 - wRock * 0.6;
  float wSoil = max(0.0, 1.0 - wVeg - wUrban - wRock);
  // 權重正規化：陡峭植被坡等情況下各類別權重和可能超過 1（例如 1.4），乘數以 1 為中心，不正規化會整體變亮
  float wSum = wVeg + wUrban + wRock + wSoil;
  wVeg /= wSum;
  wUrban /= wSum;
  wRock /= wSum;
  wSoil /= wSum;

  // 植被：樹冠團塊＋細葉層
  float l1 = tdLod(7.0, fw), l2 = tdLod(2.2, fw), l3 = tdLod(0.8, fw);
  float c1 = tdNoise(xz / 7.0);
  float c2 = tdNoise(xz / 2.2 + 17.3);
  float c3 = tdNoise(xz / 0.8 + 41.7);
  float canopy = (c1 - 0.5) * l1 + (c2 - 0.5) * 0.6 * l2 + (c3 - 0.5) * 0.25 * l3;
  float hue = (tdNoise(xz / 23.0 + 5.1) - 0.5) * tdLod(23.0, fw);
  vec3 mVeg = vec3(1.0 + canopy * 0.55 + hue * 0.18, 1.0 + canopy * 0.55, 1.0 + canopy * 0.50 - hue * 0.10);

  // 都市：兩組錯位格子模擬屋頂大小不一，格子邊緣產生凹凸（屋簷陰影）
  float lu = tdLod(11.0, fw);
  vec2 g1 = xz / 13.0;
  vec2 g2 = xz / 19.0 + 0.37;
  float r1 = tdHash(floor(g1));
  float r2 = tdHash(floor(g2) + 91.0);
  float roof = mix(r1, r2, step(0.5, tdHash(floor(g2) + 7.0)));
  vec2 e1 = abs(fract(g1) - 0.5);
  float edge = smoothstep(0.40, 0.48, max(e1.x, e1.y));
  float urb = ((roof - 0.5) * 0.55 - edge * 0.25) * lu;
  float grit = (tdNoise(xz / 1.3 + 3.3) - 0.5) * 0.18 * tdLod(1.3, fw);
  vec3 mUrban = vec3(0.90 + urb + grit);

  // 岩石：沿高度的層理＋破碎面
  float lr = tdLod(3.0, fw);
  float strata = tdNoise(vec2(dot(xz, vec2(0.6, 0.8)) / 18.0, vTDWorld.y / 2.6));
  float crack = tdNoise(xz / 3.0 + vTDWorld.y * 0.21);
  float rk = ((strata - 0.5) * 0.45 + (crack - 0.5) * 0.35) * lr;
  vec3 rockTint = mix(vec3(1.0), vec3(1.06, 1.0, 0.92), 0.6);
  vec3 mRock = rockTint * (1.0 + rk);

  // 裸土、沙灘：細顆粒
  float ls = tdLod(1.6, fw);
  float soil = ((tdNoise(xz / 1.6 + 9.9) - 0.5) * 0.30 + (tdNoise(xz / 6.0 + 2.2) - 0.5) * 0.20) * ls;
  vec3 mSoil = vec3(1.0 + soil);

  vec3 m = mVeg * wVeg + mUrban * wUrban + mRock * wRock + mSoil * wSoil;

  // 中尺度：植被樹叢／田塊、都市街廓明暗、裸土斑塊
  float lm1 = tdLod(26.0, fw), lm2 = tdLod(60.0, fw);
  float n26 = tdNoise(xz / 26.0 + 61.0) - 0.5;
  float n60 = tdNoise(xz / 60.0 + 13.0) - 0.5;
  float mid = (n26 * lm1 * 0.8 + n60 * lm2) ;
  float block = (tdHash(floor(xz / 47.0) + 33.0) - 0.5) * lm2;
  vec3 mMid = vec3(1.0 + mid * (0.34 * wVeg + 0.22 * wSoil + 0.16 * wRock) + block * 0.22 * wUrban);

  // 都市高光壓縮：衛星影像的水泥屋頂在低空看偏白（Q4 觀察），亮處往灰調收
  float urbanTone = mix(1.0, 0.78, smoothstep(0.18, 0.55, lum) * wUrban);

  vec3 near = mix(vec3(1.0), max(m, vec3(0.2)), tdFade);
  vec3 farm = mix(vec3(1.0), mMid * urbanTone, tdFadeMid);
  diffuseColor.rgb *= near * farm;

  tdH = (canopy * 1.0 * wVeg + urb * 1.6 * wUrban + rk * 1.8 * wRock + soil * 0.5 * wSoil) * tdFade
    + (mid * 3.0 * (wVeg + wRock)) * tdFadeMid;
  tdRough = (0.04 * wVeg - 0.10 * wUrban - 0.04 * wRock) * tdFadeMid;
}
${ISLE_ALBEDO_GLSL}
${LAND_ALBEDO_GLSL}
${COAST_ALBEDO_GLSL}
${MOUNTAIN_ALBEDO_GLSL}
${ISLE_NORMAL_GLSL}
${ZONE_ALBEDO_GLSL}
if (tdAir > 0.001) {
  float tdGrassH;
  vec3 tdGrass = tdAirfieldGrass(vTDWorld.xz, tdFwGrass, tdGrassH);
  diffuseColor.rgb = mix(diffuseColor.rgb, tdGrass, tdAir);
  tdH = mix(tdH, tdGrassH * uTDStrength, tdAir);
  tdRough = mix(tdRough, 0.06, tdAir);
}
`;

/** 取代 #include <normal_fragment_maps>：先套凹凸貼圖，再以 tdH（地表細節的高度）擾動法線 */
export const TERRAIN_DETAIL_NORMAL = /* glsl */ `
#ifdef USE_BUMPMAP
{
  // 導數須在分支外計算
  vec3 tdPx = dFdx(-vViewPosition), tdPy = dFdy(-vViewPosition);
  vec2 tdBase = dHdxy_fwd();
  vec2 tdDH = vec2(dFdx(tdH), dFdy(tdH)) * 0.6;
  float tdNear = 1.0 - smoothstep(${BUMP_FADE0_M.toFixed(1)}, ${BUMP_FADE1_M.toFixed(1)}, tdDist);
  if (tdNear > 0.0) normal = tdBumpNormal(tdPx, tdPy, normal, tdBase * tdNear, faceDirection);
  if (tdFadeMid > 0.001) normal = tdBumpNormal(tdPx, tdPy, normal, tdDH, faceDirection);
}
#else
#include <normal_fragment_maps>
#endif
${MOUNTAIN_NORMAL_GLSL}
`;

/**
 * V9 夜間城市燈光（放在 #include <emissivemap_fragment> 之後）。
 * 依衛星色判斷建成區（低飽和、中等亮度、平地、海拔約 600 m 以下），以 14 m 格子隨機散布的光點表示路燈與窗光；
 * 光點小於約 2 個像素時改用其平均亮度（遠看成為連續的暖色光毯，不閃爍），另加一層微弱的地面散射光。
 * 顏色以暖色（鈉燈、暖白）為主，夾雜白色 LED（比例為遊戲設定）。
 * 光點只代表「還沒畫出來」的房屋與路燈：在市郊房屋的繪製範圍內（uTDTown，沒有房屋的地區以 900 m 計）
 * 已有真正的窗光與路燈，近看的光點會變成空地上憑空發亮的白點，因此由近而遠淡入；近處改為整片微弱的散射光。
 */
export const TERRAIN_NIGHT_EMISSIVE = /* glsl */ `
if (uNight > 0.001) {
  vec3 a0 = tdSat0;
  float l0 = dot(a0, vec3(0.2126, 0.7152, 0.0722));
  float m0 = max(a0.r, max(a0.g, a0.b));
  float s0 = (m0 - min(a0.r, min(a0.g, a0.b))) / (m0 + 1e-4);
  float veg0 = smoothstep(0.004, 0.03, a0.g - max(a0.r, a0.b * 1.05)) * smoothstep(0.26, 0.46, s0);
  float slope0 = 1.0 - clamp(vTDNormal.y, 0.0, 1.0);
  float urb = (1.0 - veg0) * (1.0 - smoothstep(0.22, 0.40, s0)) * smoothstep(0.07, 0.16, l0) * (1.0 - smoothstep(0.32, 0.5, l0))
    * (1.0 - smoothstep(0.12, 0.3, slope0)) * step(1.0, vTDWorld.y) * (1.0 - smoothstep(250.0, 600.0, vTDWorld.y));
  // 機場草皮與沙灘沒有住家燈光；農地只留零星農舍（影像中的收割田、乾草地亮度與市區相近，會被誤判）
  urb *= (1.0 - tdAir) * (1.0 - clamp(vTDLand.z, 0.0, 1.0)) * (1.0 - 0.75 * clamp(vTDLand.x, 0.0, 1.0)) * (1.0 - 0.8 * tdZone);
  if (urb > 0.01) {
    vec2 xz = vTDWorld.xz;
    float fwN = max(length(fwidth(xz)), 1e-3);
    vec2 g = xz / 14.0;
    vec2 cell = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = tdHash(cell);
    float on = step(1.0 - urb * 0.6, h);
    vec2 off = vec2(tdHash(cell + 7.1), tdHash(cell + 3.3)) - 0.5;
    float d = length(f - off * 0.6) * 14.0;
    float spot = exp(-d * d / 0.9) * on;
    float avg = urb * 0.6 * 0.0144;
    float lights = mix(spot, avg, smoothstep(0.8, 3.0, fwN));
    float town = max(uTDTown, 900.0);
    lights *= smoothstep(town * 0.45, town * 0.95, tdDist);
    vec3 lc = mix(vec3(1.0, 0.6, 0.3), vec3(0.95, 0.9, 0.82), step(0.7, tdHash(cell + 1.7)));
    totalEmissiveRadiance += (lc * lights * 4.2 + vec3(1.0, 0.62, 0.35) * urb * 0.012) * uNight;
  }
  // 市街近處：路燈與窗戶照到空地的光，依地坪顏色決定（強度為遊戲設定）；只看地表分類，不由衛星色猜測，農地才不會出現亮斑。
  // 遠處併入上面的光毯
  float street = clamp(vTDLand.y, 0.0, 1.0) * (1.0 - tdAir) * (1.0 - 0.5 * tdZone);
  if (street > 0.01) {
    float reach = max(uTDTown, 900.0);
    float lampLit = 0.12;
    #ifndef USE_MAP
    // 主題島的街道不屬於道路系統，沒有路面燈光：改由地坪畫出路燈照亮的光斑
    if (vTDLand.w > 0.015 && vTDLand.w < 0.21) lampLit = 0.06 + (0.22 + 0.62 * smoothstep(0.24, 0.86, tdNoise(vTDWorld.xz / 15.0 + 5.0))) * clamp(tdZone, 0.0, 1.0);
    #endif
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.79, 0.56) * street * lampLit * (1.0 - smoothstep(reach * 0.45, reach * 0.95, tdDist)) * uNight;
  }
}
`;

/** 放在 #include <roughnessmap_fragment> 之後 */
export const TERRAIN_DETAIL_ROUGHNESS = /* glsl */ `
roughnessFactor = clamp(roughnessFactor + tdRough, 0.04, 1.0);
`;

/** 把細節著色器接到 onBeforeCompile 取得的 shader 上 */
export function applyTerrainDetail(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uTDStrength = terrainDetailUniforms.uTDStrength;
  shader.uniforms.uNight = nightUniforms.uNight;
  shader.uniforms.uTDFar = terrainDetailUniforms.uTDFar;
  shader.uniforms.uTDMow = terrainDetailUniforms.uTDMow;
  shader.uniforms.uTDTown = terrainDetailUniforms.uTDTown;
  shader.uniforms.uTDCore = terrainDetailUniforms.uTDCore;
  shader.uniforms.uTDPlaza = terrainDetailUniforms.uTDPlaza;
  shader.uniforms.uSunState = sunState;
  Object.assign(shader.uniforms, mountainUniforms, zoneMapUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${TERRAIN_DETAIL_VERTEX_PARS}`)
    .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${TERRAIN_DETAIL_VERTEX}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${TERRAIN_DETAIL_FRAGMENT_PARS}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${TERRAIN_DETAIL_ALBEDO}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${TERRAIN_DETAIL_ROUGHNESS}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TERRAIN_NIGHT_EMISSIVE}`)
    .replace('#include <normal_fragment_maps>', TERRAIN_DETAIL_NORMAL);
}
