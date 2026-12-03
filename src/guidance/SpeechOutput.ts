import type { SpeechSink } from './GuidanceCenter';
import type { GuidanceChannel, GuidanceMessage } from './guidanceTypes';

// 中文語音朗讀：使用瀏覽器內建 Web Speech API（speechSynthesis），由作業系統的語音引擎發聲。
// - 免費、不需下載音檔、不呼叫雲端 API（符合「一律免費或最便宜」的決定）。
// - 優先選台灣華語（zh-TW）聲音，其次 cmn-Hant-TW、zh-HK、zh-*；找不到中文聲音時不朗讀（只顯示字幕）。
// - 實際可用聲音依作業系統而異：macOS 內建中文（台灣）語音（例如「美佳」，需驗證），
//   Windows 需安裝中文（台灣）語音套件。
// 參考：MDN「SpeechSynthesis」「Using the Web Speech API」。
// 之後批次 6 若改用預先合成的開源語音檔（BreezyVoice 等），只要另寫一個 SpeechSink 實作替換即可。

interface ChannelVoice {
  rate: number;
  pitch: number;
}

/** 各頻道聲線：塔台略低沉且稍快、報高短促、指引自然 */
const CHANNEL_VOICE: Readonly<Record<GuidanceChannel, ChannelVoice>> = {
  guide: { rate: 1.05, pitch: 1.05 },
  tower: { rate: 1.12, pitch: 0.85 },
  pilot: { rate: 1.1, pitch: 1.0 },
  callout: { rate: 1.25, pitch: 0.95 },
  mission: { rate: 1.05, pitch: 1.1 },
};

/** 排隊等候超過此秒數的訊息捨棄（避免念出已經過時的提示） */
const STALE_SEC = 6;

export interface SpeechOutputStatus {
  supported: boolean;
  /** 選用的聲音名稱（null = 找不到中文聲音） */
  voiceName: string | null;
}

export class SpeechOutput implements SpeechSink {
  private readonly synth: SpeechSynthesis | null;
  private voice: SpeechSynthesisVoice | null = null;
  /** 第二個中文聲音（塔台用，讓塔台與指引聽起來不同人；沒有就共用） */
  private towerVoice: SpeechSynthesisVoice | null = null;
  private enabled = true;
  private volume = 0.8;
  private rateScale = 1;
  private queuedAt = new Map<SpeechSynthesisUtterance, number>();
  /** 開始朗讀塔台訊息時呼叫（播放無線電雜訊音、壓低音樂） */
  public onTowerSpeak: (() => void) | null = null;
  public onStatusChange: ((status: SpeechOutputStatus) => void) | null = null;
  private readonly onVoicesChanged = () => this.pickVoices();

  constructor() {
    this.synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (this.synth) {
      this.pickVoices();
      // Chrome 的聲音清單非同步載入，需等 voiceschanged 事件
      this.synth.addEventListener?.('voiceschanged', this.onVoicesChanged);
    }
  }

  public get status(): SpeechOutputStatus {
    return { supported: !!this.synth, voiceName: this.voice?.name ?? null };
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.cancel();
  }

  /** 音量 0..1（由總音量 × 無線電音軌換算；靜音時為 0） */
  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  /** 語速倍率（0.7～1.5） */
  public setRate(scale: number): void {
    this.rateScale = Math.max(0.7, Math.min(1.5, scale));
  }

  public speak(message: GuidanceMessage, interrupt: boolean): void {
    const synth = this.synth;
    if (!synth || !this.enabled || !this.voice || this.volume <= 0.001) return;
    const text = message.speech.trim();
    if (!text) return;
    if (interrupt) this.cancel();

    const u = new SpeechSynthesisUtterance(text);
    const v = message.channel === 'tower' && this.towerVoice ? this.towerVoice : this.voice;
    u.voice = v;
    u.lang = v.lang;
    const cv = CHANNEL_VOICE[message.channel];
    u.rate = cv.rate * this.rateScale;
    u.pitch = cv.pitch;
    u.volume = this.volume;
    const queuedAt = performance.now();
    this.queuedAt.set(u, queuedAt);
    u.onstart = () => {
      // 等太久的過時訊息直接跳過
      if (performance.now() - queuedAt > STALE_SEC * 1000 && message.channel !== 'tower') {
        synth.cancel();
        return;
      }
      if (message.channel === 'tower') this.onTowerSpeak?.();
    };
    const cleanup = () => this.queuedAt.delete(u);
    u.onend = cleanup;
    u.onerror = cleanup;
    try {
      synth.speak(u);
    } catch (err) {
      console.warn('[語音] 朗讀失敗', err);
    }
  }

  public cancel(): void {
    this.queuedAt.clear();
    try {
      this.synth?.cancel();
    } catch {
      /* 忽略 */
    }
  }

  public dispose(): void {
    this.cancel();
    this.synth?.removeEventListener?.('voiceschanged', this.onVoicesChanged);
  }

  private pickVoices(): void {
    if (!this.synth) return;
    let voices: SpeechSynthesisVoice[] = [];
    try {
      voices = this.synth.getVoices();
    } catch {
      voices = [];
    }
    const ranked = rankChineseVoices(voices.map((v) => ({ name: v.name, lang: v.lang, localService: v.localService })));
    const byName = (n: string | undefined) => voices.find((v) => v.name === n) ?? null;
    this.voice = byName(ranked[0]?.name);
    // 塔台用另一個同語系聲音（若有）
    this.towerVoice = byName(ranked.find((r, i) => i > 0 && r.lang === ranked[0]?.lang)?.name) ?? this.voice;
    this.onStatusChange?.(this.status);
  }
}

export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
}

/** 中文聲音排序（純函式，可測試）：zh-TW > cmn-Hant-TW > zh-HK > 其他 zh；本機聲音優先 */
export function rankChineseVoices(voices: readonly VoiceInfo[]): VoiceInfo[] {
  const score = (v: VoiceInfo): number => {
    const lang = v.lang.toLowerCase().replace('_', '-');
    let s = -1;
    if (lang === 'zh-tw' || lang === 'cmn-hant-tw' || lang === 'zh-hant-tw') s = 30;
    else if (lang === 'zh-hk' || lang === 'yue-hant-hk') s = 15;
    else if (lang.startsWith('zh') || lang.startsWith('cmn')) s = 10;
    if (s < 0) return s;
    if (v.localService) s += 3;
    // 部分系統把「台灣」寫在名稱裡
    if (/taiwan|台灣|臺灣|mei-?jia|美佳/i.test(v.name)) s += 2;
    return s;
  };
  return voices
    .map((v) => ({ v, s: score(v) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.v);
}
