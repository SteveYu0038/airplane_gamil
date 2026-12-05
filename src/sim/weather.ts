import type { TurbulenceLevel, WeatherSettings } from './wind';

// 天候系統（純邏輯、可重現）：天候型態、型態間平滑過渡、動態天候演變、跑道濕滑度與閃電。
//
// 模型要點：
// - 每種天候型態以一組連續參數描述（雲量、層雲雲底／雲頂、能見度、降水、閃電、附加風、跑道濕度）。
//   型態切換時各參數在過渡時間內內插（能見度以對數內插，避免霧氣突然消散）。
// - 層雲（stratus layer）以「雲底～雲頂」的水平雲層表示，濃霧即雲底貼地的層雲：
//   相機在雲層下方看到灰色雲底、降雨與陰暗天空；在雲層中能見度約 60 m；穿出雲頂後陽光普照。
// - 能見度與指數霧密度換算採 Koschmieder 定律：對比門檻 2% 時 β = 3.912 / V。
//   three.js 的 FogExp2 霧化因子為 1 − exp(−(ρd)²)，令剩餘對比 exp(−(ρV)²) = 0.02，得 ρ = √3.912 / V ≈ 1.978 / V。
// - 動態天候：依型態轉移表隨機演變（以種子亂數產生，可重現），每種型態維持 2.5～5.5 分鐘，
//   過渡約 75 秒；時間尺度為遊戲壓縮值，真實天氣演變通常以小時計（需驗證）。
// - 跑道濕度：降雨時逐漸變濕、雨停後緩慢變乾，供物理計算濕跑道煞車摩擦。
// 各型態的數值為遊戲設定（依一般航空氣象定義取近似值，需驗證）。

export type WeatherPreset = 'clear' | 'cloudy' | 'overcast' | 'rain' | 'thunderstorm' | 'fog';
/** 天候模式：dynamic = 自動演變；其餘為固定型態 */
export type WeatherMode = 'dynamic' | WeatherPreset;

export const WEATHER_PRESETS: readonly WeatherPreset[] = ['clear', 'cloudy', 'overcast', 'rain', 'thunderstorm', 'fog'];
export const WEATHER_MODES: readonly WeatherMode[] = ['dynamic', ...WEATHER_PRESETS];

export const WEATHER_LABELS: Readonly<Record<WeatherMode, string>> = {
  dynamic: '動態變化',
  clear: '晴朗',
  cloudy: '多雲',
  overcast: '陰天',
  rain: '降雨',
  thunderstorm: '雷雨',
  fog: '濃霧',
};

export interface WeatherCondition {
  /** 低空積雲雲量（0..1） */
  cumulusCover: number;
  /** 高層雲雲量（0..1） */
  highCover: number;
  /** 層雲雲量（0 無、1 密蔽） */
  layerCover: number;
  /** 層雲雲底與雲頂高度（m，海拔） */
  layerBaseM: number;
  layerTopM: number;
  /** 雲層下方（地面）能見度（m） */
  visibilityM: number;
  /** 降水強度（0..1，1 = 大雨） */
  precipitation: number;
  /** 閃電頻率（0..1，1 ≈ 平均每 8 秒一次） */
  lightning: number;
  /** 附加平均風（kt，疊加在玩家設定的風速上） */
  windAddKt: number;
  /** 陣風增量下限（kt） */
  gustKt: number;
  /** 亂流等級下限 */
  turbulence: TurbulenceLevel;
}

/** 晴空能見度（m）：與白天調色盤原本的霧密度相當，也作為雲層上方的能見度 */
export const CLEAR_VISIBILITY_M = 60000;
/** 雲中能見度（m）【遊戲設定】 */
export const IN_CLOUD_VISIBILITY_M = 60;

export const PRESET_CONDITIONS: Readonly<Record<WeatherPreset, Readonly<WeatherCondition>>> = {
  clear: {
    cumulusCover: 0.15, highCover: 0.3, layerCover: 0, layerBaseM: 900, layerTopM: 1300,
    visibilityM: CLEAR_VISIBILITY_M, precipitation: 0, lightning: 0, windAddKt: 0, gustKt: 0, turbulence: 'none',
  },
  cloudy: {
    cumulusCover: 0.75, highCover: 0.65, layerCover: 0, layerBaseM: 900, layerTopM: 1300,
    visibilityM: 35000, precipitation: 0, lightning: 0, windAddKt: 3, gustKt: 0, turbulence: 'light',
  },
  overcast: {
    cumulusCover: 0.35, highCover: 0, layerCover: 1, layerBaseM: 750, layerTopM: 1250,
    visibilityM: 12000, precipitation: 0, lightning: 0, windAddKt: 5, gustKt: 5, turbulence: 'light',
  },
  rain: {
    cumulusCover: 0.45, highCover: 0, layerCover: 1, layerBaseM: 500, layerTopM: 1400,
    visibilityM: 4000, precipitation: 0.6, lightning: 0, windAddKt: 8, gustKt: 10, turbulence: 'light',
  },
  thunderstorm: {
    cumulusCover: 0.85, highCover: 0, layerCover: 1, layerBaseM: 450, layerTopM: 2000,
    visibilityM: 2500, precipitation: 1, lightning: 1, windAddKt: 12, gustKt: 18, turbulence: 'moderate',
  },
  // 依 WMO 定義，霧為能見度低於 1,000 m；此處以貼地的層雲（雲頂約 150 m）表示輻射霧
  fog: {
    cumulusCover: 0, highCover: 0.2, layerCover: 1, layerBaseM: -60, layerTopM: 150,
    visibilityM: 500, precipitation: 0, lightning: 0, windAddKt: 0, gustKt: 0, turbulence: 'none',
  },
};

/** 動態天候的型態轉移權重（遊戲設定：以常見演變順序為主，需驗證） */
export const WEATHER_TRANSITIONS: Readonly<Record<WeatherPreset, Readonly<Partial<Record<WeatherPreset, number>>>>> = {
  clear: { cloudy: 0.7, overcast: 0.2, fog: 0.1 },
  cloudy: { clear: 0.4, overcast: 0.45, rain: 0.15 },
  overcast: { cloudy: 0.35, rain: 0.45, fog: 0.2 },
  rain: { overcast: 0.5, thunderstorm: 0.3, cloudy: 0.2 },
  thunderstorm: { rain: 0.75, overcast: 0.25 },
  fog: { overcast: 0.5, cloudy: 0.5 },
};

const TURB_ORDER: readonly TurbulenceLevel[] = ['none', 'light', 'moderate'];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 平滑階梯（0..1） */
export function smooth01(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/** 兩種天候條件內插（能見度以對數內插；亂流等級取較接近的一方） */
export function blendConditions(a: WeatherCondition, b: WeatherCondition, t: number, out: WeatherCondition): WeatherCondition {
  const k = clamp01(t);
  out.cumulusCover = lerp(a.cumulusCover, b.cumulusCover, k);
  out.highCover = lerp(a.highCover, b.highCover, k);
  out.layerCover = lerp(a.layerCover, b.layerCover, k);
  out.layerBaseM = lerp(a.layerBaseM, b.layerBaseM, k);
  out.layerTopM = lerp(a.layerTopM, b.layerTopM, k);
  out.visibilityM = k <= 0 ? a.visibilityM : k >= 1 ? b.visibilityM : Math.exp(lerp(Math.log(a.visibilityM), Math.log(b.visibilityM), k));
  out.precipitation = lerp(a.precipitation, b.precipitation, k);
  out.lightning = lerp(a.lightning, b.lightning, k);
  out.windAddKt = lerp(a.windAddKt, b.windAddKt, k);
  out.gustKt = lerp(a.gustKt, b.gustKt, k);
  out.turbulence = k < 0.5 ? a.turbulence : b.turbulence;
  return out;
}

/** 能見度（m）→ FogExp2 霧密度（Koschmieder 2% 對比門檻） */
export function fogDensityForVisibility(visibilityM: number): number {
  return Math.sqrt(3.912) / Math.max(1, visibilityM);
}

/** FogExp2 霧密度 → 能見度（m） */
export function visibilityForFogDensity(density: number): number {
  return Math.sqrt(3.912) / Math.max(1e-9, density);
}

export interface LayerPosition {
  /** 相機位於雲層下方的程度（1 = 完全在雲底下方） */
  below: number;
  /** 相機在雲中的程度（0..1，已乘上雲量） */
  inCloud: number;
  /** 相機位於雲層上方的程度 */
  above: number;
}

/** 雲底、雲頂上下的過渡厚度（m） */
const LAYER_EDGE_M = 40;

/** 依相機高度判斷與層雲的相對位置 */
export function layerPosition(c: WeatherCondition, altitudeM: number): LayerPosition {
  const cover = clamp01(c.layerCover);
  const below = 1 - smooth01((altitudeM - c.layerBaseM + LAYER_EDGE_M) / (2 * LAYER_EDGE_M));
  const above = smooth01((altitudeM - c.layerTopM + LAYER_EDGE_M) / (2 * LAYER_EDGE_M));
  const inside = clamp01(1 - below - above);
  return { below, inCloud: inside * cover, above };
}

/** 相機所在高度的能見度（m）：雲下為地面能見度、雲中約 60 m、雲上為晴空能見度 */
export function visibilityAt(c: WeatherCondition, altitudeM: number): number {
  const p = layerPosition(c, altitudeM);
  const cover = clamp01(c.layerCover);
  // 雲層稀疏時，雲中與雲上沿用雲下能見度
  const aboveVis = Math.exp(lerp(Math.log(c.visibilityM), Math.log(CLEAR_VISIBILITY_M), cover));
  const outside = Math.exp(lerp(Math.log(c.visibilityM), Math.log(aboveVis), p.above / Math.max(1e-6, p.above + p.below)));
  return Math.exp(lerp(Math.log(outside), Math.log(IN_CLOUD_VISIBILITY_M), p.inCloud));
}

/** 相機處的降雨量（只在雲底下方降雨） */
export function precipitationAt(c: WeatherCondition, altitudeM: number): number {
  return c.precipitation * layerPosition(c, altitudeM).below;
}

/** 雲層下方的天空遮蔽程度（0..1）：陰天、雨天天空變灰、陽光減弱 */
export function skyOvercast(c: WeatherCondition, altitudeM: number): number {
  const p = layerPosition(c, altitudeM);
  const fromLayer = clamp01(c.layerCover) * (1 - p.above);
  // 積雲雲量過半時天空才略微變灰（晴天維持原本外觀）
  return clamp01(Math.max(fromLayer, (c.cumulusCover - 0.5) * 0.3));
}

/**
 * 合成實際作用於物理的風：玩家設定為基準，天候型態提供附加平均風、陣風與亂流下限，
 * 動態模式另有緩慢的風向偏轉。
 */
export function effectiveWind(user: WeatherSettings, c: WeatherCondition, veerDeg: number, runwayWetness: number): WeatherSettings {
  const turb = TURB_ORDER[Math.max(TURB_ORDER.indexOf(user.turbulence), TURB_ORDER.indexOf(c.turbulence))];
  return {
    windFromDeg: (((user.windFromDeg + veerDeg) % 360) + 360) % 360,
    windSpeedKt: Math.min(45, Math.max(0, user.windSpeedKt + c.windAddKt)),
    gustKt: Math.max(user.gustKt, c.gustKt),
    turbulence: turb,
    runwayWetness: clamp01(runwayWetness),
  };
}

export function parseWeatherMode(raw: unknown, fallback: WeatherMode = 'clear'): WeatherMode {
  return typeof raw === 'string' && (WEATHER_MODES as readonly string[]).includes(raw) ? (raw as WeatherMode) : fallback;
}

// ---------------------------------------------------------------------------
// 天候導演：管理目前型態、過渡、動態演變、跑道濕度與閃電
// ---------------------------------------------------------------------------

export interface LightningStrike {
  /** 與觀察者的距離（m），用於雷聲延遲與音量 */
  distanceM: number;
  /** 閃光亮度（0..1） */
  intensity: number;
}

export interface WeatherUpdate {
  /** 本次更新期間是否切換了目標型態 */
  changed: { from: WeatherPreset; to: WeatherPreset } | null;
  strikes: LightningStrike[];
}

/** 型態維持時間範圍（s）【遊戲壓縮值】 */
export const DYNAMIC_DWELL_S: readonly [number, number] = [150, 330];
/** 動態演變的過渡時間（s） */
export const DYNAMIC_TRANSITION_S = 75;
/** 玩家手動切換型態的過渡時間（s） */
export const MANUAL_TRANSITION_S = 6;
/** 跑道變濕所需時間（大雨，s）與雨停後完全變乾所需時間（s）【遊戲設定】 */
const WETTING_S = 45;
const DRYING_S = 360;
/** 動態模式風向偏轉上限（度）與時間常數（s） */
const VEER_LIMIT_DEG = 25;
const VEER_TAU_S = 120;

export class WeatherDirector {
  private _mode: WeatherMode = 'clear';
  private from: WeatherPreset = 'clear';
  private to: WeatherPreset = 'clear';
  /** 過渡進度（0..1） */
  private progress = 1;
  private transitionS = MANUAL_TRANSITION_S;
  /** 距離下一次動態演變的時間（s） */
  private dwellLeft = 0;
  private rng: number;
  private _wetness = 0;
  private _veerDeg = 0;
  private veerTarget = 0;
  private veerTimer = 0;
  private lightningWait = 4;
  public readonly condition: WeatherCondition = { ...PRESET_CONDITIONS.clear };

  constructor(seed = 20261203) {
    this.rng = seed >>> 0;
    this.dwellLeft = this.nextDwell();
  }

  public get mode(): WeatherMode {
    return this._mode;
  }

  /** 目前（或正過渡前往）的型態 */
  public get preset(): WeatherPreset {
    return this.to;
  }

  /** 過渡前的型態 */
  public get previousPreset(): WeatherPreset {
    return this.from;
  }

  /** 過渡進度（0..1；1 表示已穩定） */
  public get transition(): number {
    return this.progress;
  }

  public get runwayWetness(): number {
    return this._wetness;
  }

  public get veerDeg(): number {
    return this._veerDeg;
  }

  /** mulberry32：回傳 [0, 1) 均勻亂數 */
  private rand(): number {
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let t = this.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private nextDwell(): number {
    return DYNAMIC_DWELL_S[0] + (DYNAMIC_DWELL_S[1] - DYNAMIC_DWELL_S[0]) * this.rand();
  }

  /** 依轉移表抽出下一個型態 */
  public pickNext(current: WeatherPreset): WeatherPreset {
    const table = WEATHER_TRANSITIONS[current];
    const entries = Object.entries(table) as Array<[WeatherPreset, number]>;
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = this.rand() * total;
    for (const [p, w] of entries) {
      r -= w;
      if (r <= 0) return p;
    }
    return entries[entries.length - 1][0];
  }

  /**
   * 設定天候模式。
   * @param immediate true 時不經過渡（遊戲啟動時）
   */
  public setMode(mode: WeatherMode, immediate = false): void {
    this._mode = mode;
    if (mode === 'dynamic') {
      // 由目前型態開始自動演變
      this.dwellLeft = this.nextDwell();
      if (immediate) this.snapTo(this.to);
      return;
    }
    this.veerTarget = 0;
    if (immediate) this.snapTo(mode);
    else this.beginTransition(mode, MANUAL_TRANSITION_S);
  }

  private snapTo(p: WeatherPreset): void {
    this.from = p;
    this.to = p;
    this.progress = 1;
    Object.assign(this.condition, PRESET_CONDITIONS[p]);
    this._wetness = PRESET_CONDITIONS[p].precipitation > 0 ? 1 : 0;
  }

  private beginTransition(p: WeatherPreset, seconds: number): void {
    if (p === this.to && this.progress >= 1) return;
    // 從目前畫面上的狀態（可能正在過渡中）開始，避免跳變：先把目前條件凍結成起點
    this.frozen = { ...this.condition };
    this.from = this.to;
    this.to = p;
    this.progress = 0;
    this.transitionS = seconds;
  }

  /** 過渡起點（目前條件的快照） */
  private frozen: WeatherCondition | null = null;

  /** 推進天候狀態 dt 秒 */
  public update(dt: number): WeatherUpdate {
    const result: WeatherUpdate = { changed: null, strikes: [] };
    if (!(dt > 0)) return result;

    // 動態演變
    if (this._mode === 'dynamic' && this.progress >= 1) {
      this.dwellLeft -= dt;
      if (this.dwellLeft <= 0) {
        const next = this.pickNext(this.to);
        const prev = this.to;
        this.beginTransition(next, DYNAMIC_TRANSITION_S);
        this.dwellLeft = this.nextDwell();
        result.changed = { from: prev, to: next };
      }
    }

    // 過渡
    if (this.progress < 1) {
      this.progress = Math.min(1, this.progress + dt / Math.max(0.01, this.transitionS));
      const start = this.frozen ?? PRESET_CONDITIONS[this.from];
      if (this.progress >= 1) {
        Object.assign(this.condition, PRESET_CONDITIONS[this.to]);
        this.frozen = null;
      } else {
        blendConditions(start, PRESET_CONDITIONS[this.to], smooth01(this.progress), this.condition);
      }
    }

    // 跑道濕度：降雨時變濕，雨停後緩慢變乾
    const rain = this.condition.precipitation;
    if (rain > 0.05) this._wetness = Math.min(1, this._wetness + (dt / WETTING_S) * Math.min(1, rain * 1.5));
    else this._wetness = Math.max(0, this._wetness - dt / DRYING_S);

    // 動態模式的風向偏轉（隨機目標＋一階延遲）
    if (this._mode === 'dynamic') {
      this.veerTimer -= dt;
      if (this.veerTimer <= 0) {
        this.veerTarget = (this.rand() * 2 - 1) * VEER_LIMIT_DEG;
        this.veerTimer = 60 + this.rand() * 90;
      }
    }
    this._veerDeg += (this.veerTarget - this._veerDeg) * (1 - Math.exp(-dt / VEER_TAU_S));

    // 閃電（卜瓦松過程，平均間隔 8 秒 ÷ 強度）
    const lightning = this.condition.lightning;
    if (lightning > 0.05) {
      this.lightningWait -= dt;
      while (this.lightningWait <= 0) {
        const distanceM = 1200 + this.rand() * 10000;
        result.strikes.push({ distanceM, intensity: Math.min(1, (0.35 + 0.65 * this.rand()) * (3000 / distanceM) ** 0.5) });
        this.lightningWait += (-Math.log(Math.max(1e-6, this.rand())) * 8) / lightning;
      }
    } else {
      this.lightningWait = 4;
    }
    return result;
  }
}

export interface WeatherStatus {
  mode: WeatherMode;
  preset: WeatherPreset;
  /** 過渡中時為前一型態 */
  previous: WeatherPreset;
  /** 過渡進度（0..1） */
  transition: number;
  /** 相機處能見度（m） */
  visibilityM: number;
  /** 層雲雲底（ft，海拔；無層雲時為 null） */
  ceilingFt: number | null;
  /** 跑道濕度（0..1） */
  runwayWetness: number;
  /** 降水強度（0..1） */
  precipitation: number;
}

/** 能見度的繁中念法（例：「4 公里」、「500 公尺」、「10 公里以上」） */
export function formatVisibility(visibilityM: number): string {
  if (visibilityM >= 10000) return '10 公里以上';
  if (visibilityM >= 1000) {
    const km = Math.round(visibilityM / 500) / 2;
    return `${Number.isInteger(km) ? km.toFixed(0) : km.toFixed(1)} 公里`;
  }
  return `${Math.max(50, Math.round(visibilityM / 50) * 50)} 公尺`;
}

/** 由天候條件計算雲幕高度（ft，取整到百呎）；層雲稀疏或貼地（霧）時為 null */
export function ceilingFeet(c: WeatherCondition): number | null {
  if (c.layerCover < 0.6 || c.layerBaseM < 30) return null;
  return Math.round((c.layerBaseM * 3.28084) / 100) * 100;
}

/**
 * 一句繁中天候描述（供塔台／ATIS 朗讀，例：「降雨，能見度 4 公里，雲幕 1,600 呎，跑道濕滑」）。
 * 晴朗、能見度良好、無雲幕且跑道乾燥時回傳 null（只報風即可）。
 */
export function describeWeather(status: WeatherStatus): string | null {
  const parts: string[] = [];
  const label =
    status.transition < 1 && status.previous !== status.preset
      ? `${WEATHER_LABELS[status.previous]}轉${WEATHER_LABELS[status.preset]}`
      : WEATHER_LABELS[status.preset];
  const notable = status.preset !== 'clear' || status.transition < 1;
  if (notable) parts.push(label);
  if (status.visibilityM < 10000 || notable) parts.push(`能見度 ${formatVisibility(status.visibilityM)}`);
  if (status.ceilingFt !== null) parts.push(`雲幕 ${status.ceilingFt.toLocaleString('en-US')} 呎`);
  if (status.runwayWetness >= 0.3) parts.push('跑道濕滑');
  if (parts.length === 0) return null;
  return parts.join('，');
}
