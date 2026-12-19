// 時間加速（世界地圖計畫 W5，選配）：巡航時可切 2×／4×，接近地面、目的地、失速或地形未就緒時自動回 1×。
// 純邏輯，遊戲主迴圈與單元測試共用。物理仍以固定步長推進，加速只是在同一畫面幀內多跑幾步。

export const TIME_WARP_LEVELS = [1, 2, 4] as const;
export type TimeWarpLevel = (typeof TIME_WARP_LEVELS)[number];

/** 自動回 1× 的條件（計畫書 W5） */
export const TIME_WARP_LIMITS = {
  /** 離地高度低於此值（呎）不可加速 */
  minAglFt: 3000,
  /** 距目的地機場小於此距離（公尺）不可加速 */
  minDestinationDistM: 25000,
  /** 加速時檢查地形分塊是否就緒的半徑（公尺）：4× 約 2 分鐘飛行距離的前方範圍 */
  terrainCheckRadiusM: 12000,
  /** 加速時單幀最長模擬時間（秒）：須小於固定步長累加器上限（40 步 ÷ 120 Hz ≈ 0.333 秒），避免步數被截斷 */
  maxFrameSimSec: 0.32,
} as const;

export type TimeWarpBlock = 'ground' | 'lowAltitude' | 'nearDestination' | 'stall' | 'terrain' | 'autoland';

export interface TimeWarpContext {
  onGround: boolean;
  aglFt: number;
  /** 距目的地機場（公尺）；沒有目的地時為 null */
  destinationDistM: number | null;
  stallWarning: boolean;
  /** 前方地形分塊是否已載入 */
  terrainReady: boolean;
  /** 自動降落進行中 */
  autoland: boolean;
}

/** 目前狀態下不可加速的原因（依優先序取第一個）；可加速時回傳 null */
export function timeWarpBlock(ctx: TimeWarpContext): TimeWarpBlock | null {
  if (ctx.onGround) return 'ground';
  if (ctx.stallWarning) return 'stall';
  if (ctx.autoland) return 'autoland';
  if (ctx.aglFt < TIME_WARP_LIMITS.minAglFt) return 'lowAltitude';
  if (ctx.destinationDistM !== null && ctx.destinationDistM < TIME_WARP_LIMITS.minDestinationDistM) return 'nearDestination';
  if (!ctx.terrainReady) return 'terrain';
  return null;
}

export const TIME_WARP_BLOCK_TEXT: Record<TimeWarpBlock, string> = {
  ground: '地面上無法時間加速',
  lowAltitude: '離地 3,000 呎以下，時間加速已回到 1×',
  nearDestination: '距目的地 25 公里內，時間加速已回到 1×',
  stall: '失速警告，時間加速已回到 1×',
  terrain: '前方地形載入中，時間加速暫回 1×',
  autoland: '自動降落中，時間加速已回到 1×',
};

/**
 * 時間加速控制器：記住使用者要求的倍率，每幀依狀態決定實際倍率。
 * 條件不允許時自動回 1×，並清除要求（條件恢復後不會自己再加速，須重新按鍵）；
 * 唯一例外是地形載入中：只暫停，就緒後恢復原倍率。
 */
export class TimeWarpController {
  private requested: TimeWarpLevel = 1;
  private current: TimeWarpLevel = 1;
  private lastBlock: TimeWarpBlock | null = null;

  get level(): TimeWarpLevel {
    return this.current;
  }

  get requestedLevel(): TimeWarpLevel {
    return this.requested;
  }

  /** 調高或調低一級；回傳調整後要求的倍率 */
  step(direction: 1 | -1): TimeWarpLevel {
    const i = TIME_WARP_LEVELS.indexOf(this.requested);
    const next = TIME_WARP_LEVELS[Math.min(TIME_WARP_LEVELS.length - 1, Math.max(0, i + direction))];
    this.requested = next;
    return next;
  }

  reset(): void {
    this.requested = 1;
    this.current = 1;
    this.lastBlock = null;
  }

  /**
   * 每幀呼叫：回傳實際倍率，以及本幀新出現的限制原因（供提示文字，只在狀態改變那一幀回傳）。
   */
  update(ctx: TimeWarpContext): { level: TimeWarpLevel; newBlock: TimeWarpBlock | null } {
    const block = this.requested > 1 ? timeWarpBlock(ctx) : null;
    let newBlock: TimeWarpBlock | null = null;
    if (block) {
      if (block !== this.lastBlock) newBlock = block;
      if (block !== 'terrain') this.requested = 1;
      this.current = 1;
    } else {
      this.current = this.requested;
    }
    this.lastBlock = block;
    return { level: this.current, newBlock };
  }
}

/** 本幀的模擬時間：畫面時間 × 倍率；加速時另設上限，但不會比 1× 慢（低幀率時加速效果會打折） */
export function warpedFrameSeconds(frameSec: number, level: TimeWarpLevel): number {
  if (level === 1) return frameSec;
  return Math.max(frameSec, Math.min(frameSec * level, TIME_WARP_LIMITS.maxFrameSimSec));
}
