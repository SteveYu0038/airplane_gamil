import React, { useRef, useState } from 'react';
import { Check, Compass, Cpu, MapPin, Navigation, Plane, Play, RotateCcw, Upload, X } from 'lucide-react';
import { AIRCRAFT_CATALOG, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import type { PilotMode } from '../sim/autopilot';
import type { CustomGlbOptions } from '../scene/aircraftBuilder';
import type { DepartureChoice, StartScenario } from '../scene/FlightEngine';
import type { NavPoi } from '../game/navMath';

interface LaunchSetupPanelProps {
  open: boolean;
  selectedAircraftId: BuiltInAircraftId;
  customModelInfo: { name: string; triangleCount: number } | null;
  pilotMode: PilotMode;
  flightAssist: boolean;
  scenario: StartScenario;
  /** 可選的機場（地圖興趣點中的機場） */
  airports: readonly NavPoi[];
  departure: DepartureChoice;
  onDepartureChange: (choice: DepartureChoice) => void;
  /** 目的地興趣點代碼（apt_xxx）；null = 未設定 */
  destinationId: string | null;
  onDestinationChange: (poiId: string | null) => void;
  onScenarioChange: (scenario: StartScenario) => void;
  onSelectAircraft: (id: BuiltInAircraftId, scenario: StartScenario) => Promise<void> | void;
  onPilotModeChange: (mode: PilotMode) => void;
  onFlightAssistChange: (enabled: boolean) => void;
  onImportGlb: (
    file: File,
    options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
  ) => Promise<void>;
  onRestoreDefaultModel: () => void;
  onStartFlight: () => void;
  onClose: () => void;
}

const SCENARIO_OPTIONS: ReadonlyArray<{ id: StartScenario; label: string; desc: (rw: string) => string }> = [
  { id: 'runway', label: '跑道頭起飛', desc: (rw) => `停妥於 ${rw} 跑道等待起飛` },
  { id: 'approach', label: '五邊進場練習', desc: (rw) => `${rw} 跑道五邊 7.5 km · 直接練降落` },
  { id: 'cruise', label: '空中巡航', desc: () => '跑道延長線 12 km · 3,500 呎巡航' },
];

const YAW_OPTIONS: ReadonlyArray<number> = [0, 90, 180, -90];

export const LaunchSetupPanel: React.FC<LaunchSetupPanelProps> = ({
  open,
  selectedAircraftId,
  customModelInfo,
  pilotMode,
  flightAssist,
  scenario,
  airports,
  departure,
  onDepartureChange,
  destinationId,
  onDestinationChange,
  onScenarioChange,
  onSelectAircraft,
  onPilotModeChange,
  onFlightAssistChange,
  onImportGlb,
  onRestoreDefaultModel,
  onStartFlight,
  onClose,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [physicsPreset, setPhysicsPreset] = useState<BuiltInAircraftId>(selectedAircraftId);
  const [useOriginalScale, setUseOriginalScale] = useState(false);
  const [targetSizeM, setTargetSizeM] = useState(37);
  const [yawOffsetDeg, setYawOffsetDeg] = useState(0);
  const [loadingGlb, setLoadingGlb] = useState(false);
  const [glbError, setGlbError] = useState<string | null>(null);

  if (!open) return null;

  const depAirport = airports.find((p) => p.id === `apt_${departure.airportId}`) ?? airports[0];
  const depDesignators = depAirport?.runway?.designators ?? ['36', '18'];
  const depRunway = depDesignators[departure.endIndex] ?? depDesignators[0];

  const handleSelect = async (id: BuiltInAircraftId) => {
    setPhysicsPreset(id);
    setSwitchingId(id);
    try {
      await onSelectAircraft(id, scenario);
    } finally {
      setSwitchingId(null);
    }
  };

  const handleGlbUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingGlb(true);
    setGlbError(null);
    try {
      await onImportGlb(file, {
        physicsAircraftId: physicsPreset,
        useOriginalScale,
        targetSizeM,
        yawOffsetDeg,
      });
    } catch (err) {
      setGlbError(err instanceof Error ? err.message : '無法解析此 .glb / .gltf 檔案');
    } finally {
      setLoadingGlb(false);
    }
  };

  return (
    <aside
      className="fixed top-[66px] left-3 z-30 w-[352px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-112px)] overflow-y-auto bg-[#06181e]/94 border border-emerald-400/55 shadow-2xl text-emerald-100 pointer-events-auto"
      data-testid="launch-setup-panel"
      aria-label="機型選擇與起飛設定"
    >
      {/* 標題列 */}
      <div className="sticky top-0 z-10 flex items-center justify-between px-3 py-2 bg-[#051419]/96 border-b border-emerald-400/35">
        <div className="flex items-center gap-2">
          <Plane className="w-4 h-4 text-cyan-300 shrink-0" />
          <span className="text-xs font-bold tracking-wider text-emerald-50">
            機庫與起飛配置 (U)
          </span>
        </div>
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onClose();
          }}
          className="p-1 text-emerald-300/75 hover:text-emerald-100 cursor-pointer"
          aria-label="關閉機庫設定"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3 space-y-3 text-xs">
        {/* 1. 機型選擇 */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-200">
            <span>選擇執飛機型</span>
            <span className="text-[10px] text-emerald-300/75">即時切換外觀與氣動特性</span>
          </div>
          <div className="space-y-1.5">
            {AIRCRAFT_CATALOG.map((entry) => {
              const selected = entry.id === selectedAircraftId && !customModelInfo;
              const diffColor =
                entry.difficulty === '入門推薦'
                  ? 'border-emerald-400/70 text-emerald-200 bg-emerald-500/15'
                  : entry.difficulty === '適中'
                    ? 'border-cyan-400/70 text-cyan-200 bg-cyan-500/15'
                    : 'border-amber-400/70 text-amber-200 bg-amber-500/15';
              return (
                <button
                  key={entry.id}
                  type="button"
                  tabIndex={-1}
                  data-aircraft-option={entry.id}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void handleSelect(entry.id);
                  }}
                  className={`w-full text-left p-2 border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-emerald-500/20 border-emerald-300 text-emerald-50'
                      : 'bg-[#081f28]/85 border-emerald-500/30 hover:border-cyan-400/60 text-emerald-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs flex items-center gap-1.5">
                      {selected && <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />}
                      {entry.name}
                    </span>
                    <span className={`px-1.5 py-0.5 border text-[10px] font-medium shrink-0 ${diffColor}`}>
                      {entry.difficulty}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-cyan-200/80">{entry.subtitle}</p>
                  <div className="mt-1.5 grid grid-cols-4 gap-1 text-[10px] font-telemetry text-emerald-100/90">
                    <span className="px-1 py-0.5 bg-[#051419]/80 border border-emerald-500/20">
                      重 {entry.specs.massLabel}
                    </span>
                    <span className="px-1 py-0.5 bg-[#051419]/80 border border-emerald-500/20">
                      展 {entry.specs.spanLabel}
                    </span>
                    <span className="px-1 py-0.5 bg-[#051419]/80 border border-emerald-500/20">
                      進 {entry.specs.vappLabel}
                    </span>
                    <span className="px-1 py-0.5 bg-[#051419]/80 border border-emerald-500/20">
                      巡 {entry.specs.cruiseLabel}
                    </span>
                  </div>
                  {switchingId === entry.id && (
                    <div className="mt-1 text-[10px] text-cyan-300">正在載入機體模型…</div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. 匯入自訂飛機資產 (.glb / .gltf) */}
        <section className="p-2 bg-[#082029]/80 border border-cyan-500/35 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-200">
            <span>匯入自訂飛機模型 (.glb / .gltf)</span>
            <span className="text-[10px] text-emerald-300/70">自由替換資產</span>
          </div>

          <div className="grid grid-cols-[auto_1fr] items-center gap-2 text-[11px]">
            <span className="text-emerald-200/85">套用氣動設定</span>
            <select
              tabIndex={-1}
              value={physicsPreset}
              onChange={(e) => {
                setPhysicsPreset(e.currentTarget.value as BuiltInAircraftId);
                e.currentTarget.blur();
              }}
              className="px-2 py-1 bg-[#051419] border border-emerald-500/40 text-emerald-100 text-[11px]"
              aria-label="自訂模型套用氣動檔"
            >
              {AIRCRAFT_CATALOG.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.shortName}（{a.category}）
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
            <label className="flex items-center gap-1.5 px-2 py-1 bg-[#051419]/80 border border-emerald-500/25 cursor-pointer">
              <input
                type="checkbox"
                tabIndex={-1}
                checked={useOriginalScale}
                onChange={(e) => {
                  setUseOriginalScale(e.currentTarget.checked);
                  e.currentTarget.blur();
                }}
                className="accent-emerald-400"
              />
              <span>保持 1:1 原尺寸</span>
            </label>
            <div className="flex items-center justify-between gap-1 px-2 py-1 bg-[#051419]/80 border border-emerald-500/25">
              <span className="text-emerald-300/80">對齊朝向</span>
              <select
                tabIndex={-1}
                value={yawOffsetDeg}
                onChange={(e) => {
                  setYawOffsetDeg(Number(e.currentTarget.value));
                  e.currentTarget.blur();
                }}
                className="bg-transparent text-cyan-200 font-telemetry outline-none"
                aria-label="機頭偏航修正角"
              >
                {YAW_OPTIONS.map((deg) => (
                  <option key={deg} value={deg} className="bg-[#051419]">
                    {deg}°
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!useOriginalScale && (
            <label className="grid grid-cols-[auto_1fr_36px] items-center gap-2 text-[10.5px] text-emerald-200/85">
              <span>自動縮放長度</span>
              <input
                type="range"
                tabIndex={-1}
                min={10}
                max={60}
                step={1}
                value={targetSizeM}
                onChange={(e) => setTargetSizeM(Number(e.currentTarget.value))}
                onPointerUp={(e) => e.currentTarget.blur()}
                className="accent-emerald-400 cursor-pointer"
              />
              <span className="font-telemetry text-right text-cyan-200">{targetSizeM}m</span>
            </label>
          )}

          <input
            ref={fileRef}
            type="file"
            accept=".glb,.gltf"
            onChange={handleGlbUpload}
            className="hidden"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              disabled={loadingGlb}
              onClick={(e) => {
                e.currentTarget.blur();
                fileRef.current?.click();
              }}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/65 text-cyan-100 font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{loadingGlb ? '解析模型中…' : '上傳 .glb / .gltf 資產'}</span>
            </button>
            {customModelInfo && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onRestoreDefaultModel();
                }}
                className="px-2 py-1.5 bg-[#051419] hover:bg-emerald-950 border border-emerald-500/40 text-emerald-200 cursor-pointer"
                title="還原內建機型外觀"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {customModelInfo && (
            <div className="text-[10.5px] text-emerald-200 flex items-center justify-between gap-2">
              <span className="truncate">已載入：{customModelInfo.name}</span>
              <span className="font-telemetry text-cyan-300 shrink-0">
                {customModelInfo.triangleCount.toLocaleString()} 面
              </span>
            </div>
          )}
          {glbError && (
            <p className="text-[10.5px] text-amber-300" role="alert">
              {glbError}
            </p>
          )}
        </section>

        {/* 3. 出發機場、跑道端與目的地（世界地圖計畫 D15） */}
        <section className="space-y-1.5" data-testid="departure-section">
          <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-200">
            <span>出發機場與跑道</span>
            <span className="text-[10px] text-emerald-300/75">選定後立即移到該跑道</span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {airports.map((apt) => {
              const id = apt.id.replace(/^apt_/, '');
              const selected = id === departure.airportId;
              return (
                <button
                  key={apt.id}
                  type="button"
                  tabIndex={-1}
                  data-departure-option={id}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    if (!selected) onDepartureChange({ airportId: id, endIndex: 0 });
                  }}
                  className={`px-2 py-1.5 border text-left text-[11px] font-semibold cursor-pointer transition-colors ${
                    selected
                      ? 'bg-emerald-500/20 border-emerald-300 text-emerald-50'
                      : 'bg-[#081f28]/80 border-emerald-500/30 hover:border-emerald-400/60 text-emerald-200/85'
                  }`}
                >
                  {apt.name}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {depDesignators.map((rw, i) => (
              <button
                key={`${departure.airportId}-${rw}`}
                type="button"
                tabIndex={-1}
                data-runway-end={i}
                onClick={(e) => {
                  e.currentTarget.blur();
                  if (i !== departure.endIndex) onDepartureChange({ airportId: departure.airportId, endIndex: i === 1 ? 1 : 0 });
                }}
                className={`py-1 border text-[11px] font-telemetry cursor-pointer transition-colors ${
                  i === departure.endIndex
                    ? 'bg-cyan-500/22 border-cyan-300 text-cyan-50'
                    : 'bg-[#081f28]/80 border-emerald-500/30 hover:border-cyan-400/60 text-emerald-200/85'
                }`}
              >
                跑道 {rw}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 px-2 py-1.5 bg-[#082028]/85 border border-emerald-500/30 text-[11px]">
            <MapPin className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
            <span className="shrink-0">目的地</span>
            <select
              tabIndex={-1}
              data-testid="destination-select"
              value={destinationId ?? ''}
              onChange={(e) => {
                onDestinationChange(e.currentTarget.value || null);
                e.currentTarget.blur();
              }}
              className="flex-1 min-w-0 bg-[#051419] border border-emerald-500/40 text-emerald-100 px-1 py-0.5 cursor-pointer"
            >
              <option value="">不指定（指引最近機場）</option>
              {airports
                .filter((apt) => apt.id !== `apt_${departure.airportId}`)
                .map((apt) => (
                  <option key={apt.id} value={apt.id}>
                    {apt.name}
                  </option>
                ))}
            </select>
          </label>
        </section>

        {/* 4. 出發位置 / 練習情境 */}
        <section className="space-y-1.5">
          <div className="text-[11px] font-semibold text-cyan-200">初始起飛情境</div>
          <div className="grid grid-cols-3 gap-1">
            {SCENARIO_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                tabIndex={-1}
                data-scenario={opt.id}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onScenarioChange(opt.id);
                }}
                className={`p-1.5 border text-left transition-colors cursor-pointer ${
                  scenario === opt.id
                    ? 'bg-emerald-500/20 border-emerald-300 text-emerald-50'
                    : 'bg-[#081f28]/80 border-emerald-500/30 hover:border-emerald-400/60 text-emerald-200/85'
                }`}
              >
                <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                <div className="mt-0.5 text-[9.5px] text-emerald-300/75 leading-tight">
                  {opt.desc(depRunway)}
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* 5. 駕駛模式與輔助 */}
        <section className="space-y-1.5">
          <div className="text-[11px] font-semibold text-cyan-200">駕駛模式（飛行中可按 P / I 切換）</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onPilotModeChange('manual');
              }}
              className={`flex items-center justify-center gap-1.5 py-1.5 border text-[11px] font-semibold cursor-pointer ${
                pilotMode === 'manual'
                  ? 'bg-emerald-500/22 border-emerald-300 text-emerald-50'
                  : 'bg-[#081f28]/80 border-emerald-500/30 text-emerald-200/85 hover:border-emerald-400/60'
              }`}
            >
              <Compass className="w-3.5 h-3.5 text-cyan-300" />
              手動駕駛
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onPilotModeChange('autopilot');
              }}
              className={`flex items-center justify-center gap-1.5 py-1.5 border text-[11px] font-semibold cursor-pointer ${
                pilotMode === 'autopilot'
                  ? 'bg-cyan-500/25 border-cyan-300 text-cyan-50'
                  : 'bg-[#081f28]/80 border-emerald-500/30 text-emerald-200/85 hover:border-cyan-400/60'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 text-cyan-300" />
              自動駕駛 AP
            </button>
          </div>

          {pilotMode === 'manual' && (
            <label className="flex items-center justify-between px-2 py-1.5 bg-[#082028]/85 border border-emerald-500/30 cursor-pointer text-[11px]">
              <span className="flex items-center gap-1.5">
                <Navigation className="w-3.5 h-3.5 text-cyan-300" />
                開啟飛行輔助（操作指引 + 航向走廊）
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
          )}
        </section>

        {/* 開始飛行 */}
        <button
          type="button"
          tabIndex={-1}
          data-testid="launch-start-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onStartFlight();
          }}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs tracking-wide transition-colors cursor-pointer"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>開始飛行（或直接推油門 W 起飛）</span>
        </button>
      </div>
    </aside>
  );
};
