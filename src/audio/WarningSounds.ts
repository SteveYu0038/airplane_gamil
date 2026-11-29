import type { AudioMixer } from './AudioMixer';
import { playChime, playTone } from './synth';

// 座艙警示音（程式合成，送往「座艙警示」音軌）。音色為參考空中巴士座艙警示類型的近似合成，非原廠錄音：
// - 失速警告：「蟋蟀聲」，快速重複的短促高頻脈衝（語音「STALL」依計劃移到批次 6）
// - 超速：連續重複鐘聲
// - 單次鐘聲：機尾觸地、重落地等需要注意的事件
// 以「預排程」方式產生重複音：每幀把未來 0.25 秒內的脈衝排進 AudioContext 時間軸，幀率波動也不會斷續。

const LOOKAHEAD = 0.25;

class RepeatingAlarm {
  private nextTime = 0;
  private active = false;

  constructor(
    private readonly period: number,
    private readonly schedule: (ctx: AudioContext, dest: AudioNode, when: number) => void,
  ) {}

  public update(ctx: AudioContext, dest: AudioNode, active: boolean): void {
    if (active && !this.active) this.nextTime = ctx.currentTime + 0.02;
    this.active = active;
    if (!active) return;
    // 分頁切到背景後回來，時間軸可能已落後，從現在重新排起
    if (this.nextTime < ctx.currentTime) this.nextTime = ctx.currentTime + 0.02;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      this.schedule(ctx, dest, this.nextTime - ctx.currentTime);
      this.nextTime += this.period;
    }
  }

  public stop(): void {
    this.active = false;
  }
}

export class WarningSounds {
  /** 蟋蟀聲：每 0.4 秒一組，每組 6 個 2.8 kHz 短脈衝 */
  private readonly stall = new RepeatingAlarm(0.4, (ctx, dest, delay) => {
    for (let i = 0; i < 6; i++) {
      playTone(ctx, dest, { type: 'square', freq: 2800, duration: 0.018, gain: 0.07, attack: 0.002, delay: delay + i * 0.028 });
    }
  });

  /** 超速：連續重複鐘聲 */
  private readonly overspeed = new RepeatingAlarm(0.55, (ctx, dest, delay) => {
    playChime(ctx, dest, 1046, 0.11, delay, 0.5);
  });

  private stallActive = false;
  private overspeedActive = false;

  constructor(private readonly mixer: AudioMixer) {}

  public setStallWarning(active: boolean): void {
    this.stallActive = active;
  }

  public setOverspeed(active: boolean): void {
    this.overspeedActive = active;
  }

  public update(): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('warning');
    if (!ctx || !dest) return;
    this.stall.update(ctx, dest, this.stallActive);
    // 失速警告優先，同時發生時暫停超速鐘聲
    this.overspeed.update(ctx, dest, this.overspeedActive && !this.stallActive);
  }

  /** 單次注意鐘聲 */
  public singleChime(): void {
    const ctx = this.mixer.ctx;
    const dest = this.mixer.bus('warning');
    if (!ctx || !dest) return;
    playChime(ctx, dest, 880, 0.16, 0, 1.2);
  }

  /** 全部停止（重置或墜毀時） */
  public silence(): void {
    this.stallActive = false;
    this.overspeedActive = false;
    this.stall.stop();
    this.overspeed.stop();
  }
}
