import * as THREE from 'three';
import type { CoastField } from './coastField';
import type { SeaLook } from './seaState';

/**
 * V6 海面材質（取代 W3 寫在 terrainMesh 的海浪著色器，W3 的湧浪與白浪做法保留並擴充）：
 * - 湧浪 4 組（方向固定）＋風浪 2 組（方向跟著地面風），振幅依海況。
 * - 外海白浪依蒲福風級換算的覆蓋率，沿風向拉長成條紋。
 * - 水色依水深由岸邊淺綠漸變到外海深藍（水深來自 CoastField，海床為推估值）。
 * - 岸邊沖刷帶與碎浪：岸線附近白沫隨拍岸節奏進退，外側數道向岸推進的碎浪線。
 * 遠距離時細部淡出，避免閃爍。
 */

export interface OceanMaterialBundle {
  material: THREE.MeshStandardMaterial;
  uniforms: {
    uTime: { value: number };
    uSeaState: { value: number };
    uWhitecap: { value: number };
    uWindDir: { value: THREE.Vector2 };
  };
  setSeaLook: (look: SeaLook) => void;
}

export const OCEAN_DAY_COLOR = 0x0b5b7a;
export const OCEAN_DUSK_COLOR = 0x1b3656;

export function createOceanMaterial(isSoftwareGl: boolean, near: CoastField, far: CoastField): OceanMaterialBundle {
  const uniforms = {
    uTime: { value: 0 },
    /** 海況 0（平靜）～1（大浪）：湧浪振幅、碎浪帶寬度 */
    uSeaState: { value: 0.35 },
    /** 外海白浪覆蓋 0..1 */
    uWhitecap: { value: 0.1 },
    /** 風浪前進方向（世界 XZ） */
    uWindDir: { value: new THREE.Vector2(0.7, 0.71).normalize() },
  };

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(OCEAN_DAY_COLOR),
    roughness: 0.3,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSeaState = uniforms.uSeaState;
    shader.uniforms.uWhitecap = uniforms.uWhitecap;
    shader.uniforms.uWindDir = uniforms.uWindDir;
    shader.uniforms.uCoastNear = near.uniform;
    shader.uniforms.uCoastNearInfo = { value: near.info };
    shader.uniforms.uCoastFar = far.uniform;
    shader.uniforms.uCoastFarInfo = { value: far.info };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSeaState;
        varying vec3 vOceanWorld;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 oceanWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        ${
          isSoftwareGl
            ? ''
            : 'transformed.y += (sin(oceanWorld.x * 0.015 + uTime * 1.15) * 0.42 + cos(oceanWorld.z * 0.018 - uTime * 0.92) * 0.36) * (0.55 + uSeaState) / 0.9;'
        }
        vOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSeaState;
        uniform float uWhitecap;
        uniform vec2 uWindDir;
        uniform sampler2D uCoastNear;
        uniform vec4 uCoastNearInfo;
        uniform sampler2D uCoastFar;
        uniform vec4 uCoastFarInfo;
        varying vec3 vOceanWorld;
        // 方向波的斜率（解析微分）：d = 方向、k = 波數、w = 角頻率、a = 振幅
        vec2 waveSlope(vec2 p, vec2 d, float k, float w, float a, inout float h) {
          float ph = dot(p, d) * k - uTime * w;
          h += sin(ph) * a;
          return d * cos(ph) * a * k;
        }
        float oceanHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float oceanNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), f.x), mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        // 海岸場取樣：w = 是否在覆蓋範圍內（邊緣 8% 淡出）
        vec4 coastSample(sampler2D t, vec4 info, vec2 p, out float w) {
          vec2 uv = (p - info.xy) * info.z;
          vec2 e = min(uv, 1.0 - uv);
          w = info.w * smoothstep(0.0, 0.08, min(e.x, e.y));
          return texture2D(t, clamp(uv, 0.0, 1.0));
        }
        vec2 rot2(vec2 v, float a) { float c = cos(a); float s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vOceanWorld.xz;
          float dist = length(cameraPosition - vOceanWorld);
          // 遠處淡出細部（避免閃爍），近處 4 組湧浪＋2 組風浪
          float detail = 1.0 - smoothstep(1500.0, 9000.0, dist);
          // 湧浪在 6～20 km 間淡出成平滑海面，避免遠處出現條紋
          float swellFade = 1.0 - smoothstep(6000.0, 20000.0, dist);
          float sea = 0.55 + uSeaState;

          // --- 水深與離岸距離（近場 24 m/px、遠場 400 m/px） ---
          float wN; float wF;
          vec4 cN = coastSample(uCoastNear, uCoastNearInfo, p, wN);
          vec4 cF = coastSample(uCoastFar, uCoastFarInfo, p, wF);
          float depth = mix(mix(30.0, cF.g * 48.0, wF), cN.g * 48.0, wN);
          float hNear = mix(-6.0, cN.r * 8.0 - 6.0, wN);
          float shore = cN.b * 600.0;
          // 淺水處波浪被海床削弱（岸邊 2 m 以內明顯變平）
          float shoal = mix(0.45, 1.0, smoothstep(0.5, 6.0, depth));

          float h = 0.0;
          vec2 g = vec2(0.0);
          g += waveSlope(p, normalize(vec2(0.82, 0.57)), 0.021, 0.62, 0.55 * sea, h);
          g += waveSlope(p, normalize(vec2(0.35, 0.94)), 0.034, 0.80, 0.32 * sea, h);
          g += waveSlope(p, normalize(vec2(-0.62, 0.78)), 0.058, 1.05, 0.16 * sea, h);
          g += waveSlope(p, normalize(vec2(0.97, -0.24)), 0.091, 1.32, 0.09 * sea, h);
          g *= (0.35 + 0.65 * detail) * swellFade;
          float wind = 0.0;
          vec2 gw = waveSlope(p, rot2(uWindDir, 0.18), 0.42, 2.9, 0.012 * sea, wind)
                  + waveSlope(p, rot2(uWindDir, -0.32), 0.67, 3.6, 0.008 * sea, wind);
          g += gw * detail;
          g *= shoal;
          vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));

          // --- 水色：淺灘偏綠、近岸大陸棚藍綠、外海深藍（基色＝材質顏色，隨時段改變） ---
          vec3 deepCol = diffuseColor.rgb;
          vec3 shelfCol = deepCol * vec3(0.85, 1.25, 0.95) + vec3(0.014, 0.045, 0.030);
          vec3 shallowCol = deepCol * vec3(1.15, 1.65, 1.20) + vec3(0.045, 0.060, 0.038);
          float tShelf = 1.0 - exp(-depth / 18.0);
          float tShallow = 1.0 - exp(-depth / 2.6);
          vec3 water = mix(shallowCol, mix(shelfCol, deepCol, tShelf), tShallow);
          // 浪谷略深、浪峰略亮（次表面散射的簡化）
          water *= 0.9 + 0.2 * smoothstep(-1.0, 1.0, h / max(0.4, sea));

          // --- 外海白浪：浪峰且雜訊高處；沿風向拉長；覆蓋率依蒲福風級 ---
          vec2 wp = vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x)));
          float crest = smoothstep(0.55, 1.05, h / max(0.4, sea));
          // 大尺度斑塊（哪一帶在碎浪）× 沿風向拉長的細條紋 × 細碎邊緣；解析不到時改為平均覆蓋（遠處海面略亮）
          float wcPatch = oceanNoise(wp * vec2(0.010, 0.022) - vec2(uTime * 0.12, 0.0));
          float streak = oceanNoise(wp * vec2(0.06, 0.22) - vec2(uTime * 0.55, 0.0));
          float fine = oceanNoise(p * 0.9 + vec2(uTime * 0.3, -uTime * 0.2));
          float fv = wcPatch * 0.35 + streak * 0.40 + crest * 0.30 + fine * 0.20;
          float thr = mix(0.95, 0.50, uWhitecap);
          float wcAlias = smoothstep(0.35, 1.2, fwidth(wp.y * 0.22));
          float wcSharp = smoothstep(thr, thr + 0.10, fv) * 0.9;
          float whitecaps = mix(wcSharp, uWhitecap * 0.10, wcAlias) * step(0.001, uWhitecap) * detail * smoothstep(3.0, 12.0, depth);

          // --- 岸邊：沖刷帶隨拍岸節奏進退，外側碎浪線向岸推進 ---
          float shoreFoam = 0.0;
          if (wN > 0.0) {
            float lap = oceanNoise(p * 0.06 + vec2(uTime * 0.25, -uTime * 0.18));
            float surge = 0.5 + 0.5 * sin(uTime * 0.62 + oceanNoise(p * 0.003) * 6.2832);
            // 沖刷帶：以高度（精確岸線）與離岸距離（24 m 格，較寬）兩者取大；落在陸地上的部分被地形遮住
            float edge = -2.0 + 1.1 * surge;
            float swashW = 14.0 + 26.0 * uSeaState + 10.0 * surge;
            float swash = max(smoothstep(edge, edge + 0.9, hNear), 1.0 - smoothstep(swashW * 0.55, swashW, shore));
            swash *= 0.55 + 0.45 * lap;
            float surfW = 50.0 + 170.0 * uSeaState;
            float ph = shore / 26.0 + uTime * 0.16;
            float aa = fwidth(ph);
            // 碎浪線解析不到時改為平均密度的白色帶（高空看到的岸邊白線）
            float line = mix(pow(0.5 + 0.5 * cos(6.2832 * ph), 6.0), 0.30, smoothstep(0.2, 0.6, aa));
            float brk = smoothstep(0.30, 0.75, oceanNoise(p * 0.018 + vec2(0.0, uTime * 0.02)));
            float surf = line * mix(brk, 0.75, smoothstep(0.2, 0.6, aa)) * (1.0 - smoothstep(surfW * 0.35, surfW, shore)) * (0.45 + 0.55 * uSeaState);
            shoreFoam = max(swash, surf) * wN * (1.0 - smoothstep(4000.0, 7000.0, dist));
          }

          float foam = clamp(max(whitecaps, shoreFoam), 0.0, 1.0);
          diffuseColor.rgb = mix(water, vec3(0.92, 0.95, 0.96), foam * 0.82);
          // 白沫粗糙、不反光；岸線附近略透明以柔化 50 m 網格的岸線鋸齒
          roughnessFactor = mix(roughnessFactor, 0.85, foam);
          float shoreAlpha = smoothstep(-2.5, 0.3, hNear) * wN;
          diffuseColor.a = max(mix(diffuseColor.a, 0.72, shoreAlpha), foam * 0.95);
          nW = normalize(mix(nW, vec3(0.0, 1.0, 0.0), foam * 0.6));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`
      );
  };

  return {
    material,
    uniforms,
    setSeaLook: (look) => {
      uniforms.uSeaState.value = look.seaState;
      uniforms.uWhitecap.value = look.whitecap;
      uniforms.uWindDir.value.set(look.dirX, look.dirZ);
    },
  };
}
