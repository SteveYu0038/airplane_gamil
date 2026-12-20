import * as THREE from 'three';

/**
 * 客機夜間材質修補（A350 精細化 F7）。
 *
 * - 座艙泛光燈：夜間面板只靠發光貼圖的字樣，底板與桿件幾乎全黑（Mac 檢核 2）。
 *   以材質自身底色乘上泛光強度加到發光項（相當於均勻的微弱泛光），面向視線的面略亮，
 *   讓面板、中央台與桿件保有輪廓。不新增即時光源，不影響其他材質的著色器。
 * - 斜視淡出：尾翼標誌等貼花在接近側視（視線與表面平行）時只剩鋸齒狀細線，
 *   依視線與法線夾角淡出發光。
 */

export interface FloodUniform {
  value: number;
}

/** 泛光色（暖白，約 3,500 K 的近似值，需驗證） */
export const COCKPIT_FLOOD_COLOR: readonly [number, number, number] = [1.0, 0.9, 0.78];

/** 泛光的底色下限與上限（線性色彩空間） */
export const COCKPIT_FLOOD_FLOOR = 0.1;
export const COCKPIT_FLOOD_CEIL = 0.3;

export function cockpitFloodChunk(): string {
  return `
  {
    float floodFacing = 0.55 + 0.45 * abs(normal.z);
    // 底色上下限：深色儀表板與座椅也保有可辨識的明暗，淺色天花板不會比儀表板亮太多（Mac 檢核 3）
    vec3 floodBase = clamp(diffuseColor.rgb, vec3(${COCKPIT_FLOOD_FLOOR.toFixed(2)}), vec3(${COCKPIT_FLOOD_CEIL.toFixed(2)}));
    totalEmissiveRadiance += floodBase * uCockpitFlood * floodFacing * vec3(${COCKPIT_FLOOD_COLOR.map((v) => v.toFixed(2)).join(', ')});
  }`;
}

/** 安裝座艙泛光到材質；回傳共用的強度 uniform（0＝關閉）。 */
export function applyCockpitFlood(mats: Iterable<THREE.MeshStandardMaterial>): FloodUniform {
  const uniform: FloodUniform = { value: 0 };
  for (const mat of mats) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.uniforms.uCockpitFlood = uniform;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uCockpitFlood;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${cockpitFloodChunk()}`);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|flood`;
    mat.needsUpdate = true;
  }
  return uniform;
}

/** 發光依斜視角淡出：|cos| 低於 lo 完全不發光，高於 hi 全亮。 */
export function grazingFadeChunk(lo: number, hi: number): string {
  return `
  {
    float grazeCos = abs(dot(normalize(normal), normalize(vViewPosition)));
    totalEmissiveRadiance *= smoothstep(${lo.toFixed(2)}, ${hi.toFixed(2)}, grazeCos);
  }`;
}

export function applyGrazingEmissiveFade(mats: Iterable<THREE.MeshStandardMaterial>, lo = 0.12, hi = 0.4): void {
  for (const mat of mats) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${grazingFadeChunk(lo, hi)}`
      );
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|graze${lo}-${hi}`;
    mat.needsUpdate = true;
  }
}
