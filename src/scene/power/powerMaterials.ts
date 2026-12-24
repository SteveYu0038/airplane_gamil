import * as THREE from 'three';
import { PART } from './towerMesh';

/**
 * 鐵塔、電線與標示球的材質。
 * 細桿件在畫面上不到一個像素時，改畫約一個像素寬並依實際寬度降低透明度，遠看只會變淡，不會斷續閃爍。
 * 透明度取略小於 1 的次方：人眼分辨細線的能力比畫面解析度高，完全依面積比例會淡得看不見。
 */

export interface PowerUniforms {
  uPx: { value: number };
  /** 鐵塔、電線的顯示距離 */
  uReach: { value: THREE.Vector2 };
}

const TOWER_PARS = /* glsl */ `
attribute vec2 aLift;
attribute vec4 aTower; // 加高量、耐張、紅白標示、明暗
uniform float uPx;
uniform vec2 uReach;
varying vec4 vPart;    // 零件、紅白色帶、透明度、明暗
/** 加高：腰部以上整段上移，以下拉長並往外張開 */
vec3 pwLift(vec3 p) { return vec3(p.x * (1.0 + aTower.x * aLift.y), p.y + aTower.x * aLift.x, p.z * (1.0 + aTower.x * aLift.y)); }
float pwUsed(float part) { return part > 0.5 && part < 1.5 ? 1.0 - aTower.y : part > 1.5 && part < 3.5 ? aTower.y : 1.0; }`;

/** 塔身顏色：鍍鋅鋼、礙子、跳線、混凝土、號碼牌；紅白標示由塔腳到塔頂分七段 */
const TONE_GLSL = /* glsl */ `
vec3 pwTone(vec4 part) {
  float k = part.x;
  if (k > ${(PART.plate - 0.5).toFixed(1)}) return vec3(0.72, 0.70, 0.62);
  if (k > ${(PART.concrete - 0.5).toFixed(1)}) return vec3(0.36, 0.35, 0.33) * part.w;
  if (k > ${(PART.jumper - 0.5).toFixed(1)}) return vec3(0.22, 0.225, 0.23);
  if (k > ${(PART.hang - 0.5).toFixed(1)}) return vec3(0.27, 0.22, 0.19);
  if (part.y >= 0.0) return mod(floor(part.y), 2.0) < 0.5 ? vec3(0.50, 0.045, 0.03) : vec3(0.70, 0.70, 0.68);
  return vec3(0.40, 0.42, 0.43) * part.w;
}`;

function steel(name: string): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.2, envMapIntensity: 0.7, side: THREE.DoubleSide });
  mat.name = name;
  return mat;
}

const bandGlsl = (y: string, height: string) => `aTower.z > 0.5 ? clamp(${y} / (${height} + aTower.x) * 7.0, 0.0, 6.99) : -1.0`;

/** 近景的塔（實體角鋼）；height 為塔型的基本高度 */
export function createSolidMaterial(u: PowerUniforms, height: number): THREE.MeshStandardMaterial {
  const mat = steel('PowerTowerNear');
  const uHeight = { value: height };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uHeight });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aCore;\nattribute float aPart;\nuniform float uHeight;\n${TOWER_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `vec3 pwCore = pwLift(aCore);
        vec3 pwOff = position - aCore;
        float pwDist = length((modelMatrix * instanceMatrix * vec4(pwCore, 1.0)).xyz - cameraPosition);
        // 角鋼不足 0.8 像素時略為加寬
        float pwWide = aPart < 0.5 || aPart > 2.5 && aPart < 3.5 ? max(1.0, pwDist * uPx * 0.4 / max(length(pwOff), 0.01)) : 1.0;
        vec3 transformed = pwCore + pwOff * (pwWide * pwUsed(aPart));
        vPart = vec4(aPart, ${bandGlsl('transformed.y', 'uHeight')}, 1.0, aTower.w);`
      );
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vPart;\n${TONE_GLSL}`).replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = pwTone(vPart);');
  };
  mat.customProgramCacheKey = () => 'power-solid-r6q';
  return mat;
}

/** 近景塔的陰影：角鋼加寬到陰影圖看得出來 */
export function createTowerDepthMaterial(u: PowerUniforms): THREE.MeshDepthMaterial {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aCore;\nattribute float aPart;\n${TOWER_PARS}`)
      .replace('#include <begin_vertex>', `vec3 pwOff = position - aCore;\nvec3 transformed = pwLift(aCore) + pwOff * (pwUsed(aPart) * (aPart < 0.5 ? max(1.0, 0.14 / max(length(pwOff), 0.01)) : 1.0));\nvPart = vec4(0.0);`);
  };
  mat.customProgramCacheKey = () => 'power-depth-r6q';
  return mat;
}

/** 中、遠景的塔：桿件為面向相機的色帶 */
export function createRibbonMaterial(u: PowerUniforms, height: number): THREE.MeshStandardMaterial {
  const mat = steel('PowerTowerFar');
  mat.transparent = true;
  mat.depthWrite = false;
  const uHeight = { value: height };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uHeight });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aDir;\nattribute float aSide;\nattribute float aPart;\nuniform float uHeight;\n${TOWER_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = pwLift(position);
        vec3 pwEye = (cameraPosition - (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz) * mat3(instanceMatrix) - transformed;
        float pwDist = length(pwEye);
        float pwHalf = abs(aSide) * pwUsed(aPart);
        float pwDraw = pwHalf > 0.0 ? max(pwHalf, pwDist * uPx * 0.6) : 0.0;
        vec3 pwAcross = cross(aDir, pwEye);
        transformed += pwAcross * (sign(aSide) * pwDraw / max(length(pwAcross), 1e-3));
        vPart = vec4(aPart, ${bandGlsl('transformed.y', 'uHeight')}, pow(pwHalf / max(pwDraw, 1e-4), 0.75) * (1.0 - smoothstep(uReach.x * 0.8, uReach.x, pwDist)), aTower.w);`
      );
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vPart;\n${TONE_GLSL}`).replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor = vec4(pwTone(vPart), vPart.z);');
  };
  mat.customProgramCacheKey = () => 'power-ribbon-r6q';
  return mat;
}

/** 電線：以弧垂計算的拋物線色帶。頂點的 position 為（沿線位置 0～1、左右 ±1） */
export function createWireMaterial(u: PowerUniforms): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0x74777a, roughness: 0.5, metalness: 0.3, envMapIntensity: 0.6, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.name = 'PowerWire';
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aFrom;
        attribute vec3 aTo;
        attribute vec2 aWire; // 弧垂、寬度
        uniform float uPx;
        uniform vec2 uReach;
        varying float vShow;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float pwT = position.x;
        vec3 pwAt = mix(aFrom, aTo, pwT) - vec3(0.0, 4.0 * aWire.x * pwT * (1.0 - pwT), 0.0);
        vec3 pwAlong = aTo - aFrom - vec3(0.0, 4.0 * aWire.x * (1.0 - 2.0 * pwT), 0.0);
        vec3 pwEye = cameraPosition - (modelMatrix * vec4(pwAt, 1.0)).xyz;
        float pwDist = length(pwEye);
        vec3 pwAcross = cross(pwAlong, pwEye);
        pwAcross /= max(length(pwAcross), 1e-3);
        float pwHalf = aWire.y * 0.5;
        float pwDraw = max(pwHalf, pwDist * uPx * 0.6);
        vShow = pow(pwHalf / pwDraw, 0.7) * (1.0 - smoothstep(uReach.y * 0.55, uReach.y, pwDist));
        // 圓線的法線：朝向相機並略為朝上
        vec3 objectNormal = normalize(normalize(cross(pwAcross, pwAlong)) + vec3(0.0, 0.6, 0.0) + pwAcross * position.y * 0.5);`
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = pwAt + pwAcross * (position.y * pwDraw);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vShow;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a = vShow;');
  };
  mat.customProgramCacheKey = () => 'power-wire-r6q';
  return mat;
}
