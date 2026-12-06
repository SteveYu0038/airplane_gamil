// 玩家設定的讀取、驗證與保存（存於瀏覽器 localStorage）。
// 讀取失敗、資料損毀或欄位不合法時，該欄位回到預設值，遊戲照常啟動。

import { DEFAULT_AUDIO_VOLUMES, parseVolumes, type AudioVolumes } from '../audio/audioMath';
import { CALM_WEATHER, parseWeather, type WeatherSettings } from '../sim/wind';
import { DEFAULT_GUIDANCE_SETTINGS, parseGuidanceSettings, type GuidanceSettings } from '../guidance/guidanceTypes';
import { parseWeatherMode, type WeatherMode } from '../sim/weather';

export type SettingsCameraMode = 'chase' | 'cockpit' | 'orbit';
export type SettingsTimeOfDay = 'day' | 'dusk' | 'night';
export type SettingsQuality = 'high' | 'medium' | 'low';
export type SettingsAircraftModel = 'a320neo' | 'a350_1000';

export interface GameSettings {
  aircraftModel: SettingsAircraftModel;
  cameraMode: SettingsCameraMode;
  timeOfDay: SettingsTimeOfDay;
  quality: SettingsQuality;
  mouseFlight: boolean;
  audioMuted: boolean;
  /** 開發用效能面板（F3 切換） */
  showPerf: boolean;
  /** 7 個音軌的音量（0..1） */
  volumes: AudioVolumes;
  /** 天氣：風向、風速、陣風、亂流 */
  weather: WeatherSettings;
  /** 天候型態（dynamic 為自動演變） */
  weatherMode: WeatherMode;
  /** 鏡頭震動（滾行、接地、抖振） */
  cameraShake: boolean;
  /** 飛行指引與語音互動 */
  guidance: GuidanceSettings;
}

export const SETTINGS_STORAGE_KEY = 'airplane-gamil.settings';
/** 資料格式版本；日後欄位不相容時遞增並在 parseSettings 轉換 */
export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  aircraftModel: 'a320neo',
  cameraMode: 'chase',
  timeOfDay: 'day',
  quality: 'high',
  mouseFlight: false,
  audioMuted: false,
  showPerf: false,
  volumes: DEFAULT_AUDIO_VOLUMES,
  weather: CALM_WEATHER,
  weatherMode: 'clear',
  cameraShake: true,
  guidance: DEFAULT_GUIDANCE_SETTINGS,
});

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** 將任意資料轉為合法設定；不合法的欄位使用預設值 */
export function parseSettings(raw: unknown): GameSettings {
  const src = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_SETTINGS;
  return {
    aircraftModel: pickEnum(src.aircraftModel, ['a320neo', 'a350_1000'] as const, d.aircraftModel),
    cameraMode: pickEnum(src.cameraMode, ['chase', 'cockpit', 'orbit'] as const, d.cameraMode),
    timeOfDay: pickEnum(src.timeOfDay, ['day', 'dusk', 'night'] as const, d.timeOfDay),
    quality: pickEnum(src.quality, ['high', 'medium', 'low'] as const, d.quality),
    mouseFlight: pickBool(src.mouseFlight, d.mouseFlight),
    audioMuted: pickBool(src.audioMuted, d.audioMuted),
    showPerf: pickBool(src.showPerf, d.showPerf),
    volumes: parseVolumes(src.volumes),
    weather: parseWeather(src.weather),
    weatherMode: parseWeatherMode(src.weatherMode, d.weatherMode),
    cameraShake: pickBool(src.cameraShake, d.cameraShake),
    guidance: parseGuidanceSettings(src.guidance),
  };
}

/** 取得瀏覽器 localStorage；不可用（隱私模式、權限封鎖）時回傳 null */
function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 讀取設定；任何錯誤都回傳預設值 */
export function loadSettings(storage: StorageReader | null = defaultStorage()): GameSettings {
  if (!storage) return parseSettings(null);
  try {
    const text = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!text) return parseSettings(null);
    const data = JSON.parse(text) as { version?: unknown; settings?: unknown };
    return parseSettings(data?.settings);
  } catch {
    return parseSettings(null);
  }
}

/** 保存設定；失敗時靜默略過（不影響遊戲），回傳是否成功 */
export function saveSettings(settings: GameSettings, storage: StorageWriter | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: SETTINGS_VERSION, settings }));
    return true;
  } catch {
    return false;
  }
}
