import * as THREE from 'three';
import { nightUniforms } from './nightLights';

/**
 * V9 窗光：讓建築夜間的窗戶不再整面均勻亮白。
 * 以世界座標切出「樓層 × 開間」格子（樓高 3.2 m、開間 3.5 m，為一般住商大樓的常見尺度，非實測），
 * 每格依雜湊決定亮或暗、色溫（暖色燈泡／中性白／冷白日光燈）與亮度；
 * 同一樓層再加一個整層係數，模擬辦公大樓整層開燈或熄燈。
 * 格子小於約一個像素時改用平均值，避免遠處閃爍；平均時仍保留「約 5 層一組」的明暗差異，
 * 並把亮度壓低：少數亮窗與大片暗牆在畫面上的觀感比算術平均暗（色調映射會壓縮亮部），整面均勻發亮會顯得像燈箱。
 *
 * - frame: true 用於沒有窗戶貼圖的方塊建築：在格子內畫出窗框（窗洞約占開間 70%、樓高 60%）。
 * - frame: false 用於已有窗戶發光貼圖的套件建築：只乘上亮暗與色溫。
 */
export interface WindowLightOptions {
  frame: boolean;
  /** 點燈比例（0–1）【遊戲設定】 */
  litRatio?: number;
}

const FLOOR_M = 3.2;
const BAY_M = 3.5;
/** 看不清單一窗戶時的平均亮度倍率（視覺調校值） */
const FAR_DIM = 0.42;

export function windowLightChunk(frame: boolean, litRatio: number): string {
  return /* glsl */ `
  {
    vec3 wp = vWinWorld;
    // 側面法線決定沿牆方向：x 向牆面用 z 座標分格，z 向牆面用 x 座標
    vec3 wn = normalize(vWinNormal);
    float along = abs(wn.x) > abs(wn.z) ? wp.z : wp.x;
    vec2 g = vec2(along / ${BAY_M.toFixed(1)}, wp.y / ${FLOOR_M.toFixed(1)});
    vec2 cell = floor(g);
    // 牆面編號讓同一棟四個面的燈各自獨立
    float face = abs(wn.x) > abs(wn.z) ? (wn.x > 0.0 ? 1.0 : 2.0) : (wn.z > 0.0 ? 3.0 : 4.0);
    float side = abs(wn.x) > abs(wn.z) ? floor(wp.x / 6.0) : floor(wp.z / 6.0);
    float hW = fract(sin(dot(vec3(cell, face + side * 7.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float hF = fract(sin(dot(vec3(cell.y, face, side), vec3(39.346, 11.135, 83.155))) * 24634.6345);
    float hC = fract(hW * 17.31 + hF * 3.7);
    // 整層係數：約 15% 樓層全暗、15% 樓層幾乎全亮（辦公樓）
    float floorBias = hF < 0.15 ? -1.0 : hF > 0.85 ? 0.35 : 0.0;
    float on = step(hW, ${litRatio.toFixed(2)} + floorBias);
    vec3 tint = hC < 0.55 ? vec3(1.0, 0.74, 0.46) : hC < 0.85 ? vec3(1.0, 0.9, 0.76) : vec3(0.82, 0.93, 1.0);
    float level = 0.55 + 0.7 * fract(hW * 91.7);
    float shape = 1.0;
    ${
      frame
        ? `vec2 f = fract(g);
    vec2 fw = fwidth(g);
    vec2 inWin = smoothstep(vec2(0.15, 0.2) - fw, vec2(0.15, 0.2) + fw, f) * (1.0 - smoothstep(vec2(0.85, 0.8) - fw, vec2(0.85, 0.8) + fw, f));
    shape = inWin.x * inWin.y;
    // 頂面與底面沒有窗戶
    shape *= 1.0 - smoothstep(0.6, 0.8, abs(wn.y));`
        : `// 相鄰的亮窗之間留出窗框與樓板的暗線，不連成一大塊
    vec2 f = abs(fract(g) - 0.5) * 2.0;
    vec2 fw = fwidth(g) * 2.0;
    vec2 rim = 1.0 - smoothstep(vec2(0.84, 0.72) - fw, vec2(0.84, 0.72) + fw, f);
    shape = mix(0.22, 1.0, rim.x * rim.y);`
    }
    vec3 lit = tint * level * on * shape;
    // 平均：點燈比例 × 平均亮度 × 平均色溫 ×（窗洞面積）
    float band = wp.y / 16.0;
    float bandK = fract(sin(dot(vec3(floor(band), face, side), vec3(17.17, 61.7, 5.39))) * 15731.743);
    bandK = mix(0.35 + 1.3 * bandK * bandK * 1.5, 1.0, smoothstep(0.35, 1.0, fwidth(band)));
    vec3 avgCol = vec3(1.0, 0.82, 0.62) * ${(litRatio * FAR_DIM).toFixed(3)} * bandK * 0.9 * ${frame ? '0.3 * (1.0 - smoothstep(0.6, 0.8, abs(wn.y)))' : '1.0'};
    float lodW = smoothstep(0.35, 1.0, max(fwidth(g.x), fwidth(g.y)));
    vec3 winK = mix(lit, avgCol, lodW);
    // 黃昏就套用完整的亮暗分布，只讓亮著的窗暗一些；依時段比例混合會讓熄燈的窗戶也發亮
    totalEmissiveRadiance *= mix(vec3(1.0), winK * 1.6 * mix(0.7, 1.0, uWinNight), smoothstep(0.0, 0.3, uWinNight));
  }`;
}

/** 安裝到 MeshStandardMaterial（支援 InstancedMesh 的 instanceMatrix 與 BatchedMesh 的 batchingMatrix） */
export function applyWindowLights(mat: THREE.MeshStandardMaterial, opts: WindowLightOptions): void {
  const litRatio = opts.litRatio ?? 0.55;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uWinNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWinWorld;\nvarying vec3 vWinNormal;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 wwp = vec4(transformed, 1.0);
          vec3 wwn = objectNormal;
          #ifdef USE_INSTANCING
            wwp = instanceMatrix * wwp;
            wwn = mat3(instanceMatrix) * wwn;
          #endif
          #ifdef USE_BATCHING
            wwp = batchingMatrix * wwp;
            wwn = mat3(batchingMatrix) * wwn;
          #endif
          wwp = modelMatrix * wwp;
          vWinWorld = wwp.xyz;
          vWinNormal = mat3(modelMatrix) * wwn;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWinWorld;\nvarying vec3 vWinNormal;\nuniform float uWinNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${windowLightChunk(opts.frame, litRatio)}`);
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|win3${opts.frame ? 1 : 0}${litRatio}`;
  mat.needsUpdate = true;
}

/**
 * 建物泛光照明：夜間依表面顏色加上柔和的暖色照明（地標、古蹟的外牆與屋頂），白天為 0。
 * strength 為遊戲設定值，不是實測照度。
 */
export function applyFloodLight(mat: THREE.MeshStandardMaterial, strength: number): void {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uFloodNight = nightUniforms.uNight;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFloodNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.66) * (uFloodNight * ${strength.toFixed(3)});`);
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|flood${strength}`;
  mat.needsUpdate = true;
}
