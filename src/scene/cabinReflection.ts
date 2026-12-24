import type * as THREE from 'three';

/**
 * 座艙內的環境反射（A350 F66）。
 *
 * 環境貼圖只有天空與地面，沒有座艙本身，金屬扣具與螺絲因此整片映出藍天，看起來偏藍紫。
 * 實際上座艙內只有朝向風擋與側窗的方向看得到天空，其餘方向映出的是內裝。
 * 這裡依反射方向（機體座標）混合：朝窗戶維持天空反射，其餘改為內裝的平均亮度，
 * 亮度取自該處的漫射照度，日夜與天氣變化時會跟著變。範圍與比例均為視覺調校值，不是實測。
 */

/** 內裝平均反射率 */
export const CABIN_ALBEDO = 0.35;

/** 反射方向看得到窗外的程度（0～1）；up、forward 為反射方向在機體上方與前方的分量 */
export function windowVisibility(up: number, forward: number): number {
  const s = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return s(-0.2, 0.15, up) * (1 - s(0.55, 0.85, up)) * s(-0.5, 0, forward);
}

const VERTEX_ANCHOR = '#include <fog_vertex>';
const FRAGMENT_ANCHOR = '#include <lights_fragment_maps>';
const VARYINGS = 'varying vec3 vCabinUp;\nvarying vec3 vCabinForward;';

const VERTEX_CHUNK = `
  vCabinUp = normalMatrix * vec3(0.0, 1.0, 0.0);
  vCabinForward = normalMatrix * vec3(0.0, 0.0, -1.0);`;

const FRAGMENT_CHUNK = `
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  {
    vec3 cabinRay = reflect(-geometryViewDir, geometryNormal);
    float cabinRayUp = dot(cabinRay, normalize(vCabinUp));
    float cabinRayForward = dot(cabinRay, normalize(vCabinForward));
    float cabinWindow = smoothstep(-0.2, 0.15, cabinRayUp) * (1.0 - smoothstep(0.55, 0.85, cabinRayUp)) * smoothstep(-0.5, 0.0, cabinRayForward);
    vec3 cabinWall = vec3(dot(iblIrradiance, vec3(0.2126, 0.7152, 0.0722)) * RECIPROCAL_PI * ${CABIN_ALBEDO.toFixed(2)});
    radiance = mix(cabinWall, radiance, cabinWindow);
  }
  #endif`;

/** 座艙材質改用依方向混合的環境反射；保留既有的著色器修改。網格的 +Y 為機體上方、−Z 為機頭方向。 */
export function applyCabinReflection(materials: Iterable<THREE.MeshStandardMaterial>): void {
  for (const mat of materials) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      if (!shader.vertexShader.includes(VERTEX_ANCHOR) || !shader.fragmentShader.includes(FRAGMENT_ANCHOR)) {
        console.warn('[cabinReflection] three.js 的著色器片段已變更，座艙反射未套用');
        return;
      }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}`)
        .replace(VERTEX_ANCHOR, `${VERTEX_ANCHOR}${VERTEX_CHUNK}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${VARYINGS}`)
        .replace(FRAGMENT_ANCHOR, `${FRAGMENT_ANCHOR}${FRAGMENT_CHUNK}`);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|cabinrefl`;
    mat.needsUpdate = true;
  }
}
