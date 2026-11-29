import React, { useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  Award,
  ChevronUp,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Sunset,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CameraMode, QualityPreset } from '../scene/FlightEngine';
import type { TimeOfDay } from '../scene/environmentRig';
import { FLAP_LABELS, type FlapSetting } from '../sim/flightPhysics';
import { AUDIO_BUSES, AUDIO_BUS_LABELS, type AudioBus, type AudioVolumes } from '../audio/audioMath';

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
  onTimeOfDayChange: (mode: TimeOfDay) => void;
  onQualityChange: (quality: QualityPreset) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onCycleFlaps: () => void;
  onToggleGear: () => void;
  onMouseFlightToggle: (enabled: boolean) => void;
  onAudioMuteToggle: (muted: boolean) => void;
  onVolumeChange: (bus: AudioBus, value: number) => void;
  onOpenCredits: () => void;
  onResetAircraft: () => void;
  onImportGlb: (file: File) => Promise<void>;
  onRestoreDefaultModel: () => void;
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
  onTimeOfDayChange,
  onQualityChange,
  onCameraModeChange,
  onCycleFlaps,
  onToggleGear,
  onMouseFlightToggle,
  onAudioMuteToggle,
  onVolumeChange,
  onOpenCredits,
  onResetAircraft,
  onImportGlb,
  onRestoreDefaultModel,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [loadingGlb, setLoadingGlb] = useState(false);
  const [glbError, setGlbError] = useState<string | null>(null);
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
      await onImportGlb(file);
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
          {/* 1. Lighting / Time of Day */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-emerald-300/90">環境光照（都會夜景）</div>
            <div className="grid grid-cols-2 gap-1.5">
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
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'high', label: '高' },
                  { id: 'medium', label: '中' },
                  { id: 'low', label: '低' },
                ] as const
              ).map((q) => (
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

          {/* 6. 音量（7 個音軌，自動保存） */}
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

          {/* 7. Blender Custom Aircraft (.glb) Import Section */}
          <div className="pt-2.5 border-t border-emerald-500/25 space-y-2">
            <div className="text-[11px] font-medium text-emerald-300/90">
              Blender 外部模型銜接
            </div>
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
                  恢復預設空中巴士客機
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
