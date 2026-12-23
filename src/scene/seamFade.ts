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
 * 機身文字的遠近切換（公尺／像素）。近看用字型網格，邊緣不受貼圖解析度限制；遠看筆畫細於一個像素，
 * 網格會斷裂閃爍，改用同位置的透明貼片，由貼圖的逐級縮小圖保持連續。
 * 兩者在 near～far 之間交疊，任何時候都有一層是完全不透明，切換時不會變淡。
 */
export const LETTERING_SWITCH = { near: 0.008, far: 0.016 } as const;

/** 該處一個像素涵蓋 metresPerPixel 公尺時，網格與貼片各自的不透明度。 */
export function letteringOpacity(metresPerPixel: number): { mesh: number; decal: number } {
  const { near, far } = LETTERING_SWITCH;
  const w = Math.min(1, Math.max(0, (far - metresPerPixel) / (far - near)));
  return { mesh: Math.min(1, 2 * w), decal: Math.min(1, 2 * (1 - w)) };
}

/** 與 letteringOpacity 相同的計算，插在 alphatest 之前。 */
export function letteringChunk(layer: 'mesh' | 'decal'): string {
  const { near, far } = LETTERING_SWITCH;
  return `
  {
    float textMpp = max(length(dFdx(vViewPosition)), length(dFdy(vViewPosition)));
    float textNear = clamp((${far.toFixed(4)} - textMpp) / ${(far - near).toFixed(4)}, 0.0, 1.0);
    diffuseColor.a *= min(1.0, 2.0 * ${layer === 'mesh' ? 'textNear' : '(1.0 - textNear)'});
    if (diffuseColor.a < 0.004) discard;
  }`;
}

/** 機身文字的網格與遠距貼片各套用一層切換；沒有貼片的舊模型維持只用網格。 */
export function applyLetteringSwitch(root: THREE.Object3D, meshNode: string, decalNode: string): THREE.Material[] {
  if (!root.getObjectByName(decalNode)) return [];
  return [
    ...fadeMaterials(root, [meshNode], letteringChunk('mesh'), 'lettering-mesh'),
    ...fadeMaterials(root, [decalNode], letteringChunk('decal'), 'lettering-decal'),
  ];
}

/**
 * 把指定節點的材質換成會淡出的複本（共用同一份），其他使用原材質的零件不受影響。
 * 找不到的節點略過（舊版模型沒有這些零件）。回傳新建的材質，由呼叫端負責釋放。
 */
export function applySeamFade(root: THREE.Object3D, nodeNames: readonly string[], strength = 1): THREE.Material[] {
  return fadeMaterials(root, nodeNames, seamFadeChunk(SEAM_WIDTH_M, strength), `seam-fade-${strength}`);
}

/** 指定節點換成透明材質複本，並在 alphatest 之前插入 chunk；cacheKey 用來區分著色器程式。 */
function fadeMaterials(root: THREE.Object3D, nodeNames: readonly string[], chunk: string, cacheKey: string): THREE.Material[] {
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
            `${chunk}\n#include <alphatest_fragment>`
          );
        };
        mat.customProgramCacheKey = () => cacheKey;
        clones.set(src, mat);
      }
      mesh.material = mat;
      mesh.castShadow = false;
    });
  }
  return [...clones.values()];
}
