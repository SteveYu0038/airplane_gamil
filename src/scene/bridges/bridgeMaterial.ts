import * as THREE from 'three';
import { nightUniforms } from '../night/nightLights';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { SURF } from './solid';

/**
 * 橋體與鋼索的材質。橋體只用一個材質：頂點屬性指定材質編號與參數，紋理全部即時計算，不使用貼圖。
 * - 混凝土：節塊接縫或模板水平縫（參數 < 128 為沿橋間距、≥ 128 為垂直間距，單位 0.1 m）、水痕，海面附近為潮間帶的深色附著物
 * - 鋪面、鋼材、拋石、擋土牆面板、燈帶與字牌
 * 顏色為遊戲設定（公開資料未載明色號，需驗證）。
 */
export interface BridgeUniforms {
  /** 橋塔與鋼索的投光顏色（線性色） */
  uLamp: { value: THREE.Color };
  /** 一個像素的張角（弧度） */
  uPx: { value: number };
}

const is = (id: number): string => `(gbId > ${(id - 0.5).toFixed(1)} && gbId < ${(id + 0.5).toFixed(1)})`;

const PARS = /* glsl */ `
varying vec2 vGbUv;
varying vec4 vGbSurf; // 材質、明暗、夜間打光、參數
centroid varying vec3 vGbPos; // 近乎側視的窄面在像素中心取樣會外推到水面以下，邊緣出現黑點
varying vec3 vGbNor;
uniform vec3 uLamp;
uniform float uNight;
${DETAIL_NOISE_GLSL}
// 每隔 period 一道、半寬 w 的線；解析不到時依覆蓋比例變淡
float gbLine(float x, float period, float w, float fw) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float we = max(w, fw * 0.7);
  return (w / we) * (1.0 - smoothstep(we - fw * 0.5, we + fw * 0.5, d)) * (1.0 - smoothstep(0.35, 0.8, fw / period));
}
float gbAt(float x, float c, float w, float fw) {
  float we = max(w, fw * 0.7);
  return (w / we) * (1.0 - smoothstep(we - fw * 0.5, we + fw * 0.5, abs(x - c)));
}
vec3 gbRough; // 粗糙度、金屬度、自發光比例
vec3 gbConcrete(vec3 base, float param, vec2 uv, vec2 fw) {
  float side = 1.0 - smoothstep(0.35, 0.75, abs(vGbNor.y));
  vec2 h = vec2(vGbPos.x + vGbPos.z, vGbPos.x - vGbPos.z);
  float broad = tdNoise(h / 23.0 + vGbPos.y / 9.0);
  float mid = tdNoise(vec2(uv.x / 1.9, uv.y / 1.3) + 17.0);
  vec3 c = base * (0.86 + 0.22 * broad) * (0.95 + 0.10 * mix(0.5, mid, tdLod(1.6, max(fw.x, fw.y))));
  // 節塊或模板：相鄰塊的色差與接縫
  float gap = param < 127.5 ? param * 0.1 : (param - 128.0) * 0.1;
  if (gap > 0.05) {
    float x = param < 127.5 ? uv.x : uv.y;
    float f = param < 127.5 ? fw.x : fw.y;
    float seen = 1.0 - smoothstep(0.25, 0.6, f / gap);
    c *= 1.0 + (tdHash(vec2(floor(x / gap), 7.0)) - 0.5) * 0.09 * seen;
    c *= 1.0 - 0.38 * gbLine(x, gap, 0.025, f);
  }
  // 水痕：沿立面往下拉長
  float run = tdNoise(vec2(uv.x / 0.55, vGbPos.y / 6.0)) * 0.6 + tdNoise(vec2(uv.x / 2.3 + 40.0, vGbPos.y / 11.0)) * 0.4;
  // 各跨、各面的水痕多寡不同，避免整座橋一樣密
  float worn = mix(0.25, 1.0, smoothstep(0.35, 0.7, tdNoise(h / 31.0 + 90.0)));
  c *= 1.0 - side * 0.24 * worn * smoothstep(0.52, 0.86, run) * tdLod(0.9, fw.x);
  // 海面附近：潮間帶的藻類與藤壺，上方為浪花打濕的深色帶
  float edge = vGbPos.y + (tdNoise(vec2(uv.x / 1.4, 3.0)) - 0.5) * 0.7;
  float wet = 1.0 - smoothstep(1.2, 3.4, edge);
  c = mix(c, c * vec3(0.62, 0.62, 0.58), wet);
  c = mix(c, mix(vec3(0.035, 0.042, 0.026), vec3(0.16, 0.155, 0.135), smoothstep(0.55, 0.8, tdNoise(uv * 2.7 + 9.0))), 1.0 - smoothstep(0.35, 1.1, edge));
  return c;
}
// 拋石：大小不一的石塊（沃羅諾伊格），石縫較暗；n 為石面的傾斜
vec3 gbRock(vec2 p, vec2 fw, out vec2 n) {
  vec2 q = p / 1.35;
  vec2 i = floor(q);
  float a = 9.0, b = 9.0;
  vec2 id = vec2(0.0), at = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = i + vec2(float(x), float(y));
    vec2 o = g + 0.12 + 0.76 * vec2(tdHash(g), tdHash(g + 57.0)) - q;
    float d = dot(o, o);
    if (d < a) { b = a; a = d; id = g; at = o; } else if (d < b) b = d;
  }
  float seen = tdLod(1.35, max(fw.x, fw.y));
  float gap = smoothstep(0.02, 0.20, sqrt(b) - sqrt(a));
  n = -at * 1.1 * seen * gap;
  float tone = tdHash(id + 31.0);
  vec3 c = mix(vec3(0.115, 0.110, 0.100), vec3(0.265, 0.252, 0.225), tone) * (0.85 + 0.3 * tdNoise(p * 3.1));
  return mix(vec3(0.150, 0.144, 0.130), c * mix(0.22, 1.0, gap), seen);
}
vec3 gbPaint(float k) {
  if (k < 0.5) return vec3(0.62, 0.63, 0.62);   // 白
  if (k < 1.5) return vec3(0.40, 0.42, 0.43);   // 鍍鋅
  if (k < 2.5) return vec3(0.52, 0.56, 0.58);   // 淺灰藍（鋼箱梁）
  if (k < 3.5) return vec3(0.055, 0.058, 0.060); // 深灰（伸縮縫、支承）
  if (k < 4.5) return vec3(0.46, 0.035, 0.025); // 紅
  if (k < 5.5) return vec3(0.045, 0.16, 0.24);  // 藍
  return vec3(0.10, 0.16, 0.18);                // 玻璃
}`;

const COLOR = /* glsl */ `#include <color_fragment>
{
  float gbId = floor(vGbSurf.x + 0.5);
  float shade = vGbSurf.y;
  float param = floor(vGbSurf.w + 0.5);
  vec2 uv = vGbUv;
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  gbRough = vec3(0.9, 0.0, 0.0);
  gbTilt = vec2(0.0);
  vec3 c;
  if ${is(SURF.asphalt)} {
    c = vec3(0.042, 0.042, 0.044) * (0.86 + 0.28 * tdNoise(vec2(uv.x * 0.09, uv.y * 0.9)));
    c *= 0.94 + 0.12 * mix(0.5, tdNoise(uv * 9.0), tdLod(0.11, max(fw.x, fw.y)));
    // 伸縮縫以外的橫向施工縫
    c *= 1.0 - 0.25 * gbLine(uv.x, 50.0, 0.03, fw.x);
    gbRough.x = 0.93;
  } else if ${is(SURF.paving)} {
    // 人行道與慢車道鋪面：param 0＝淺灰地磚、1＝瀝青加白色邊線（uv.y 為離橋中心線的距離）
    if (param < 0.5) {
      vec2 g = uv / vec2(0.6, 0.3);
      g.x += 0.5 * mod(floor(g.y), 2.0);
      float seen = tdLod(0.45, max(fw.x, fw.y));
      c = vec3(0.27, 0.245, 0.215) * (1.0 + (tdHash(floor(g) + 3.0) - 0.5) * 0.24 * seen);
      c *= 1.0 - 0.3 * max(gbLine(uv.x + 0.3 * mod(floor(uv.y / 0.3), 2.0), 0.6, 0.012, fw.x), gbLine(uv.y, 0.3, 0.012, fw.y));
    } else {
      c = vec3(0.058, 0.056, 0.054) * (0.86 + 0.28 * tdNoise(vec2(uv.x * 0.12, uv.y * 1.3)));
    }
    gbRough.x = 0.92;
  } else if ${is(SURF.steel)} {
    c = gbPaint(param);
    c *= 0.92 + 0.14 * tdNoise(vec2(uv.x / 6.0, uv.y / 0.8) + 5.0);
    if (param > 1.5 && param < 2.5) {
      // 鋼箱梁：每 20 m 一節的銲道與加勁板的淡影
      c *= 1.0 - 0.28 * gbLine(uv.x, 20.0, 0.03, fw.x);
      c *= 1.0 - 0.06 * gbLine(uv.x, 4.0, 0.05, fw.x);
      c *= 1.0 - 0.16 * smoothstep(0.55, 0.85, tdNoise(vec2(uv.x / 0.7, uv.y / 5.0))) * tdLod(0.9, fw.x);
    }
    gbRough = vec3(param > 5.5 ? 0.12 : 0.55, param > 0.5 && param < 1.5 ? 0.25 : 0.08, 0.0);
  } else if ${is(SURF.rock)} {
    c = gbRock(uv, fw, gbTilt);
    float edge = vGbPos.y + (tdNoise(uv * 0.8) - 0.5) * 0.8;
    c *= mix(1.0, 0.45, 1.0 - smoothstep(0.7, 2.0, edge));
    c = mix(c, vec3(0.032, 0.040, 0.024), 0.8 * (1.0 - smoothstep(0.0, 0.8, edge)));
    gbRough.x = 0.97;
  } else if ${is(SURF.led)} {
    c = vec3(0.45);
    gbRough = vec3(0.5, 0.0, 1.0);
  } else if ${is(SURF.letter)} {
    c = param < 0.5 ? vec3(0.34, 0.012, 0.008) : vec3(0.56, 0.38, 0.11);
    gbRough = vec3(param < 0.5 ? 0.85 : 0.45, param < 0.5 ? 0.0 : 0.35, 0.0);
  } else if ${is(SURF.wall)} {
    // 加勁擋土牆的預鑄面板：2 × 1.5 m，錯縫
    c = gbConcrete(vec3(0.355, 0.348, 0.325), 0.0, uv, fw);
    float row = floor(uv.y / 1.5);
    float seen = tdLod(1.5, max(fw.x, fw.y));
    c *= 1.0 + (tdHash(vec2(floor(uv.x / 2.0 + 0.5 * mod(row, 2.0)), row)) - 0.5) * 0.14 * seen;
    c *= 1.0 - 0.42 * max(gbLine(uv.x + mod(row, 2.0), 2.0, 0.02, fw.x), gbLine(uv.y, 1.5, 0.02, fw.y));
  } else {
    c = gbConcrete(${is(SURF.tower)} ? vec3(0.50, 0.495, 0.47) : vec3(0.375, 0.368, 0.345), param, uv, fw);
  }
  diffuseColor.rgb = c * shade;
}`;

export function createBridgeMaterial(u: BridgeUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.55 });
  mat.name = 'GreatBridge';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uNight: nightUniforms.uNight });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aUv;\nattribute vec4 aSurf;\nvarying vec2 vGbUv;\nvarying vec4 vGbSurf;\ncentroid varying vec3 vGbPos;\nvarying vec3 vGbNor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGbUv = aUv;\nvGbSurf = vec4(aSurf.x, aSurf.yz / 255.0, aSurf.w);\nvGbPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvGbNor = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}\nvec2 gbTilt;`)
      .replace('#include <color_fragment>', COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gbRough.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gbRough.y;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // 導數要在分支外計算
        vec3 px = dFdx(vGbPos), py = dFdy(vGbPos);
        vec2 tx = dFdx(vGbUv), ty = dFdy(vGbUv);
        if (dot(gbTilt, gbTilt) > 0.0) {
          // 石面傾斜：以斷面座標的兩個方向擾動法線
          float det = tx.x * ty.y - ty.x * tx.y;
          vec3 along = (px * ty.y - py * tx.y) * sign(det), down = (py * tx.x - px * ty.x) * sign(det);
          vec3 bend = normalize(along + 1e-6) * gbTilt.x + normalize(down + 1e-6) * gbTilt.y;
          normal = normalize(normal + (viewMatrix * vec4(bend, 0.0)).xyz);
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uNight > 0.001) {
          vec3 lit = min(diffuseColor.rgb, vec3(0.6)) * uLamp * vGbSurf.z * 1.75;
          if (gbRough.z > 0.5) lit = uLamp * vGbSurf.z * 1.5;
          totalEmissiveRadiance += lit * uNight;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'great-bridge-r7';
  return mat;
}

/**
 * 鋼索：面向相機的色帶。頂點為索上的點，normal 為索的方向、aCable＝[左右 ±半徑, 夜間打光, 顏色]。
 * 不到約 0.9 個像素時撐到該寬度並依比例變淡，遠看只會變細變淡，不會斷續閃爍。
 * 寫入深度，後處理的環境光遮蔽與空氣透視才會以鋼索本身的距離計算，不會透出後方的物體。
 */
export function createCableMaterial(u: BridgeUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0, envMapIntensity: 0.7, transparent: true, side: THREE.DoubleSide });
  mat.name = 'GreatBridgeCable';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uNight: nightUniforms.uNight });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCable;\nuniform float uPx;\nvarying vec3 vGbCable;')
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 gbEye = cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz;
        float gbDist = length(gbEye);
        vec3 gbAcross = cross(normal, gbEye);
        gbAcross /= max(length(gbAcross), 1e-3);
        float gbHalf = abs(aCable.x);
        float gbDraw = max(gbHalf, gbDist * uPx * 0.45);
        vGbCable = vec3(gbHalf, aCable.yz);
        vec3 objectNormal = normalize(normalize(cross(gbAcross, normal)) * sign(dot(cross(gbAcross, normal), gbEye)) + gbAcross * sign(aCable.x) * 0.8);`
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = position + gbAcross * (sign(aCable.x) * gbDraw);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGbCable;\nuniform vec3 uLamp;\nuniform float uNight;\nuniform float uPx;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor = vec4(vGbCable.z < 0.5 ? vec3(0.60, 0.61, 0.60) : vec3(0.52, 0.50, 0.44), pow(min(1.0, vGbCable.x / (length(vViewPosition) * uPx * 0.45)), 0.7));')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uLamp * vGbCable.y * 1.5 * uNight;');
  };
  mat.customProgramCacheKey = () => 'great-bridge-cable-r7';
  return mat;
}
