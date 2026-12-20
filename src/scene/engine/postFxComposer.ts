// V7 後處理合成器本體（S2 程式分割：postprocessing、n8ao 約占遊戲主程式三成，改為需要時才動態載入）。
// 由 postFx.ts 以 import() 載入；「低」畫質與軟體繪製不會下載本模組。設定說明見 postFx.ts 與 docs/postfx-v7.md。

import * as THREE from 'three';
import {
  BloomEffect,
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

// 泛光只取 HDR 亮度 > 1 的部分，太陽圓盤（約 ×24）與燈光才會發光，地表與雲不會糊掉
const BLOOM_THRESHOLD = 1.0;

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
