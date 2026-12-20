import React, { useRef, useState } from 'react';
import {
  Award,
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Cpu,
  Moon,
  Navigation,
  Plane,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Sunset,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CameraMode, QualityPreset } from '../scene/FlightEngine';
import { QUALITY_PRESETS, QUALITY_PROFILES } from '../scene/engine/qualityProfiles';
import type { CustomGlbOptions } from '../scene/aircraftBuilder';
import type { TimeOfDay } from '../scene/environmentRig';
import { FLAP_LABELS, type FlapSetting } from '../sim/flightPhysics';
import { AIRCRAFT_CATALOG, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import type { PilotMode } from '../sim/autopilot';
import { AUDIO_BUSES, AUDIO_BUS_LABELS, type AudioBus, type AudioVolumes } from '../audio/audioMath';
import { TURBULENCE_LEVELS, type TurbulenceLevel, type WeatherSettings } from '../sim/wind';
import type { GuidanceSettings } from '../guidance/guidanceTypes';
import { GuidanceSettingsSection, type VoiceOption } from './GuidanceSettingsSection';
import { WEATHER_LABELS, WEATHER_MODES, type WeatherMode } from '../sim/weather';
import type { HudColor, HudMode } from '../scene/hud/hudMath';
import { DIFFICULTY_OPTIONS, matchDifficulty, type DifficultyLevel } from '../game/difficulty';

const HUD_MODE_OPTIONS: ReadonlyArray<{ id: HudMode; label: string }> = [
  { id: 'off', label: '關閉' },
  { id: 'compact', label: '精簡' },
  { id: 'full', label: '完整' },
];
const HUD_COLOR_OPTIONS: ReadonlyArray<{ id: HudColor; label: string }> = [
  { id: 'cyan', label: '青' },
  { id: 'green', label: '綠' },
];

const TURBULENCE_LABELS: Record<TurbulenceLevel, string> = { none: '無', light: '輕度', moderate: '中度' };

/** 天氣滑桿定義：欄位、標籤、範圍、單位 */
const WEATHER_SLIDERS: ReadonlyArray<{ key: 'windFromDeg' | 'windSpeedKt' | 'gustKt'; label: string; min: number; max: number; step: number; unit: string }> = [
  { key: 'windFromDeg', label: '風向', min: 0, max: 350, step: 10, unit: '°' },
  { key: 'windSpeedKt', label: '風速', min: 0, max: 40, step: 1, unit: 'kt' },
  { key: 'gustKt', label: '陣風增量', min: 0, max: 25, step: 1, unit: 'kt' },
];

interface SettingsPanelProps {
  timeOfDay: TimeOfDay;
  quality: QualityPreset;
  cameraMode: CameraMode;
  flaps: FlapSetting;
  gearDeployed: boolean;
  onGround: boolean;
  mouseFlightEnabled: boolean;
  audioMuted: boolean;
  volumes: AudioVolumes;
  customModelInfo: { name: string; triangleCount: number } | null;
  aircraftId: BuiltInAircraftId;
  aircraftName: string;
  pilotMode: PilotMode;
  flightAssist: boolean;
  onTimeOfDayChange: (mode: TimeOfDay) => void;
  onQualityChange: (quality: QualityPreset) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onCycleFlaps: () => void;
  onToggleGear: () => void;
  onMouseFlightToggle: (enabled: boolean) => void;
  onAudioMuteToggle: (muted: boolean) => void;
  onVolumeChange: (bus: AudioBus, value: number) => void;
  onOpenCredits: () => void;
  weather: WeatherSettings;
  onWeatherChange: (patch: Partial<WeatherSettings>) => void;
  weatherMode: WeatherMode;
  onWeatherModeChange: (mode: WeatherMode) => void;
  cameraShake: boolean;
  onCameraShakeToggle: (enabled: boolean) => void;
  dynamicResolution: boolean;
  onDynamicResolutionToggle: (enabled: boolean) => void;
  hudMode: HudMode;
  onHudModeChange: (mode: HudMode) => void;
  hudColor: HudColor;
  onHudColorChange: (color: HudColor) => void;
  onResetAircraft: () => void;
  onOpenLaunchSetup: () => void;
  onPilotModeChange: (mode: PilotMode) => void;
  onFlightAssistChange: (enabled: boolean) => void;
  /** 套用難度預設（飛行輔助、HUD 模式、指引提示） */
  onDifficultyChange: (level: DifficultyLevel) => void;
  onImportGlb: (
    file: File,
    options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
  ) => Promise<void>;
  onRestoreDefaultModel: () => void;
  /** 飛行指引與語音互動設定 */
  guidance: GuidanceSettings;
  onGuidanceChange: (patch: Partial<GuidanceSettings>) => void;
  /** 可選用的中文聲音與試聽（強化內建語音） */
  getVoiceOptions?: () => VoiceOption[];
  onPreviewVoice?: (channel: 'guide' | 'tower') => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  timeOfDay,
  quality,
  cameraMode,
  flaps,
  gearDeployed,
  onGround,
  mouseFlightEnabled,
  audioMuted,
  volumes,
  customModelInfo,
  aircraftId,
  aircraftName,
  pilotMode,
  flightAssist,
  onTimeOfDayChange,
  onQualityChange,
  onCameraModeChange,
  onCycleFlaps,
  onToggleGear,
  onMouseFlightToggle,
  onAudioMuteToggle,
  onVolumeChange,
  onOpenCredits,
  weather,
  onWeatherChange,
  weatherMode,
  onWeatherModeChange,
  cameraShake,
  onCameraShakeToggle,
  dynamicResolution,
  onDynamicResolutionToggle,
  hudMode,
  onHudModeChange,
  hudColor,
  onHudColorChange,
  onResetAircraft,
  onOpenLaunchSetup,
  onPilotModeChange,
  onFlightAssistChange,
  onDifficultyChange,
  onImportGlb,
  onRestoreDefaultModel,
  guidance,
  onGuidanceChange,
  getVoiceOptions,
  onPreviewVoice,
}) => {
  const [expanded, setExpanded] = useState(false);
  const difficulty = matchDifficulty({ flightAssist, hudMode, hints: guidance.hints });
  const [loadingGlb, setLoadingGlb] = useState(false);
  const [glbError, setGlbError] = useState<string | null>(null);
  const [glbPhysicsPreset, setGlbPhysicsPreset] = useState<BuiltInAircraftId>(aircraftId);
  const [glbOriginalScale, setGlbOriginalScale] = useState(false);
  const [glbTargetSizeM, setGlbTargetSizeM] = useState(37);
  const [glbYawDeg, setGlbYawDeg] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) {
      setGlbError('請選擇有效的 .glb 或 .gltf 模型檔案。');
      return;
    }

    setGlbError(null);
    setLoadingGlb(true);
    try {
      await onImportGlb(file, {
        physicsAircraftId: glbPhysicsPreset,
        useOriginalScale: glbOriginalScale,
        targetSizeM: glbTargetSizeM,
        yawOffsetDeg: glbYawDeg,
      });
    } catch (err) {
      setGlbError(err instanceof Error ? err.message : '匯入模型失敗，請確認檔案格式。');
    } finally {
      setLoadingGlb(false);
    }
  };

  return (
    <aside
      className="fixed top-3 right-3 z-20 pointer-events-auto flex flex-col items-end gap-2"
      aria-label="環境與畫質設定"
    >
      {/* Compact Top-Right Utility Row */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          tabIndex={-1}
          title="切換音效靜音"
          aria-label={audioMuted ? '開啟全部聲音' : '全部靜音'}
          onClick={(e) => {
            e.currentTarget.blur();
            onAudioMuteToggle(!audioMuted);
          }}
          className="p-2 bg-[#06181e]/88 border border-emerald-400/45 text-emerald-200 hover:bg-emerald-950/75 transition-colors cursor-pointer"
        >
          {audioMuted ? (
            <VolumeX className="w-4 h-4 text-emerald-400/70" />
          ) : (
            <Volume2 className="w-4 h-4 text-cyan-300" />
          )}
        </button>

        <button
          type="button"
          tabIndex={-1}
          title="重置客機至跑道起點 (R)"
          aria-label="重置客機至跑道起點"
          onClick={(e) => {
            e.currentTarget.blur();
            onResetAircraft();
          }}
          className="p-2 bg-[#06181e]/88 border border-emerald-400/45 text-emerald-200 hover:bg-emerald-950/75 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4 text-emerald-300" />
        </button>

        <button
          type="button"
          tabIndex={-1}
          aria-expanded={expanded}
          onClick={(e) => {
            e.currentTarget.blur();
            setExpanded((prev) => !prev);
          }}
          className="flex items-center gap-1.5 px-2.5 lg:px-3 py-2 bg-[#06181e]/88 border border-emerald-400/45 text-xs font-semibold tracking-wide text-emerald-200 hover:bg-emerald-950/75 transition-colors cursor-pointer whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span className="hidden lg:inline">環境與畫質設定</span>
          <span className="lg:hidden">環境設定</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
        </button>
      </div>

      {/* Expandable Settings Drawer */}
      {expanded && (
        <div className="w-[274px] max-h-[calc(100vh-76px)] overflow-y-auto p-3.5 bg-[#06181e]/94 border border-emerald-400/45 text-emerald-100 shadow-2xl space-y-3.5 text-xs">
          {/* 0. 機型與駕駛模式捷徑 */}
          <div className="pb-2.5 border-b border-emerald-500/25 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300/90">
              <span>目前執飛機型</span>
              <span className="text-cyan-200 font-semibold truncate max-w-[140px]">{aircraftName}</span>
            </div>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenLaunchSetup();
              }}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 bg-[#082028]/85 hover:bg-emerald-950/75 border border-cyan-400/45 text-[11px] font-semibold text-cyan-100 transition-colors cursor-pointer"
            >
              <Plane className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>開啟機庫／切換機型 (U)</span>
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onPilotModeChange('manual');
                }}
                className={`flex items-center justify-center gap-1 py-1 px-2 border text-[11px] cursor-pointer ${
                  pilotMode === 'manual'
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 font-semibold'
                    : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75'
                }`}
              >
                <Compass className="w-3 h-3 shrink-0" />
                <span>手動駕駛</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onPilotModeChange('autopilot');
                }}
                className={`flex items-center justify-center gap-1 py-1 px-2 border text-[11px] cursor-pointer ${
                  pilotMode === 'autopilot'
                    ? 'bg-cyan-500/25 border-cyan-300 text-cyan-100 font-semibold'
                    : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75'
                }`}
              >
                <Cpu className="w-3 h-3 shrink-0" />
                <span>自動駕駛 AP</span>
              </button>
            </div>
            <div className="space-y-1" data-testid="difficulty-settings" data-difficulty={difficulty}>
              <div className="flex items-center justify-between text-[11px] text-emerald-300/90">
                <span>難度</span>
                <span className="text-[10px] text-emerald-300/60">
                  {difficulty === 'custom'
                    ? '自訂（已個別調整）'
                    : DIFFICULTY_OPTIONS.find((o) => o.id === difficulty)?.description}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {DIFFICULTY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={difficulty === opt.id}
                    data-difficulty-option={opt.id}
                    title={opt.description}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onDifficultyChange(opt.id);
                    }}
                    className={`py-1 border text-[11px] font-medium cursor-pointer ${
                      difficulty === opt.id
                        ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                        : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between px-2 py-1 bg-[#082028]/70 border border-emerald-500/25 text-[11px] cursor-pointer">
              <span className="flex items-center gap-1.5 text-emerald-200/90">
                <Navigation className="w-3 h-3 text-cyan-300" />
                手動飛行輔助 (I)
              </span>
              <input
                type="checkbox"
                tabIndex={-1}
                checked={flightAssist}
                onChange={(e) => {
                  onFlightAssistChange(e.currentTarget.checked);
                  e.currentTarget.blur();
                }}
                className="accent-emerald-400"
              />
            </label>
          </div>

          {/* 1. Lighting / Time of Day */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-emerald-300/90">環境光照（都會夜景）</div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTimeOfDayChange('day');
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 border transition-colors cursor-pointer whitespace-nowrap ${
                  timeOfDay === 'day'
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 font-semibold'
                    : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75 hover:border-emerald-400/50'
                }`}
              >
                <Sun className="w-3.5 h-3.5 shrink-0" />
                <span>白天</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTimeOfDayChange('dusk');
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 border transition-colors cursor-pointer whitespace-nowrap ${
                  timeOfDay === 'dusk'
                    ? 'bg-amber-500/25 border-amber-400 text-amber-100 font-semibold'
                    : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75 hover:border-emerald-400/50'
                }`}
              >
                <Sunset className="w-3.5 h-3.5 shrink-0" />
                <span>黃昏</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                data-timeofday="night"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTimeOfDayChange('night');
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 border transition-colors cursor-pointer whitespace-nowrap ${
                  timeOfDay === 'night'
                    ? 'bg-indigo-500/25 border-indigo-400 text-indigo-100 font-semibold'
                    : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75 hover:border-emerald-400/50'
                }`}
              >
                <Moon className="w-3.5 h-3.5 shrink-0" />
                <span>夜間</span>
              </button>
            </div>
          </div>

          {/* 2. Quick Airliner Systems (Flaps & Gear) */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-emerald-300/90">客機構型快捷控制</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onCycleFlaps();
                }}
                className="py-1.5 px-2 bg-[#082028]/80 hover:bg-emerald-950/75 border border-emerald-400/45 text-cyan-200 font-telemetry font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                襟翼 {FLAP_LABELS[flaps]} (F)
              </button>
              <button
                type="button"
                tabIndex={-1}
                disabled={onGround && gearDeployed}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleGear();
                }}
                className="py-1.5 px-2 bg-[#082028]/80 hover:bg-emerald-950/75 border border-emerald-400/45 text-emerald-200 font-telemetry font-semibold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                起落架 {gearDeployed ? '放下' : '收起'} (G)
              </button>
            </div>
          </div>

          {/* 3. Graphics Quality */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-emerald-300/90">畫質設定</div>
            <div className="grid grid-cols-4 gap-1.5">
              {QUALITY_PRESETS.map((id) => ({ id, label: QUALITY_PROFILES[id].label })).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onQualityChange(q.id);
                  }}
                  className={`py-1.5 px-2 border transition-colors cursor-pointer whitespace-nowrap ${
                    quality === q.id
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 font-semibold'
                      : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75 hover:border-emerald-400/50'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
            {/* S3 動態解析度：只調整繪製解析度，不降低細節與效果（極致 1.0–1.25 倍、高 0.85–1.0 倍） */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-emerald-200/90" title="幀率不足時自動降低繪製解析度，不降低細節與效果">
                動態解析度
              </span>
              <button
                type="button"
                tabIndex={-1}
                aria-pressed={dynamicResolution}
                data-testid="dynamic-resolution-toggle"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onDynamicResolutionToggle(!dynamicResolution);
                }}
                className={`px-2.5 py-1 border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  dynamicResolution
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                    : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                }`}
              >
                {dynamicResolution ? '已開啟' : '已關閉'}
              </button>
            </div>
          </div>

          {/* 4. Camera View Switcher */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300/90">
              <span className="flex items-center gap-1">
                <Camera className="w-3 h-3 text-cyan-300" />
                攝影機視角
              </span>
              <span className="text-[10px] font-telemetry text-emerald-400/75">快捷鍵 C</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'chase', label: '第三人稱' },
                  { id: 'cockpit', label: '座艙視角' },
                  { id: 'orbit', label: '繞機觀察' },
                ] as const
              ).map((cam) => (
                <button
                  key={cam.id}
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onCameraModeChange(cam.id);
                  }}
                  className={`py-1.5 px-1.5 border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                    cameraMode === cam.id
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100 font-semibold'
                      : 'bg-[#082028]/70 border-emerald-500/25 text-emerald-300/75 hover:border-emerald-400/50'
                  }`}
                >
                  {cam.label}
                </button>
              ))}
            </div>
          </div>

          {/* 5. Optional Mouse Flight Pitch/Roll Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-emerald-500/25">
            <span className="text-[11px] text-emerald-200/90">滑鼠輔助俯仰／滾轉</span>
            <button
              type="button"
              tabIndex={-1}
              aria-pressed={mouseFlightEnabled}
              onClick={(e) => {
                e.currentTarget.blur();
                onMouseFlightToggle(!mouseFlightEnabled);
              }}
              className={`px-2.5 py-1 border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mouseFlightEnabled
                  ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                  : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
              }`}
            >
              {mouseFlightEnabled ? '已開啟' : '已關閉'}
            </button>
          </div>

          {/* 5b. 鏡頭震動（跑道滾行、接地衝擊、失速抖振；容易暈眩可關閉） */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-emerald-200/90">鏡頭震動</span>
            <button
              type="button"
              tabIndex={-1}
              aria-pressed={cameraShake}
              data-testid="camera-shake-toggle"
              onClick={(e) => {
                e.currentTarget.blur();
                onCameraShakeToggle(!cameraShake);
              }}
              className={`px-2.5 py-1 border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                cameraShake
                  ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                  : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
              }`}
            >
              {cameraShake ? '已開啟' : '已關閉'}
            </button>
          </div>

          {/* 5c. AR 飛行指引 HUD（Y 鍵循環切換）與色系 */}
          <div className="space-y-1" data-testid="hud-settings">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-emerald-200/90">AR 飛行指引（Y）</span>
              <div className="flex gap-1">
                {HUD_COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={hudColor === opt.id}
                    data-hud-color={opt.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onHudColorChange(opt.id);
                    }}
                    className={`px-2 py-0.5 border text-[10px] cursor-pointer ${
                      hudColor === opt.id
                        ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                        : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {HUD_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  tabIndex={-1}
                  aria-pressed={hudMode === opt.id}
                  data-hud-mode={opt.id}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onHudModeChange(opt.id);
                  }}
                  className={`py-1 border text-[11px] font-medium cursor-pointer ${
                    hudMode === opt.id
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                      : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 6. 天氣（風向、風速、陣風、亂流，自動保存；重置飛機後仍保留） */}
          <div className="pt-2.5 border-t border-emerald-500/25 space-y-1.5" data-testid="weather-settings">
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300/90">
              <span>天氣</span>
              <span className="text-[10px] text-emerald-300/60">起飛方向朝北，風向 90° 為右側正側風</span>
            </div>
            <div className="grid grid-cols-4 gap-1" data-testid="weather-modes">
              {WEATHER_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  tabIndex={-1}
                  aria-pressed={weatherMode === mode}
                  data-weather-mode={mode}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onWeatherModeChange(mode);
                  }}
                  className={`py-1 border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'dynamic' ? 'col-span-2' : ''
                  } ${
                    weatherMode === mode
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                      : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                  }`}
                >
                  {WEATHER_LABELS[mode]}
                </button>
              ))}
            </div>
            <div className="text-[10px] leading-snug text-emerald-300/60">
              下方風向風速為基準；天候型態會再加上陣風、亂流與附加風，降雨後跑道濕滑、煞車距離變長。
            </div>
            {WEATHER_SLIDERS.map((w) => (
              <label key={w.key} className="grid grid-cols-[88px_1fr_42px] items-center gap-2 text-[11px] text-emerald-200/90">
                <span className="truncate">{w.label}</span>
                <input
                  type="range"
                  min={w.min}
                  max={w.max}
                  step={w.step}
                  tabIndex={-1}
                  value={Math.round(weather[w.key])}
                  data-weather={w.key}
                  aria-label={w.label}
                  onChange={(e) => onWeatherChange({ [w.key]: Number(e.currentTarget.value) })}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
                <span className="font-telemetry text-right text-emerald-300/80">
                  {Math.round(weather[w.key])}
                  {w.unit}
                </span>
              </label>
            ))}
            <div className="grid grid-cols-[88px_1fr] items-center gap-2 text-[11px] text-emerald-200/90">
              <span>亂流</span>
              <div className="grid grid-cols-3 gap-1">
                {TURBULENCE_LEVELS.map((level) => (
                  <button
                    key={level}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={weather.turbulence === level}
                    data-turbulence={level}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onWeatherChange({ turbulence: level });
                    }}
                    className={`py-1 border text-[11px] transition-colors cursor-pointer ${
                      weather.turbulence === level
                        ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                        : 'bg-[#082028]/70 border-emerald-500/30 text-emerald-300/75 hover:border-emerald-400/50'
                    }`}
                  >
                    {TURBULENCE_LABELS[level]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 6b. 飛行指引與語音互動 */}
          <GuidanceSettingsSection settings={guidance} onChange={onGuidanceChange} getVoiceOptions={getVoiceOptions} onPreviewVoice={onPreviewVoice} />

          {/* 7. 音量（7 個音軌，自動保存） */}
          <div className="pt-2.5 border-t border-emerald-500/25 space-y-1.5" data-testid="volume-settings">
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300/90">
              <span>音量</span>
              {audioMuted && <span className="text-[10px] text-amber-300">目前全部靜音</span>}
            </div>
            {AUDIO_BUSES.map((bus) => (
              <label key={bus} className="grid grid-cols-[88px_1fr_30px] items-center gap-2 text-[11px] text-emerald-200/90">
                <span className="truncate">{AUDIO_BUS_LABELS[bus]}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  tabIndex={-1}
                  value={Math.round(volumes[bus] * 100)}
                  data-bus={bus}
                  aria-label={`${AUDIO_BUS_LABELS[bus]}音量`}
                  onChange={(e) => onVolumeChange(bus, Number(e.currentTarget.value) / 100)}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="w-full accent-emerald-400 cursor-pointer"
                />
                <span className="font-telemetry text-right text-emerald-300/80">{Math.round(volumes[bus] * 100)}</span>
              </label>
            ))}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenCredits();
              }}
              className="w-full mt-1 flex items-center justify-center gap-1.5 py-1.5 px-2 bg-[#082028]/80 hover:bg-emerald-950/75 border border-emerald-500/35 text-[11px] text-emerald-200 transition-colors cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-cyan-300" />
              素材致謝
            </button>
          </div>

          {/* 8. Blender Custom Aircraft (.glb) Import Section */}
          <div className="pt-2.5 border-t border-emerald-500/25 space-y-2">
            <div className="text-[11px] font-medium text-emerald-300/90">
              Blender 外部模型銜接
            </div>
            <div className="grid grid-cols-[auto_1fr] items-center gap-2 text-[11px]">
              <span className="text-emerald-200/80">套用物理檔</span>
              <select
                tabIndex={-1}
                value={glbPhysicsPreset}
                onChange={(e) => {
                  setGlbPhysicsPreset(e.currentTarget.value as BuiltInAircraftId);
                  e.currentTarget.blur();
                }}
                className="px-1.5 py-0.5 bg-[#051419] border border-emerald-500/40 text-emerald-100 text-[11px]"
                aria-label="外部模型套用物理機型"
              >
                {AIRCRAFT_CATALOG.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.shortName}（{a.category}）
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <label className="flex items-center gap-1 px-1.5 py-0.5 bg-[#051419]/80 border border-emerald-500/25 cursor-pointer">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  checked={glbOriginalScale}
                  onChange={(e) => {
                    setGlbOriginalScale(e.currentTarget.checked);
                    e.currentTarget.blur();
                  }}
                  className="accent-emerald-400"
                />
                <span>1:1 原比例</span>
              </label>
              <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 bg-[#051419]/80 border border-emerald-500/25">
                <span className="text-emerald-300/80">朝向</span>
                <select
                  tabIndex={-1}
                  value={glbYawDeg}
                  onChange={(e) => {
                    setGlbYawDeg(Number(e.currentTarget.value));
                    e.currentTarget.blur();
                  }}
                  className="bg-transparent text-cyan-200 font-telemetry outline-none"
                  aria-label="模型旋轉角度"
                >
                  {[0, 90, 180, -90].map((deg) => (
                    <option key={deg} value={deg} className="bg-[#051419]">
                      {deg}°
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {!glbOriginalScale && (
              <label className="grid grid-cols-[auto_1fr_32px] items-center gap-1.5 text-[10.5px] text-emerald-200/85">
                <span>目標長度</span>
                <input
                  type="range"
                  tabIndex={-1}
                  min={10}
                  max={60}
                  step={1}
                  value={glbTargetSizeM}
                  onChange={(e) => setGlbTargetSizeM(Number(e.currentTarget.value))}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="accent-emerald-400 cursor-pointer"
                />
                <span className="font-telemetry text-right text-cyan-200">{glbTargetSizeM}m</span>
              </label>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf"
              onChange={handleFileChange}
              className="hidden"
              aria-label="選擇自訂飛機 GLB 模型檔案"
            />
            <button
              type="button"
              tabIndex={-1}
              disabled={loadingGlb}
              onClick={(e) => {
                e.currentTarget.blur();
                fileInputRef.current?.click();
              }}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/70 text-emerald-100 font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>{loadingGlb ? '正在載入模型…' : '匯入自訂飛機模型 (.glb)'}</span>
            </button>

            {customModelInfo && (
              <div className="p-2 bg-[#082028]/85 border border-cyan-400/40 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className="truncate text-cyan-200 font-medium"
                    title={customModelInfo.name}
                  >
                    {customModelInfo.name}
                  </span>
                  <span className="font-telemetry text-emerald-300/80 shrink-0">
                    {customModelInfo.triangleCount.toLocaleString()} 面
                  </span>
                </div>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onRestoreDefaultModel();
                  }}
                  className="w-full py-1 px-2 bg-[#06181e] hover:bg-emerald-950/80 border border-emerald-500/35 text-[11px] text-emerald-200 transition-colors cursor-pointer"
                >
                  恢復內建機型外觀
                </button>
              </div>
            )}

            {glbError && (
              <p className="text-[11px] text-amber-300 leading-snug" role="alert">
                {glbError}
              </p>
            )}

            <p className="text-[10.5px] text-emerald-300/65 leading-relaxed">
              支援從 Blender 匯出之 .glb 檔案，載入後將自動縮放並對齊跑道起落架高度。
            </p>
          </div>
        </div>
      )}
    </aside>
  );
};
