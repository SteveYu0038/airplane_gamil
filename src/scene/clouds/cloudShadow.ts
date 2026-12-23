import * as THREE from 'three';
import { HEAP_TILES } from './cloudAtlas';
import type { Heap } from './cloudLayout';

/**
 * 雲影（第五輪第三批）：積雲在地面、建築、樹木與機場投下的影子。
 *
 * 作法：把相機周圍的雲體由上往下畫成一張單通道圖（漂移座標系，雲移動時只需平移，不必重畫），
 * 並改寫 three.js 的燈光片段，讓所有受光材質沿太陽方向查詢雲底高度的位置，減弱日光。
 * 世界座標由空氣透視霧的 vFogWorldDir 還原（aerialFog.ts），因此只作用於啟用霧的材質。
 *
 * uniform 與 aerialFog 相同，全部材質共用一份：陣列只複製參照；貼圖的 clone 改為回傳自己。
 */
const MAP = 512;
/** 涵蓋範圍邊長（m）：約 78 m／像素，超出範圍的地面已被空氣透視淡化 */
export const CLOUD_SHADOW_EXTENT_M = 40000;
/** 雲影中心保留的日光比例 */
const MIN_SUN = 0.2;

/** [範圍中心 x、中心 z、1／邊長、強度]（世界座標，含漂移） */
export const cloudShadowA = new Float32Array([0, 0, 1 / CLOUD_SHADOW_EXTENT_M, 0]);
/** [投影面高度、太陽水平斜率 x、斜率 z、未使用] */
export const cloudShadowB = new Float32Array([1500, 0, 0, 0]);

const data = new Uint8Array(MAP * MAP);
const cover = new Float32Array(MAP * MAP);
export const cloudShadowMap = new THREE.DataTexture(data, MAP, MAP, THREE.RedFormat);
cloudShadowMap.minFilter = THREE.LinearFilter;
cloudShadowMap.magFilter = THREE.LinearFilter;
cloudShadowMap.unpackAlignment = 1;
cloudShadowMap.needsUpdate = true;
// UniformsUtils.clone 會複製貼圖；全部材質要共用同一張，因此讓複製回傳自己
cloudShadowMap.clone = function clone(this: THREE.DataTexture) {
  return this;
} as typeof cloudShadowMap.clone;

const CALL = 'RE_Direct( directLight, geometryPosition';
let installed = false;

/** 改寫燈光片段；須在 installAerialFog 之後、任何材質第一次編譯之前呼叫（重複呼叫無作用） */
export function installCloudShadow(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const begin = chunks.lights_fragment_begin;
  const start = begin.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const at = begin.indexOf(CALL, start);
  if (start < 0 || at < 0) {
    console.warn('[cloudShadow] three.js 的燈光片段已變更，雲影未套用');
    return;
  }
  chunks.lights_fragment_begin =
    begin.slice(0, start) +
    '#ifdef USE_FOG\n\tfloat cloudSunK = cloudShadowFactor();\n#else\n\tfloat cloudSunK = 1.0;\n#endif\n' +
    begin.slice(start, at) +
    'directLight.color *= cloudSunK;\n\t\t' +
    begin.slice(at);
  chunks.lights_pars_begin += /* glsl */ `
#ifdef USE_FOG
	uniform sampler2D cloudShadowMap;
	uniform vec4 cloudShadowA;
	uniform vec4 cloudShadowB;
	float cloudShadowFactor() {
		if ( cloudShadowA.w <= 0.0 ) return 1.0;
		vec3 p = cameraPosition + vFogWorldDir;
		float dy = cloudShadowB.x - p.y;
		if ( dy <= 0.0 ) return 1.0;
		vec2 q = ( p.xz + cloudShadowB.yz * dy - cloudShadowA.xy ) * cloudShadowA.z;
		vec2 e = abs( q );
		if ( max( e.x, e.y ) >= 0.5 ) return 1.0;
		float c = texture2D( cloudShadowMap, q + 0.5 ).r * ( 1.0 - smoothstep( 0.42, 0.5, max( e.x, e.y ) ) ) * smoothstep( 0.0, 250.0, dy );
		return 1.0 - c * cloudShadowA.w;
	}
#endif
`;
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader.uniforms && 'fogDensity' in shader.uniforms && 'directionalLights' in shader.uniforms)
      Object.assign(shader.uniforms, {
        cloudShadowMap: { value: cloudShadowMap },
        cloudShadowA: { value: cloudShadowA },
        cloudShadowB: { value: cloudShadowB },
      });
  }
}

/** 影子圖章：不規則邊緣的圓塊（0..1），預先算好，重畫時只查表 */
const STAMP = 48;
const STAMPS = Array.from({ length: 6 }, (_, k) => {
  const s = new Float32Array(STAMP * STAMP);
  const ph = k * 1.9;
  for (let j = 0; j < STAMP; j++)
    for (let i = 0; i < STAMP; i++) {
      const dx = ((i + 0.5) / STAMP) * 2.4 - 1.2;
      const dz = ((j + 0.5) / STAMP) * 2.4 - 1.2;
      const a = Math.atan2(dz, dx);
      const edge = 0.92 + 0.1 * Math.sin(a * 3 + ph) + 0.07 * Math.sin(a * 7 + ph * 2.3) + 0.04 * Math.sin(a * 13 + ph * 3.1);
      s[j * STAMP + i] = Math.min(1, Math.max(0, (edge - Math.hypot(dx, dz)) / 0.35 + 0.5));
    }
  return s;
});

/** 目前雲影圖的中心（漂移座標系） */
const center = { x: 0, z: 0 };

/** 重畫雲影圖：cx／cz＝相機（漂移座標系）；每塊雲體蓋一個邊緣不規則的圖章 */
export function drawCloudShadow(heaps: readonly Heap[], fade: readonly number[], cx: number, cz: number): void {
  const px = CLOUD_SHADOW_EXTENT_M / MAP;
  center.x = Math.round(cx / px) * px;
  center.z = Math.round(cz / px) * px;
  cover.fill(1);
  const x0 = center.x - CLOUD_SHADOW_EXTENT_M / 2;
  const z0 = center.z - CLOUD_SHADOW_EXTENT_M / 2;
  for (let h = 0; h < heaps.length; h++) {
    const p = heaps[h];
    const rad = (p.size * HEAP_TILES[p.tile].width) / 2 / px;
    const u = (p.x - x0) / px - 0.5;
    const v = (p.z - z0) / px - 0.5;
    const r = Math.max(1, rad * 1.2);
    if (u + r < 0 || v + r < 0 || u - r >= MAP || v - r >= MAP) continue;
    const k = p.density * fade[h];
    const stamp = STAMPS[Math.floor(p.seed * STAMPS.length)];
    const f = STAMP / (2 * r);
    for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(MAP - 1, v + r); j++) {
      const row = Math.min(STAMP - 1, Math.floor((j - v + r) * f)) * STAMP;
      for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(MAP - 1, u + r); i++)
        cover[j * MAP + i] *= 1 - k * stamp[row + Math.min(STAMP - 1, Math.floor((i - u + r) * f))];
    }
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.round((1 - cover[i]) * 255);
  cloudShadowMap.needsUpdate = true;
}

/** 每幀更新漂移、太陽斜率與強度（strength 0＝關閉） */
export function updateCloudShadow(driftX: number, driftZ: number, baseM: number, sun: THREE.Vector3, strength: number): void {
  cloudShadowA[0] = center.x + driftX;
  cloudShadowA[1] = center.z + driftZ;
  // 太陽低於約 5° 時影子拉得過長，逐漸關閉
  cloudShadowA[3] = strength * (1 - MIN_SUN) * THREE.MathUtils.smoothstep(sun.y, 0.04, 0.12);
  const y = Math.max(sun.y, 0.05);
  // 投影面取雲底略上方：雲的下半部遮住大部分日光
  cloudShadowB[0] = baseM + 150;
  cloudShadowB[1] = sun.x / y;
  cloudShadowB[2] = sun.z / y;
}
