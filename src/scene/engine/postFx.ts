// V7 後處理（第三輪世界寫實化）：環境光遮蔽、泛光、多重取樣抗鋸齒與色調映射。
//
// 套件：postprocessing 6.39.6（pmndrs，Zlib 授權）、n8ao 2.1.2（CC0）。
// 繪製流程：場景先以半精度浮點（HDR、線性色彩）繪進離屏緩衝，再依序做
//   1. N8AO 螢幕空間環境光遮蔽（只在「極致」「高」）
//   2. 泛光（只取亮度超過 1 的 HDR 部分：太陽、跑道燈、夜間燈光）
//   3. ACES Filmic 色調映射與 sRGB 輸出
// 場景繪進離屏緩衝時 three 不會套用色調映射，所以色調映射只在最後做一次，與原本直接繪製的結果一致。
// 「低」畫質與軟體繪製（CI）不建立合成器，直接 renderer.render，行為與 V3 之前相同。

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

export interface PostFxSettings {
  /** false＝不建立合成器，直接繪製 */
  enabled: boolean;
  /** 合成器多重取樣數（0＝改用 SMAA） */
  multisampling: number;
  /** 環境光遮蔽：off／半解析度／全解析度 */
  ao: 'off' | 'half' | 'full';
  /** 泛光強度（0＝關閉） */
  bloom: number;
}

export const POSTFX_OFF: Readonly<PostFxSettings> = { enabled: false, multisampling: 0, ao: 'off', bloom: 0 };

// 環境光遮蔽半徑（公尺）：外部視角涵蓋機身與機翼交接、建築底部；座艙內物件尺度小，改用 0.6 m，
// 否則儀表板與窗框會整片變暗，窗框邊緣出現黑暈
export const AO_RADIUS_EXTERIOR_M = 5;
export const AO_RADIUS_COCKPIT_M = 0.6;
// 泛光只取 HDR 亮度 > 1 的部分，太陽圓盤（約 ×24）與燈光才會發光，地表與雲不會糊掉
const BLOOM_THRESHOLD = 1.0;

export class PostFx {
  private composer: EffectComposer | null = null;
  private aoPass: N8AOPostPass | null = null;
  private bloom: BloomEffect | null = null;
  private settings: PostFxSettings = { ...POSTFX_OFF };
  private aoRadius = AO_RADIUS_EXTERIOR_M;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {}

  get active(): boolean {
    return this.composer !== null;
  }

  apply(next: PostFxSettings): void {
    const prev = this.settings;
    this.settings = { ...next };
    if (!next.enabled) {
      this.disposeComposer();
      return;
    }
    // 結構改變（多重取樣、AO 有無）時重建；只改強度就直接調整
    const rebuild =
      !this.composer || prev.multisampling !== next.multisampling || prev.ao !== next.ao || (prev.bloom > 0) !== (next.bloom > 0);
    if (rebuild) this.build();
    else this.tune();
  }

  /** WebGL 內容恢復後重建全部緩衝 */
  rebuild(): void {
    if (this.settings.enabled) this.build();
  }

  /** 依視角調整環境光遮蔽半徑（每幀可呼叫，值不變時不做事） */
  setAoRadius(meters: number): void {
    if (meters === this.aoRadius) return;
    this.aoRadius = meters;
    if (this.aoPass) this.aoPass.configuration.aoRadius = meters;
  }

  render(dt: number): void {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  setSize(width: number, height: number): void {
    this.composer?.setSize(width, height);
  }

  /** 像素比改變（畫質切換）後須重設緩衝大小 */
  refreshSize(): void {
    if (!this.composer) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y);
  }

  dispose(): void {
    this.disposeComposer();
  }

  private build(): void {
    this.disposeComposer();
    const s = this.settings;
    const size = this.renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: s.multisampling,
    });
    composer.addPass(new RenderPass(this.scene, this.camera));

    if (s.ao !== 'off') {
      const ao = new N8AOPostPass(this.scene, this.camera, size.x, size.y);
      ao.configuration.aoRadius = this.aoRadius;
      ao.configuration.distanceFalloff = 1.0;
      ao.configuration.intensity = 2.2;
      ao.configuration.halfRes = s.ao === 'half';
      ao.configuration.depthAwareUpsampling = true;
      // N8AO 預設會自行做 gamma 校正；這裡輸出接後續效果，須保持線性
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode(s.ao === 'full' ? 'High' : 'Medium');
      composer.addPass(ao);
      this.aoPass = ao;
    }

    const effects = [];
    if (s.bloom > 0) {
      this.bloom = new BloomEffect({
        mipmapBlur: true,
        luminanceThreshold: BLOOM_THRESHOLD,
        luminanceSmoothing: 0.25,
        intensity: s.bloom,
        radius: 0.72,
      });
      effects.push(this.bloom);
    }
    if (s.multisampling === 0) effects.push(new SMAAEffect({ preset: SMAAPreset.HIGH }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    composer.addPass(new EffectPass(this.camera, ...effects));
    composer.setSize(size.x, size.y);
    this.composer = composer;
  }

  private tune(): void {
    if (this.bloom) this.bloom.intensity = this.settings.bloom;
  }

  private disposeComposer(): void {
    // EffectComposer 建立時會把 renderer.autoClear 設為 false；回到直接繪製前須還原，否則畫面不清除而殘影累積
    if (this.composer) this.renderer.autoClear = true;
    this.composer?.dispose();
    this.composer = null;
    this.aoPass = null;
    this.bloom = null;
  }
}
