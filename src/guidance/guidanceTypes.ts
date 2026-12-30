// 指引與語音互動系統的共用型別。
// 任務、教學、塔台等系統都以 GuidanceMessage 對玩家發出提示，由 GuidanceCenter 統一排程、顯示與朗讀。

/** 訊息頻道：決定字幕前綴、顏色與朗讀聲線 */
export type GuidanceChannel =
  /** 飛行指引（教官提示、下一步操作） */
  | 'guide'
  /** 塔台無線電 */
  | 'tower'
  /** 本機發話（玩家或副駕駛對航管說的話） */
  | 'pilot'
  /** 其他航機的無線電對話（背景氣氛） */
  | 'traffic'
  /** 自動報高（無線電高度） */
  | 'callout'
  /** 任務系統 */
  | 'mission'
  /** 機長對乘客的機上廣播（先中文、再英文） */
  | 'cabin';

/** 優先等級：數字越大越優先；高優先的朗讀可中斷低優先 */
export type GuidancePriority = 'info' | 'advice' | 'caution' | 'warning';

export const PRIORITY_RANK: Readonly<Record<GuidancePriority, number>> = {
  info: 0,
  advice: 1,
  caution: 2,
  warning: 3,
};

export const CHANNEL_LABELS: Readonly<Record<GuidanceChannel, string>> = {
  guide: '指引',
  tower: '塔台',
  pilot: '本機',
  traffic: '他機',
  callout: '報高',
  mission: '任務',
  cabin: '機長廣播',
};

/** 呼叫端送入的訊息 */
export interface GuidanceMessageInput {
  /** 字幕文字 */
  text: string;
  channel?: GuidanceChannel;
  priority?: GuidancePriority;
  /**
   * 朗讀文字（省略時朗讀 text；空字串 = 只顯示不朗讀）。
   * 例：字幕「按 G 收起落架」、朗讀「收起落架」。
   */
  speech?: string;
  /**
   * 去重鍵：同一鍵在 cooldownSec 內只發一次（例如「偏高」修正提示）。
   * 省略時不去重。
   */
  key?: string;
  /** 去重冷卻秒數（預設 12 秒） */
  cooldownSec?: number;
  /** 字幕顯示秒數（預設依字數估算，4～9 秒） */
  durationSec?: number;
  /** 操作按鍵提示（顯示在字幕旁，例如 'G'） */
  keyHint?: string;
  /** 字幕前綴（省略時用頻道名稱；無線電用來區分塔台、近場台、副駕駛等） */
  speaker?: string;
  /** 朗讀語言（預設中文；機長廣播的英文句子用英文聲音） */
  lang?: SpeechLang;
}

export type SpeechLang = 'zh' | 'en';

/** 設定面板可試聽的聲音 */
export type VoicePreviewChannel = 'guide' | 'tower' | 'cabin' | 'cabinEnglish';

/** 已排程的訊息 */
export interface GuidanceMessage extends Required<Omit<GuidanceMessageInput, 'key' | 'keyHint' | 'cooldownSec' | 'speaker'>> {
  id: number;
  key: string | null;
  keyHint: string | null;
  speaker: string | null;
  /** 發出時間（GuidanceCenter 時鐘，秒） */
  time: number;
}

/** 「下一步」提示：畫面固定顯示的目前建議操作（與一次性字幕分開） */
export interface NextStep {
  text: string;
  keyHint?: string;
}

/** 進場儀表：相對目標跑道的偏差（供畫面指示器） */
export interface ApproachIndicator {
  airportName: string;
  runway: string;
  /** 至跑道頭距離（公里） */
  distanceKm: number;
  /** 下滑道偏差（度，正值 = 偏高） */
  glideDevDeg: number;
  /** 航向道偏差（度，正值 = 飛機在中心線右側，應向左修正） */
  locDevDeg: number;
  /** 依 3° 下滑道此距離應有的高度（呎，相對跑道頭） */
  targetHeightFt: number;
}

/** 提供給畫面的指引快照 */
export interface GuidanceSnapshot {
  phase: string;
  phaseLabel: string;
  nextStep: NextStep | null;
  approach: ApproachIndicator | null;
  /** 目前顯示中的字幕（新到舊） */
  subtitles: readonly GuidanceMessage[];
  radio: RadioUiState;
}

/** 無線電選單與語音輸入狀態 */
export interface RadioUiState {
  /** 選單開啟中 */
  menuOpen: boolean;
  /** 目前可用的選單項目（數字鍵依序對應） */
  menu: readonly string[];
  /** 等待玩家複誦的選項；null = 無 */
  readback: { options: readonly string[]; secondsLeft: number } | null;
  /** 正在聆聽玩家說話 */
  listening: boolean;
  /** 語音辨識中間結果 */
  interim: string | null;
  /** 瀏覽器支援語音輸入 */
  voiceInputSupported: boolean;
  /** 玩家已在設定開啟語音輸入 */
  voiceInputEnabled: boolean;
}

/** 指引設定（存於玩家設定 settings.guidance） */
export interface GuidanceSettings {
  /** 顯示飛行指引提示（下一步、操作建議） */
  hints: boolean;
  /** 語音朗讀（指引、塔台、報高） */
  voice: boolean;
  /** 自動報高 */
  callouts: boolean;
  /** 朗讀本機與副駕駛的無線電發話 */
  pilotVoice: boolean;
  /** 其他航機的無線電對話（背景氣氛） */
  radioChatter: boolean;
  /** 語音輸入（按住 T 說話） */
  voiceInput: boolean;
  /** 語速倍率 0.7～1.5 */
  speechRate: number;
  /** 指引、報高與任務的聲音名稱（null＝自動，優先本機台灣中文聲音） */
  voiceName: string | null;
  /** 塔台聲音名稱（null＝自動，盡量與指引不同人） */
  towerVoiceName: string | null;
  /** 機長對乘客的中英文廣播 */
  captainPa: boolean;
  /** 機長廣播的中文與英文聲音名稱（null＝自動，盡量讓兩種語言聽起來是同一位機長） */
  captainVoiceName: string | null;
  captainEnglishVoiceName: string | null;
}

export const DEFAULT_GUIDANCE_SETTINGS: Readonly<GuidanceSettings> = Object.freeze({
  hints: true,
  voice: true,
  callouts: true,
  pilotVoice: true,
  radioChatter: true,
  voiceInput: false,
  speechRate: 1,
  voiceName: null,
  towerVoiceName: null,
  captainPa: true,
  captainVoiceName: null,
  captainEnglishVoiceName: null,
});

/** 聲音名稱：非空字串（上限 200 字）才採用，其餘為自動 */
function voiceNameOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' && v.length <= 200 ? v : null;
}

/** 將任意資料轉為合法的指引設定 */
export function parseGuidanceSettings(raw: unknown): GuidanceSettings {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_GUIDANCE_SETTINGS;
  const bool = (v: unknown, f: boolean) => (typeof v === 'boolean' ? v : f);
  const rate =
    typeof src.speechRate === 'number' && Number.isFinite(src.speechRate)
      ? Math.max(0.7, Math.min(1.5, src.speechRate))
      : d.speechRate;
  return {
    hints: bool(src.hints, d.hints),
    voice: bool(src.voice, d.voice),
    callouts: bool(src.callouts, d.callouts),
    pilotVoice: bool(src.pilotVoice, d.pilotVoice),
    radioChatter: bool(src.radioChatter, d.radioChatter),
    voiceInput: bool(src.voiceInput, d.voiceInput),
    speechRate: rate,
    voiceName: voiceNameOrNull(src.voiceName),
    towerVoiceName: voiceNameOrNull(src.towerVoiceName),
    captainPa: bool(src.captainPa, d.captainPa),
    captainVoiceName: voiceNameOrNull(src.captainVoiceName),
    captainEnglishVoiceName: voiceNameOrNull(src.captainEnglishVoiceName),
  };
}
