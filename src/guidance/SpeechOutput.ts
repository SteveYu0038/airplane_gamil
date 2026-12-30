import type { SpeechSink } from './GuidanceCenter';
import type { GuidanceChannel, GuidanceMessage, SpeechLang } from './guidanceTypes';

// 中文語音朗讀：使用瀏覽器內建 Web Speech API（speechSynthesis），由作業系統的語音引擎發聲。
// - 免費、不需下載音檔、不呼叫雲端 API（符合「一律免費或最便宜」的決定）。
// - 優先選台灣華語（zh-TW）聲音，其次 cmn-Hant-TW、zh-HK、zh-*；找不到中文聲音時不朗讀（只顯示字幕）。
// - 實際可用聲音依作業系統而異：macOS 內建中文（台灣）語音（例如「美佳」，需驗證），
//   Windows 需安裝中文（台灣）語音套件。
// 參考：MDN「SpeechSynthesis」「Using the Web Speech API」。
// - 玩家可在設定指定指引與塔台聲音。使用者兩度決定採用內建語音、不下載語音模型（2026-12-19、2026-12-23）。
// - 機械感重的聲音（macOS 的 Eloquence、eSpeak）不會被自動選用，見 isRoboticVoice()。

interface ChannelVoice {
  rate: number;
  pitch: number;
}

/**
 * 各頻道聲線：塔台略低沉、報高短促、指引自然。
 * 塔台指示含航向與高度數字，語速不加快，音高只略降，避免聽起來悶而不清楚。
 */
const CHANNEL_VOICE: Readonly<Record<GuidanceChannel, ChannelVoice>> = {
  guide: { rate: 1.0, pitch: 1.05 },
  tower: { rate: 1.0, pitch: 0.94 },
  pilot: { rate: 1.05, pitch: 1.12 },
  traffic: { rate: 1.1, pitch: 0.82 },
  callout: { rate: 1.15, pitch: 1.0 },
  mission: { rate: 1.0, pitch: 1.05 },
  // 機長對乘客說話比無線電慢，語氣平穩
  cabin: { rate: 0.95, pitch: 0.94 },
};

/** 估計朗讀秒數上限：部分瀏覽器偶爾不送出 onend，用來保證壓低的音量會恢復 */
export function speechWatchdogSec(text: string, rate: number): number {
  return Math.min(40, 3 + (text.length * 0.42) / Math.max(0.5, rate));
}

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
  /** 機長廣播的中文與英文聲音 */
  private captainVoice: SpeechSynthesisVoice | null = null;
  private captainEnglishVoice: SpeechSynthesisVoice | null = null;
  private enabled = true;
  private volume = 0.8;
  private rateScale = 1;
  /** 玩家指定的聲音名稱（null＝自動） */
  private preferredGuide: string | null = null;
  private preferredTower: string | null = null;
  private preferredCaptain: string | null = null;
  private preferredCaptainEnglish: string | null = null;
  /** 正在發聲的語句（用來通知混音器壓低其他聲音） */
  private readonly sounding = new Set<SpeechSynthesisUtterance>();
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private speaking = false;
  /** 遊戲暫停中：不朗讀新訊息 */
  private paused = false;
  /** 開始朗讀塔台訊息時呼叫（播放無線電雜訊音、壓低音樂） */
  public onTowerSpeak: (() => void) | null = null;
  /** 開始／結束發聲時呼叫（混音器據此壓低引擎、環境與音樂） */
  public onSpeakingChange: ((speaking: boolean) => void) | null = null;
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

  /** 指定聲音（null＝自動）；名稱在本機找不到時退回自動選擇 */
  public setPreferredVoices(guide: string | null, tower: string | null, captain: string | null = null, captainEnglish: string | null = null): void {
    if (
      guide === this.preferredGuide &&
      tower === this.preferredTower &&
      captain === this.preferredCaptain &&
      captainEnglish === this.preferredCaptainEnglish
    ) {
      return;
    }
    this.preferredGuide = guide;
    this.preferredTower = tower;
    this.preferredCaptain = captain;
    this.preferredCaptainEnglish = captainEnglish;
    this.pickVoices();
  }

  /** 可選用的聲音（已排序，第一個為自動選擇的優先結果） */
  public getVoiceOptions(lang: SpeechLang = 'zh'): VoiceInfo[] {
    const voices = this.listVoices().map(toInfo);
    return lang === 'en' ? rankEnglishVoices(voices) : rankChineseVoices(voices);
  }

  /** 正在發聲（任何頻道） */
  public get isSpeaking(): boolean {
    return this.speaking;
  }

  /** 目前能否朗讀指定語言；不能時只顯示字幕 */
  public canSpeak(lang: SpeechLang): boolean {
    const v = lang === 'en' ? this.captainEnglishVoice : this.voice;
    return !!this.synth && this.enabled && !!v && this.volume > 0.001;
  }

  private voiceFor(channel: GuidanceChannel, lang: SpeechLang): SpeechSynthesisVoice | null {
    if (lang === 'en') return this.captainEnglishVoice;
    if (channel === 'cabin') return this.captainVoice ?? this.voice;
    return (channel === 'tower' || channel === 'traffic') && this.towerVoice ? this.towerVoice : this.voice;
  }

  /** 試聽：以指定頻道的聲音與聲線朗讀一句（會中斷目前朗讀；不受「語音朗讀」開關限制） */
  public preview(channel: GuidanceChannel, text: string, lang: SpeechLang = 'zh'): void {
    const synth = this.synth;
    const v = this.voiceFor(channel, lang);
    if (!synth || !v) return;
    this.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = v;
    u.lang = v.lang;
    const cv = CHANNEL_VOICE[channel];
    u.rate = cv.rate * this.rateScale;
    u.pitch = cv.pitch;
    u.volume = Math.max(this.volume, 0.5);
    this.trackSounding(u, text);
    try {
      synth.speak(u);
    } catch (err) {
      console.warn('[語音] 試聽失敗', err);
    }
  }

  public get status(): SpeechOutputStatus {
    return { supported: !!this.synth, voiceName: this.voice?.name ?? null };
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.cancel();
  }

  /** 音量 0..1（由 audioMath.speechSynthesisVolume 換算；靜音時為 0） */
  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  /** 語速倍率（0.7～1.5） */
  public setRate(scale: number): void {
    this.rateScale = Math.max(0.7, Math.min(1.5, scale));
  }

  /** 遊戲暫停：停止目前與排隊中的朗讀；恢復後不補念 */
  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.cancel();
  }

  public speak(message: GuidanceMessage, interrupt: boolean): void {
    const synth = this.synth;
    const v = this.voiceFor(message.channel, message.lang);
    if (!synth || !this.enabled || this.paused || !v || this.volume <= 0.001) return;
    const text = message.speech.trim();
    if (!text) return;
    if (interrupt) this.cancel();

    const u = new SpeechSynthesisUtterance(text);
    u.voice = v;
    u.lang = v.lang;
    const cv = CHANNEL_VOICE[message.channel];
    u.rate = cv.rate * this.rateScale;
    u.pitch = cv.pitch;
    u.volume = this.volume;
    const queuedAt = performance.now();
    this.trackSounding(u, text, () => {
      // 等太久的過時訊息直接跳過（無線電通話除外：許可與複誦要成對播完）
      if (performance.now() - queuedAt > STALE_SEC * 1000 && message.channel !== 'tower' && message.channel !== 'pilot') {
        this.cancel();
        return false;
      }
      if (message.channel === 'tower' || message.channel === 'traffic') this.onTowerSpeak?.();
      return true;
    });
    try {
      synth.speak(u);
    } catch (err) {
      console.warn('[語音] 朗讀失敗', err);
    }
  }

  /** 追蹤語句是否正在發聲；onStart 回傳 false 表示放棄這一句 */
  private trackSounding(u: SpeechSynthesisUtterance, text: string, onStart?: () => boolean): void {
    u.onstart = () => {
      if (onStart && !onStart()) return;
      this.sounding.add(u);
      this.armWatchdog(speechWatchdogSec(text, u.rate));
      this.refreshSpeaking();
    };
    const finish = () => {
      this.sounding.delete(u);
      this.refreshSpeaking();
    };
    u.onend = finish;
    u.onerror = finish;
  }

  private armWatchdog(seconds: number): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      this.sounding.clear();
      this.refreshSpeaking();
    }, seconds * 1000);
  }

  private refreshSpeaking(): void {
    const speaking = this.sounding.size > 0;
    if (!speaking && this.watchdog !== null) {
      clearTimeout(this.watchdog);
      this.watchdog = null;
    }
    if (speaking === this.speaking) return;
    this.speaking = speaking;
    this.onSpeakingChange?.(speaking);
  }

  public cancel(): void {
    this.sounding.clear();
    this.refreshSpeaking();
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

  private listVoices(): SpeechSynthesisVoice[] {
    if (!this.synth) return [];
    try {
      return this.synth.getVoices();
    } catch {
      return [];
    }
  }

  private pickVoices(): void {
    if (!this.synth) return;
    const voices = this.listVoices();
    const infos = voices.map(toInfo);
    const chinese = rankChineseVoices(infos);
    const picked = resolveVoices(chinese, this.preferredGuide, this.preferredTower);
    const captain = resolveCaptainVoices(chinese, rankEnglishVoices(infos), picked, this.preferredCaptain, this.preferredCaptainEnglish);
    const byName = (n: string | null) => voices.find((v) => v.name === n) ?? null;
    this.voice = byName(picked.guide);
    this.towerVoice = byName(picked.tower) ?? this.voice;
    this.captainVoice = byName(captain.zh) ?? this.voice;
    this.captainEnglishVoice = byName(captain.en);
    this.onStatusChange?.(this.status);
  }
}

const toInfo = (v: SpeechSynthesisVoice): VoiceInfo => ({
  name: v.name,
  lang: v.lang,
  localService: v.localService,
  voiceURI: v.voiceURI,
});

/**
 * 決定指引與塔台聲音（純函式，可測試）。
 * - 指定的名稱存在於清單時採用，否則自動取排序第一名。
 * - 塔台自動時，取與指引同語系的另一個自然聲音（讓塔台聽起來是另一個人）；沒有就共用指引聲音，靠音高區分。
 *   機械感重的聲音不自動選用：塔台指示含航向與高度數字，聽得清楚比聽起來不同人重要。
 *   自動選出的指引聲音在台灣多為女聲，有已知的台灣男聲時塔台優先採用，較容易分辨。
 */
export function resolveVoices(
  ranked: readonly VoiceInfo[],
  preferredGuide: string | null,
  preferredTower: string | null
): { guide: string | null; tower: string | null } {
  const has = (n: string | null) => n !== null && ranked.some((v) => v.name === n);
  const guideInfo = (has(preferredGuide) ? ranked.find((v) => v.name === preferredGuide) : ranked[0]) ?? null;
  const guide = guideInfo?.name ?? null;
  if (has(preferredTower)) return { guide, tower: preferredTower };
  const others = ranked.filter((v) => v.name !== guide && v.lang === guideInfo?.lang && !isRoboticVoice(v));
  const other = others.find((v) => MALE_VOICE_NAME.test(v.name)) ?? others[0];
  return { guide, tower: other?.name ?? guide };
}

export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
  /** 瀏覽器提供的識別字；Safari 為系統識別字，Chrome 多與名稱相同（需驗證） */
  voiceURI?: string;
}

/** macOS 內建的 Eloquence 聲音名稱（Readium Speech 列為「極低品質」） */
const ELOQUENCE_NAME = /^(eddy|flo|grandma|grandpa|jacques|reed|rocko|sandy|shelley)(?![a-z])/i;

/**
 * 是否為機械感重、數字不易聽清楚的聲音（純函式，可測試）。
 * 名單依 Readium Speech 的 veryLowQuality 清單：Apple Eloquence 與 ChromeOS 的 eSpeak。
 */
export function isRoboticVoice(v: Pick<VoiceInfo, 'name' | 'voiceURI'>): boolean {
  return ELOQUENCE_NAME.test(v.name) || /eloquence|espeak/i.test(`${v.name} ${v.voiceURI ?? ''}`);
}

/** 已知的台灣男聲（Edge 的 YunJhe、Windows 的 Zhiwei；依 Readium Speech 清單） */
const MALE_VOICE_NAME = /yun-?jhe|zhiwei/i;

/** 名稱標示為較高音質的版本（macOS 的 Enhanced／Premium、Edge 的 Natural；中文標示需驗證） */
const HIGH_QUALITY_NAME = /enhanced|premium|natural|優化|增強|高音質/i;

/**
 * 中文聲音排序（純函式，可測試）：台灣 > 香港 > 其他中文；同地區內本機聲音優先，再比音質標示。
 * 機械感重的聲音排在同地區其他聲音之後，但仍優先於其他地區的聲音（口音與用詞較一致）。
 */
export function rankChineseVoices(voices: readonly VoiceInfo[]): VoiceInfo[] {
  const score = (v: VoiceInfo): number => {
    const lang = v.lang.toLowerCase().replace('_', '-');
    let s = -1;
    if (lang === 'zh-tw' || lang === 'cmn-hant-tw' || lang === 'zh-hant-tw') s = 30;
    else if (lang === 'zh-hk' || lang === 'yue-hant-hk') s = 15;
    else if (lang.startsWith('zh') || lang.startsWith('cmn')) s = 10;
    if (s < 0) return s;
    if (isRoboticVoice(v)) return s - 1;
    if (v.localService) s += 3;
    if (HIGH_QUALITY_NAME.test(v.name)) s += 1;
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

// ---------------------------------------------------------------------------
// 機長廣播的英文聲音
// ---------------------------------------------------------------------------

/** macOS 的趣味聲音與舊式合成音（鐘聲、氣泡、耳語等），不適合廣播，也不列入選單；名單依 Readium Speech */
const NOVELTY_VOICE_NAME =
  /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph)(?![a-z])/i;

/** 已知的英文男聲與女聲（Edge、Chrome、macOS、Windows；依 Readium Speech 清單） */
const ENGLISH_MALE_NAME =
  /\b(andrew|brian|guy|eric|steffan|christopher|roger|ryan|thomas|william|connor|luke|male|evan|nathan|tom|alex|aaron|jamie|oliver|daniel|arthur|lee|gordon|david|mark|george|richard|sean)(multilingual)?\b/i;
const ENGLISH_FEMALE_NAME =
  /\b(emma|ava|jenny|aria|michelle|sonia|libby|natasha|hayley|emily|leah|female|google us english|zoe|allison|nicky|samantha|joelle|kate|stephanie|serena|martha|matilda|karen|catherine|moira|tessa|fiona|zira|hazel|susan)(multilingual)?\b/i;

/** 是否為男聲：中文只列出少數已知男聲，其餘台灣中文聲音多為女聲；英文不在名單內時為 null（不明） */
export function isMaleVoice(v: Pick<VoiceInfo, 'name' | 'lang'>): boolean | null {
  if (!/^en/i.test(v.lang)) return MALE_VOICE_NAME.test(v.name);
  return ENGLISH_MALE_NAME.test(v.name) ? true : ENGLISH_FEMALE_NAME.test(v.name) ? false : null;
}

/** 英文聲音排序（純函式，可測試）：美式與英式優先、已知的自然聲音優先，其次音質標示與本機聲音 */
export function rankEnglishVoices(voices: readonly VoiceInfo[]): VoiceInfo[] {
  const score = (v: VoiceInfo): number => {
    const lang = v.lang.toLowerCase().replace('_', '-');
    if (!lang.startsWith('en') || NOVELTY_VOICE_NAME.test(v.name)) return -1;
    if (isRoboticVoice(v)) return 0;
    let s = lang.startsWith('en-us') ? 10 : lang.startsWith('en-gb') ? 9 : 5;
    if (isMaleVoice(v) !== null) s += 6;
    if (HIGH_QUALITY_NAME.test(v.name)) s += 3;
    if (v.localService) s += 2;
    return s;
  };
  return voices
    .map((v) => ({ v, s: score(v) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.v);
}

/**
 * 決定機長廣播的中文與英文聲音（純函式，可測試）。
 * - 中文：優先用指引、塔台以外的第三個同語系自然聲音；沒有就與指引共用（指引聲音也代表本機駕駛）。
 * - 英文：與中文同性別的聲音優先，讓兩種語言聽起來是同一位機長；機械音不自動選用。
 */
export function resolveCaptainVoices(
  chinese: readonly VoiceInfo[],
  english: readonly VoiceInfo[],
  taken: { guide: string | null; tower: string | null },
  preferredChinese: string | null,
  preferredEnglish: string | null,
): { zh: string | null; en: string | null } {
  const guide = chinese.find((v) => v.name === taken.guide) ?? null;
  const zh =
    chinese.find((v) => v.name === preferredChinese) ??
    chinese.find((v) => v.name !== taken.guide && v.name !== taken.tower && v.lang === guide?.lang && !isRoboticVoice(v)) ??
    guide;
  const natural = english.filter((v) => !isRoboticVoice(v));
  const male = zh ? isMaleVoice(zh) : null;
  const en = english.find((v) => v.name === preferredEnglish) ?? natural.find((v) => isMaleVoice(v) === male) ?? natural[0] ?? null;
  return { zh: zh?.name ?? null, en: en?.name ?? null };
}
