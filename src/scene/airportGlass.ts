import * as THREE from 'three';
import { nightUniforms } from './night/nightLights';
import { DETAIL_NOISE_GLSL } from './terrainDetail';

/**
 * 航廈玻璃：由著色器計算室內深度，不增加幾何與貼圖。
 *
 * 1. addGlassRooms()：場站依材質合併後，找出每一片連續的玻璃帶，把樓板高、天花高、起點與長度寫成頂點屬性。
 *    玻璃帶上下一定是樓板或屋簷，因此室內的樓板與天花會和立面對齊；窗格也依玻璃帶的實際長寬等分。
 * 2. applyAirportGlass()：沿視線追到天花、地板、隔間或後牆，再疊上柱子、座椅與人影。
 *    挑高大廳看到二樓樓板與店面，一般樓層看到隔間與百葉，空橋與小窗只有淺層空間。
 *
 * 室內配置與亮度都是遊戲設定（推估，需驗證），不代表任何航廈的實際內裝。
 */

/** 高於此值視為挑高大廳（公尺） */
const HALL_M = 7.5;
/** 窗格的目標寬、高（公尺）；實際尺寸依玻璃帶等分 */
const PANE_W = 1.5;
const PANE_H = 2.3;

/** 沿牆方向（與著色器同一公式）：法線 n 的右手側水平向量 */
const tangent = (nx: number, nz: number): [number, number] => {
  const l = Math.hypot(nx, nz) || 1;
  return [nz / l, -nx / l];
};

/**
 * 加上頂點屬性 aGlRoom：[玻璃帶底高、頂高、沿牆起點、長度]。
 * 位置與法線都相同的頂點視為相連，同一平面上相鄰的面因此屬於同一片玻璃帶。朝上的採光罩長度為 0。
 */
export function addGlassRooms(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!pos || !nor || geo.getAttribute('aGlRoom')) return;
  const n = pos.count;
  const parent = new Uint32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a: number, b: number): void => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent[rb] = ra;
  };
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = [pos.getX(i) * 20, pos.getY(i) * 20, pos.getZ(i) * 20, nor.getX(i) * 40, nor.getY(i) * 40, nor.getZ(i) * 40].map(Math.round).join();
    const j = seen.get(key);
    if (j === undefined) seen.set(key, i);
    else join(j, i);
  }
  const count = geo.index ? geo.index.count : n;
  const at = (i: number) => (geo.index ? geo.index.getX(i) : i);
  for (let i = 0; i + 2 < count; i += 3) {
    join(at(i), at(i + 1));
    join(at(i), at(i + 2));
  }
  const box = new Map<number, [number, number, number, number]>();
  const along = (i: number): number => {
    const [tx, tz] = tangent(nor.getX(i), nor.getZ(i));
    return pos.getX(i) * tx + pos.getZ(i) * tz;
  };
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const y = pos.getY(i);
    const s = Math.abs(nor.getY(i)) > 0.5 ? 0 : along(i);
    const b = box.get(r);
    if (!b) box.set(r, [y, y, s, s]);
    else {
      b[0] = Math.min(b[0], y);
      b[1] = Math.max(b[1], y);
      b[2] = Math.min(b[2], s);
      b[3] = Math.max(b[3], s);
    }
  }
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const [y0, y1, s0, s1] = box.get(find(i))!;
    out.set([y0, y1, s0, s1 - s0], i * 4);
  }
  geo.setAttribute('aGlRoom', new THREE.BufferAttribute(out, 4));
}

/** 群組內使用航廈玻璃材質的網格都加上室內屬性 */
export function prepareAirportGlass(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && m.material.name === 'M_APT_Glass') addGlassRooms(m.geometry);
  });
}

const VERTEX = /* glsl */ `
{
  vGlP = position;
  vGlN = normal;
  vGlC = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  // z＝亂數種子（0～31，取格子中央避免內插誤差）
  vGlR = vec4(aGlRoom.xy, floor(fract(sin(dot(aGlRoom, vec4(12.99, 78.23, 37.72, 9.17)) + dot(floor(normal * 8.0 + 0.5), vec3(3.1, 7.7, 5.3))) * 4375.85) * 32.0) + 0.5, aGlRoom.w);
  vGlRot = modelMatrix[0].xz;
  vec2 glT = normalize(vec2(normal.z, -normal.x) + vec2(1e-6, 0.0));
  vGlS = dot(position.xz, glT) - aGlRoom.z;
}`;

const PARS = /* glsl */ `
varying vec3 vGlP;
varying vec3 vGlN;
varying vec3 vGlC;
varying vec4 vGlR;
varying float vGlS;
varying vec2 vGlRot;
uniform float uGlNight;
/** 照進室內的日光斑：表面反射率 × 透光率 */
float glSun = 0.0;
${DETAIL_NOISE_GLSL}
// 每隔 p 一條、寬 w 的線在像素寬 fw 內的涵蓋比例；看不清時改用平均值
float glBar(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  float ww = max(w, fw);
  return mix(clamp((ww * 0.5 - d) / fw + 0.5, 0.0, 1.0) * w / ww, w / p, smoothstep(0.3 * p, 0.8 * p, fw));
}
// [a, b] 區間在像素寬 fw 內的涵蓋比例
float glSpan(float x, float a, float b, float fw) {
  return clamp((x - a) / fw + 0.5, 0.0, 1.0) - clamp((x - b) / fw + 0.5, 0.0, 1.0);
}
// 店面與看板的顏色
vec3 glHue(float h) {
  return h < 0.22 ? vec3(0.95, 0.62, 0.28) : h < 0.40 ? vec3(0.20, 0.42, 0.72) : h < 0.55 ? vec3(0.78, 0.18, 0.16) : h < 0.70 ? vec3(0.22, 0.52, 0.34) : h < 0.85 ? vec3(0.92, 0.90, 0.84) : vec3(0.42, 0.26, 0.50);
}
/** 直立玻璃：回傳室內射出的輻射量；a＝窗格編號 */
vec3 glRoom(vec3 v, vec3 n, float s, float y, float dist, float px, vec2 pane) {
  vec3 t = normalize(vec3(n.z, 0.0, -n.x));
  float vd = max(-dot(v, n), 0.03), vs = dot(v, t), vy = v.y;
  float h = vGlR.y - vGlR.x, len = vGlR.w;
  bool hall = h > ${HALL_M.toFixed(1)}, slim = h < 1.7 || len < 2.0;
  float seed = floor(vGlR.z);
  float yf = vGlR.x - (slim ? 1.0 : 0.35), yc = vGlR.y + (slim ? 0.5 : 0.35);
  float D = hall ? 20.0 + 0.2 * seed : slim ? 2.6 : len < 12.0 ? 6.0 : 11.0;
  // 視線先碰到後牆、天花、地板或隔間
  float th = D / vd;
  int hit = 0;
  float tc = vy > 1e-4 ? (yc - y) / vy : 1e5;
  float tf = vy < -1e-4 ? (yf - y) / vy : 1e5;
  if (tc < th) { th = tc; hit = 1; }
  if (tf < th) { th = tf; hit = 2; }
  float W = 18.0;
  float bay0 = floor(s / W);
  if (!hall && !slim) {
    float tw = abs(vs) > 1e-4 ? ((vs > 0.0 ? (bay0 + 1.0) * W : bay0 * W) - s) / vs : 1e5;
    if (tw < th) { th = tw; hit = 3; }
  }
  float s2 = s + vs * th, y2 = y + vy * th, d2 = vd * th;
  float w = px * (1.0 + th / max(dist, 1.0));
  float bay = hall || slim ? floor(s2 / W) : bay0;
  float hb = tdHash(vec2(bay, seed));
  // 日間：靠窗處有日光，越往內越暗；夜間：只有燈光，部分區域只留夜燈
  float day = 1.0 - uGlNight;
  float zone = hb < 0.24 ? 0.10 : hb < 0.44 ? 0.42 : hb < 0.82 ? 1.0 : 1.6;
  zone = mix(max(zone, 0.7), zone, uGlNight);
  // 一般照明偏低，亮處集中在燈具、櫥窗與招牌：黃昏由外面看才有層次
  float lamp = (hall ? 0.25 : 0.21) * mix(0.34, 0.19, uGlNight) * zone;
  float sun = 0.44 * day * (0.72 + 0.56 * hb);
  vec3 warm = hb > 0.7 ? vec3(1.0, 0.86, 0.68) : vec3(1.0, 0.73, 0.43);
  vec3 lit = warm * lamp + vec3(0.88, 0.96, 1.05) * sun * exp(-d2 / 4.4);
  vec3 c;
  float lampGlow = mix(2.6, 8.0, uGlNight) * (0.45 + 0.55 * zone);
  if (hit == 1) {
    // 天花：垂直於立面的燈帶與格柵
    float p = hall ? 6.0 : 3.0;
    float strip = glBar(s2, p, hall ? 0.8 : 0.42, w * 1.3) * (1.0 - glBar(d2, 5.0, 0.7, w / max(abs(vy), 0.08)));
    c = vec3(0.62, 0.63, 0.63) * lit * (1.0 - 0.22 * glBar(s2, 0.6, 0.12, w * 1.3)) + warm * strip * lampGlow;
  } else if (hit == 2) {
    // 地板：拋光石材，映出燈帶與窗外天光
    float tile = glBar(s2, 1.2, 0.04, w) + glBar(d2, 1.2, 0.04, w / max(abs(vy), 0.08));
    float slabK = 1.0 + (tdHash(floor(vec2(s2, d2) / 1.2)) - 0.5) * 0.35 * tdLod(1.2, w);
    // 候機區鋪地毯（靠窗 2～7 m，每 9 m 一塊），其餘為石材走道
    vec3 rug = hb > 0.6 ? vec3(0.10, 0.17, 0.27) : hb > 0.3 ? vec3(0.30, 0.17, 0.10) : vec3(0.13, 0.22, 0.20);
    float mat = hall ? 0.0 : glSpan(d2, 2.0, 7.2, w / max(abs(vy), 0.08)) * (1.0 - glBar(s2, 9.0, 1.8, w));
    c = mix(vec3(0.50, 0.48, 0.45) * slabK * (1.0 - 0.25 * min(tile, 1.0)), rug, mat) * (lit + vec3(0.88, 0.96, 1.05) * 0.5 * sun * exp(-d2 / 3.0)) + warm * 0.10 * lamp * glBar(s2, hall ? 6.0 : 3.0, 1.1, w);
    c += vec3(0.020, 0.024, 0.028) * day * exp(-d2 / 9.0);
  } else {
    float along = hit == 3 ? d2 + 31.0 * bay : s2;
    float hw = y2 - yf;
    float cell = floor(along / 6.0);
    float hs = tdHash(vec2(cell, seed + 3.0));
    vec3 wall = hb > 0.72 ? vec3(0.44, 0.33, 0.23) : hb > 0.46 ? vec3(0.34, 0.42, 0.46) : vec3(0.66, 0.63, 0.57);
    float panel = 0.40 + 1.20 * mix(0.5, tdHash(vec2(floor(along / 2.4), seed + 9.0)), tdLod(2.4, w));
    // 洗牆燈：每 2.4 m 一盞，由上往下漸暗
    float wash = glBar(along + 1.2, 2.4, 0.9, w + 0.35) * smoothstep(-0.5, 1.0, hw / max(yc - yf, 1.0));
    c = wall * panel * (lit + warm * lamp * mix(3.2, 7.5, uGlNight) * wash);
    if (!slim) {
      // 店面：亮的櫥窗、深色貨架與發光招牌
      float shop = step(0.34, hs) * glSpan(fract(along / 6.0) * 6.0, 0.35, 5.65, w);
      float front = glSpan(hw, 0.25, 2.9, w) * shop;
      vec3 hue = glHue(tdHash(vec2(cell, 41.0 + seed)));
      // 店內：1.2 m 一座的貨架深淺不一，層板橫線與小件商品只在近處看得到；中間留出入口
      float rack = tdHash(vec2(floor(along / 1.2), cell + 5.0));
      vec2 good = floor(vec2(along / 0.24, hw / 0.42));
      vec3 item = mix(vec3(0.62), 0.25 + 0.95 * glHue(tdHash(good + cell)), 0.75 * tdLod(0.30, w));
      vec3 goods = mix(vec3(0.95, 0.86, 0.72), hue, 0.30) * item * (0.35 + 1.15 * rack) * (1.0 - 0.55 * glBar(hw, 0.42, 0.05, w));
      float door = glSpan(fract(along / 6.0) * 6.0, 2.3, 3.7, w);
      goods = mix(goods, vec3(0.16, 0.14, 0.12), door * 0.85);
      // 店內天花下緣的投射燈
      goods += vec3(1.0, 0.84, 0.62) * 1.4 * glSpan(hw, 2.55, 2.8, w) * glBar(along, 1.0, 0.3, w);
      c = mix(c, goods * warm * (lamp * mix(5.0, 38.0, uGlNight)) + 0.12 * lit, front);
      float sign = glSpan(hw, 3.05, 3.65, w) * shop * step(0.5, tdHash(vec2(cell, 77.0)));
      c = mix(c, hue * lampGlow * 0.55, sign);
      if (hall) {
        // 二樓樓板、玻璃欄杆與上層的燈
        float slab = glSpan(hw, 4.6, 5.4, w);
        c = mix(c, vec3(0.70) * lit * 1.2, slab);
        float up = step(5.4, hw);
        // 二樓：一半是餐廳與商店，其上是格柵牆與投射燈
        float cell2 = floor(along / 9.0);
        float open2 = step(0.42, tdHash(vec2(cell2, seed + 61.0))) * glSpan(fract(along / 9.0) * 9.0, 0.5, 8.5, w) * glSpan(hw, 5.5, 8.1, w);
        float lit2 = 0.25 + 1.0 * tdHash(vec2(floor(along / 1.5), cell2 + 2.0));
        vec3 fin = c * 0.62 * (1.0 - 0.7 * glBar(along, 0.9, 0.35, w));
        fin = mix(fin, warm * lampGlow * 0.5, glBar(along, 3.0, 0.8, w) * glSpan(hw, 8.5, 8.8, w));
        vec3 cafe = mix(vec3(0.95, 0.80, 0.58), glHue(tdHash(vec2(cell2, 13.0))), 0.35) * warm * lit2 * lamp * mix(4.0, 30.0, uGlNight) + 0.12 * lit;
        c = mix(c, mix(fin, cafe, open2), up);
        c *= 1.0 - 0.35 * glSpan(hw, 5.4, 6.5, w) * glBar(along, 1.5, 0.08, w) * tdLod(1.5, w);
      }
    }
  }
  // 日光斑：由室內該點沿太陽方向回推，出口在玻璃帶範圍內才照得到
  #if NUM_DIR_LIGHTS > 0
  {
    vec3 L = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
    L = vec3(L.x * vGlRot.x + L.z * vGlRot.y, L.y, L.z * vGlRot.x - L.x * vGlRot.y);
    float ln = dot(L, n);
    if (ln > 0.05 && L.y > 0.02 && hit != 1) {
      float k = d2 / ln, ye = y2 + L.y * k, se = s2 + dot(L, t) * k;
      float open = glSpan(ye, vGlR.x, vGlR.y, w * 2.0) * (1.0 - glBar(se, ${(PANE_W * 2).toFixed(1)}, 0.30, w * 2.0)) * (1.0 - glBar(ye - vGlR.x, ${PANE_H.toFixed(1)}, 0.12, w * 2.0));
      glSun = open * (hit == 2 ? 0.38 * L.y : 0.45 * (hit == 3 ? abs(dot(L, t)) : ln)) * 0.55 * RECIPROCAL_PI;
    }
  }
  #endif
  // 柱列（兩排）
  if (!slim) {
    for (int i = 0; i < 2; i++) {
      float dc = i == 0 ? 3.4 : (hall ? 12.0 : 8.2);
      float tk = dc / vd;
      if (tk >= th) continue;
      float sc = s + vs * tk;
      float wc = px * (1.0 + tk / max(dist, 1.0));
      float cov = glBar(sc + 4.5, 9.0, hall ? 0.95 : 0.65, wc);
      // 圓柱：一側受窗光
      float e = (fract((sc + 4.5) / 9.0 + 0.5) - 0.5) * 9.0;
      vec3 lk = warm * lamp + vec3(0.88, 0.96, 1.05) * sun * exp(-dc / 3.6);
      c = mix(c, vec3(0.66, 0.66, 0.64) * lk * (0.85 + 0.5 * e), cov);
      glSun *= 1.0 - cov;
    }
    // 候機座椅與人影：兩個深度平面
    for (int i = 0; i < 2; i++) {
      float dp = i == 0 ? 5.4 : 1.7;
      float tk = dp / vd;
      if (tk >= th) continue;
      float sp = s + vs * tk, yp = y + vy * tk - yf;
      float wp = px * (1.0 + tk / max(dist, 1.0));
      if (yp > 2.0 || yp < 0.0) continue;
      vec3 lk = warm * lamp + vec3(0.88, 0.96, 1.05) * sun * exp(-dp / 3.6);
      float row = floor(sp / 7.2) + float(i) * 19.0;
      float seat = step(0.42, tdHash(vec2(row, seed))) * glSpan(fract(sp / 7.2) * 7.2, 0.6, 6.6, wp);
      float back = seat * glSpan(yp, 0.38, 0.86, wp) * (1.0 - glBar(sp, 0.6, 0.07, wp));
      c = mix(c, vec3(0.055, 0.075, 0.11) * (lk + 0.25 * lamp), back * 0.95);
      glSun *= 1.0 - back;
      float id = floor(sp / 1.3);
      float hp = tdHash(vec2(id, 23.0 + float(i) * 7.0 + seed));
      if (hp > 0.70) {
        float x = (fract(sp / 1.3) - 0.5) * 1.3 + (fract(hp * 37.0) - 0.5) * 0.6;
        float tall = 1.55 + 0.25 * fract(hp * 91.0);
        float body = glSpan(yp, 0.0, tall - 0.24, wp) * glSpan(x, -0.21 + 0.05 * step(yp, 0.8), 0.21 - 0.05 * step(yp, 0.8), wp);
        float head = clamp((0.12 - length(vec2(x, yp - tall + 0.12))) / wp + 0.5, 0.0, 1.0);
        vec3 cloth = mix(vec3(0.05, 0.06, 0.08), glHue(fract(hp * 53.0)) * 0.5, step(0.5, fract(hp * 17.0)));
        c = mix(c, mix(vec3(0.42, 0.28, 0.20), cloth, step(yp, tall - 0.24)) * lk, max(body, head) * tdLod(0.8, wp));
      }
    }
  }
  // 一般樓層的捲簾：每格獨立，垂到不同高度
  if (!hall && !slim) {
    float hp = tdHash(pane + seed);
    float down = step(0.74, hp) * (0.25 + 0.75 * fract(hp * 29.0));
    float edge = glSpan(vGlR.y - y, -1.0, down * h, px);
    c = mix(c, vec3(0.62, 0.60, 0.55) * (0.55 * sun * 0.5 + lamp * 0.9), edge * step(0.01, down));
  }
  return c;
}`;

const BODY = /* glsl */ `
vec3 glEmit = vec3(0.0);
vec2 glTilt = vec2(0.0);
float glPane = 1.0;
float glCoat = 1.0;
float glMirror = 1.0;
{
  vec3 n = normalize(vGlN);
  vec3 ray = vGlP - vGlC;
  float dist = max(length(ray), 0.01);
  vec3 v = ray / dist;
  float px = max(min(length(dFdx(vGlP)), length(dFdy(vGlP))), 1e-4);
  float facing = abs(dot(v, n));
  float frame;
  if (abs(n.y) < 0.5) {
    float h = max(vGlR.y - vGlR.x, 0.1), len = max(vGlR.w, 0.1);
    float pw = len / max(1.0, floor(len / ${PANE_W.toFixed(2)} + 0.5)), ph = h / max(1.0, floor(h / ${PANE_H.toFixed(2)} + 0.5));
    float y = vGlP.y - vGlR.x;
    vec2 pane = floor(vec2(vGlS / pw, y / ph));
    float fs = px / max(facing, 0.05), fy = px;
    // 每兩格一根主豎框
    float mull = max(glBar(vGlS, pw, 0.05, fs), glBar(vGlS, pw * 2.0, 0.13, fs));
    frame = max(mull, glBar(y, ph, 0.07, fy));
    float hp = tdHash(pane + 3.0), hq = tdHash(pane + 57.0);
    vec2 f = fract(vec2(vGlS / pw, y / ph)) - 0.5;
    // 每片玻璃安裝角度略有不同，且中央微凸：反射的天際線會錯開
    glTilt = (vec2(hp, hq) - 0.5) * 0.022 + f * 0.014 * (0.4 + hp);
    // 遠處的玻璃窄於一個像素時，多重取樣會在三角形外取值，內插出的高度可能超出玻璃帶上下緣數公尺；
    // 不夾住的話，到天花或地板的距離會變成負值，日光衰減 exp(−深度) 反而爆增，超過半精度浮點上限（Mac 檢核 7）
    vec3 room = glRoom(v, n, vGlS, clamp(vGlP.y, vGlR.x, vGlR.y), dist, px, pane);
    // 各片鍍膜深淺不一：反射與透光略有差異
    glCoat = 0.2 + 2.0 * hq * hq * hq + 0.5 * hp;
    // 反射的內容：地面依距離深淺不一，地平線附近是較暗的建築與樹林
    vec3 rd = reflect(v, normalize(n + vec3(n.z, 0.0, -n.x) * glTilt.x + vec3(0.0, glTilt.y, 0.0)));
    float skyline = 0.03 + 0.07 * tdNoise(vec2(atan(rd.x, rd.z) * 9.0, 2.0)) + 0.05 * step(0.6, tdHash(vec2(floor(atan(rd.x, rd.z) * 40.0), 5.0)));
    float above = smoothstep(skyline - 0.006, skyline + 0.006, rd.y);
    vec2 gp = vGlP.xz + rd.xz * (max(vGlP.y, 0.5) / max(-rd.y, 0.02));
    float ground = 0.15 + 0.95 * tdNoise(gp / 21.0) + 0.6 * (tdNoise(gp / 5.0 + 9.0) - 0.5);
    glMirror = mix(rd.y < 0.0 ? mix(0.4, ground, smoothstep(0.0, -0.05, rd.y)) : 0.38, 1.0, above);
    glEmit = room * vec3(0.70, 0.78, 0.75) * (1.08 - 0.25 * hq);
  } else {
    // 採光罩：下方室內較暗，夜間透出室內燈光
    vec2 q = vGlP.xz;
    frame = max(glBar(q.x, 1.8, 0.09, px / max(facing, 0.05)), glBar(q.y, 1.8, 0.09, px / max(facing, 0.05)));
    float r = tdHash(floor(q / 1.8) + 11.0);
    glTilt = (vec2(r, fract(r * 7.0)) - 0.5) * 0.03;
    glEmit = mix(vec3(0.030, 0.036, 0.040), vec3(1.0, 0.86, 0.66) * 0.16, uGlNight) * (0.7 + 0.6 * r);
  }
  glPane = 1.0 - frame;
  glCoat *= glPane;
  // 掠射角反射變強，看到的室內變少
  float seen = glPane * (1.0 - pow(clamp(1.0 - facing, 0.0, 1.0), 4.0));
  glEmit *= seen;
  // 黃昏：低角度日光照進室內的比例與鏡面反射都降低，室內燈光才讀得出來
  glSun *= seen * mix(1.0, 0.12, uGlNight);
  glMirror *= mix(1.0, 0.28, uGlNight);
  diffuseColor.rgb = mix(vec3(0.010, 0.014, 0.016), vec3(0.33, 0.345, 0.36), frame);
  roughnessFactor = mix(0.05, 0.42, frame);
  metalnessFactor = 0.35 * frame;
}`;

/** 套用到機場套件的玻璃材質（M_APT_Glass）；幾何需先經過 addGlassRooms() */
export function applyAirportGlass(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aGlRoom;\nvarying vec3 vGlP;\nvarying vec3 vGlN;\nvarying vec3 vGlC;\nvarying vec4 vGlR;\nvarying float vGlS;\nvarying vec2 vGlRot;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      // 室內函式要讀太陽方向（directionalLights），因此放在全部宣告之後
      .replace('void main() {', `${PARS}\nvoid main() {`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${BODY}`)
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  vec3 glUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec3 glSide = cross(glUp, normal);
  normal = normalize(normal + (glTilt.y * glUp + glTilt.x * glSide) * glPane);
}`
      )
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = glEmit;')
      // directLight 為最後一盞平行光（太陽，已乘陰影）：玻璃在陰影裡時室內沒有日光斑
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n#if NUM_DIR_LIGHTS > 0\ntotalEmissiveRadiance += directLight.color * glSun;\n#endif')
      // 鍍膜玻璃的反射率高於一般玻璃
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor += vec3(0.040, 0.060, 0.072) * glCoat;\nmaterial.specularColorBlended += vec3(0.040, 0.060, 0.072) * glCoat;\nmaterial.specularColor *= mix(1.0, glMirror, glPane);\nmaterial.specularColorBlended *= mix(1.0, glMirror, glPane);\nmaterial.specularF90 *= mix(1.0, glMirror, glPane);');
  };
  mat.customProgramCacheKey = () => 'apt-glass-2';
  mat.needsUpdate = true;
}
