import * as THREE from 'three';

/**
 * 貼面細線（門縫、整流罩接縫）的遠距淡出。
 *
 * 細線約 1～1.5 cm 寬，鏡頭拉遠後不到一個像素，光柵化時只有部分像素被畫到，看起來是斷續的黑點，
 * 移動時會閃爍。這裡用螢幕導數求出該處一個像素涵蓋幾公尺，線寬不足一個像素時依比例降低不透明度，
 * 解析度、視角與縮放改變時都適用，不需要另外傳入鏡頭距離。
 */

/** 線寬的代表值（公尺） */
export const SEAM_WIDTH_M = 0.012;

/** 不透明度：線寬占一個像素以上為 1，不足時依比例遞減。 */
export function seamOpacity(metresPerPixel: number, widthM = SEAM_WIDTH_M): number {
  return Math.min(1, widthM / Math.max(metresPerPixel, 1e-6));
}

/** 與 seamOpacity 相同的計算，插在 alphatest 之前。strength 為近看時的最大不透明度。 */
export function seamFadeChunk(widthM = SEAM_WIDTH_M, strength = 1): string {
  return `
  {
    float seamMpp = max(length(dFdx(vViewPosition)), length(dFdy(vViewPosition)));
    diffuseColor.a *= ${strength.toFixed(3)} * min(1.0, ${widthM.toFixed(4)} / max(seamMpp, 1e-6));
  }`;
}

/**
 * 把指定節點的材質換成會淡出的複本（共用同一份），其他使用原材質的零件不受影響。
 * 找不到的節點略過（舊版模型沒有這些零件）。回傳新建的材質，由呼叫端負責釋放。
 */
export function applySeamFade(root: THREE.Object3D, nodeNames: readonly string[], strength = 1): THREE.Material[] {
  const clones = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  for (const name of nodeNames) {
    root.getObjectByName(name)?.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      let mat = clones.get(src);
      if (!mat) {
        mat = src.clone();
        mat.transparent = true;
        mat.depthWrite = false;
        mat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <alphatest_fragment>',
            `${seamFadeChunk(SEAM_WIDTH_M, strength)}\n#include <alphatest_fragment>`
          );
        };
        mat.customProgramCacheKey = () => `seam-fade-${strength}`;
        clones.set(src, mat);
      }
      mesh.material = mat;
      mesh.castShadow = false;
    });
  }
  return [...clones.values()];
}
