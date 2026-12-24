import * as THREE from 'three';
import { FOG_EXTINCTION_GLSL, fogAP } from '../atmosphere/aerialFog';
import { applyFarShadow } from '../engine/farShadow';
import { nightUniforms } from '../night/nightLights';
import { noseLength } from './trainMeshes';
import { TRAIN_SPECS, type TrainType } from './trainSchedule';

/**
 * 列車的塗裝：車窗、車門、色帶與車頂依車身表面位置（aSkin：沿車長、未縮放的高度）逐像素畫出，不使用貼圖。
 * 遠處改取整個週期的平均，不會閃爍。配色為通用樣式，不含任何業者的標誌（遊戲設定）。
 */

type RGB = readonly [number, number, number];
interface Livery {
  base: RGB;
  roof: RGB;
  /** 車窗之間的顏色；null＝與車身同色 */
  pillar: RGB | null;
  /** 車頭面罩的顏色與高度範圍；null＝沒有 */
  mask: { color: RGB; y: readonly [number, number] } | null;
  /** 車窗：下緣、上緣、間距、窗寬比例 */
  win: readonly [number, number, number, number];
  /** 車門：離車身中央的距離（兩組，0＝沒有）、半寬、上緣 */
  door: readonly [number, number, number, number];
  /** 主色帶與細線的高度範圍；細線的顏色 */
  band: readonly [number, number];
  line: readonly [number, number];
  lineColor: RGB;
  /** 主色帶的顏色：依列車輪流 */
  bands: readonly RGB[];
  rough: number;
  metal: number;
}

const GLASS: RGB = [0.014, 0.017, 0.02];

export const LIVERIES: Readonly<Record<TrainType, Livery>> = {
  highSpeed: { base: [0.6, 0.6, 0.59], roof: [0.5, 0.505, 0.51], pillar: null, mask: null, win: [1.92, 2.5, 1.05, 0.56], door: [10.6, 0, 0.45, 2.85], band: [1.3, 1.62], line: [1.13, 1.24], lineColor: [0.03, 0.03, 0.03], bands: [[0.6, 0.115, 0.012]], rough: 0.28, metal: 0 },
  express: { base: [0.58, 0.58, 0.575], roof: [0.28, 0.28, 0.29], pillar: GLASS, mask: { color: [0.025, 0.025, 0.028], y: [1.35, 3.6] }, win: [1.75, 2.72, 1.9, 0.9], door: [8.2, 0, 0.5, 2.95], band: [0.42, 0.95], line: [1.05, 1.13], lineColor: [0.55, 0.02, 0.025], bands: [[0.03, 0.03, 0.033]], rough: 0.3, metal: 0 },
  commuter: { base: [0.47, 0.485, 0.495], roof: [0.4, 0.41, 0.41], pillar: null, mask: { color: [0.02, 0.022, 0.026], y: [1.3, 3.75] }, win: [1.95, 2.82, 2.05, 0.74], door: [3.3, 8, 0.66, 3.05], band: [1.38, 1.64], line: [3.12, 3.24], lineColor: [0.02, 0.16, 0.3], bands: [[0.01, 0.2, 0.33], [0.02, 0.09, 0.36], [0.5, 0.025, 0.03]], rough: 0.34, metal: 0.35 },
  diesel: { base: [0.56, 0.52, 0.42], roof: [0.3, 0.3, 0.3], pillar: null, mask: { color: [0.62, 0.17, 0.02], y: [0.9, 1.75] }, win: [1.95, 2.75, 1.65, 0.7], door: [7.4, 0, 0.55, 2.95], band: [0.95, 1.7], line: [2.95, 3.1], lineColor: [0.62, 0.17, 0.02], bands: [[0.62, 0.17, 0.02]], rough: 0.5, metal: 0 },
  metro: { base: [0.47, 0.485, 0.495], roof: [0.42, 0.43, 0.43], pillar: null, mask: { color: [0.02, 0.022, 0.025], y: [1.5, 3.45] }, win: [1.75, 2.72, 2.3, 0.72], door: [2.95, 8.8, 0.7, 2.9], band: [1.2, 1.42], line: [3.0, 3.1], lineColor: [0.02, 0.12, 0.42], bands: [[0.02, 0.12, 0.42]], rough: 0.33, metal: 0.4 },
  medium: { base: [0.57, 0.58, 0.58], roof: [0.45, 0.46, 0.46], pillar: null, mask: { color: [0.02, 0.022, 0.025], y: [1.4, 3.4] }, win: [1.65, 2.7, 2.2, 0.76], door: [2.9, 0, 0.8, 2.85], band: [0.75, 1.15], line: [3.0, 3.08], lineColor: [0.03, 0.3, 0.16], bands: [[0.02, 0.27, 0.15], [0.7, 0.45, 0.02]], rough: 0.36, metal: 0.05 },
  tram: { base: [0.57, 0.58, 0.58], roof: [0.5, 0.51, 0.51], pillar: GLASS, mask: { color: [0.02, 0.022, 0.025], y: [1.0, 3.4] }, win: [1.05, 2.75, 1.75, 0.92], door: [0.9, 0, 0.62, 2.8], band: [0.24, 0.62], line: [2.88, 3.0], lineColor: [0.02, 0.33, 0.36], bands: [[0.02, 0.33, 0.36]], rough: 0.32, metal: 0 },
};

const SKIN_GLSL = /* glsl */ `
uniform vec3 uBase, uRoof, uPillar, uMask, uLine;
uniform vec4 uWin, uDoor;
uniform vec4 uBands;     // 主色帶、細線的高度範圍
uniform vec4 uSkinShape; // 車頭面罩的高度範圍、車頭段起點、車高
uniform vec2 uFinish;
varying float vPart;
varying float vLead;
varying vec3 vBand;
varying vec3 vSkin;      // 沿車長、未縮放的高度、法線朝上的程度
float trBand(float x, float a, float b, float f) { return clamp((x - a) / f + 0.5, 0.0, 1.0) * clamp((b - x) / f + 0.5, 0.0, 1.0); }
// 週期圖樣在一個像素內的平均
float trDash(float x, float fill, float w) {
  w = max(w, 1e-3);
  float a = x - 0.5 * w, b = x + 0.5 * w;
  return (floor(b) * fill + min(fract(b), fill) - floor(a) * fill - min(fract(a), fill)) / w;
}
float trGlass;
vec3 trSkin() {
  float z = vSkin.x, y = vSkin.y;
  float fz = max(fwidth(z), 1e-3), fy = max(fwidth(y), 1e-3);
  float nose = vLead == 0.0 ? 0.0 : smoothstep(-fz, fz, z - uSkinShape.z);
  float az = abs(z);
  vec3 c = uBase;
  c = mix(c, vBand, trBand(y, uBands.x, uBands.y, fy));
  c = mix(c, uLine, trBand(y, uBands.z, uBands.w, fy));
  // 車門：稍深的門框與門上的窗
  float door = trBand(abs(az - uDoor.x), -1.0, uDoor.z, fz);
  if (uDoor.y > 0.0) door = max(door, trBand(abs(az - uDoor.y), -1.0, uDoor.z, fz));
  float inDoor = door * trBand(y, 0.0, uDoor.w, fy) * (1.0 - nose);
  float gap = min(abs(az - uDoor.x), uDoor.y > 0.0 ? abs(az - uDoor.y) : 1e3);
  float seam = trBand(abs(gap - uDoor.z), -1.0, 0.03, max(fz, 0.02)) * min(1.0, 0.06 / fz) + trBand(gap, -1.0, 0.012, max(fz, 0.02)) * min(1.0, 0.024 / fz) * step(0.55, uDoor.z);
  // 車窗：避開車門與車端
  float row = trBand(y, uWin.x, uWin.y, fy) * trBand(az, -1.0, uSkinShape.z > 0.0 && vLead != 0.0 && z > 0.0 ? uSkinShape.z - 0.35 : uEnd, fz) * (1.0 - inDoor);
  float pane = trDash(z / uWin.z + 0.5 * uWin.w, uWin.w, fz / uWin.z) * row;
  float slit = trBand(gap, uDoor.z * 0.18, uDoor.z * 0.78, fz) * trBand(y, uWin.x - 0.15, uWin.y + 0.05, fy) * step(0.55, uDoor.z) * inDoor
    + trBand(gap, -1.0, uDoor.z * 0.4, fz) * trBand(y, uWin.x, uWin.y, fy) * step(uDoor.z, 0.55) * inDoor;
  c = mix(c, uPillar, row * step(0.0, uPillar.r));
  c *= 1.0 - 0.6 * (1.0 - nose) * clamp(seam, 0.0, 1.0) * trBand(y, uBands.x * 0.3, uDoor.w, fy);
  trGlass = clamp(pane + slit, 0.0, 1.0) * (1.0 - nose);
  c = mix(c, vec3(0.014, 0.017, 0.02), trGlass);
  // 車頭面罩
  c = mix(c, uMask, nose * step(0.0, uMask.r) * trBand(y, uSkinShape.x, uSkinShape.y, fy));
  // 車頂
  float roof = smoothstep(uSkinShape.w - 0.42, uSkinShape.w - 0.3, y);
  c = mix(c, uRoof, roof * (1.0 - nose * step(uMask.r, 0.0)));
  // 下緣的灰塵
  c *= 1.0 - 0.22 * smoothstep(1.3, 0.3, y);
  return c;
}
// 車內亮度：天花板燈具使上緣較亮，窗邊有乘客與座椅的剪影；細於像素時取平均
float trCabin() {
  float h = vSkin.y - uWin.x;
  float cx = vSkin.x / 0.62;
  float blur = fwidth(cx);
  // 色帶是內插值，取整後才能當亂數種子
  float who = step(0.45, fract(sin(floor(cx) * 12.9898 + floor(vBand.b * 64.0 + 0.5) * 78.233) * 43758.5453));
  float dx = (fract(cx) - 0.5) * 0.62;
  float shape = max(1.0 - smoothstep(0.09, 0.13, length(vec2(dx, h - 0.42))), (1.0 - smoothstep(0.17, 0.22, abs(dx))) * (1.0 - smoothstep(0.22, 0.32, h)));
  return mix(0.3, 0.62, smoothstep(0.0, uWin.y - uWin.x, h)) * (1.0 - 0.72 * mix(who * shape, 0.16, smoothstep(0.25, 0.7, blur)));
}`;

/** 車廂材質；aCar 為（色帶顏色, 車頭方向：1＝列車前端、−1＝尾端、0＝中間車） */
export function createCarMaterial(type: TrainType): THREE.MeshStandardMaterial {
  const l = LIVERIES[type];
  const spec = TRAIN_SPECS[type];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, envMapIntensity: 0.8 });
  mat.name = `Train_${type}`;
  const none = new THREE.Vector3(-1, -1, -1);
  const v3 = (c: RGB | null) => ({ value: c ? new THREE.Vector3(...c) : none });
  const end = spec.pitch / 2 - 0.3;
  const uniforms = {
    uBase: v3(l.base),
    uRoof: v3(l.roof),
    uPillar: v3(l.pillar),
    uMask: v3(l.mask?.color ?? null),
    uLine: v3(l.lineColor),
    uWin: { value: new THREE.Vector4(...l.win) },
    uDoor: { value: new THREE.Vector4(...l.door) },
    uBands: { value: new THREE.Vector4(...l.band, ...l.line) },
    uSkinShape: { value: new THREE.Vector4(l.mask?.y[0] ?? 0, l.mask?.y[1] ?? 0, end - noseLength(type), spec.height) },
    uFinish: { value: new THREE.Vector2(l.rough, l.metal) },
    uEnd: { value: end - 0.7 },
    uNight: nightUniforms.uNight,
  };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart;\nattribute vec2 aSkin;\nattribute vec4 aCar;\nvarying float vPart;\nvarying float vLead;\nvarying vec3 vBand;\nvarying vec3 vSkin;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPart = aPart;
        vLead = aCar.w;
        vBand = aCar.rgb;
        vSkin = vec3(aSkin, normal.y);
        vTDWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        vTDNormal = mat3(modelMatrix) * mat3(instanceMatrix) * normal;`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;\nuniform float uEnd;\n${SKIN_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float part = floor(vPart + 0.5);
        trGlass = 0.0;
        vec3 trColor = trSkin();
        if (part < 0.5) diffuseColor.rgb = trColor;
        else { trGlass = part > 1.5 && part < 2.5 ? 1.0 : 0.0; if (trGlass > 0.5) diffuseColor.rgb = vec3(0.012, 0.014, 0.017); }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = part < 0.5 ? mix(uFinish.x, 0.06, trGlass) : part < 1.5 ? 0.85 : 0.06;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = part < 0.5 ? uFinish.y * (1.0 - trGlass) : 0.0;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // 夜間車內燈光由車窗透出；駕駛室不開燈
        if (part < 0.5) totalEmissiveRadiance += vec3(1.0, 0.93, 0.80) * (trGlass * uNight * trCabin());
        if (part > 2.5) totalEmissiveRadiance += vLead > 0.0 ? vec3(5.0, 4.7, 4.1) * (0.12 + uNight) : vec3(1.9, 0.06, 0.04) * (0.10 + uNight);`
      );
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'train-car-r6z';
  return mat;
}

/** 集電弓：深灰金屬 */
export function createPantographMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide });
  mat.name = 'TrainPantograph';
  return mat;
}

/** 車底陰影（trafficMaterials.ts 的 createContactMaterial）所需的位置計算：直接取實例矩陣 */
export const TRAIN_POSE_GLSL = /* glsl */ `
attribute vec4 aBody;  // 長、寬、高
uniform float uFarM;
vec3 tfC, tfD, tfR, tfU;
float tfScale, tfDist;
void tfPose(vec3 eye) {
  tfC = instanceMatrix[3].xyz;
  tfD = normalize(instanceMatrix[2].xyz);
  tfR = normalize(vec3(-tfD.z, 0.0, tfD.x));
  tfU = cross(tfR, tfD);
  tfScale = 1.0;
  tfDist = length((modelMatrix * vec4(tfC, 1.0)).xyz - eye);
}`;

/** 夜間的頭燈與尾燈光點：position 為燈的位置，aAim 為光束方向與類別（1＝頭燈、0＝尾燈） */
export function createTrainLightMaterial(u: { uPx: { value: number }; uLightM: { value: number } }): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, ...u, uNight: nightUniforms.uNight },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      attribute vec4 aAim;
      uniform float uNight;
      uniform float uLightM;
      uniform float uPx;
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      void main() {
        vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 ray = world - cameraPosition;
        float dist = max(length(ray), 1.0);
        float f = dot(-ray / dist, aAim.xyz);
        float beam = aAim.w > 0.5 ? 0.8 * smoothstep(-0.1, 0.35, f) + 3.2 * pow(max(f, 0.0), 14.0) : 1.2 * smoothstep(-0.1, 0.4, f);
        float ideal = (aAim.w > 0.5 ? 2.4 : 1.6) / (dist * uPx);
        float px = clamp(ideal, 2.4, 42.0);
        float power = pow(min(1.0, ideal / px), 0.8) * beam * (1.0 - smoothstep(uLightM * 0.7, uLightM, dist));
        vGlow = (aAim.w > 0.5 ? vec3(1.0, 0.95, 0.85) : vec3(1.0, 0.05, 0.025)) * power * uNight * fogExtinction(world, -mvPosition.z);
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
  mat.name = 'TrainLights';
  return mat;
}
