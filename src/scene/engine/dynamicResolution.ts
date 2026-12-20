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
export const DYN_UP_RATIO = 0.8;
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
  private sinceChangeMs = DYN_MIN_INTERVAL_MS;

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
    if (frameMs > OUTLIER_MS) return null;
    this.frames.push(frameMs);
    this.windowMs += frameMs;
    if (this.windowMs < DYN_WINDOW_MS) return null;

    const p95 = percentile(this.frames, 95);
    this.frames = [];
    this.windowMs = 0;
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

    let next = this.scale;
    if (this.overCount >= DYN_DOWN_WINDOWS) next = Math.max(this.cfg.minScale, this.scale - DYN_STEP);
    else if (this.underCount >= DYN_UP_WINDOWS) next = Math.min(this.cfg.maxScale, this.scale + DYN_STEP);
    next = Math.round(next * 1000) / 1000;
    if (next === this.scale) return null;
    this.scale = next;
    this.overCount = 0;
    this.underCount = 0;
    this.sinceChangeMs = 0;
    return next;
  }

  private resetWindow(): void {
    this.frames = [];
    this.windowMs = 0;
    this.overCount = 0;
    this.underCount = 0;
  }
}
