import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AvionicsHUD } from './components/AvionicsHUD';
import { ControlsHelpPanel } from './components/ControlsHelpPanel';
import { CreditsPanel } from './components/CreditsPanel';
import { FlightAssistCoach } from './components/FlightAssistCoach';
import { FlightModeBar } from './components/FlightModeBar';
import { GuidanceOverlay } from './components/GuidanceOverlay';
import { LaunchSetupPanel } from './components/LaunchSetupPanel';
import { MissionLayer } from './components/MissionLayer';
import { PerfOverlay } from './components/PerfOverlay';
import { SettingsPanel } from './components/SettingsPanel';
import { WeatherBadge } from './components/WeatherBadge';
import { MiniMap } from './components/map/MiniMap';
import { WorldMapPanel } from './components/map/WorldMapPanel';
import type { MapDataSource } from './components/map/mapDraw';
import type { GuidanceSettings, GuidanceSnapshot } from './guidance/guidanceTypes';
import type { FlightAssistCue } from './guidance/flightAssist';
import { buildPois, TrackRecorder, type NavPoi } from './game/navMath';
import type { FullPerfStats } from './game/perfMonitor';
import { loadSettings, saveSettings, type GameSettings } from './game/settings';
import type { AudioBus, AudioVolumes } from './audio/audioMath';
import {
  getAircraftEntry,
  type AircraftCatalogEntry,
  type BuiltInAircraftId,
} from './sim/aircraftCatalog';
import type { AutopilotStatus, PilotMode } from './sim/autopilot';
import { FLAP_LABELS, PHYSICS_CONSTANTS, type FlightTelemetry } from './sim/flightPhysics';
import { getAirports, getWorldLayout } from './sim/terrainData';
import type { WeatherMode, WeatherStatus } from './sim/weather';
import type { WeatherSettings } from './sim/wind';
import type { CustomGlbOptions } from './scene/aircraftBuilder';
import type { TimeOfDay } from './scene/environmentRig';
import {
  FlightEngine,
  type CameraMode,
  type QualityPreset,
  type StartScenario,
} from './scene/FlightEngine';

/** 小地圖方向偏好（北方朝上／航向朝上）只存在本機瀏覽器 */
const MINIMAP_NORTH_UP_KEY = 'airplane.minimap.northUp';
function loadNorthUp(): boolean {
  try {
    return window.localStorage.getItem(MINIMAP_NORTH_UP_KEY) === '1';
  } catch {
    return false;
  }
}

const INITIAL_TELEMETRY: FlightTelemetry = {
  airspeedKnots: 0,
  altitudeFeet: 26,
  aglFeet: 0,
  throttlePct: 0,
  n1Pct: 22,
  headingDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
  aoaDeg: 0,
  verticalSpeedFpm: 0,
  flaps: 1,
  gearDeployed: true,
  gearProgress: 1,
  gearCompression: 0,
  lastTouchdownFpm: null,
  inGroundEffect: true,
  onGround: true,
  onRunway: true,
  isStalling: false,
  isBraking: false,
  crashed: false,
  overspeed: false,
  crashReason: null,
  gLoad: 1,
  stallWarning: false,
  controlLaw: 'normal',
  tailStrike: false,
  hardLanding: false,
  groundSpeedKnots: 0,
  windFromDeg: 0,
  windSpeedKt: 0,
  reverserPosition: 0,
  reverserDeployed: false,
  autobrake: 'off',
  autobrakeActive: false,
  brakeFraction: 1,
};

const INITIAL_AUTOPILOT_STATUS: AutopilotStatus = {
  enabled: false,
  pilotMode: 'manual',
  mode: 'hold',
  autolandPhase: null,
  targetHeadingDeg: 360,
  targetAltitudeFt: 3000,
  targetSpeedKt: 240,
  runwayLabel: null,
  distanceKm: null,
  statusText: '手動駕駛',
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<FlightEngine | null>(null);
  const prevEnginePilotModeRef = useRef<PilotMode>('manual');

  // 啟動時讀取上次保存的設定（讀取失敗則使用預設值）
  const [initialSettings] = useState<GameSettings>(() => loadSettings());

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [aircraftId, setAircraftId] = useState<BuiltInAircraftId>(initialSettings.aircraftId);
  const [currentAircraft, setCurrentAircraft] = useState<AircraftCatalogEntry>(() =>
    getAircraftEntry(initialSettings.aircraftId)
  );
  const [pilotMode, setPilotMode] = useState<PilotMode>(initialSettings.pilotMode);
  const [flightAssist, setFlightAssist] = useState<boolean>(initialSettings.flightAssist);
  const [autopilotStatus, setAutopilotStatus] = useState<AutopilotStatus>(INITIAL_AUTOPILOT_STATUS);
  const [flightAssistCue, setFlightAssistCue] = useState<FlightAssistCue | null>(null);
  const [startScenario, setStartScenario] = useState<StartScenario>('runway');
  const [launchSetupOpen, setLaunchSetupOpen] = useState(true);

  const [cameraMode, setCameraMode] = useState<CameraMode>(initialSettings.cameraMode);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(initialSettings.timeOfDay);
  const [quality, setQuality] = useState<QualityPreset>(initialSettings.quality);
  const [mouseFlightEnabled, setMouseFlightEnabled] = useState(initialSettings.mouseFlight);
  const [audioMuted, setAudioMuted] = useState(initialSettings.audioMuted);
  const [showPerf, setShowPerf] = useState(initialSettings.showPerf);
  const [volumes, setVolumes] = useState<AudioVolumes>(initialSettings.volumes);
  const [weather, setWeather] = useState<WeatherSettings>(initialSettings.weather);
  const [weatherMode, setWeatherMode] = useState<WeatherMode>(initialSettings.weatherMode);
  const [weatherStatus, setWeatherStatus] = useState<WeatherStatus | null>(null);
  const [cameraShake, setCameraShake] = useState(initialSettings.cameraShake);
  const [guidanceSettings, setGuidanceSettings] = useState<GuidanceSettings>(initialSettings.guidance);
  const [guidanceSnapshot, setGuidanceSnapshot] = useState<GuidanceSnapshot | null>(null);
  const [showCredits, setShowCredits] = useState(false);
  const [perfStats, setPerfStats] = useState<FullPerfStats | null>(null);
  const [customModelInfo, setCustomModelInfo] = useState<{
    name: string;
    triangleCount: number;
  } | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // 全景地圖與小地圖
  const [showWorldMap, setShowWorldMap] = useState(false);
  const [miniMapNorthUp, setMiniMapNorthUp] = useState(loadNorthUp);
  const [navTarget, setNavTarget] = useState<NavPoi | null>(null);
  const [mapSource] = useState<MapDataSource>(() => ({
    getPose: () => engineRef.current?.getNavPose() ?? null,
    getMissionOverlay: () => engineRef.current?.missions.getMapOverlay() ?? null,
    track: new TrackRecorder(),
    pois: buildPois(getWorldLayout(), getAirports()),
    // 圓形可飛行範圍（若物理改為北台灣矩形範圍、此常數不存在時，地圖不畫邊界）
    boundaryRadiusM: Number((PHYSICS_CONSTANTS as Record<string, unknown>).worldBoundary) || 0,
  }));

  const currentFlapLabels = useMemo(
    () => currentAircraft.config.flapSettings.map((f) => f.label),
    [currentAircraft]
  );

  // Mount Three.js FlightEngine strictly once in an isolated ref container
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.audio = 'idle';
    document.body.dataset.camera = initialSettings.cameraMode;
    document.body.dataset.timeofday = initialSettings.timeOfDay;

    const engine = new FlightEngine(
      mountEl,
      {
        onTelemetry: (next) => {
          setTelemetry(next);
          document.body.dataset.airspeed = String(Math.round(next.airspeedKnots));
          document.body.dataset.altitude = String(Math.round(next.altitudeFeet));
          document.body.dataset.throttle = String(next.throttlePct);
          document.body.dataset.n1 = String(next.n1Pct);
          document.body.dataset.flaps =
            engineRef.current?.getCurrentAircraft().config.flapSettings[next.flaps]?.label ??
            FLAP_LABELS[next.flaps];
          document.body.dataset.gear = next.gearDeployed ? 'down' : 'up';
          document.body.dataset.onground = String(next.onGround);
        },
        onCameraModeChange: (mode) => {
          setCameraMode(mode);
          document.body.dataset.camera = mode;
        },
        onWebglContextLost: () => {
          setWebglLost(true);
        },
        onAudioStatusChange: (status) => {
          document.body.dataset.audio = status;
        },
        onWeatherStatus: (status) => {
          setWeatherStatus(status);
          document.body.dataset.weather = status.preset;
        },
        onAutopilotStatus: (status) => {
          setAutopilotStatus(status);
          if (status.pilotMode !== prevEnginePilotModeRef.current) {
            prevEnginePilotModeRef.current = status.pilotMode;
            setPilotMode(status.pilotMode);
          }
        },
        onFlightAssistCue: (cue) => {
          setFlightAssistCue(cue);
        },
        onAircraftChange: (entry) => {
          setCurrentAircraft(entry);
          setAircraftId(entry.id);
        },
      },
      {
        aircraftId: initialSettings.aircraftId,
        pilotMode: initialSettings.pilotMode,
        flightAssist: initialSettings.flightAssist,
      }
    );
    engineRef.current = engine;

    // 套用保存的設定
    engine.setWeatherMode(initialSettings.weatherMode, true);
    engine.setTimeOfDay(initialSettings.timeOfDay);
    engine.setQuality(initialSettings.quality);
    engine.setCameraMode(initialSettings.cameraMode);
    engine.setMouseFlightEnabled(initialSettings.mouseFlight);
    engine.setAudioMuted(initialSettings.audioMuted);
    engine.setGuidanceSettings(initialSettings.guidance);
    engine.guidance.setSnapshotListener((snap) => {
      setGuidanceSnapshot(snap);
      document.body.dataset.flightPhase = snap.phase;
    });

    // 飛行航跡：每 0.25 秒取樣一次；重置飛機時清除
    const offTrackReset = engine.events.on('reset', () => mapSource.track.clear());
    const trackTimer = window.setInterval(() => {
      const pose = engine.getNavPose();
      mapSource.track.push(pose.x, pose.z);
    }, 250);

    // 開發模式下把遊戲事件印在主控台，方便除錯
    const offDebug = import.meta.env.DEV
      ? engine.events.onAny((event) => console.debug('[事件]', event))
      : () => {};

    return () => {
      offDebug();
      offTrackReset();
      window.clearInterval(trackTimer);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // 設定變更時保存
  useEffect(() => {
    saveSettings({
      cameraMode,
      timeOfDay,
      quality,
      mouseFlight: mouseFlightEnabled,
      audioMuted,
      showPerf,
      volumes,
      weather,
      weatherMode,
      cameraShake,
      guidance: guidanceSettings,
      aircraftId,
      pilotMode,
      flightAssist,
    });
  }, [
    cameraMode,
    timeOfDay,
    quality,
    mouseFlightEnabled,
    audioMuted,
    showPerf,
    volumes,
    weather,
    weatherMode,
    cameraShake,
    guidanceSettings,
    aircraftId,
    pilotMode,
    flightAssist,
  ]);

  // F3 切換效能面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F3' && !e.repeat) {
        e.preventDefault();
        setShowPerf((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // M 開關全景地圖、N 切換小地圖方向、U 開關機庫設定、推油門 W 或 Esc 關閉設定面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.repeat) return;
      if (e.code === 'KeyM') setShowWorldMap((v) => !v);
      else if (e.code === 'KeyN') setMiniMapNorthUp((v) => !v);
      else if (e.code === 'KeyU') setLaunchSetupOpen((v) => !v);
      else if (e.code === 'KeyW') setLaunchSetupOpen(false);
      else if (e.code === 'Escape') {
        setShowWorldMap(false);
        setLaunchSetupOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MINIMAP_NORTH_UP_KEY, miniMapNorthUp ? '1' : '0');
    } catch {
      // 無法寫入（私密模式等）時忽略
    }
  }, [miniMapNorthUp]);

  /** 選定目的地；同步給塔台進場與手動航向／自動導引 */
  const handleSelectNavTarget = useCallback((poi: NavPoi | null) => {
    setNavTarget(poi);
    try {
      engineRef.current?.guidance.setDestination(poi?.kind === 'airport' ? poi.id.replace(/^apt_/, '') : null);
      engineRef.current?.setNavTarget(poi ? { x: poi.x, z: poi.z, label: poi.name } : null);
    } catch (err) {
      console.warn('[地圖] 無法設定指引目的地', err);
    }
  }, []);

  // 效能面板開啟時每 0.5 秒更新統計；同時寫入 body 資料屬性供自動化量測讀取
  useEffect(() => {
    if (!showPerf) {
      setPerfStats(null);
      delete document.body.dataset.perf;
      return;
    }
    const id = window.setInterval(() => {
      const stats = engineRef.current?.getPerfStats() ?? null;
      setPerfStats(stats);
      if (stats) document.body.dataset.perf = JSON.stringify(stats);
    }, 500);
    return () => window.clearInterval(id);
  }, [showPerf]);

  const handleTimeOfDayChange = useCallback((mode: TimeOfDay) => {
    setTimeOfDay(mode);
    document.body.dataset.timeofday = mode;
    engineRef.current?.setTimeOfDay(mode);
  }, []);

  const handleQualityChange = useCallback((nextQuality: QualityPreset) => {
    setQuality(nextQuality);
    engineRef.current?.setQuality(nextQuality);
  }, []);

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleCycleFlaps = useCallback(() => {
    engineRef.current?.cycleFlapsSetting();
  }, []);

  const handleToggleGear = useCallback(() => {
    engineRef.current?.toggleGearSetting();
  }, []);

  const handleMouseFlightToggle = useCallback((enabled: boolean) => {
    setMouseFlightEnabled(enabled);
    engineRef.current?.setMouseFlightEnabled(enabled);
  }, []);

  const handleVolumeChange = useCallback((bus: AudioBus, value: number) => {
    setVolumes((prev) => ({ ...prev, [bus]: value }));
  }, []);

  // 音量變更時套用到音訊系統
  useEffect(() => {
    engineRef.current?.setAudioVolumes(volumes);
  }, [volumes]);

  const handleWeatherChange = useCallback((patch: Partial<WeatherSettings>) => {
    setWeather((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleWeatherModeChange = useCallback((mode: WeatherMode) => {
    setWeatherMode(mode);
    engineRef.current?.setWeatherMode(mode);
  }, []);

  // 天氣變更時套用到物理（重置飛機後仍保留）
  useEffect(() => {
    engineRef.current?.setWeather(weather);
  }, [weather]);

  useEffect(() => {
    engineRef.current?.setCameraShakeEnabled(cameraShake);
  }, [cameraShake]);

  // 指引設定變更時套用（提示、語音朗讀、報高、語音輸入、語速）
  useEffect(() => {
    engineRef.current?.setGuidanceSettings(guidanceSettings);
  }, [guidanceSettings]);

  const handleGuidanceChange = useCallback((patch: Partial<GuidanceSettings>) => {
    setGuidanceSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Esc 關閉素材致謝頁
  useEffect(() => {
    if (!showCredits) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') setShowCredits(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCredits]);

  const handleAudioMuteToggle = useCallback((muted: boolean) => {
    setAudioMuted(muted);
    engineRef.current?.setAudioMuted(muted);
  }, []);

  const handleResetAircraft = useCallback(() => {
    engineRef.current?.resetAircraft();
  }, []);

  const handleImportGlb = useCallback(
    async (
      file: File,
      options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }
    ) => {
      if (!engineRef.current) return;
      const info = await engineRef.current.loadCustomGlb(file, options);
      setCustomModelInfo(info);
    },
    []
  );

  const handleRestoreDefaultModel = useCallback(() => {
    engineRef.current?.restoreDefaultAircraft();
    setCustomModelInfo(null);
  }, []);

  const handleSelectAircraft = useCallback(
    async (id: BuiltInAircraftId, scenario: StartScenario) => {
      if (!engineRef.current) return;
      await engineRef.current.selectAircraft(id, scenario);
      setCustomModelInfo(null);
    },
    []
  );

  const handleScenarioChange = useCallback((scenario: StartScenario) => {
    setStartScenario(scenario);
    engineRef.current?.startScenario(scenario);
  }, []);

  const handlePilotModeChange = useCallback((mode: PilotMode) => {
    setPilotMode(mode);
    engineRef.current?.setPilotMode(mode);
  }, []);

  const handleFlightAssistChange = useCallback((enabled: boolean) => {
    setFlightAssist(enabled);
    engineRef.current?.setFlightAssistEnabled(enabled);
  }, []);

  const handleStartFlight = useCallback(() => {
    setLaunchSetupOpen(false);
    const engine = engineRef.current;
    if (!engine) return;
    if (pilotMode === 'autopilot') {
      if (startScenario === 'approach') {
        engine.engageAutoland();
      } else {
        engine.setPilotMode('autopilot');
      }
    }
  }, [pilotMode, startScenario]);

  const targetHeadingDeg = useMemo(() => {
    if (autopilotStatus.pilotMode === 'autopilot') return autopilotStatus.targetHeadingDeg;
    if (flightAssistCue?.enabled && flightAssistCue.heading) {
      return flightAssistCue.heading.targetHeadingDeg;
    }
    return null;
  }, [autopilotStatus.pilotMode, autopilotStatus.targetHeadingDeg, flightAssistCue]);

  const flightDirector = useMemo(() => {
    if (!flightAssistCue?.enabled || !flightAssistCue.director) return null;
    return {
      pitchDeltaDeg: flightAssistCue.director.pitchDeltaDeg,
      bankDeltaDeg: flightAssistCue.director.bankDeltaDeg,
    };
  }, [flightAssistCue]);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#061016]">
      {/* Isolated WebGL Canvas Container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full"
        aria-label="3D 飛行模擬視窗"
      />

      {/* Responsive Commercial Airliner Avionics HUD */}
      <AvionicsHUD
        telemetry={telemetry}
        cameraMode={cameraMode}
        onReset={handleResetAircraft}
        aircraftName={customModelInfo ? customModelInfo.name : currentAircraft.shortName}
        flapLabels={currentFlapLabels}
        targetHeadingDeg={targetHeadingDeg}
        flightDirector={flightDirector}
      />

      {/* 頂部中央駕駛模式與航向引導條 */}
      <FlightModeBar
        pilotMode={autopilotStatus.pilotMode}
        autopilotStatus={autopilotStatus}
        flightAssist={flightAssist}
        assistCue={flightAssistCue}
        onGround={telemetry.onGround}
        crashed={telemetry.crashed}
        onPilotModeChange={handlePilotModeChange}
        onFlightAssistToggle={() => engineRef.current?.toggleFlightAssist()}
        onEngageHold={() => engineRef.current?.setAutopilotHold()}
        onEngageTakeoff={() => engineRef.current?.engageAutoTakeoff()}
        onEngageAutoland={() => engineRef.current?.engageAutoland()}
        onAdjustTargets={(patch) => engineRef.current?.adjustAutopilotTargets(patch)}
      />

      {/* 右下角小地圖（羅盤＋最近機場／目的地方位） */}
      <MiniMap
        source={mapSource}
        target={navTarget}
        northUp={miniMapNorthUp}
        onToggleNorthUp={() => setMiniMapNorthUp((v) => !v)}
        onOpenMap={() => setShowWorldMap(true)}
      />

      {/* 飛行指引：字幕、下一步、進場偏差、塔台無線電選單 */}
      <GuidanceOverlay snapshot={guidanceSnapshot} />
      {/* 天候狀態小標（左上角） */}
      <WeatherBadge status={weatherStatus} />

      {/* 手動飛行輔助操作指引與檢查表 */}
      <FlightAssistCoach
        cue={flightAssistCue}
        crashed={telemetry.crashed}
        hidden={launchSetupOpen}
      />

      {/* 開局機庫與起飛配置面板 */}
      <LaunchSetupPanel
        open={launchSetupOpen}
        selectedAircraftId={aircraftId}
        customModelInfo={customModelInfo}
        pilotMode={pilotMode}
        flightAssist={flightAssist}
        scenario={startScenario}
        onScenarioChange={handleScenarioChange}
        onSelectAircraft={handleSelectAircraft}
        onPilotModeChange={setPilotMode}
        onFlightAssistChange={handleFlightAssistChange}
        onImportGlb={handleImportGlb}
        onRestoreDefaultModel={handleRestoreDefaultModel}
        onStartFlight={handleStartFlight}
        onClose={() => setLaunchSetupOpen(false)}
      />

      {/* Bottom-Left Collapsible Keyboard Controls Help (Collapsed by default) */}
      <ControlsHelpPanel />

      {/* 飛行任務：選單（J）、任務面板、結算畫面 */}
      <MissionLayer engineRef={engineRef} />

      {/* Top-Right Environment, Quality & Blender (.glb) Importer */}
      <SettingsPanel
        timeOfDay={timeOfDay}
        quality={quality}
        cameraMode={cameraMode}
        flaps={telemetry.flaps}
        gearDeployed={telemetry.gearDeployed}
        onGround={telemetry.onGround}
        mouseFlightEnabled={mouseFlightEnabled}
        audioMuted={audioMuted}
        customModelInfo={customModelInfo}
        aircraftId={aircraftId}
        aircraftName={customModelInfo ? customModelInfo.name : currentAircraft.shortName}
        pilotMode={autopilotStatus.pilotMode}
        flightAssist={flightAssist}
        onTimeOfDayChange={handleTimeOfDayChange}
        onQualityChange={handleQualityChange}
        onCameraModeChange={handleCameraModeChange}
        onCycleFlaps={handleCycleFlaps}
        onToggleGear={handleToggleGear}
        onMouseFlightToggle={handleMouseFlightToggle}
        onAudioMuteToggle={handleAudioMuteToggle}
        volumes={volumes}
        onVolumeChange={handleVolumeChange}
        onOpenCredits={() => setShowCredits(true)}
        weather={weather}
        onWeatherChange={handleWeatherChange}
        weatherMode={weatherMode}
        onWeatherModeChange={handleWeatherModeChange}
        cameraShake={cameraShake}
        onCameraShakeToggle={setCameraShake}
        onResetAircraft={handleResetAircraft}
        onOpenLaunchSetup={() => setLaunchSetupOpen(true)}
        onPilotModeChange={handlePilotModeChange}
        onFlightAssistChange={handleFlightAssistChange}
        onImportGlb={handleImportGlb}
        onRestoreDefaultModel={handleRestoreDefaultModel}
        guidance={guidanceSettings}
        onGuidanceChange={handleGuidanceChange}
      />

      {showWorldMap && (
        <WorldMapPanel
          source={mapSource}
          target={navTarget}
          onSelectTarget={handleSelectNavTarget}
          onClose={() => setShowWorldMap(false)}
        />
      )}

      {showPerf && <PerfOverlay stats={perfStats} />}

      {showCredits && <CreditsPanel onClose={() => setShowCredits(false)} />}

      {/* Graceful WebGL Context Loss Fallback */}
      {webglLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#061016]/95 p-6 text-center">
          <div className="max-w-md p-6 bg-[#081c24] border border-emerald-400/50">
            <h1 className="text-lg font-bold text-emerald-200 mb-2">
              3D 繪圖環境暫時中斷
            </h1>
            <p className="text-sm text-emerald-100/80 mb-4">
              瀏覽器 WebGL 繪圖上下文已遺失，請重新整理頁面以恢復 3D 飛行模擬器。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-emerald-500 text-slate-950 text-sm font-semibold cursor-pointer"
            >
              重新載入模擬器
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
