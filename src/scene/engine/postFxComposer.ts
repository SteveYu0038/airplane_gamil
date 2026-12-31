// V7 後處理合成器本體（S2 程式分割：postprocessing、n8ao 約占遊戲主程式三成，改為需要時才動態載入）。
// 由 postFx.ts 以 import() 載入；「低」畫質與軟體繪製不會下載本模組。設定說明見 postFx.ts 與 docs/postfx-v7.md。

import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectPass,
  type Pass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { PostFxSettings } from './postFx';
import { REPAIR_GLSL, SANITIZE_GLSL, patchLuminanceShader } from './postFxSanitize';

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

/** 輸出前把 NaN／Inf 像素換成周圍像素的平均（說明見 postFxSanitize.ts） */
class HdrRepairEffect extends Effect {
  constructor() {
    super('HdrRepairEffect', REPAIR_GLSL, { blendFunction: BlendFunction.SRC });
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
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  // 場景緩衝：全流程只有這一張需要多重取樣與深度。
  // 套件的 EffectComposer 會備兩張同規格的緩衝輪流讀寫（第二張也是 4×MSAA 加深度），環境光遮蔽的結果
  // 要先複製到那張多重取樣緩衝再解析一次，深度也多複製一次；影像完全相同，只多花記憶體頻寬，所以改為自行安排各道順序。
  const sceneTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType,
    samples: s.multisampling,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  sceneTarget.texture.name = 'PostFx.Scene';
  // 反向深度要搭配 32 位元浮點才有精度（three 的預設是 24 位元整數）；沒有環境光遮蔽時不需要讀深度，不解析
  const reversedDepth = renderer.capabilities.reversedDepthBuffer;
  if (reversedDepth || s.ao !== 'off') {
    sceneTarget.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.FloatType);
    sceneTarget.depthTexture.name = 'PostFx.SceneDepth';
    sceneTarget.resolveDepthBuffer = s.ao !== 'off';
  }
  const passes: Pass[] = [];
  const addPass = (pass: Pass) => {
    pass.initialize(renderer, renderer.getContext().getContextAttributes()?.alpha ?? false, THREE.HalfFloatType);
    pass.setSize(size.x, size.y);
    passes.push(pass);
  };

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
    ao.setDepthTexture(sceneTarget.depthTexture!);
    // 合成結果已在 outputTargetInternal，後續各道直接讀取它；省去最後一次全畫面複製
    ao.copyQuad.render = () => {};
    addPass(ao);
    aoPass = ao;
  }

  let sanitizeTarget: THREE.WebGLRenderTarget | null = null;
  let bloom: BloomEffect | null = null;
  // 異常像素要在泛光疊加與色調映射之前補好，因此放在最前面
  const effects: Effect[] = [new HdrRepairEffect()];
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
      sanitizeTarget = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
      addPass(new EffectPass(camera, new HdrSanitizeEffect()));
    }
    effects.push(bloom);
  }
  if (s.multisampling === 0) effects.push(new SMAAEffect({ preset: SMAAPreset.HIGH }));
  effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
  const finalPass = new EffectPass(camera, ...effects);
  finalPass.renderToScreen = true;
  addPass(finalPass);

  return {
    render: (dt) => {
      // 由 three 在畫完陰影圖之後才清除：先清除再畫陰影的話，分塊式 GPU 得把多重取樣緩衝寫出又讀回一次
      const autoClear = renderer.autoClear;
      renderer.autoClear = true;
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      renderer.autoClear = false;
      let input: THREE.WebGLRenderTarget = sceneTarget;
      for (const pass of passes) {
        const output = pass === aoPass ? aoPass.outputTargetInternal : pass === finalPass ? null : sanitizeTarget;
        pass.render(renderer, input, output, dt);
        if (output) input = output;
      }
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    },
    setSize: () => {
      renderer.getDrawingBufferSize(size);
      sceneTarget.setSize(size.x, size.y);
      sanitizeTarget?.setSize(size.x, size.y);
      for (const pass of passes) pass.setSize(size.x, size.y);
    },
    setAoRadius: (m) => {
      if (aoPass) aoPass.configuration.aoRadius = m;
    },
    setBloom: (v) => {
      if (bloom) bloom.intensity = v;
    },
    dispose: () => {
      for (const pass of passes) pass.dispose();
      sceneTarget.depthTexture?.dispose();
      sceneTarget.dispose();
      sanitizeTarget?.dispose();
    },
  };
}
