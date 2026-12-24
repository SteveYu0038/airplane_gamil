import * as THREE from 'three';
import { applyFarShadow } from '../engine/farShadow';
import { nightUniforms } from '../night/nightLights';
import { PART, createParkedScooter, createVehicleGeometries } from '../roads/vehicleMeshes';
import { VEHICLE, VEHICLE_SIZE } from '../roads/trafficPlan';
import { ROAD_LIFT_M, ROAD_LIFT_PER_M } from '../roads/trafficMaterials';
import { toUniform } from '../landmarks/landmarkSystem';
import { SIGN_COLS, SIGN_ROWS } from './signAtlas';

/** 停放車輛的種類（trafficPlan.ts 的 VEHICLE），以及各級的切換距離（公尺，高畫質） */
export const PARKED_TYPES = [VEHICLE.sedan, VEHICLE.suv, VEHICLE.van, VEHICLE.scooter] as const;
export const CAR_LODS = [42, 150] as const;
export const BIKE_LODS = [26, 90] as const;
/** 停放汽車的顯示距離（公尺）：StreetSystem 依畫質寫入；機場停車場的簡化車輛從這裡接手（airportLandside.ts） */
export const parkedCarReach = { value: 620 };

const DARK = [0.02, 0.02, 0.022] as const;
const GLASS = [0.014, 0.017, 0.02] as const;
const SEAT = [0.03, 0.03, 0.032] as const;

/** 由長方體組成的遠景車輛；欄位為中心 x、底 y、中心 z、寬、高、長、頂面縮放、顏色、部位 */
type Block = readonly [number, number, number, number, number, number, number, readonly [number, number, number], number];
function blocks(list: readonly Block[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const part: number[] = [];
  for (const [x, y, z, w, h, l, top, color, p] of list) {
    const v = (i: number, j: number, k: number) => [x + (i * w * (j ? top : 1)) / 2, y + j * h, z + (k * l * (j ? top : 1)) / 2];
    const faces: Array<[number[], number[][]]> = [
      [[0, 0, 1], [v(-1, 0, 1), v(1, 0, 1), v(1, 1, 1), v(-1, 1, 1)]],
      [[0, 0, -1], [v(1, 0, -1), v(-1, 0, -1), v(-1, 1, -1), v(1, 1, -1)]],
      [[1, 0, 0], [v(1, 0, 1), v(1, 0, -1), v(1, 1, -1), v(1, 1, 1)]],
      [[-1, 0, 0], [v(-1, 0, -1), v(-1, 0, 1), v(-1, 1, 1), v(-1, 1, -1)]],
      [[0, 1, 0], [v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)]],
    ];
    for (const [n, q] of faces) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[i]);
        nor.push(...n);
        col.push(...color);
        part.push(p);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  return g;
}

/** 遠景層級：車身、車窗、車頂共 3 個方塊；機車 2 個 */
function farModel(type: number): THREE.BufferGeometry {
  const [l, w, h] = VEHICLE_SIZE[type];
  const paint = [1, 1, 1] as const;
  if (type === VEHICLE.scooter) {
    return blocks([
      [0, 0.12, 0, 0.42, 0.62, l * 0.92, 0.7, paint, PART.paint],
      [0, 0.7, -0.2, 0.34, 0.14, 0.75, 0.9, SEAT, PART.plain],
    ]);
  }
  const van = type === VEHICLE.van;
  const belt = van ? h * 0.52 : h * 0.6;
  const cab = van ? l * 0.94 : l * 0.62;
  return blocks([
    [0, 0.2, 0, w, belt - 0.2, l, 0.97, paint, PART.paint],
    [0, belt, van ? 0 : -l * 0.05, w * 0.9, h - belt - 0.1, cab, van ? 0.93 : 0.8, GLASS, PART.glass],
    [0, h - 0.1, van ? 0 : -l * 0.05, w * 0.9 * (van ? 0.94 : 0.82), 0.1, cab * (van ? 0.94 : 0.82), 0.96, paint, PART.paint],
    [0, 0.02, 0, w * 0.8, 0.2, l * 0.8, 1, DARK, PART.plain],
  ]);
}

/** 每種車三級：沿用車流的近景與中景模型，加上遠景方塊 */
export function createParkedGeometries(): THREE.BufferGeometry[][] {
  const all = createVehicleGeometries();
  return PARKED_TYPES.map((t) => {
    return [...(t === VEHICLE.scooter ? createParkedScooter() : all[t]), farModel(t)].map((g) => {
      const u = toUniform(g);
      u.deleteAttribute('uv');
      u.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.getAttribute('aPart').array), 1));
      return u;
    });
  });
}

/** 停放車輛：與車流相同的車漆與玻璃，但不亮燈；夜間只有路燈照亮 */
export function createParkedMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, envMapIntensity: 0.7 });
  mat.name = 'ParkedVehicles';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart;\nvarying float vPart;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color.rgb, 1.0);
        #ifdef USE_BATCHING_COLOR
          if (aPart < 0.5) vColor.rgb *= getBatchingColor(getIndirectIndex(gl_DrawID)).rgb;
        #endif`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 stP = batchingMatrix * vec4(transformed, 1.0);
        // 路面網格依距離抬高，車輛一起抬高
        stP.y += ${ROAD_LIFT_M.toFixed(2)} + distance((modelMatrix * stP).xyz, cameraPosition) * ${ROAD_LIFT_PER_M};
        vPart = aPart;
        vTDWorld = (modelMatrix * stP).xyz;
        vTDNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        vec4 mvPosition = modelViewMatrix * stP;
        gl_Position = projectionMatrix * mvPosition;`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPart;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;')
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float part = floor(vPart + 0.5);
        roughnessFactor = part < 0.5 ? 0.34 : part < 1.5 ? 0.88 : part < 2.5 ? 0.07 : 0.2;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += min(diffuseColor.rgb, vec3(0.16)) * vec3(1.0, 0.82, 0.60) * (0.2 + 0.5 * max(vTDNormal.y, 0.0)) * uNight;`
      );
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'street-parked-v1';
  return mat;
}

/** 招牌的實例欄位：中心 x、牆腳高、中心 z、板面朝向｜底緣離地、寬、高、圖樣（小數 0.5＝夜間亮燈） */
export const SIGN_STRIDE = 8;

/** 招牌箱體：靠牆與底部以外的四面（兩個板面、外側、頂部） */
export function signGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  // x 為由牆往外、z 為板面法線
  const quad = (n: number[], q: number[][], t: number[][]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(...q[i]);
      nor.push(...n);
      uv.push(...t[i]);
    }
  };
  const face = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const edge = [[0.02, 0.02], [0.03, 0.02], [0.03, 0.98], [0.02, 0.98]];
  quad([0, 0, 1], [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]], face);
  quad([0, 0, -1], [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]], face);
  quad([1, 0, 0], [[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5]], edge);
  quad([-1, 0, 0], [[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5]], edge);
  quad([0, 1, 0], [[-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]], edge);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** 招牌燈箱：白天為壓克力板，夜間約八成亮燈 */
export function createSignMaterial(map: THREE.Texture, far: THREE.IUniform<number>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.42, metalness: 0, envMapIntensity: 0.6 });
  mat.name = 'StreetSigns';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.uniforms.uSignFar = far;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 iSignA;\nattribute vec4 iSignB;\nuniform float uSignFar;\nvarying float vSignLit;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        float stArt = floor(iSignB.w);
        vSignLit = step(0.25, fract(iSignB.w));
        vMapUv = vec2((mod(stArt, ${SIGN_COLS}.0) + uv.x) / ${SIGN_COLS}.0, 1.0 - (floor(stArt / ${SIGN_COLS}.0) + 1.0 - uv.y) / ${SIGN_ROWS}.0);`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float stC = cos(iSignA.w), stS = sin(iSignA.w);
        vec3 objectNormal = vec3(stC * normal.x + stS * normal.z, normal.y, stC * normal.z - stS * normal.x);`
      )
      .replace(
        '#include <begin_vertex>',
        `float stD = distance((modelMatrix * vec4(iSignA.xyz, 1.0)).xyz, cameraPosition);
        // 接近最遠距離時縮回牆面
        float stK = 1.0 - smoothstep(uSignFar * 0.8, uSignFar, stD);
        vec3 stL = vec3(position.x * iSignB.y * stK, iSignB.x + position.y * iSignB.z * stK, position.z * 0.24 * stK);
        vec3 transformed = iSignA.xyz + vec3(stC * stL.x + stS * stL.z, stL.y, stC * stL.z - stS * stL.x);
        vTDWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTDNormal = objectNormal;`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSignLit;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uNight * (vSignLit > 0.5 ? 1.15 : 0.05);');
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'street-signs-v1';
  return mat;
}
