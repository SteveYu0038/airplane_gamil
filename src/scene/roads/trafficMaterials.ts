import * as THREE from 'three';
import { applyFarShadow } from '../engine/farShadow';
import { FOG_EXTINCTION_GLSL, fogAP } from '../atmosphere/aerialFog';
import { nightUniforms } from '../night/nightLights';
import { sunState } from '../atmosphere/sunState';
import { BRAKE_ON_M, FLOW_DT_S, FLOW_PER_CYCLE } from './signalFlow';
import { END_FADE_M, FLOW_CODE } from './trafficPlan';

/**
 * 道路車流的材質與著色器。遠處車輛、車燈、地面光斑與車底陰影的位置由顯示卡計算，
 * 公式與 trafficPlan.ts 的 carPose 相同（近處車輛由 CPU 計算），兩者在交界處才會重合。
 */

/** 路線資料貼圖的寬度（點） */
export const PATH_TEX_W = 1024;
/** 號誌車道表格每列的數值個數；貼圖每個像素存 4 個（three.js 的局部更新只支援 RGBA） */
export const TABLE_ROW = 1024;
/** 路面網格依距離抬高的量（roadSystem.ts 的路面著色器），車輛一起抬高才不會陷進路面 */
export const ROAD_LIFT_M = 0.18;
export const ROAD_LIFT_PER_M = 0.0007;
/** 車輛投影的最遠距離（m）：太陽陰影圖只涵蓋相機附近約 195 m */
export const CAST_M = 330;
/** 車底陰影的最遠距離（m） */
const CONTACT_M = 1600;

export interface TrafficUniforms {
  /** 循環時間（秒） */
  uTime: { value: number };
  /** 號誌時鐘：週期計數、週期內的秒數 */
  uClock: { value: THREE.Vector2 };
  /** 時段的車流量（timeFactor） */
  uFlow: { value: number };
  /** 近處車輛（實體模型）、遠處車輛與車燈的顯示距離（m） */
  uNearM: { value: number };
  uFarM: { value: number };
  uLightM: { value: number };
  /** 一個像素的張角 */
  uPx: { value: number };
  /** 相機位置（陰影圖繪製時 cameraPosition 是光源的位置） */
  uCam: { value: THREE.Vector3 };
}

const POSE_GLSL = /* glsl */ `
attribute vec4 aRoute; // 第一點編號、段數、全長、起始相位
attribute vec4 aCar;   // 車速、橫向位置、出現門檻、半軸距
attribute vec4 aBody;  // 長、寬、高、車種
attribute vec4 aTint;  // 車色、沿線是否全線設路燈
attribute float aLag;  // 在平交道停等而落後的距離；負值表示正在煞車
uniform highp sampler2D uPath;
uniform highp sampler2D uTable; // 號誌車道的時間 → 位置表格（signalFlow.ts）
uniform float uTime;
uniform vec2 uClock;
uniform float uFlow;
uniform float uNearM;
uniform float uFarM;
vec3 tfC, tfD, tfR, tfU;
float tfScale, tfDist, tfBrake;
vec4 tfPoint(float i) {
  int k = int(aRoute.x + i + 0.5);
  return texelFetch(uPath, ivec2(k % ${PATH_TEX_W}, k / ${PATH_TEX_W}), 0);
}
vec3 tfAt(float d, float st) {
  float f = clamp(d / st, 0.0, aRoute.y);
  float i = min(floor(f), aRoute.y - 1.0);
  return mix(tfPoint(i).xyz, tfPoint(i + 1.0).xyz, f - i);
}
float tfCell(float k, float last) {
  int i = int(aRoute.w + clamp(k, 0.0, last) + 0.5);
  return texelFetch(uTable, ivec2((i % ${TABLE_ROW}) / 4, i / ${TABLE_ROW}), 0)[i % 4];
}
/** 查表得到沿行車方向的位置，與 signalFlow.ts 的 flowAt 相同 */
float tfFlow(float code) {
  float lap = floor(code / 16.0);
  float span = code - lap * 16.0;
  float last = span * ${FLOW_PER_CYCLE.toFixed(1)} - 1.0;
  float f = mod(uClock.x + lap, span) * ${FLOW_PER_CYCLE.toFixed(1)} + uClock.y / ${FLOW_DT_S.toFixed(2)};
  float i = min(last, floor(f));
  float a = tfCell(i - 1.0, last), b = tfCell(i, last), c = tfCell(i + 1.0, last), d = tfCell(i + 2.0, last);
  float p = b - a, q = c - b, r = d - c;
  float m0 = p * q > 0.0 ? 2.0 * p * q / (p + q) : 0.0;
  float m1 = q * r > 0.0 ? 2.0 * q * r / (q + r) : 0.0;
  float g = f - i, h = g * g;
  tfBrake = r - p < -${BRAKE_ON_M.toFixed(2)} || (q < 3.0 && r < q + 0.6) ? 1.0 : 0.0;
  return b + q * (3.0 - 2.0 * g) * h + m0 * (g - 2.0 * h + h * g) + m1 * (h * g - h);
}
/** 車輛中心（相對分塊中心）、車頭方向、右側、上方與縮放；eye 為相機的世界座標 */
void tfPose(vec3 eye) {
  float total = aRoute.z;
  float st = total / aRoute.y;
  float s;
  tfBrake = 0.0;
  if (abs(aCar.x) >= ${FLOW_CODE.toFixed(1)}) {
    s = tfFlow(abs(aCar.x) - ${FLOW_CODE.toFixed(1)}) - abs(aLag);
    if (aCar.x < 0.0) s = total - s;
  } else s = mod(aRoute.w + aCar.x * uTime - sign(aCar.x) * abs(aLag), total);
  if (aLag != 0.0) tfBrake = step(aLag, 0.0);
  float inner = min(s, total - s);
  s = clamp(s, 0.0, total);
  vec3 a = tfAt(max(0.0, s - aCar.w), st);
  vec3 b = tfAt(min(total, s + aCar.w), st);
  tfD = normalize((b - a) * sign(aCar.x));
  float i = min(floor(s / st), aRoute.y - 1.0);
  float f = s / st - i;
  vec2 w = vec2(tfPoint(i).w, tfPoint(i + 1.0).w);
  float wide = mix(fract(w.x), fract(w.y), f) * 10.0;
  vec2 shown = step(vec2(aCar.z), floor(w) * 0.01 * uFlow);
  tfR = normalize(vec3(-tfD.z, 0.0, tfD.x));
  tfU = cross(tfR, tfD);
  tfC = (a + b) * 0.5 + tfR * (aCar.y * wide);
  tfScale = clamp(inner / ${END_FADE_M.toFixed(1)}, 0.0, 1.0) * mix(shown.x, shown.y, f);
  tfDist = length((modelMatrix * vec4(tfC, 1.0)).xyz - eye);
  tfC.y += ${ROAD_LIFT_M.toFixed(2)} + tfDist * ${ROAD_LIFT_PER_M};
}`;

/** 遠景車身：position 為單位外形（x、z 為 −0.5～0.5，y 為 0～1）；小客車與機車的上半部往內收 */
const BODY_GLSL = /* glsl */ `
vec3 tfBody(vec3 p, float shrink) {
  float type = aBody.w;
  vec2 taper = type < 1.5 ? vec2(0.74, type < 0.5 ? 0.36 : 0.52) : type > 5.5 ? vec2(0.55, 0.4) : vec2(1.0);
  float up = step(0.9, p.y);
  vec3 q = p;
  q.xz *= mix(vec2(1.0), taper, up);
  q.z -= type < 1.5 ? 0.04 * up : 0.0;
  q *= aBody.yzx * tfScale * shrink;
  return tfC - tfR * q.x + tfU * q.y + tfD * q.z;
}`;

/** 路燈照在車身上的光：由上往下，朝上的面最亮 */
const STREET_LIGHT_GLSL = /* glsl */ `
vec3 tfStreetLight(vec3 color, vec3 n) {
  float up = dot(n, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  // 反照率上限與路面標線的作法相同，白色車身才不會比燈還亮
  return min(color, vec3(0.16)) * vec3(1.0, 0.82, 0.60) * (0.25 + 0.75 * max(up, 0.0));
}`;

export type TileUniforms = TrafficUniforms & { uPath: { value: THREE.Texture | null }; uTable: { value: THREE.Texture | null } };

/** 近處車輛：aPart 決定車漆、玻璃、燈；車漆乘上每輛車的顏色 */
export function createVehicleMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, envMapIntensity: 0.7 });
  mat.name = 'TrafficVehicle';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart;\nattribute vec4 aTint;\nvarying float vPart;\nvarying float vLit;\nvarying float vBrake;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPart = aPart;
        vBrake = floor(aTint.w * 0.5);
        vLit = aTint.w - vBrake * 2.0;
        vColor.rgb *= aPart < 0.5 ? aTint.rgb : vec3(1.0);
        vTDWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        vTDNormal = mat3(modelMatrix) * mat3(instanceMatrix) * normal;`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vPart;\nvarying float vLit;\nvarying float vBrake;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;\n${STREET_LIGHT_GLSL}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float part = floor(vPart + 0.5);
        roughnessFactor = part < 0.5 ? 0.34 : part < 1.5 ? 0.88 : part < 2.5 ? 0.07 : 0.2;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += tfStreetLight(diffuseColor.rgb, normal) * vLit * uNight;
        totalEmissiveRadiance += uNight * (part > 3.5 ? vec3(1.7, 0.07, 0.04) : part > 2.5 ? vec3(5.0, 4.7, 4.1) : vec3(0.0));
        // 煞車燈：白天也看得到
        totalEmissiveRadiance += step(3.5, part) * vBrake * vec3(1.6, 0.05, 0.03);`
      );
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'traffic-vehicle-r6p';
  return mat;
}

/** 遠處車輛：車身、車窗與貨廂的顏色依高度與前後位置決定 */
export function createFarMaterial(u: TileUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, envMapIntensity: 0.6, flatShading: true });
  mat.name = 'TrafficFar';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uNight: nightUniforms.uNight });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${POSE_GLSL}\n${BODY_GLSL}\nvarying vec3 vUnit;\nvarying vec4 vTint;\nvarying float vLit;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;`)
      .replace('#include <beginnormal_vertex>', 'tfPose(cameraPosition);\nvec3 objectNormal = tfU;')
      .replace(
        '#include <begin_vertex>',
        `// 近處改畫實體模型；最遠處縮小到消失
        tfScale *= step(uNearM, tfDist) * (1.0 - smoothstep(uFarM * 0.85, uFarM, tfDist));
        vec3 transformed = tfBody(position, 1.0);
        vUnit = position;
        vTint = vec4(aTint.rgb, aBody.w);
        vLit = aTint.w;
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = vec3(0.0, 1.0, 0.0);`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vUnit;\nvarying vec4 vTint;\nvarying float vLit;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;\n${STREET_LIGHT_GLSL}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += tfStreetLight(diffuseColor.rgb, normal) * vLit * uNight;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float type = floor(vTint.w + 0.5);
          vec3 glass = vec3(0.016, 0.019, 0.022);
          vec3 c = vTint.rgb;
          float y = vUnit.y, z = vUnit.z;
          if (type < 1.5) c = mix(c, glass, step(0.66, y) * step(y, 0.95));
          else if (type < 2.5) c = z > 0.19 ? mix(c, glass, step(0.45, y) * step(y, 0.8)) : vec3(0.62, 0.62, 0.60);
          else if (type < 3.5) c = z > 0.27 ? mix(c, glass, step(0.5, y) * step(y, 0.85)) : vec3(0.50, 0.51, 0.50);
          else if (type < 4.5) c = z > 0.36 ? mix(vec3(0.62), glass, step(0.48, y) * step(y, 0.78)) : c;
          else if (type < 5.5) c = mix(c, glass, step(0.42, y) * step(y, 0.78));
          else c = mix(c, vec3(0.10, 0.12, 0.17), step(0.48, y));
          // 底盤與輪胎
          c = mix(vec3(0.02), c, smoothstep(0.10, 0.24, y));
          diffuseColor.rgb = c;
        }`
      );
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'traffic-far-r6p';
  return mat;
}

/** 太陽陰影圖用：近處車輛也以遠景車身投影（略小於實體模型，不會在車身上產生自我陰影） */
export function createDepthMaterial(u: TileUniforms): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uCam;\n${POSE_GLSL}\n${BODY_GLSL}`)
      .replace('#include <begin_vertex>', `tfPose(uCam);\ntfScale *= step(tfDist, ${CAST_M.toFixed(1)});\nvec3 transformed = tfBody(position, 0.95);`);
  };
  mat.customProgramCacheKey = () => 'traffic-depth-r6p';
  return mat;
}

/**
 * 車底陰影：車身底面沿太陽方向掃過的範圍，加上車底的環境遮蔽。道路是半透明貼花，畫在路面之後才看得到。
 * 太陽陰影圖涵蓋的近處只留環境遮蔽，投影改由陰影圖產生。
 * pose 為計算車輛位置的著色器片段（列車使用 rail/trainMaterial.ts 的版本）。
 */
export function createContactMaterial(u: Pick<TileUniforms, 'uFarM'>, pose = POSE_GLSL): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, ...u, uSunState: sunState },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    vertexShader: /* glsl */ `
      uniform vec4 uSunState; // 太陽方向與直射強度
      varying vec2 vQ;
      varying vec2 vO;
      varying vec2 vHalf;
      varying vec2 vFade;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      ${pose}
      void main() {
        tfPose(cameraPosition);
        float reach = min(uFarM, ${CONTACT_M.toFixed(1)});
        float shown = tfScale * (1.0 - smoothstep(reach * 0.7, reach, tfDist));
        vHalf = aBody.yx * 0.5 * vec2(0.96, 0.98);
        float lh = length(uSunState.xz);
        vec2 s = lh > 1e-3 ? -uSunState.xz / lh : vec2(1.0, 0.0);
        // 轉到車身座標：x 為右側、y 為車頭方向
        vec2 ls = normalize(vec2(dot(s, tfR.xz), dot(s, normalize(tfD.xz))));
        vO = ls * aBody.z * 0.85 * min(lh / max(uSunState.y, 0.05), 3.0);
        vec2 lo = -vHalf + min(vec2(0.0), vO) - 0.9, hi = vHalf + max(vec2(0.0), vO) + 0.9;
        vec2 q = mix(lo, hi, vec2(position.x, position.z) + 0.5);
        vQ = q;
        vec3 p = tfC + tfR * q.x + tfD * q.y + vec3(0.0, 0.03, 0.0);
        vec3 world = (modelMatrix * vec4(p, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = shown > 0.01 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
        float sun = uSunState.w * smoothstep(0.03, 0.12, uSunState.y) * smoothstep(140.0, 220.0, tfDist);
        vFade = vec2(shown * fogExtinction(world, -mvPosition.z), sun);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ;
      varying vec2 vO;
      varying vec2 vHalf;
      varying vec2 vFade;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        // 掃掠區＝兩組軸向邊界與兩條平行太陽方向的邊界的交集
        vec2 lo = -vHalf + min(vec2(0.0), vO), hi = vHalf + max(vec2(0.0), vO);
        vec2 e = max(lo - vQ, vQ - hi);
        float len = length(vO);
        vec2 n = len > 0.01 ? vec2(-vO.y, vO.x) / len : vec2(1.0, 0.0);
        float side = len > 0.01 ? abs(dot(vQ, n)) - dot(abs(n), vHalf) : -1.0;
        float sd = max(max(e.x, e.y), side);
        float soft = 0.12 + fwidth(sd);
        float shadow = 1.0 - smoothstep(-soft, soft, sd);
        float wall = length(max(abs(vQ) - vHalf, 0.0));
        float under = 0.55 * exp(-wall / 0.28);
        gl_FragColor = vec4(0.0, 0.0, 0.0, (1.0 - (1.0 - 0.58 * vFade.y * shadow) * (1.0 - under)) * vFade.x);
      }`,
  });
  mat.name = 'TrafficContact';
  return mat;
}

/** 頭燈照在前方路面的光：近光燈約照亮車前 3～30 m（遊戲設定，需驗證） */
export function createBeamMaterial(u: TileUniforms): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, ...u, uNight: nightUniforms.uNight },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      uniform float uNight;
      uniform float uLightM;
      varying vec2 vBeam;
      varying float vPower;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      ${POSE_GLSL}
      void main() {
        tfPose(cameraPosition);
        float reach = uLightM * 0.6;
        float shown = tfScale * uNight * (1.0 - smoothstep(reach * 0.7, reach, tfDist));
        float along = (position.z + 0.5) * 30.0;
        float wide = position.x * 2.0 * mix(1.1, 4.2, position.z + 0.5) * (aBody.w > 5.5 ? 0.7 : 1.0);
        vBeam = vec2(position.x * 2.0, along);
        vec3 p = tfC - tfR * wide + tfD * (aBody.x * 0.5 + along) + vec3(0.0, 0.05, 0.0);
        vec3 world = (modelMatrix * vec4(p, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = shown > 0.01 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
        vPower = shown * (aBody.w > 5.5 ? 0.6 : 1.0) * fogExtinction(world, -mvPosition.z);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vBeam;
      varying float vPower;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float side = 1.0 - vBeam.x * vBeam.x;
        float along = smoothstep(0.0, 5.0, vBeam.y) * exp(-vBeam.y / 11.0) * smoothstep(30.0, 22.0, vBeam.y);
        gl_FragColor = vec4(vec3(1.0, 0.94, 0.82) * (0.6 * side * side * along * vPower), 1.0);
      }`,
  });
  mat.name = 'TrafficBeam';
  return mat;
}

/** 車燈光點：每輛車 4 點（左右、前後），朝向相機的一側才看得到；遠處左右併為一點 */
export function createLightMaterial(u: TileUniforms): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, ...u, uNight: nightUniforms.uNight },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      uniform float uNight;
      uniform float uLightM;
      uniform float uPx;
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      ${POSE_GLSL}
      void main() {
        tfPose(cameraPosition);
        float head = step(0.0, position.z);
        bool bike = aBody.w > 5.5;
        float high = bike ? 0.8 : aBody.w > 2.5 ? 0.95 : 0.68;
        vec3 p = tfC + tfD * (position.z * (aBody.x + 0.3)) - tfR * (position.x * aBody.y * (bike ? 0.0 : 0.72)) + tfU * high;
        vec3 world = (modelMatrix * vec4(p, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 ray = world - cameraPosition;
        float dist = max(length(ray), 1.0);
        float f = dot(-ray / dist, tfD * (head > 0.5 ? 1.0 : -1.0));
        // 頭燈光束集中在正前方；由上方只看到燈殼的散射光
        float beam = head > 0.5 ? 0.65 * smoothstep(-0.1, 0.35, f) + 2.2 * pow(max(f, 0.0), 14.0) : (0.9 + 1.5 * tfBrake) * smoothstep(-0.1, 0.4, f);
        float ideal = (head > 0.5 ? 1.5 : 1.1 + 0.3 * tfBrake) / (dist * uPx);
        float px = clamp(ideal, 2.4, 36.0);
        float power = pow(min(1.0, ideal / px), 0.8) * beam * tfScale * (bike ? 0.55 : 1.0) * (1.0 - smoothstep(uLightM * 0.7, uLightM, dist));
        vGlow = (head > 0.5 ? vec3(1.0, 0.94, 0.82) : vec3(1.0, 0.05, 0.025)) * power * uNight * fogExtinction(world, -mvPosition.z);
        gl_PointSize = power > 0.002 ? px : 0.0;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = 1.0 - smoothstep(0.0, 1.0, r);
        gl_FragColor = vec4(vGlow * (a * a * 0.7 + (1.0 - smoothstep(0.1, 0.5, r)) * 4.0), 1.0);
      }`,
  });
  mat.name = 'TrafficLights';
  return mat;
}
