// V7 後處理合成器本體（S2 程式分割：postprocessing、n8ao 約占遊戲主程式三成，改為需要時才動態載入）。
// 由 postFx.ts 以 import() 載入；「低」畫質與軟體繪製不會下載本模組。設定說明見 postFx.ts 與 docs/postfx-v7.md。

import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { PostFxSettings } from './postFx';
import { SANITIZE_GLSL, patchLuminanceShader } from './postFxSanitize';

// 泛光只取 HDR 亮度 > 1 的部分，太陽圓盤（約 ×24）與燈光才會發光，地表與雲不會糊掉
const BLOOM_THRESHOLD = 1.0;

// G5 Mac 實測：主機場跑道上「極致／高」畫質約 1～2 秒後整片變黑，只關泛光即恢復。
// 推測是某些像素的 HDR 值超過半精度浮點上限（65504）變成 Inf，或材質算出 NaN，經泛光的模糊擴散到全畫面。
// 處理：在泛光的亮度擷取步驟（LuminanceMaterial，模糊之前唯一讀原始影像的地方）先清理取樣值，
// NaN／Inf 改為 0，其餘夾在 0～HDR_MAX。判斷用位元比對（指數位全為 1），不依賴 isnan()，
// 避免被著色器編譯器的快速數學最佳化移除。單一壞像素本身仍只占一個像素，不會再擴散。
// 原本是泛光前獨立一道全畫面處理（PR #57），G5 重測黑屏已消失，但每幀多約 1.2 ms，故併入既有步驟。

/** 後備：獨立一道全畫面清理（只在套件著色器結構改變、無法插入時使用）。 */
export class HdrSanitizeEffect extends Effect {
  constructor() {
    super(
      'HdrSanitizeEffect',
      `${SANITIZE_GLSL}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = hdrSanitize(inputColor);
}`,
      { blendFunction: BlendFunction.SRC },
    );
  }
}

export interface ComposerHandle {
  render(dt: number): void;
  setSize(width: number, height: number): void;
  setAoRadius(meters: number): void;
  setBloom(intensity: number): void;
  dispose(): void;
}

export function buildComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  s: PostFxSettings,
  aoRadius: number,
): ComposerHandle {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: s.multisampling,
  });
  composer.addPass(new RenderPass(scene, camera));

  let aoPass: N8AOPostPass | null = null;
  if (s.ao !== 'off') {
    const ao = new N8AOPostPass(scene, camera, size.x, size.y);
    ao.configuration.aoRadius = aoRadius;
    ao.configuration.distanceFalloff = 1.0;
    ao.configuration.intensity = 2.2;
    ao.configuration.halfRes = s.ao === 'half';
    ao.configuration.depthAwareUpsampling = true;
    // N8AO 預設會自行做 gamma 校正；這裡輸出接後續效果，須保持線性
    ao.configuration.gammaCorrection = false;
    // S5（Mac 實測）：場景有透明材質（海面、雲、道路標線）時 N8AO 會自動開啟 transparencyAware，
    // 每幀多畫兩次整個場景（實測多約 110 次繪製呼叫、140 萬三角面），且每幀走訪場景三次。
    // 關閉偵測：透明物件改以背後的深度計算遮蔽，雲與海面的差異極小。
    ao.autoDetectTransparency = false;
    ao.configuration.transparencyAware = false;
    ao.setQualityMode(s.ao === 'full' ? 'High' : 'Medium');
    composer.addPass(ao);
    aoPass = ao;
  }

  let bloom: BloomEffect | null = null;
  const effects = [];
  if (s.bloom > 0) {
    bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: BLOOM_THRESHOLD,
      luminanceSmoothing: 0.25,
      intensity: s.bloom,
      radius: 0.72,
    });
    const lumMat = bloom.luminancePass.fullscreenMaterial as THREE.ShaderMaterial;
    const patched = bloom.luminancePass.enabled ? patchLuminanceShader(lumMat.fragmentShader) : null;
    if (patched) {
      lumMat.fragmentShader = patched;
      lumMat.needsUpdate = true;
    } else {
      // 泛光直接讀取本道的輸入影像，後備清理必須放在前一道
      composer.addPass(new EffectPass(camera, new HdrSanitizeEffect()));
    }
    effects.push(bloom);
  }
  if (s.multisampling === 0) effects.push(new SMAAEffect({ preset: SMAAPreset.HIGH }));
  effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
  composer.addPass(new EffectPass(camera, ...effects));
  composer.setSize(size.x, size.y);

  return {
    render: (dt) => composer.render(dt),
    setSize: (w, h) => composer.setSize(w, h),
    setAoRadius: (m) => {
      if (aoPass) aoPass.configuration.aoRadius = m;
    },
    setBloom: (v) => {
      if (bloom) bloom.intensity = v;
    },
    dispose: () => {
      // EffectComposer 建立時會把 renderer.autoClear 設為 false；回到直接繪製前須還原，否則畫面不清除而殘影累積
      renderer.autoClear = true;
      composer.dispose();
    },
  };
}
