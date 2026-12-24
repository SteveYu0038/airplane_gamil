import * as THREE from 'three';
import { fogAP } from './atmosphere/aerialFog';
import { NO_FAR_SHADOW } from './engine/farShadow';
import { pixelAngle } from './engine/pixelAngle';
import { nightUniforms } from './night/nightLights';
import { applyPaintWear } from './pavementDetail';
import { LAMP_WARM_GLSL, LAMP_WHITE_GLSL, createGlowMaterial, createPoleGeometry, createPoleMaterial } from './roads/roadLampSystem';
import { ROAD_LIFT_M } from './roads/trafficMaterials';
import { VEHICLE, VEHICLE_SIZE } from './roads/trafficPlan';
import { vehicleColor } from './roads/vehicleMeshes';
import { valueNoise } from './suburb/suburbLayout';
import { parkedCarReach } from './street/streetModels';
import { pickCar, type ParkedVehicle } from './street/streetPlan';
import { hash2 } from './vegetation/vegetationRules';
import type { PlantedTree } from './vegetation/vegetationSystem';

/**
 * 航廈前方（陸側）由程式產生的物件：停車格線、停放車輛、路燈與樹木（第七輪第四批）。
 *
 * 位置由 tools/blender/airport_landside.py 依實際道路與停車場排出，存在場站根節點的 extras（0.1 公尺整數）：
 * - bays：車格列 [x0, y0, x1, y1, 格數]，開口線的起訖點；車格在行進方向左側
 * - lamps：路燈 [x, y, 懸臂方向（度，+x 起算逆時針）]
 * - trees：樹木 [x, y, 樹高, 樹種]
 * 座標為場站的 [橫向, 沿跑道]，機場群組座標為 (x, z) = (橫向, −沿跑道)。
 * 近處車輛由 StreetSystem 畫（三級細節），超出其顯示距離時改用這裡的簡化車輛，停車場遠看才不會空掉。
 */

/** 車格寬、深與格線寬（公尺；一般小客車車格 2.5 × 5 m，需驗證） */
export const BAY_W_M = 2.5;
export const BAY_D_M = 5;
const BAY_LINE_M = 0.12;
/** 場站鋪面與格線離場站原點的高度（公尺），與 airport_landside.py 一致 */
const ASPHALT_Y = 0.05;
const LINE_Y = 0.085;
/** 路燈：桿高與懸臂長（公尺） */
const POLE_H = 8.4;
const POLE_ARM = 1.4;
/** 光斑半徑與高度：略高於人行道面（0.2 m） */
const POOL_R = 17;
const POOL_Y = 0.24;
/** 簡化車輛的最遠距離（公尺）：再遠不到兩個像素 */
const FAR_CARS_M = 3600;
/** 路燈光點的最遠距離（公尺） */
const LAMPS_M = 9000;

export interface LandsideBay {
  /** 車格中心 */
  x: number;
  z: number;
  /** 由開口朝車格深處的方向 */
  dx: number;
  dz: number;
}

/** 車格列展開成一格一筆（機場群組座標） */
export function landsideBays(rows: readonly number[]): LandsideBay[] {
  const out: LandsideBay[] = [];
  for (let i = 0; i + 4 < rows.length; i += 5) {
    const [x0, y0, x1, y1] = [rows[i] / 10, rows[i + 1] / 10, rows[i + 2] / 10, rows[i + 3] / 10];
    const n = rows[i + 4];
    const [ux, uy] = [(x1 - x0) / n, (y1 - y0) / n];
    const l = Math.hypot(ux, uy) || 1;
    // 左側法線
    const [nx, ny] = [-uy / l, ux / l];
    for (let k = 0; k < n; k++) {
      out.push({ x: x0 + ux * (k + 0.5) + nx * (BAY_D_M / 2), z: -(y0 + uy * (k + 0.5) + ny * (BAY_D_M / 2)), dx: nx, dz: -ny });
    }
  }
  return out;
}

/** 停放車輛（機場群組座標）：各區停車率不同；多數為倒車入庫、車頭朝車道 */
export function landsideCars(bays: readonly LandsideBay[]): ParkedVehicle[] {
  const out: ParkedVehicle[] = [];
  const h = (b: LandsideBay, salt: number) => hash2(Math.round(b.x * 2), Math.round(b.z * 2), salt);
  for (const b of bays) {
    if (h(b, 70) > 0.3 + 0.62 * valueNoise(b.x / 70, b.z / 70, 71)) continue;
    const dir = h(b, 72) < 0.74 ? -1 : 1;
    const slip = (h(b, 73) - 0.5) * 0.44;
    const a = (h(b, 74) - 0.5) * 0.05;
    const [c, s] = [Math.cos(a) * dir, Math.sin(a) * dir];
    // 旅客與員工停車場以小客車為主，廂式貨車只留約百分之三
    const car = pickCar(b.x, b.z);
    if (car.type === VEHICLE.van && h(b, 75) > 0.2) car.type = VEHICLE.suv;
    out.push({ x: b.x + b.dx * slip, z: b.z + b.dz * slip, dx: b.dx * c - b.dz * s, dz: b.dz * c + b.dx * s, ...car });
  }
  return out;
}

/** 車格線：每列一片，線條由著色器依涵蓋比例畫出（遠近都不閃爍） */
function bayLineGeometry(rows: readonly number[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const e = BAY_LINE_M / 2;
  for (let i = 0; i + 4 < rows.length; i += 5) {
    const [x0, y0, x1, y1] = [rows[i] / 10, rows[i + 1] / 10, rows[i + 2] / 10, rows[i + 3] / 10];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [ux, uy] = [(x1 - x0) / len, (y1 - y0) / len];
    const base = pos.length / 3;
    for (const [t, d] of [[-e, 0], [len + e, 0], [len + e, BAY_D_M], [-e, BAY_D_M]]) {
      pos.push(x0 + ux * t - uy * d, LINE_Y, -(y0 + uy * t + ux * d));
      // u 以格為單位（實際格寬由列長決定），v 為離開口線的公尺數
      uv.push((t / len) * rows[i + 4], d);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function createBayMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xd9d8d2, roughness: 0.7, transparent: true, depthWrite: false });
  applyPaintWear(mat, BAY_LINE_M, 0.4);
  mat.name = 'LandsideBays';
  const paint = mat.onBeforeCompile;
  mat.onBeforeCompile = (s, r) => {
    paint.call(mat, s, r);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vBay;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBay = uv;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vBay;
float bayInt(float x, float w) { float k = floor(x); return k * w + min(x - k, w); }`
      )
      .replace(
        '#include <alphamap_fragment>',
        `{
  // 每格一條分隔線（方波積分相減），深處一條底線
  float w = ${(BAY_LINE_M / BAY_W_M).toFixed(4)};
  float fu = max(fwidth(vBay.x), 1e-4), fv = max(fwidth(vBay.y), 1e-4);
  float u = vBay.x + 0.5 * w;
  float side = (bayInt(u + 0.5 * fu, w) - bayInt(u - 0.5 * fu, w)) / fu;
  float back = clamp((vBay.y - ${(BAY_D_M - BAY_LINE_M).toFixed(2)}) / fv + 0.5, 0.0, 1.0);
  diffuseColor.a = clamp(max(side, back), 0.0, 1.0) * 0.92;
}
#include <alphamap_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'landside-bays-v1';
  return mat;
}

/** 簡化車輛：車身與車艙各一個方塊（20 個三角形）；aGlass＝1 的面為車窗 */
function farCarGeometry(): THREE.BufferGeometry {
  const [l, w, h] = VEHICLE_SIZE[0];
  const pos: number[] = [];
  const nor: number[] = [];
  const glass: number[] = [];
  const box = (y0: number, y1: number, hw: number, hl: number, shift: number, top: number, sides: number) => {
    const v = (i: number, j: number, k: number) => [i * hw * (j ? top : 1), j ? y1 : y0, k * hl * (j ? top : 1) + shift];
    const faces: Array<[number[], number[][], number]> = [
      [[0, 0, 1], [v(-1, 0, 1), v(1, 0, 1), v(1, 1, 1), v(-1, 1, 1)], sides],
      [[0, 0, -1], [v(1, 0, -1), v(-1, 0, -1), v(-1, 1, -1), v(1, 1, -1)], sides],
      [[1, 0, 0], [v(1, 0, 1), v(1, 0, -1), v(1, 1, -1), v(1, 1, 1)], sides],
      [[-1, 0, 0], [v(-1, 0, -1), v(-1, 0, 1), v(-1, 1, 1), v(-1, 1, -1)], sides],
      [[0, 1, 0], [v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)], 0],
    ];
    for (const [n, q, g] of faces) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[i]);
        nor.push(...n);
        glass.push(g);
      }
    }
  };
  box(0.1, h * 0.6, w / 2, l / 2, 0, 0.97, 0);
  box(h * 0.6, h, w * 0.45, l * 0.31, -l * 0.05, 0.8, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  return g;
}

function createFarCarMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, envMapIntensity: 0.7 });
  mat.name = 'LandsideFarCars';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNearM = parkedCarReach;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlass;\nuniform float uNearM;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\nvColor.rgb = mix(vColor.rgb, vec3(0.016, 0.019, 0.022), aGlass);\n#endif')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float d = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition);
          transformed *= step(uNearM, d) * step(d, ${FAR_CARS_M.toFixed(1)});
        }`
      );
  };
  mat.customProgramCacheKey = () => 'landside-far-cars-v1';
  return mat;
}

/** 地面光斑：把底下已著色的鋪面、標線調亮（結果＝底色 ×（1＋光量）），不必知道底色 */
function createPoolMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uNight: nightUniforms.uNight },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.OneFactor,
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      varying float vWhite;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vAt = position.xz;
        vec4 at = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vWhite = step(0.45, fract(sin(dot(floor(at.xz / 90.0), vec2(12.9898, 78.233))) * 43758.5453));
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying vec2 vAt;
      varying float vWhite;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vAt) * ${POOL_R.toFixed(1)};
        // 點光源照在水平面：照度與 (h² + r²) 的 1.5 次方成反比
        float e = pow(1.0 + r * r / ${(POLE_H * POLE_H).toFixed(1)}, -1.5) * (1.0 - smoothstep(0.7, 1.0, length(vAt)));
        gl_FragColor = vec4(mix(${LAMP_WARM_GLSL}, ${LAMP_WHITE_GLSL}, vWhite) * e * uNight * 3.2, 1.0);
      }`,
  });
  mat.name = 'LandsideLampPools';
  return mat;
}

export interface Landside {
  /** 掛在機場群組下的格線、簡化車輛與路燈 */
  group: THREE.Group;
  /** 世界座標的停放車輛與樹木，交給 StreetSystem 與植被系統 */
  cars: ParkedVehicle[];
  trees: PlantedTree[];
}

/** @param parent 機場群組（建立後不移動） */
export function createLandside(id: string, extras: Record<string, unknown>, parent: THREE.Object3D, disposables: Array<{ dispose: () => void }>): Landside {
  const ints = (key: string) => JSON.parse((extras[key] as string | undefined) ?? '[]') as number[];
  const group = new THREE.Group();
  group.name = `APT_${id}_Landside`;
  parent.updateWorldMatrix(true, false);
  const world = parent.matrixWorld;
  const p = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const color = new THREE.Color();

  const rows = ints('bays');
  const local = landsideCars(landsideBays(rows));
  if (rows.length) {
    const lines = new THREE.Mesh(bayLineGeometry(rows), createBayMaterial());
    lines.name = `APT_${id}_Bays`;
    lines.receiveShadow = true;
    group.add(lines);
    disposables.push(lines.geometry, lines.material);

    const far = new THREE.InstancedMesh(farCarGeometry(), createFarCarMaterial(), local.length);
    far.name = `APT_${id}_FarCars`;
    local.forEach((v, i) => {
      far.setMatrixAt(i, m.set(v.dz, 0, v.dx, v.x, 0, 1, 0, ASPHALT_Y, -v.dx, 0, v.dz, v.z, 0, 0, 0, 1));
      far.setColorAt(i, vehicleColor(v.type, v.hue, color));
    });
    far.computeBoundingSphere();
    far.receiveShadow = true;
    group.add(far);
    disposables.push(far.geometry, far.material as THREE.Material, far);
  }
  const cars = local.map((v): ParkedVehicle => {
    p.set(v.x, ASPHALT_Y - ROAD_LIFT_M, v.z).applyMatrix4(world);
    const e = world.elements;
    return { ...v, x: p.x, y: p.y, z: p.z, dx: e[0] * v.dx + e[8] * v.dz, dz: e[2] * v.dx + e[10] * v.dz, flat: true };
  });

  const lamps = ints('lamps');
  const n = lamps.length / 3;
  if (n) {
    const uPx = { value: 0.001 };
    const poles = new THREE.InstancedMesh(createPoleGeometry(), createPoleMaterial(uPx), n);
    poles.name = `APT_${id}_LampPoles`;
    poles.onBeforeRender = (renderer, _s, camera) => {
      uPx.value = pixelAngle(renderer, camera);
    };
    const disc = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(disc, createPoolMaterial(), n);
    pools.name = `APT_${id}_LampPools`;
    pools.renderOrder = 1;
    const heads = new Float32Array(n * 3);
    const tone = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) {
      const [x, z] = [lamps[i * 3] / 10, -lamps[i * 3 + 1] / 10];
      const a = (lamps[i * 3 + 2] * Math.PI) / 180;
      const [fx, fz] = [Math.cos(a), -Math.sin(a)];
      // 欄向量：x 軸＝路的走向、y＝向上、z＝朝向路面
      poles.setMatrixAt(i, m.set(fz, 0, fx * POLE_ARM, x, 0, POLE_H, 0, ASPHALT_Y, -fx, 0, fz * POLE_ARM, z, 0, 0, 0, 1));
      const [hx, hz] = [x + fx * POLE_ARM, z + fz * POLE_ARM];
      pools.setMatrixAt(i, m.makeScale(POOL_R, 1, POOL_R).setPosition(hx, POOL_Y, hz));
      heads.set([hx, ASPHALT_Y + POLE_H - 0.12, hz], i * 3);
      tone.set([255, 0], i * 2);
    }
    poles.computeBoundingSphere();
    pools.computeBoundingSphere();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(heads, 3));
    g.setAttribute('aLamp', new THREE.BufferAttribute(tone, 2, true));
    const glow = new THREE.Points(g, createGlowMaterial({ ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, uPx, uLampM: { value: LAMPS_M }, uNight: nightUniforms.uNight }));
    glow.name = `APT_${id}_LampGlow`;
    glow.renderOrder = 2.1;
    glow.onBeforeRender = poles.onBeforeRender;
    group.add(poles, pools, glow);
    disposables.push(poles.geometry, poles.material as THREE.Material, poles, disc, pools.material as THREE.Material, pools, g, glow.material as THREE.Material);
  }

  // 不畫進遠距陰影圖：該圖以共用材質繪製，會略過這裡的頂點位移與透明度
  for (const o of group.children) o.userData[NO_FAR_SHADOW] = true;

  const flat = ints('trees');
  const trees: PlantedTree[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) {
    p.set(flat[i] / 10, 0, -flat[i + 1] / 10).applyMatrix4(world);
    trees.push({ x: p.x, y: p.y, z: p.z, h: flat[i + 2] / 10, species: flat[i + 3] });
  }
  return { group, cars, trees };
}

/** 夜間才需要的物件：白天不送出繪製呼叫 */
export function setLandsideNight(group: THREE.Group, night: boolean): void {
  for (const o of group.children) if (o.name.endsWith('_LampPools') || o.name.endsWith('_LampGlow')) o.visible = night;
}
