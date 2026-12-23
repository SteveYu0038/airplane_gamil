// 音訊系統的純計算（不依賴瀏覽器，可單元測試）：音軌定義、音量、引擎分層混音、各類音效強度。
// 數值為遊戲聽感調校值，不是實機量測值。

/** 7 個音軌（bus）；master 為總音量，其餘各自乘上總音量 */
export type AudioBus = 'master' | 'engine' | 'environment' | 'warning' | 'ui' | 'music' | 'radio';

export const AUDIO_BUSES: readonly AudioBus[] = ['master', 'engine', 'environment', 'warning', 'ui', 'music', 'radio'];

export const AUDIO_BUS_LABELS: Readonly<Record<AudioBus, string>> = {
  master: '總音量',
  engine: '引擎',
  environment: '機體與環境',
  warning: '座艙警示',
  ui: '介面',
  music: '背景音樂',
  radio: '語音與無線電',
};

export type AudioVolumes = Record<AudioBus, number>;

/** 預設音量（0..1）；背景音樂依計劃在飛行中保持極低音量 */
export const DEFAULT_AUDIO_VOLUMES: Readonly<AudioVolumes> = Object.freeze({
  master: 0.8,
  engine: 0.8,
  environment: 0.7,
  warning: 0.8,
  ui: 0.6,
  music: 0.25,
  radio: 0.8,
});

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 分貝轉線性增益 */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * 各音軌的固定混音增益（dB），與玩家滑桿相乘。
 * 目的是讓預設音量下「人聲 > 警示 > 音樂與引擎 > 風切」；調整混音改這裡，不改玩家已保存的音量。
 */
export const BUS_TRIM_DB: Readonly<Record<AudioBus, number>> = Object.freeze({
  master: 0,
  engine: 0,
  environment: 0,
  warning: 6,
  ui: 0,
  music: 4,
  radio: 3,
});

/** 有人聲時其他聲音的壓低量（dB） */
export const SPEECH_DUCK_DB = Object.freeze({ world: -8, music: -9 });
/** 壓低與恢復的時間常數（秒）：開口前快速讓出空間，說完後慢慢恢復，避免忽大忽小 */
export const SPEECH_DUCK_ATTACK = 0.08;
export const SPEECH_DUCK_RELEASE = 0.55;

/**
 * 瀏覽器語音（Web Speech）的音量 0..1。
 * 語音直接由作業系統播放，不經過混音器，最大只能到 1；因此預設滑桿位置就給滿，
 * 往下拉才變小聲（預設 0.8 × 0.8 × 1.6 ≈ 1）。
 */
export function speechSynthesisVolume(volumes: Pick<AudioVolumes, 'master' | 'radio'>, muted: boolean): number {
  if (muted) return 0;
  return clamp01(clamp01(volumes.master) * clamp01(volumes.radio) * 1.6);
}

/** 讀取保存的音量：數字夾在 0..1，非數字回到預設值 */
export function parseVolumes(raw: unknown): AudioVolumes {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_AUDIO_VOLUMES };
  for (const bus of AUDIO_BUSES) {
    const v = src[bus];
    if (typeof v === 'number' && Number.isFinite(v)) out[bus] = clamp01(v);
  }
  return out;
}

/** 音軌增益節點的值：總音軌在靜音時為 0；其他音軌回傳自身音量（與總音量相乘由節點串接完成） */
export function busGain(volumes: AudioVolumes, bus: AudioBus, muted: boolean): number {
  if (bus === 'master') return muted ? 0 : clamp01(volumes.master);
  return clamp01(volumes[bus]) * dbToGain(BUS_TRIM_DB[bus]);
}

/** 平滑步階（0..1），兩端斜率為 0，用於淡入淡出避免斷點 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export interface EngineLayerMix {
  /** 慢車低頻嗡聲 */
  idle: number;
  /** 中推力寬頻氣流聲 */
  mid: number;
  /** 起飛推力低頻轟鳴 */
  takeoff: number;
  /** 風扇高頻嘶叫 */
  whine: number;
  /** 轟鳴層低通截止頻率（Hz） */
  roarCutoffHz: number;
  /** 風扇音調基頻（Hz） */
  fanHz: number;
  /** 慢車嗡聲基頻（Hz） */
  humHz: number;
}

/**
 * 依引擎輸出（0 慢車 .. 1 起飛推力）計算各層音量。
 * idle／mid／takeoff 三層以等功率交叉淡化：任何推力下三層平方和為 1，連續變化、無斷點。
 */
export function engineLayerMix(n1Ratio: number): EngineLayerMix {
  const x = clamp01(n1Ratio);
  // 以 x 映射到 0..π/2 的兩段等功率淡化：0..0.5 慢車→中推力，0.5..1 中推力→起飛
  let idle = 0;
  let mid = 0;
  let takeoff = 0;
  if (x <= 0.5) {
    const a = (x / 0.5) * (Math.PI / 2);
    idle = Math.cos(a);
    mid = Math.sin(a);
  } else {
    const a = ((x - 0.5) / 0.5) * (Math.PI / 2);
    mid = Math.cos(a);
    takeoff = Math.sin(a);
  }
  return {
    idle,
    mid,
    takeoff,
    // 風扇嘶叫在中低推力最明顯，高推力時被轟鳴蓋過但不消失
    whine: 0.35 + 0.45 * smoothstep(0, 0.45, x) - 0.35 * smoothstep(0.6, 1, x),
    // 截止頻率壓在 900 Hz 以下，避開人聲子音的 1～4 kHz，長時間聽也不刺耳
    roarCutoffHz: 200 + 700 * x,
    fanHz: 340 + 760 * x,
    humHz: 58 + 70 * x,
  };
}

/**
 * 引擎層整體響度（慢車也聽得到，起飛推力最大）。
 * 慢車到起飛推力只差約 7 dB：推力變化主要靠音色分辨，不靠音量壓過其他聲音。
 */
export function engineLoudness(n1Ratio: number): number {
  return 0.45 + 0.55 * clamp01(n1Ratio);
}

/** 接地強度 0..1：依下沉率（ft/min，正值）；任何接地至少有輕微聲響 */
export function touchdownIntensity(sinkRateFpm: number): number {
  const s = Math.max(0, sinkRateFpm);
  return 0.15 + 0.85 * smoothstep(60, 700, s);
}

/** 風切聲音量：依指示空速（kt），約 250 kt 達最大；進場速度時已降到約三成 */
export function windGain(airspeedKnots: number): number {
  const r = clamp01(Math.max(0, airspeedKnots) / 250);
  return r * r;
}

/** 風切聲帶通中心頻率（Hz）：最高約 900 Hz，留出人聲清晰度所在的頻段 */
export function windCenterHz(airspeedKnots: number): number {
  return 260 + 2 * Math.min(320, Math.max(0, airspeedKnots));
}

/** 跑道滾行聲：只在輪上有重量時出聲，約 40 m/s 達最大 */
export function rollingGain(groundSpeedMs: number, onGround: boolean): number {
  if (!onGround) return 0;
  return Math.sqrt(clamp01(Math.max(0, groundSpeedMs) / 40));
}

/** 跑道接縫的「咚咚」頻率（Hz），隨地速增加；接縫間距為遊戲設定值 */
export function runwaySeamHz(groundSpeedMs: number): number {
  const seamSpacingM = 6;
  return Math.max(0.5, Math.max(0, groundSpeedMs) / seamSpacingM);
}

/** 座艙隔音：座艙視角時引擎與機外聲音的低通截止頻率 */
export function cabinCutoffHz(isCockpit: boolean): number {
  return isCockpit ? 950 : 18000;
}

/** 座艙隔音的整體衰減：座艙離引擎較近，只有低通會比外部視角更大聲，需再壓低 */
export function cabinGain(isCockpit: boolean): number {
  return isCockpit ? dbToGain(-5) : 1;
}

/** 背景音樂壓低比例：引擎越大聲，音樂略小聲（1 = 不壓低）；有人聲時的壓低由混音器處理 */
export function musicDuck(n1Ratio: number): number {
  return 1 - 0.3 * smoothstep(0.5, 1, n1Ratio);
}

/** MIDI 音高轉頻率（A4 = 69 = 440 Hz） */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** 背景音樂和弦進行（MIDI 音高），程式生成、無外部素材 */
export const MUSIC_CHORDS: readonly (readonly number[])[] = [
  [48, 55, 64, 71], // Cmaj7
  [45, 52, 60, 67], // Am7
  [41, 48, 57, 64], // Fmaj7
  [43, 50, 59, 62], // G（加 D）
];

/** 環境音區域（資料由 world_layout 的 sound_zones 提供，遊戲端唯讀） */
export interface SoundZone {
  id: string;
  type: string;
  x: number;
  z: number;
  radius_m: number;
}

/**
 * 依飛機水平位置與離地高度，計算各類環境音的權重（0..1）。
 * 區域邊緣 30% 範圍內淡出；離地越高越小聲，約 600 m 以上聽不到。
 */
export function ambientZoneWeights(
  zones: readonly SoundZone[],
  x: number,
  z: number,
  aglMeters: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  const altitudeFade = 1 - smoothstep(60, 600, aglMeters);
  if (altitudeFade <= 0) return out;
  for (const zone of zones) {
    if (!(zone.radius_m > 0)) continue;
    const d = Math.hypot(x - zone.x, z - zone.z);
    const w = (1 - smoothstep(zone.radius_m * 0.7, zone.radius_m, d)) * altitudeFade;
    if (w > (out[zone.type] ?? 0)) out[zone.type] = w;
  }
  return out;
}
