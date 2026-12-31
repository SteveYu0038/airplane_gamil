// S3 動態解析度（資源策略評估 K3，2026-12-20）：在畫質允許的像素比範圍內，依實際幀時間自動升降繪製解析度。
// 原則：不刪細節、不關效果，只調整繪製像素數；範圍與目標見 qualityProfiles.ts 的 dynamicScaleMin、dynamicTargetP95Ms。
// 本檔不依賴瀏覽器，可單元測試；FlightEngine 每幀呼叫 record()，回傳非 null 時套用新倍率。

import { percentile } from '../../game/perfMonitor';

export interface DynamicResolutionConfig {
  /** 像素比倍率範圍（相對螢幕像素比） */
  minScale: number;
  maxScale: number;
  /** P95 幀時間目標（ms） */
  targetP95Ms: number;
}

/** 每個統計視窗長度（ms） */
export const DYN_WINDOW_MS = 1000;
/** 每次調整的倍率步長 */
export const DYN_STEP = 0.05;
/** 連續幾個視窗超標才降解析度 */
export const DYN_DOWN_WINDOWS = 2;
/** 連續幾個視窗低於目標 × DYN_UP_RATIO 才升解析度（升比降保守，避免來回跳動） */
export const DYN_UP_WINDOWS = 4;
/** 0.87：60 Hz 螢幕的幀時間最短 16.7 ms，「高」的目標 20 ms 乘 0.8 只有 16 ms，降過一次就永遠升不回來 */
export const DYN_UP_RATIO = 0.87;
/** 低於目標 × 此比例時餘裕很大，不受下面的升級限制，以原本的速度升回 */
export const DYN_AMPLE_RATIO = 0.55;
/**
 * 升解析度後在此時間內又超標，視為「這個倍率撐不住」：下次升級所需的視窗數加倍（上限 DYN_UP_WINDOWS_MAX）。
 * 高更新率螢幕的幀時間是更新週期的整數倍（144 Hz 為 13.9、20.8 ms），剛好跨在降與升的門檻兩側，
 * 沒有這項限制會每幾秒來回切換一次，每次都要重建後處理緩衝（Mac 檢核 7）。
 */
export const DYN_RETRY_MS = 30000;
export const DYN_UP_WINDOWS_MAX = 64;
/** 兩次調整至少間隔（ms）：改像素比會重建後處理緩衝，不宜頻繁 */
export const DYN_MIN_INTERVAL_MS = 3000;
/** 單幀超過此值（ms）視為切換分頁、載入卡頓等異常，不納入統計 */
const OUTLIER_MS = 250;

export class DynamicResolution {
  private cfg: DynamicResolutionConfig;
  private scale: number;
  private enabled = true;
  private frames: number[] = [];
  private windowMs = 0;
  private overCount = 0;
  private underCount = 0;
  private ampleCount = 0;
  private sinceChangeMs = DYN_MIN_INTERVAL_MS;
  /** 目前升解析度所需的連續視窗數 */
  private upWindows = DYN_UP_WINDOWS;
  /** 距上次升解析度的時間；沒有升過為 Infinity */
  private sinceUpMs = Infinity;

  constructor(cfg: DynamicResolutionConfig) {
    this.cfg = { ...cfg };
    this.scale = cfg.maxScale;
  }

  get currentScale(): number {
    return this.scale;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** 換畫質：倍率回到該畫質上限，統計歸零 */
  configure(cfg: DynamicResolutionConfig): void {
    this.cfg = { ...cfg };
    this.scale = cfg.maxScale;
    this.resetWindow();
    this.sinceChangeMs = DYN_MIN_INTERVAL_MS;
    this.upWindows = DYN_UP_WINDOWS;
    this.sinceUpMs = Infinity;
  }

  /** 關閉時固定在上限；回傳是否需要重設像素比 */
  setEnabled(on: boolean): boolean {
    this.enabled = on;
    this.resetWindow();
    if (!on && this.scale !== this.cfg.maxScale) {
      this.scale = this.cfg.maxScale;
      return true;
    }
    return false;
  }

  /** 記錄一幀；倍率需要改變時回傳新倍率，否則 null */
  record(frameMs: number): number | null {
    if (!this.enabled || this.cfg.minScale >= this.cfg.maxScale) return null;
    this.sinceChangeMs += frameMs;
    this.sinceUpMs += frameMs;
    if (frameMs > OUTLIER_MS) return null;
    this.frames.push(frameMs);
    this.windowMs += frameMs;
    if (this.windowMs < DYN_WINDOW_MS) return null;

    const p95 = percentile(this.frames, 95);
    this.frames = [];
    this.windowMs = 0;
    this.ampleCount = p95 < this.cfg.targetP95Ms * DYN_AMPLE_RATIO ? this.ampleCount + 1 : 0;
    if (p95 > this.cfg.targetP95Ms) {
      this.overCount++;
      this.underCount = 0;
    } else if (p95 < this.cfg.targetP95Ms * DYN_UP_RATIO) {
      this.underCount++;
      this.overCount = 0;
    } else {
      this.overCount = 0;
      this.underCount = 0;
    }
    if (this.sinceChangeMs < DYN_MIN_INTERVAL_MS) return null;
    // 升級後撐過觀察期：恢復原本的升級速度
    if (this.sinceUpMs >= DYN_RETRY_MS && this.sinceUpMs !== Infinity) {
      this.upWindows = DYN_UP_WINDOWS;
      this.sinceUpMs = Infinity;
    }

    let next = this.scale;
    if (this.overCount >= DYN_DOWN_WINDOWS) next = Math.max(this.cfg.minScale, this.scale - DYN_STEP);
    else if (this.underCount >= this.upWindows || this.ampleCount >= DYN_UP_WINDOWS) next = Math.min(this.cfg.maxScale, this.scale + DYN_STEP);
    next = Math.round(next * 1000) / 1000;
    if (next === this.scale) return null;
    if (next > this.scale) this.sinceUpMs = 0;
    else if (this.sinceUpMs < DYN_RETRY_MS) {
      this.upWindows = Math.min(DYN_UP_WINDOWS_MAX, this.upWindows * 2);
      this.sinceUpMs = Infinity;
    }
    this.scale = next;
    this.overCount = 0;
    this.underCount = 0;
    this.ampleCount = 0;
    this.sinceChangeMs = 0;
    return next;
  }

  private resetWindow(): void {
    this.frames = [];
    this.windowMs = 0;
    this.overCount = 0;
    this.underCount = 0;
    this.ampleCount = 0;
  }
}
