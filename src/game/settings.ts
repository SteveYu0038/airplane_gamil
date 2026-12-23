// 玩家設定的讀取、驗證與保存（存於瀏覽器 localStorage）。
// 讀取失敗、資料損毀或欄位不合法時，該欄位回到預設值，遊戲照常啟動。

import { DEFAULT_AUDIO_VOLUMES, parseVolumes, type AudioVolumes } from '../audio/audioMath';
import { DEFAULT_GUIDANCE_SETTINGS, parseGuidanceSettings, type GuidanceSettings } from '../guidance/guidanceTypes';
import { DEFAULT_AIRCRAFT_ID, parseAircraftId, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import { DEFAULT_LAUNCH_PLAN, parseLaunchPlan, type LaunchPlan } from './launchPlan';
import type { PilotMode } from '../sim/autopilot';
import { parseWeatherMode, type WeatherMode } from '../sim/weather';
import { CALM_WEATHER, parseWeather, type WeatherSettings } from '../sim/wind';

export type SettingsCameraMode = 'chase' | 'cockpit' | 'orbit';
export type SettingsTimeOfDay = 'day' | 'dusk' | 'night';
export type SettingsQuality = 'ultra' | 'high' | 'medium' | 'low';

export interface GameSettings {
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
  /** 奇幻元素（浮光群島） */
  fantasy: boolean;
  /** 飛行指引與語音互動 */
  guidance: GuidanceSettings;
  /** 預設起飛／選擇機型 */
  aircraftId: BuiltInAircraftId;
  /** 駕駛模式（手動／自動駕駛） */
  pilotMode: PilotMode;
  /** 手動駕駛是否啟用操作與航向輔助 */
  flightAssist: boolean;
  /** AR 飛行指引 HUD 模式（Y 鍵循環切換；計畫 D9 預設精簡） */
  hudMode: 'off' | 'compact' | 'full';
  /** HUD 色系（計畫 D11 預設青色） */
  hudColor: 'cyan' | 'green';
  /** S3 動態解析度：依幀時間在畫質允許範圍內調整繪製解析度 */
  dynamicResolution: boolean;
  /** 上次的起飛設定 */
  launch: LaunchPlan;
  /** 是否飛過（主選單據此顯示「繼續飛行」或「立即起飛」） */
  hasFlown: boolean;
  /** 是否看過首次遊玩畫面（選難度、邀請教學） */
  onboarded: boolean;
}

export const SETTINGS_STORAGE_KEY = 'airplane-gamil.settings';
/** 資料格式版本；日後欄位不相容時遞增並在 parseSettings 轉換 */
export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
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
  fantasy: true,
  guidance: DEFAULT_GUIDANCE_SETTINGS,
  aircraftId: DEFAULT_AIRCRAFT_ID,
  pilotMode: 'manual',
  flightAssist: true,
  hudMode: 'compact',
  hudColor: 'cyan',
  dynamicResolution: true,
  launch: DEFAULT_LAUNCH_PLAN,
  hasFlown: false,
  onboarded: false,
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
  const aircraftId = parseAircraftId(src.aircraftId);
  return {
    cameraMode: pickEnum(src.cameraMode, ['chase', 'cockpit', 'orbit'] as const, d.cameraMode),
    timeOfDay: pickEnum(src.timeOfDay, ['day', 'dusk', 'night'] as const, d.timeOfDay),
    quality: pickEnum(src.quality, ['ultra', 'high', 'medium', 'low'] as const, d.quality),
    mouseFlight: pickBool(src.mouseFlight, d.mouseFlight),
    audioMuted: pickBool(src.audioMuted, d.audioMuted),
    showPerf: pickBool(src.showPerf, d.showPerf),
    volumes: parseVolumes(src.volumes),
    weather: parseWeather(src.weather),
    weatherMode: parseWeatherMode(src.weatherMode, d.weatherMode),
    cameraShake: pickBool(src.cameraShake, d.cameraShake),
    fantasy: pickBool(src.fantasy, d.fantasy),
    guidance: parseGuidanceSettings(src.guidance),
    aircraftId,
    pilotMode: pickEnum(src.pilotMode, ['manual', 'autopilot'] as const, d.pilotMode),
    flightAssist: pickBool(src.flightAssist, d.flightAssist),
    hudMode: pickEnum(src.hudMode, ['off', 'compact', 'full'] as const, d.hudMode),
    hudColor: pickEnum(src.hudColor, ['cyan', 'green'] as const, d.hudColor),
    dynamicResolution: pickBool(src.dynamicResolution, d.dynamicResolution),
    launch: { ...parseLaunchPlan(src.launch, aircraftId), aircraftId },
    hasFlown: pickBool(src.hasFlown, d.hasFlown),
    onboarded: pickBool(src.onboarded, d.onboarded),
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
