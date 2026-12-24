import * as THREE from 'three';
import { GLASS_REFLECT } from '../buildings/buildingField';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';

/**
 * 台北 101 的材質調校（第七輪第三批），模型檔不變。
 * - 外框、斗拱與裝飾原為高金屬度、低粗糙度，日光鏡面反射在白天整片過曝；改為烤漆鋁板的反射程度
 * - 玻璃帷幕逐片深淺、窗簾與安裝角度略有差異；樓層高約 4.2 m、玻璃寬約 1.5 m（推估，需驗證）
 */
interface Finish {
  color: number;
  roughness: number;
  metalness: number;
}

export const FINISHES_101: Readonly<Record<string, Finish>> = {
  M_101_Frame: { color: 0x7d8f8b, roughness: 0.62, metalness: 0.15 },
  M_101_Ornament: { color: 0xb39a62, roughness: 0.55, metalness: 0.35 },
  M_101_Spire: { color: 0xa9aeb2, roughness: 0.5, metalness: 0.45 },
};

const FLOOR_M = 4.2;
const PANE_M = 1.5;

function detailGlass(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLkP;\nvarying vec3 vLkN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLkP = position;\nvLkN = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLkP;\nvarying vec3 vLkN;\n${DETAIL_NOISE_GLSL}\nvec2 lkTilt = vec2(0.0);`)
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
  {
    vec2 t = normalize(vec2(-vLkN.z, vLkN.x) + 1e-5);
    float wallN = floor(dot(vLkP.xz, vec2(t.y, -t.x)) / 3.0);
    vec2 g = vec2(dot(vLkP.xz, t) / ${PANE_M.toFixed(1)} + wallN * 17.0, vLkP.y / ${FLOOR_M.toFixed(1)});
    vec2 id = floor(g), f = fract(g), w = fwidth(g);
    float lod = 1.0 - smoothstep(0.30, 0.95, max(w.x, w.y));
    float glassy = 1.0 - smoothstep(0.25, 0.5, roughnessFactor);
    float r1 = tdHash(id + 3.0), r2 = tdHash(id + 41.0), r3 = tdHash(floor(g / vec2(5.0, 1.0)) + 97.0);
    // 整層或整區的使用情形不同：窗簾成片出現
    float blind = step(r3, 0.30) * step(1.0 - 0.75 * r2, f.y) * lod + 0.11 * (1.0 - lod);
    diffuseColor.rgb *= 1.0 + glassy * ((r1 - 0.5) * 0.45 + (r3 - 0.5) * 0.35) * lod;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.26, 0.245), blind * glassy * 0.55);
    // 直料與樓板線：細於像素時以平均值取代
    float m = 1.0 - smoothstep(0.035, 0.035 + w.x + 0.01, min(f.x, 1.0 - f.x));
    float b = 1.0 - smoothstep(0.17, 0.17 + w.y + 0.01, f.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.150, 0.142), glassy * max(m * 0.55, b * 0.65) * lod);
    lkTilt = (vec2(r1, r2) - 0.5) * glassy * 0.05 * lod;
  }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
  {
    vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    normal = normalize(normal + lkTilt.y * up + lkTilt.x * cross(up, normal));
  }`
      )
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${GLASS_REFLECT}`);
  };
  mat.customProgramCacheKey = () => 'taipei-101-glass-v1';
}

export function tuneTaipei101(mat: THREE.MeshStandardMaterial): void {
  const f = FINISHES_101[mat.name];
  if (f) {
    mat.color.setHex(f.color);
    mat.roughness = f.roughness;
    mat.metalness = f.metalness;
  } else if (mat.name === 'M_101_Glass') detailGlass(mat);
}
