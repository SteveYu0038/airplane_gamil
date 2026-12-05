// 語音輸入（按住 T 說話）：使用瀏覽器 Web Speech API 的 SpeechRecognition。
// - 預設關閉，玩家在設定中開啟；第一次使用時瀏覽器會詢問麥克風權限。
// - 注意：依 MDN 說明，Chrome 等瀏覽器的語音辨識可能將錄音送到瀏覽器廠商的伺服器處理，
//   需要網路連線；Firefox 目前未開放此 API。實際行為依瀏覽器版本而異（需驗證）。
// - 不支援時自動退回鍵盤無線電選單（T 開選單、數字鍵選擇），遊戲功能不受影響。
// 參考：MDN「SpeechRecognition」「Using the Web Speech API」。

type RecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechInputState = 'unsupported' | 'idle' | 'listening' | 'error';

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export class SpeechInput {
  private readonly Ctor: RecognitionCtor | null = getRecognitionCtor();
  private rec: SpeechRecognitionLike | null = null;
  private state: SpeechInputState = this.Ctor ? 'idle' : 'unsupported';
  private gotResult = false;
  /** 辨識完成（最終結果）；alternatives 依信心排序 */
  public onResult: ((alternatives: string[]) => void) | null = null;
  /** 中間結果（字幕即時顯示） */
  public onInterim: ((text: string) => void) | null = null;
  public onStateChange: ((state: SpeechInputState, detail?: string) => void) | null = null;

  public get supported(): boolean {
    return !!this.Ctor;
  }

  public getState(): SpeechInputState {
    return this.state;
  }

  /** 開始聆聽（按下 T） */
  public start(): void {
    if (!this.Ctor || this.state === 'listening') return;
    try {
      const rec = new this.Ctor();
      rec.lang = 'zh-TW';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      this.gotResult = false;
      rec.onresult = (e) => {
        const results = e.results;
        const last = results[results.length - 1];
        if (!last) return;
        if (last.isFinal) {
          const alts: string[] = [];
          for (let i = 0; i < last.length; i++) alts.push(last[i].transcript);
          this.gotResult = true;
          this.onResult?.(alts);
        } else {
          this.onInterim?.(last[0]?.transcript ?? '');
        }
      };
      rec.onerror = (e) => {
        // no-speech、aborted 屬正常情況；not-allowed = 使用者拒絕麥克風權限
        if (e.error !== 'no-speech' && e.error !== 'aborted') this.setState('error', e.error);
      };
      rec.onend = () => {
        this.rec = null;
        if (this.state === 'listening') this.setState('idle', this.gotResult ? undefined : 'no-result');
      };
      this.rec = rec;
      rec.start();
      this.setState('listening');
    } catch (err) {
      this.setState('error', String(err));
    }
  }

  /** 停止聆聽（放開 T）：等待辨識結果回傳 */
  public stop(): void {
    try {
      this.rec?.stop();
    } catch {
      /* 忽略 */
    }
  }

  public dispose(): void {
    try {
      this.rec?.abort();
    } catch {
      /* 忽略 */
    }
    this.rec = null;
    this.onResult = null;
    this.onInterim = null;
    this.onStateChange = null;
  }

  private setState(state: SpeechInputState, detail?: string): void {
    this.state = state === 'error' ? 'idle' : state;
    this.onStateChange?.(state, detail);
  }
}
