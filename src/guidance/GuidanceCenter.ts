import {
  PRIORITY_RANK,
  type GuidanceMessage,
  type GuidanceMessageInput,
  type GuidancePriority,
  type NextStep,
} from './guidanceTypes';

// 指引訊息中心：所有提示（飛行指引、塔台、報高、任務）的單一入口。
// 負責去重冷卻、字幕存留時間、朗讀排程與優先權。不含任何瀏覽器 API，可單元測試。
//
// 任務系統使用方式（範例）：
//   engine.guidance.post({ text: '任務：飛越台北101', channel: 'mission', priority: 'advice' });
//   const off = engine.guidance.subscribe((msg) => { ... });

/** 朗讀端介面（SpeechOutput 實作；測試可用假物件） */
export interface SpeechSink {
  /** 朗讀；interrupt = true 時先中斷目前朗讀 */
  speak(message: GuidanceMessage, interrupt: boolean): void;
  /** 停止全部朗讀 */
  cancel(): void;
}

export type GuidanceListener = (message: GuidanceMessage) => void;

const DEFAULT_COOLDOWN_SEC = 12;
/** 同時顯示的字幕上限 */
const MAX_SUBTITLES = 4;

/** 依字數估算字幕顯示時間（中文約每秒 4 字，至少 4 秒、最多 9 秒） */
export function estimateDurationSec(text: string): number {
  return Math.min(9, Math.max(4, 1.5 + text.length / 4));
}

export class GuidanceCenter {
  private clock = 0;
  private nextId = 1;
  private readonly lastByKey = new Map<string, number>();
  private readonly listeners = new Set<GuidanceListener>();
  private subtitles: GuidanceMessage[] = [];
  private nextStep: NextStep | null = null;
  private speech: SpeechSink | null = null;
  /** 目前朗讀中的訊息優先等級（-1 = 無） */
  private speakingRank = -1;
  private speakingUntil = 0;
  /** 是否顯示一般指引（guide 頻道）；塔台、報高、任務不受影響 */
  private hintsEnabled = true;

  /** 目前時鐘（秒） */
  public get time(): number {
    return this.clock;
  }

  public setSpeechSink(sink: SpeechSink | null): void {
    this.speech?.cancel();
    this.speech = sink;
  }

  public setHintsEnabled(enabled: boolean): void {
    this.hintsEnabled = enabled;
    if (!enabled) this.subtitles = this.subtitles.filter((m) => m.channel !== 'guide');
  }

  public get hintsOn(): boolean {
    return this.hintsEnabled;
  }

  /**
   * 發出提示。回傳排程後的訊息；被冷卻去重或指引關閉而略過時回傳 null。
   */
  public post(input: GuidanceMessageInput): GuidanceMessage | null {
    const channel = input.channel ?? 'guide';
    if (channel === 'guide' && !this.hintsEnabled) return null;
    const key = input.key ?? null;
    if (key) {
      const last = this.lastByKey.get(key);
      const cooldown = input.cooldownSec ?? DEFAULT_COOLDOWN_SEC;
      if (last !== undefined && this.clock - last < cooldown) return null;
      this.lastByKey.set(key, this.clock);
    }
    const priority: GuidancePriority = input.priority ?? 'info';
    const message: GuidanceMessage = {
      id: this.nextId++,
      text: input.text,
      channel,
      priority,
      speech: input.speech ?? input.text,
      durationSec: input.durationSec ?? estimateDurationSec(input.text),
      key,
      keyHint: input.keyHint ?? null,
      speaker: input.speaker ?? null,
      lang: input.lang ?? 'zh',
      time: this.clock,
    };

    // 同一去重鍵的舊字幕直接被新字幕取代
    this.subtitles = [message, ...this.subtitles.filter((m) => !key || m.key !== key)].slice(0, MAX_SUBTITLES);
    this.speakMessage(message);
    for (const l of [...this.listeners]) {
      try {
        l(message);
      } catch (err) {
        console.warn('[指引] 訂閱者處理訊息時發生例外', err);
      }
    }
    return message;
  }

  /** 清除某去重鍵的冷卻（例如重置後允許同一提示再次出現） */
  public clearCooldown(key?: string): void {
    if (key === undefined) this.lastByKey.clear();
    else this.lastByKey.delete(key);
  }

  /** 設定畫面固定顯示的「下一步」提示（null = 無） */
  public setNextStep(step: NextStep | null): void {
    this.nextStep = step;
  }

  public getNextStep(): NextStep | null {
    return this.hintsEnabled ? this.nextStep : null;
  }

  /** 目前字幕（新到舊） */
  public getSubtitles(): readonly GuidanceMessage[] {
    return this.subtitles;
  }

  /** 訂閱所有已發出的訊息；回傳取消訂閱函式 */
  public subscribe(listener: GuidanceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 推進時鐘並移除過期字幕；回傳字幕是否有變動 */
  public update(dt: number): boolean {
    this.clock += Math.max(0, dt);
    if (this.clock >= this.speakingUntil) this.speakingRank = -1;
    const before = this.subtitles.length;
    this.subtitles = this.subtitles.filter((m) => this.clock - m.time < m.durationSec);
    return this.subtitles.length !== before;
  }

  /** 重置：清除字幕、冷卻與朗讀 */
  public reset(): void {
    this.subtitles = [];
    this.lastByKey.clear();
    this.nextStep = null;
    this.speech?.cancel();
    this.speakingRank = -1;
  }

  public dispose(): void {
    this.speech?.cancel();
    this.listeners.clear();
  }

  private speakMessage(message: GuidanceMessage): void {
    if (!this.speech || !message.speech) return;
    const rank = PRIORITY_RANK[message.priority];
    // 報高一律即時；注意、警告等級高於目前朗讀者時中斷，其餘排隊
    const interrupt =
      message.channel === 'callout' || (rank >= PRIORITY_RANK.caution && rank > this.speakingRank);
    this.speech.speak(message, interrupt);
    if (interrupt || rank >= this.speakingRank) {
      this.speakingRank = rank;
      this.speakingUntil = this.clock + message.durationSec * 0.8;
    }
  }
}
