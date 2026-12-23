import * as THREE from 'three';

/**
 * 船隻周圍的水面白沫（第七輪第一批）：船殼吃水線、船艏波與船尾航跡，全部船隻合計一次繪製。
 *
 * 每艘船一片貼水面的矩形，形狀在著色器以船體座標（公尺）計算：
 * - 吃水線：沿船殼輪廓的細白沫，靜止的漁船也有，船身才不會像浮貼在水面上。
 * - 船艏波與散波：以克耳文尾跡半角約 19.5° 向兩側張開的斜向波峰。
 * - 紊流航跡：船尾後方略寬於船身的白沫帶，隨距離消散。
 * 材質為受光的 Lambert，黃昏與夜間會跟著變暗。
 */

/** 矩形前緣在船艏前方的距離、兩側留白與船尾後方長度（以船長、船寬為單位） */
const AHEAD_BEAMS = 0.6;
const TAIL_LENGTHS = 3.6;
/** 克耳文尾跡半角的正切（19.47°） */
const KELVIN_TAN = 0.3536;

export interface ShipWakes {
  mesh: THREE.InstancedMesh;
  uniforms: { uTime: { value: number } };
  /** 更新第 i 艘；speed 為公尺／秒，visible 為 false 時收起 */
  set(i: number, x: number, z: number, heading: number, speed: number, visible: boolean): void;
  dispose(): void;
}

export interface WakeShip {
  /** 水線處的船艏、船艉到模型原點的距離與最大寬度（公尺，由模型量得） */
  bow: number;
  stern: number;
  beam: number;
  /** 滿速（公尺／秒）：白沫強度的基準 */
  cruise: number;
}

const lengthOf = (s: WakeShip) => s.bow + s.stern;

/** 航跡矩形的半寬：靜止的船只需涵蓋船身，航行的船需涵蓋張開的散波 */
export function wakeHalfWidth(s: WakeShip): number {
  return s.cruise > 2 ? s.beam * 0.5 + lengthOf(s) * (1 + TAIL_LENGTHS) * KELVIN_TAN * 0.62 : s.beam;
}

/** 航跡矩形在船艉後方的長度 */
export function wakeTail(s: WakeShip): number {
  return s.cruise > 2 ? lengthOf(s) * TAIL_LENGTHS : s.beam;
}

export function createShipWakes(ships: readonly WakeShip[]): ShipWakes {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const count = Math.max(1, ships.length);
  /** x 船長、y 船寬、z 目前速度比例、w 亂數位移 */
  const hull = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  /** x 矩形半寬、y 船艏前方、z 船艉後方 */
  const reach = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  ships.forEach((s, i) => {
    hull.setXYZW(i, lengthOf(s), s.beam, 0, (i * 37.7) % 211);
    reach.setXYZ(i, wakeHalfWidth(s), s.beam * AHEAD_BEAMS, wakeTail(s));
  });
  hull.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aHull', hull);
  geometry.setAttribute('aReach', reach);

  const uniforms = { uTime: { value: 0 } };
  const material = new THREE.MeshLambertMaterial({ color: 0xf4f8f8, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aHull;
        attribute vec3 aReach;
        varying vec2 vShip;
        varying vec4 vHull;`
      )
      .replace(
        '#include <begin_vertex>',
        `// 船體座標：原點在水線中點，船艏朝 -Z
        float wakeZ = mix(-aHull.x * 0.5 - aReach.y, aHull.x * 0.5 + aReach.z, position.z + 0.5);
        vec3 transformed = vec3(position.x * 2.0 * aReach.x, 0.0, wakeZ);
        vShip = transformed.xz;
        vHull = aHull;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        // 海面網格有起伏：把深度往相機拉近，等同水面抬高 lift 公尺，螢幕位置不變，白沫就不會被浪蓋住
        {
          float lift = aHull.x > 60.0 ? 1.5 : 0.7;
          float camH = max(cameraPosition.y - (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y, 0.1);
          mvPosition.xyz *= 1.0 - min(lift / camH, 0.5);
          gl_Position = projectionMatrix * mvPosition;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec2 vShip;
        varying vec4 vHull;
        float wakeHash(vec2 i) {
          vec3 p3 = fract(vec3(mod(i, 1024.0).xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        float wakeNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wakeHash(i), wakeHash(i + vec2(1.0, 0.0)), f.x), mix(wakeHash(i + vec2(0.0, 1.0)), wakeHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `{
          float L = vHull.x;
          float B = vHull.y;
          float run = vHull.z;
          float ax = abs(vShip.x);
          float fromBow = vShip.y + L * 0.5;
          float aft = vShip.y - L * 0.5;
          float px = max(length(fwidth(vShip)), 1e-3);
          // 白沫隨水流往船尾移動
          vec2 flow = vec2(vShip.x, vShip.y - uTime * 9.0 * run) + vHull.w;
          float coarse = wakeNoise(flow * vec2(0.16, 0.07));
          float fine = mix(wakeNoise(flow * vec2(0.9, 0.42)), 0.5, smoothstep(0.5, 2.0, px));
          float fleck = coarse * 0.55 + fine * 0.45;
          // 船殼水線：船艏收尖、船艉略收
          float u = clamp(fromBow / L, 0.0, 1.0);
          float halfB = B * 0.5 * pow(clamp(u / 0.2, 0.0, 1.0), 0.38) * mix(1.0, 0.74, smoothstep(0.86, 1.0, u));
          float side = ax - halfB;
          float alongside = step(0.0, fromBow) * step(aft, 0.0);
          float skirt = mix(0.05 * B + 0.15, 0.2 * B, run);
          // 船殼內側不畫，白沫才不會蓋到水線以上的船身
          float outside = smoothstep(-0.03 * B, 0.0, side);
          float contact = alongside * outside * (1.0 - smoothstep(0.0, skirt * (0.5 + fleck), side)) * mix(0.5, 0.85, run) * smoothstep(mix(0.34, 0.0, run), mix(0.62, 0.3, run), fleck);
          // 船艏波：由船艏沿船側張開，越往後越淡
          float arm = halfB + fromBow * ${KELVIN_TAN.toFixed(4)} * 0.5;
          float armW = 0.6 + fromBow * 0.02;
          float bow = step(0.0, fromBow) * mix(1.0, outside, step(aft, 0.0)) * (1.0 - smoothstep(armW, armW * 3.2, abs(ax - arm))) * (1.0 - smoothstep(L * 0.12, L * 0.75, fromBow)) * smoothstep(0.3, 0.62, fleck);
          // 散波：尾跡兩側邊緣的一組斜向波峰
          float edge = B * 0.5 + max(fromBow, 0.0) * ${KELVIN_TAN.toFixed(4)};
          float inEdge = smoothstep(edge * 1.04, edge * 0.94, ax) * smoothstep(edge * 0.5, edge * 0.86, ax);
          float waveLen = B * 0.9 + 6.0;
          float crest = 0.5 + 0.5 * cos((vShip.y * 0.8 - ax * 1.35) / waveLen * 6.2832);
          crest = mix(pow(crest, 3.0), 0.31, smoothstep(waveLen * 0.15, waveLen * 0.45, px));
          float diverge = step(0.0, fromBow) * inEdge * crest * (0.45 + 0.55 * coarse) * (1.0 - smoothstep(L * 0.8, L * 3.6, fromBow));
          // 紊流航跡：船尾後的白沫帶，中央先散開、兩側留下條紋
          float age = clamp(aft / (L * ${TAIL_LENGTHS.toFixed(1)}), 0.0, 1.0);
          float halfW = B * (0.46 + 0.55 * sqrt(age)) * (0.92 + 0.16 * coarse);
          float inside = step(0.0, aft) * (1.0 - smoothstep(halfW * 0.72, halfW, ax));
          float churn = smoothstep(0.22 + age * 0.3, 0.62 + age * 0.3, fleck);
          float streak = smoothstep(halfW * 0.3, halfW * 0.72, ax);
          float trail = inside * (churn * mix(0.95, 0.35, age) + 0.16) * mix(1.0, 0.45 + 0.55 * streak, smoothstep(0.04, 0.3, age)) * pow(1.0 - age, 1.4);
          float foam = contact + run * (bow * 0.8 + diverge * 0.34 + trail);
          diffuseColor.a *= clamp(foam, 0.0, 0.92);
          if (diffuseColor.a < 0.004) discard;
        }`
      );
  };
  material.customProgramCacheKey = () => 'ship-wake';

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'SeaScenery_Wakes';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.count = ships.length;

  const m = new THREE.Matrix4();
  const set = (i: number, x: number, z: number, heading: number, speed: number, visible: boolean) => {
    const back = (ships[i].stern - ships[i].bow) / 2;
    if (visible) m.makeRotationY(-heading).setPosition(x - Math.sin(heading) * back, 0.25, z + Math.cos(heading) * back);
    else m.makeScale(0, 0, 0);
    mesh.setMatrixAt(i, m);
    mesh.instanceMatrix.needsUpdate = true;
    const run = ships[i].cruise > 2 ? Math.min(speed / ships[i].cruise, 1) : 0;
    if (hull.getZ(i) !== Math.fround(run)) {
      hull.setZ(i, run);
      hull.needsUpdate = true;
    }
  };
  return {
    mesh,
    uniforms,
    set,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
