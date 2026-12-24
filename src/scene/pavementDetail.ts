import * as THREE from 'three';
import { sunGlint } from './atmosphere/sunState';
import { DETAIL_NOISE_GLSL } from './terrainDetail';

/**
 * 機場鋪面程序化細節（第五輪第一批）。
 *
 * 舊版跑道是一張 512 × 4,096 的畫布貼圖（縱向 0.73 m／像素），停機坪與道肩則是 512² 重複貼圖，
 * 近看模糊、遠看有規則圖樣。這裡改在片段著色器內依「機場座標（公尺）」即時計算，不使用底色貼圖：
 * - 混凝土：5 m 版塊、填縫、逐塊色差與更換過的新版塊、輪跡污漬、骨材顆粒
 * - 瀝青：攤鋪接縫、修補塊、封填裂縫、骨材顆粒
 * - 跑道：瀝青底＋解析標線（邊線、跑道頭斑馬線、中心線、瞄準點、接地區）＋編號貼圖＋胎痕
 * - 跑道道肩：瀝青底＋跑道頭外的黃色人字紋（跑道頭前區域標線）
 * - 人行鋪面：10 × 20 cm 高壓磚交丁排列，每 3.6 m 一道深色飾帶（航廈前廣場與人行道）
 * - 滑行道（主題島與場站下載前的簡化滑行道）：瀝青底＋黃色中心線與雙邊線
 *
 * 所有線條都以「像素涵蓋範圍內的面積比例」計算（方波積分後相減），遠近都不閃爍、不糊化。
 * 標線尺寸參考 ICAO Annex 14 Vol. I 第 5 章的一般規定；版塊尺寸、色差、胎痕分布為推估（均需驗證）。
 */
export type PavementKind = 'concrete' | 'asphalt' | 'paver' | 'runway' | 'shoulder' | 'taxiway';

/** 跑道編號貼圖涵蓋的正方形邊長（公尺）；數字高 12 m、寬 4 m */
export const DESIGNATOR_BOX_M = 12;
/** 編號框近端距跑道頭（公尺）：斑馬線 6～36 m 之後再留 12 m */
export const DESIGNATOR_START_M = 48;

/** 跑道頭斑馬線：每側條數與中心間距（ICAO：30 m＝8 條、45 m＝12 條、60 m＝16 條，條寬 1.8 m） */
export function thresholdStripes(widthM: number): { perSide: number; pitchM: number } {
  const perSide = Math.max(2, Math.round((widthM * 6) / 45));
  return { perSide, pitchM: Math.min(3.4, (widthM / 2 - 3.5) / perSide) };
}

export const PAVEMENT_PARS = /* glsl */ `
varying vec2 vPv;
${DETAIL_NOISE_GLSL}
// 寬 w、中心 c 的線條在像素範圍 fw 內的涵蓋比例
float pvBox(float x, float c, float w, float fw) {
  float a = x - c;
  return clamp((a + 0.5 * w) / fw + 0.5, 0.0, 1.0) - clamp((a - 0.5 * w) / fw + 0.5, 0.0, 1.0);
}
float pvInt(float x, float p, float w) {
  float k = floor(x / p);
  return k * w + min(x - k * p, w);
}
// 週期 p、每週期自 0 起寬 w 的線條涵蓋比例（方波積分相減）
float pvRep(float x, float p, float w, float fw) {
  return (pvInt(x + 0.5 * fw, p, w) - pvInt(x - 0.5 * fw, p, w)) / fw;
}
// 骨材顆粒與中尺度深淺：以 0 為中心
float pvGrain(vec2 p, float fw) {
  return (tdNoise(p / 0.05) - 0.5) * tdLod(0.05, fw) + (tdNoise(p / 0.17 + 7.0) - 0.5) * 0.8 * tdLod(0.17, fw)
    + (tdNoise(p / 0.9 + 3.0) - 0.5) * 0.45 * tdLod(0.9, fw);
}
vec3 pvAsphalt(vec2 p, vec2 f2, float fw, vec3 base, inout float rough) {
  float m = (tdNoise(p / 31.0) - 0.5) * 0.16 + (tdNoise(p / 7.3 + 11.0) - 0.5) * 0.12 * tdLod(7.3, fw);
  // 攤鋪接縫（7.5 m 一道）與兩側的批次色差
  float lane = floor(p.x / 7.5);
  m += (tdHash(vec2(lane, floor(p.y / 160.0))) - 0.5) * 0.09;
  float seam = pvRep(p.x, 7.5, 0.05, f2.x) * (0.4 + 0.6 * tdNoise(vec2(p.x * 0.1, p.y / 3.0)));
  // 修補塊：約 40 m 一格、一成五有，邊緣為鋸切直線
  vec2 cell = floor(p / vec2(15.0, 41.0));
  vec2 q = p - (cell + 0.5) * vec2(15.0, 41.0);
  float hp = tdHash(cell + 19.0);
  vec2 hs = vec2(1.6 + 4.6 * tdHash(cell + 5.0), 3.0 + 13.0 * tdHash(cell + 9.0));
  float patchA = step(0.85, hp) * pvBox(q.x, 0.0, 2.0 * hs.x, f2.x) * pvBox(q.y, 0.0, 2.0 * hs.y, f2.y);
  float rim = step(0.85, hp) * (pvBox(q.x, 0.0, 2.0 * hs.x + 0.12, f2.x) * pvBox(q.y, 0.0, 2.0 * hs.y + 0.12, f2.y) - patchA);
  // 封填裂縫：約 23 m 一格、兩成五有，橫向近似直線、帶細碎擺動
  float cy = floor(p.y / 23.0);
  float hx = tdHash(vec2(cy, floor(p.x / 34.0)) + 41.0);
  float yc = (cy + 0.2 + 0.6 * tdHash(vec2(cy, 7.0) + floor(p.x / 34.0))) * 23.0 + (tdNoise(vec2(p.x / 4.0, cy)) - 0.5) * 1.3 + (tdNoise(vec2(p.x / 0.6, cy + 0.5)) - 0.5) * 0.22;
  float crack = step(0.75, hx) * pvBox(p.y, yc, 0.045, max(f2.y, f2.x * 0.4)) * smoothstep(0.25, 0.4, tdNoise(vec2(p.x / 9.0, cy + 3.0)));
  vec3 c = base * (1.0 + m + pvGrain(p, fw) * 0.55);
  c *= mix(1.0, hp > 0.93 ? 1.22 : 0.74, patchA);
  c *= 1.0 - 0.45 * max(seam * 0.6, max(rim, crack));
  rough = 0.93 - 0.05 * patchA;
  return c;
}
vec3 pvConcrete(vec2 p, vec2 f2, float fw, inout float rough) {
  const float S = 5.0;
  vec2 id = floor(p / S);
  float ls = tdLod(S, fw);
  float h1 = tdHash(id + 3.0), h2 = tdHash(id + 57.0);
  // 逐塊色差、少數更換過的新版塊（較亮）與老化版塊（較暗）
  float tone = (h1 - 0.5) * 0.11 + step(0.965, h2) * 0.20 - step(h2, 0.03) * 0.13;
  float m = tone * ls + (tdNoise(p / 47.0) - 0.5) * 0.15 + (tdNoise(p / 13.0 + 5.0) - 0.5) * 0.10 * tdLod(13.0, fw);
  m += (tdNoise(p / 2.3 + id * 3.1) - 0.5) * 0.08 * tdLod(2.3, fw);
  // 刷毛紋：同一塊內沿單一方向
  m += (tdNoise(vec2(p.x / 0.03, p.y / 1.6) + id * 5.0) - 0.5) * 0.05 * tdLod(0.03, fw);
  // 填縫（深色彈性填料）與縫邊積塵
  float joint = max(pvRep(p.x + 0.015, S, 0.03, f2.x), pvRep(p.y + 0.015, S, 0.03, f2.y));
  vec2 e = abs(fract(p / S + 0.5) - 0.5) * S;
  float grime = (1.0 - smoothstep(0.02, 0.45, min(e.x, e.y))) * tdLod(0.45, fw) * (0.4 + 0.6 * tdNoise(p / 1.1));
  // 油漬與輪胎污痕：約 9 m 一格、兩成有
  vec2 oc = floor(p / 9.0);
  vec2 oq = p - (oc + 0.25 + 0.5 * vec2(tdHash(oc + 1.0), tdHash(oc + 2.0))) * 9.0;
  float od = length(oq * vec2(1.0, 0.7)) + (tdNoise(p / 0.35) - 0.5) * 0.5;
  float oil = step(0.8, tdHash(oc + 71.0)) * (1.0 - smoothstep(0.15, 0.4 + 1.1 * tdHash(oc + 73.0), od)) * tdLod(1.0, fw);
  vec3 c = vec3(0.335, 0.322, 0.298) * (1.0 + m + pvGrain(p, fw) * 0.26);
  c *= (1.0 - 0.62 * joint) * (1.0 - 0.13 * grime) * (1.0 - 0.38 * oil);
  rough = 0.86 - 0.22 * oil;
  return c;
}
vec3 pvPaver(vec2 p, vec2 f2, float fw, inout float rough) {
  // 飾帶：3.6 m 一格，寬 0.4 m
  float band = max(pvRep(p.x, 3.6, 0.4, f2.x), pvRep(p.y, 3.6, 0.4, f2.y));
  // 交丁排列：每排錯開半塊
  float row = floor(p.y / 0.1);
  float bx = p.x + 0.1 * mod(row, 2.0);
  vec2 id = vec2(floor(bx / 0.2), row);
  float lb = tdLod(0.2, fw);
  float joint = max(pvRep(bx, 0.2, 0.008, f2.x), pvRep(p.y, 0.1, 0.008, f2.y)) * tdLod(0.1, fw);
  float m = (tdHash(id + 13.0) - 0.5) * 0.22 * lb + (tdNoise(p / 1.7 + 3.0) - 0.5) * 0.10 * tdLod(1.7, fw);
  m += (tdNoise(p / 19.0) - 0.5) * 0.16 + (tdNoise(p / 5.3 + 9.0) - 0.5) * 0.10 * tdLod(5.3, fw);
  // 口香糖與水漬
  m -= 0.16 * smoothstep(0.66, 0.86, tdNoise(p / 2.9 + 41.0)) * tdLod(2.9, fw);
  vec3 c = mix(vec3(0.268, 0.246, 0.214), vec3(0.150, 0.138, 0.128), band) * (1.0 + m + pvGrain(p, fw) * 0.2);
  c *= 1.0 - 0.5 * joint;
  rough = 0.88;
  return c;
}
`;

const RUNWAY_PARS = /* glsl */ `
uniform vec4 uPvRunway;  // 長、寬、斑馬線每側條數、斑馬線間距
`;

const RUNWAY_ALBEDO = /* glsl */ `
{
  vec2 f2 = max(fwidth(vPv), vec2(1e-4));
  float fw = max(f2.x, f2.y);
  float x = vPv.x, ax = abs(x);
  float hl = 0.5 * uPvRunway.x, hw = 0.5 * uPvRunway.y;
  float d = hl - abs(vPv.y);                       // 距最近跑道頭
  vec2 duv = vec2((vPv.y < 0.0 ? x : -x) / ${DESIGNATOR_BOX_M.toFixed(1)} + 0.5, (d - ${DESIGNATOR_START_M.toFixed(1)}) / ${DESIGNATOR_BOX_M.toFixed(1)});
  float digit = texture2D(uPvDesignator, vec2((clamp(duv.x, 0.004, 0.996) + (vPv.y < 0.0 ? 0.0 : 1.0)) * 0.5, clamp(duv.y, 0.004, 0.996))).r;
  vec3 c = pvAsphalt(vPv, f2, fw, vec3(0.088, 0.086, 0.083), pvRough);
  // 中央輪跡帶較暗、邊緣積塵較亮
  c *= 1.0 - 0.16 * exp(-ax * ax / 60.0) + 0.12 * smoothstep(hw * 0.55, hw, ax);

  float paint = pvBox(ax, hw - 1.2, 0.9, f2.x) * step(6.0, d);                              // 邊線
  paint = max(paint, pvBox(d, 21.0, 30.0, f2.y) * pvRep(ax - 3.0, uPvRunway.w, 1.8, f2.x)
    * step(3.0, ax + 0.5 * f2.x) * step(ax, 3.0 + uPvRunway.z * uPvRunway.w - 0.8));        // 跑道頭斑馬線
  paint = max(paint, pvRep(vPv.y + hl - 75.0, 50.0, 30.0, f2.y) * step(75.0, d) * pvBox(ax, 0.0, 0.9, f2.x));  // 中心線
  paint = max(paint, pvBox(d, 430.0, 60.0, f2.y) * pvBox(ax, 13.5, 9.0, f2.x));             // 瞄準點
  float t1 = pvBox(ax, 10.5, 1.8, f2.x), t2 = pvBox(ax, 13.0, 1.8, f2.x), t3 = pvBox(ax, 15.5, 1.8, f2.x);
  float z3 = pvBox(d, 161.25, 22.5, f2.y);
  float z2 = z3 + pvBox(d, 311.25, 22.5, f2.y) + pvBox(d, 611.25, 22.5, f2.y);
  float z1 = z2 + pvBox(d, 761.25, 22.5, f2.y) + pvBox(d, 911.25, 22.5, f2.y);
  paint = max(paint, max(z1 * t1, max(z2 * t2, z3 * t3)));                                  // 接地區
  paint = max(paint, digit * step(abs(duv.x - 0.5), 0.5) * step(abs(duv.y - 0.5), 0.5));    // 編號
  // 漆面磨耗：露出骨材與細裂
  float wear = smoothstep(0.30, 0.52, tdNoise(vPv / 0.11) * 0.6 * tdLod(0.11, fw) + tdNoise(vPv / 1.7 + 2.0) * 0.55 + 0.3 * (1.0 - tdLod(0.11, fw)));
  float pa = paint * mix(0.62, 0.96, wear);
  c = mix(c, vec3(0.66, 0.655, 0.63) * (0.93 + 0.14 * tdNoise(vPv / 5.0)), pa);

  // 胎痕：主輪軌跡（中心線兩側約 3.8～5.3 m，A320／A350 主輪距之半）上的縱向細痕，集中於跑道頭內 250～900 m
  float tz = smoothstep(130.0, 420.0, d) * (1.0 - smoothstep(620.0, 1150.0, d));
  float lat = exp(-pow((ax - 3.9) / 1.35, 2.0)) + 0.62 * exp(-pow((ax - 5.6) / 1.7, 2.0)) + 0.16 * exp(-pow(ax / 1.3, 2.0));
  float s1 = tdNoise(vec2(x / 0.16, vPv.y / 27.0)), s2 = tdNoise(vec2(x / 0.55 + 9.0, vPv.y / 63.0 + 4.0));
  s1 = mix(0.5, s1, tdLod(0.16, f2.x)); s2 = mix(0.5, s2, tdLod(0.55, f2.x));
  float rubber = clamp(tz * lat * (0.25 + 0.80 * s1 + 0.70 * s2), 0.0, 0.92);
  // 單次接地的短痕
  float mark = step(0.62, tdNoise(vec2(x / 0.30 + 31.0, floor(vPv.y / 57.0) * 7.7))) * step(0.55, tdHash(vec2(floor(x / 0.6), floor(vPv.y / 57.0)) + 13.0));
  rubber = max(rubber, mark * tz * smoothstep(0.15, 0.7, lat) * 0.55 * tdLod(0.30, f2.x) * smoothstep(0.0, 0.12, fract(vPv.y / 57.0)) * smoothstep(1.0, 0.7, fract(vPv.y / 57.0)));
  c = mix(c, vec3(0.013, 0.013, 0.014), rubber * (1.0 - 0.25 * pa));
  pvRough = mix(mix(pvRough, 0.70, pa), 0.90, rubber); // 胎痕若偏光滑，逆光時會反而比路面亮
  diffuseColor.rgb = c;
}
`;

const SHOULDER_ALBEDO = /* glsl */ `
{
  vec2 f2 = max(fwidth(vPv), vec2(1e-4));
  float fw = max(f2.x, f2.y);
  vec3 c = pvAsphalt(vPv + 57.0, f2, fw, vec3(0.128, 0.124, 0.116), pvRough);
  float e = abs(vPv.y) - 0.5 * uPvRunway.x;        // 跑道頭外的距離
  float ax = abs(vPv.x);
  float chev = pvRep(e - ax, 20.0, 1.3, f2.x + f2.y) * step(1.5, e) * step(ax, 0.5 * uPvRunway.y - 1.0);
  c = mix(c, vec3(0.55, 0.36, 0.055), chev * 0.82 * (0.8 + 0.2 * tdNoise(vPv / 0.4)));
  // 外緣草屑與積塵
  float edge = smoothstep(0.5 * uPvRunway.y + 3.0, 0.5 * uPvRunway.y + 7.5, ax + (tdNoise(vPv / 1.9) - 0.5) * 2.4);
  c = mix(c, vec3(0.17, 0.155, 0.105), edge * 0.35);
  diffuseColor.rgb = c;
}
`;

const TAXIWAY_ALBEDO = /* glsl */ `
{
  vec2 f2 = max(fwidth(vPv), vec2(1e-4));
  float fw = max(f2.x, f2.y);
  float ax = abs(vPv.x), hw = 0.5 * uPvRunway.y;
  vec3 c = pvAsphalt(vPv + 23.0, f2, fw, vec3(0.112, 0.110, 0.104), pvRough);
  c *= 1.0 - 0.14 * exp(-ax * ax / 14.0);
  float paint = pvBox(ax, 0.0, 0.30, f2.x) + pvBox(ax, hw - 0.75, 0.15, f2.x) + pvBox(ax, hw - 1.05, 0.15, f2.x);
  c = mix(c, vec3(0.62, 0.41, 0.05), min(paint, 1.0) * (0.72 + 0.26 * tdNoise(vPv / 0.5)));
  diffuseColor.rgb = c;
}
`;

const SIMPLE_ALBEDO = (fn: string) => /* glsl */ `
{
  vec2 f2 = max(fwidth(vPv), vec2(1e-4));
  float fw = max(f2.x, f2.y);
  diffuseColor.rgb = ${fn};
}
`;

/** 鋪面濕潤度 0（乾）～1（積水膜），所有鋪面共用；由天候控制器依降雨累積設定 */
export const pavementWet = { value: 0 };

/** 濕鋪面：水膜填滿孔隙使底色變深、表面變光滑，會映出天空；低窪處先積水、較晚乾 */
export const WET_GLSL = /* glsl */ `
if (uPvWet > 0.002) {
  vec2 q = mat2(0.829, 0.559, -0.559, 0.829) * vPv;
  float low = tdNoise(q / 13.0 + 5.0) * 0.55 + tdNoise(q / 3.1 + 17.0) * 0.45;
  float film = smoothstep(0.0, 1.0, uPvWet * 1.5 - (1.0 - low) * 0.5);
  float puddle = film * smoothstep(0.58, 0.86, low);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.56, 0.57, 0.59), film);
  pvRough = mix(mix(pvRough, 0.52, film), 0.26, puddle);
}
`;

/** 鋪面分段長度（公尺） */
const PAVEMENT_SEGMENT_M = 100;

/**
 * 貼地鋪面的平面（x＝寬、z＝長）。沿長邊分段：跑道長 3 km，若只用兩個三角形，從旁邊低處看時
 * 三角形跨過相機兩側，深度內插誤差會大於道肩與跑道面 3 cm 的高差，跑道標線因而被道肩蓋住。
 */
export function pavementPlane(widthM: number, lengthM: number): THREE.PlaneGeometry {
  const seg = (m: number) => Math.max(1, Math.ceil(m / PAVEMENT_SEGMENT_M));
  const g = new THREE.PlaneGeometry(widthM, lengthM, seg(widthM), seg(lengthM));
  g.rotateX(-Math.PI / 2);
  return g;
}

export interface RunwaySurface {
  lengthM: number;
  widthM: number;
  /** 跑道編號貼圖（createDesignatorTexture），只有 'runway' 需要 */
  designatorMap?: THREE.Texture;
}

/** 把鋪面細節接到標準材質：底色與粗糙度改由著色器計算，幾何須為機場群組座標（x＝航向右側、−z＝航向） */
export function applyPavementDetail(mat: THREE.MeshStandardMaterial, kind: PavementKind, runway?: RunwaySurface): void {
  mat.map = null;
  mat.normalMap = null;
  mat.bumpMap = null;
  mat.metalness = 0;
  const needsRunway = kind === 'runway' || kind === 'shoulder' || kind === 'taxiway';
  if (needsRunway && !runway) throw new Error('跑道、道肩與滑行道材質需要長寬');
  if (kind === 'runway' && !runway?.designatorMap) throw new Error('跑道材質需要編號貼圖');
  const uniforms: Record<string, THREE.IUniform> = {};
  if (runway) {
    const s = thresholdStripes(runway.widthM);
    uniforms.uPvRunway = { value: new THREE.Vector4(runway.lengthM, runway.widthM, s.perSide, s.pitchM) };
    if (kind === 'runway') uniforms.uPvDesignator = { value: runway.designatorMap };
  }
  const body =
    kind === 'runway'
      ? RUNWAY_ALBEDO
      : kind === 'shoulder'
        ? SHOULDER_ALBEDO
        : kind === 'taxiway'
          ? TAXIWAY_ALBEDO
          : kind === 'paver'
          ? SIMPLE_ALBEDO('pvPaver(vPv, f2, fw, pvRough)')
          : kind === 'concrete'
          ? SIMPLE_ALBEDO('pvConcrete(vPv, f2, fw, pvRough)')
          : SIMPLE_ALBEDO('pvAsphalt(vPv, f2, fw, vec3(0.118, 0.115, 0.108), pvRough)');
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uPvWet: pavementWet, uPvGlint: sunGlint });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPv = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uPvWet;\nuniform float uPvGlint;\n${PAVEMENT_PARS}${needsRunway ? RUNWAY_PARS : ''}${kind === 'runway' ? 'uniform sampler2D uPvDesignator;\n' : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat pvRough = 0.9;\n${body}${WET_GLSL}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = pvRough;')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= mix(1.0, uPvGlint, step(0.002, uPvWet));');
  };
  mat.customProgramCacheKey = () => `pavement-${kind}-v2`;
  mat.needsUpdate = true;
}

/** 標線漆磨耗：以底色為準加入顆粒、褪色與局部剝落（露出鋪面色） */
export function applyPaintWear(mat: THREE.MeshStandardMaterial, lineWidthM = 0.3, amount = 0.45): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPvWear = { value: amount };
    shader.uniforms.uPvThin = { value: lineWidthM };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPv = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vPv;\nuniform float uPvWear;\nuniform float uPvThin;\n${DETAIL_NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float fw = max(length(fwidth(vPv)), 1e-4);
  vec2 dx = dFdx(vPv), dy = dFdy(vPv);
  float fwLine = sqrt(abs(dx.x * dy.y - dx.y * dy.x)); // 像素涵蓋面積的方根：低角度斜看時比最長邊合理
  float n = tdNoise(vPv / 0.09) * tdLod(0.09, fw) + 0.5 * (1.0 - tdLod(0.09, fw));
  float worn = smoothstep(0.52, 0.86, n * 0.55 + tdNoise(vPv / 1.3) * 0.5) * uPvWear;
  diffuseColor.rgb = mix(diffuseColor.rgb * (0.9 + 0.2 * tdNoise(vPv / 3.7)), vec3(0.21, 0.20, 0.185), worn);
  // 標線比像素細時改向鋪面色靠近：細線在遠處只會隨機命中像素，降低對比可避免斷續與閃爍
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.285, 0.255), smoothstep(uPvThin, uPvThin * 6.0, fwLine) * 0.85);
}`
      );
  };
  mat.customProgramCacheKey = () => 'pavement-paint-v2';
  mat.needsUpdate = true;
}

// 數字與字母的筆畫（4 × 12 單位的方格，y 向上）；筆畫寬 1 單位，形狀為 ICAO 跑道編號的一般比例（需驗證）
const GLYPHS: Readonly<Record<string, ReadonlyArray<ReadonlyArray<readonly [number, number]>>>> = {
  '0': [[[0.5, 2], [0.5, 10], [1.4, 11.5], [2.6, 11.5], [3.5, 10], [3.5, 2], [2.6, 0.5], [1.4, 0.5], [0.5, 2]]],
  '1': [[[1, 9.2], [2.3, 11.4], [2.3, 0]]],
  '2': [[[0.5, 9], [0.5, 10], [1.4, 11.5], [2.6, 11.5], [3.5, 10], [3.5, 8], [0.5, 1.6], [0.5, 0.5], [4, 0.5]]],
  '3': [[[0.5, 9.4], [0.5, 10], [1.4, 11.5], [2.6, 11.5], [3.5, 10], [3.5, 7.6], [2.6, 6.3], [1.5, 6.3]], [[2.6, 6.3], [3.5, 5], [3.5, 2], [2.6, 0.5], [1.4, 0.5], [0.5, 2], [0.5, 2.6]]],
  '4': [[[2.9, 0], [2.9, 11.6], [0.5, 3.6], [0.5, 2.9], [4, 2.9]]],
  '5': [[[3.7, 11.5], [0.6, 11.5], [0.6, 6.6], [2.5, 7], [3.5, 5.8], [3.5, 2], [2.6, 0.5], [1.4, 0.5], [0.5, 2], [0.5, 2.6]]],
  '6': [[[3.4, 9.6], [2.6, 11.5], [1.4, 11.5], [0.5, 10], [0.5, 2], [1.4, 0.5], [2.6, 0.5], [3.5, 2], [3.5, 5], [2.6, 6.5], [1.4, 6.5], [0.5, 5]]],
  '7': [[[0.2, 11.5], [3.5, 11.5], [3.5, 10.4], [1.4, 0]]],
  '8': [[[1.4, 6.2], [0.5, 7.5], [0.5, 10], [1.4, 11.5], [2.6, 11.5], [3.5, 10], [3.5, 7.5], [2.6, 6.2], [1.4, 6.2], [0.5, 4.9], [0.5, 2], [1.4, 0.5], [2.6, 0.5], [3.5, 2], [3.5, 4.9], [2.6, 6.2]]],
  L: [[[0.5, 12], [0.5, 0.5], [4, 0.5]]],
  R: [[[0.5, 0], [0.5, 11.5], [2.6, 11.5], [3.5, 10], [3.5, 7.8], [2.6, 6.3], [0.5, 6.3]], [[2.2, 6.3], [3.6, 0]]],
  C: [[[3.5, 9.4], [3.5, 10], [2.6, 11.5], [1.4, 11.5], [0.5, 10], [0.5, 2], [1.4, 0.5], [2.6, 0.5], [3.5, 2], [3.5, 2.6]]],
  '9': [[[0.6, 2.4], [1.4, 0.5], [2.6, 0.5], [3.5, 2], [3.5, 10], [2.6, 11.5], [1.4, 11.5], [0.5, 10], [0.5, 7], [1.4, 5.5], [2.6, 5.5], [3.5, 7]]],
};

/** 跑道編號貼圖：左半為沿航向端、右半為反向端，各涵蓋 12 × 12 m */
export function createDesignatorTexture(designators: readonly [string, string]): THREE.CanvasTexture {
  const N = 256;
  const cv = document.createElement('canvas');
  cv.width = N * 2;
  cv.height = N;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cv.width, N);
  ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  const u = N / DESIGNATOR_BOX_M;
  ctx.lineWidth = u;
  designators.forEach((label, side) => {
    const chars = [...label];
    const pitch = 5.6;
    const x0 = 6 - ((chars.length - 1) * pitch + 4) / 2;
    chars.forEach((ch, i) => {
      for (const path of GLYPHS[ch] ?? []) {
        ctx.beginPath();
        path.forEach(([gx, gy], k) => {
          const px = side * N + (x0 + i * pitch + gx) * u;
          const py = N - gy * u;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
    });
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.name = `runway-designator-${designators.join('-')}`;
  return tex;
}

/** 跑道編號只用到的字元都要有筆畫資料（單元測試用） */
export function designatorGlyphsAvailable(label: string): boolean {
  return label.length > 0 && [...label].every((c) => c in GLYPHS);
}
