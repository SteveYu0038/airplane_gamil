// V7 後處理（第三輪世界寫實化）：環境光遮蔽、泛光、多重取樣抗鋸齒與色調映射。
//
// 套件：postprocessing 6.39.6（pmndrs，Zlib 授權）、n8ao 2.1.2（CC0）。
// 繪製流程：場景先以半精度浮點（HDR、線性色彩）繪進離屏緩衝，再依序做
//   1. N8AO 螢幕空間環境光遮蔽（只在「極致」「高」）
//   2. 泛光（只取亮度超過 1 的 HDR 部分：太陽、跑道燈、夜間燈光）
//   3. ACES Filmic 色調映射與 sRGB 輸出
// 場景繪進離屏緩衝時 three 不會套用色調映射，所以色調映射只在最後做一次，與原本直接繪製的結果一致。
// 「低」畫質與軟體繪製（CI）不建立合成器，直接 renderer.render，行為與 V3 之前相同。
//
// S2 程式分割（2026-12-20）：合成器本體在 postFxComposer.ts，第一次需要時才以 import() 載入，
// 不計入啟動必載程式；載入完成前直接繪製（進入遊戲時通常已在載入畫面期間載完）。

import * as THREE from 'three';
import type { ComposerHandle } from './postFxComposer';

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

type ComposerModule = typeof import('./postFxComposer');
let modulePromise: Promise<ComposerModule> | null = null;
/** 動態載入合成器模組（只下載一次） */
function loadComposerModule(): Promise<ComposerModule> {
  modulePromise ??= import('./postFxComposer');
  return modulePromise;
}

export class PostFx {
  private handle: ComposerHandle | null = null;
  private settings: PostFxSettings = { ...POSTFX_OFF };
  private aoRadius = AO_RADIUS_EXTERIOR_M;
  /** 每次要求重建遞增；動態載入完成時若已有更新的要求則放棄 */
  private buildSeq = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    /** 合成器建立或移除時通知（煙霧測試的 body.dataset.postfx） */
    private readonly onActiveChange: (active: boolean) => void = () => {},
  ) {}

  get active(): boolean {
    return this.handle !== null;
  }

  apply(next: PostFxSettings): void {
    const prev = this.settings;
    this.settings = { ...next };
    if (!next.enabled) {
      this.buildSeq++;
      this.disposeComposer();
      return;
    }
    // 結構改變（多重取樣、AO 有無）時重建；只改強度就直接調整
    const rebuild =
      !this.handle || prev.multisampling !== next.multisampling || prev.ao !== next.ao || (prev.bloom > 0) !== (next.bloom > 0);
    if (rebuild) this.build();
    else this.handle?.setBloom(next.bloom);
  }

  /** WebGL 內容恢復後重建全部緩衝 */
  rebuild(): void {
    if (this.settings.enabled) this.build();
  }

  /** 依視角調整環境光遮蔽半徑（每幀可呼叫，值不變時不做事） */
  setAoRadius(meters: number): void {
    if (meters === this.aoRadius) return;
    this.aoRadius = meters;
    this.handle?.setAoRadius(meters);
  }

  render(dt: number): void {
    if (this.handle) this.handle.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  setSize(width: number, height: number): void {
    this.handle?.setSize(width, height);
  }

  /** 像素比改變（畫質切換）後須重設緩衝大小 */
  refreshSize(): void {
    if (!this.handle) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    this.handle.setSize(size.x, size.y);
  }

  dispose(): void {
    this.buildSeq++;
    this.disposeComposer();
  }

  private build(): void {
    const seq = ++this.buildSeq;
    loadComposerModule()
      .then((mod) => {
        if (seq !== this.buildSeq || !this.settings.enabled) return;
        this.disposeComposer();
        this.handle = mod.buildComposer(this.renderer, this.scene, this.camera, this.settings, this.aoRadius);
        this.onActiveChange(true);
      })
      .catch((err) => {
        // 下載失敗（離線等）：維持直接繪製，不影響遊戲
        console.warn('[後處理] 合成器模組載入失敗，改為直接繪製', err);
      });
  }

  private disposeComposer(): void {
    if (!this.handle) return;
    this.handle.dispose();
    this.handle = null;
    this.onActiveChange(false);
  }
}
