// n8ao 2.1.2（CC0）未附型別宣告；這裡只宣告本專案用到的部分（src/scene/engine/postFxComposer.ts）
declare module 'n8ao' {
  import type { Camera, Scene, WebGLRenderTarget } from 'three';
  import type { Pass } from 'postprocessing';

  export interface N8AOConfiguration {
    aoRadius: number;
    distanceFalloff: number;
    intensity: number;
    halfRes: boolean;
    depthAwareUpsampling: boolean;
    gammaCorrection: boolean;
    screenSpaceRadius: boolean;
    aoSamples: number;
    denoiseSamples: number;
    denoiseRadius: number;
    /** 透明物件另外重畫兩次場景（預設依場景自動偵測） */
    transparencyAware: boolean;
  }

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: N8AOConfiguration;
    /** true（預設）時每幀走訪場景，有透明材質就開啟 transparencyAware */
    autoDetectTransparency: boolean;
    /** 套件內部：已乘上遮蔽的影像（線性 HDR），以及把它複製到輸出緩衝的全畫面三角形 */
    readonly outputTargetInternal: WebGLRenderTarget;
    readonly copyQuad: { render: (renderer: unknown) => void };
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
  }
}
